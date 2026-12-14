import Phaser from 'phaser';
import type { MoveInput, Vec2 } from '@lifesim/shared';
import { AssetKeys, ITEM_FRAME } from '../config/assets';
import { COLORS, labelStyle, UI_DEPTH } from './theme';
import { joystickToMove, NO_MOVE } from './touchInput';

const MOVE_RADIUS = 44;
const MOVE_KNOB = 19;
const THROW_RADIUS = 42;
const THROW_KNOB = 20;
/** Touches this far from a stick's centre (in radii) still grab it. */
const GRAB = 1.7;
const MARGIN = 16;
/** Inside this share of the throw stick's radius the throw is cancelled on release. */
const CANCEL_ZONE = 0.32;
/** Power at the edge of the cancel zone (a throw is never feeble). */
const MIN_POWER = 0.15;

/** Throw aim from the stick: a screen-space unit vector (y down) and power 0..1. */
export interface StickAim {
  readonly x: number;
  readonly y: number;
  readonly power: number;
}

/** One on-screen stick: a ring, a knob that follows the finger, clamped to the ring. */
class Stick {
  readonly base: Phaser.GameObjects.Arc;
  readonly knob: Phaser.GameObjects.Arc;
  center = { x: 0, y: 0 };
  pointerId: number | null = null;

  constructor(
    scene: Phaser.Scene,
    readonly radius: number,
    knobRadius: number,
    depth: number,
    color: number,
  ) {
    this.base = scene.add
      .circle(0, 0, radius, color, 0.28)
      .setStrokeStyle(3, 0xffffff, 0.55)
      .setDepth(depth);
    this.knob = scene.add
      .circle(0, 0, knobRadius, 0xffffff, 0.75)
      .setStrokeStyle(2, 0x1b2a44, 0.5)
      .setDepth(depth + 1);
  }

  grabs(pointer: Phaser.Input.Pointer): boolean {
    return Math.hypot(pointer.x - this.center.x, pointer.y - this.center.y) <= this.radius * GRAB;
  }

  /** Moves the knob towards the finger; returns its offset from the centre (clamped). */
  drag(pointer: Phaser.Input.Pointer): { dx: number; dy: number } {
    let dx = pointer.x - this.center.x;
    let dy = pointer.y - this.center.y;
    const d = Math.hypot(dx, dy);
    if (d > this.radius) {
      dx = (dx / d) * this.radius;
      dy = (dy / d) * this.radius;
    }
    this.knob.setPosition(this.center.x + dx, this.center.y + dy);
    return { dx, dy };
  }

  setCenter(x: number, y: number): void {
    this.center = { x, y };
    this.base.setPosition(x, y);
    if (this.pointerId === null) this.knob.setPosition(x, y);
  }

  reset(): void {
    this.pointerId = null;
    this.knob.setPosition(this.center.x, this.center.y);
  }

  setVisible(visible: boolean): void {
    this.base.setVisible(visible);
    this.knob.setVisible(visible);
  }
}

/**
 * On-screen sticks for phones and tablets: the move stick (bottom-left) and the throw stick
 * (bottom-right). Drag the throw stick the way to throw — further for a harder throw — and let
 * go to throw; slide back to the middle and let go to cancel. Everything else is a gesture (tap
 * the prompt to use) or in the Settings panel. Both sticks work at once (walk while aiming).
 */
