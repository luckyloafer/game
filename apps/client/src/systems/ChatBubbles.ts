import type Phaser from 'phaser';
import { CHAT, type Vec2 } from '@lifesim/shared';
import { entityDepth } from '../config/constants';
import { COLORS, labelStyle } from '../ui/theme';

interface Bubble {
  readonly text: Phaser.GameObjects.Text;
  until: number;
}

/**
 * Chat lines shown above the speaker's head for a few seconds. Plain canvas text (never HTML),
 * so whatever players type can't inject anything.
 */
export class ChatBubbles {
  private readonly bubbles = new Map<string, Bubble>();
  private zoom = 1;

  constructor(private readonly scene: Phaser.Scene) {}

  setZoom(zoom: number): void {
    this.zoom = zoom;
  }

  /** Chat lines showing right now: speaker key → text. */
  lines(): ReadonlyMap<string, string> {
    const out = new Map<string, string>();
    for (const [id, bubble] of this.bubbles) out.set(id, bubble.text.text);
    return out;
  }

  say(id: string, line: string, now: number): void {
    let bubble = this.bubbles.get(id);
    if (!bubble) {
      const text = this.scene.add
        .text(
          0,
          0,
          '',
          labelStyle({
            fontSize: '13px',
            color: COLORS.ink,
            backgroundColor: '#ffffffee',
            padding: { x: 7, y: 4 },
            wordWrap: { width: 200, useAdvancedWrap: true },
            align: 'center',
          }),
        )
        .setOrigin(0.5, 1);
      bubble = { text, until: 0 };
      this.bubbles.set(id, bubble);
    }
    bubble.text.setText(line).setVisible(true);
    bubble.until = now + CHAT.BUBBLE_MS;
  }

  /** `anchor` gives the point above someone's head (undefined: they left). */
  update(now: number, anchor: (id: string) => Vec2 | undefined): void {
    for (const [id, bubble] of this.bubbles) {
      const at = anchor(id);
      if (!at || now >= bubble.until) {
        bubble.text.destroy();
        this.bubbles.delete(id);
        continue;
      }
      bubble.text
        .setScale(1 / this.zoom)
        .setPosition(at.x, at.y)
        .setDepth(entityDepth(at.y + 60) + 0.7);
    }
  }
}
