import { z } from 'zod';
import { prop, type TiledObjectSpec } from './tiledWriter';

/**
 * Building footprints for the 3D city: an optional `buildings` object layer of tile-aligned
 * rectangles, grouped into buildings by id. Purely visual — collision and interiors live in the
 * tile layers — so maps without the layer still play (footprints are then derived from roofs).
 */
export const BUILDING_LAYER_NAME = 'buildings';

/** What a building looks like from outside; picks the Kenney city-kit models that stand in for it. */
export const BUILDING_KINDS = ['house', 'shop', 'office', 'civic', 'industrial'] as const;
export type BuildingKind = (typeof BUILDING_KINDS)[number];

/** Model roles in the 3D city catalog: building kinds, road pieces, street lamps and props. */
export type CityModelKind = BuildingKind | 'road' | 'lamp' | 'prop';

export interface TileRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface BuildingFootprint {
  readonly id: number;
  readonly kind: BuildingKind;
  /** Storeys above ground (1 = ground floor only). */
  readonly levels: number;
  /** Disjoint rectangles covering the footprint, largest first. */
  readonly rects: readonly TileRect[];
}

/** One model of a Kenney 3D city kit (see tools/src/assets/cityModels.ts). */
export interface CityModelSpec {
  readonly id: string;
  readonly kit: string;
  /** URL of the GLB, relative to the site root. */
  readonly file: string;
  /** Bounding box size and minimum corner in model units (Y up, front facing +Z). */
  readonly size: readonly [number, number, number];
  readonly min: readonly [number, number, number];
  readonly floors: number;
  readonly kinds: readonly CityModelKind[];
}

/** An animated character model (Kenney Mini Characters). */
export interface CityCharacterSpec {
  readonly id: string;
  readonly file: string;
  readonly gender: 'male' | 'female';
}

export interface CityModelCatalog {
  readonly version: 1;
  /** Shared colour map per kit; kits without one are coloured per vertex. */
  readonly kits: Record<string, { readonly texture?: string }>;
  readonly models: CityModelSpec[];
  readonly characters: CityCharacterSpec[];
}

export const BUILDING_LIMITS = { MAX_RECTS: 50_000, MAX_LEVELS: 100 } as const;

export class BuildingLayerError extends Error {
  override readonly name = 'BuildingLayerError';
}

const propertySchema = z.object({
  name: z.string(),
  value: z.union([z.string(), z.number(), z.boolean()]),
});
const rectObjectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  properties: z.array(propertySchema).optional(),
});
const rectPropsSchema = z.object({
  building: z.number().int().nonnegative(),
  // Not `kind`: that property marks game objects (doors, signs…) for parseWorldMap.
  buildingKind: z.enum(BUILDING_KINDS),
  levels: z.number().int().min(1).max(BUILDING_LIMITS.MAX_LEVELS),
});
const mapSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  layers: z.array(
    z.object({
      type: z.string(),
      name: z.string(),
      objects: z.array(z.unknown()).max(BUILDING_LIMITS.MAX_RECTS).optional(),
    }),
  ),
});

/** Tiled objects for a building (one rectangle each), as written by the content pipeline. */
export function buildingObjects(b: BuildingFootprint, tileSize: number): TiledObjectSpec[] {
  return b.rects.map((r) => ({
    name: 'building',
    x: r.x * tileSize,
    y: r.y * tileSize,
    width: r.w * tileSize,
    height: r.h * tileSize,
    properties: [
      prop('building', 'int', b.id),
      prop('buildingKind', 'string', b.kind),
      prop('levels', 'int', b.levels),
    ],
  }));
}

/**
 * Reads the optional `buildings` layer. Returns null when the map has none. Map files are
 * untrusted: rectangles must be tile-aligned, inside the map, and agree on their building.
 */
export function parseBuildings(json: unknown, tileSize: number): BuildingFootprint[] | null {
  const map = mapSchema.safeParse(json);
  if (!map.success) throw new BuildingLayerError(`Invalid map:\n${z.prettifyError(map.error)}`);
  const layer = map.data.layers.find(
    (l) => l.type === 'objectgroup' && l.name === BUILDING_LAYER_NAME,
  );
  if (!layer) return null;

  const byId = new Map<number, { kind: BuildingKind; levels: number; rects: TileRect[] }>();
  (layer.objects ?? []).forEach((raw, i) => {
    const obj = rectObjectSchema.safeParse(raw);
    if (!obj.success) throw new BuildingLayerError(`Building #${i}: ${z.prettifyError(obj.error)}`);
    const props = rectPropsSchema.safeParse(
      Object.fromEntries((obj.data.properties ?? []).map((p) => [p.name, p.value])),
    );
    if (!props.success) {
      throw new BuildingLayerError(`Building #${i}: ${z.prettifyError(props.error)}`);
    }
    const { x, y, width, height } = obj.data;
    const rect = { x: x / tileSize, y: y / tileSize, w: width / tileSize, h: height / tileSize };
    if (![rect.x, rect.y, rect.w, rect.h].every(Number.isInteger)) {
      throw new BuildingLayerError(`Building #${i}: not aligned to tiles`);
    }
    if (
      rect.x < 0 ||
      rect.y < 0 ||
      rect.x + rect.w > map.data.width ||
      rect.y + rect.h > map.data.height
    ) {
      throw new BuildingLayerError(`Building #${i}: outside the map`);
    }
    const { building, buildingKind: kind, levels } = props.data;
    const entry = byId.get(building);
    if (!entry) byId.set(building, { kind, levels, rects: [rect] });
    else if (entry.kind !== kind || entry.levels !== levels) {
      throw new BuildingLayerError(`Building #${i}: parts of building ${building} disagree`);
    } else entry.rects.push(rect);
  });
  return [...byId].map(([id, b]) => ({ id, ...b }));
}

