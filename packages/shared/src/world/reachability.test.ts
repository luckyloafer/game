import { describe, expect, it } from 'vitest';
import { TILE_SIZE } from '../constants/game';
import { CollisionGrid } from './CollisionGrid';
import { computeReachableTiles, findNearestTile, resolveTeleport, tileOf } from './reachability';

/** '#' wall, 'D' door (closed at runtime), '.' floor. */
function gridFrom(rows: string[]) {
  const height = rows.length;
  const width = rows[0]?.length ?? 0;
  const data = new Uint8Array(width * height);
  const grid = () => new CollisionGrid(width, height, TILE_SIZE, data);
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') data[y * width + x] = 1;
  });
  const g = grid();
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === 'D') g.setDynamicBlocked(x, y, true);
  });
  return g;
}

const MAP = [
  '..........',
  '.####.###.',
  '.#..D.#.#.', // room on the left has a door; room on the right (x=7) is sealed
  '.####.###.',
  '..........',
];

const centre = (x: number, y: number) => ({ x: (x + 0.5) * TILE_SIZE, y: (y + 0.5) * TILE_SIZE });

describe('reachability', () => {
  const grid = gridFrom(MAP);
  const reachable = computeReachableTiles(grid, { x: 0, y: 0 });
  const at = (x: number, y: number) => reachable[y * grid.widthTiles + x];

  it('treats doors as passable but not walls', () => {
    expect(at(2, 2)).toBe(1); // behind the door
    expect(at(7, 2)).toBe(0); // sealed room
    expect(at(1, 1)).toBe(0); // wall
  });

  it('snaps teleports out of walls and sealed rooms to the nearest valid tile', () => {
    const intoSealed = resolveTeleport(grid, reachable, centre(7, 2));
    expect(intoSealed).toBeDefined();
    const tile = tileOf(intoSealed ?? { x: 0, y: 0 });
    expect(grid.isBlockedTile(tile.x, tile.y)).toBe(false);
    expect(at(tile.x, tile.y)).toBe(1);
    expect(Math.abs(tile.x - 7) + Math.abs(tile.y - 2)).toBeLessThanOrEqual(3);
  });

  it('never lands on a closed door', () => {
    const onDoor = tileOf(resolveTeleport(grid, reachable, centre(4, 2)) ?? { x: 0, y: 0 });
    expect(onDoor).not.toEqual({ x: 4, y: 2 });
  });

  it('keeps valid targets unchanged', () => {
    expect(tileOf(resolveTeleport(grid, reachable, centre(2, 2)) ?? { x: -1, y: -1 })).toEqual({
      x: 2,
      y: 2,
    });
  });
});

describe('findNearestTile', () => {
  it('returns undefined when nothing qualifies in range', () => {
    expect(findNearestTile({ x: 0, y: 0 }, 3, () => false)).toBeUndefined();
  });

  it('prefers the Euclidean-nearest tile', () => {
    const hits = new Set(['3,0', '2,2']);
    expect(findNearestTile({ x: 0, y: 0 }, 5, (x, y) => hits.has(`${x},${y}`))).toEqual({
      x: 2,
      y: 2,
    });
  });
});