export class TouchControls {
  private readonly moveStick: Stick;
  private readonly throwStick: Stick;
  private readonly apple: Phaser.GameObjects.Image;
  private readonly cancelRing: Phaser.GameObjects.Arc;
  private readonly cancelHint: Phaser.GameObjects.Text;
  private move: MoveInput = NO_MOVE;
  private vector: Vec2 | null = null;
  private shown = false;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly onMove: (move: MoveInput, vector: Vec2 | null) => void,
    private readonly onAim: (aim: StickAim | null) => void,
    private readonly onRelease: () => void,
  ) {
    // Both sticks (and a camera drag) at the same time need several touches.
    scene.input.addPointer(2);
    const depth = UI_DEPTH.DIALOG + 5;
    this.moveStick = new Stick(scene, MOVE_RADIUS, MOVE_KNOB, depth, 0x1b2a44);
    this.throwStick = new Stick(scene, THROW_RADIUS, THROW_KNOB, depth, 0x8a2b1f);
    this.cancelRing = scene.add
      .circle(0, 0, THROW_RADIUS * CANCEL_ZONE, 0xffffff, 0)
      .setStrokeStyle(2, 0xffffff, 0.6)
      .setDepth(depth);
    this.apple = scene.add
      .image(0, 0, AssetKeys.PROPS, ITEM_FRAME.apple)
      .setScale(0.9)
      .setDepth(depth + 2);
    this.cancelHint = scene.add
      .text(
        0,
        0,
        'Release to cancel',
        labelStyle({
          fontSize: '12px',
          color: COLORS.white,
          backgroundColor: '#1b1d26cc',
          padding: { x: 6, y: 3 },
        }),
      )
      .setOrigin(1, 1)
      .setDepth(depth + 2)
      .setVisible(false);

    scene.input.on(Phaser.Input.Events.POINTER_DOWN, this.onDown);
    scene.input.on(Phaser.Input.Events.POINTER_MOVE, this.onDrag);
    scene.input.on(Phaser.Input.Events.POINTER_UP, this.onUp);
    scene.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onUp);
    this.setVisible(false);
  }

  get visible(): boolean {
    return this.shown;
  }

  /** Height of the strip the controls take at the bottom of the screen. */
  get height(): number {
    return Math.max(MOVE_RADIUS, THROW_RADIUS) * 2 + MARGIN * 2;
  }

  setVisible(visible: boolean): void {
    this.shown = visible;
    this.moveStick.setVisible(visible);
    this.throwStick.setVisible(visible);
    this.cancelRing.setVisible(visible);
    this.apple.setVisible(visible);
    if (!visible) {
      this.releaseMove();
      this.endThrow(false);
    }
  }

  /** True for a touch that is steering one of the sticks. */
  owns(pointer: Phaser.Input.Pointer): boolean {
    return pointer.id === this.moveStick.pointerId || pointer.id === this.throwStick.pointerId;
  }

  layout(width: number, height: number): void {
    this.moveStick.setCenter(MARGIN + MOVE_RADIUS + 6, height - MARGIN - MOVE_RADIUS - 6);
    this.throwStick.setCenter(
      width - MARGIN - THROW_RADIUS - 6,
      height - MARGIN - THROW_RADIUS - 6,
    );
    const c = this.throwStick.center;
    this.cancelRing.setPosition(c.x, c.y);
    this.cancelHint.setPosition(c.x + THROW_RADIUS, c.y - THROW_RADIUS - 8);
    this.syncApple();
  }

  destroy(): void {
    const input = this.scene.input;
    input.off(Phaser.Input.Events.POINTER_DOWN, this.onDown);
    input.off(Phaser.Input.Events.POINTER_MOVE, this.onDrag);
    input.off(Phaser.Input.Events.POINTER_UP, this.onUp);
    input.off(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onUp);
  }

  private readonly onDown = (pointer: Phaser.Input.Pointer): void => {
    if (!this.shown) return;
    if (this.moveStick.pointerId === null && this.moveStick.grabs(pointer)) {
      this.moveStick.pointerId = pointer.id;
      this.onDrag(pointer);
    } else if (this.throwStick.pointerId === null && this.throwStick.grabs(pointer)) {
      this.throwStick.pointerId = pointer.id;
      this.onDrag(pointer);
    }
  };

  private readonly onDrag = (pointer: Phaser.Input.Pointer): void => {
    if (pointer.id === this.moveStick.pointerId) {
      const { dx, dy } = this.moveStick.drag(pointer);
      const move = joystickToMove(dx, dy, MOVE_RADIUS);
      const d = Math.hypot(dx, dy);
      const moving = move.up || move.down || move.left || move.right;
      this.emitMove(move, moving && d > 0 ? { x: dx / d, y: dy / d } : null);
    } else if (pointer.id === this.throwStick.pointerId) {
      const { dx, dy } = this.throwStick.drag(pointer);
      this.syncApple();
      const d = Math.hypot(dx, dy);
      const t = (d / THROW_RADIUS - CANCEL_ZONE) / (1 - CANCEL_ZONE);
      const cancel = t <= 0;
      this.cancelHint.setVisible(cancel);
      this.cancelRing.setStrokeStyle(2, cancel ? 0xff6b5b : 0xffffff, cancel ? 0.95 : 0.6);
      this.onAim(
        cancel
          ? null
          : { x: dx / d, y: dy / d, power: MIN_POWER + (1 - MIN_POWER) * Math.min(1, t) },
      );
    }
  };

  private readonly onUp = (pointer: Phaser.Input.Pointer): void => {
    if (pointer.id === this.moveStick.pointerId) this.releaseMove();
    else if (pointer.id === this.throwStick.pointerId) this.endThrow(true);
  };

  private releaseMove(): void {
    this.moveStick.reset();
    this.emitMove(NO_MOVE, null);
  }

  /** Lets go of the throw stick: throws (or cancels, from the middle) when `release`. */
  private endThrow(release: boolean): void {
    const active = this.throwStick.pointerId !== null;
    this.throwStick.reset();
    this.syncApple();
    this.cancelHint.setVisible(false);
    this.cancelRing.setStrokeStyle(2, 0xffffff, 0.6);
    if (!active) return;
    if (release) this.onRelease();
    else this.onAim(null);
  }

  private syncApple(): void {
    this.apple.setPosition(this.throwStick.knob.x, this.throwStick.knob.y);
  }

  /** Reports the move stick when its keys or its direction (by about a degree) change. */
  private emitMove(move: MoveInput, vector: Vec2 | null): void {
    const m = this.move;
    const v = this.vector;
    const sameKeys =
      m.up === move.up && m.down === move.down && m.left === move.left && m.right === move.right;
    const sameVector =
      v === vector || (v !== null && vector !== null && v.x * vector.x + v.y * vector.y > 0.99985);
    if (sameKeys && sameVector) return;
    this.move = move;
    this.vector = vector;
    this.onMove(move, vector);
  }
}
