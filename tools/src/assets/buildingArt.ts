import {
  FACADE_PART,
  ROOF,
  type FacadeKind,
  type FacadePart,
  type PlasterColor,
  type RoofProp,
  type RoofStyle,
} from '../tileset';
import type { Canvas } from './canvas';
import { C, citySheet, drawKenney, type TileRef } from './kenney';
import { drawRoof } from './kenneyArt';

/**
 * Building details: ground-floor plaster walls, upper-floor facades, shop signboards and
 * rooftop props. Hand-drawn parts use a 16x16 grid scaled 2x so they match Kenney's pixels.
 */

interface Plaster {
  readonly base: string;
  readonly light: string;
  readonly shade: string;
}

/** Pastel exterior paints common on Hyderabad homes and PGs. */
const PLASTER: Readonly<Record<PlasterColor, Plaster>> = {
  cream: { base: '#e8dcbc', light: '#f3ead2', shade: '#c9bb96' },
  yellow: { base: '#eed28a', light: '#f7e3ad', shade: '#cfb065' },
  sky: { base: '#b9d3e3', light: '#d4e6f1', shade: '#94b3c8' },
  peach: { base: '#edc0a1', light: '#f6d6c1', shade: '#cf9c7b' },
};

const WINDOW = {
  frame: '#f2f2ec',
  glass: '#3e5b78',
  glint: '#6f90af',
  grill: '#26323f',
  sunshade: '#8c9096',
} as const;

/** Draws in 2 px "Kenney pixels" relative to a tile origin. */
const pen =
  (c: Canvas, x: number, y: number) =>
  (lx: number, ly: number, w: number, h: number, color: string): void => {
    c.rect(x + lx * 2, y + ly * 2, w * 2, h * 2, color);
  };

/** Darkens an area by alpha-blending black over it (shadows on roofs and walls). */
function shadow(c: Canvas, x: number, y: number, w: number, h: number, alpha: number): void {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) c.blend(x + i, y + j, 0, 0, 0, alpha);
}

/** A soft oval contact shadow under a rooftop prop. */
function ovalShadow(c: Canvas, cx: number, cy: number, rx: number, ry: number): void {
  for (let y = -ry; y <= ry; y++) {
    for (let x = -rx; x <= rx; x++) {
      if ((x * x) / (rx * rx) + (y * y) / (ry * ry) <= 1) c.blend(cx + x, cy + y, 0, 0, 0, 55);
    }
  }
}

/** A grilled window under a concrete sunshade (chajja), centred in the tile. */
function drawWindow(c: Canvas, x: number, y: number, top: number, height: number): void {
  const p = pen(c, x, y);
  p(3, top - 2, 10, 1, WINDOW.sunshade);
  p(3, top - 1, 10, 1, '#6d7177');
  p(4, top, 8, height, WINDOW.frame);
  p(5, top + 1, 6, height - 2, WINDOW.glass);
  p(5, top + 1, 2, 1, WINDOW.glint);
  p(5, top + 2, 1, 1, WINDOW.glint);
  for (const gx of [7, 9]) p(gx, top + 1, 1, height - 2, WINDOW.grill);
  p(5, top + Math.floor(height / 2), 6, 1, WINDOW.grill);
}

function edges(c: Canvas, x: number, y: number, part: FacadePart, color: string): void {
  const p = pen(c, x, y);
  if (part === FACADE_PART.LEFT || part === FACADE_PART.SINGLE) p(0, 0, 1, 16, color);
  if (part === FACADE_PART.RIGHT || part === FACADE_PART.SINGLE) p(15, 0, 1, 16, color);
}

function plasterBase(c: Canvas, x: number, y: number, paint: Plaster): void {
  const p = pen(c, x, y);
  p(0, 0, 16, 16, paint.base);
  // Subtle weathering so large walls don't look flat.
  for (const [lx, ly] of [
    [2, 1],
    [13, 3],
    [1, 11],
    [12, 13],
    [7, 14],
  ] as const) {
    p(lx, ly, 1, 1, paint.light);
  }
}

/** Ground floor (blocking): plinth band, grilled window and sunshade (or a plain wall). */
export function drawPlasterWall(
  c: Canvas,
  x: number,
  y: number,
  color: PlasterColor,
  withWindow = true,
): void {
  const paint = PLASTER[color];
  const p = pen(c, x, y);
  plasterBase(c, x, y, paint);
  if (withWindow) {
    drawWindow(c, x, y, 4, 7);
    p(4, 11, 8, 1, paint.shade);
  }
  p(0, 13, 16, 3, '#9a8d7c');
  p(0, 13, 16, 1, '#b3a795');
}

const GLASS: Readonly<Record<FacadePart, TileRef>> = {
  [FACADE_PART.SINGLE]: C(12, 7),
  [FACADE_PART.LEFT]: C(13, 7),
  [FACADE_PART.MIDDLE]: C(14, 7),
  [FACADE_PART.RIGHT]: C(15, 7),
};
const GRID_GLASS: Readonly<Record<FacadePart, TileRef>> = {
  [FACADE_PART.SINGLE]: C(17, 7),
  [FACADE_PART.LEFT]: C(16, 7),
  [FACADE_PART.MIDDLE]: C(17, 7),
  [FACADE_PART.RIGHT]: C(18, 7),
};
const BRICK: Readonly<Record<FacadePart, TileRef>> = {
  [FACADE_PART.SINGLE]: C(0, 6),
  [FACADE_PART.LEFT]: C(1, 6),
  [FACADE_PART.MIDDLE]: C(2, 6),
  [FACADE_PART.RIGHT]: C(3, 6),
};

