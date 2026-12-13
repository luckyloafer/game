import type { Vec2 } from '@lifesim/shared';

export type Plot = (x: number, y: number) => void;
export type Segment = readonly [Vec2, Vec2];

/** Edges of a polyline; `close` adds the edge from the last point back to the first. */
export function polylineSegments(points: readonly Vec2[], close: boolean): Segment[] {
  const segments: Segment[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a && b) segments.push([a, b]);
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (close && first && last && points.length > 2 && (first.x !== last.x || first.y !== last.y)) {
    segments.push([last, first]);
  }
  return segments;
}

/**
 * Plots every cell whose centre lies inside the shape bounded by `segments`, using the
 * even-odd rule — so inner rings of multipolygons become holes, and rings split across
 * several OSM ways work as long as together they close.
 */
export function fillSegments(
  segments: readonly Segment[],
  width: number,
  height: number,
  plot: Plot,
): void {
  if (segments.length === 0) return;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [a, b] of segments) {
    minY = Math.min(minY, a.y, b.y);
    maxY = Math.max(maxY, a.y, b.y);
  }
  const rowStart = Math.max(0, Math.floor(minY));
  const rowEnd = Math.min(height - 1, Math.ceil(maxY));
  const xs: number[] = [];

  for (let row = rowStart; row <= rowEnd; row++) {
    const cy = row + 0.5;
    xs.length = 0;
    for (const [a, b] of segments) {
      if ((a.y <= cy && b.y > cy) || (b.y <= cy && a.y > cy)) {
        xs.push(a.x + ((cy - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil((xs[k] ?? 0) - 0.5));
      const to = Math.min(width - 1, Math.floor((xs[k + 1] ?? 0) - 0.5));
      for (let col = from; col <= to; col++) plot(col, row);
    }
  }
}

function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Plots every cell whose centre is within `radius` of the polyline. */
export function strokePolyline(
  points: readonly Vec2[],
  radius: number,
  width: number,
  height: number,
  plot: Plot,
): void {
  for (const [a, b] of polylineSegments(points, false)) {
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - radius));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x) + radius));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - radius));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y) + radius));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (distanceToSegment({ x: x + 0.5, y: y + 0.5 }, a, b) <= radius) plot(x, y);
      }
    }
  }
}

/** Unsigned area of the shape described by `segments` (shoelace over every edge). */
export function segmentsArea(segments: readonly Segment[]): number {
  let twice = 0;
  for (const [a, b] of segments) twice += a.x * b.y - b.x * a.y;
  return Math.abs(twice) / 2;
}

/** Even-odd point-in-polygon test against a set of edges (multipolygon-safe). */
export function pointInSegments(p: Vec2, segments: readonly Segment[]): boolean {
  let inside = false;
  for (const [a, b] of segments) {
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y)) {
      inside = !inside;
    }
  }
  return inside;
}
