import type Phaser from 'phaser';

export type FormField =
  | {
      readonly kind: 'text';
      readonly name: string;
      readonly label: string;
      readonly value?: string;
      readonly maxLength: number;
      readonly required?: boolean;
      readonly placeholder?: string;
    }
  | {
      readonly kind: 'textarea';
      readonly name: string;
      readonly label: string;
      readonly value?: string;
      readonly maxLength: number;
      readonly required?: boolean;
      readonly rows?: number;
    }
  | {
      readonly kind: 'number';
      readonly name: string;
      readonly label: string;
      readonly value: number;
      readonly min: number;
      readonly max: number;
    }
  | {
      readonly kind: 'select';
      readonly name: string;
      readonly label: string;
      readonly value: string;
      readonly options: readonly { readonly value: string; readonly label: string }[];
      /** Shown first with an empty value; with `required`, a real option must be picked. */
      readonly placeholder?: string;
      readonly required?: boolean;
    }
  | {
      readonly kind: 'checkbox';
      readonly name: string;
      readonly label: string;
      readonly value: boolean;
    };

export type FormValues = Readonly<Record<string, string | number | boolean>>;

export interface FormOptions {
  readonly title: string;
  readonly message?: string;
  readonly fields?: readonly FormField[];
  readonly submitLabel: string;
  readonly cancelLabel?: string;
  /** Optional destructive action (e.g. "Delete"), shown on the left. */
  readonly dangerLabel?: string;
}

export type FormResult =
  { readonly action: 'submit'; readonly values: FormValues } | { readonly action: 'danger' } | null;

let openCount = 0;

/** True while a dialog is open; game input should be ignored meanwhile. */
export function isDialogOpen(): boolean {
  return openCount > 0;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // never innerHTML: values may be user text
  return node;
}

function button(label: string, variant: 'blue' | 'grey' | 'yellow', type: 'submit' | 'button') {
  const b = el('button', `ls-btn ls-btn--${variant}`, label);
  b.type = type;
  return b;
}

/**
 * A modal form drawn in the DOM over the game (text entry is far better in real inputs than on
 * a canvas). Built with safe DOM APIs only. Phaser's keyboard is paused while it is open so
 * typing doesn't trigger game shortcuts.
 */
export function showForm(game: Phaser.Game, options: FormOptions): Promise<FormResult> {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'ls-dialog');
    dialog.setAttribute('aria-label', options.title);
    const form = el('form', 'ls-dialog__panel');
    form.noValidate = false;
    form.append(el('h2', 'ls-dialog__title', options.title));
    if (options.message) form.append(el('p', 'ls-dialog__message', options.message));

    const inputs = new Map<string, HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>();
    for (const field of options.fields ?? []) {
      const id = `ls-field-${field.name}`;
      const row = el('div', `ls-field ls-field--${field.kind}`);
      const label = el('label', 'ls-field__label', field.label);
      label.htmlFor = id;
      let input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      switch (field.kind) {
        case 'text': {
          const i = el('input', 'ls-input');
          i.type = 'text';
          i.maxLength = field.maxLength;
          i.value = field.value ?? '';
          i.required = field.required ?? false;
          i.autocomplete = 'off';
          i.spellcheck = false;
          if (field.placeholder) i.placeholder = field.placeholder;
          input = i;
          break;
        }
        case 'textarea': {
          const t = el('textarea', 'ls-input');
          t.maxLength = field.maxLength;
          t.rows = field.rows ?? 4;
          t.value = field.value ?? '';
          t.required = field.required ?? false;
          input = t;
          break;
        }
        case 'number': {
          const i = el('input', 'ls-input');
          i.type = 'number';
          i.min = String(field.min);
          i.max = String(field.max);
          i.step = '1';
          i.required = true;
          i.value = String(field.value);
          input = i;
          break;
        }
        case 'select': {
          const s = el('select', 'ls-input');
          if (field.placeholder !== undefined) {
            const o = el('option', undefined, field.placeholder);
            o.value = '';
            o.disabled = true;
            s.append(o);
          }
          for (const option of field.options) {
            const o = el('option', undefined, option.label);
            o.value = option.value;
            s.append(o);
          }
          s.required = field.required ?? false;
          s.value = field.value;
          input = s;
          break;
        }
        case 'checkbox': {
          const i = el('input', 'ls-checkbox');
          i.type = 'checkbox';
          i.checked = field.value;
          input = i;
          break;
        }
      }
      input.id = id;
      input.name = field.name;
      inputs.set(field.name, input);
      if (field.kind === 'checkbox') row.append(input, label);
      else row.append(label, input);
      form.append(row);
    }

    const actions = el('div', 'ls-dialog__actions');
    if (options.dangerLabel) {
      const danger = button(options.dangerLabel, 'yellow', 'button');
      danger.classList.add('ls-btn--left');
      danger.addEventListener('click', () => {
        finish({ action: 'danger' });
      });
      actions.append(danger);
    }
    const cancel = button(options.cancelLabel ?? 'Cancel', 'grey', 'button');
    cancel.addEventListener('click', () => {
      finish(null);
    });
    actions.append(cancel, button(options.submitLabel, 'blue', 'submit'));
    form.append(actions);
    dialog.append(form);

    const keyboard = game.input.keyboard;
    const keyboardWasEnabled = keyboard?.enabled ?? false;
    if (keyboard) keyboard.enabled = false;
    openCount++;
    let settled = false;

    function finish(result: FormResult): void {
      if (settled) return;
      settled = true;
      openCount--;
      dialog.close();
      dialog.remove();
      if (keyboard) keyboard.enabled = keyboardWasEnabled;
      // Keys released while the dialog had focus never reached Phaser; don't leave them stuck.
      for (const scene of game.scene.getScenes(true)) scene.input.keyboard?.resetKeys();
      resolve(result);
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const values: Record<string, string | number | boolean> = {};
      for (const field of options.fields ?? []) {
        const input = inputs.get(field.name);
        if (!input) continue;
        if (field.kind === 'checkbox') values[field.name] = (input as HTMLInputElement).checked;
        else if (field.kind === 'number') {
          const n = Math.round(Number(input.value));
          values[field.name] = Math.min(
            field.max,
            Math.max(field.min, Number.isFinite(n) ? n : field.value),
          );
        } else values[field.name] = input.value;
      }
      finish({ action: 'submit', values });
    });
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(null);
    });
    // Keep keystrokes inside the dialog from reaching the page (and Phaser's window listener).
    dialog.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(null);
      }
    });

    document.body.append(dialog);
    dialog.showModal();
    const first = inputs.values().next().value;
    if (first instanceof HTMLInputElement && first.type === 'text') first.select();
    else first?.focus();
  });
}

/** Yes/no confirmation. */
export async function confirmDialog(
  game: Phaser.Game,
  title: string,
  message: string,
  confirmLabel: string,
): Promise<boolean> {
  const result = await showForm(game, { title, message, submitLabel: confirmLabel });
  return result?.action === 'submit';
}
