import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { CityCharacterSpec, CityModelCatalog, CityModelSpec } from '@lifesim/shared';

export const CATALOG_URL = 'assets/models/catalog.json';
/** Building kits whose window glass lights up at night. */
const LIT_KITS = new Set(['commercial', 'suburban', 'industrial']);
const WINDOW_GLOW = 0xffcf70;
/** Share of windows lit at night. */
const LIT_WINDOWS = 0.55;

/** The model catalog is a static asset we build, but check its shape before trusting it. */
export function isCatalog(value: unknown): value is CityModelCatalog {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { version?: unknown; kits?: unknown; models?: unknown; characters?: unknown };
  const isObj = (m: unknown): m is Record<string, unknown> => typeof m === 'object' && m !== null;
  return (
    v.version === 1 &&
    isObj(v.kits) &&
    Array.isArray(v.models) &&
    Array.isArray(v.characters) &&
    v.models.every(
      (m: unknown) =>
        isObj(m) &&
        typeof m.id === 'string' &&
        typeof m.file === 'string' &&
        Array.isArray(m.size) &&
        Array.isArray(m.min) &&
        Array.isArray(m.kinds),
    ) &&
    v.characters.every(
      (c: unknown) => isObj(c) && typeof c.id === 'string' && typeof c.file === 'string',
    )
  );
}

export async function loadCatalog(): Promise<CityModelCatalog> {
  const response = await fetch(CATALOG_URL);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${CATALOG_URL}`);
  const json: unknown = await response.json();
  if (!isCatalog(json)) throw new Error('Unsupported 3D model catalog');
  return json;
}

export function pixelTexture<T extends THREE.Texture>(texture: T): T {
  texture.flipY = false;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/** Converts quantized (normalized integer) attributes to floats so transforms can be baked in. */
function toFloat(
  attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
): THREE.BufferAttribute {
  const out = new Float32Array(attr.count * attr.itemSize);
  for (let i = 0; i < attr.count; i++) {
    for (let c = 0; c < attr.itemSize; c++) out[i * attr.itemSize + c] = attr.getComponent(i, c);
  }
  return new THREE.BufferAttribute(out, attr.itemSize);
}

/** White where a kit's colour map is window glass (light blue), black elsewhere. */
function windowMask(image: CanvasImageSource & { width: number; height: number }): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const px = data.data;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i] ?? 0;
      const g = px[i + 1] ?? 0;
      const b = px[i + 2] ?? 0;
      const v = b > 190 && b > r + 30 && g > 150 ? 255 : 0;
      px[i] = v;
      px[i + 1] = v;
      px[i + 2] = v;
    }
    ctx.putImageData(data, 0, 0);
  }
  return pixelTexture(new THREE.CanvasTexture(canvas));
}

/** Night window light: emissive glass, with a random share of rooms dark (by world position). */
function addWindowGlow(material: THREE.MeshLambertMaterial, mask: THREE.Texture): void {
  material.emissiveMap = mask;
  material.emissive = new THREE.Color(WINDOW_GLOW);
  material.emissiveIntensity = 0;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCityPos;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
  vec4 cityPos = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    cityPos = instanceMatrix * cityPos;
  #endif
  vCityPos = (modelMatrix * cityPos).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCityPos;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
  vec3 room = floor(vCityPos / vec3(18.0, 21.0, 18.0));
  float roll = fract(sin(dot(room, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  totalEmissiveRadiance *= step(roll, ${LIT_WINDOWS.toFixed(2)});`,
      );
  };
}

interface CharacterSource {
  readonly scene: THREE.Object3D;
  readonly animations: THREE.AnimationClip[];
}

/**
 * Loads Kenney 3D kit models for the city: static models become one merged geometry each
 * (sharing one material per kit), characters keep their skeleton and animations for cloning.
 */
export class CityAssets {
  private readonly loader = new GLTFLoader();
  private readonly specs = new Map<string, CityModelSpec>();
  private readonly geometries = new Map<string, THREE.BufferGeometry>();
  private readonly materials = new Map<string, THREE.MeshLambertMaterial>();
  private readonly characters = new Map<string, CharacterSource>();
  private readonly textures: THREE.Texture[] = [];

  constructor(readonly catalog: CityModelCatalog) {
    for (const m of catalog.models) this.specs.set(m.id, m);
  }

  spec(id: string): CityModelSpec | undefined {
    return this.specs.get(id);
  }

