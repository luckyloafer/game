import {
  CAR_COLORS,
  carTile,
  FACADE_KINDS,
  FACADE_PART,
  facadeTile,
  PLASTER_COLORS,
  plasterPlainTile,
  plasterWallTile,
  ROOF_PROPS,
  ROOF_STYLES,
  roofPropTile,
  roofTile,
  SCENERY,
  TILE,
  TILESET,
  TILESET_ROWS,
  type TileId,
} from '../tileset';
import { drawFacade, drawPlasterWall, drawRoofProp } from './buildingArt';
import { SCENERY_DRAWERS } from './peopleArt';
import { Canvas, mulberry32, SHADOW } from './canvas';
import { citySheet, drawKenney } from './kenney';
import {
  DOOR_CLOSED,
  DOOR_OPEN,
  drawCarPart,
  drawCharacterSheetFrame,
  drawRoof,
  KENNEY_TILE_DRAWERS,
} from './kenneyArt';
import { PLACE_TILE_DRAWERS, type TileDrawer } from './placeArt';

const T = TILESET.tileSize;

function foliage(c: Canvas, ox: number, oy: number, cy: number): void {
  c.circle(ox + 16, oy + cy, 14, '#2f7a3a');
  c.circle(ox + 13, oy + cy - 3, 9, '#3d9149');
  c.circle(ox + 11, oy + cy - 6, 4, '#4fa85a');
  for (let x = 0; x < T; x++) {
    for (let y = 0; y < T; y++) {
      const dx = x - 16;
      const dy = y - cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > 11 && d <= 14 && dy > 4) c.px(ox + x, oy + y, '#256230');
    }
  }
}

const grass: TileDrawer = (c, x, y, rng) => {
  c.rect(x, y, T, T, '#5a9e4b');
  c.speckle(x, y, T, T, ['#4e8f41', '#68ad57'], 60, rng);
};

const water: TileDrawer = (c, x, y, rng) => {
  c.rect(x, y, T, T, '#3b7dd8');
  c.speckle(x, y, T, T, ['#356fc2'], 50, rng);
  for (let i = 0; i < 5; i++) {
    c.rect(x + Math.floor(rng() * 26), y + 2 + Math.floor(rng() * 28), 5, 1, '#7fb2f0');
  }
};

