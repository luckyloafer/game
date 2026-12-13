import Phaser from 'phaser';
import { COLORS, headingStyle, labelStyle, UiKeys, uiTextStyle } from './theme';

/** Kenney UI art: 4 px borders, plus 4 px of "depth" shadow on the depth variants. */
const SLICE = 8;
const DEPTH_SLICE = 12;

const DEPTH_KEYS = new Set<string>([
  UiKeys.PANEL_DEPTH,
  UiKeys.BUTTON_BLUE,
  UiKeys.BUTTON_GREY,
  UiKeys.BUTTON_YELLOW,
  UiKeys.BUTTON_GREEN,
  UiKeys.KEY,
]);

/** A resizable Kenney panel (top-left origin). */
export function panel(
  scene: Phaser.Scene,
  x: number,
  y: number,
  width: number,
  height: number,
  key: string = UiKeys.PANEL,
): Phaser.GameObjects.NineSlice {
  const bottom = DEPTH_KEYS.has(key) ? DEPTH_SLICE : SLICE;
  return scene.add
    .nineslice(x, y, key, undefined, width, height, SLICE, SLICE, SLICE, bottom)
    .setOrigin(0, 0);
}

export type ButtonVariant = 'blue' | 'grey' | 'yellow' | 'green';

const VARIANTS: Readonly<Record<ButtonVariant, { key: string; color: string }>> = {
  blue: { key: UiKeys.BUTTON_BLUE, color: COLORS.white },
  green: { key: UiKeys.BUTTON_GREEN, color: COLORS.white },
  grey: { key: UiKeys.BUTTON_GREY, color: COLORS.ink },
  yellow: { key: UiKeys.BUTTON_YELLOW, color: COLORS.ink },
};

export interface ButtonOptions {
  readonly label: string;
  readonly variant?: ButtonVariant;
  readonly width?: number;
  readonly height?: number;
  readonly fontSize?: number;
  /** Use the body font, e.g. for numbers and symbols the display font lacks ("%", "×"). */
  readonly bodyFont?: boolean;
  readonly onClick: () => void;
}

/** Kenney depth button: hover highlight, press-down animation, keyboard-free click handler. */
export class Button {
  readonly bg: Phaser.GameObjects.NineSlice;
  readonly label: Phaser.GameObjects.Text;
  private readonly padX = 16;
  private readonly fixedWidth: number | undefined;
  private pressed = false;

  constructor(scene: Phaser.Scene, opts: ButtonOptions) {
    const variant = VARIANTS[opts.variant ?? 'blue'];
    const height = opts.height ?? 40;
    this.fixedWidth = opts.width;
    const style = opts.bodyFont ? uiTextStyle : headingStyle;
    this.label = scene.add
      .text(
        0,
        0,
        opts.label,
        style({
          fontSize: `${opts.fontSize ?? 14}px`,
          color: variant.color,
          ...(opts.bodyFont ? { fontStyle: 'bold' } : {}),
        }),
      )
      .setOrigin(0.5, 0.5);
    this.bg = panel(scene, 0, 0, this.naturalWidth(), height, variant.key)
      .setInteractive({ useHandCursor: true })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => this.bg.setTint(0xeaf4ff))
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
        this.bg.clearTint();
        this.setPressed(false);
      })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        this.setPressed(true);
      })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, () => {
        if (!this.pressed) return;
        this.setPressed(false);
        opts.onClick();
      });
    // The label is created first (to size the button), so lift it above the background.
    this.setDepth(0);
    this.layoutLabel();
  }

  get width(): number {
    return this.bg.width;
  }

  get height(): number {
    return this.bg.height;
  }

  private naturalWidth(): number {
    return this.fixedWidth ?? Math.max(44, Math.ceil(this.label.width) + this.padX * 2);
  }

  private setPressed(pressed: boolean): void {
    this.pressed = pressed;
    this.bg.setTint(pressed ? 0xd0d8e4 : 0xffffff);
    this.layoutLabel();
  }

  private layoutLabel(): void {
    // Centre on the face of the button (above the 4 px depth), sinking 2 px when pressed.
    this.label.setPosition(
      Math.round(this.bg.x + this.bg.width / 2),
      Math.round(this.bg.y + (this.bg.height - 4) / 2 + (this.pressed ? 2 : 0)),
    );
  }

  setLabel(text: string): this {
    this.label.setText(text);
    this.bg.setSize(this.naturalWidth(), this.bg.height);
    this.layoutLabel();
    return this;
  }

  /** Swaps the button colour, e.g. to show the active tool. */
  setVariant(variant: ButtonVariant): this {
    const v = VARIANTS[variant];
    this.bg.setTexture(v.key);
    this.label.setColor(v.color);
    return this;
  }

  setPosition(x: number, y: number): this {
    this.bg.setPosition(Math.round(x), Math.round(y));
    this.layoutLabel();
    return this;
  }

  setDepth(depth: number): this {
    this.bg.setDepth(depth);
    this.label.setDepth(depth + 1);
    return this;
  }

  setVisible(visible: boolean): this {
    this.bg.setVisible(visible);
    this.label.setVisible(visible);
    return this;
  }
}

