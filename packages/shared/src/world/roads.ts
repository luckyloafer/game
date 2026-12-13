import { z } from 'zod';
import type { Vec2 } from '../math/vector';

export const ROAD_LAYER_NAME = 'roads';

export const ROAD_SURFACES = ['asphalt', 'concrete', 'dirt'] as const;
export type RoadSurface = (typeof ROAD_SURFACES)[number];

/** A smooth road centre-line in world pixels. Purely visual: walkability lives in the tiles. */
export interface RoadPath {
  readonly surface: RoadSurface;
  readonly widthPx: number;
  readonly centerLine: boolean;
  /** Round caps at the ends. False where the road was cut at a building. */
  readonly capStart: boolean;
  readonly capEnd: boolean;
  readonly points: readonly Vec2[];
}

const LIMITS = { MAX_ROADS: 20_000, MAX_POINTS_PER_ROAD: 5_000, MAX_WIDTH_PX: 640, MAX_COORD: 1e6 };

const coord = z.number().min(-LIMITS.MAX_COORD).max(LIMITS.MAX_COORD);
const propertySchema = z.object({
  name: z.string(),
  value: z.union([z.string(), z.number(), z.boolean()]),
});
const roadObjectSchema = z.object({
  x: coord,
  y: coord,
  polyline: z
    .array(z.object({ x: coord, y: coord }))
    .min(2)
    .max(LIMITS.MAX_POINTS_PER_ROAD),
  properties: z.array(propertySchema).optional(),
});
const roadPropsSchema = z.object({
  surface: z.enum(ROAD_SURFACES),
  width: z.number().positive().max(LIMITS.MAX_WIDTH_PX),
  centerLine: z.boolean().default(false),
  capStart: z.boolean().default(true),
  capEnd: z.boolean().default(true),
});
const mapSchema = z.object({
  layers: z.array(
    z.object({
      type: z.string(),
      name: z.string(),
      objects: z.array(z.unknown()).max(LIMITS.MAX_ROADS).optional(),
    }),
  ),
});

export class RoadLayerError extends Error {
  override readonly name = 'RoadLayerError';
}

/**
 * Marks tiles whose centre lies on a road (within half its width), row-major. Used to keep
 * plazas, decorations and the like off the roads.
 */
export function rasterizeRoads(
  roads: readonly RoadPath[],
  widthTiles: number,
  heightTiles: number,
  tileSize: number,
): Uint8Array {
  const mask = new Uint8Array(widthTiles * heightTiles);
  for (const road of roads) {
    const r = road.widthPx / 2;
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1];
      const b = road.points[i];
      if (!a || !b) continue;
      const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - r) / tileSize));
      const x1 = Math.min(widthTiles - 1, Math.floor((Math.max(a.x, b.x) + r) / tileSize));
      const y0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - r) / tileSize));
      const y1 = Math.min(heightTiles - 1, Math.floor((Math.max(a.y, b.y) + r) / tileSize));
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const px = (x + 0.5) * tileSize;
          const py = (y + 0.5) * tileSize;
          const t =
            len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2));
          if (Math.hypot(px - (a.x + dx * t), py - (a.y + dy * t)) <= r) {
            mask[y * widthTiles + x] = 1;
          }
        }
      }
    }
  }
  return mask;
}

/**
 * Reads the optional `roads` object layer (Tiled polylines) of a map. Maps without one have no
 * vector roads. Treat map files as untrusted input: everything is validated and bounded.
 */
export function parseRoads(json: unknown): RoadPath[] {
  const map = mapSchema.safeParse(json);
  if (!map.success) throw new RoadLayerError(`Invalid map:\n${z.prettifyError(map.error)}`);
  const layer = map.data.layers.find((l) => l.type === 'objectgroup' && l.name === ROAD_LAYER_NAME);
  if (!layer) return [];

  return (layer.objects ?? []).map((raw, i) => {
    const obj = roadObjectSchema.safeParse(raw);
    if (!obj.success) throw new RoadLayerError(`Road #${i}: ${z.prettifyError(obj.error)}`);
    const props = roadPropsSchema.safeParse(
      Object.fromEntries((obj.data.properties ?? []).map((p) => [p.name, p.value])),
    );
    if (!props.success) throw new RoadLayerError(`Road #${i}: ${z.prettifyError(props.error)}`);
    const { x, y } = obj.data;
    return {
      surface: props.data.surface,
      widthPx: props.data.width,
      centerLine: props.data.centerLine,
      capStart: props.data.capStart,
      capEnd: props.data.capEnd,
      points: obj.data.polyline.map((p) => ({ x: x + p.x, y: y + p.y })),
    };
  });
}