/** Hand-drawn fallbacks (interiors, signs); Kenney art takes precedence where it exists. */
const HAND_DRAWN: Partial<Record<TileId, TileDrawer>> = {
  [TILE.GRASS]: grass,
  [TILE.GRASS_TUFT]: (c, x, y, rng) => {
    grass(c, x, y, rng);
    for (let i = 0; i < 5; i++) {
      const tx = x + 3 + Math.floor(rng() * 24);
      const ty = y + 4 + Math.floor(rng() * 24);
      c.px(tx, ty, '#3f7d34');
      c.px(tx + 1, ty - 1, '#3f7d34');
      c.px(tx + 2, ty, '#3f7d34');
    }
  },
  [TILE.FLOWERS]: (c, x, y, rng) => {
    grass(c, x, y, rng);
    const petals = ['#ffffff', '#f7a1c4', '#9ecbff'];
    for (let i = 0; i < 6; i++) {
      const fx = x + 3 + Math.floor(rng() * 26);
      const fy = y + 3 + Math.floor(rng() * 26);
      const petal = petals[i % petals.length] ?? '#ffffff';
      c.px(fx - 1, fy, petal);
      c.px(fx + 1, fy, petal);
      c.px(fx, fy - 1, petal);
      c.px(fx, fy + 1, petal);
      c.px(fx, fy, '#f5d142');
    }
  },
  [TILE.PATH]: (c, x, y, rng) => {
    c.rect(x, y, T, T, '#c8a96e');
    c.speckle(x, y, T, T, ['#b8975c', '#d6ba83'], 70, rng);
    for (let i = 0; i < 4; i++) {
      c.rect(x + Math.floor(rng() * 30), y + Math.floor(rng() * 30), 2, 2, '#9c8155');
    }
  },
  [TILE.WATER]: water,
  [TILE.SAND]: (c, x, y, rng) => {
    c.rect(x, y, T, T, '#e3cf94');
    c.speckle(x, y, T, T, ['#d4bd7c', '#efdca8'], 70, rng);
  },
  [TILE.FLOOR]: (c, x, y, rng) => {
    c.rect(x, y, T, T, '#a8743f');
    for (let row = 0; row < 4; row++) {
      c.rect(x, y + row * 8 + 7, T, 1, '#8a5d30');
      c.rect(x + (row % 2 === 0 ? 10 : 24), y + row * 8, 1, 7, '#8a5d30');
    }
    c.speckle(x, y, T, T, ['#b5824c', '#9a6a38'], 40, rng);
  },
  [TILE.WALL]: (c, x, y) => {
    c.rect(x, y, T, T, '#6e6e7a');
    for (let row = 0; row < 4; row++) {
      const offset = row % 2 === 0 ? 0 : 8;
      for (let col = -1; col < 2; col++) {
        const bx = x + offset + col * 16;
        c.rect(bx + 1, y + row * 8 + 1, 14, 6, '#8d8d99');
        c.rect(bx + 1, y + row * 8 + 1, 14, 1, '#a5a5b0');
      }
    }
  },
  [TILE.TREE_TRUNK]: (c, x, y) => {
    c.ellipse(x + 16, y + 28, 10, 3, SHADOW);
    c.rect(x + 13, y + 2, 7, 26, '#6b4a2b');
    c.rect(x + 17, y + 2, 3, 26, '#553a21');
    c.rect(x + 11, y + 26, 11, 2, '#6b4a2b');
    foliage(c, x, y, -12);
  },
  [TILE.TREE_CANOPY]: (c, x, y) => {
    foliage(c, x, y, 20);
  },
  [TILE.BUSH]: (c, x, y, rng) => {
    c.ellipse(x + 16, y + 27, 13, 3, SHADOW);
    c.ellipse(x + 16, y + 18, 13, 10, '#2f7a3a');
    c.ellipse(x + 13, y + 15, 8, 6, '#3e8a43');
    c.ellipse(x + 11, y + 13, 3, 2, '#4fa85a');
    for (let i = 0; i < 4; i++) {
      c.rect(x + 8 + Math.floor(rng() * 16), y + 12 + Math.floor(rng() * 10), 2, 2, '#c0392b');
    }
  },
  [TILE.FENCE]: (c, x, y) => {
    c.rect(x, y + 12, T, 4, '#b58a58');
    c.rect(x, y + 20, T, 4, '#b58a58');
    c.rect(x, y + 15, T, 1, '#8a6232');
    c.rect(x, y + 23, T, 1, '#8a6232');
    for (const px of [3, 25]) {
      c.rect(x + px, y + 8, 4, 20, '#9b7447');
      c.rect(x + px, y + 8, 4, 1, '#c9a274');
    }
  },
  [TILE.TABLE]: (c, x, y) => {
    c.ellipse(x + 16, y + 27, 12, 3, SHADOW);
    c.rect(x + 6, y + 20, 3, 8, '#5e3819');
    c.rect(x + 23, y + 20, 3, 8, '#5e3819');
    c.rect(x + 4, y + 8, 24, 14, '#6e4320');
    c.rect(x + 5, y + 9, 22, 11, '#8b5a2b');
    c.rect(x + 13, y + 11, 6, 5, '#e9e4d8');
  },
  [TILE.SIGN]: (c, x, y) => {
    c.ellipse(x + 16, y + 29, 6, 2, SHADOW);
    c.rect(x + 14, y + 16, 4, 14, '#6b4a2b');
    c.rect(x + 4, y + 4, 24, 15, '#8a6232');
    c.rect(x + 5, y + 5, 22, 13, '#c49a5a');
    for (const ly of [8, 11, 14]) c.rect(x + 8, y + ly, ly === 14 ? 10 : 16, 1, '#5c3d1c');
  },
  [TILE.STONE]: (c, x, y, rng) => {
    c.rect(x, y, T, T, '#b9b4a8');
    c.speckle(x, y, T, T, ['#aca79b', '#c7c2b6'], 60, rng);
    c.rect(x, y + 15, T, 1, '#9d988c');
    c.rect(x + 15, y, 1, T, '#9d988c');
  },
  [TILE.BED]: (c, x, y) => {
    c.rect(x + 5, y + 1, 22, 30, '#5e3819');
    c.rect(x + 6, y + 2, 20, 28, '#7a4f2a');
    c.rect(x + 9, y + 4, 14, 6, '#f0f0f0');
    c.rect(x + 7, y + 11, 18, 18, '#c0392b');
    c.rect(x + 7, y + 11, 18, 2, '#e05a4b');
  },
  [TILE.ASPHALT]: (c, x, y, rng) => {
    c.rect(x, y, T, T, '#4a4d52');
    c.speckle(x, y, T, T, ['#55585e', '#404348', '#5d6066'], 110, rng);
  },
  [TILE.CONCRETE]: (c, x, y, rng) => {
    c.rect(x, y, T, T, '#bdbab2');
    c.speckle(x, y, T, T, ['#b0ada5', '#c9c6be'], 60, rng);
    c.rect(x, y + 15, T, 1, '#a4a198');
    c.rect(x + 15, y, 1, T, '#a4a198');
  },
  [TILE.OFFICE_FLOOR]: (c, x, y, rng) => {
    c.rect(x, y, T, T, '#dcd8d0');
    c.speckle(x, y, T, T, ['#d2cec6', '#e5e2db'], 40, rng);
    c.rect(x, y + 15, T, 1, '#c6c2b9');
    c.rect(x + 15, y, 1, T, '#c6c2b9');
  },
  [TILE.GLASS_WALL]: (c, x, y) => {
    c.rect(x, y, T, T, '#4a5866');
    c.rect(x + 1, y + 1, T - 2, T - 2, '#7fa7c4');
    for (const mx of [8, 16, 24]) c.rect(x + mx, y + 1, 1, T - 2, '#4a5866');
    c.rect(x + 1, y + 15, T - 2, 1, '#4a5866');
    for (let i = 0; i < 6; i++) {
      c.px(x + 3 + i, y + 9 - i, '#b9d6ea');
      c.px(x + 19 + i, y + 25 - i, '#b9d6ea');
    }
  },
  [TILE.DIRT]: (c, x, y, rng) => {
    c.rect(x, y, T, T, '#9c7a54');
    c.speckle(x, y, T, T, ['#8a6a47', '#ad8a62'], 80, rng);
    for (let i = 0; i < 3; i++) {
      c.rect(x + Math.floor(rng() * 30), y + Math.floor(rng() * 30), 2, 2, '#7a5d3d');
    }
  },
  // Same seed as WATER so both tiles look identical.
  [TILE.WATER_WALKABLE]: (c, x, y) => {
    water(c, x, y, mulberry32(1000 + TILE.WATER));
  },
  ...PLACE_TILE_DRAWERS,
};