  geometry(id: string): THREE.BufferGeometry | undefined {
    return this.geometries.get(id);
  }

  material(kit: string): THREE.MeshLambertMaterial | undefined {
    return this.materials.get(kit);
  }

  /** Every building-kit material (their windows light up at night). */
  litMaterials(): THREE.MeshLambertMaterial[] {
    return [...this.materials].filter(([kit]) => LIT_KITS.has(kit)).map(([, m]) => m);
  }

  characterSpecs(): readonly CityCharacterSpec[] {
    return this.catalog.characters;
  }

  /** Loads static models (and their kits' materials); unknown ids are ignored. */
  async loadModels(ids: Iterable<string>): Promise<void> {
    const specs = [...new Set(ids)]
      .map((id) => this.specs.get(id))
      .filter((s): s is CityModelSpec => s !== undefined && !this.geometries.has(s.id));
    await Promise.all([...new Set(specs.map((s) => s.kit))].map((kit) => this.loadKit(kit)));
    await Promise.all(
      specs.map(async (spec) => {
        const gltf = await this.loader.loadAsync(spec.file);
        this.geometries.set(spec.id, this.flatten(gltf.scene));
      }),
    );
  }

  async loadCharacters(ids: Iterable<string>): Promise<void> {
    const wanted = [...new Set(ids)].filter((id) => !this.characters.has(id));
    await Promise.all(
      wanted.map(async (id) => {
        const spec = this.catalog.characters.find((c) => c.id === id);
        if (!spec) return;
        const gltf = await this.loader.loadAsync(spec.file);
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.frustumCulled = false;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            const first: unknown = mats[0];
            // Lambert keeps the toy look and is cheaper than PBR for a crowd.
            const map = first instanceof THREE.MeshStandardMaterial && first.map ? first.map : null;
            if (map) pixelTexture(map).colorSpace = THREE.SRGBColorSpace;
            obj.material = new THREE.MeshLambertMaterial({ map });
          }
        });
        this.characters.set(id, { scene: gltf.scene, animations: gltf.animations });
      }),
    );
  }

  /** A fresh copy of a character (own skeleton), with its animation clips. */
  cloneCharacter(id: string): CharacterSource | undefined {
    const source = this.characters.get(id);
    if (!source) return undefined;
    return { scene: cloneSkinned(source.scene), animations: source.animations };
  }

  dispose(): void {
    for (const g of this.geometries.values()) g.dispose();
    for (const m of this.materials.values()) m.dispose();
    for (const t of this.textures) t.dispose();
    for (const c of this.characters.values()) {
      c.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const geometry: unknown = obj.geometry;
          if (geometry instanceof THREE.BufferGeometry) geometry.dispose();
          const material: unknown = obj.material;
          if (material instanceof THREE.Material) material.dispose();
        }
      });
    }
  }

  private async loadKit(kit: string): Promise<void> {
    if (this.materials.has(kit)) return;
    const url = this.catalog.kits[kit]?.texture;
    if (!url) {
      this.materials.set(kit, new THREE.MeshLambertMaterial({ vertexColors: true }));
      return;
    }
    const tex = pixelTexture(await new THREE.TextureLoader().loadAsync(url));
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(tex);
    const material = new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide });
    const image = tex.image as (CanvasImageSource & { width: number; height: number }) | null;
    if (LIT_KITS.has(kit) && image) {
      const mask = windowMask(image);
      this.textures.push(mask);
      addWindowGlow(material, mask);
    }
    this.materials.set(kit, material);
  }

  /** Bakes a glTF scene (node transforms, quantization, several primitives) into one geometry. */
  private flatten(root: THREE.Object3D): THREE.BufferGeometry {
    root.updateMatrixWorld(true);
    const parts: THREE.BufferGeometry[] = [];
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const src = obj.geometry as THREE.BufferGeometry;
      const g = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'uv', 'color']) {
        if (src.hasAttribute(name)) g.setAttribute(name, toFloat(src.getAttribute(name)));
      }
      if (src.index) g.setIndex(src.index.clone());
      g.applyMatrix4(obj.matrixWorld);
      parts.push(g);
    });
    // Parts must share attributes to merge; drop any a part lacks.
    for (const name of ['uv', 'color']) {
      if (!parts.every((p) => p.hasAttribute(name))) for (const p of parts) p.deleteAttribute(name);
    }
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    return merged;
  }
}
