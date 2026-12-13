import Phaser from 'phaser';
import type { MoveInput } from '@lifesim/shared';
import { UI_DEPTH } from './theme';
import { joystickToMove, NO_MOVE, type TouchAction } from './touchInput';
import { Button } from './widgets';

const RADIUS = 58;
const KNOB = 26;
/** Touches this far from the joystick's centre (in radii) still grab it. */
const GRAB = 1.9;
const MARGIN = 18;
const GAP = 10;

/**
 * On-screen controls for phones and tablets: a virtual joystick (bottom-left) and buttons for
 * using things, throwing apples (hold to charge), chatting, switching views and leaving the
 * area (bottom-right). Several fingers can be down at once (walk while throwing).
 */
export class TouchControls {
  private readonly base: Phaser.GameObjects.Arc;
  private readonly knob: Phaser.GameObjects.Arc;
  private readonly buttons: { button: Button; action: TouchAction }[];
  private readonly throwButton: Button;
  private center = { x: 0, y: 0 };
  private pointerId: number | null = null;
  private move: MoveInput = NO_MOVE;
  private shown = false;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly onMove: (move: MoveInput) => void,
    onAction: (action: TouchAction) => void,
  ) {
    // Joystick + a button at the same time needs more than Phaser's default single touch.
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
    const make = (label: string, action: TouchAction, variant: 'blue' | 'grey' | 'yellow') => ({
      action,
      button: new Button(scene, {
        label,
        variant,
        height: action === 'interact' ? 64 : 44,
        width: action === 'interact' ? 96 : 72,
        fontSize: action === 'interact' ? 20 : 14,
        onClick: () => {
          onAction(action);
        },
      }).setDepth(depth),
    });
    this.buttons = [
      make('Use', 'interact', 'blue'),
      make('Chat', 'chat', 'grey'),
      make('3D', 'buildings', 'grey'),
      make('Exit', 'exit', 'yellow'),
    ];
    // Throw charges while held and throws on release.
    this.throwButton = new Button(scene, {
      label: 'Throw',
      variant: 'yellow',
      height: 64,
      width: 96,
      fontSize: 18,
      onClick: () => undefined,
    }).setDepth(depth);
    this.throwButton.bg
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        onAction('throw-start');
      })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, () => {
        onAction('throw-end');
      })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
        onAction('throw-end');
      });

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
    for (const { button } of this.buttons) button.setVisible(visible);
    this.throwButton.setVisible(visible);
    if (!visible) this.release();
  }

  /** True for the touch that is steering the joystick. */
  owns(pointer: Phaser.Input.Pointer): boolean {
    return pointer.id === this.pointerId;
  }

  layout(width: number, height: number): void {
    this.center = { x: MARGIN + RADIUS + 6, y: height - MARGIN - RADIUS - 6 };
    this.base.setPosition(this.center.x, this.center.y);
    if (this.pointerId === null) this.knob.setPosition(this.center.x, this.center.y);

    // Use and Throw: big, bottom-right; the small buttons stack in a row above them.
    const [use, ...small] = this.buttons;
    if (!use) return;
    const useX = width - MARGIN - use.button.width;
    const useY = height - MARGIN - use.button.height;
    use.button.setPosition(useX, useY);
    this.throwButton.setPosition(useX - GAP - this.throwButton.width, useY);
    let x = width - MARGIN;
    const rowY = useY - GAP - 44;
    for (const { button } of small) {
      x -= button.width;
      button.setPosition(x, rowY);
      x -= GAP;
    }
  }

  destroy(): void {
    const input = this.scene.input;
    input.off(Phaser.Input.Events.POINTER_DOWN, this.onDown);
    input.off(Phaser.Input.Events.POINTER_MOVE, this.onDrag);
    input.off(Phaser.Input.Events.POINTER_UP, this.onUp);
    input.off(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onUp);
  }

  private readonly onDown = (pointer: Phaser.Input.Pointer): void => {
    if (!this.shown || this.pointerId !== null) return;
    const d = Math.hypot(pointer.x - this.center.x, pointer.y - this.center.y);
    if (d > RADIUS * GRAB) return;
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