export function generateTileset(): void {
  const c = new Canvas(TILESET.columns * T, TILESET_ROWS * T);
  const slot = (id: number) => {
    const x = (id % TILESET.columns) * T;
    const y = Math.floor(id / TILESET.columns) * T;
    c.frame(x, y, T, T);
    return { x, y };
  };
  for (const id of Object.values(TILE)) {
    const { x, y } = slot(id);
    const draw = KENNEY_TILE_DRAWERS[id] ?? HAND_DRAWN[id];
    if (!draw) throw new Error(`No art for tile ${id}`);
    draw(c, x, y, mulberry32(1000 + id));
  }
  CAR_COLORS.forEach((_, color) => {
    for (const part of [0, 1, 2, 3] as const) {
      const { x, y } = slot(carTile(color, part));
      drawCarPart(c, x, y, color, part);
    }
  });
  for (const style of ROOF_STYLES) {
    for (let mask = 0; mask < 16; mask++) {
      const { x, y } = slot(roofTile(style, mask));
      drawRoof(c, x, y, style, mask);
    }
  }
  for (const color of PLASTER_COLORS) {
    const { x, y } = slot(plasterWallTile(color));
    drawPlasterWall(c, x, y, color);
  }
  for (const color of PLASTER_COLORS) {
    const { x, y } = slot(plasterPlainTile(color));
    drawPlasterWall(c, x, y, color, false);
  }
  for (const kind of FACADE_KINDS) {
    for (const part of Object.values(FACADE_PART)) {
      const { x, y } = slot(facadeTile(kind, part));
      drawFacade(c, x, y, kind, part);
    }
  }
  for (const style of ROOF_STYLES) {
    for (const prop of ROOF_PROPS) {
      const { x, y } = slot(roofPropTile(style, prop));
      drawRoofProp(c, x, y, style, prop);
    }
  }
  for (const id of Object.values(SCENERY)) {
    const draw = SCENERY_DRAWERS[id];
    if (!draw) throw new Error(`No art for scenery tile ${id}`);
    const { x, y } = slot(id);
    draw(c, x, y);
  }
  c.save('tilesets/world.png');
}

