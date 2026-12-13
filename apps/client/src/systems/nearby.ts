import { tileOf, type Vec2 } from '@lifesim/shared';

/** People's speech and activity bubbles, and stall names, only show this close (tiles). */
export const NEARBY_TILES = 1;

/** True when two world points are on the same or a neighbouring tile (diagonals count). */
export function isNearby(a: Vec2, b: Vec2, tiles = NEARBY_TILES): boolean {
  const ta = tileOf(a);
  const tb = tileOf(b);
  return Math.abs(ta.x - tb.x) <= tiles && Math.abs(ta.y - tb.y) <= tiles;
}
