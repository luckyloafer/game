import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { RoadPath } from '@lifesim/shared';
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

/**
 * The ground: one plane over the whole map that draws the map's own tile art (ground, then
 * flat decorations) through a tile-lookup shader, lit and shadowed like everything else.
 */
export function buildGround(input: GroundInput): THREE.Mesh {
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

const SURFACE_COLORS: Readonly<Record<RoadPath['surface'], { kerb: number; top: number }>> = {
  asphalt: { kerb: 0x9a9aa2, top: 0x3c3e45 },
  concrete: { kerb: 0x8c8c92, top: 0xa7a7ab },
  dirt: { kerb: 0x7b6243, top: 0x9c7b52 },
};

/** A flat strip along a polyline (and discs at the joints, so bends stay round). */
function stripGeometry(points: readonly { x: number; y: number }[], width: number, y: number) {
  const parts: THREE.BufferGeometry[] = [];
  const half = width / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len === 0) continue;
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    const g = new THREE.BufferGeometry();
    // prettier-ignore
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      a.x + nx * half, y, a.y + ny * half,
      b.x + nx * half, y, b.y + ny * half,
      b.x - nx * half, y, b.y - ny * half,
      a.x - nx * half, y, a.y - ny * half,
    ], 3));
    g.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3),
    );
    g.setIndex([0, 1, 2, 0, 2, 3]);
    parts.push(g);
  }
  for (const p of points) {
    const disc = new THREE.CircleGeometry(half, 16);
    disc.rotateX(-Math.PI / 2);
    disc.translate(p.x, y, p.y);
    disc.deleteAttribute('uv');
    parts.push(disc);
  }
  return parts;
}

/** Roads as 3D strips: kerbs, the surface, and dashed centre lines on main roads. */
export function buildRoads(roads: readonly RoadPath[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'roads';
  const byColor = new Map<number, THREE.BufferGeometry[]>();
  const add = (color: number, parts: THREE.BufferGeometry[]) => {
    const list = byColor.get(color) ?? [];
    list.push(...parts);
    byColor.set(color, list);
  };
  // Narrow roads first, so wider ones draw over them at junctions (slightly higher).
  const sorted = [...roads].sort((a, b) => a.widthPx - b.widthPx);
  sorted.forEach((road, k) => {
    const colors = SURFACE_COLORS[road.surface];
    const lift = 0.3 + (k / Math.max(1, sorted.length)) * 0.4;
    add(colors.kerb, stripGeometry(road.points, road.widthPx + 6, lift));
    add(colors.top, stripGeometry(road.points, road.widthPx, lift + 0.5));
    if (road.centerLine) {
      const dashes: THREE.BufferGeometry[] = [];
      for (let i = 1; i < road.points.length; i++) {
        const a = road.points[i - 1];
        const b = road.points[i];
        if (!a || !b) continue;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        for (let t = 8; t + 14 < len; t += 34) {
          const p = { x: a.x + ((b.x - a.x) * t) / len, y: a.y + ((b.y - a.y) * t) / len };
          const q = {
            x: a.x + ((b.x - a.x) * (t + 14)) / len,
            y: a.y + ((b.y - a.y) * (t + 14)) / len,
          };
          dashes.push(...stripGeometry([p, q], 2.5, lift + 0.9).slice(0, 1));
        }
      }
      add(0xf2efe0, dashes);
    }
  });
  for (const [color, parts] of byColor) {
    if (parts.length === 0) continue;
    const merged = mergeGeometries(
      parts.map((p) => (p.index ? p.toNonIndexed() : p)),
      false,
    );
    for (const p of parts) p.dispose();
    const mesh = new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ color }));
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
