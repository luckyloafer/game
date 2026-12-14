import { EMOTES, type EmoteId } from '@lifesim/shared';

export interface SocialBarHandlers {
  readonly emote: (emote: EmoteId) => void;
  readonly photo: () => void;
  readonly invite: () => void;
  readonly room: (mode: 'new' | 'leave') => void;
}

function button(className: string, label: string, title: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  b.title = title;
  b.setAttribute('aria-label', title);
  return b;
}

/**
 * Quick social actions beside the Chat button: emotes (a row of reactions), a photo, an invite
 * link to where you are, and a private party room. Drawn in the DOM like the chat box.
 */
export class SocialBar {
  private readonly root: HTMLElement;
  private readonly picker: HTMLElement;
  private readonly roomButton: HTMLButtonElement;
  private readonly roomCode: HTMLSpanElement;
  private inRoom = false;

  constructor(private readonly handlers: SocialBarHandlers) {
    this.root = document.createElement('nav');
    this.root.className = 'ls-social';
    this.root.setAttribute('aria-label', 'Social');
    this.root.hidden = true;

    const emote = button('ls-social__btn', '😀', 'Emotes (keys 1–8)');
    const photo = button('ls-social__btn', '📷', 'Take a photo (K)');
    const invite = button('ls-social__btn', '📨', 'Invite friends here');
    this.roomButton = button('ls-social__btn', '🔒', 'Start a private party room');
    this.roomCode = document.createElement('span');
    this.roomCode.className = 'ls-social__code';
    this.roomCode.hidden = true;

    this.picker = document.createElement('div');
    this.picker.className = 'ls-social__picker';
    this.picker.hidden = true;
    EMOTES.forEach((e, i) => {
      const b = button('ls-social__emote', e.emoji, `${e.label} (${String(i + 1)})`);
      b.addEventListener('click', () => {
        this.picker.hidden = true;
        this.handlers.emote(e.id);
      });
      this.picker.append(b);
    });

    emote.addEventListener('click', () => {
      this.picker.hidden = !this.picker.hidden;
    });
    photo.addEventListener('click', () => {
      this.picker.hidden = true;
      this.handlers.photo();
    });
    invite.addEventListener('click', () => {
      this.picker.hidden = true;
      this.handlers.invite();
    });
    this.roomButton.addEventListener('click', () => {
      this.picker.hidden = true;
      this.handlers.room(this.inRoom ? 'leave' : 'new');
    });

    const row = document.createElement('div');
    row.className = 'ls-social__row';
    row.append(emote, photo, invite, this.roomButton, this.roomCode);
    this.root.append(row, this.picker);
    document.body.append(this.root);
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
    if (!visible) this.picker.hidden = true;
  }

  /** Shows the private room's code (or that you're in the public area). */
  setRoom(code: string | null): void {
    this.inRoom = code !== null;
    this.roomButton.textContent = this.inRoom ? '🌐' : '🔒';
    const title = this.inRoom
      ? 'Leave the private room (back to everyone)'
      : 'Start a private party room';
    this.roomButton.title = title;
    this.roomButton.setAttribute('aria-label', title);
    this.roomCode.hidden = !this.inRoom;
    this.roomCode.textContent = code ? `Room ${code}` : '';
  }

  destroy(): void {
    this.root.remove();
  }
}
