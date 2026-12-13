import { ROOF, TILE, TILESET, type RoofStyle } from '../tileset';
import { Canvas, mulberry32 } from './canvas';
import { citySheet, drawKenney } from './kenney';
import { DOOR_CLOSED, drawCarPart, drawRoof, KENNEY_TILE_DRAWERS } from './kenneyArt';

const T = TILESET.tileSize;

/**
 * A tiny seamless city block for the start screen. Rows/columns 8-11 and 12-15 are streets so
 * the image tiles into an endless grid. One char per tile; every row is 16 chars.
 */
const ROWS = [
  'gRRRRgLLLLLg-==-',
  'gRRRRgLLLLLg-==-',
  'gwwdwgqqdqqg-==-',
  'gggggTgggggT-==-',
  'gBBBgggGGGGg-==-',
  'gBBBggTGGGGg-==-',
  'gpdpgggaadag-==-',
  'ggfgkgggffgg-==-',
  '-------------==-',
  '================',
  '================',
  '-------------==-',
];

const ROOFS: Readonly<Record<string, RoofStyle>> = { R: 'red', L: 'light', B: 'beige', G: 'grey' };
const FACADES: Readonly<Record<string, number>> = {
  w: TILE.BRICK_WALL,
  q: TILE.GLASS_WALL,
  p: TILE.PLASTER_WALL,
  a: TILE.AWNING,
};
const GROUND: Readonly<Record<string, number>> = {
  '-': TILE.CONCRETE,
  '=': TILE.ASPHALT,
  f: TILE.FLOWERS,
};
/** Parked cars on the street: [col, row, colour]. */
const CARS: readonly [number, number, number][] = [
  [2, 9, 0],
  [8, 9, 2],
];

export function generateBackdrop(): void {
  const width = ROWS[0]?.length ?? 0;
  const c = new Canvas(width * T, ROWS.length * T);
  const at = (x: number, y: number) => ROWS[y]?.[x] ?? '';
  const draw = (tile: number, x: number, y: number) => {
    const drawer = KENNEY_TILE_DRAWERS[tile as keyof typeof KENNEY_TILE_DRAWERS];
    if (!drawer) throw new Error(`No Kenney art for backdrop tile ${tile}`);
    c.frame(x * T, y * T, T, T);
    drawer(c, x * T, y * T, mulberry32(x * 31 + y));
  };

  for (let y = 0; y < ROWS.length; y++) {
    for (let x = 0; x < width; x++) {
      const ch = at(x, y);
      draw(GROUND[ch] ?? TILE.GRASS, x, y);
      c.frame(x * T, y * T, T, T);
      const roof = ROOFS[ch];
      if (roof) {
        const mask =
          (at(x, y - 1) === ch ? ROOF.N : 0) |
          (at(x + 1, y) === ch ? ROOF.E : 0) |
          (at(x, y + 1) === ch ? ROOF.S : 0) |
          (at(x - 1, y) === ch ? ROOF.W : 0);
        drawRoof(c, x * T, y * T, roof, mask);
      }
      const facade = FACADES[ch];
      if (facade !== undefined) draw(facade, x, y);
      if (ch === 'd') {
        draw(TILE.BRICK_WALL, x, y);
        drawKenney(c, citySheet(), DOOR_CLOSED, x * T, y * T);
      }
      if (ch === 'T') {
        draw(TILE.TREE_TRUNK, x, y);
        draw(TILE.TREE_CANOPY, x, y - 1);
      }
      if (ch === 'k') {
        draw(TILE.STALL_TEA, x, y);
        draw(TILE.STALL_TEA_TOP, x, y - 1);
      }
    }
  }
  for (const [cx, cy, color] of CARS) {
    for (const part of [0, 1, 2, 3] as const) {
      const x = (cx + (part % 2)) * T;
      const y = (cy + Math.floor(part / 2)) * T;
      c.frame(x, y, T, T);
      drawCarPart(c, x, y, color, part);
    }
  }
  c.save('ui/backdrop.png');
}
