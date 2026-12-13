import { TILE, ROOF, TILESET, type RoofStyle, type TileId } from '../tileset';
import type { Canvas, Rng } from './canvas';
import { C, citySheet, drawKenney, KENNEY_TILE, urbanSheet, type TileRef } from './kenney';

const T = TILESET.tileSize;

export type TileDrawer = (c: Canvas, x: number, y: number, rng: Rng) => void;

const city =
  (ref: TileRef): TileDrawer =>
  (c, x, y) => {
    drawKenney(c, citySheet(), ref, x, y);
  };
const urban =
  (ref: TileRef): TileDrawer =>
  (c, x, y) => {
    drawKenney(c, urbanSheet(), ref, x, y);
  };

/**
 * Tiles taken from Kenney's "Roguelike Modern City" / "RPG Urban" packs (CC0), scaled 2x.
 * Tiles not listed here (interior furniture, signs) keep the hand-drawn art.
 */
export const KENNEY_TILE_DRAWERS: Partial<Record<TileId, TileDrawer>> = {
  [TILE.GRASS]: city(C(0, 24)),
  [TILE.GRASS_TUFT]: city(C(1, 24)),
  [TILE.FLOWERS]: (c, x, y, rng) => {
    drawKenney(c, citySheet(), C(0, 24), x, y);
    const petals = ['#ffffff', '#f7a1c4', '#ffd84a'];
    for (let i = 0; i < 4; i++) {
      const fx = x + 4 + Math.floor(rng() * 12) * 2;
      const fy = y + 4 + Math.floor(rng() * 12) * 2;
      c.rect(fx, fy, 2, 2, petals[i % petals.length] ?? '#ffffff');
    }
  },
  [TILE.PATH]: city(C(4, 24)),
  [TILE.WATER]: urban(C(9, 7)),
  [TILE.WATER_WALKABLE]: urban(C(9, 7)),
  [TILE.SAND]: city(C(6, 24)),
  [TILE.WALL]: city(C(6, 5)),
  [TILE.TREE_TRUNK]: city(C(33, 11)),
  [TILE.TREE_CANOPY]: city(C(33, 10)),
  [TILE.BUSH]: city(C(33, 13)),
  [TILE.STONE]: city(C(4, 20)),
  [TILE.ASPHALT]: city(C(11, 19)),
  [TILE.CONCRETE]: city(C(1, 20)),
  [TILE.OFFICE_FLOOR]: city(C(7, 20)),
  [TILE.GLASS_WALL]: city(C(14, 7)),
  [TILE.DIRT]: city(C(5, 24)),
  [TILE.BRICK_WALL]: city(C(2, 5)),
  [TILE.PLASTER_WALL]: city(C(10, 5)),
  [TILE.WHITE_WALL]: city(C(16, 8)),
  [TILE.SHOP_WINDOW]: city(C(13, 5)),
  [TILE.AWNING]: city(C(28, 9)),
  [TILE.ATM]: city(C(24, 8)),
  [TILE.FUEL_PUMP]: city(C(28, 8)),
  [TILE.STALL_TEA]: city(C(35, 15)),
  [TILE.STALL_TEA_TOP]: city(C(35, 14)),
  [TILE.STALL_FRUIT]: city(C(34, 15)),
  [TILE.STALL_FRUIT_TOP]: city(C(34, 14)),
};

/** Top-left of a 2x2 car sprite per colour (side view), in CAR_COLORS order. */
const CAR_SPRITES: readonly TileRef[] = [C(31, 16), C(31, 20), C(31, 24)];

export function drawCarPart(c: Canvas, x: number, y: number, color: number, part: number): void {
  const origin = CAR_SPRITES[color];
  if (!origin) throw new RangeError(`Unknown car colour ${color}`);
  drawKenney(c, citySheet(), C(origin.col + (part % 2), origin.row + Math.floor(part / 2)), x, y);
}

/** Top-left of a closed 2x2 roof block per style, used as the autotile source. */
const ROOF_BLOCKS: Readonly<Record<RoofStyle, TileRef>> = {
  red: C(0, 0),
  grey: C(8, 0),
  light: C(16, 0),
  beige: C(24, 0),
};

/**
 * Builds a roof tile for a neighbour mask by stitching 8x8 quarters of a closed 2x2 roof:
 * each quarter takes an outer corner, an edge or plain roof depending on which neighbours
 * continue the roof.
 */
export function drawRoof(c: Canvas, x: number, y: number, style: RoofStyle, mask: number): void {
  const block = ROOF_BLOCKS[style];
  const q = KENNEY_TILE / 2;
  for (let qy = 0; qy < 2; qy++) {
    for (let qx = 0; qx < 2; qx++) {
      const vertical = (mask & (qy === 0 ? ROOF.N : ROOF.S)) !== 0;
      const horizontal = (mask & (qx === 0 ? ROOF.W : ROOF.E)) !== 0;
      // Source quarter inside the matching corner tile: outer half if the roof stops there.
      const sx = horizontal ? (1 - qx) * q : qx * q;
      const sy = vertical ? (1 - qy) * q : qy * q;
      drawKenney(
        c,
        citySheet(),
        C(block.col + qx, block.row + qy),
        x + qx * (T / 2),
        y + qy * (T / 2),
        {
          sub: { x: sx, y: sy, w: q, h: q },
        },
      );
    }
  }
}

/** Kenney RPG Urban character: 3 rows (idle, step A, step B) x [left, down, up] columns. */
const CHARACTER_COLUMNS = { left: 23, down: 24, up: 25 } as const;

/**
 * Builds a 3x4 (idle/stepA/stepB × down/left/right/up) 32 px sheet for one of the six
 * Kenney urban characters. Right-facing frames are mirrored left frames.
 */
export function drawCharacterSheetFrame(
  c: Canvas,
  x: number,
  y: number,
  character: number,
  dir: 'down' | 'left' | 'right' | 'up',
  frame: number,
): void {
  const col = dir === 'right' ? CHARACTER_COLUMNS.left : CHARACTER_COLUMNS[dir];
  drawKenney(c, urbanSheet(), C(col, character * 3 + frame), x, y, {
    ...(dir === 'right' ? { flipX: true } : {}),
  });
}

/** Door frames for the props sheet: closed and open (dark doorway). */
export const DOOR_CLOSED = C(20, 26);
export const DOOR_OPEN = C(22, 26);
