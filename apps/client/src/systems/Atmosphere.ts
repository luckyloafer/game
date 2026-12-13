import Phaser from 'phaser';
import {
  facadeKindOf,
  PLASTER_COLORS,
  plasterWallTile,
  SCENERY,
  TILE,
  TILE_SIZE,
  type TimeOfDay,
  type Vec2,
} from '@lifesim/shared';
import { AssetKeys } from '../config/assets';
import { Depth } from '../config/constants';

const T = TILE_SIZE;

/**
 * Colour the world is multiplied by. Evening is a warm dusk; night is a deep blue that still
 * lets you see the streets.
 */
const TINT: Readonly<Record<TimeOfDay, number | null>> = {
  day: null,
  evening: 0xf2b48c,
  night: 0x41507f,
};
/** How bright lamps and windows are (0 = off). */
const LIGHT_LEVEL: Readonly<Record<TimeOfDay, number>> = { day: 0, evening: 0.5, night: 1 };

const WARM = 0xffd9a0;
const WINDOW = 0xffcf70;
/** Share of windows with the lights on. */
const LIT_WINDOWS = 0.55;

export interface Light {
  readonly image: Phaser.GameObjects.Image;
  /** Brightness at full night (multiplied by the time of day). */
  readonly strength: number;
}

const hash01 = (x: number, y: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Creates the soft radial light texture once (white, fades to transparent). */
function ensureGlowTexture(scene: Phaser.Scene): void {
  if (scene.textures.exists(AssetKeys.GLOW)) return;
  const size = 128;
  const texture = scene.textures.createCanvas(AssetKeys.GLOW, size, size);
  if (!texture) return;
  const ctx = texture.getContext();
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  texture.refresh();
}

/**
 * Time of day for the world: a multiply tint over everything, then additive lights on top —
 * street lamps, stall bulbs, lit windows, the player's surroundings and festive decorations.
 * Windows on a building's upper floors switch off while its roof is faded (player inside).
 */
export class Atmosphere {
  private readonly overlay: Phaser.GameObjects.Rectangle;
  private readonly windows: Phaser.GameObjects.Graphics;
  private readonly lights: Light[] = [];
  private readonly playerLight: Phaser.GameObjects.Image;
  private readonly groundWindows: Vec2[] = [];
  private readonly upperWindows: { x: number; y: number; sign: boolean }[] = [];
  private hiddenUpper = new Set<number>();
  private time: TimeOfDay = 'day';

  constructor(
    private readonly scene: Phaser.Scene,
    map: Phaser.Tilemaps.Tilemap,
    tileset: Phaser.Tilemaps.Tileset,
  ) {
    ensureGlowTexture(scene);
    this.overlay = scene.add
      .rectangle(0, 0, map.widthInPixels, map.heightInPixels, 0xffffff)
      .setOrigin(0, 0)
      .setDepth(Depth.NIGHT)
      .setBlendMode(Phaser.BlendModes.MULTIPLY)
      .setVisible(false);
    this.windows = scene.add
      .graphics()
      .setDepth(Depth.NIGHT_LIGHTS)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setVisible(false);
    this.playerLight = this.createGlow(0, 0, 5 * T, 0xfff0d0);
    this.scanMap(map, tileset);
  }

  /** Adds a light (world px centre, radius in px). Hidden in daytime. */
  addLight(x: number, y: number, radius: number, color: number, strength = 0.8): Light {
    const light = { image: this.createGlow(x, y, radius, color), strength };
    this.lights.push(light);
    this.applyLight(light);
    return light;
  }

  removeLight(light: Light): void {
    const i = this.lights.indexOf(light);
    if (i >= 0) this.lights.splice(i, 1);
    light.image.destroy();
  }

  setTimeOfDay(time: TimeOfDay): void {
    this.time = time;
    const tint = TINT[time];
    this.overlay.setVisible(tint !== null);
    if (tint !== null) this.overlay.setFillStyle(tint, 1);
    for (const light of this.lights) this.applyLight(light);
    this.drawWindows();
  }

  get level(): number {
    return LIGHT_LEVEL[this.time];
  }

  /** Called when the player's building roof fades: its upper-floor windows switch off. */
  setFadedTiles(tiles: Iterable<{ x: number; y: number }>): void {
    this.hiddenUpper = new Set([...tiles].map((t) => t.y * 100_000 + t.x));
    this.drawWindows();
  }

  update(player: Vec2): void {
    const level = this.level;
    this.playerLight
      .setVisible(level > 0)
      .setPosition(player.x, player.y - 12)
      .setAlpha(0.32 * level);
  }

  private createGlow(x: number, y: number, radius: number, color: number) {
    return this.scene.add
      .image(x, y, AssetKeys.GLOW)
      .setDisplaySize(radius * 2, radius * 2)
      .setTint(color)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(Depth.NIGHT_LIGHTS)
      .setVisible(false);
  }

  private applyLight(light: Light): void {
    const level = this.level;
    light.image.setVisible(level > 0).setAlpha(light.strength * level);
  }

  /** Finds lamps, stalls and windows in the tilemap. */
  private scanMap(map: Phaser.Tilemaps.Tilemap, tileset: Phaser.Tilemaps.Tileset): void {
    const first = tileset.firstgid;
    const windowed = new Set<number>([
      ...PLASTER_COLORS.map(plasterWallTile),
      TILE.SHOP_WINDOW,
      TILE.GLASS_WALL,
    ]);
    const stalls = new Set<number>([
      TILE.STALL_TEA,
      TILE.STALL_FRUIT,
      SCENERY.VEG_STALL,
      SCENERY.FRUIT_CRATES,
      SCENERY.CART_SNACK,
      SCENERY.CART_CORN,
      SCENERY.CART_SWEETS,
      SCENERY.STALL_JUICE,
      TILE.FUEL_PUMP,
      TILE.ATM,
    ]);
    const decor = map.getLayer('decor')?.data ?? [];
    decor.forEach((row, y) => {
      // With insertNull, empty cells are null at runtime despite Phaser's typings.
      row.forEach((cell, x) => {
        const tile = cell as Phaser.Tilemaps.Tile | null;
        if (!tile || tile.index < first) return;
        const id = tile.index - first;
        const cx = (x + 0.5) * T;
        if (id === SCENERY.LAMP_POST) {
          // The lamp head is one tile up; light pools on the ground below.
          this.addLight(cx, y * T - 6, 2 * T, WARM, 0.9);
          this.addLight(cx, (y + 1) * T, 3.2 * T, WARM, 0.45);
        } else if (stalls.has(id)) {
          this.addLight(cx, y * T + 8, 1.6 * T, 0xffe3a8, 0.7);
        } else if (windowed.has(id) && hash01(x, y) < LIT_WINDOWS) {
          this.groundWindows.push({ x, y });
        }
      });
    });
    const roofs = map.getLayer('roofs')?.data ?? [];
    roofs.forEach((row, y) => {
      row.forEach((cell, x) => {
        const tile = cell as Phaser.Tilemaps.Tile | null;
        if (!tile || tile.index < first) return;
        const kind = facadeKindOf(tile.index - first);
        if (!kind) return;
        const sign = kind.startsWith('sign');
        if (sign || hash01(x, y + 7) < LIT_WINDOWS) this.upperWindows.push({ x, y, sign });
      });
    });
  }

  private drawWindows(): void {
    const level = this.level;
    const g = this.windows.clear().setVisible(level > 0);
    if (level === 0) return;
    g.fillStyle(WINDOW, 0.55 * level);
    for (const { x, y } of this.groundWindows) g.fillRect(x * T + 9, y * T + 9, 14, 12);
    for (const w of this.upperWindows) {
      if (this.hiddenUpper.has(w.y * 100_000 + w.x)) continue;
      if (w.sign) {
        g.fillStyle(0xfff2c0, 0.35 * level).fillRect(w.x * T + 2, w.y * T + 8, 28, 14);
        g.fillStyle(WINDOW, 0.55 * level);
      } else {
        g.fillRect(w.x * T + 9, w.y * T + 9, 14, 13);
      }
    }
  }
}
