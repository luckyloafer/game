import {
  NPC_ACTIVITIES,
  NPC_BASES,
  NPC_LOOKS,
  SCENERY,
  type ClothingColor,
  type NpcActivity,
  type NpcBaseId,
  type SkinTone,
} from '@lifesim/shared';
import { TILESET } from '../tileset';
import { Canvas, SHADOW } from './canvas';
import { C, citySheet, drawKenney, urbanSheet, type TileRef } from './kenney';
import { drawCharacterSheetFrame } from './kenneyArt';

const T = TILESET.tileSize;

/** Draws in 2 px "Kenney pixels" relative to an origin. */
const pen =
  (c: Canvas, x: number, y: number) =>
  (lx: number, ly: number, w: number, h: number, color: string): void => {
    c.rect(x + lx * 2, y + ly * 2, w * 2, h * 2, color);
  };

type Drawer = (c: Canvas, x: number, y: number) => void;
const city =
  (ref: TileRef): Drawer =>
  (c, x, y) => {
    drawKenney(c, citySheet(), ref, x, y);
  };
const urban =
  (ref: TileRef): Drawer =>
  (c, x, y) => {
    drawKenney(c, urbanSheet(), ref, x, y);
  };

/** Parked two-wheeler (Activa-style scooter), side view. */
const scooter: Drawer = (c, x, y) => {
  const p = pen(c, x, y);
  c.ellipse(x + 16, y + 29, 12, 2, SHADOW);
  // wheels
  for (const wx of [3, 11]) {
    p(wx, 11, 3, 3, '#1f1f24');
    p(wx + 1, 12, 1, 1, '#8a8f96');
  }
  // body
  p(2, 8, 4, 3, '#c0392b');
  p(9, 7, 6, 4, '#c0392b');
  p(9, 7, 6, 1, '#e05a4b');
  p(5, 10, 6, 1, '#7a2219');
  // seat, handlebar, mirror, headlight
  p(9, 6, 5, 1, '#2b2b30');
  p(3, 4, 1, 4, '#5f646b');
  p(2, 3, 3, 1, '#2b2b30');
  p(1, 2, 1, 1, '#9aa0a6');
  p(1, 8, 1, 1, '#f5e6a0');
};

/** Auto-rickshaw (green body, yellow canopy), two tiles wide; part 0 = left, 1 = right. */
const auto =
  (part: 0 | 1): Drawer =>
  (c, x, y) => {
    const p = pen(c, x - part * T, y);
    c.frame(x, y, T, T);
    // shadow
    for (let i = 0; i < 26; i++) p(3 + i, 14, 1, 1, '#00000026');
    // canopy
    p(4, 1, 22, 2, '#f2c230');
    p(4, 3, 22, 1, '#c99a1a');
    p(5, 4, 1, 6, '#2b2b30');
    p(24, 4, 1, 6, '#2b2b30');
    // body
    p(3, 6, 24, 6, '#2e8b3e');
    p(3, 6, 24, 1, '#46a957');
    p(14, 4, 9, 5, '#26343f'); // passenger opening
    p(6, 4, 7, 3, '#9fc3d6'); // windshield
    p(2, 9, 1, 2, '#f5e6a0'); // headlight
    p(3, 11, 24, 1, '#1f5f2a');
    // wheels
    for (const wx of [5, 21]) {
      p(wx, 11, 4, 4, '#1f1f24');
      p(wx + 1, 12, 2, 2, '#8a8f96');
    }
  };