/** Round Kenney button with a short symbol label (e.g. "+", "−", "×"). */
export class RoundButton {
  readonly bg: Phaser.GameObjects.Image;
  readonly label: Phaser.GameObjects.Text;

  constructor(
    scene: Phaser.Scene,
    symbol: string,
    onClick: () => void,
    opts: { size?: number; variant?: 'blue' | 'grey' } = {},
  ) {
    const size = opts.size ?? 40;
    const blue = (opts.variant ?? 'grey') === 'blue';
    this.bg = scene.add
      .image(0, 0, blue ? UiKeys.ROUND_BLUE : UiKeys.ROUND_GREY)
      .setOrigin(0, 0)
      .setDisplaySize(size, size)
      .setInteractive({ useHandCursor: true })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => this.bg.setTint(0xeaf4ff))
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => this.bg.clearTint())
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, onClick);
    // Symbols ("+", "−", "×") use the body font: the display font draws "×" as a stylised X.
    this.label = scene.add
      .text(
        0,
        0,
        symbol,
        uiTextStyle({
          fontSize: `${Math.round(size * 0.55)}px`,
          fontStyle: 'bold',
          color: blue ? COLORS.white : COLORS.ink,
        }),
      )
      .setOrigin(0.5, 0.5);
    this.setPosition(0, 0);
  }

  get size(): number {
    return this.bg.displayWidth;
  }

  setPosition(x: number, y: number): this {
    this.bg.setPosition(Math.round(x), Math.round(y));
    // The art has a 4 px depth shadow at the bottom: centre on the face.
    const s = this.bg.displayWidth;
    this.label.setPosition(Math.round(x + s / 2), Math.round(y + (s - s / 16) / 2 - 1));
    return this;
  }

  setDepth(depth: number): this {
    this.bg.setDepth(depth);
    this.label.setDepth(depth + 1);
    return this;
  }

  setVisible(visible: boolean): this {
    this.bg.setVisible(visible);
    this.label.setVisible(visible);
    return this;
  }
}

/** A keyboard key cap, e.g. [E]. Returns its parts so callers can lay it out. */
export class KeyCap {
  readonly bg: Phaser.GameObjects.NineSlice;
  readonly label: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene, text: string, height = 28) {
    // Body font: the display font's K and X look like H, which matters for key names.
    this.label = scene.add
      .text(0, 0, text, labelStyle({ fontSize: `${Math.round(height * 0.5)}px` }))
      .setOrigin(0.5, 0.5);
    const width = Math.max(height, Math.ceil(this.label.width) + 14);
    this.bg = panel(scene, 0, 0, width, height, UiKeys.KEY);
    this.setDepth(0);
  }

  get width(): number {
    return this.bg.width;
  }

  setPosition(x: number, y: number): this {
    this.bg.setPosition(Math.round(x), Math.round(y));
    this.label.setPosition(
      Math.round(x + this.bg.width / 2),
      Math.round(y + (this.bg.height - 4) / 2),
    );
    return this;
  }

  setDepth(depth: number): this {
    this.bg.setDepth(depth);
    this.label.setDepth(depth + 1);
    return this;
  }

  setVisible(visible: boolean): this {
    this.bg.setVisible(visible);
    this.label.setVisible(visible);
    return this;
  }
}