/** Kenney signboards (left, middle, right) and the facade they hang on. */
const SIGNS: Readonly<
  Record<
    'sign-brick' | 'sign-white' | 'sign-cream',
    { board: readonly TileRef[]; wall: FacadeKind }
  >
> = {
  'sign-brick': { board: [C(31, 7), C(32, 7), C(33, 7)], wall: 'brick' },
  'sign-white': { board: [C(31, 4), C(32, 4), C(33, 4)], wall: 'white' },
  'sign-cream': { board: [C(34, 4), C(35, 4), C(36, 4)], wall: 'cream' },
};

/** Upper-floor facade piece (one storey band) or a signboard on it. */
export function drawFacade(
  c: Canvas,
  x: number,
  y: number,
  kind: FacadeKind,
  part: FacadePart,
): void {
  const sheet = citySheet();
  switch (kind) {
    case 'glass':
      drawKenney(c, sheet, GLASS[part], x, y);
      return;
    case 'white':
      drawKenney(c, sheet, GRID_GLASS[part], x, y);
      return;
    case 'brick':
      drawKenney(c, sheet, BRICK[part], x, y);
      drawWindow(c, x, y, 5, 7);
      return;
    case 'cream':
    case 'yellow':
    case 'sky':
    case 'peach': {
      const paint = PLASTER[kind];
      plasterBase(c, x, y, paint);
      drawWindow(c, x, y, 4, 8);
      // Floor slab between storeys.
      pen(c, x, y)(0, 15, 16, 1, paint.shade);
      edges(c, x, y, part, paint.shade);
      return;
    }
    case 'sign-brick':
    case 'sign-white':
    case 'sign-cream': {
      const sign = SIGNS[kind];
      drawFacadeWall(c, x, y, sign.wall, part);
      const [left, middle, right] = sign.board;
      if (!left || !middle || !right) return;
      if (part === FACADE_PART.SINGLE) {
        // Short sign: the two board ends, half a tile each.
        drawKenney(c, sheet, left, x, y, { sub: { x: 0, y: 0, w: 8, h: 16 } });
        drawKenney(c, sheet, right, x + 16, y, { sub: { x: 8, y: 0, w: 8, h: 16 } });
      } else {
        const board =
          part === FACADE_PART.LEFT ? left : part === FACADE_PART.RIGHT ? right : middle;
        drawKenney(c, sheet, board, x, y);
      }
      return;
    }
  }
}

/** The plain wall behind a signboard (no window: the board covers it). */
function drawFacadeWall(c: Canvas, x: number, y: number, kind: FacadeKind, part: FacadePart) {
  if (kind === 'brick') drawKenney(c, citySheet(), BRICK[part], x, y);
  else if (kind === 'white') drawKenney(c, citySheet(), GRID_GLASS[part], x, y);
  else if (kind === 'cream') {
    plasterBase(c, x, y, PLASTER.cream);
    edges(c, x, y, part, PLASTER.cream.shade);
  }
}

const PROP_ART: Partial<Record<RoofProp, readonly TileRef[]>> = {
  // A black cylindrical water tank, as on almost every terrace in Hyderabad.
  tank: [C(15, 13)],
  ac: [C(1, 13)],
  vent: [C(0, 13)],
  panel: [C(2, 13)],
  // Clothes lines: posts at the ends.
  'laundry-l': [C(10, 13), C(4, 13)],
  'laundry-m': [C(5, 13)],
  'laundry-r': [C(11, 13), C(6, 13)],
};

const ROOF_INNER = ROOF.N | ROOF.E | ROOF.S | ROOF.W;

/** A prop standing on the plain inner roof of a style. */
export function drawRoofProp(
  c: Canvas,
  x: number,
  y: number,
  style: RoofStyle,
  prop: RoofProp,
): void {
  drawRoof(c, x, y, style, ROOF_INNER);
  const p = pen(c, x, y);
  if (prop === 'solar') {
    // Tilted panel on a frame, facing south.
    p(3, 12, 1, 2, '#5f646b');
    p(12, 12, 1, 2, '#5f646b');
    shadow(c, x + 2, y + 26, 28, 2, 50);
    p(1, 3, 14, 10, '#c2c8ce');
    p(2, 4, 12, 8, '#2b3f6b');
    for (const gx of [5, 8, 11]) p(gx, 4, 1, 8, '#4d6aa3');
    p(2, 8, 12, 1, '#4d6aa3');
    p(2, 4, 3, 1, '#7d98cc');
    return;
  }
  const refs = PROP_ART[prop] ?? [];
  if (!prop.startsWith('laundry')) ovalShadow(c, x + 16, y + 27, 10, 3);
  for (const ref of refs) drawKenney(c, citySheet(), ref, x, y);
}