export const SCENERY_DRAWERS: Readonly<Record<number, Drawer>> = {
  [SCENERY.LAMP_POST]: urban(C(2, 7)),
  [SCENERY.LAMP_TOP]: urban(C(2, 6)),
  [SCENERY.BENCH_WOOD]: urban(C(7, 9)),
  [SCENERY.BENCH_STONE]: urban(C(0, 10)),
  [SCENERY.BIN]: urban(C(9, 10)),
  [SCENERY.POST_BOX]: urban(C(8, 9)),
  [SCENERY.VEG_STALL]: urban(C(7, 11)),
  [SCENERY.VEG_STALL_TOP]: urban(C(7, 10)),
  [SCENERY.FRUIT_CRATES]: urban(C(6, 10)),
  [SCENERY.CART_SNACK]: city(C(31, 15)),
  [SCENERY.CART_CORN]: city(C(32, 15)),
  [SCENERY.CART_SWEETS]: city(C(33, 15)),
  [SCENERY.STALL_JUICE]: city(C(36, 15)),
  [SCENERY.STALL_JUICE_TOP]: city(C(36, 14)),
  [SCENERY.TREE_LIGHT]: city(C(31, 11)),
  [SCENERY.TREE_LIGHT_TOP]: city(C(31, 10)),
  [SCENERY.TREE_GULMOHAR]: urban(C(17, 12)),
  [SCENERY.TREE_GULMOHAR_TOP]: urban(C(17, 11)),
  [SCENERY.TREE_TEAL]: urban(C(17, 9)),
  [SCENERY.TREE_TEAL_TOP]: urban(C(17, 8)),
  [SCENERY.TREE_CYPRESS]: city(C(36, 11)),
  [SCENERY.TREE_CYPRESS_TOP]: city(C(36, 10)),
  [SCENERY.POTTED_TREE]: city(C(31, 12)),
  [SCENERY.BUSH_LIME]: city(C(34, 13)),
  [SCENERY.BUSH_FLOWERING]: urban(C(22, 12)),
  [SCENERY.SCOOTER]: scooter,
  [SCENERY.AUTO_LEFT]: auto(0),
  [SCENERY.AUTO_RIGHT]: auto(1),
};

// ---------------------------------------------------------------------------
// People: palette-swapped Kenney RPG Urban characters
// ---------------------------------------------------------------------------

type Swatch = readonly [string, string, string, string];

/** Skin palettes [base, shade, highlight, blush] (Kenney's original is "light"). */
const SKIN: Readonly<Record<SkinTone, Swatch>> = {
  light: ['ffc999', 'f1b089', 'ffc8a1', 'e29779'],
  wheat: ['e8b07f', 'd39a69', 'ecb88a', 'c98a5f'],
  brown: ['c68a5a', 'b0764a', 'cc9263', 'a56a40'],
  deep: ['9a6037', '85512d', 'a0673d', '7a4a28'],
};
/** The worker's own (darker) skin colours, mapped onto the target tone from dark to light. */
const WORKER_SKIN = ['71482f', '874d27', '955f3e', 'b4734a'] as const;

/** Each base character's clothing colours [light, dark], replaced by the look's colour. */
const CLOTHES_SOURCE: Readonly<Record<NpcBaseId, readonly [string, string]>> = {
  young: ['42a379', '369069'],
  woman: ['c2504d', 'a54240'],
  elder: ['dc8652', 'c57652'],
  worker: ['918eb9', '7a77a4'],
  man: ['aaa8bd', '898ca6'],
  lady: ['c77b47', 'a9673b'],
};

const CLOTHES: Readonly<Record<Exclude<ClothingColor, 'original'>, readonly [string, string]>> = {
  blue: ['4a86d4', '3a6aa8'],
  yellow: ['e6c04a', 'c29c2c'],
  white: ['eeeeea', 'c9c9c4'],
  maroon: ['9c3b4a', '7a2c38'],
  teal: ['3fb3ad', '2f8e89'],
  orange: ['e8873a', 'c26a24'],
  purple: ['9563c9', '7449a3'],
  pink: ['e889b0', 'c26a90'],
  navy: ['3c4f86', '2c3b66'],
  red: ['d63a3a', 'a82a2a'],
  green: ['2f9a4a', '237638'],
};

const hex = (r: number, g: number, b: number) =>
  [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');

function recolor(
  c: Canvas,
  x0: number,
  y0: number,
  w: number,
  h: number,
  map: Map<string, string>,
) {
  const d = c.png.data;
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const i = (y * c.width + x) * 4;
      if ((d[i + 3] ?? 0) === 0) continue;
      const to = map.get(hex(d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0));
      if (!to) continue;
      const n = Number.parseInt(to, 16);
      d[i] = (n >> 16) & 255;
      d[i + 1] = (n >> 8) & 255;
      d[i + 2] = n & 255;
    }
  }
}

/** The elder's blue-grey hair and beard, whitened for Santa… */
const ELDER_HAIR: readonly (readonly [string, string])[] = [
  ['5c6278', 'c9c9c4'],
  ['7a77a4', 'e2e2de'],
  ['a09cca', 'ffffff'],
  // and his green trousers turn Santa-red.
  ['369069', 'a82a2a'],
  ['42a379', 'c22f2f'],
];

