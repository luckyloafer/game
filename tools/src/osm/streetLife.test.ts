import { describe, expect, it } from 'vitest';
import { isSafeToBlock } from './streetLife';
import { CELL, WorldGrid } from './worldGrid';

/** Builds a grid from rows: '#' wall, '.' open. */
function grid(rows: readonly string[]): WorldGrid {
  const g = new WorldGrid(rows[0]?.length ?? 0, rows.length);
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row.charAt(x) === '#') g.cell[g.idx(x, y)] = CELL.WALL;
    }
  });
  return g;
}

describe('isSafeToBlock', () => {
  it('refuses to block a one-tile corridor', () => {
    const g = grid(['#.#', '#.#', '#.#']);
    expect(isSafeToBlock(g, g.idx(1, 1))).toBe(false);
  });

  it('allows blocking in open ground and at dead ends', () => {
    const open = grid(['...', '...', '...']);
    expect(isSafeToBlock(open, open.idx(1, 1))).toBe(true);
    const deadEnd = grid(['###', '#.#', '#.#']);
    expect(isSafeToBlock(deadEnd, deadEnd.idx(1, 1))).toBe(true);
  });

  it('allows blocking beside a wall when the way around stays open', () => {
    const g = grid(['...', '...', '###']);
    expect(isSafeToBlock(g, g.idx(1, 1))).toBe(true);
  });
});
