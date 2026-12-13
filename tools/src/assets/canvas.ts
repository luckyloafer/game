import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PNG } from 'pngjs';
import { CLIENT_ASSETS_DIR } from '../paths';

export type Rgba = readonly [number, number, number, number];
export type Color = string | Rgba;
export type Rng = () => number;

export const SHADOW: Rgba = [0, 0, 0, 60];

/** Deterministic PRNG so regenerated art is byte-identical. */
export function mulberry32(seed: number): Rng {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rgba(color: Color): Rgba {
  if (typeof color !== 'string') return color;
  const n = Number.parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
}

const NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** Minimal pixel canvas over a PNG buffer, with a clip rect per tile/frame. */
export class Canvas {
  readonly png: PNG;
  private clip: { x: number; y: number; w: number; h: number };

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.png = new PNG({ width, height });
    this.png.data.fill(0);
    this.clip = { x: 0, y: 0, w: width, h: height };
  }

  /** Restricts drawing to one tile/frame so shapes never bleed into neighbours. */
  frame(ox: number, oy: number, w: number, h: number): this {
    this.clip = { x: ox, y: oy, w, h };
    return this;
  }

  px(x: number, y: number, color: Color): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    const { clip } = this;
    if (ix < clip.x || iy < clip.y || ix >= clip.x + clip.w || iy >= clip.y + clip.h) return;
    const [r, g, b, a] = rgba(color);
    const i = (iy * this.width + ix) * 4;
    this.png.data[i] = r;
    this.png.data[i + 1] = g;
    this.png.data[i + 2] = b;
    this.png.data[i + 3] = a;
  }

  private alpha(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    return this.png.data[(y * this.width + x) * 4 + 3] ?? 0;
  }

  rect(x: number, y: number, w: number, h: number, color: Color): void {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, color);
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, color: Color): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.px(x, y, color);
      }
    }
  }

  circle(cx: number, cy: number, r: number, color: Color): void {
    this.ellipse(cx, cy, r, r, color);
  }

  /** 1 px line (Bresenham). */
  line(x0: number, y0: number, x1: number, y1: number, color: Color): void {
    let x = Math.round(x0);
    let y = Math.round(y0);
    const tx = Math.round(x1);
    const ty = Math.round(y1);
    const dx = Math.abs(tx - x);
    const dy = -Math.abs(ty - y);
    const sx = x < tx ? 1 : -1;
    const sy = y < ty ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.px(x, y, color);
      if (x === tx && y === ty) return;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
  }

  /** Filled triangle (pixel centres inside the triangle). */
  triangle(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, color: Color) {
    const edge = (px: number, py: number, qx: number, qy: number, x: number, y: number) =>
      (qx - px) * (y - py) - (qy - py) * (x - px);
    const area = edge(ax, ay, bx, by, cx, cy);
    for (let y = Math.floor(Math.min(ay, by, cy)); y <= Math.ceil(Math.max(ay, by, cy)); y++) {
      for (let x = Math.floor(Math.min(ax, bx, cx)); x <= Math.ceil(Math.max(ax, bx, cx)); x++) {
        const w0 = edge(bx, by, cx, cy, x + 0.5, y + 0.5);
        const w1 = edge(cx, cy, ax, ay, x + 0.5, y + 0.5);
        const w2 = edge(ax, ay, bx, by, x + 0.5, y + 0.5);
        const inside = area >= 0 ? w0 >= 0 && w1 >= 0 && w2 >= 0 : w0 <= 0 && w1 <= 0 && w2 <= 0;
        if (inside) this.px(x, y, color);
      }
    }
  }

  speckle(
    x: number,
    y: number,
    w: number,
    h: number,
    colors: readonly Color[],
    count: number,
    rng: Rng,
  ): void {
    for (let i = 0; i < count; i++) {
      const color = colors[Math.floor(rng() * colors.length)];
      if (color !== undefined) this.px(x + Math.floor(rng() * w), y + Math.floor(rng() * h), color);
    }
  }

  /** Adds a 1px outline around opaque pixels inside the current clip. */
  outline(color: Color): void {
    const { x: cx, y: cy, w, h } = this.clip;
    const inClip = (x: number, y: number) => x >= cx && y >= cy && x < cx + w && y < cy + h;
    const marks: [number, number][] = [];
    for (let y = cy; y < cy + h; y++) {
      for (let x = cx; x < cx + w; x++) {
        if (this.alpha(x, y) !== 0) continue;
        const touchesSolid = NEIGHBOURS.some(
          ([dx, dy]) => inClip(x + dx, y + dy) && this.alpha(x + dx, y + dy) === 255,
        );
        if (touchesSolid) marks.push([x, y]);
      }
    }
    for (const [x, y] of marks) this.px(x, y, color);
  }

  /** Alpha-composites one pixel over what is already there. */
  blend(x: number, y: number, r: number, g: number, b: number, a: number): void {
    if (a === 0) return;
    const { clip } = this;
    if (x < clip.x || y < clip.y || x >= clip.x + clip.w || y >= clip.y + clip.h) return;
    const i = (y * this.width + x) * 4;
    const d = this.png.data;
    const sa = a / 255;
    const da = (d[i + 3] ?? 0) / 255;
    const oa = sa + da * (1 - sa);
    const mix = (s: number, t: number) => Math.round((s * sa + t * da * (1 - sa)) / oa);
    d[i] = mix(r, d[i] ?? 0);
    d[i + 1] = mix(g, d[i + 1] ?? 0);
    d[i + 2] = mix(b, d[i + 2] ?? 0);
    d[i + 3] = Math.round(oa * 255);
  }

  /** Draws a region of another PNG, nearest-neighbour scaled, alpha-composited. */
  blit(
    src: PNG,
    sx: number,
    sy: number,
    w: number,
    h: number,
    dx: number,
    dy: number,
    opts: { scale?: number; flipX?: boolean } = {},
  ): void {
    const scale = opts.scale ?? 1;
    for (let y = 0; y < h * scale; y++) {
      for (let x = 0; x < w * scale; x++) {
        const lx = Math.floor(x / scale);
        const px = sx + (opts.flipX ? w - 1 - lx : lx);
        const py = sy + Math.floor(y / scale);
        const i = (py * src.width + px) * 4;
        this.blend(
          dx + x,
          dy + y,
          src.data[i] ?? 0,
          src.data[i + 1] ?? 0,
          src.data[i + 2] ?? 0,
          src.data[i + 3] ?? 0,
        );
      }
    }
  }

  /** Writes the PNG relative to apps/client/public/assets. */
  save(relativePath: string): void {
    const file = join(CLIENT_ASSETS_DIR, relativePath);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, PNG.sync.write(this.png));
    console.info(`wrote ${relativePath}`);
  }
}
