/** A tile coordinate. */
export interface TileCell {
  readonly x: number;
  readonly y: number;
}

/** Square brush footprint centred on a cell (size 1, 3, 5…). */
export function squareCells(cx: number, cy: number, size: number): TileCell[] {
  const r = Math.max(0, Math.floor(size / 2));
  const cells: TileCell[] = [];
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) cells.push({ x, y });
  }
  return cells;
}

/** Every cell on the line from a to b, inclusive (Bresenham), so fast drags leave no gaps. */
export function lineCells(a: TileCell, b: TileCell): TileCell[] {
  const cells: TileCell[] = [];
  let { x, y } = a;
  const dx = Math.abs(b.x - x);
  const dy = -Math.abs(b.y - y);
  const sx = x < b.x ? 1 : -1;
  const sy = y < b.y ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    cells.push({ x, y });
    if (x === b.x && y === b.y) return cells;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}
