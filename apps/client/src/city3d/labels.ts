export type LabelKind = 'name' | 'self' | 'speech' | 'chat' | 'place' | 'target' | 'charge';

interface Entry {
  readonly el: HTMLDivElement;
  readonly text: HTMLSpanElement;
  readonly icon: HTMLSpanElement;
  value: string | null;
  iconKey: string | null;
  used: boolean;
}

export interface LabelIcon {
  /** Sprite sheet URL (same-origin asset). */
  readonly url: string;
  readonly frame: number;
  readonly size: number;
  /** Frames per row in the sheet. */
  readonly columns: number;
}

/**
 * Text over the 3D world (names, speech, chat bubbles, place names), drawn as DOM elements
 * positioned every frame. Text is only ever set with textContent: names and chat come from
 * players and must never become markup.
 */
export class LabelLayer {
  readonly element: HTMLDivElement;
  private readonly entries = new Map<string, Entry>();

  constructor(parent: HTMLElement, before: Element | null) {
    this.element = document.createElement('div');
    this.element.className = 'ls-labels';
    parent.insertBefore(this.element, before);
  }

  setVisible(visible: boolean): void {
    this.element.style.display = visible ? '' : 'none';
  }

  begin(): void {
    for (const e of this.entries.values()) e.used = false;
  }

  /** Shows a label centred above a screen point (CSS px). */
  show(key: string, kind: LabelKind, text: string, x: number, y: number, icon?: LabelIcon): void {
    let e = this.entries.get(key);
    if (!e) {
      const el = document.createElement('div');
      const iconEl = document.createElement('span');
      iconEl.className = 'ls-label__icon';
      const textEl = document.createElement('span');
      el.append(iconEl, textEl);
      this.element.append(el);
      e = { el, text: textEl, icon: iconEl, value: null, iconKey: null, used: true };
      this.entries.set(key, e);
    }
    e.used = true;
    const cls = `ls-label ls-label--${kind}`;
    if (e.el.className !== cls) e.el.className = cls;
    if (e.value !== text) {
      e.value = text;
      e.text.textContent = text;
      e.text.style.display = text === '' ? 'none' : '';
    }
    const iconKey = icon ? `${icon.url}#${icon.frame}` : '';
    if (iconKey !== e.iconKey) {
      e.iconKey = iconKey;
      if (icon) {
        const col = icon.frame % icon.columns;
        const row = Math.floor(icon.frame / icon.columns);
        e.icon.style.display = '';
        e.icon.style.width = `${icon.size}px`;
        e.icon.style.height = `${icon.size}px`;
        e.icon.style.backgroundImage = `url("${icon.url}")`;
        e.icon.style.backgroundPosition = `-${col * icon.size}px -${row * icon.size}px`;
      } else {
        e.icon.style.display = 'none';
      }
    }
    e.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
    e.el.style.display = '';
  }

  end(): void {
    for (const [key, e] of this.entries) {
      if (e.used) continue;
      // Keep a few spare elements around; drop the rest.
      if (this.entries.size > 160) {
        e.el.remove();
        this.entries.delete(key);
      } else {
        e.el.style.display = 'none';
      }
    }
  }

  dispose(): void {
    this.element.remove();
    this.entries.clear();
  }
}
