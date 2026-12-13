import type Phaser from 'phaser';
import { CHAT } from '@lifesim/shared';

/** Lines kept in the log, and how long a line stays fully visible while the box is closed. */
const MAX_LINES = 50;
const FADE_AFTER_MS = 20_000;

export interface ChatLine {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly self: boolean;
}

export interface ChatPanelHandlers {
  readonly send: (text: string) => void;
  readonly mute: (id: string, name: string) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  // Never innerHTML: chat lines and names are typed by other players.
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * The nearby-chat box, drawn in the DOM over the game (real text input: any language, IME,
 * emoji). While it is open, game shortcuts are paused so typing doesn't move the player.
 */
export class ChatPanel {
  private readonly root: HTMLElement;
  private readonly log: HTMLOListElement;
  private readonly form: HTMLFormElement;
  private readonly input: HTMLInputElement;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private opened = false;
  private keyboardWasEnabled = true;

  constructor(
    private readonly game: Phaser.Game,
    private readonly handlers: ChatPanelHandlers,
  ) {
    this.root = el('section', 'ls-chat');
    this.root.setAttribute('aria-label', 'Nearby chat');
    this.root.hidden = true;
    this.log = el('ol', 'ls-chat__log');
    this.log.setAttribute('aria-live', 'polite');
    this.form = el('form', 'ls-chat__form');
    this.form.hidden = true;
    this.input = el('input', 'ls-chat__input');
    this.input.type = 'text';
    this.input.maxLength = CHAT.MAX_LENGTH;
    this.input.autocomplete = 'off';
    this.input.spellcheck = true;
    this.input.placeholder = 'Say something to people nearby…';
    this.input.setAttribute('aria-label', 'Chat message');
    this.form.append(this.input);
    this.root.append(this.log, this.form);
    document.body.append(this.root);

    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = this.input.value.trim();
      this.input.value = '';
      if (text !== '') this.handlers.send(text);
      this.close();
    });
    // Typing stays in the box: keys must not reach the game (Phaser listens on window).
    this.input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        this.close();
      }
    });
    this.input.addEventListener('keyup', (event) => {
      event.stopPropagation();
    });
    this.input.addEventListener('blur', () => {
      this.close();
    });
  }

  get isOpen(): boolean {
    return this.opened;
  }

  setAvailable(available: boolean): void {
    this.root.hidden = !available;
    if (!available) this.close();
  }

  open(): void {
    if (this.opened || this.root.hidden) return;
    this.opened = true;
    this.root.classList.add('ls-chat--open');
    this.form.hidden = false;
    const keyboard = this.game.input.keyboard;
    this.keyboardWasEnabled = keyboard?.enabled ?? true;
    if (keyboard) keyboard.enabled = false;
    this.resetKeys();
    this.input.focus();
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.root.classList.remove('ls-chat--open');
    this.form.hidden = true;
    const keyboard = this.game.input.keyboard;
    if (keyboard) keyboard.enabled = this.keyboardWasEnabled;
    // Keys released while typing never reached the game; don't leave them stuck down.
    this.resetKeys();
    if (document.activeElement === this.input) this.input.blur();
  }

  add(line: ChatLine): void {
    const item = el('li', line.self ? 'ls-chat__line ls-chat__line--self' : 'ls-chat__line');
    const name = el('button', 'ls-chat__name', line.name);
    name.type = 'button';
    if (line.self) name.disabled = true;
    else {
      name.title = `Mute or unmute ${line.name}`;
      name.addEventListener('click', () => {
        this.handlers.mute(line.id, line.name);
      });
    }
    item.append(name, el('span', 'ls-chat__text', line.text));
    this.log.append(item);
    while (this.log.childElementCount > MAX_LINES) this.log.firstElementChild?.remove();
    this.log.scrollTop = this.log.scrollHeight;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      item.classList.add('ls-chat__line--old');
    }, FADE_AFTER_MS);
    this.timers.add(timer);
  }

  destroy(): void {
    this.close();
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.root.remove();
  }

  private resetKeys(): void {
    for (const scene of this.game.scene.getScenes(true)) scene.input.keyboard?.resetKeys();
  }
}
