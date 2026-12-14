import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { RoadPath, RoadSurface, Vec2 } from '@lifesim/shared';
import type { CityAssets } from './assets';
import { chunkKey } from './decor';

/** Load-time textures the road surfaces use (see textures.ts). */
export interface RoadTextures {
  /** Tileable detail: R asphalt grain, G paving slabs, B gravel. */
  readonly detail: THREE.Texture;
  /** Asphalt wear: patches, cracks, stains, faded areas. */
  readonly wear: THREE.Texture;
  /** Manhole cover (left half) and drain grate (right half). */
  readonly decals: THREE.Texture;
}

/**
 * Pieces from Kenney's City Kit (Roads), per surface. Every piece is a 1×1 tile: the road runs
 * along local X with its sidewalks on ±Z, ends are closed at −X and the T-junction at −Z.
 */
interface Pieces {
  readonly straight: string;
  readonly tee: string;
  readonly cross: string;
  /** Zebra crossing next to big junctions. */
  readonly crossing?: string;
  /** Rounded dead end. */
  readonly end?: string;
}
const PAVED: Pieces = {
  straight: 'roads/tile-low',
  tee: 'roads/tile-low',
  cross: 'roads/tile-low',
};
const PIECES: Readonly<Record<RoadSurface, Pieces>> = {
  asphalt: {
    straight: 'roads/road-straight',
    tee: 'roads/road-intersection',
    cross: 'roads/road-crossroad',
    crossing: 'roads/road-crossing',
    end: 'roads/road-end-round',
  },
  concrete: PAVED,
  dirt: PAVED,
};
const TRAFFIC_LIGHT = 'roads/traffic-light';

/** Every kit model the roads use (to load before building). */
export const ROAD_MODELS: readonly string[] = [
  ...new Set(Object.values(PIECES).flatMap((p) => Object.values(p) as string[])),
  TRAFFIC_LIGHT,
];

/** Asphalt pieces are this much wider than the road's drawn width: the kit's sidewalks. */
const SIDEWALK_SCALE = 1.15;
/** World px per kit unit vertically (pieces are 0.02 units thick: a 1.2 px kerb). */
const HEIGHT_SCALE = 60;
/** Points closer than this are the same junction (px). */
const SNAP_PX = 2.5;
/** Bends gentler than this are left as they are; sharper than MAX_BEND aren't swept. */
const MIN_BEND = (3 * Math.PI) / 180;
const MAX_BEND = (120 * Math.PI) / 180;
/** Bends are swept in steps of at most this angle. */
const BEND_STEP = (12 * Math.PI) / 180;
/** Junctions at least this big get zebra crossings and traffic lights. */
const BIG_JUNCTION_PX = 120;
const DIRT_TINT = 0xb8946a;
/**
 * Heights (px) the pieces stand at: paving slabs (1.2 px thick) sink in so their tops stay
 * under the asphalt (0.6 px up its piece); junction aprons lie between the two.
 */
const ROAD_LIFT = 0.2;
const PATH_LIFT = -0.9;
const APRON_Y = 0.5;
const JUNCTION_LIFT = 0.5;
/** Asphalt top above a piece's base (px): decals lie just over it. */
const ASPHALT_TOP = 0.01 * HEIGHT_SCALE;
/** Share of straight pieces with a manhole / a drain grate (roads at least DECAL_ROAD_PX). */
const MANHOLES = 0.16;
const GRATES = 0.22;
const DECAL_ROAD_PX = 80;

/** A kit model placed by the roads (traffic lights), for the renderer's prop batches. */
export interface RoadProp {
  readonly model: string;
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly height: number;
}

interface Node {
  readonly x: number;
  readonly y: number;
  readonly segs: number[];
  /** A road ends here with a rounded cap (not cut off at a building). */
  capped: boolean;
}

interface Segment {
  a: number;
  b: number;
  /** Piece width with sidewalks (px). */
  readonly width: number;
  readonly lift: number;
  /** How much of each end is taken by a junction, bend or cap (px). */
  trimA: number;
  trimB: number;
  /** A zebra crossing at that end. */
  crossingA: boolean;
  crossingB: boolean;
}

const unit2 = (x: number, y: number): Vec2 => {
  const len = Math.hypot(x, y) || 1;
  return { x: x / len, y: y / len };
};

/**
 * Matrix placing a kit tile centred at (x, y): local X along `along` (scaled to `length`),
 * local Z across it (scaled to `width`), standing at height `lift`.
 */
