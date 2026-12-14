import type Phaser from 'phaser';
import { CHAT } from '@lifesim/shared';

/** Lines kept in the log, and how long a line stays fully visible while the box is closed. */
const MAX_LINES = 50;
const FADE_AFTER_MS = 20_000;
/** "Everyone nearby" in the recipient list. */
const EVERYONE = '';

export interface ChatLine {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly self: boolean;
  /** Private messages: who it was sent to. */
  readonly to: { readonly id: string; readonly name: string } | null;
}

export interface ChatPanelHandlers {
  /** `to` is a player's session id for a private message, or null for everyone nearby. */
  readonly send: (text: string, to: string | null) => void;
  readonly mute: (id: string, name: string) => void;
}

/** Someone who can be messaged privately. */
export interface ChatContact {
  readonly id: string;
  readonly name: string;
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
 * The chat box, always on screen (top-left): a Chat button (with unread count), the recent
 * lines, and — when open — who to send to (everyone nearby, or one player privately) and the
 * text box. Drawn in the DOM over the game (real text input: any language, IME, emoji). While
 * it is open, game shortcuts are paused so typing doesn't move the player.
 */
export class ChatPanel {
  private readonly root: HTMLElement;
  private readonly toggle: HTMLButtonElement;
  private readonly badge: HTMLSpanElement;
  private readonly log: HTMLOListElement;
  private readonly form: HTMLFormElement;
  private readonly to: HTMLSelectElement;
  private readonly muteButton: HTMLButtonElement;
  private readonly input: HTMLInputElement;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private contacts: readonly ChatContact[] = [];
  private opened = false;
  private unread = 0;
  private keyboardWasEnabled = true;