/**
 * Covers a set of cells with disjoint rectangles, greedily taking the largest remaining one
 * (so a rotated, staircase-edged footprint becomes one big block plus thin strips).
 */
export function decomposeRects(cells: Iterable<number>, widthTiles: number): TileRect[] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const list: number[] = [];
  for (const i of cells) {
    const x = i % widthTiles;
    const y = Math.floor(i / widthTiles);
    list.push(i);
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  if (list.length === 0) return [];
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const mask = new Uint8Array(w * h);
  for (const i of list) mask[(Math.floor(i / widthTiles) - y0) * w + ((i % widthTiles) - x0)] = 1;

  const rects: TileRect[] = [];
  const heights = new Int32Array(w);
  const stack: number[] = [];
  let remaining = list.length;
  while (remaining > 0) {
    // Largest rectangle of set cells (histogram method, O(w·h)).
    heights.fill(0);
    let best = { area: 0, x: 0, y: 0, w: 0, h: 0 };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) heights[x] = mask[y * w + x] ? (heights[x] ?? 0) + 1 : 0;
      stack.length = 0;
      for (let x = 0; x <= w; x++) {
        const cur = x < w ? (heights[x] ?? 0) : 0;
        while (stack.length > 0 && (heights[stack[stack.length - 1] ?? 0] ?? 0) >= cur) {
          const top = stack.pop() ?? 0;
          const height = heights[top] ?? 0;
          const left = stack.length > 0 ? (stack[stack.length - 1] ?? 0) + 1 : 0;
          const area = height * (x - left);
          if (area > best.area) best = { area, x: left, y: y - height + 1, w: x - left, h: height };
        }
        stack.push(x);
      }
    }
    if (best.area === 0) break;
    for (let y = best.y; y < best.y + best.h; y++) {
      for (let x = best.x; x < best.x + best.w; x++) mask[y * w + x] = 0;
    }
    remaining -= best.area;
    rects.push({ x: best.x + x0, y: best.y + y0, w: best.w, h: best.h });
  }
  return rects;
}

export interface RoofScan {
  readonly widthTiles: number;
  readonly heightTiles: number;
  /** 1 where the roofs layer has a tile. */
  readonly roofed: Uint8Array;
  /** 1 where the roof tile is an upper-floor facade (the ¾ view's storey rows). */
  readonly facade: Uint8Array;
  /** The ground-floor wall or door right below a roof edge belongs to the building. */
  readonly isWall: (index: number) => boolean;
}

/**
 * Footprints for maps without a `buildings` layer (hand-made and editor maps): touching roof
 * tiles form one building, plus the ground-floor facade row the ¾ view leaves uncovered.
 * Storeys are read back from the facade rows painted on the roof.
 */
export function deriveBuildingsFromRoofs(scan: RoofScan): BuildingFootprint[] {
  const { widthTiles: W, heightTiles: H, roofed, facade } = scan;
  const seen = new Uint8Array(W * H);
  const buildings: BuildingFootprint[] = [];
  for (let start = 0; start < W * H; start++) {
    if (!roofed[start] || seen[start]) continue;
    const cells: number[] = [];
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const i = stack.pop() ?? 0;
      cells.push(i);
      const x = i % W;
      const y = Math.floor(i / W);
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const n = ny * W + nx;
        if (roofed[n] && !seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    let facadeRows = 0;
    const footprint = new Set(cells);
    for (const i of cells) {
      const below = i + W;
      if (i < W * (H - 1) && !roofed[below] && scan.isWall(below)) footprint.add(below);
      if (facade[i] && (i < W || !facade[i - W])) {
        let run = 0;
        for (let j = i; j < W * H && facade[j]; j += W) run++;
        facadeRows = Math.max(facadeRows, run);
      }
    }
    const levels = facadeRows === 0 ? 1 : facadeRows === 1 ? 3 : facadeRows === 2 ? 5 : 9;
    const kind: BuildingKind = levels >= 6 ? 'office' : footprint.size <= 120 ? 'house' : 'civic';
    buildings.push({ id: buildings.length, kind, levels, rects: decomposeRects(footprint, W) });
  }
  return buildings;
}
