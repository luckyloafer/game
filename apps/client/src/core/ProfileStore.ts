import { normalizePlayerName } from '@lifesim/shared';

const STORAGE_KEY = 'lifesim.profile.v1';

function guestName(): string {
  const n = new Uint16Array(1);
  crypto.getRandomValues(n);
  return `Guest-${String(1000 + ((n[0] ?? 0) % 9000))}`;
}

/**
 * The player's display name, remembered in this browser. Stored values are untrusted: they are
 * re-validated with the same rules the server applies, falling back to a random guest name.
 */
export class ProfileStore {
  private current: string;

  constructor() {
    let stored: string | null = null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed: unknown = raw === null ? null : JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null && 'name' in parsed) {
        const { name } = parsed;
        stored = typeof name === 'string' ? normalizePlayerName(name) : null;
      }
    } catch {
      stored = null;
    }
    this.current = stored ?? guestName();
  }

  get name(): string {
    return this.current;
  }

  /** Returns false (and keeps the old name) when the new one isn't acceptable. */
  setName(raw: string): boolean {
    const name = normalizePlayerName(raw);
    if (name === null) return false;
    this.current = name;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ name }));
    } catch {
      // Not persisted; still used for this session.
    }
    return true;
  }
}
