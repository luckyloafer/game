import { describe, expect, it } from 'vitest';
import { parseRoads, RoadLayerError } from './roads';

const road = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  x: 10,
  y: 20,
  polyline: [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ],
  properties: [
    { name: 'surface', type: 'string', value: 'asphalt' },
    { name: 'width', type: 'float', value: 64 },
    { name: 'capEnd', type: 'bool', value: false },
  ],
  ...overrides,
});
const map = (objects: unknown[]) => ({
  layers: [
    { type: 'tilelayer', name: 'ground', data: [] },
    { type: 'objectgroup', name: 'roads', objects },
  ],
});

describe('parseRoads', () => {
  it('returns no roads for maps without a roads layer', () => {
    expect(parseRoads({ layers: [{ type: 'tilelayer', name: 'ground' }] })).toEqual([]);
  });

  it('converts polylines to absolute world points with defaults', () => {
    expect(parseRoads(map([road()]))).toEqual([
      {
        surface: 'asphalt',
        widthPx: 64,
        centerLine: false,
        capStart: true,
        capEnd: false,
        points: [
          { x: 10, y: 20 },
          { x: 110, y: 20 },
        ],
      },
    ]);
  });

  it('rejects unknown surfaces, absurd widths and degenerate lines', () => {
    const bad = [
      road({
        properties: [
          { name: 'surface', value: 'lava' },
          { name: 'width', value: 10 },
        ],
      }),
      road({
        properties: [
          { name: 'surface', value: 'dirt' },
          { name: 'width', value: 1e9 },
        ],
      }),
      road({ polyline: [{ x: 0, y: 0 }] }),
    ];
    for (const r of bad) expect(() => parseRoads(map([r]))).toThrow(RoadLayerError);
  });
});
