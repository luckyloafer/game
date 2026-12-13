import { PLACE_CATEGORIES, type PlaceCategory } from '@lifesim/shared';
import { TILE, TILESET } from '../tileset';
import { Canvas, SHADOW, type Color, type Rng } from './canvas';

const T = TILESET.tileSize;

export type TileDrawer = (c: Canvas, x: number, y: number, rng: Rng) => void;

type PlaceTileId =
  | typeof TILE.BRICK_WALL
  | typeof TILE.PLASTER_WALL
  | typeof TILE.WHITE_WALL
  | typeof TILE.SHOP_WINDOW
  | typeof TILE.AWNING
  | typeof TILE.CHECKER_FLOOR
  | typeof TILE.CARPET
  | typeof TILE.CLINIC_FLOOR
  | typeof TILE.SHELF
  | typeof TILE.COUNTER
  | typeof TILE.DESK_PC
  | typeof TILE.DINING_TABLE
  | typeof TILE.BUNK_BED
  | typeof TILE.STOVE
  | typeof TILE.GYM_RACK
  | typeof TILE.SCHOOL_DESK
  | typeof TILE.HOSPITAL_BED
  | typeof TILE.PLANT_POT
  | typeof TILE.SOFA
  | typeof TILE.STALL_TEA
  | typeof TILE.STALL_FRUIT
  | typeof TILE.ATM
  | typeof TILE.FUEL_PUMP;

const GOODS: readonly Color[] = [
  '#e74c3c',
  '#f1c40f',
  '#3498db',
  '#2ecc71',
  '#e67e22',
  '#9b59b6',
  '#ecf0f1',
];

function bricks(c: Canvas, x: number, y: number, top = 0): void {
  c.rect(x, y + top, T, T - top, '#7a3e2c');
  for (let row = 0; row * 8 + top < T; row++) {
    const by = y + top + row * 8;
    const offset = row % 2 === 0 ? 0 : 8;
    for (let col = -1; col < 3; col++) {
      const bx = x + offset + col * 16;
      c.rect(bx + 1, by + 1, 14, 6, '#a8553a');
      c.rect(bx + 1, by + 1, 14, 1, '#c06a4b');
    }
  }
}

function umbrella(c: Canvas, x: number, y: number, main: Color, stripe: Color): void {
  c.ellipse(x + 16, y + 29, 12, 3, SHADOW);
  // Cart peeking out below the canopy.
  c.rect(x + 7, y + 22, 18, 5, '#8b5a2b');
  c.circle(x + 9, y + 28, 2, '#2d2d2d');
  c.circle(x + 23, y + 28, 2, '#2d2d2d');
  c.circle(x + 16, y + 13, 13, main);
  for (let a = 0; a < 8; a += 2) {
    const a0 = (a / 8) * Math.PI * 2;
    const a1 = ((a + 1) / 8) * Math.PI * 2;
    c.triangle(
      x + 16,
      y + 13,
      x + 16 + Math.cos(a0) * 13,
      y + 13 + Math.sin(a0) * 13,
      x + 16 + Math.cos(a1) * 13,
      y + 13 + Math.sin(a1) * 13,
      stripe,
    );
  }
  c.circle(x + 16, y + 13, 2, '#5e3819');
  c.outline('#2d2d2d');
}