  constructor(
    private readonly game: Phaser.Game,
    private readonly handlers: ChatPanelHandlers,
  ) {
    this.root = el('section', 'ls-chat');
    this.root.setAttribute('aria-label', 'Chat');
    this.root.hidden = true;

    this.toggle = el('button', 'ls-chat__toggle', '💬 Chat');
    this.toggle.type = 'button';
    this.toggle.title = 'Chat (Enter)';
    this.badge = el('span', 'ls-chat__badge');
    this.badge.hidden = true;
    this.toggle.append(this.badge);
    this.toggle.addEventListener('click', () => {
      if (this.opened) this.close();
      else this.open();
    });

    this.log = el('ol', 'ls-chat__log');
    this.log.setAttribute('aria-live', 'polite');

    this.form = el('form', 'ls-chat__form');
    this.form.hidden = true;
    const toRow = el('div', 'ls-chat__to');
    const toLabel = el('label', 'ls-chat__to-label', 'To');
    this.to = el('select', 'ls-chat__select');
    this.to.setAttribute('aria-label', 'Send to');
    toLabel.append(this.to);
    this.muteButton = el('button', 'ls-chat__mute', '🔇 Mute');
    this.muteButton.type = 'button';
    this.muteButton.title = 'Mute or unmute this player (chat and voice)';
    this.muteButton.addEventListener('click', () => {
      const contact = this.contacts.find((c) => c.id === this.to.value);
      if (contact) this.handlers.mute(contact.id, contact.name);
      this.input.focus();
    });
    toRow.append(toLabel, this.muteButton);
    const sendRow = el('div', 'ls-chat__send-row');
    this.input = el('input', 'ls-chat__input');
    this.input.type = 'text';
    this.input.maxLength = CHAT.MAX_LENGTH;
    this.input.autocomplete = 'off';
    this.input.spellcheck = true;
    this.input.setAttribute('aria-label', 'Chat message');
    const send = el('button', 'ls-chat__send', 'Send');
    send.type = 'submit';
    sendRow.append(this.input, send);
    this.form.append(toRow, sendRow);
    this.root.append(this.toggle, this.log, this.form);
    document.body.append(this.root);
    this.renderContacts();

    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = this.input.value.trim();
      this.input.value = '';
      if (text !== '') this.handlers.send(text, this.to.value === EVERYONE ? null : this.to.value);
      this.close();
    });
    this.to.addEventListener('change', () => {
      this.syncRecipient();
      this.input.focus();
    });
    // Typing stays in the box: keys must not reach the game (Phaser listens on window).
    const onKeyDown = (event: KeyboardEvent): void => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        this.close();
      }
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      event.stopPropagation();
    };
    for (const field of [this.input, this.to] as HTMLElement[]) {
      field.addEventListener('keydown', onKeyDown);
      field.addEventListener('keyup', onKeyUp);
    }
    // Close when focus leaves the box (not when moving between its own controls).
    this.form.addEventListener('focusout', (event) => {
      const next = event.relatedTarget;
      if (next instanceof Node && this.root.contains(next)) return;
      setTimeout(() => {
        if (!this.root.contains(document.activeElement)) this.close();
      }, 0);
    });
  }

  get isOpen(): boolean {
    return this.opened;
  }

  setAvailable(available: boolean): void {
    this.root.hidden = !available;
    if (!available) this.close();
  }

  /** The players who can be messaged privately (everyone in the area but you). */
  setContacts(contacts: readonly ChatContact[]): void {
    const same =
      contacts.length === this.contacts.length &&
      contacts.every((c, i) => {
        const before = this.contacts[i];
        return before !== undefined && c.id === before.id && c.name === before.name;
      });
    if (same) return;
    this.contacts = contacts;
    this.renderContacts();
  }

  /** Opens the box, optionally to write privately to one player. */
  open(to?: string): void {
    if (this.root.hidden) return;
    if (to !== undefined && this.contacts.some((c) => c.id === to)) this.to.value = to;
    this.syncRecipient();
    if (this.opened) {
      this.input.focus();
      return;
    }
    this.opened = true;
    this.root.classList.add('ls-chat--open');
    this.form.hidden = false;
    this.unread = 0;
    this.renderBadge();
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
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.root.contains(active)) active.blur();
  }

  add(line: ChatLine): void {
    const classes = ['ls-chat__line'];
    if (line.self) classes.push('ls-chat__line--self');
    if (line.to) classes.push('ls-chat__line--private');
    const item = el('li', classes.join(' '));
    if (line.to) {
      // Private: "✉ Asha → you" or "✉ you → Asha"; clicking the other name replies.
      const other = line.self ? line.to : { id: line.id, name: line.name };
      item.append(el('span', 'ls-chat__tag', line.self ? '✉ you → ' : '✉ '));
      item.append(this.nameButton(other.id, other.name, false));
      if (!line.self) item.append(el('span', 'ls-chat__tag', ' → you'));
    } else {
      item.append(this.nameButton(line.id, line.name, line.self));
    }
    item.append(el('span', 'ls-chat__text', line.text));
    this.log.append(item);
    while (this.log.childElementCount > MAX_LINES) this.log.firstElementChild?.remove();
    this.log.scrollTop = this.log.scrollHeight;
    if (!this.opened && !line.self) {
      this.unread++;
      this.renderBadge();
    }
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

  private nameButton(id: string, name: string, self: boolean): HTMLButtonElement {
    const button = el('button', 'ls-chat__name', name);
    button.type = 'button';
    if (self) {
      button.disabled = true;
      return button;
    }
    button.title = `Message ${name} privately`;
    button.addEventListener('click', () => {
      this.open(id);
    });
    return button;
  }

  private renderContacts(): void {
    const selected = this.to.value;
    this.to.replaceChildren();
    const everyone = el('option', '', 'Everyone nearby');
    everyone.value = EVERYONE;
    this.to.append(everyone);
    for (const c of this.contacts) {
      const option = el('option', '', `🔒 ${c.name} (private)`);
      option.value = c.id;
      this.to.append(option);
    }
    this.to.value = this.contacts.some((c) => c.id === selected) ? selected : EVERYONE;
    this.syncRecipient();
  }

  private syncRecipient(): void {
    const contact = this.contacts.find((c) => c.id === this.to.value);
    this.muteButton.hidden = !contact;
    this.root.classList.toggle('ls-chat--private', contact !== undefined);
    this.input.placeholder = contact
      ? `Private message to ${contact.name}…`
      : 'Say something to people nearby…';
  }

  private renderBadge(): void {
    this.badge.hidden = this.unread === 0;
    this.badge.textContent = this.unread > 9 ? '9+' : String(this.unread);
  }

  private resetKeys(): void {
    for (const scene of this.game.scene.getScenes(true)) scene.input.keyboard?.resetKeys();
  }
}
