import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Bunting, ChristmasDecorPlan, FestivalStall, StallKind } from '@lifesim/shared';
import type { CityAssets } from './assets';

const T = 32;
/** Instances and merged shapes are grouped in square chunks this big (world px) so the
 * renderer can skip the ones out of view. */
export const CHUNK_PX = 512;
export const chunkKey = (x: number, z: number): string =>
  `${String(Math.floor(x / CHUNK_PX))},${String(Math.floor(z / CHUNK_PX))}`;

const TEMPLATES = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  sphere: new THREE.SphereGeometry(0.5, 8, 6),
  cone: new THREE.ConeGeometry(0.5, 1, 8),
  torus: new THREE.TorusGeometry(0.5, 0.14, 5, 10),
} as const;
type Shape = keyof typeof TEMPLATES;

/** Flag pennant: a triangle hanging from its top edge (in the XY plane). */
const FLAG = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0, -1, 0], 3),
  );
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  return g;
})();

/**
 * Collects simple coloured shapes and merges them into a few meshes (vertex colours, one per
 * chunk of the map), so a whole street of carts and flags costs a handful of draw calls.
 */
export class GeometryBatch {
  private readonly chunks = new Map<string, THREE.BufferGeometry[]>();

  get size(): number {
    let n = 0;
    for (const parts of this.chunks.values()) n += parts.length;
    return n;
  }

  add(geometry: THREE.BufferGeometry, color: number, matrix: THREE.Matrix4): void {
    const g = (geometry.index ? geometry.toNonIndexed() : geometry.clone()).applyMatrix4(matrix);
    if (g.hasAttribute('uv')) g.deleteAttribute('uv');
    const c = new THREE.Color(color);
    const colors = new Float32Array(g.getAttribute('position').count * 3);
    for (let i = 0; i < colors.length; i += 3) colors.set([c.r, c.g, c.b], i);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const key = chunkKey(matrix.elements[12], matrix.elements[14]);
    const parts = this.chunks.get(key) ?? [];
    parts.push(g);
    this.chunks.set(key, parts);
  }

  shape(
    shape: Shape,
    color: number,
    parent: THREE.Matrix4,
    at: readonly [number, number, number],
    size: readonly [number, number, number],
    rotation: readonly [number, number, number] = [0, 0, 0],
  ): void {
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(...at),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
      new THREE.Vector3(...size),
    );
    this.add(TEMPLATES[shape], color, parent.clone().multiply(local));
  }

  build(material: THREE.Material): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const parts of this.chunks.values()) {
      if (parts.length === 0) continue;
      const merged = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      merged.computeBoundingSphere();
      out.push(new THREE.Mesh(merged, material));
    }
    this.chunks.clear();
    return out;
  }
}

/** Kit models placed many times: instanced meshes per model and chunk of the map. */
export class InstanceBatch {
  private readonly byModel = new Map<string, Map<string, THREE.Matrix4[]>>();

  add(model: string, matrix: THREE.Matrix4): void {
    const chunks = this.byModel.get(model) ?? new Map<string, THREE.Matrix4[]>();
    const key = chunkKey(matrix.elements[12], matrix.elements[14]);
    const list = chunks.get(key) ?? [];
    list.push(matrix);
    chunks.set(key, list);
    this.byModel.set(model, chunks);
  }

  /** Places a model standing on the ground at (x, z), turned by `angle`, `size` px tall. */
  place(
    assets: CityAssets,
    model: string,
    parent: THREE.Matrix4,
    at: readonly [number, number, number],
    height: number,
    angle = 0,
  ): void {
    const spec = assets.spec(model);
    if (!spec) return;
    const s = height / Math.max(0.01, spec.size[1]);
    const cx = spec.min[0] + spec.size[0] / 2;
    const cz = spec.min[2] + spec.size[2] / 2;
    const local = new THREE.Matrix4()
      .makeTranslation(at[0], at[1], at[2])
      .multiply(new THREE.Matrix4().makeRotationY(angle))
      .multiply(new THREE.Matrix4().makeScale(s, s, s))
      .multiply(new THREE.Matrix4().makeTranslation(-cx, -spec.min[1], -cz));
    this.add(model, parent.clone().multiply(local));
  }

  models(): string[] {
    return [...this.byModel.keys()];
  }

  build(assets: CityAssets, shadows = true): THREE.InstancedMesh[] {
    const out: THREE.InstancedMesh[] = [];
    for (const [model, chunks] of this.byModel) {
      const spec = assets.spec(model);
      const geometry = assets.geometry(model);
      const material = spec ? assets.material(spec.kit) : undefined;
      if (!geometry || !material) continue;
      for (const matrices of chunks.values()) {
        const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
        matrices.forEach((m, i) => {
          mesh.setMatrixAt(i, m);
        });
        mesh.castShadow = shadows;
        mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        out.push(mesh);
      }
    }
    return out;
  }
}