export const PLACE_TILE_DRAWERS: Record<PlaceTileId, TileDrawer> = {
  [TILE.BRICK_WALL]: (c, x, y) => {
    bricks(c, x, y);
  },
  [TILE.PLASTER_WALL]: (c, x, y, rng) => {
    c.rect(x, y, T, T, '#e8dcc0');
    c.speckle(x, y, T, T, ['#dfd1b1', '#f0e6cf'], 50, rng);
    c.rect(x, y, T, 3, '#cdb98f');
    c.rect(x, y + T - 3, T, 3, '#cdb98f');
    for (const px of [0, 16]) c.rect(x + px, y + 3, 1, T - 6, '#d6c49c');
  },
  [TILE.WHITE_WALL]: (c, x, y) => {
    c.rect(x, y, T, T, '#e9edf0');
    c.rect(x, y + 12, T, 5, '#5b8fc7');
    for (const px of [0, 16]) c.rect(x + px, y, 1, T, '#c8d0d6');
    c.rect(x, y + 31, T, 1, '#c8d0d6');
  },
  [TILE.SHOP_WINDOW]: (c, x, y, rng) => {
    bricks(c, x, y);
    c.rect(x + 3, y + 4, 26, 24, '#5e3a2a');
    c.rect(x + 4, y + 5, 24, 22, '#9fd0ea');
    for (const sy of [10, 17, 24]) {
      c.rect(x + 4, y + sy, 24, 1, '#7a6a5a');
      for (let i = 0; i < 5; i++) {
        const color = GOODS[Math.floor(rng() * GOODS.length)] ?? '#ffffff';
        c.rect(x + 5 + i * 5, y + sy - 3, 3, 3, color);
      }
    }
    for (let i = 0; i < 8; i++) c.px(x + 6 + i, y + 13 - i, '#e6f5fc');
  },
  [TILE.AWNING]: (c, x, y) => {
    bricks(c, x, y, 14);
    c.rect(x + 5, y + 18, 22, 10, '#9fd0ea');
    c.rect(x + 5, y + 18, 22, 1, '#5e3a2a');
    for (let sx = 0; sx < T; sx += 4) {
      c.rect(x + sx, y, 4, 12, sx % 8 === 0 ? '#d63c3c' : '#f4f1e8');
    }
    for (let sx = 0; sx < T; sx += 4)
      c.circle(x + sx + 2, y + 12, 2, sx % 8 === 0 ? '#d63c3c' : '#f4f1e8');
    c.rect(x, y, T, 1, '#8e2424');
  },
  [TILE.CHECKER_FLOOR]: (c, x, y) => {
    for (let ty = 0; ty < 4; ty++) {
      for (let tx = 0; tx < 4; tx++) {
        c.rect(x + tx * 8, y + ty * 8, 8, 8, (tx + ty) % 2 === 0 ? '#efe6d2' : '#b9533f');
      }
    }
  },
  [TILE.CARPET]: (c, x, y, rng) => {
    // Seamless pattern: no per-tile border, so large halls read as one continuous carpet.
    c.rect(x, y, T, T, '#7a1f2b');
    c.speckle(x, y, T, T, ['#741c28', '#82242f'], 60, rng);
    c.triangle(x + 16, y + 9, x + 23, y + 16, x + 16, y + 23, '#8c2633');
    c.triangle(x + 16, y + 9, x + 9, y + 16, x + 16, y + 23, '#8c2633');
    c.rect(x + 15, y + 15, 2, 2, '#c9a227');
    for (const [cx, cy] of [
      [0, 0],
      [31, 0],
      [0, 31],
      [31, 31],
    ] as const) {
      c.px(x + cx, y + cy, '#a8862a');
    }
  },
  [TILE.CLINIC_FLOOR]: (c, x, y, rng) => {
    c.rect(x, y, T, T, '#dbe8ef');
    c.speckle(x, y, T, T, ['#d1e1ea', '#e6f0f5'], 30, rng);
    c.rect(x, y + 15, T, 1, '#c2d4de');
    c.rect(x + 15, y, 1, T, '#c2d4de');
  },
  [TILE.SHELF]: (c, x, y, rng) => {
    c.ellipse(x + 16, y + 28, 13, 3, SHADOW);
    c.rect(x + 3, y + 4, 26, 22, '#5e3819');
    c.rect(x + 4, y + 5, 24, 20, '#7a4f2a');
    for (const sy of [10, 17, 24]) {
      c.rect(x + 4, y + sy, 24, 1, '#4a2c14');
      for (let i = 0; i < 6; i++) {
        const color = GOODS[Math.floor(rng() * GOODS.length)] ?? '#ffffff';
        c.rect(x + 5 + i * 4, y + sy - 4, 3, 4, color);
      }
    }
  },
  [TILE.COUNTER]: (c, x, y) => {
    c.ellipse(x + 16, y + 27, 14, 3, SHADOW);
    c.rect(x + 2, y + 10, 28, 15, '#6e4320');
    c.rect(x + 3, y + 11, 26, 6, '#a8743f');
    c.rect(x + 18, y + 6, 8, 7, '#3a3a3a');
    c.rect(x + 19, y + 7, 6, 3, '#6fc3df');
    c.rect(x + 6, y + 12, 6, 3, '#e9e4d8');
  },
  [TILE.DESK_PC]: (c, x, y) => {
    c.circle(x + 16, y + 25, 5, '#3c4a5a');
    c.circle(x + 16, y + 25, 3, '#4f6275');
    c.rect(x + 3, y + 5, 26, 14, '#9a7b55');
    c.rect(x + 3, y + 5, 26, 1, '#b8976c');
    c.rect(x + 11, y + 6, 10, 7, '#2a2a2a');
    c.rect(x + 12, y + 7, 8, 5, '#5fb3e6');
    c.rect(x + 12, y + 14, 8, 2, '#d9d9d9');
    c.rect(x + 23, y + 14, 3, 3, '#d9d9d9');
  },
  [TILE.DINING_TABLE]: (c, x, y) => {
    for (const [cx, cy] of [
      [16, 4],
      [16, 28],
      [4, 16],
      [28, 16],
    ] as const) {
      c.rect(x + cx - 3, y + cy - 3, 6, 6, '#8b5a2b');
    }
    c.circle(x + 16, y + 16, 8, '#6e4320');
    c.circle(x + 16, y + 16, 7, '#c8964f');
    c.circle(x + 13, y + 14, 2, '#ffffff');
    c.circle(x + 19, y + 18, 2, '#ffffff');
    c.px(x + 13, y + 14, '#e67e22');
    c.px(x + 19, y + 18, '#2ecc71');
  },
  [TILE.BUNK_BED]: (c, x, y) => {
    c.rect(x + 5, y + 1, 22, 30, '#5e3819');
    c.rect(x + 7, y + 3, 18, 12, '#f0f0f0');
    c.rect(x + 7, y + 7, 18, 8, '#3a7bd5');
    c.rect(x + 7, y + 17, 18, 12, '#f0f0f0');
    c.rect(x + 7, y + 21, 18, 8, '#2e9e6a');
    c.rect(x + 5, y + 15, 22, 2, '#5e3819');
    for (const ly of [4, 9, 14, 19, 24]) c.rect(x + 25, y + ly, 2, 1, '#8b5a2b');
  },
  [TILE.STOVE]: (c, x, y) => {
    c.rect(x + 2, y + 6, 28, 20, '#7f8a90');
    c.rect(x + 3, y + 7, 26, 18, '#9aa3a8');
    for (const bx of [10, 22]) {
      c.circle(x + bx, y + 16, 5, '#2d2d2d');
      c.circle(x + bx, y + 16, 2, '#e67e22');
    }
    c.circle(x + 22, y + 14, 4, '#b0b0b0');
    c.rect(x + 25, y + 13, 4, 1, '#5d5d5d');
  },
  [TILE.GYM_RACK]: (c, x, y) => {
    c.ellipse(x + 16, y + 27, 13, 3, SHADOW);
    c.rect(x + 3, y + 8, 26, 16, '#3d3d3d');
    c.rect(x + 3, y + 15, 26, 2, '#6d6d6d');
    for (const dy of [11, 20]) {
      for (const dx of [6, 15, 24]) {
        c.rect(x + dx - 3, y + dy, 6, 1, '#9a9a9a');
        c.rect(x + dx - 4, y + dy - 2, 2, 5, '#1d1d1d');
        c.rect(x + dx + 2, y + dy - 2, 2, 5, '#1d1d1d');
      }
    }
  },
  [TILE.SCHOOL_DESK]: (c, x, y) => {
    c.rect(x + 4, y + 5, 24, 11, '#c49a5a');
    c.rect(x + 4, y + 5, 24, 1, '#d8b47a');
    c.rect(x + 8, y + 7, 7, 6, '#3a7bd5');
    c.rect(x + 18, y + 8, 6, 1, '#2d2d2d');
    c.rect(x + 4, y + 20, 24, 5, '#8b5a2b');
  },
  [TILE.HOSPITAL_BED]: (c, x, y) => {
    c.rect(x + 6, y + 1, 20, 30, '#aab3ba');
    c.rect(x + 7, y + 2, 18, 28, '#ffffff');
    c.rect(x + 9, y + 4, 14, 5, '#e8eef2');
    c.rect(x + 7, y + 12, 18, 18, '#7fb7e6');
    c.rect(x + 15, y + 16, 2, 8, '#e74c3c');
    c.rect(x + 12, y + 19, 8, 2, '#e74c3c');
  },
  [TILE.PLANT_POT]: (c, x, y) => {
    c.ellipse(x + 16, y + 29, 8, 2, SHADOW);
    c.rect(x + 10, y + 20, 12, 9, '#b5651d');
    c.rect(x + 9, y + 19, 14, 2, '#cd7a33');
    c.circle(x + 16, y + 13, 7, '#2f7a3a');
    c.circle(x + 11, y + 15, 5, '#3d9149');
    c.circle(x + 21, y + 15, 5, '#3d9149');
    c.circle(x + 14, y + 10, 3, '#4fa85a');
    c.outline('#1f3a22');
  },
  [TILE.SOFA]: (c, x, y) => {
    c.ellipse(x + 16, y + 28, 14, 3, SHADOW);
    c.rect(x + 2, y + 6, 28, 7, '#2f5a8a');
    c.rect(x + 2, y + 12, 28, 13, '#3d6fa8');
    c.rect(x + 2, y + 8, 5, 17, '#2f5a8a');
    c.rect(x + 25, y + 8, 5, 17, '#2f5a8a');
    c.rect(x + 15, y + 13, 1, 11, '#2f5a8a');
  },
  [TILE.STALL_TEA]: (c, x, y) => {
    umbrella(c, x, y, '#d63c3c', '#f4f1e8');
  },
  [TILE.STALL_FRUIT]: (c, x, y) => {
    umbrella(c, x, y, '#2e9e6a', '#f1c40f');
  },
  [TILE.ATM]: (c, x, y) => {
    c.ellipse(x + 16, y + 29, 9, 2, SHADOW);
    c.rect(x + 8, y + 3, 16, 26, '#2f5f8f');
    c.rect(x + 8, y + 3, 16, 4, '#e67e22');
    c.rect(x + 11, y + 9, 10, 7, '#9fe3ff');
    for (let r = 0; r < 3; r++)
      for (let k = 0; k < 3; k++) c.rect(x + 12 + k * 3, y + 19 + r * 3, 2, 2, '#d9d9d9');
    c.outline('#1d2d3d');
  },
  [TILE.FUEL_PUMP]: (c, x, y) => {
    c.ellipse(x + 16, y + 29, 10, 2, SHADOW);
    c.rect(x + 9, y + 5, 14, 24, '#d63c3c');
    c.rect(x + 11, y + 8, 10, 6, '#1d1d1d');
    c.rect(x + 12, y + 10, 8, 2, '#2ecc71');
    c.rect(x + 11, y + 17, 10, 3, '#f4f1e8');
    c.line(x + 23, y + 12, x + 27, y + 16, '#1d1d1d');
    c.line(x + 27, y + 16, x + 27, y + 24, '#1d1d1d');
    c.outline('#5e1414');
  },
};