function lookPalette(
  base: NpcBaseId,
  skin: SkinTone,
  clothes: ClothingColor,
  whiteHair = false,
): Map<string, string> {
  const map = new Map<string, string>();
  if (whiteHair && base === 'elder') for (const [from, to] of ELDER_HAIR) map.set(from, to);
  const target = SKIN[skin];
  if (base === 'worker') {
    const ordered = [target[3], target[1], target[0], target[2]];
    WORKER_SKIN.forEach((from, k) => map.set(from, ordered[k] ?? target[0]));
  } else {
    SKIN.light.forEach((from, k) => map.set(from, target[k] ?? target[0]));
  }
  if (clothes !== 'original') {
    const [light, dark] = CLOTHES_SOURCE[base];
    const [toLight, toDark] = CLOTHES[clothes];
    map.set(light, toLight);
    map.set(dark, toDark);
  }
  return map;
}

/**
 * A red Santa hat with white trim and pom-pom over the head of a 16 px Kenney character drawn
 * at 2x (the head's top sits around y = 1..4 of the 16 px frame; walking frames bob 1 px).
 */
function drawSantaHat(
  c: Canvas,
  x: number,
  y: number,
  dir: 'down' | 'left' | 'right' | 'up',
  frame: number,
): void {
  c.frame(x, y, T, T);
  // Heads start at row 2-3 of the 16 px frame; walking frames bob by one pixel.
  const p = pen(c, x, y + (frame === 0 ? 0 : 2));
  p(5.5, 0.5, 5, 1, '#c22f2f');
  p(4.5, 1.5, 7, 1.5, '#d63a3a');
  p(3.5, 3, 9, 1.5, '#f4f4f0'); // fur trim over the hairline
  // The tip flops to one side, with a white pom-pom.
  const side = dir === 'left' ? -1 : 1;
  p(side > 0 ? 9.5 : 3.5, 0, 3, 1, '#a82a2a');
  p(side > 0 ? 12 : 2.5, 0.5, 1.5, 1.5, '#ffffff');
}

/**
 * `sprites/npcs.png`: one row per look (NPC_LOOKS order), 12 frames of 32 px per row —
 * directions down/left/right/up × idle/stepA/stepB, the same layout as the player sheet.
 */
export function generateNpcSheet(): void {
  const dirs = ['down', 'left', 'right', 'up'] as const;
  const c = new Canvas(12 * T, NPC_LOOKS.length * T);
  NPC_LOOKS.forEach((look, row) => {
    const character = NPC_BASES.find((b) => b.id === look.base)?.sheetCharacter ?? 4;
    dirs.forEach((dir, d) => {
      for (let frame = 0; frame < 3; frame++) {
        const x = (d * 3 + frame) * T;
        const y = row * T;
        c.frame(x, y, T, T);
        c.ellipse(x + 16, y + 30, 8, 2, SHADOW);
        drawCharacterSheetFrame(c, x, y, character, dir, frame);
      }
    });
    recolor(
      c,
      0,
      row * T,
      12 * T,
      T,
      lookPalette(look.base, look.skin, look.clothes, look.hat === 'santa'),
    );
    if (look.hat === 'santa') {
      for (let f = 0; f < 12; f++)
        drawSantaHat(c, f * T, row * T, dirs[Math.floor(f / 3)] ?? 'down', f % 3);
    }
  });
  c.save('sprites/npcs.png');
}

// ---------------------------------------------------------------------------
// Activity bubbles
// ---------------------------------------------------------------------------

type Icon = (p: ReturnType<typeof pen>) => void;

