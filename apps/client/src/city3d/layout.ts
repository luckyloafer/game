import type { BuildingFootprint, CityModelSpec, TileRect } from '@lifesim/shared';

/** World px one storey is tall (≈2.7 m at 2 m per 32 px tile). */
export const STOREY_HEIGHT = 128 / 3;
/** Kenney's city kits use a ~0.42 unit storey; this makes one model unit this many world px. */
export const MODEL_UNIT = STOREY_HEIGHT / 0.42;

const TUNING = {
  /** Above this many storeys each extra one counts half, so towers don't swallow the screen. */
  FULL_STOREYS: 4,
  /** Rectangles thinner than this (tiles) are walls/strips: plain boxes, not models. */
  MIN_MODEL_TILES: 3,
  /** Lots may be this much larger than the model's natural footprint before it is repeated. */
  LOT_STRETCH: 1.4,
  /** Podium under the models (storeys), hiding gaps between them. */
  PODIUM_STOREYS: 0.35,
  /** Homes of up to this many storeys prefer the suburban kit. */
  SUBURBAN_MAX_LEVELS: 2,
} as const;

/** Storeys drawn for a building (tall ones are compressed). */
export function drawnStoreys(levels: number): number {
  const full = TUNING.FULL_STOREYS;
  return levels <= full ? levels : full + (levels - full) / 2;
}

/** A model stretched over a lot (world px; x/y = north-west corner on the ground). */
export interface ModelPlacement {
  readonly building: number;
  readonly model: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly d: number;
  /** World px per model unit vertically. */
  readonly scaleZ: number;
}

/** A plain block (world px). */
export interface BoxPlacement {
  readonly building: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly d: number;
  readonly h: number;
  /** Kit whose wall/roof colours the box borrows. */
  readonly kit: string;
}

export interface CityLayout {
  readonly models: ModelPlacement[];
  readonly boxes: BoxPlacement[];
  /** Height (world px) of each building, by id. */
  readonly heights: ReadonlyMap<number, number>;
}

const hash01 = (a: number, b: number): number => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};

/** The model that best stands in for a building: right kind, closest storeys and shape. */
export function chooseModel(
  b: BuildingFootprint,
  main: TileRect,
  models: readonly CityModelSpec[],
): CityModelSpec | undefined {
  const storeys = drawnStoreys(b.levels);
  const aspect = main.w / main.h;
  const scored = models
    .filter((m) => m.kinds.includes(b.kind))
    .map((m) => {
      let score = Math.abs(m.floors - storeys);
      score += Math.abs(Math.log(m.size[0] / m.size[2] / aspect)) * 0.5;
      if (b.kind === 'house' && m.kit === 'suburban' && b.levels <= TUNING.SUBURBAN_MAX_LEVELS) {
        score -= 1;
      }
      return { m, score };
    })
    .sort((p, q) => p.score - q.score || (p.m.id < q.m.id ? -1 : 1));
  const best = scored[0];
  if (!best) return undefined;
  // Vary the look between similar buildings: any model nearly as good may be picked.
  const close = scored.filter((s) => s.score <= best.score + 0.35);
  return close[Math.floor(hash01(b.id, 7) * close.length)]?.m;
}

/** Splits `length` px into lots about `natural` px long (stretching each up to LOT_STRETCH). */
const lotCount = (length: number, natural: number) =>
  Math.max(1, Math.round(length / (natural * TUNING.LOT_STRETCH)));

/**
 * Lays out the 3D city: every footprint rectangle thick enough gets the building's model
 * repeated over lots (each stretched to fill its lot exactly), standing on a low podium; thin
 * strips (the staircase edges of rotated footprints) become plain blocks of the same height.
 */
export function layoutCity(
  buildings: readonly BuildingFootprint[],
  models: readonly CityModelSpec[],
  tileSize: number,
): CityLayout {
  const out: CityLayout = { models: [], boxes: [], heights: new Map() };
  for (const b of buildings) {
    const main = b.rects[0];
    if (!main) continue;
    const model = chooseModel(b, main, models);
    const storeys = drawnStoreys(b.levels);
    const height = storeys * STOREY_HEIGHT;
    (out.heights as Map<number, number>).set(b.id, height);
    const kit = model?.kit ?? 'commercial';
    for (const r of b.rects) {
      const x = r.x * tileSize;
      const y = r.y * tileSize;
      const w = r.w * tileSize;
      const d = r.h * tileSize;
      const thin = Math.min(r.w, r.h) < TUNING.MIN_MODEL_TILES;
      if (!model || (thin && r === main)) {
        out.boxes.push({ building: b.id, x, y, w, d, h: height * 0.92, kit });
        continue;
      }
      if (thin) {
        // Staircase edges of rotated footprints: a low ledge, so they don't hide the facades.
        out.boxes.push({ building: b.id, x, y, w, d, h: Math.min(height, STOREY_HEIGHT), kit });
        continue;
      }
      const nx = lotCount(w, model.size[0] * MODEL_UNIT);
      const ny = lotCount(d, model.size[2] * MODEL_UNIT);
      const scaleZ = height / model.size[1];
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          out.models.push({
            building: b.id,
            model: model.id,
            x: x + (w * i) / nx,
            y: y + (d * j) / ny,
            w: w / nx,
            d: d / ny,
            scaleZ,
          });
        }
      }
      out.boxes.push({
        building: b.id,
        x,
        y,
        w,
        d,
        h: Math.min(height, TUNING.PODIUM_STOREYS * STOREY_HEIGHT),
        kit,
      });
    }
  }
  return out;
}

/** A building block in world px: ground rectangle (x, y = north-west corner) and height. */
export interface Block {
  readonly building: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly h: number;
}

/**
 * Whether the segment from `a` to `b` passes through a block. Points are (x, y, z) with x/y on
 * the ground (world px) and z the height.
 */
export function segmentHitsBlock(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
  box: Block,
): boolean {
  let t0 = 0;
  let t1 = 1;
  const axes: [number, number, number, number][] = [
    [a.x, b.x - a.x, box.x0, box.x1],
    [a.y, b.y - a.y, box.y0, box.y1],
    [a.z, b.z - a.z, 0, box.h],
  ];
  for (const [o, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-9) {
      if (o < lo || o > hi) return false;
      continue;
    }
    let ta = (lo - o) / d;
    let tb = (hi - o) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}
