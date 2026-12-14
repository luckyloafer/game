import Phaser from 'phaser';
import type { MoveInput, Vec2 } from '@lifesim/shared';
import { NO_MOVE, type TouchAction } from '../ui/touchInput';

type Key = Phaser.Input.Keyboard.Key;

export type ZoomStep = -1 | 0 | 1;

/**
 * Keyboard bindings: WASD / arrows move, E / Space interact, Enter or / opens chat, V toggles
 * voice chat, Esc cancels,
 * T toggles the world map, P lists the players, R gets on / off a scooter, M changes area,
 * + / - / 0 zoom, N cycles
 * day/evening/night,
 * X toggles Christmas, 1–8 emote, K takes a photo, Z / C turn the camera and
 * holding F charges an apple throw (released to throw).
 *
 * Action keys are latched from their `down` events rather than polled with JustDown:
 * Phaser processes queued key events once per frame, so a tap whose keydown and keyup land in
 * the same frame would otherwise be lost. OS auto-repeat is ignored so holding a key acts once.
 */
export class InputController {
  private readonly up: Key[];
  private readonly down: Key[];
  private readonly left: Key[];
  private readonly right: Key[];
  private readonly actionKeys: Key[] = [];
  private readonly keyboard: Phaser.Input.Keyboard.KeyboardPlugin;
  private interactQueued = false;
  private cancelQueued = false;
  private changeAreaQueued = false;
  private toggleMapQueued = false;
  private playersQueued = false;
  private rideQueued = false;
  private timeOfDayQueued = false;
  private christmasQueued = false;
  private chatQueued = false;
  private voiceQueued = false;
  private photoQueued = false;
  /** Index of the emote key pressed (0 = key 1), or null. */
  private emoteQueued: number | null = null;
  private zoomQueued: ZoomStep | null = null;
  private virtualMove: MoveInput = NO_MOVE;
  private stick: Vec2 | null = null;
  private readonly turnLeft: Key;
  private readonly turnRight: Key;
  /** When the throw button went down (ms), while it is held. */
  private chargeSince: number | null = null;
  /** How long the throw button was held, once released (ms). */
  private throwQueued: number | null = null;

  constructor(keyboard: Phaser.Input.Keyboard.KeyboardPlugin | null) {
    if (!keyboard) throw new Error('Keyboard input is not available');
    this.keyboard = keyboard;
    const K = Phaser.Input.Keyboard.KeyCodes;
    const add = (code: number): Key => keyboard.addKey(code);
    this.up = [add(K.W), add(K.UP)];
    this.down = [add(K.S), add(K.DOWN)];
    this.left = [add(K.A), add(K.LEFT)];
    this.right = [add(K.D), add(K.RIGHT)];

    const onPress = (codes: number[], latch: () => void): void => {
      for (const code of codes) {
        const key = add(code);
        key.on(Phaser.Input.Keyboard.Events.DOWN, (_key: Key, event: KeyboardEvent) => {
          if (!event.repeat) latch();
        });
        this.actionKeys.push(key);
      }
    };
    onPress([K.E, K.SPACE], () => {
      this.interactQueued = true;
    });
    onPress([K.ENTER, K.FORWARD_SLASH], () => {
      this.chatQueued = true;
    });
    onPress([K.V], () => {
      this.voiceQueued = true;
    });
    onPress([K.ESC], () => {
      // Esc first drops a throw being aimed; otherwise it closes things.
      if (!this.cancelCharge()) this.cancelQueued = true;
    });
    onPress([K.M], () => {
      this.changeAreaQueued = true;
    });
    onPress([K.T], () => {
      this.toggleMapQueued = true;
    });
    onPress([K.P], () => {
      this.playersQueued = true;
    });
    onPress([K.R], () => {
      this.rideQueued = true;
    });
    onPress([K.N], () => {
      this.timeOfDayQueued = true;
    });
    onPress([K.X], () => {
      this.christmasQueued = true;
    });
    onPress([K.K], () => {
      this.photoQueued = true;
    });
    const digits = [K.ONE, K.TWO, K.THREE, K.FOUR, K.FIVE, K.SIX, K.SEVEN, K.EIGHT];
    digits.forEach((code, index) => {
      onPress([code], () => {
        this.emoteQueued = index;
      });
    });
    this.turnLeft = add(K.Z);
    this.turnRight = add(K.C);
    const throwKey = add(K.F);
    throwKey.on(Phaser.Input.Keyboard.Events.DOWN, (_key: Key, event: KeyboardEvent) => {
      if (!event.repeat) this.startCharge();
    });
    throwKey.on(Phaser.Input.Keyboard.Events.UP, () => {
      this.releaseCharge();
    });
    this.actionKeys.push(throwKey);
    // Zoom keys differ between layouts/browsers (e.g. '=' is 187 in Chrome, 61 in Firefox),
    // so match on the produced character instead of a key code. Repeat is allowed here.
    keyboard.on(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, this.onAnyKeyDown);
  }

