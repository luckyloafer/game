import { TILE_SIZE } from '../constants/game';
import type { Vec2 } from '../math/vector';
import type { CollisionGrid } from './CollisionGrid';

export interface TilePoint {
  readonly x: number;
  readonly y: number;
}

/** Max search distance (tiles) when snapping a teleport target to a valid tile. */
export const TELEPORT_SEARCH_RADIUS = 24;

export const tileOf = (p: Vec2): TilePoint => ({
  x: Math.floor(p.x / TILE_SIZE),
  y: Math.floor(p.y / TILE_SIZE),
});

/** Feet position for a character standing in a tile (same convention as map spawns). */
export const standingPointInTile = (t: TilePoint): Vec2 => ({
  x: (t.x + 0.5) * TILE_SIZE,
  y: (t.y + 1) * TILE_SIZE - 8,
});

/**
 * Tiles reachable on foot from `start`, treating doors (runtime blockers) as passable since
 * they can be opened. Used to stop teleports into sealed rooms, lakes or behind walls.
 */
export function computeReachableTiles(grid: CollisionGrid, start: TilePoint): Uint8Array {
  const { widthTiles: w, heightTiles: h } = grid;
  const reachable = new Uint8Array(w * h);
  if (grid.isStaticBlockedTile(start.x, start.y)) return reachable;
  const queue = [start.y * w + start.x];
  reachable[start.y * w + start.x] = 1;
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head] ?? 0;
    const x = i % w;
    const y = (i - x) / w;
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      if (grid.isStaticBlockedTile(nx, ny)) continue;
      const n = ny * w + nx;
      if (reachable[n] === 1) continue;
      reachable[n] = 1;
      queue.push(n);
    }
  }
  return reachable;
}

/**
 * Nearest tile to `target` (Euclidean, searched in square rings) that satisfies `accept`.
 * Returns undefined if nothing qualifies within `maxRadius` tiles.
 */
export function findNearestTile(
  target: TilePoint,
  maxRadius: number,
  accept: (x: number, y: number) => boolean,
): TilePoint | undefined {
  let best: TilePoint | undefined;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let r = 0; r <= maxRadius; r++) {
    // A hit in ring r can be beaten by ring r+1 only diagonally; stop once r exceeds best distance.
    if (best && r * r > bestDistSq) break;
    for (let y = target.y - r; y <= target.y + r; y++) {
      for (let x = target.x - r; x <= target.x + r; x++) {
        if (Math.max(Math.abs(x - target.x), Math.abs(y - target.y)) !== r) continue;
        if (!accept(x, y)) continue;
        const d = (x - target.x) ** 2 + (y - target.y) ** 2;
        if (d < bestDistSq) {
          bestDistSq = d;
          best = { x, y };
        }
      }
    }
  }
  return best;
}

/**
 * Resolves a requested teleport destination (world px) to a safe standing point: a tile that is
 * reachable on foot and not currently blocked (e.g. by a closed door). Shared so the server can
 * validate teleports with the same rules.
 */
export function resolveTeleport(
  grid: CollisionGrid,
  reachable: Uint8Array,
  requested: Vec2,
): Vec2 | undefined {
  const tile = findNearestTile(tileOf(requested), TELEPORT_SEARCH_RADIUS, (x, y) => {
    if (!grid.isInBounds(x, y) || grid.isBlockedTile(x, y)) return false;
    return reachable[y * grid.widthTiles + x] === 1;
  });
  return tile ? standingPointInTile(tile) : undefined;
}

/**
 * True when no wall stands between two feet positions (tiles sampled along the line, at chest
 * height). Doors and props don't block sight; only static walls do.
 */
export function hasLineOfSight(grid: CollisionGrid, a: Vec2, b: Vec2): boolean {
  const ts = grid.tileSize;
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (ts / 4));
  for (let s = 1; s < steps; s++) {
    const x = Math.floor((a.x + ((b.x - a.x) * s) / steps) / ts);
    const y = Math.floor((a.y - 4 + ((b.y - a.y) * s) / steps) / ts);
    if (grid.isStaticBlockedTile(x, y)) return false;
  }
  return true;
}
