import * as THREE from 'three';
import { pixelTexture } from './assets';

export interface GroundInput {
  readonly widthTiles: number;
  readonly heightTiles: number;
  readonly tileSize: number;
  /** Tile ids (0-based in the tileset, -1 = none), row-major. */
  readonly ground: Int32Array;
  /** Flat decorations drawn over the ground (props shown as 3D models are left out). */
  readonly decor: Int32Array;
  readonly tileset: TexImageSource & { width: number; height: number };
  readonly tilesetColumns: number;
}

/** Load-time textures and the clock the ground's shader uses. */
export interface GroundSurface {
  /** Tileable detail (see textures.ts): R and B are used for slow shade variation. */
  readonly detail: THREE.Texture;
  /** Seconds, for the water's ripples. */
  readonly time: { value: number };
}

/**
 * The ground: one plane over the whole map that draws the map's own tile art (ground, then
 * flat decorations) through a tile-lookup shader, lit and shadowed like everything else. Slow
 * shade variation keeps big lawns and plazas from looking stamped, and water ripples.
 */
export function buildGround(input: GroundInput, surface: GroundSurface): THREE.Mesh {
  const { widthTiles: W, heightTiles: H, tileSize: T } = input;
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const g = (input.ground[i] ?? -1) + 1;
    const d = (input.decor[i] ?? -1) + 1;
    data[i * 4] = g & 255;
    data[i * 4 + 1] = g >> 8;
    data[i * 4 + 2] = d & 255;
    data[i * 4 + 3] = d >> 8;
  }
  const tiles = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tiles.magFilter = THREE.NearestFilter;
  tiles.minFilter = THREE.NearestFilter;
  tiles.generateMipmaps = false;
  tiles.needsUpdate = true;

  const atlas = pixelTexture(new THREE.Texture(input.tileset));
  atlas.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshLambertMaterial({ map: atlas });
  const uniforms = {
    uTiles: { value: tiles },
    uMapSize: { value: new THREE.Vector2(W, H) },
    uAtlasTiles: {
      value: new THREE.Vector2(input.tilesetColumns, Math.round(input.tileset.height / T)),
    },
    uTileSize: { value: T },
    uDetail: { value: surface.detail },
    uTime: surface.time,
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_pars_fragment>',
        `#include <map_pars_fragment>
uniform sampler2D uTiles;
uniform vec2 uMapSize;
uniform vec2 uAtlasTiles;
uniform float uTileSize;
uniform sampler2D uDetail;
uniform float uTime;
vec4 tileTexel(float id, vec2 f) {
  float col = mod(id, uAtlasTiles.x);
  float row = floor(id / uAtlasTiles.x);
  vec2 uv = (vec2(col, row) + clamp(f, 0.002, 0.998)) / uAtlasTiles;
  return textureLod(map, uv, 0.0);
}`,
      )
      .replace(
        '#include <map_fragment>',
        `vec2 tc = vec2(vMapUv.x, 1.0 - vMapUv.y) * uMapSize;
  ivec2 cell = clamp(ivec2(floor(tc)), ivec2(0), ivec2(uMapSize) - 1);
  vec4 ids = texelFetch(uTiles, cell, 0) * 255.0;
  float g = floor(ids.r + 0.5) + floor(ids.g + 0.5) * 256.0;
  float d = floor(ids.b + 0.5) + floor(ids.a + 0.5) * 256.0;
  vec2 f = fract(tc);
  vec4 col = vec4(0.38, 0.56, 0.32, 1.0);
  if (g > 0.5) col = tileTexel(g - 1.0, f);
  if (d > 0.5) { vec4 dc = tileTexel(d - 1.0, f); col.rgb = mix(col.rgb, dc.rgb, dc.a); }
  vec2 wp = tc * uTileSize;
  // Water (blue-dominant tiles): drifting ripples and glints.
  float shade = texture2D(uDetail, wp / 2600.0).r * texture2D(uDetail, wp / 900.0).b * 4.0;
  if (col.b > col.r + 0.08 && col.b > col.g + 0.02) {
    float r1 = sin(wp.x * 0.06 + uTime * 1.6 + sin(wp.y * 0.045 + uTime * 0.7) * 2.0);
    float r2 = sin(wp.y * 0.07 - uTime * 1.2 + sin(wp.x * 0.05 - uTime * 0.5) * 2.0);
    col.rgb *= 0.92 + 0.08 * (r1 * 0.5 + 0.5);
    col.rgb += vec3(0.16, 0.2, 0.24) * smoothstep(1.4, 1.95, r1 + r2);
  } else {
    col.rgb *= mix(1.0, shade, 0.45);
  }
  diffuseColor *= vec4(col.rgb, 1.0);`,
      );
  };
  const geometry = new THREE.PlaneGeometry(W * T, H * T);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((W * T) / 2, 0, (H * T) / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.name = 'ground';
  return mesh;
}