  private readonly onAnyKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return; // leave browser zoom alone
    if (event.key === '+' || event.key === '=') this.zoomQueued = 1;
    else if (event.key === '-' || event.key === '_') this.zoomQueued = -1;
    else if (event.key === '0') this.zoomQueued = 0;
  };

  readMove(): MoveInput {
    const anyDown = (keys: Key[]) => keys.some((k) => k.isDown);
    const v = this.virtualMove;
    return {
      up: anyDown(this.up) || v.up,
      down: anyDown(this.down) || v.down,
      left: anyDown(this.left) || v.left,
      right: anyDown(this.right) || v.right,
    };
  }

  /** The on-screen move stick (touch devices), combined with the keyboard. */
  setVirtualMove(move: MoveInput, vector: Vec2 | null = null): void {
    this.virtualMove = move;
    this.stick = vector;
  }

  /** The move stick's exact direction (screen space, y down) while it is pushed; else null. */
  readStick(): Vec2 | null {
    return this.stick;
  }

  /** An on-screen button press, handled exactly like its key. */
  press(action: TouchAction): void {
    switch (action) {
      case 'interact':
        this.interactQueued = true;
        break;
      case 'chat':
        this.chatQueued = true;
        break;
      case 'exit':
        this.changeAreaQueued = true;
        break;
    }
  }

  /** Drops a throw being charged (Esc, right-click). True if there was one. */
  cancelCharge(): boolean {
    const charging = this.chargeSince !== null;
    this.chargeSince = null;
    return charging;
  }

  /** -1 / 0 / 1 while a camera-turn key is held. */
  readTurn(): number {
    return (this.turnRight.isDown ? 1 : 0) - (this.turnLeft.isDown ? 1 : 0);
  }

  /** Throw power building up while the throw button is held (0..1), or null. */
  chargeLevel(now = performance.now()): number | null {
    return this.chargeSince === null ? null : Math.min(1, (now - this.chargeSince) / 900);
  }

  /** How long the throw button was held (ms), once per release; null otherwise. */
  consumeThrow(): number | null {
    const queued = this.throwQueued;
    this.throwQueued = null;
    return queued;
  }

  private startCharge(): void {
    this.chargeSince ??= performance.now();
  }

  private releaseCharge(): void {
    if (this.chargeSince === null) return;
    this.throwQueued = performance.now() - this.chargeSince;
    this.chargeSince = null;
  }

  /** True once per key press (since the last call). */
  consumeInteract(): boolean {
    const queued = this.interactQueued;
    this.interactQueued = false;
    return queued;
  }

  consumeCancel(): boolean {
    const queued = this.cancelQueued;
    this.cancelQueued = false;
    return queued;
  }

  consumeChangeArea(): boolean {
    const queued = this.changeAreaQueued;
    this.changeAreaQueued = false;
    return queued;
  }

  consumeToggleMap(): boolean {
    const queued = this.toggleMapQueued;
    this.toggleMapQueued = false;
    return queued;
  }

  consumePlayers(): boolean {
    const queued = this.playersQueued;
    this.playersQueued = false;
    return queued;
  }

  consumeRide(): boolean {
    const queued = this.rideQueued;
    this.rideQueued = false;
    return queued;
  }

  consumeTimeOfDay(): boolean {
    const queued = this.timeOfDayQueued;
    this.timeOfDayQueued = false;
    return queued;
  }

  consumeChristmas(): boolean {
    const queued = this.christmasQueued;
    this.christmasQueued = false;
    return queued;
  }

  consumeChat(): boolean {
    const queued = this.chatQueued;
    this.chatQueued = false;
    return queued;
  }

  consumeVoice(): boolean {
    const queued = this.voiceQueued;
    this.voiceQueued = false;
    return queued;
  }

  consumePhoto(): boolean {
    const queued = this.photoQueued;
    this.photoQueued = false;
    return queued;
  }

  /** The emote key pressed since the last call (0 = key 1), or null. */
  consumeEmote(): number | null {
    const queued = this.emoteQueued;
    this.emoteQueued = null;
    return queued;
  }

  consumeZoom(): ZoomStep | null {
    const queued = this.zoomQueued;
    this.zoomQueued = null;
    return queued;
  }

  destroy(): void {
    for (const key of this.actionKeys) key.removeAllListeners();
    this.keyboard.off(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, this.onAnyKeyDown);
  }
}
