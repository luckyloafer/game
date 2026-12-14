import { isPlayerGender, MAX_LOOK, normalizePlayerName, type PlayerGender } from '@lifesim/shared';

const STORAGE_KEY = 'lifesim.profile.v1';

function guestName(): string {
  const n = new Uint16Array(1);
  crypto.getRandomValues(n);
  return `Guest-${String(1000 + ((n[0] ?? 0) % 9000))}`;
}

/**
 * The player's display name and gender, remembered in this browser. Stored values are
 * untrusted: they are re-validated with the same rules the server applies, falling back to a
 * random guest name and no gender (the join form then asks for one).
 */
export class ProfileStore {
  private current: string;
  private currentGender: PlayerGender | null = null;
  private currentLook = 0;

  constructor() {
    let stored: string | null = null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed: unknown = raw === null ? null : JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null) {
        const { name, gender, look } = parsed as {
          name?: unknown;
          gender?: unknown;
          look?: unknown;
        };
        if (typeof look === 'number' && Number.isInteger(look) && look >= 0 && look <= MAX_LOOK) {
          this.currentLook = look;
        }
        stored = typeof name === 'string' ? normalizePlayerName(name) : null;
        this.currentGender = isPlayerGender(gender) ? gender : null;
      }
    } catch {
      stored = null;
    }
    this.current = stored ?? guestName();
  }

  get name(): string {
    return this.current;
  }

  /** Null until the player has chosen one. */
  get gender(): PlayerGender | null {
    return this.currentGender;
  }

  /** Returns false (and keeps the old name) when the new one isn't acceptable. */
  setName(raw: string): boolean {
    const name = normalizePlayerName(raw);
    if (name === null) return false;
    this.current = name;
    this.save();
    return true;
  }

  setGender(gender: PlayerGender): void {
    this.currentGender = gender;
    this.save();
  }

  /** Outfit index (0..MAX_LOOK). */
  get look(): number {
    return this.currentLook;
  }

  setLook(look: number): void {
    this.currentLook = Math.min(MAX_LOOK, Math.max(0, Math.floor(look)));
    this.save();
  }

  private save(): void {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ name: this.current, gender: this.currentGender, look: this.currentLook }),
      );
    } catch {
      // Not persisted; still used for this session.
    }
  }
}
