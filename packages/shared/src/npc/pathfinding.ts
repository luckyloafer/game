import type { CollisionGrid } from '../world/CollisionGrid';

export interface Cell {
  readonly x: number;
  readonly y: number;
}

/**
 * Cells a person may use: unblocked cells (runtime blockers such as festival props included)
 * connected to `start` without passing through doors,
 * within `radius` (Chebyshev) of it. Indoors this is the building's interior; outdoors it is the
 * open ground around the spawn. Returns cell indices (y * width + x), at most `maxCells`.
 */
export function walkableRegion(
  grid: CollisionGrid,
  start: Cell,
  radius: number,
  isDoor: (x: number, y: number) => boolean,
  maxCells = 4000,
): Set<number> {
  const w = grid.widthTiles;
  const region = new Set<number>();
  if (grid.isBlockedTile(start.x, start.y) || isDoor(start.x, start.y)) return region;
  const queue = [start.y * w + start.x];
  region.add(queue[0] ?? 0);
  for (let head = 0; head < queue.length && region.size < maxCells; head++) {
    const i = queue[head] ?? 0;
    const x = i % w;
    const y = (i - x) / w;
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      if (Math.max(Math.abs(nx - start.x), Math.abs(ny - start.y)) > radius) continue;
      if (grid.isBlockedTile(nx, ny) || isDoor(nx, ny)) continue;
      const n = ny * w + nx;
      if (region.has(n)) continue;
      region.add(n);
      queue.push(n);
    }
  }
  return region;
}

/** Binary min-heap keyed by priority. */
class MinHeap {
  private readonly items: { key: number; priority: number }[] = [];

  get size(): number {
    return this.items.length;
  }

  push(key: number, priority: number): void {
    const items = this.items;
    items.push({ key, priority });
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const p = items[parent];
      const c = items[i];
      if (!p || !c || p.priority <= c.priority) break;
      items[parent] = c;
      items[i] = p;
      i = parent;
    }
  }

  pop(): number | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (!top || !last) return undefined;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if ((items[l]?.priority ?? Infinity) < (items[smallest]?.priority ?? Infinity))
          smallest = l;
        if ((items[r]?.priority ?? Infinity) < (items[smallest]?.priority ?? Infinity))
          smallest = r;
        if (smallest === i) break;
        const a = items[i];
        const b = items[smallest];
        if (!a || !b) break;
        items[i] = b;
        items[smallest] = a;
        i = smallest;
      }
    }
    return top.key;
  }
}

/**
 * Shortest 4-connected path from `from` to `to` through `region` (A*, Manhattan heuristic).
 * Returns the cells after `from` up to and including `to`, [] if already there, or undefined
 * when unreachable. `maxExpanded` bounds the work per search.
 */
export function findPath(
  width: number,
  region: ReadonlySet<number>,
  from: Cell,
  to: Cell,
  maxExpanded = 6000,
): Cell[] | undefined {
  const start = from.y * width + from.x;
  const goal = to.y * width + to.x;
  if (start === goal) return [];
  if (!region.has(start) || !region.has(goal)) return undefined;
  const g = new Map<number, number>([[start, 0]]);
  const cameFrom = new Map<number, number>();
  const open = new MinHeap();
  const h = (i: number) => {
    const x = i % width;
    return Math.abs(x - to.x) + Math.abs((i - x) / width - to.y);
  };
  open.push(start, h(start));
  const closed = new Set<number>();
  let expanded = 0;
  while (open.size > 0 && expanded < maxExpanded) {
    const current = open.pop();
    if (current === undefined) break;
    if (current === goal) {
      const path: Cell[] = [];
      let i = goal;
      while (i !== start) {
        const x = i % width;
        path.push({ x, y: (i - x) / width });
        const prev = cameFrom.get(i);
        if (prev === undefined) return undefined;
        i = prev;
      }
      return path.reverse();
    }
    if (closed.has(current)) continue;
    closed.add(current);
    expanded++;
    const x = current % width;
    const gCurrent = g.get(current) ?? 0;
    for (const n of [current + 1, current - 1, current + width, current - width]) {
      if (!region.has(n) || closed.has(n)) continue;
      // Horizontal neighbours must stay on the same row.
      if ((n === current + 1 && x === width - 1) || (n === current - 1 && x === 0)) continue;
      const tentative = gCurrent + 1;
      if (tentative >= (g.get(n) ?? Infinity)) continue;
      g.set(n, tentative);
      cameFrom.set(n, current);
      open.push(n, tentative + h(n));
    }
  }
  return undefined;
}