function tileMatrix(
  x: number,
  y: number,
  along: Vec2,
  length: number,
  width: number,
  lift: number,
): THREE.Matrix4 {
  return new THREE.Matrix4().set(
    along.x * length,
    0,
    -along.y * width,
    x,
    0,
    HEIGHT_SCALE,
    0,
    lift,
    along.y * length,
    0,
    along.x * width,
    y,
    0,
    0,
    0,
    1,
  );
}

/** One road network (roads of one surface), joined at shared points. Exported for tests. */
export class Network {
  readonly nodes: Node[] = [];
  readonly segs: Segment[] = [];
  private readonly cells = new Map<string, number[]>();

  constructor(roads: readonly { road: RoadPath; lift: number }[], scale: number) {
    const seen = new Set<string>();
    for (const { road, lift } of roads) {
      const width = road.widthPx * scale;
      const ids = road.points.map((p) => this.nodeAt(p));
      const first = ids[0];
      const last = ids[ids.length - 1];
      if (first !== undefined && road.capStart) this.node(first).capped = true;
      if (last !== undefined && road.capEnd) this.node(last).capped = true;
      for (let i = 1; i < ids.length; i++) {
        const a = ids[i - 1];
        const b = ids[i];
        if (a === undefined || b === undefined || a === b) continue;
        const key = a < b ? `${String(a)}-${String(b)}` : `${String(b)}-${String(a)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        this.addSegment(a, b, width, lift);
      }
    }
    this.joinTees();
  }

  node(i: number): Node {
    const n = this.nodes[i];
    if (!n) throw new Error(`No road node ${String(i)}`);
    return n;
  }

  seg(i: number): Segment {
    const s = this.segs[i];
    if (!s) throw new Error(`No road segment ${String(i)}`);
    return s;
  }

  length(s: Segment): number {
    const a = this.node(s.a);
    const b = this.node(s.b);
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  /** Unit direction from node `from` along segment `s`. */
  dirFrom(s: Segment, from: number): Vec2 {
    const a = this.node(from);
    const b = this.node(s.a === from ? s.b : s.a);
    return unit2(b.x - a.x, b.y - a.y);
  }

  setTrim(s: Segment, at: number, trim: number, crossing = false): void {
    const t = Math.min(trim, this.length(s) * 0.45);
    if (s.a === at) {
      s.trimA = t;
      s.crossingA = crossing;
    } else {
      s.trimB = t;
      s.crossingB = crossing;
    }
  }

  private nodeAt(p: Vec2): number {
    const cx = Math.floor(p.x / 8);
    const cy = Math.floor(p.y / 8);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const i of this.cells.get(`${String(cx + dx)},${String(cy + dy)}`) ?? []) {
          const n = this.node(i);
          if (Math.hypot(n.x - p.x, n.y - p.y) <= SNAP_PX) return i;
        }
      }
    }
    const index = this.nodes.length;
    this.nodes.push({ x: p.x, y: p.y, segs: [], capped: false });
    const key = `${String(cx)},${String(cy)}`;
    const list = this.cells.get(key) ?? [];
    list.push(index);
    this.cells.set(key, list);
    return index;
  }

  private addSegment(a: number, b: number, width: number, lift: number): void {
    const index = this.segs.length;
    this.segs.push({
      a,
      b,
      width,
      lift,
      trimA: 0,
      trimB: 0,
      crossingA: false,
      crossingB: false,
    });
    this.node(a).segs.push(index);
    this.node(b).segs.push(index);
  }

  /** A road ending on the side of another (within its width) joins it as a T-junction. */
  private joinTees(): void {
    this.nodes.forEach((n, i) => {
      if (n.segs.length !== 1) return;
      for (let k = 0; k < this.segs.length; k++) {
        const seg = this.seg(k);
        if (seg.a === i || seg.b === i) continue;
        const a = this.node(seg.a);
        const b = this.node(seg.b);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        if (len2 < 1) continue;
        const t = ((n.x - a.x) * dx + (n.y - a.y) * dy) / len2;
        if (t <= 0 || t >= 1) continue;
        const px = a.x + dx * t;
        const py = a.y + dy * t;
        if (Math.hypot(px - n.x, py - n.y) > seg.width / 2) continue;
        const len = Math.sqrt(len2);
        if (t * len < 3 || (1 - t) * len < 3) continue;
        // Split the side road's segment at the point nearest the end, which becomes the joint.
        const end = seg.b;
        seg.b = i;
        this.node(end).segs.splice(this.node(end).segs.indexOf(k), 1, this.segs.length);
        n.segs.push(k);
        const index = this.segs.length;
        this.segs.push({ ...seg, a: i, b: end });
        n.segs.push(index);
        (n as { x: number; y: number }).x = px;
        (n as { x: number; y: number }).y = py;
        return;
      }
    });
  }
}

/** Kit geometry gathered per material and chunk of the map, then merged into few meshes. */
class RoadBatch {
  private readonly chunks = new Map<
    string,
    { material: THREE.Material; parts: THREE.BufferGeometry[] }
  >();

  add(material: THREE.Material, geometry: THREE.BufferGeometry, x: number, y: number): void {
    const key = `${material.uuid}|${chunkKey(x, y)}`;
    const entry = this.chunks.get(key) ?? { material, parts: [] };
    entry.parts.push(geometry);
    this.chunks.set(key, entry);
  }

  build(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const { material, parts } of this.chunks.values()) {
      if (parts.length === 0) continue;
      const merged = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, material);
      mesh.receiveShadow = true;
      out.push(mesh);
    }
    this.chunks.clear();
    return out;
  }
}

/** The road pieces' geometry (with uv, normal) as loaded, ready to copy. */
function template(assets: CityAssets, model: string): THREE.BufferGeometry {
  const g = assets.geometry(model);
  if (!g) throw new Error(`Road model "${model}" is not loaded`);
  return g;
}

/**
 * A flat unit disc painted with the colour of a kit tile's top (the sidewalk colour of the
 * paving slab): laid under junctions so roads meeting at odd angles leave pavement, not grass.
 */
function apronTemplate(slab: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = slab.getAttribute('position');
  const uv = slab.getAttribute('uv');
  let top = 0;
  for (let i = 1; i < pos.count; i++) if (pos.getY(i) > pos.getY(top)) top = i;
  const disc = new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2);
  const uvs = disc.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, uv.getX(top), uv.getY(top));
  return disc;
}

/**
 * Sweeps a straight piece round a bend: the cross-section turns about the inner corner `c`
 * (starting along `start`, from `c` to the outer edge) by `angle`, towards the turn's side
 * (`turn`: +1 turning towards the travel direction's +Z side, −1 the other way), like the
 * kit's own curves.
 */
function bendGeometry(
  straight: THREE.BufferGeometry,
  c: Vec2,
  start: Vec2,
  angle: number,
  turn: 1 | -1,
  width: number,
  lift: number,
): THREE.BufferGeometry[] {
  const steps = Math.max(1, Math.ceil(angle / BEND_STEP));
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < steps; k++) {
    const g = straight.clone();
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
    for (let i = 0; i < pos.count; i++) {
      const phi = turn * ((k + pos.getX(i) + 0.5) / steps) * angle;
      const cos = Math.cos(phi);
      const sin = Math.sin(phi);
      // Outwards from the inner corner, and the direction of travel round the bend.
      const rx = start.x * cos - start.y * sin;
      const ry = start.x * sin + start.y * cos;
      const tx = -ry * turn;
      const ty = rx * turn;
      const r = (0.5 - turn * pos.getZ(i)) * width;
      pos.setXYZ(i, c.x + rx * r, lift + pos.getY(i) * HEIGHT_SCALE, c.y + ry * r);
      if (nrm) {
        // Local X follows the travel direction; local Z points inwards (+1) or outwards (−1).
        const nx = nrm.getX(i);
        const nz = nrm.getZ(i);
        const wx = nx * tx - nz * turn * rx;
        const wz = nx * ty - nz * turn * ry;
        const ny = nrm.getY(i) / HEIGHT_SCALE;
        const len = Math.hypot(wx / width, ny, wz / width) || 1;
        nrm.setXYZ(i, wx / width / len, ny / len, wz / width / len);
      }
    }
    parts.push(g);
  }
  return parts;
}

/**
 * The kit's road material with surface detail laid over its flat colours, projected from above
 * in world space on upward faces (kerb sides stay plain). The palette colour says what a pixel
 * is: dark grey asphalt gets grain and wear, the paler lane paint is worn patchy, and sidewalks
 * and paths become paving slabs; a dirt material gets gravel instead.
 */
function roadSurface(
  kit: THREE.MeshLambertMaterial,
  textures: RoadTextures,
  dirt: boolean,
): THREE.MeshLambertMaterial {
  const material = kit.clone();
  if (dirt) material.color = new THREE.Color(DIRT_TINT);
  const uniforms = {
    uRoadDetail: { value: textures.detail },
    uRoadWear: { value: textures.wear },
    uRoadDirt: { value: dirt ? 1 : 0 },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vRoadPos;\nvarying float vRoadUp;',
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
  vRoadPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vRoadUp = normalize(mat3(modelMatrix) * objectNormal).y;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vRoadPos;
varying float vRoadUp;
uniform sampler2D uRoadDetail;
uniform sampler2D uRoadWear;
uniform float uRoadDirt;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
  {
    vec2 wp = vRoadPos.xz;
    float up = smoothstep(0.55, 0.9, abs(vRoadUp));
    float lum = dot(sampledDiffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    // Large, slow variation so long roads don't look stamped.
    float large = mix(1.0, texture2D(uRoadDetail, wp / 3000.0).r * 2.0, 0.6);
    // Wear is sampled turned and at another scale, so it never repeats with the grain.
    float wear = texture2D(uRoadWear, mat2(0.799, -0.602, 0.602, 0.799) * wp / 420.0).r * 2.0;
    // Everything is sampled before choosing (texture lookups in branches break mip selection).
    float gravel = texture2D(uRoadDetail, wp / 90.0).b * 2.0;
    float grain = texture2D(uRoadDetail, wp / 110.0).r * 2.0;
    float fine = texture2D(uRoadDetail, wp / 36.0).r;
    float slabs = texture2D(uRoadDetail, wp / 72.0).g * 2.0;
    float paint = smoothstep(0.78, 1.08, wear + (fine - 0.5));
    float isAsphalt = 1.0 - step(0.2, lum);
    float isPaint = step(0.2, lum) * (1.0 - step(0.34, lum));
    float isPaving = step(0.34, lum);
    float m = mix(
      isAsphalt * grain * wear * large + isPaint + isPaving * slabs,
      gravel * large,
      uRoadDirt
    );
    vec3 asphalt = vec3(0.133, 0.147, 0.216) * wear;
    diffuseColor.rgb = mix(
      diffuseColor.rgb,
      asphalt,
      (1.0 - paint) * 0.55 * up * isPaint * (1.0 - uRoadDirt)
    );
    diffuseColor.rgb *= mix(1.0, m, up);
  }`,
      );
  };
  return material;
}

/** A flat decal: one half of the decal texture on a unit square, facing up. */
function decalTemplate(half: 0 | 1): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, (uv.getX(i) + half) / 2);
  return g;
}

