import { TILESET } from '../tileset';
import { Canvas, SHADOW } from './canvas';

const T = TILESET.tileSize;

/** Draws in 2 px "Kenney pixels" relative to an origin (fractions allowed for fine detail). */
const pen =
  (c: Canvas, x: number, y: number) =>
  (lx: number, ly: number, w: number, h: number, color: string): void => {
    c.rect(
      Math.round(x + lx * 2),
      Math.round(y + ly * 2),
      Math.round(w * 2),
      Math.round(h * 2),
      color,
    );
  };

type P = ReturnType<typeof pen>;

const BULBS = ['#ff4a4a', '#ffd23f', '#4ad66d', '#4aa8ff', '#ff7ae0'] as const;

/** Frames of `sprites/festive.png` (32 px each). */
export const FESTIVE_FRAMES = {
  STAR_LANTERN: 0,
  LIGHTS_A: 1,
  LIGHTS_B: 2,
  SMALL_TREE_TOP: 3,
  SMALL_TREE: 4,
  GIFT_RED: 5,
  GIFT_GREEN: 6,
  CAKE_STALL_TOP: 7,
  CAKE_STALL: 8,
} as const;

/** A five-pointed paper star lantern hanging from a string (as hung outside homes). */
function starLantern(p: P): void {
  p(7.5, 0, 0.5, 3, '#5a4632');
  const red = '#e8423a';
  const dark = '#b02a2a';
  p(7, 3, 2, 2, red);
  p(5, 5, 6, 2, red);
  p(3, 6, 10, 1.5, red);
  p(5.5, 7.5, 5, 2, red);
  p(4.5, 9.5, 2, 2, red);
  p(9.5, 9.5, 2, 2, red);
  p(6.5, 6, 3, 3, '#ffd23f'); // glowing centre
  p(3, 7, 10, 0.5, dark);
  // Paper tails.
  p(6.5, 11.5, 0.75, 3, '#ffd23f');
  p(8.75, 11.5, 0.75, 3.5, '#4ad66d');
}

/** A sagging string of fairy lights across the top of a tile; `shift` changes bulb colours. */
function fairyLights(p: P, shift: number): void {
  const sag = [0, 0.5, 1, 1.25, 1.25, 1, 0.5, 0];
  for (let i = 0; i < 8; i++) p(i * 2, 1 + (sag[i] ?? 0), 2, 0.5, '#2b2b30');
  for (let k = 0; k < 4; k++) {
    const bx = k * 4 + 1;
    const by = 1.5 + (sag[k * 2] ?? 0);
    p(bx, by, 1.5, 1.5, BULBS[(k + shift) % BULBS.length] ?? '#ffd23f');
  }
}

/** Small potted Christmas tree with baubles: top half and bottom half (32x64 together). */
function smallTreeTop(p: P): void {
  p(7, 9, 2, 2, '#ffd23f'); // star
  p(6.5, 11, 3, 2, '#2e7d3a');
  p(5.5, 13, 5, 3, '#2e7d3a');
  p(7.5, 12, 1, 1, '#ff4a4a');
  p(6, 14.5, 1, 1, '#4aa8ff');
}
function smallTree(p: P): void {
  p(4, 0, 8, 3, '#2e7d3a');
  p(3, 3, 10, 4, '#2a7034');
  p(2, 7, 12, 3, '#256230');
  p(4, 1.5, 1, 1, '#ffd23f');
  p(10, 2, 1, 1, '#ff4a4a');
  p(6, 5, 1, 1, '#4aa8ff');
  p(11, 6, 1, 1, '#ffd23f');
  p(4, 8, 1, 1, '#ff4a4a');
  p(9, 8.5, 1, 1, '#ff7ae0');
  p(7, 10, 2, 2, '#6b4a2b');
  p(5, 12, 6, 3, '#c0392b');
  p(5, 12, 6, 0.75, '#e05a4b');
}

function gift(p: P, box: string, ribbon: string): void {
  p(3, 7, 10, 7, box);
  p(3, 7, 10, 1, '#ffffff40');
  p(7, 7, 2, 7, ribbon);
  p(3, 9.5, 10, 1.5, ribbon);
  p(5, 5, 2.5, 2, ribbon);
  p(8.5, 5, 2.5, 2, ribbon);
}

function cakeStallTop(p: P): void {
  // Red-and-white striped canopy on poles.
  for (let i = 0; i < 8; i++) p(i * 2, 10, 2, 4, i % 2 === 0 ? '#e8423a' : '#ffffff');
  p(0, 14, 16, 1, '#a82a2a');
  p(1, 15, 0.75, 1, '#6b4a2b');
  p(14.25, 15, 0.75, 1, '#6b4a2b');
}
function cakeStall(p: P): void {
  p(1, 0, 0.75, 8, '#6b4a2b');
  p(14.25, 0, 0.75, 8, '#6b4a2b');
  // Table with a festive cloth and cakes.
  p(1, 7, 14, 6, '#2f9a4a');
  p(1, 7, 14, 1, '#4ad66d');
  for (const x of [1, 5, 9, 13]) p(x, 12, 2, 1, '#ffffff');
  p(2.5, 4, 4, 3, '#6b3a1e'); // plum cake
  p(2.5, 4, 4, 1, '#f4f4f0');
  p(3.5, 3, 1, 1, '#ff4a4a');
  p(8, 5, 5, 2, '#a0602f'); // cookies
  p(8.5, 4.5, 1, 1, '#ffd23f');
  p(11, 4.5, 1, 1, '#ffd23f');
  p(1, 13, 14, 1, '#1d5e2d');
}