/** Soft round light for glow sprites. */
export function glowTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.6)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Glowing points (lamps, bulbs) that only show in the evening and at night. */
export class GlowPoints {
  readonly positions: number[] = [];
  readonly colors: number[] = [];

  add(x: number, y: number, z: number, color: number): void {
    const c = new THREE.Color(color);
    this.positions.push(x, y, z);
    this.colors.push(c.r, c.g, c.b);
  }

  build(texture: THREE.Texture, size: number): THREE.Points | null {
    if (this.positions.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    const material = new THREE.PointsMaterial({
      size,
      map: texture,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0,
    });
    const points = new THREE.Points(g, material);
    points.frustumCulled = false;
    return points;
  }
}

export interface DecorBatches {
  readonly solid: GeometryBatch;
  /** Bulbs and flames: unlit colours, bright at night. */
  readonly bulbs: GeometryBatch;
  readonly models: InstanceBatch;
  readonly glow: GlowPoints;
}

export function newBatches(): DecorBatches {
  return {
    solid: new GeometryBatch(),
    bulbs: new GeometryBatch(),
    models: new InstanceBatch(),
    glow: new GlowPoints(),
  };
}

const STALL_STYLE: Readonly<
  Record<StallKind, { readonly cart: number; readonly canopy: readonly [number, number] }>
> = {
  idli: { cart: 0x2e86de, canopy: [0xffd32a, 0x2ecc71] },
  dosa: { cart: 0xe67e22, canopy: [0xe74c3c, 0xffffff] },
  chai: { cart: 0x8e44ad, canopy: [0xf39c12, 0xffffff] },
  'pani-puri': { cart: 0x16a085, canopy: [0xe84393, 0xfdcb6e] },
  toys: { cart: 0xd63031, canopy: [0x0984e3, 0xfdcb6e] },
  balloons: { cart: 0x6c5ce7, canopy: [0xffffff, 0xa29bfe] },
  flowers: { cart: 0xf0932b, canopy: [0xf9ca24, 0xff7979] },
  sugarcane: { cart: 0x27ae60, canopy: [0x55efc4, 0xffffff] },
  bangles: { cart: 0xb33771, canopy: [0xfd79a8, 0x74b9ff] },
  sweets: { cart: 0xf6b93b, canopy: [0xe55039, 0xfad390] },
  fruit: { cart: 0x009432, canopy: [0x12cbc4, 0xffffff] },
  corn: { cart: 0x6f1e51, canopy: [0xffc312, 0xee5a24] },
};
const BRIGHT = [0xff3b3b, 0xffd32a, 0x2ecc71, 0x2e86de, 0xe84393, 0xff9f1a, 0x9b59b6, 0x1abc9c];

const FACING_ANGLE = { down: 0, up: Math.PI, right: Math.PI / 2, left: -Math.PI / 2 } as const;

/** A festival cart with its striped canopy, a bulb, and the goods it sells. */
export function addStall(
  b: DecorBatches,
  assets: CityAssets,
  stall: Pick<FestivalStall, 'kind' | 'x' | 'y' | 'facing'>,
  seed: number,
): void {
  const style = STALL_STYLE[stall.kind];
  const m = new THREE.Matrix4()
    .makeTranslation((stall.x + 0.5) * T, 0, (stall.y + 0.5) * T)
    .multiply(new THREE.Matrix4().makeRotationY(FACING_ANGLE[stall.facing]));
  const s = b.solid;
  const wood = 0x8b5a2b;
  // Cart body, counter, wheels.
  s.shape('box', style.cart, m, [0, 10, 0], [32, 12, 18]);
  s.shape('box', wood, m, [0, 17, 0], [35, 2, 21]);
  for (const x of [-17, 17])
    s.shape('cylinder', 0x2b2b2b, m, [x, 6, 0], [12, 3, 12], [0, 0, Math.PI / 2]);
  // Poles and striped canopy.
  for (const [x, z] of [
    [-15, -9],
    [15, -9],
    [-15, 9],
    [15, 9],
  ] as const) {
    s.shape('box', 0xdedede, m, [x, 32, z], [1.5, 30, 1.5]);
  }
  for (let i = 0; i < 5; i++) {
    const color = i % 2 === 0 ? style.canopy[0] : style.canopy[1];
    s.shape('box', color, m, [-14.4 + i * 7.2, 48, 0], [7.2, 1.5, 26], [0.12, 0, 0]);
  }
  b.bulbs.shape('sphere', 0xfff1b0, m, [0, 44, 0], [3.5, 3.5, 3.5]);
  const bulb = new THREE.Vector3(0, 44, 0).applyMatrix4(m);
  b.glow.add(bulb.x, bulb.y, bulb.z, 0xffd89a);
  addGoods(b, assets, stall.kind, m, seed);
}

function addGoods(
  b: DecorBatches,
  assets: CityAssets,
  kind: StallKind,
  m: THREE.Matrix4,
  seed: number,
): void {
  const s = b.solid;
  const top = 18;
  const pick = (k: number) => BRIGHT[(seed + k) % BRIGHT.length] ?? 0xffffff;
  const food = (id: string, x: number, z: number, h: number, angle = 0) => {
    b.models.place(assets, `food/${id}`, m, [x, top, z], h, angle);
  };
  switch (kind) {
    case 'idli':
      s.shape('cylinder', 0xc8c8d0, m, [-8, top + 7, 0], [14, 14, 14]);
      s.shape('cylinder', 0x9a9aa2, m, [-8, top + 15, 0], [15, 2, 15]);
      for (const [x, z] of [
        [6, -4],
        [10, 4],
        [4, 5],
      ] as const) {
        s.shape('cylinder', 0xf4f4f4, m, [x, top + 1, z], [8, 1, 8]);
        s.shape('sphere', 0xfffbea, m, [x, top + 2.5, z], [4, 2.5, 4]);
      }
      break;
    case 'dosa':
      s.shape('cylinder', 0x2d2d2d, m, [-4, top + 1, 0], [22, 1.5, 22]);
      s.shape('cone', 0xe5b45a, m, [-4, top + 3, 0], [4, 16, 4], [0, 0, Math.PI / 2]);
      food('plate-dinner', 11, 4, 2);
      break;
    case 'chai':
      food('pot-stew', -7, 0, 12);
      for (let i = 0; i < 4; i++) food('cup-tea', 5 + (i % 2) * 6, -4 + Math.floor(i / 2) * 7, 5);
      break;
    case 'pani-puri':
      food('bowl-soup', -6, 0, 7);
      for (let i = 0; i < 12; i++) {
        s.shape(
          'sphere',
          0xe1b12c,
          m,
          [6 + (i % 4) * 3, top + 2 + Math.floor(i / 4) * 2.5, -3 + (i % 3) * 3],
          [3, 3, 3],
        );
      }
      break;
    case 'toys':
      for (let i = 0; i < 9; i++) {
        const x = -12 + (i % 5) * 6;
        const z = -5 + Math.floor(i / 5) * 8;
        const shape: Shape = i % 3 === 0 ? 'box' : i % 3 === 1 ? 'cone' : 'sphere';
        s.shape(shape, pick(i), m, [x, top + 3, z], [5, 6, 5]);
      }
      b.models.place(assets, 'cars/sedan', m, [6, top, 5], 5, 0.6);
      break;
    case 'balloons':
      for (let i = 0; i < 9; i++) {
        const x = -10 + (i % 3) * 10;
        const z = -6 + Math.floor(i / 3) * 6;
        const h = 64 + ((seed + i * 7) % 5) * 4;
        s.shape('box', 0xeeeeee, m, [x * 0.3, (top + h) / 2, z * 0.3], [0.5, h - top, 0.5]);
        s.shape('sphere', pick(i), m, [x, h, z], [9, 11, 9]);
      }
      break;
    case 'flowers':
      for (let i = 0; i < 14; i++) {
        s.shape(
          'sphere',
          i % 3 === 0 ? 0xfff200 : 0xff8c00,
          m,
          [-13 + (i % 7) * 4.3, top + 2, -4 + Math.floor(i / 7) * 7],
          [4, 3, 4],
        );
      }
      for (const [x, z] of [
        [-10, 6],
        [10, 6],
      ] as const) {
        b.models.place(assets, 'nature/flower_redA', m, [x, top, z], 8);
      }
      break;
    case 'sugarcane':
      for (let i = 0; i < 7; i++) {
        s.shape(
          'cylinder',
          0x6ab04c,
          m,
          [-14 + i * 1.6, top + 12, -6],
          [1.4, 26, 1.4],
          [0.25, 0, 0],
        );
      }
      s.shape('box', 0x7f8c8d, m, [6, top + 6, 2], [12, 12, 10]);
      s.shape('cylinder', 0x34495e, m, [6, top + 13, 2], [8, 3, 8], [Math.PI / 2, 0, 0]);
      break;
    case 'bangles':
      for (let p = 0; p < 3; p++) {
        const x = -10 + p * 10;
        s.shape('box', 0x8b5a2b, m, [x, top + 10, 0], [1, 20, 1]);
        for (let i = 0; i < 6; i++) {
          s.shape(
            'torus',
            pick(p * 6 + i),
            m,
            [x, top + 3 + i * 2.6, 0],
            [7, 7, 7],
            [Math.PI / 2, 0, 0],
          );
        }
      }
      break;
    case 'sweets':
      food('donut-sprinkles', -10, -3, 4);
      food('cupcake', -2, 4, 6);
      food('cake', 8, -2, 9);
      for (let i = 0; i < 8; i++) {
        s.shape(
          'sphere',
          0xf39c12,
          m,
          [-12 + (i % 4) * 3.5, top + 2, 5 + Math.floor(i / 4) * 3.5],
          [3.2, 3.2, 3.2],
        );
      }
      break;
    case 'fruit':
      food('watermelon', -10, 0, 9);
      food('pineapple', -2, -4, 10);
      food('banana', 6, 3, 4, 0.5);
      food('orange', 10, -4, 4);
      food('coconut', 2, 5, 5);
      break;
    case 'corn':
      s.shape('box', 0x2d2d2d, m, [-6, top + 3, 0], [16, 6, 12]);
      b.bulbs.shape('box', 0xff5a1f, m, [-6, top + 6.2, 0], [13, 0.6, 9]);
      for (let i = 0; i < 4; i++) food('corn', 6 + (i % 2) * 5, -4 + Math.floor(i / 2) * 7, 5, i);
      break;
  }
}

const FLAG_COLORS = [0xff9933, 0xffffff, 0x138808, 0xff4fa3, 0xffd32a, 0x2e86de];

/** A string of pennants across a street, between two poles, with bulbs for the night. */
export function addBunting(b: DecorBatches, line: Bunting, seed: number): void {
  const ident = new THREE.Matrix4();
  const height = 62;
  for (const [x, y] of [
    [line.x0, line.y0],
    [line.x1, line.y1],
  ] as const) {
    b.solid.shape('box', 0x6b6b70, ident, [x, height / 2, y], [2, height, 2]);
  }
  const dx = line.x1 - line.x0;
  const dy = line.y1 - line.y0;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const angle = Math.atan2(-dy, dx);
  const count = Math.floor(len / 9);
  for (let i = 1; i < count; i++) {
    const t = i / count;
    const sag = 12 * 4 * t * (1 - t);
    const x = line.x0 + dx * t;
    const z = line.y0 + dy * t;
    const y = height - 2 - sag;
    const m = new THREE.Matrix4()
      .makeTranslation(x, y, z)
      .multiply(new THREE.Matrix4().makeRotationY(angle))
      .multiply(new THREE.Matrix4().makeScale(7, 9, 1));
    b.solid.add(FLAG, FLAG_COLORS[(i + seed) % FLAG_COLORS.length] ?? 0xffffff, m);
    if (i % 3 === 0) {
      b.bulbs.shape('sphere', 0xfff6c8, ident, [x, y + 1, z], [2.2, 2.2, 2.2]);
      b.glow.add(x, y + 1, z, BRIGHT[(i + seed) % BRIGHT.length] ?? 0xffffff);
    }
  }
}

/** The Christmas celebration in 3D: big tree, presents, cake stall, lanterns, fairy lights. */
export function addChristmas(b: DecorBatches, assets: CityAssets, plan: ChristmasDecorPlan): void {
  const ident = new THREE.Matrix4();
  const at = (x: number, y: number, h = 0) => [(x + 0.5) * T, h, (y + 0.5) * T] as const;
  if (plan.tree) {
    b.models.place(assets, 'holiday/tree-decorated', ident, at(plan.tree.x, plan.tree.y), 150);
    b.glow.add((plan.tree.x + 0.5) * T, 152, (plan.tree.y + 0.5) * T, 0xfff2a0);
  }
  plan.gifts.forEach((g, k) => {
    const model = k % 2 === 0 ? 'holiday/present-a-cube' : 'holiday/present-b-round';
    b.models.place(assets, model, ident, at(g.x, g.y), 14, k);
  });
  if (plan.cakeStall) {
    addStall(
      b,
      assets,
      { kind: 'sweets', x: plan.cakeStall.x, y: plan.cakeStall.y, facing: 'down' },
      3,
    );
  }
  for (const p of plan.lanterns) {
    const [x, , z] = at(p.x, p.y);
    b.models.place(assets, 'holiday/lantern-hanging', ident, [x, 30, z + T / 2 + 2], 14);
    b.glow.add(x, 34, z + T / 2 + 4, 0xff7050);
  }
  for (const run of plan.lights) {
    for (let x = run.x0; x <= run.x1; x++) {
      b.models.place(
        assets,
        'holiday/lights-colored',
        ident,
        [(x + 0.5) * T, 36, (run.y + 1) * T + 1],
        8,
      );
      if ((x - run.x0) % 2 === 0)
        b.glow.add((x + 0.5) * T, 38, (run.y + 1) * T + 3, BRIGHT[x % BRIGHT.length] ?? 0xffffff);
    }
  }
  for (const p of plan.smallTrees)
    b.models.place(assets, 'holiday/tree-decorated', ident, at(p.x, p.y), 40);
}
