import Phaser from 'phaser';
import { KeyCap, panel } from './widgets';
import { COLORS, labelStyle, UI_DEPTH, UiKeys, uiTextStyle } from './theme';

const MAX_WIDTH = 620;
const MARGIN = 24;
const PADDING = 20;

/**
 * Modal message panel (signs, places). Text is rendered by Phaser to canvas, never injected as
 * HTML, so map- or user-provided text cannot execute script.
 */
export class DialogBox {
  private readonly bg: Phaser.GameObjects.NineSlice;
  private readonly title: Phaser.GameObjects.Text;
  private readonly body: Phaser.GameObjects.Text;
  private readonly key: KeyCap;
  private readonly hint: Phaser.GameObjects.Text;
  private open = false;
  private touch = false;

  constructor(scene: Phaser.Scene, onTap?: () => void) {
    const d = UI_DEPTH.DIALOG;
    this.bg = panel(scene, 0, 0, 100, 100, UiKeys.PANEL_DEPTH).setDepth(d);
    // Touch screens have no E key: tapping the dialog closes it.
    if (onTap) {
      this.bg.setInteractive().on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, onTap);
    }
    this.title = scene.add
      .text(0, 0, '', labelStyle({ fontSize: '19px', color: COLORS.blue }))
      .setDepth(d + 1);
    this.body = scene.add
      .text(0, 0, '', uiTextStyle({ fontSize: '16px', lineSpacing: 6 }))
      .setDepth(d + 1);
    this.key = new KeyCap(scene, 'E').setDepth(d + 1);
    this.hint = scene.add
      .text(0, 0, 'Close', uiTextStyle({ fontSize: '14px', color: COLORS.muted }))
      .setOrigin(0, 0.5)
      .setDepth(d + 1);
    this.setVisible(false);
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** Touch screens: "Tap to close" instead of the E key. */
  setTouch(touch: boolean): void {
    this.touch = touch;
    this.hint.setText(touch ? 'Tap to close' : 'Close');
    this.setVisible(this.open);
  }

  show(title: string | null, text: string, viewWidth: number, viewHeight: number): void {
    this.title.setText(title ?? 'Notice');
    this.body.setText(text);
    this.open = true;
    this.setVisible(true);
    this.layout(viewWidth, viewHeight);
  }

  hide(): void {
    this.open = false;
    this.setVisible(false);
  }

  layout(viewWidth: number, viewHeight: number): void {
    if (!this.open) return;
    const width = Math.min(MAX_WIDTH, viewWidth - MARGIN * 2);
    this.body.setWordWrapWidth(width - PADDING * 2, true);
    const footer = 36;
    const height = PADDING + this.title.height + 10 + this.body.height + 14 + footer + 8;
    const x = Math.round((viewWidth - width) / 2);
    const y = Math.round(viewHeight - height - MARGIN);
    this.bg.setPosition(x, y).setSize(width, height);
    this.title.setPosition(x + PADDING, y + PADDING);
    this.body.setPosition(x + PADDING, Math.round(this.title.y + this.title.height + 10));
    const footerY = y + height - footer - 8;
    this.hint.setPosition(x + width - PADDING - this.hint.width, footerY + 14);
    this.key.setPosition(this.hint.x - this.key.width - 8, footerY);
  }

  private setVisible(visible: boolean): void {
    this.bg.setVisible(visible);
    this.title.setVisible(visible);
    this.body.setVisible(visible);
    this.key.setVisible(visible && !this.touch);
    this.hint.setVisible(visible);
  }
}
