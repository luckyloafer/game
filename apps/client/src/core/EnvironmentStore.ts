import { nextTimeOfDay, parseEnvironment, type Environment, type TimeOfDay } from '@lifesim/shared';
import type { TypedEventBus } from './TypedEventBus';

const STORAGE_KEY = 'lifesim.environment.v1';

/**
 * The player's choice of time of day and festival, remembered in this browser. Stored values are
 * untrusted and validated on load; storage failures (private mode, quota) are ignored.
 */
export class EnvironmentStore {
  private value: Environment;

  constructor(private readonly bus: TypedEventBus<{ 'environment-changed': Environment }>) {
    let stored: unknown;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      stored = raw === null ? undefined : (JSON.parse(raw) as unknown);
    } catch {
      stored = undefined;
    }
    this.value = parseEnvironment(stored);
  }

  get(): Environment {
    return this.value;
  }

  set(patch: Partial<Environment>): void {
    const next = { ...this.value, ...patch };
    if (next.timeOfDay === this.value.timeOfDay && next.christmas === this.value.christmas) return;
    this.value = next;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Not persisted; the choice still applies for this session.
    }
    this.bus.emit('environment-changed', next);
  }

  cycleTimeOfDay(): TimeOfDay {
    const next = nextTimeOfDay(this.value.timeOfDay);
    this.set({ timeOfDay: next });
    return next;
  }

  toggleChristmas(): boolean {
    this.set({ christmas: !this.value.christmas });
    return this.value.christmas;
  }
}
