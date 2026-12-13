import { describe, expect, it } from 'vitest';
import { GeoProjection } from './projection';
import { fillSegments, polylineSegments, strokePolyline } from './raster';

describe('GeoProjection', () => {
  const proj = new GeoProjection({ south: 17.444, west: 78.352, north: 17.45, east: 78.3587 }, 2);

  it('sizes the grid from real-world distances', () => {
    // ~711 m x ~664 m at 2 m per tile.
    expect(proj.widthTiles).toBeGreaterThan(350);
    expect(proj.widthTiles).toBeLessThan(360);
    expect(proj.heightTiles).toBeGreaterThan(328);
    expect(proj.heightTiles).toBeLessThan(336);
  });

  it('maps the north-west corner to the origin and the south edge into the last row', () => {
    expect(proj.toTile({ lat: 17.45, lon: 78.352 })).toEqual({ x: 0, y: 0 });
    const southY = proj.toTile({ lat: 17.444, lon: 78.352 }).y;
    expect(southY).toBeGreaterThan(proj.heightTiles - 1);
    expect(southY).toBeLessThanOrEqual(proj.heightTiles);
  });

  it('rejects inverted bounding boxes', () => {
    expect(() => new GeoProjection({ south: 1, west: 0, north: 0, east: 1 }, 2)).toThrow();
  });
});

describe('raster', () => {
  const collect = (fn: (plot: (x: number, y: number) => void) => void) => {
    const cells = new Set<string>();
    fn((x, y) => cells.add(`${x},${y}`));
    return cells;
  };
  const square = (x0: number, y0: number, x1: number, y1: number) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];

  it('fills cells whose centres are inside a polygon', () => {
    const cells = collect((plot) => {
      fillSegments(polylineSegments(square(1, 1, 4, 3), true), 10, 10, plot);
    });
    expect(cells.size).toBe(6); // 3 x 2
    expect(cells.has('1,1') && cells.has('3,2')).toBe(true);
  });

  it('leaves holes for inner rings (even-odd)', () => {
    const segments = [
      ...polylineSegments(square(0, 0, 5, 5), true),
      ...polylineSegments(square(2, 2, 3, 3), true),
    ];
    const cells = collect((plot) => {
      fillSegments(segments, 10, 10, plot);
    });
    expect(cells.size).toBe(24);
    expect(cells.has('2,2')).toBe(false);
  });

  it('clips to the grid', () => {
    const cells = collect((plot) => {
      fillSegments(polylineSegments(square(-5, -5, 2, 2), true), 10, 10, plot);
    });
    expect(cells.size).toBe(4);
  });

  it('strokes lines with the requested radius', () => {
    const cells = collect((plot) => {
      strokePolyline(
        [
          { x: 0, y: 5.5 },
          { x: 10, y: 5.5 },
        ],
        1,
        10,
        10,
        plot,
      );
    });
    // Rows 4..6 (centres within 1 tile) x 10 columns.
    expect(cells.size).toBe(30);
  });
});
