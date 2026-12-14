import { encodeKeys, NET, type InputFrame, type MoveInput, type Vec2 } from '@lifesim/shared';
import type { AuthoritativeSelf } from './WorldSession';

/** What reconciliation needs from the authority: where it put us after which frame. */
type Ack = Pick<AuthoritativeSelf, 'x' | 'y' | 'seq'>;

/** Unacknowledged frames kept for replay (~10 s at 60 fps); older ones are dropped. */
const MAX_PENDING = 600;

/**
 * Client-side prediction for the local player. Each rendered frame becomes one or more input
 * frames (whole milliseconds, at most NET.MAX_INPUT_DT_MS each) that are applied locally at
 * once and sent to the authority. When the authority reports where it put the player after
 * frame N, the frames after N are replayed from there, so lag never makes movement feel sticky
 * and corrections (a door closed by someone else, a teleport) still win.
 */
export class InputPredictor {
  private seq = 0;
  private pending: InputFrame[] = [];
  private carryMs = 0;
  private lastKeys = 0;
  private lastAck: Ack | undefined;

  /**
   * Frames for this rendered frame (empty while idle; one stop frame when movement ends).
   * `dir` is the analog walking direction (any angle); without it the keys decide (8 ways).
   */
  frames(input: MoveInput, deltaMs: number, dir?: number): InputFrame[] {
    const keys = encodeKeys(input);
    if (keys === 0) {
      this.carryMs = 0;
      if (this.lastKeys === 0) return [];
      this.lastKeys = 0;
      return this.push([{ seq: ++this.seq, keys: 0, dt: 1 }]);
    }
    this.lastKeys = keys;
    this.carryMs += Math.max(0, deltaMs);
    let left = Math.floor(this.carryMs);
    this.carryMs -= left;
    const out: InputFrame[] = [];
    while (left > 0) {
      const dt = Math.min(left, NET.MAX_INPUT_DT_MS);
      // Only send `dir` when there is one: the wire format has no "undefined".
      out.push(
        dir === undefined ? { seq: ++this.seq, keys, dt } : { seq: ++this.seq, keys, dt, dir },
      );
      left -= dt;
    }
    return this.push(out);
  }

  /**
   * New authoritative state → the corrected position (server position + replayed frames), or
   * undefined when nothing changed since the last call.
   */
  reconcile(server: Ack, replay: (from: Vec2, frame: InputFrame) => Vec2): Vec2 | undefined {
    const last = this.lastAck;
    if (last && last.seq === server.seq && last.x === server.x && last.y === server.y) {
      return undefined;
    }
    this.lastAck = { x: server.x, y: server.y, seq: server.seq };
    this.pending = this.pending.filter((f) => f.seq > server.seq);
    let position: Vec2 = { x: server.x, y: server.y };
    for (const frame of this.pending) position = replay(position, frame);
    return position;
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  private push(frames: InputFrame[]): InputFrame[] {
    this.pending.push(...frames);
    if (this.pending.length > MAX_PENDING)
      this.pending.splice(0, this.pending.length - MAX_PENDING);
    return frames;
  }
}
