import { CHAT } from '@lifesim/shared';

/**
 * Chat lines said out loud, kept for a few seconds; the 3D world shows them above the
 * speaker's head (as plain text, never HTML, so whatever players type can't inject anything).
 */
export class ChatBubbles {
  private readonly bubbles = new Map<string, { text: string; until: number }>();

  /** Chat lines showing right now: speaker key → text. */
  lines(): ReadonlyMap<string, string> {
    const out = new Map<string, string>();
    for (const [id, bubble] of this.bubbles) out.set(id, bubble.text);
    return out;
  }

  say(id: string, line: string, now: number): void {
    this.bubbles.set(id, { text: line, until: now + CHAT.BUBBLE_MS });
  }

  /** Drops lines that have expired, or whose speaker left (`isPresent` is false). */
  update(now: number, isPresent: (id: string) => boolean): void {
    for (const [id, bubble] of this.bubbles) {
      if (now >= bubble.until || !isPresent(id)) this.bubbles.delete(id);
    }
  }
}
