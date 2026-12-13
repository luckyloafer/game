import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { REPO_ROOT } from '../paths';
import type { Canvas } from './canvas';

/** Kenney sources live in tools/vendor/kenney (CC0, see each License.txt). */
export const KENNEY_DIR = join(REPO_ROOT, 'tools', 'vendor', 'kenney');

/** Kenney tiles are 16 px; the game uses 32 px tiles, so everything is scaled 2x (crisp). */
export const KENNEY_TILE = 16;
export const KENNEY_SCALE = 2;

export interface TileSheet {
  readonly png: PNG;
  readonly spacing: number;
  readonly columns: number;
  readonly rows: number;
}

function loadSheet(relativePath: string, spacing: number): TileSheet {
  const png = PNG.sync.read(readFileSync(join(KENNEY_DIR, relativePath)));
  const step = KENNEY_TILE + spacing;
  return {
    png,
    spacing,
    columns: Math.floor((png.width + spacing) / step),
    rows: Math.floor((png.height + spacing) / step),
  };
}

let city: TileSheet | undefined;
let urban: TileSheet | undefined;

/** "Roguelike Modern City" — ground, facades, roofs, awnings, trees, carts, cars. */
export function citySheet(): TileSheet {
  city ??= loadSheet('roguelike-modern-city/tilemap.png', 1);
  return city;
}

/** "RPG Urban Pack" — animated characters. */
export function urbanSheet(): TileSheet {
  urban ??= loadSheet('rpg-urban-pack/tilemap.png', 1);
  return urban;
}

export interface TileRef {
  readonly col: number;
  readonly row: number;
}

/** Pixel origin of a tile in a sheet; throws on out-of-range refs so mistakes fail loudly. */
export function tileOrigin(sheet: TileSheet, ref: TileRef): { x: number; y: number } {
  if (ref.col < 0 || ref.row < 0 || ref.col >= sheet.columns || ref.row >= sheet.rows) {
    throw new RangeError(`Kenney tile ${ref.col},${ref.row} is outside the sheet`);
  }
  const step = KENNEY_TILE + sheet.spacing;
  return { x: ref.col * step, y: ref.row * step };
}

/** Draws one Kenney tile (or a quarter of one) at 2x into a 32 px slot. */
export function drawKenney(
  c: Canvas,
  sheet: TileSheet,
  ref: TileRef,
  dx: number,
  dy: number,
  opts: { flipX?: boolean; sub?: { x: number; y: number; w: number; h: number } } = {},
): void {
  const o = tileOrigin(sheet, ref);
  const sub = opts.sub ?? { x: 0, y: 0, w: KENNEY_TILE, h: KENNEY_TILE };
  c.blit(sheet.png, o.x + sub.x, o.y + sub.y, sub.w, sub.h, dx, dy, {
    scale: KENNEY_SCALE,
    ...(opts.flipX ? { flipX: true } : {}),
  });
}

/** Shorthand for a tile in the city sheet. */
export const C = (col: number, row: number): TileRef => ({ col, row });
