export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * Grid of blocked tiles. Rects are treated as half-open intervals
 * ([left, right) x [top, bottom)) so a box resting flush against a wall
 * does not count as overlapping it. Tiles outside the map are always blocked.
 */
export class CollisionGrid {
  private readonly staticBlocked: Uint8Array;
  private readonly dynamicBlocked: Uint8Array;

  constructor(
    readonly widthTiles: number,
    readonly heightTiles: number,
    readonly tileSize: number,
    staticBlocked: Uint8Array,
  ) {
    if (staticBlocked.length !== widthTiles * heightTiles) {
      throw new RangeError('Collision data length does not match map dimensions');
    }
    this.staticBlocked = staticBlocked.slice();
    this.dynamicBlocked = new Uint8Array(widthTiles * heightTiles);
  }

  get widthPx(): number {
    return this.widthTiles * this.tileSize;
  }

  get heightPx(): number {
    return this.heightTiles * this.tileSize;
  }

  isInBounds(tx: number, ty: number): boolean {
    return (
      Number.isInteger(tx) &&
      Number.isInteger(ty) &&
      tx >= 0 &&
      ty >= 0 &&
      tx < this.widthTiles &&
      ty < this.heightTiles
    );
  }

  isBlockedTile(tx: number, ty: number): boolean {
    if (!this.isInBounds(tx, ty)) return true;
    const i = ty * this.widthTiles + tx;
    return this.staticBlocked[i] === 1 || this.dynamicBlocked[i] === 1;
  }

  /** Blocked by the map itself (walls, water…), ignoring runtime blockers such as doors. */
  isStaticBlockedTile(tx: number, ty: number): boolean {
    if (!this.isInBounds(tx, ty)) return true;
    return this.staticBlocked[ty * this.widthTiles + tx] === 1;
  }

  /** Runtime blockers such as closed doors. */
  setDynamicBlocked(tx: number, ty: number, blocked: boolean): void {
    if (!this.isInBounds(tx, ty)) return;
    this.dynamicBlocked[ty * this.widthTiles + tx] = blocked ? 1 : 0;
  }

  isRectBlocked(rect: Rect): boolean {
    const ts = this.tileSize;
    const minTx = Math.floor(rect.left / ts);
    const minTy = Math.floor(rect.top / ts);
    const maxTx = Math.ceil(rect.right / ts) - 1;
    const maxTy = Math.ceil(rect.bottom / ts) - 1;
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        if (this.isBlockedTile(tx, ty)) return true;
      }
    }
    return false;
  }
}