/** Deterministic 0..1 for a piece of road (decal placement). */
const hash01 = (a: number, b: number): number => {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/**
 * Roads built from Kenney's City Kit (Roads): straight pieces laid along every road, swept
 * into curves at bends, T and cross junction pieces where roads meet, zebra crossings and
 * traffic lights at big junctions, and rounded dead ends. Concrete and dirt paths are the
 * kit's paving slabs. Surfaces get asphalt, paving and gravel detail, and the asphalt manhole
 * covers and drain grates. Returns the meshes and the traffic lights to place.
 */
export function buildRoads(
  roads: readonly RoadPath[],
  assets: CityAssets,
  textures: RoadTextures,
): { group: THREE.Group; props: RoadProp[] } {
  const group = new THREE.Group();
  group.name = 'roads';
  const props: RoadProp[] = [];
  const kit = assets.material('roads');
  if (!kit) throw new Error('Road kit material is not loaded');
  const paved = roadSurface(kit, textures, false);
  const materials: Readonly<Record<RoadSurface, THREE.Material>> = {
    asphalt: paved,
    concrete: paved,
    dirt: roadSurface(kit, textures, true),
  };
  const decals = new THREE.MeshLambertMaterial({
    map: textures.decals,
    alphaTest: 0.5,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const batch = new RoadBatch();

  // Narrow roads first, so wider ones draw over them where they overlap (slightly higher);
  // paths lie under the roads.
  const sorted = [...roads].sort((a, b) => a.widthPx - b.widthPx);
  for (const surface of ['asphalt', 'concrete', 'dirt'] as const) {
    const base = surface === 'asphalt' ? ROAD_LIFT : PATH_LIFT;
    const list = sorted
      .filter((r) => r.surface === surface)
      .map((road, k, all) => ({ road, lift: base + (k / Math.max(1, all.length)) * 0.12 }));
    if (list.length === 0) continue;
    buildNetwork(
      new Network(list, surface === 'asphalt' ? SIDEWALK_SCALE : 1),
      PIECES[surface],
      materials[surface],
      assets,
      batch,
      surface === 'asphalt' ? { props, decals } : null,
    );
  }
  for (const mesh of batch.build()) group.add(mesh);
  return { group, props };
}

function buildNetwork(
  net: Network,
  pieces: Pieces,
  material: THREE.Material,
  assets: CityAssets,
  batch: RoadBatch,
  /** Asphalt only: traffic lights to place, and the decal material. */
  street: { props: RoadProp[]; decals: THREE.Material } | null,
): void {
  const props = street?.props ?? null;
  const place = (model: string, m: THREE.Matrix4) => {
    const g = template(assets, model).clone().applyMatrix4(m);
    batch.add(material, g, m.elements[12], m.elements[14]);
  };
  const straight = template(assets, pieces.straight);
  const apron = props ? apronTemplate(template(assets, PAVED.straight)) : null;
  const manhole = decalTemplate(0);
  const grate = decalTemplate(1);
  /** A decal lying on the asphalt of a straight piece (`across` from its centre line). */
  const decal = (
    shape: THREE.BufferGeometry,
    at: Vec2,
    d: Vec2,
    across: number,
    size: readonly [number, number],
    lift: number,
  ) => {
    if (!street) return;
    const x = at.x - d.y * across;
    const y = at.y + d.x * across;
    const m = tileMatrix(x, y, d, size[0], size[1], lift + ASPHALT_TOP + 0.05);
    // Flat: the decal has no height to scale.
    m.elements[5] = 1;
    batch.add(street.decals, shape.clone().applyMatrix4(m), x, y);
  };

  net.nodes.forEach((node, i) => {
    const segs = node.segs.map((k) => net.seg(k));
    const dirs = segs.map((s) => net.dirFrom(s, i));
    if (segs.length >= 3) {
      junction(node, i, segs, dirs);
    } else if (segs.length === 2) {
      bend(node, i, segs, dirs);
    } else if (segs.length === 1 && node.capped && pieces.end) {
      const [s] = segs;
      const [d] = dirs;
      if (!s || !d) return;
      net.setTrim(s, i, s.width);
      const len = s.a === i ? s.trimA : s.trimB;
      place(
        pieces.end,
        tileMatrix(node.x + (d.x * len) / 2, node.y + (d.y * len) / 2, d, len, s.width, s.lift),
      );
    }
  });

  net.segs.forEach((s, segIndex) => {
    const a = net.node(s.a);
    const d = net.dirFrom(s, s.a);
    const free = net.length(s) - s.trimA - s.trimB;
    if (free <= 0.5) return;
    const n = Math.max(1, Math.round(free / s.width));
    const step = free / n;
    for (let k = 0; k < n; k++) {
      const along = s.trimA + step * (k + 0.5);
      const zebra =
        pieces.crossing !== undefined &&
        n >= 3 &&
        ((k === 0 && s.crossingA) || (k === n - 1 && s.crossingB));
      const at = { x: a.x + d.x * along, y: a.y + d.y * along };
      place(
        zebra && pieces.crossing ? pieces.crossing : pieces.straight,
        tileMatrix(at.x, at.y, d, step, s.width, s.lift),
      );
      if (zebra || s.width < DECAL_ROAD_PX * SIDEWALK_SCALE) continue;
      // Manholes in the lanes; drain grates in the gutter by either kerb.
      const roll = hash01(segIndex, k);
      if (roll < MANHOLES) {
        const lane = (hash01(k, segIndex) - 0.5) * 0.4 * s.width;
        decal(manhole, at, d, lane, [22, 22], s.lift);
      } else if (roll < MANHOLES + GRATES) {
        const side = hash01(segIndex + 7, k) < 0.5 ? -1 : 1;
        decal(grate, at, d, side * (0.4 * s.width - 9), [20, 14], s.lift);
      }
    }
  });

  /**
   * A junction tile, square to the widest road (or the through road it is part of), with the
   * roads trimmed back to its edges; a road entering at an angle runs on under the tile so its
   * corners reach the edge.
   */
  function junction(node: Node, i: number, segs: Segment[], dirs: Vec2[]): void {
    let main = 0;
    segs.forEach((s, k) => {
      const best = segs[main];
      if (best && (s.width > best.width || (s.width === best.width && k < main))) main = k;
    });
    let u = dirs[main] ?? { x: 1, y: 0 };
    // The road continuing straight on from the widest one: square to both halves.
    let partner: Vec2 | null = null;
    for (const [k, d] of dirs.entries()) {
      if (
        k !== main &&
        d.x * u.x + d.y * u.y < (partner ? partner.x * u.x + partner.y * u.y : -0.8)
      )
        partner = d;
    }
    if (partner) u = unit2(u.x - partner.x, u.y - partner.y);
    const v = { x: -u.y, y: u.x };
    const size = Math.max(...segs.map((s) => s.width));
    const big = size >= BIG_JUNCTION_PX && props !== null;
    // Which side of the square each road leaves by (0 +u, 1 +v, 2 −u, 3 −v).
    const sides = new Set<number>();
    segs.forEach((s, k) => {
      const d = dirs[k];
      if (!d) return;
      const du = d.x * u.x + d.y * u.y;
      const dv = d.x * v.x + d.y * v.y;
      sides.add(Math.abs(du) >= Math.abs(dv) ? (du >= 0 ? 0 : 2) : dv >= 0 ? 1 : 3);
      const cos = Math.max(Math.abs(du), Math.abs(dv), 0.5);
      const tan = Math.sqrt(1 - cos * cos) / cos;
      net.setTrim(s, i, Math.max(0, size / 2 / cos - (s.width / 2) * tan), big);
    });
    const lift = JUNCTION_LIFT;
    // A tee's apron keeps off the grass behind its closed side.
    let apronAt: Vec2 = node;
    if (segs.length === 3 && sides.size === 3) {
      const closed = [0, 1, 2, 3].find((side) => !sides.has(side)) ?? 3;
      const towards = [u, v, { x: -u.x, y: -u.y }, { x: -v.x, y: -v.y }][closed] ?? v;
      // The tee's closed side is its local −Z.
      const along = { x: -towards.y, y: towards.x };
      place(pieces.tee, tileMatrix(node.x, node.y, along, size, size, lift));
      apronAt = { x: node.x - towards.x * size * 0.25, y: node.y - towards.y * size * 0.25 };
    } else {
      place(pieces.cross, tileMatrix(node.x, node.y, u, size, size, lift));
    }
    if (apron) {
      const r = size * 0.75;
      const m = new THREE.Matrix4()
        .makeTranslation(apronAt.x, APRON_Y, apronAt.y)
        .scale(new THREE.Vector3(r, 1, r));
      batch.add(material, apron.clone().applyMatrix4(m), node.x, node.y);
    }
    if (!big) return;
    // Traffic lights on two opposite corners, facing into the junction.
    const corner = size / 2 - size * 0.05;
    for (const sign of [1, -1]) {
      const x = node.x + (u.x + v.x) * corner * sign;
      const y = node.y + (u.y + v.y) * corner * sign;
      const tx = node.x - x;
      const ty = node.y - y;
      props.push({ model: TRAFFIC_LIGHT, x, y, angle: Math.atan2(ty, -tx), height: 64 });
    }
  }

  /** Two roads meeting at an angle: a curved piece swept round the inside corner. */
  function bend(node: Node, i: number, segs: Segment[], dirs: Vec2[]): void {
    const [s1, s2] = segs;
    const [d1, d2] = dirs;
    if (!s1 || !s2 || !d1 || !d2) return;
    // Travelling in along s1 and out along s2.
    const a = { x: -d1.x, y: -d1.y };
    const b = d2;
    const angle = Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y)));
    if (angle < MIN_BEND || angle > MAX_BEND) return;
    const width = Math.max(s1.width, s2.width);
    const turn: 1 | -1 = a.x * b.y - a.y * b.x >= 0 ? 1 : -1;
    const n = { x: -a.y * turn, y: a.x * turn };
    const trim = (width / 2) * Math.tan(angle / 2);
    net.setTrim(s1, i, trim);
    net.setTrim(s2, i, trim);
    const c = {
      x: node.x - a.x * trim + (n.x * width) / 2,
      y: node.y - a.y * trim + (n.y * width) / 2,
    };
    const lift = Math.max(s1.lift, s2.lift) + 0.02;
    for (const g of bendGeometry(straight, c, { x: -n.x, y: -n.y }, angle, turn, width, lift)) {
      batch.add(material, g, node.x, node.y);
    }
  }
}