/** 8x7 icons drawn inside the bubble (Kenney pixel units, origin at the icon's top-left). */
const ICONS: Readonly<Record<NpcActivity, Icon>> = {
  chat: (p) => {
    for (const dx of [1, 3.5, 6]) p(dx, 3, 1.5, 1.5, '#33364a');
  },
  typing: (p) => {
    p(1, 0, 6, 4, '#33364a');
    p(2, 1, 4, 2, '#7fc7ff');
    p(0, 5, 8, 1.5, '#8a8f96');
  },
  cooking: (p) => {
    p(1, 4, 6, 2, '#33364a');
    p(7, 4.5, 2, 1, '#33364a');
    for (const dx of [2, 4]) {
      p(dx, 0, 1, 1, '#c9d1dc');
      p(dx + 0.5, 1.5, 1, 1, '#c9d1dc');
    }
    p(2, 3, 4, 1, '#e8873a');
  },
  serving: (p) => {
    p(0, 5, 8, 1, '#8a8f96');
    p(2, 2, 4, 3, '#eeeeea');
    p(3, 1, 2, 1, '#eeeeea');
  },
  cash: (p) => {
    p(0, 1, 8, 5, '#3fa35b');
    p(1, 2, 6, 3, '#6bc47f');
    p(3, 2.5, 2, 2, '#2c7a41');
  },
  reading: (p) => {
    p(0, 1, 4, 5, '#4a86d4');
    p(4, 1, 4, 5, '#3a6aa8');
    p(1, 2, 2, 0.5, '#eeeeea');
    p(5, 2, 2, 0.5, '#eeeeea');
  },
  phone: (p) => {
    p(2.5, 0, 3, 6, '#33364a');
    p(3, 0.5, 2, 4, '#7fc7ff');
  },
  sleep: (p) => {
    p(1, 1, 3, 0.75, '#4a86d4');
    p(3, 1.5, 0.75, 1, '#4a86d4');
    p(1, 2.5, 3, 0.75, '#4a86d4');
    p(5, 3, 2, 0.6, '#7fa3d9');
    p(6, 3.5, 0.6, 1, '#7fa3d9');
    p(5, 4.4, 2, 0.6, '#7fa3d9');
  },
  sweep: (p) => {
    p(5, 0, 1, 4, '#8a5a2b');
    p(3, 4, 5, 2, '#e6c04a');
  },
  exercise: (p) => {
    p(0, 2, 1.5, 3, '#33364a');
    p(6.5, 2, 1.5, 3, '#33364a');
    p(1.5, 3, 5, 1, '#8a8f96');
  },
  medical: (p) => {
    p(1, 0.5, 6, 6, '#eeeeea');
    p(3, 1.5, 2, 4, '#e04a4a');
    p(2, 2.5, 4, 2, '#e04a4a');
  },
  teach: (p) => {
    p(0, 0, 8, 5, '#2f6b4a');
    p(1, 1.5, 4, 0.6, '#eeeeea');
    p(1, 3, 3, 0.6, '#eeeeea');
    p(3, 5, 2, 1, '#8a5a2b');
  },
  shop: (p) => {
    p(1, 2, 6, 4, '#e8873a');
    p(2.5, 0.5, 3, 2, '#c26a24');
    p(3, 1, 2, 1.5, '#ffffff');
  },
  tea: (p) => {
    p(2, 2, 4, 4, '#eeeeea');
    p(6, 3, 1, 2, '#eeeeea');
    p(2.5, 2.5, 3, 1, '#a0602f');
    p(3, 0, 0.6, 1.5, '#c9d1dc');
    p(4.5, 0, 0.6, 1.5, '#c9d1dc');
  },
  pray: (p) => {
    p(3.5, 0, 1, 1.5, '#f5a623');
    p(3, 1.5, 2, 1, '#e8873a');
    p(1.5, 3, 5, 2, '#c26a24');
    p(2, 2.5, 4, 0.6, '#8a5a2b');
  },
  sing: (p) => {
    p(1, 4, 2.5, 2, '#33364a');
    p(3, 0, 0.75, 5, '#33364a');
    p(5, 3.5, 2.5, 2, '#33364a');
    p(7, 0, 0.75, 4.5, '#33364a');
    p(3, 0, 4.75, 1, '#33364a');
  },
  gift: (p) => {
    p(0.5, 2, 7, 4.5, '#d63a3a');
    p(3.25, 2, 1.5, 4.5, '#f5c33b');
    p(0.5, 3.5, 7, 1, '#f5c33b');
    p(2, 0.5, 1.5, 1.5, '#f5c33b');
    p(4.5, 0.5, 1.5, 1.5, '#f5c33b');
  },
  wave: (p) => {
    p(2, 1, 4, 4, '#e8b07f');
    for (const dx of [2, 3, 4, 5]) p(dx, 0, 0.75, 1.5, '#e8b07f');
    p(1, 2.5, 1, 2, '#e8b07f');
  },
};

/** `sprites/emotes.png`: a 32 px speech-bubble frame per NPC_ACTIVITIES entry. */
export function generateEmotes(): void {
  const c = new Canvas(NPC_ACTIVITIES.length * T, T);
  NPC_ACTIVITIES.forEach((activity, k) => {
    const x = k * T;
    c.frame(x, 0, T, T);
    const p = pen(c, x, 0);
    // Bubble with outline and a tail at the bottom centre.
    p(2, 1, 12, 10, '#33364a');
    p(3, 0, 10, 12, '#33364a');
    p(3, 1, 10, 10, '#ffffff');
    p(7, 12, 2, 1, '#33364a');
    p(7.5, 13, 1, 1, '#33364a');
    p(7.5, 11, 1, 1, '#ffffff');
    ICONS[activity](pen(c, x + 8, 6));
  });
  c.save('sprites/emotes.png');
}
