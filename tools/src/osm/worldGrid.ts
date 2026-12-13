import { TILE, type TileId } from '../tileset';
import type { SurfaceKind } from './classify';

export const CELL = { OPEN: 0, ROAD: 1, WATER: 2, WALL: 3, FLOOR: 4, BLOCKED: 5, DOOR: 6 } as const;
export const VEGETATION = { NONE: 0, PARK: 1, FOREST: 2 } as const;
export const NO_TILE = -1;
export const DIRS4 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** Deterministic per-cell noise in [0, 1). */
export function cellNoise(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Mutable raster of the world being built. */
export class WorldGrid {
  readonly ground: Int16Array;
  readonly decor: Int16Array;
  readonly above: Int16Array;
  /** Building roofs (hidden in-game while the player is inside that building). */
  readonly roof: Int16Array;
  readonly cell: Uint8Array;
  readonly vegetation: Uint8Array;
  readonly parking: Uint8Array;
  readonly building: Int32Array;
  /** Cells kept clear of trees/signs/stalls (door approaches, spawn). */
  readonly reserved: Uint8Array;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    const n = width * height;
    this.ground = new Int16Array(n);
    this.decor = new Int16Array(n).fill(NO_TILE);
    this.above = new Int16Array(n).fill(NO_TILE);
    this.roof = new Int16Array(n).fill(NO_TILE);
    this.cell = new Uint8Array(n);
    this.vegetation = new Uint8Array(n);
    this.parking = new Uint8Array(n);
    this.building = new Int32Array(n);
    this.reserved = new Uint8Array(n);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) this.ground[this.idx(x, y)] = this.grassAt(x, y);
    }
  }

  idx(x: number, y: number): number {
    return y * this.width + x;
  }

  xy(i: number): [number, number] {
    return [i % this.width, Math.floor(i / this.width)];
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  grassAt(x: number, y: number): TileId {
    return cellNoise(x, y, 1) < 0.15 ? TILE.GRASS_TUFT : TILE.GRASS;
  }

  setSurface(x: number, y: number, surface: SurfaceKind): void {
    const i = this.idx(x, y);
    const tile: Record<SurfaceKind, TileId> = {
      grass: this.grassAt(x, y),
      park: cellNoise(x, y, 2) < 0.05 ? TILE.FLOWERS : this.grassAt(x, y),
      forest: this.grassAt(x, y),
      sand: TILE.SAND,
      dirt: TILE.DIRT,
      concrete: TILE.CONCRETE,
      parking: TILE.ASPHALT,
    };
    this.ground[i] = tile[surface];
    this.parking[i] = surface === 'parking' ? 1 : 0;
    this.vegetation[i] =
      surface === 'forest'
        ? VEGETATION.FOREST
        : surface === 'park'
          ? VEGETATION.PARK
          : VEGETATION.NONE;
  }

  setWater(x: number, y: number): void {
    const i = this.idx(x, y);
    this.ground[i] = TILE.WATER;
    this.cell[i] = CELL.WATER;
    this.vegetation[i] = VEGETATION.NONE;
    this.parking[i] = 0;
  }

  /**
   * Marks a cell as road for gameplay (walkable, kept clear, used for doors/spawn). The road
   * itself is drawn as a smooth vector on top, so the ground tile is left as is — except over
   * water, where a walkable water tile forms the bridge deck's footprint.
   */
  setRoad(x: number, y: number): void {
    const i = this.idx(x, y);
    if (this.cell[i] === CELL.WATER) this.ground[i] = TILE.WATER_WALKABLE;
    this.cell[i] = CELL.ROAD;
    this.vegetation[i] = VEGETATION.NONE;
    this.parking[i] = 0;
  }

  /** Places a solid prop (tree, sign, stall, pump, car part…) on a free cell. */
  placeProp(i: number, tile: number): void {
    this.decor[i] = tile;
    this.cell[i] = CELL.BLOCKED;
  }

  isWalkableOutside(i: number): boolean {
    const c = this.cell[i];
    return c === CELL.OPEN || c === CELL.ROAD;
  }

  /** Reserves the 3x3 block around a cell (kept clear of props). */
  reserveAround(i: number, radius = 1): void {
    const [cx, cy] = this.xy(i);
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        if (this.inBounds(x, y)) this.reserved[this.idx(x, y)] = 1;
      }
    }
  }

  /**
   * Nearest cell (square rings around cx, cy) accepted by `accept`, or -1 within `radius`.
   * Deterministic scan order.
   */
  findNear(cx: number, cy: number, radius: number, accept: (i: number) => boolean): number {
    for (let r = 0; r <= radius; r++) {
      for (let y = cy - r; y <= cy + r; y++) {
        for (let x = cx - r; x <= cx + r; x++) {
          if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r || !this.inBounds(x, y)) continue;
          const i = this.idx(x, y);
          if (accept(i)) return i;
        }
      }
    }
    return -1;
  }

  /** Multi-source BFS distance (in tiles) from any road cell, through walkable outdoor cells. */
  distanceFromRoads(): Int32Array {
    const dist = new Int32Array(this.cell.length).fill(-1);
    const queue: number[] = [];
    this.cell.forEach((c, i) => {
      if (c === CELL.ROAD) {
        dist[i] = 0;
        queue.push(i);
      }
    });
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head] ?? 0;
      const [x, y] = this.xy(i);
      for (const [dx, dy] of DIRS4) {
        if (!this.inBounds(x + dx, y + dy)) continue;
        const n = this.idx(x + dx, y + dy);
        if (dist[n] !== -1 || !this.isWalkableOutside(n)) continue;
        dist[n] = (dist[i] ?? 0) + 1;
        queue.push(n);
      }
    }
    return dist;
  }

  /** Labels 4-connected walkable outdoor regions; returns labels and region sizes. */
  walkableComponents(): { label: Int32Array; sizes: number[] } {
    const label = new Int32Array(this.cell.length).fill(-1);
    const sizes: number[] = [];
    for (let start = 0; start < this.cell.length; start++) {
      if (label[start] !== -1 || !this.isWalkableOutside(start)) continue;
      const id = sizes.length;
      let size = 0;
      const stack = [start];
      label[start] = id;
      while (stack.length > 0) {
        const i = stack.pop() ?? 0;
        size++;
        const [x, y] = this.xy(i);
        for (const [dx, dy] of DIRS4) {
          if (!this.inBounds(x + dx, y + dy)) continue;
          const n = this.idx(x + dx, y + dy);
          if (label[n] === -1 && this.isWalkableOutside(n)) {
            label[n] = id;
            stack.push(n);
          }
        }
      }
      sizes.push(size);
    }
    return { label, sizes };
  }
}