/** `sprites/festive.png`: Christmas decorations, one 32 px frame each (FESTIVE_FRAMES order). */
export function generateFestiveSheet(): void {
  const drawers: readonly ((p: P) => void)[] = [
    starLantern,
    (p) => {
      fairyLights(p, 0);
    },
    (p) => {
      fairyLights(p, 2);
    },
    smallTreeTop,
    smallTree,
    (p) => {
      gift(p, '#d63a3a', '#ffd23f');
    },
    (p) => {
      gift(p, '#2f9a4a', '#f4f4f0');
    },
    cakeStallTop,
    cakeStall,
  ];
  const c = new Canvas(drawers.length * T, T);
  drawers.forEach((draw, k) => {
    c.frame(k * T, 0, T, T);
    if (k === FESTIVE_FRAMES.GIFT_RED || k === FESTIVE_FRAMES.GIFT_GREEN) {
      c.ellipse(k * T + 16, 29, 11, 2, SHADOW);
    }
    if (k === FESTIVE_FRAMES.SMALL_TREE || k === FESTIVE_FRAMES.CAKE_STALL) {
      c.ellipse(k * T + 16, 30, 13, 2, SHADOW);
    }
    draw(pen(c, k * T, 0));
  });
  c.save('sprites/festive.png');
}

/**
 * `sprites/xmas-tree.png`: the big plaza tree (96x128 px = 3x4 tiles): tiers of fir with tinsel,
 * baubles and lights, a gold star on top, in a decorated tub.
 */
export function generateChristmasTree(): void {
  const W = 3 * T;
  const H = 4 * T;
  const c = new Canvas(W, H);
  c.frame(0, 0, W, H);
  const p = pen(c, 0, 0);
  c.ellipse(W / 2, H - 6, 30, 5, SHADOW);
  // Tiers (widest at the bottom), each with a darker rim.
  const tiers: readonly [number, number, number][] = [
    // [top y, bottom y, half width at bottom] in Kenney px
    [6, 20, 9],
    [14, 32, 14],
    [24, 46, 20],
  ];
  for (const [top, bottom, half] of tiers) {
    c.triangle(
      48,
      top * 2,
      48 - half * 2 - 2,
      bottom * 2 + 2,
      48 + half * 2 + 2,
      bottom * 2 + 2,
      '#1d5e2d',
    );
    c.triangle(48, top * 2 + 2, 48 - half * 2, bottom * 2, 48 + half * 2, bottom * 2, '#2e8b3e');
    c.triangle(48, top * 2 + 6, 48 - half, bottom * 2 - 4, 48 - 2, bottom * 2 - 4, '#3fa451');
  }
  // Tinsel garlands.
  const garland = (y0: number, y1: number, x0: number, x1: number, color: string) => {
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      c.rect(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), 2, 2, color);
    }
  };
  garland(36, 46, 30, 62, '#ffd23f');
  garland(58, 72, 26, 70, '#f4f4f0');
  garland(78, 92, 16, 82, '#ffd23f');
  // Baubles and bulbs.
  const baubles: readonly [number, number, string][] = [
    [22, 13, '#ff4a4a'],
    [26, 17, '#4aa8ff'],
    [18, 24, '#ffd23f'],
    [29, 26, '#ff4a4a'],
    [21, 29, '#ff7ae0'],
    [14, 36, '#4aa8ff'],
    [24, 35, '#ff4a4a'],
    [33, 38, '#ffd23f'],
    [10, 43, '#ffd23f'],
    [19, 42, '#4ad66d'],
    [28, 44, '#ff4a4a'],
    [37, 43, '#4aa8ff'],
  ];
  for (const [x, y, color] of baubles) {
    p(x, y, 2, 2, color);
    p(x, y, 1, 1, '#ffffff');
  }
  // Star.
  p(22, 1, 4, 4, '#ffd23f');
  p(20.5, 2.5, 7, 1, '#ffd23f');
  p(23, 0, 2, 6, '#ffd23f');
  p(23, 2, 2, 2, '#fff6c2');
  // Trunk and tub.
  p(22, 47, 4, 4, '#6b4a2b');
  p(18, 51, 12, 8, '#c0392b');
  p(18, 51, 12, 1.5, '#e05a4b');
  p(18, 55, 12, 1, '#ffd23f');
  c.save('sprites/xmas-tree.png');
}
