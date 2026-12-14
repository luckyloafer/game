import { describe, expect, it } from 'vitest';
import type { RoadPath, Vec2 } from '@lifesim/shared';
import { Network } from './roads';

const road = (points: Vec2[], widthPx = 80): { road: RoadPath; lift: number } => ({
  road: { surface: 'asphalt', widthPx, centerLine: true, capStart: true, capEnd: true, points },
  lift: 0,
});

const degrees = (net: Network) => net.nodes.map((n) => n.segs.length).sort((a, b) => a - b);

describe('road network', () => {
  it('joins roads at shared points into one junction', () => {
    const net = new Network(
      [
        road([
          { x: 0, y: 100 },
          { x: 100, y: 100 },
          { x: 200, y: 100 },
        ]),
        road([
          { x: 100, y: 0 },
          { x: 101, y: 101 },
          { x: 100, y: 200 },
        ]),
      ],
      1,
    );
    expect(degrees(net)).toEqual([1, 1, 1, 1, 4]);
  });

  it('turns a road ending on the side of another into a T-junction', () => {
    const net = new Network(
      [
        road([
          { x: 0, y: 100 },
          { x: 300, y: 100 },
        ]),
        // Ends within the main road's width, not on its centre line.
        road([
          { x: 150, y: 0 },
          { x: 150, y: 80 },
        ]),
      ],
      1,
    );
    expect(degrees(net)).toEqual([1, 1, 1, 3]);
    const tee = net.nodes.find((n) => n.segs.length === 3);
    expect(tee).toMatchObject({ x: 150, y: 100 });
  });

  it('leaves a road ending away from another on its own', () => {
    const net = new Network(
      [
        road([
          { x: 0, y: 100 },
          { x: 300, y: 100 },
        ]),
        road([
          { x: 150, y: 0 },
          { x: 150, y: 40 },
        ]),
      ],
      1,
    );
    expect(degrees(net)).toEqual([1, 1, 1, 1]);
  });
});
