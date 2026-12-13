import Phaser from 'phaser';
import type { MoveInput } from '@lifesim/shared';
import { UI_DEPTH } from './theme';
import { joystickToMove, NO_MOVE } from './touchInput';

const RADIUS = 58;
const KNOB = 26;
/** Touches this far from the joystick's centre (in radii) still grab it. */
const GRAB = 1.9;
const MARGIN = 18;

/**
 * The on-screen joystick for phones and tablets (bottom-left). Everything else is a gesture
 * (tap the prompt to use, hold on the world to throw) or lives in the Settings panel. Several
 * fingers can be down at once (walk while throwing).
 */
export class TouchControls {
  private readonly base: Phaser.GameObjects.Arc;
  private readonly knob: Phaser.GameObjects.Arc;
  private center = { x: 0, y: 0 };
  private pointerId: number | null = null;
  private move: MoveInput = NO_MOVE;
  private shown = false;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly onMove: (move: MoveInput) => void,
  ) {
    // The joystick and a throw (or pinch) at the same time need more than one touch.
    scene.input.addPointer(2);
    const depth = UI_DEPTH.DIALOG + 5;
    this.base = scene.add
      .circle(0, 0, RADIUS, 0x1b2a44, 0.28)
      .setStrokeStyle(3, 0xffffff, 0.55)
      .setDepth(depth);
    this.knob = scene.add
      .circle(0, 0, KNOB, 0xffffff, 0.75)
      .setStrokeStyle(2, 0x1b2a44, 0.5)
      .setDepth(depth + 1);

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
    return RADIUS * 2 + MARGIN * 2;
  }

  setVisible(visible: boolean): void {
    this.shown = visible;
    this.base.setVisible(visible);
    this.knob.setVisible(visible);
    if (!visible) this.release();
  }

  /** True for the touch that is steering the joystick. */
  owns(pointer: Phaser.Input.Pointer): boolean {
    return pointer.id === this.pointerId;
  }

  /** True when a touch at this point would grab the joystick. */
  grabs(pointer: Phaser.Input.Pointer): boolean {
    return (
      this.shown &&
      Math.hypot(pointer.x - this.center.x, pointer.y - this.center.y) <= RADIUS * GRAB
    );
  }

  layout(_width: number, height: number): void {
    this.center = { x: MARGIN + RADIUS + 6, y: height - MARGIN - RADIUS - 6 };
    this.base.setPosition(this.center.x, this.center.y);
    if (this.pointerId === null) this.knob.setPosition(this.center.x, this.center.y);
  }

  destroy(): void {
    const input = this.scene.input;
    input.off(Phaser.Input.Events.POINTER_DOWN, this.onDown);
    input.off(Phaser.Input.Events.POINTER_MOVE, this.onDrag);
    input.off(Phaser.Input.Events.POINTER_UP, this.onUp);
    input.off(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onUp);
  }

  private readonly onDown = (pointer: Phaser.Input.Pointer): void => {
    if (this.pointerId !== null || !this.grabs(pointer)) return;
    this.pointerId = pointer.id;
    this.onDrag(pointer);
  };

  private readonly onDrag = (pointer: Phaser.Input.Pointer): void => {
    if (pointer.id !== this.pointerId) return;
    let dx = pointer.x - this.center.x;
    let dy = pointer.y - this.center.y;
    const d = Math.hypot(dx, dy);
    if (d > RADIUS) {
      dx = (dx / d) * RADIUS;
      dy = (dy / d) * RADIUS;
    }
    this.knob.setPosition(this.center.x + dx, this.center.y + dy);
    this.emit(joystickToMove(dx, dy, RADIUS));
  };

  private readonly onUp = (pointer: Phaser.Input.Pointer): void => {
    if (pointer.id === this.pointerId) this.release();
  };

  private release(): void {
    this.pointerId = null;
    this.knob.setPosition(this.center.x, this.center.y);
    this.emit(NO_MOVE);
  }

  private emit(move: MoveInput): void {
    const m = this.move;
    if (
      m.up === move.up &&
      m.down === move.down &&
      m.left === move.left &&
      m.right === move.right
    ) {
      return;
    }
    this.move = move;
    this.onMove(move);
  }
}
