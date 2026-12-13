import { describe, expect, it } from 'vitest';
import {
  BuildingLayerError,
  buildingObjects,
  decomposeRects,
  deriveBuildingsFromRoofs,
  parseBuildings,
  type TileRect,
} from './buildings';

const T = 32;
const map = (objects: unknown[]) => ({
  width: 20,
  height: 20,
  layers: [
    { type: 'tilelayer', name: 'ground', data: [] },
    { type: 'objectgroup', name: 'buildings', objects },
  ],
});

const cellsOf = (rects: readonly TileRect[], width: number): number[] =>
  rects.flatMap((r) =>
    Array.from(
      { length: r.w * r.h },
      (_, k) => (r.y + Math.floor(k / r.w)) * width + r.x + (k % r.w),
    ),
  );

describe('parseBuildings', () => {
  it('returns null for maps without a buildings layer', () => {
    expect(parseBuildings({ width: 2, height: 2, layers: [] }, T)).toBeNull();
  });

  it('round-trips the objects the pipeline writes, grouping rectangles by building', () => {
    const house = {
      id: 7,
      kind: 'house' as const,
      levels: 3,
      rects: [
        { x: 2, y: 3, w: 4, h: 5 },
        { x: 6, y: 3, w: 1, h: 2 },
      ],
    };
    const office = {
      id: 9,
      kind: 'office' as const,
      levels: 12,
      rects: [{ x: 10, y: 0, w: 8, h: 8 }],
    };
    const objects = [...buildingObjects(house, T), ...buildingObjects(office, T)];
    expect(parseBuildings(map(objects), T)).toEqual([house, office]);
  });

  it('rejects misaligned, out-of-map, unknown-kind and inconsistent rectangles', () => {
    const base = buildingObjects(
      { id: 1, kind: 'shop', levels: 2, rects: [{ x: 1, y: 1, w: 2, h: 2 }] },
      T,
    );
    const first = base[0];
    if (!first) throw new Error('expected an object');
    const bad = [
      [{ ...first, x: 33 }],
      [{ ...first, x: 19 * T }],
      [
        {
          ...first,
          properties: [
            ...first.properties.slice(0, 1),
            { name: 'buildingKind', value: 'castle' },
            first.properties[2],
          ],
        },
      ],
      [
        first,
        {
          ...first,
          properties: [first.properties[0], first.properties[1], { name: 'levels', value: 5 }],
        },
      ],
    ];
    for (const objects of bad)
      expect(() => parseBuildings(map(objects), T)).toThrow(BuildingLayerError);
  });
});

describe('decomposeRects', () => {
  it('covers an L-shaped footprint exactly with disjoint rectangles, largest first', () => {
    const W = 10;
    const cells = cellsOf(
      [
        { x: 1, y: 1, w: 6, h: 3 },
        { x: 1, y: 4, w: 2, h: 3 },
      ],
      W,
    );
    const rects = decomposeRects(cells, W);
    expect(rects[0]).toEqual({ x: 1, y: 1, w: 6, h: 3 });
    const covered = cellsOf(rects, W);
    expect(new Set(covered).size).toBe(covered.length);
    expect([...covered].sort((a, b) => a - b)).toEqual([...cells].sort((a, b) => a - b));
  });

  it('returns nothing for an empty footprint', () => {
    expect(decomposeRects([], 4)).toEqual([]);
  });
});

describe('deriveBuildingsFromRoofs', () => {
  it('adds the uncovered ground-floor facade row and reads storeys from facade rows', () => {
    // 4x3 roof at (1,1) whose bottom row is a facade; ground-floor walls along y = 4.
    const W = 6;
    const H = 6;
    const roofed = new Uint8Array(W * H);
    const facade = new Uint8Array(W * H);
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 4; x++) roofed[y * W + x] = 1;
    for (let x = 1; x <= 4; x++) facade[3 * W + x] = 1;
    const walls = new Set([4 * W + 1, 4 * W + 2, 4 * W + 3, 4 * W + 4]);
    const [b, ...rest] = deriveBuildingsFromRoofs({
      widthTiles: W,
      heightTiles: H,
      roofed,
      facade,
      isWall: (i) => walls.has(i),
    });
    expect(rest).toEqual([]);
    expect(b).toMatchObject({ kind: 'house', levels: 3, rects: [{ x: 1, y: 1, w: 4, h: 4 }] });
  });
});
