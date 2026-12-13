import Phaser from 'phaser';
import type { MoveInput } from '@lifesim/shared';

type Key = Phaser.Input.Keyboard.Key;

export type ZoomStep = -1 | 0 | 1;

/**
 * Keyboard bindings: WASD / arrows move, E / Space interact, Enter or / opens chat, V toggles
 * voice chat, Esc cancels,
 * T toggles the world map, M changes area, + / - / 0 zoom, N cycles day/evening/night,
 * X toggles Christmas.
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
  private timeOfDayQueued = false;
  private christmasQueued = false;
  private chatQueued = false;
  private voiceQueued = false;
  private zoomQueued: ZoomStep | null = null;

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
      this.cancelQueued = true;
    });
    onPress([K.M], () => {
      this.changeAreaQueued = true;
    });
    onPress([K.T], () => {
      this.toggleMapQueued = true;
    });
    onPress([K.N], () => {
      this.timeOfDayQueued = true;
    });
    onPress([K.X], () => {
      this.christmasQueued = true;
    });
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
    return {
      up: anyDown(this.up),
      down: anyDown(this.down),
      left: anyDown(this.left),
      right: anyDown(this.right),
    };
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

  consumeZoom(): ZoomStep | null {
    const queued = this.zoomQueued;
    this.zoomQueued = null;
    return queued;
  }

  destroy(): void {
    for (const key of this.actionKeys) key.removeAllListeners(Phaser.Input.Keyboard.Events.DOWN);
    this.keyboard.off(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, this.onAnyKeyDown);
  }
}
