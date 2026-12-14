import type Phaser from 'phaser';
import type { Vec2, VehicleProfile } from '@lifesim/shared';
import { entityDepth } from '../config/constants';

const CAR_COLORS = [0xd64541, 0x3b7dd8, 0xf2c94c, 0xeeeeee, 0x4a4f57, 0x2fa36b] as const;
const BIKE_COLORS = [0xd64541, 0x2e86de, 0xf2c94c, 0x27ae60, 0x8e44ad, 0x1b1d23] as const;
/** Drawn only this close to the player (px). */
const RADIUS = 1100;
const FOLLOW = 10;
const SNAP_PX = 140;

interface View {
  readonly container: Phaser.GameObjects.Container;
  x: number;
  y: number;
  angle: number;
}

const FACING_ANGLE: Readonly<Record<string, number>> = {
  right: 0,
  down: Math.PI / 2,
  left: Math.PI,
  up: -Math.PI / 2,
};

/** Players riding in the 2D view: a scooter under each driver, turned the way they face. */
export class RiderScooters2D {
  private readonly views = new Map<string, Phaser.GameObjects.Container>();

  constructor(private readonly scene: Phaser.Scene) {}

  update(
    riders: Iterable<{ id: string; x: number; y: number; facing: string; color: number }>,
    visible: boolean,
  ): void {
    const seen = new Set<string>();
    if (visible) {
      for (const r of riders) {
        seen.add(r.id);
        let view = this.views.get(r.id);
        if (!view) {
          const color = BIKE_COLORS[r.color % BIKE_COLORS.length] ?? 0xd64541;
          const add = this.scene.add;
          view = add.container(0, 0, [
            add.rectangle(0, 2, 30, 10, 0x000000, 0.25),
            add.rectangle(0, 0, 30, 6, 0x2b2b2b),
            add.rectangle(2, 0, 16, 10, color).setStrokeStyle(1, 0x1b1d23, 0.6),
            add.rectangle(12, 0, 2, 14, 0x2b2b2b),
          ]);
          this.views.set(r.id, view);
        }
        view
          .setPosition(r.x, r.y - 4)
          .setRotation(FACING_ANGLE[r.facing] ?? 0)
          .setDepth(entityDepth(r.y) - 0.2);
      }
    }
    for (const [id, view] of this.views) {
      if (seen.has(id)) continue;
      view.destroy();
      this.views.delete(id);
    }
  }
}

/**
 * Cars and scooters in the 2D view: simple top-down shapes (a body, windows, a rider),
 * eased along the positions the simulation sends and y-sorted with everyone else.
 */
export class VehicleViews2D {
  private readonly views = new Map<number, View>();

  constructor(private readonly scene: Phaser.Scene) {}

  update(
    dt: number,
    profiles: readonly VehicleProfile[],
    live: (id: number) => { position: Vec2; heading: Vec2 } | undefined,
    focus: Vec2,
    visible: boolean,
  ): void {
    const seen = new Set<number>();
    if (visible) {
      for (const profile of profiles) {
        const state = live(profile.id);
        if (!state) continue;
        const { position, heading } = state;
        if (Math.abs(position.x - focus.x) > RADIUS || Math.abs(position.y - focus.y) > RADIUS) {
          continue;
        }
        seen.add(profile.id);
        const angle = Math.atan2(heading.y, heading.x);
        let view = this.views.get(profile.id);
        if (!view) {
          view = this.create(profile, position, angle);
          this.views.set(profile.id, view);
        }
        const k = 1 - Math.exp(-dt * FOLLOW);
        if (Math.hypot(position.x - view.x, position.y - view.y) > SNAP_PX) {
          view.x = position.x;
          view.y = position.y;
          view.angle = angle;
        } else {
          view.x += (position.x - view.x) * k;
          view.y += (position.y - view.y) * k;
          const d = Math.atan2(Math.sin(angle - view.angle), Math.cos(angle - view.angle));
          view.angle += d * Math.min(1, dt * 9);
        }
        view.container
          .setPosition(view.x, view.y)
          .setRotation(view.angle)
          .setDepth(entityDepth(view.y));
      }
    }
    for (const [id, view] of this.views) {
      if (seen.has(id)) continue;
      view.container.destroy();
      this.views.delete(id);
    }
  }

  destroy(): void {
    for (const view of this.views.values()) view.container.destroy();
    this.views.clear();
  }

  private create(profile: VehicleProfile, position: Vec2, angle: number): View {
    const add = this.scene.add;
    const parts: Phaser.GameObjects.GameObject[] = [];
    if (profile.kind === 'car') {
      const color = CAR_COLORS[profile.variant % CAR_COLORS.length] ?? 0xd64541;
      parts.push(
        add.rectangle(0, 2, 62, 28, 0x000000, 0.25),
        add.rectangle(0, 0, 62, 28, color).setStrokeStyle(2, 0x1b1d23, 0.6),
        add.rectangle(10, 0, 12, 22, 0x9fd3f2),
        add.rectangle(-14, 0, 10, 22, 0x7fb8d8),
        add.rectangle(-2, 0, 14, 24, color),
        add.rectangle(29, -9, 3, 5, 0xfff3b0),
        add.rectangle(29, 9, 3, 5, 0xfff3b0),
      );
    } else {
      const color = BIKE_COLORS[profile.variant % BIKE_COLORS.length] ?? 0xd64541;
      parts.push(
        add.rectangle(0, 2, 30, 10, 0x000000, 0.25),
        add.rectangle(0, 0, 30, 6, 0x2b2b2b),
        add.rectangle(2, 0, 16, 10, color).setStrokeStyle(1, 0x1b1d23, 0.6),
        add.rectangle(12, 0, 2, 14, 0x2b2b2b),
        add.circle(-2, 0, 6, 0x6b4a32).setStrokeStyle(2, 0x1b1d23, 0.6),
      );
    }
    const container = add
      .container(position.x, position.y, parts)
      .setRotation(angle)
      .setDepth(entityDepth(position.y));
    return { container, x: position.x, y: position.y, angle };
  }
}
