import type Phaser from 'phaser';
import type { RoadPath, RoadSurface, Vec2 } from '@lifesim/shared';

interface RoadStyle {
  readonly fill: number;
  /** Outer band (sidewalk for asphalt, verge for paths), drawn first. */
  readonly band: number;
  readonly bandPx: number;
  /** Thin line between band and fill (the curb). */
  readonly edge: number;
  readonly edgePx: number;
}

/** Colours sampled from Kenney's Modern City tiles so roads blend with the tilemap. */
export const ROAD_STYLE: Readonly<Record<RoadSurface, RoadStyle>> = {
  asphalt: { fill: 0x454545, band: 0x9aa7a8, bandPx: 8, edge: 0x6f7a7b, edgePx: 2 },
  concrete: { fill: 0xb3c1c7, band: 0x8f9b9c, bandPx: 2, edge: 0x8f9b9c, edgePx: 0 },
  dirt: { fill: 0xb48355, band: 0x8e6640, bandPx: 2, edge: 0x8e6640, edgePx: 0 },
};

const MARKING = { color: 0xeeeeee, alpha: 0.9, width: 2, dash: 16, gap: 16 } as const;

export const cssColor = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/** Thick polyline with round joins (and round caps where the road naturally ends). */
function strokeRoad(g: Phaser.GameObjects.Graphics, road: RoadPath, width: number, color: number) {
  const pts = road.points;
  const radius = width / 2;
  g.lineStyle(width, color, 1).fillStyle(color, 1);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (a && b) g.lineBetween(a.x, a.y, b.x, b.y);
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    if (p) g.fillCircle(p.x, p.y, radius);
  }
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (road.capStart && first) g.fillCircle(first.x, first.y, radius);
  if (road.capEnd && last) g.fillCircle(last.x, last.y, radius);
}

/** Dashed centre line that continues seamlessly across vertices. */
function dashedLine(g: Phaser.GameObjects.Graphics, pts: readonly Vec2[]) {
  g.lineStyle(MARKING.width, MARKING.color, MARKING.alpha);
  const period = MARKING.dash + MARKING.gap;
  let phase = 0; // distance travelled within the current dash period
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (!a || !b) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    const ux = (b.x - a.x) / length;
    const uy = (b.y - a.y) / length;
    let d = 0;
    while (d < length) {
      const inDash = phase < MARKING.dash;
      const step = Math.min(length - d, inDash ? MARKING.dash - phase : period - phase);
      if (inDash) {
        g.lineBetween(a.x + ux * d, a.y + uy * d, a.x + ux * (d + step), a.y + uy * (d + step));
      }
      d += step;
      phase = (phase + step) % period;
    }
  }
}

/**
 * Draws smooth vector roads in passes (sidewalks, curbs, surfaces, markings) so junctions
 * merge cleanly. Roads are visual only; walkability comes from the tile grid.
 */
export function drawRoads(
  scene: Phaser.Scene,
  roads: readonly RoadPath[],
  depth: number,
): Phaser.GameObjects.Graphics | undefined {
  if (roads.length === 0) return undefined;
  const g = scene.add.graphics().setDepth(depth);
  for (const road of roads) {
    const s = ROAD_STYLE[road.surface];
    strokeRoad(g, road, road.widthPx + (s.bandPx + s.edgePx) * 2, s.band);
  }
  for (const road of roads) {
    const s = ROAD_STYLE[road.surface];
    if (s.edgePx > 0) strokeRoad(g, road, road.widthPx + s.edgePx * 2, s.edge);
  }
  for (const road of roads) strokeRoad(g, road, road.widthPx, ROAD_STYLE[road.surface].fill);
  for (const road of roads) if (road.centerLine) dashedLine(g, road.points);
  return g;
}