// ---------------------------------------------------------------------------
// Category icon badges (24x24), one per PLACE_CATEGORIES entry, in that order.
// ---------------------------------------------------------------------------

export const ICON_SIZE = 24;

const ICON_COLORS: Readonly<Record<PlaceCategory, string>> = {
  office: '#3a6ea5',
  shop: '#d9822b',
  food: '#c0392b',
  cafe: '#8e5a2b',
  hotel: '#7d3c98',
  pg: '#16a085',
  bank: '#2c7a4b',
  health: '#e74c3c',
  education: '#2e86c1',
  gym: '#34495e',
  fuel: '#b7950b',
  community: '#a04000',
  worship: '#ca6f1e',
  house: '#7f8c8d',
  stall: '#e67e22',
};

const W = '#ffffff';

type Pictogram = (c: Canvas, x: number, y: number) => void;

const house: Pictogram = (c, x, y) => {
  c.triangle(x + 5, y + 12, x + 12, y + 5, x + 19, y + 12, W);
  c.rect(x + 7, y + 12, 10, 7, W);
};

const PICTOGRAMS: Readonly<Record<PlaceCategory, Pictogram>> = {
  office: (c, x, y) => {
    c.rect(x + 6, y + 9, 12, 9, W);
    c.rect(x + 9, y + 6, 6, 1, W);
    c.rect(x + 9, y + 6, 1, 3, W);
    c.rect(x + 14, y + 6, 1, 3, W);
    c.rect(x + 6, y + 12, 12, 1, ICON_COLORS.office);
  },
  shop: (c, x, y) => {
    c.rect(x + 6, y + 9, 12, 10, W);
    c.line(x + 9, y + 9, x + 9, y + 6, W);
    c.line(x + 9, y + 6, x + 15, y + 6, W);
    c.line(x + 15, y + 6, x + 15, y + 9, W);
  },
  food: (c, x, y) => {
    for (const fx of [7, 9, 11]) c.rect(x + fx, y + 5, 1, 5, W);
    c.rect(x + 7, y + 10, 5, 2, W);
    c.rect(x + 9, y + 12, 1, 7, W);
    c.rect(x + 15, y + 5, 2, 8, W);
    c.rect(x + 15, y + 13, 1, 6, W);
  },
  cafe: (c, x, y) => {
    c.rect(x + 6, y + 10, 9, 8, W);
    c.rect(x + 15, y + 11, 3, 1, W);
    c.rect(x + 17, y + 11, 1, 4, W);
    c.rect(x + 15, y + 14, 3, 1, W);
    for (const sx of [8, 11]) c.line(x + sx, y + 8, x + sx + 1, y + 5, W);
  },
  hotel: (c, x, y) => {
    c.rect(x + 5, y + 7, 2, 11, W);
    c.rect(x + 5, y + 13, 14, 3, W);
    c.rect(x + 17, y + 13, 2, 5, W);
    c.rect(x + 8, y + 10, 4, 3, W);
  },
  pg: (c, x, y) => {
    house(c, x, y);
    c.rect(x + 9, y + 13, 6, 3, ICON_COLORS.pg);
    c.rect(x + 9, y + 13, 2, 1, W);
  },
  bank: (c, x, y) => {
    c.triangle(x + 5, y + 9, x + 12, y + 5, x + 19, y + 9, W);
    for (const px of [7, 11, 15]) c.rect(x + px, y + 10, 2, 6, W);
    c.rect(x + 5, y + 17, 14, 2, W);
  },
  health: (c, x, y) => {
    c.rect(x + 10, y + 5, 4, 14, W);
    c.rect(x + 5, y + 10, 14, 4, W);
  },
  education: (c, x, y) => {
    c.triangle(x + 4, y + 10, x + 12, y + 6, x + 20, y + 10, W);
    c.triangle(x + 4, y + 10, x + 12, y + 14, x + 20, y + 10, W);
    c.rect(x + 8, y + 12, 8, 4, W);
    c.rect(x + 18, y + 10, 1, 6, W);
  },
  gym: (c, x, y) => {
    c.rect(x + 7, y + 11, 10, 2, W);
    c.rect(x + 4, y + 8, 3, 8, W);
    c.rect(x + 17, y + 8, 3, 8, W);
  },
  fuel: (c, x, y) => {
    c.rect(x + 6, y + 6, 8, 13, W);
    c.rect(x + 7, y + 7, 6, 4, ICON_COLORS.fuel);
    c.line(x + 14, y + 8, x + 17, y + 11, W);
    c.line(x + 17, y + 11, x + 17, y + 16, W);
  },
  community: (c, x, y) => {
    for (const hx of [8, 16]) {
      c.circle(x + hx, y + 8, 2, W);
      c.rect(x + hx - 3, y + 12, 6, 6, W);
    }
  },
  worship: (c, x, y) => {
    c.circle(x + 12, y + 13, 5, W);
    c.rect(x + 7, y + 13, 11, 6, W);
    c.rect(x + 11, y + 4, 2, 5, W);
  },
  house,
  stall: (c, x, y) => {
    c.triangle(x + 4, y + 10, x + 12, y + 5, x + 20, y + 10, W);
    c.rect(x + 11, y + 10, 2, 3, W);
    c.rect(x + 6, y + 13, 12, 4, W);
    c.circle(x + 8, y + 18, 1, W);
    c.circle(x + 16, y + 18, 1, W);
  },
};

export function generatePlaceIcons(): void {
  const c = new Canvas(PLACE_CATEGORIES.length * ICON_SIZE, ICON_SIZE);
  PLACE_CATEGORIES.forEach((category, i) => {
    const x = i * ICON_SIZE;
    c.frame(x, 0, ICON_SIZE, ICON_SIZE);
    c.circle(x + 12, 12, 11, '#1b1d23');
    c.circle(x + 12, 12, 10, ICON_COLORS[category]);
    PICTOGRAMS[category](c, x, 0);
  });
  c.save('sprites/icons.png');
}