// ---------------------------------------------------------------------------
// Characters (Kenney RPG Urban): rows = down, left, right, up; columns = idle, step A, step B
// ---------------------------------------------------------------------------

/** Which of the six Kenney RPG Urban people is the player (the others are free for NPCs). */
export const PLAYER_CHARACTER = 0;
/** The player's look when they join as female (the "woman" base character). */
export const PLAYER_CHARACTER_FEMALE = 1;

export function generateCharacterSheet(file: string, character: number): void {
  const dirs = ['down', 'left', 'right', 'up'] as const;
  const c = new Canvas(3 * T, dirs.length * T);
  dirs.forEach((dir, row) => {
    for (let frame = 0; frame < 3; frame++) {
      c.frame(frame * T, row * T, T, T);
      c.ellipse(frame * T + 16, row * T + 30, 8, 2, SHADOW);
      drawCharacterSheetFrame(c, frame * T, row * T, character, dir, frame);
    }
  });
  c.save(file);
}

// ---------------------------------------------------------------------------
// Props: 0 door closed, 1 door open (Kenney), 2 apple, 3 coin, 4 gift, 5 plum cake
// ---------------------------------------------------------------------------

export function generateProps(): void {
  const c = new Canvas(6 * T, T);

  c.frame(0, 0, T, T);
  drawKenney(c, citySheet(), DOOR_CLOSED, 0, 0);

  c.frame(T, 0, T, T);
  drawKenney(c, citySheet(), DOOR_OPEN, T, 0);

  c.frame(2 * T, 0, T, T);
  c.ellipse(2 * T + 16, 26, 6, 2, SHADOW);
  c.circle(2 * T + 16, 18, 6, '#d63031');
  c.rect(2 * T + 13, 15, 2, 2, '#ff7675');
  c.rect(2 * T + 16, 10, 1, 3, '#6b4a2b');
  c.rect(2 * T + 17, 10, 3, 2, '#3d9149');
  c.outline('#2d2d2d');

  c.frame(3 * T, 0, T, T);
  c.ellipse(3 * T + 16, 26, 6, 2, SHADOW);
  c.circle(3 * T + 16, 17, 6, '#d4a20b');
  c.circle(3 * T + 16, 17, 5, '#f1c40f');
  c.rect(3 * T + 16, 14, 1, 7, '#d4a20b');
  c.rect(3 * T + 13, 14, 2, 2, '#fff3b0');
  c.outline('#2d2d2d');

  // 4: Christmas gift
  c.frame(4 * T, 0, T, T);
  c.ellipse(4 * T + 16, 27, 8, 2, SHADOW);
  c.rect(4 * T + 9, 13, 14, 12, '#d63a3a');
  c.rect(4 * T + 15, 13, 2, 12, '#f5c33b');
  c.rect(4 * T + 9, 17, 14, 2, '#f5c33b');
  c.rect(4 * T + 12, 9, 3, 4, '#f5c33b');
  c.rect(4 * T + 17, 9, 3, 4, '#f5c33b');
  c.outline('#2d2d2d');

  // 5: slice of plum cake
  c.frame(5 * T, 0, T, T);
  c.ellipse(5 * T + 16, 27, 8, 2, SHADOW);
  c.triangle(5 * T + 8, 24, 5 * T + 24, 24, 5 * T + 24, 13, '#6b3a1e');
  c.rect(5 * T + 9, 23, 15, 2, '#4a2612');
  c.line(5 * T + 9, 22, 5 * T + 23, 12, '#f4f4f0');
  c.rect(5 * T + 19, 17, 2, 2, '#c0392b');
  c.rect(5 * T + 15, 20, 2, 2, '#e6c04a');
  c.outline('#2d2d2d');

  c.save('sprites/props.png');
}
