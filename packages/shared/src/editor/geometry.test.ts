import { describe, expect, it } from 'vitest';
import { lineCells, squareCells } from './geometry';

describe('editor geometry', () => {
  it('builds square brush footprints', () => {
    expect(squareCells(5, 5, 1)).toEqual([{ x: 5, y: 5 }]);
    expect(squareCells(5, 5, 3)).toHaveLength(9);
    expect(squareCells(5, 5, 3)[0]).toEqual({ x: 4, y: 4 });
  });

  it('draws gap-free lines in every direction', () => {
    expect(lineCells({ x: 0, y: 0 }, { x: 3, y: 0 })).toHaveLength(4);
    expect(lineCells({ x: 3, y: 3 }, { x: 0, y: 0 })).toEqual([
      { x: 3, y: 3 },
      { x: 2, y: 2 },
      { x: 1, y: 1 },
      { x: 0, y: 0 },
    ]);
    const steep = lineCells({ x: 0, y: 0 }, { x: 1, y: 5 });
    expect(steep).toHaveLength(6);
    expect(steep[steep.length - 1]).toEqual({ x: 1, y: 5 });
  });
});
