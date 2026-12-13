import type Phaser from 'phaser';
import { TILE_SIZE, type ChristmasDecorPlan, type CollisionGrid } from '@lifesim/shared';
import { AssetKeys, FestiveFrame } from '../config/assets';
import { Depth, entityDepth } from '../config/constants';
import type { Atmosphere, Light } from './Atmosphere';

const T = TILE_SIZE;
const TWINKLE_MS = 450;
const BULB_COLORS = [0xff5050, 0xffd23f, 0x4ad66d, 0x4aa8ff, 0xff7ae0] as const;

/**
 * Draws the planned Christmas decorations and their lights, and switches them on and off with
 * the festival setting. The big tree and cake stall block movement only while shown.
 */
export class ChristmasDecor {
  private readonly objects: Phaser.GameObjects.Image[] = [];
  private readonly fairy: Phaser.GameObjects.Image[] = [];
  private readonly lightSpecs: { x: number; y: number; r: number; color: number; s: number }[] = [];
  private lights: Light[] = [];
  private twinkle: Phaser.Time.TimerEvent | undefined;
  private enabled = false;
  private phase = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly plan: ChristmasDecorPlan,
    private readonly grid: CollisionGrid,
    private readonly atmosphere: Atmosphere,
  ) {
    const add = (x: number, y: number, key: string, frame: number | undefined, depth: number) => {
      const img = (
        frame === undefined ? scene.add.image(x, y, key) : scene.add.image(x, y, key, frame)
      )
        .setDepth(depth)
        .setVisible(false);
      this.objects.push(img);
      return img;
    };
    const light = (x: number, y: number, r: number, color: number, s: number) => {
      this.lightSpecs.push({ x, y, r, color, s });
    };

    if (plan.tree) {
      const { x, y } = plan.tree;
      const bottom = (y + 1) * T;
      add((x + 0.5) * T, bottom, AssetKeys.XMAS_TREE, undefined, entityDepth(bottom - 1)).setOrigin(
        0.5,
        1,
      );
      light((x + 0.5) * T, y * T - T, 4 * T, 0xffe0a0, 0.75);
      light((x + 0.5) * T, y * T - 3 * T, T, 0xfff2a0, 0.9); // the star
    }
    plan.gifts.forEach((g, k) => {
      const bottom = (g.y + 1) * T;
      add(
        (g.x + 0.5) * T,
        bottom,
        AssetKeys.FESTIVE,
        k % 2 === 0 ? FestiveFrame.GIFT_RED : FestiveFrame.GIFT_GREEN,
        entityDepth(bottom - 2),
      ).setOrigin(0.5, 1);
    });
    if (plan.cakeStall) {
      const { x, y } = plan.cakeStall;
      const bottom = (y + 1) * T;
      add(
        (x + 0.5) * T,
        bottom,
        AssetKeys.FESTIVE,
        FestiveFrame.CAKE_STALL,
        entityDepth(bottom - 1),
      ).setOrigin(0.5, 1);
      add(
        (x + 0.5) * T,
        y * T,
        AssetKeys.FESTIVE,
        FestiveFrame.CAKE_STALL_TOP,
        Depth.ABOVE,
      ).setOrigin(0.5, 1);
      light((x + 0.5) * T, y * T, 1.8 * T, 0xffe3a8, 0.8);
    }
    for (const p of plan.smallTrees) {
      const bottom = (p.y + 1) * T;
      add(
        (p.x + 0.5) * T,
        bottom,
        AssetKeys.FESTIVE,
        FestiveFrame.SMALL_TREE,
        entityDepth(bottom - 1),
      ).setOrigin(0.5, 1);
      add(
        (p.x + 0.5) * T,
        p.y * T,
        AssetKeys.FESTIVE,
        FestiveFrame.SMALL_TREE_TOP,
        Depth.ABOVE,
      ).setOrigin(0.5, 1);
      light((p.x + 0.5) * T, p.y * T + 4, 1.4 * T, 0xffd9a0, 0.6);
    }
    for (const p of plan.lanterns) {
      add(
        (p.x + 0.5) * T,
        p.y * T,
        AssetKeys.FESTIVE,
        FestiveFrame.STAR_LANTERN,
        Depth.DOORS,
      ).setOrigin(0.5, 0);
      light((p.x + 0.5) * T, p.y * T + 14, 1.3 * T, 0xff7050, 0.85);
    }
    let k = 0;
    for (const run of plan.lights) {
      for (let x = run.x0; x <= run.x1; x++) {
        const img = add(
          x * T,
          run.y * T,
          AssetKeys.FESTIVE,
          FestiveFrame.LIGHTS_A,
          Depth.DOORS,
        ).setOrigin(0, 0);
        this.fairy.push(img);
        // One soft glow per two tiles keeps the light count modest.
        if ((x - run.x0) % 2 === 0) {
          light(
            (x + 0.5) * T,
            run.y * T + 5,
            0.8 * T,
            BULB_COLORS[k++ % BULB_COLORS.length] ?? 0xffd23f,
            0.7,
          );
        }
      }
    }
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    for (const img of this.objects) img.setVisible(enabled);
    for (const p of this.plan.blocked) this.grid.setDynamicBlocked(p.x, p.y, enabled);
    if (enabled) {
      this.lights = this.lightSpecs.map((l) =>
        this.atmosphere.addLight(l.x, l.y, l.r, l.color, l.s),
      );
      this.twinkle = this.scene.time.addEvent({
        delay: TWINKLE_MS,
        loop: true,
        callback: () => {
          this.tick();
        },
      });
    } else {
      for (const l of this.lights) this.atmosphere.removeLight(l);
      this.lights = [];
      this.twinkle?.remove();
      this.twinkle = undefined;
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /** Fairy lights alternate colours; light glows flicker gently. */
  private tick(): void {
    this.phase ^= 1;
    const frame = this.phase === 0 ? FestiveFrame.LIGHTS_A : FestiveFrame.LIGHTS_B;
    for (const img of this.fairy) img.setFrame(frame);
    const level = this.atmosphere.level;
    if (level === 0) return;
    this.lights.forEach((l, i) => {
      if ((i + this.phase) % 3 === 0)
        l.image.setAlpha(l.strength * level * (0.7 + Math.random() * 0.3));
    });
  }
}
