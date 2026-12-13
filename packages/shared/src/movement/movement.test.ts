import { describe, expect, it } from 'vitest';
import { CollisionGrid } from '../world/CollisionGrid';
import { facingFromVector, inputToDirection, moveWithCollision } from './movement';

const TS = 32;
const HITBOX = { width: 18, height: 10 };

/** 5x5 grid; '#' = blocked. */
function gridFrom(rows: string[]): CollisionGrid {
  const height = rows.length;
  const width = rows[0]?.length ?? 0;
  const data = new Uint8Array(width * height);
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === '#') data[y * width + x] = 1;
    }
  });
  return new CollisionGrid(width, height, TS, data);
}

const open = gridFrom(['#####', '#...#', '#...#', '#...#', '#####']);

describe('inputToDirection', () => {
  it('normalises diagonals so they are not faster', () => {
    const d = inputToDirection({ up: true, down: false, left: false, right: true });
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(1);
  });

  it('cancels opposing keys', () => {
    expect(inputToDirection({ up: true, down: true, left: true, right: true })).toEqual({
      x: 0,
      y: 0,
    });
  });
});

describe('facingFromVector', () => {
  it('keeps previous facing when idle', () => {
    expect(facingFromVector({ x: 0, y: 0 }, 'left')).toBe('left');
  });
});

describe('moveWithCollision', () => {
  const centre = { x: 2.5 * TS, y: 2.5 * TS };

  it('moves freely in open space', () => {
    const next = moveWithCollision(centre, { x: 1, y: 0 }, 100, 0.1, HITBOX, open);
    expect(next.x).toBeCloseTo(centre.x + 10);
    expect(next.y).toBeCloseTo(centre.y);
  });

  it('stops flush against a wall instead of entering it', () => {
    const next = moveWithCollision(centre, { x: 1, y: 0 }, 1000, 0.25, HITBOX, open);
    // Wall column starts at x = 4 * TS; right edge of hitbox must rest exactly on it.
    expect(next.x + HITBOX.width / 2).toBeCloseTo(4 * TS);
    expect(
      open.isRectBlocked({ left: next.x - 9, right: next.x + 9, top: next.y - 10, bottom: next.y }),
    ).toBe(false);
  });

  it('slides along a wall when moving diagonally', () => {
    const nearWall = { x: 4 * TS - HITBOX.width / 2, y: 2.5 * TS };
    const next = moveWithCollision(nearWall, { x: 1, y: 1 }, 100, 0.1, HITBOX, open);
    expect(next.x).toBeCloseTo(nearWall.x);
    expect(next.y).toBeGreaterThan(nearWall.y);
  });

  it('does not tunnel through thin walls at high speed', () => {
    const grid = gridFrom(['.....', '.....', '..#..', '.....', '.....']);
    const start = { x: 0.5 * TS, y: 2.75 * TS };
    const next = moveWithCollision(start, { x: 1, y: 0 }, 5000, 0.25, HITBOX, grid);
    expect(next.x).toBeLessThanOrEqual(2 * TS - HITBOX.width / 2);
  });

  it('ignores invalid deltas', () => {
    expect(moveWithCollision(centre, { x: 1, y: 0 }, 100, Number.NaN, HITBOX, open)).toBe(centre);
    expect(moveWithCollision(centre, { x: 1, y: 0 }, 100, -1, HITBOX, open)).toBe(centre);
  });
});

describe('CollisionGrid', () => {
  it('treats out-of-bounds tiles as blocked', () => {
    expect(open.isBlockedTile(-1, 0)).toBe(true);
    expect(open.isBlockedTile(0, 99)).toBe(true);
  });

  it('supports dynamic blockers such as doors', () => {
    expect(open.isBlockedTile(2, 2)).toBe(false);
    open.setDynamicBlocked(2, 2, true);
    expect(open.isBlockedTile(2, 2)).toBe(true);
    open.setDynamicBlocked(2, 2, false);
    expect(open.isBlockedTile(2, 2)).toBe(false);
  });
});
