import type { Vec2 } from '../math/vector';

/**
 * Throwing apples at people. Apples are unlimited; a short cooldown keeps it a game rather
 * than a fire hose. A throw is charged (power 0..1): harder throws fly faster and further and
 * hit harder; distance softens the blow. The impact decides the reaction, from a flinch to
 * falling over.
 */
export const THROW = {
  COOLDOWN_MS: 450,
  MIN_SPEED: 240,
  MAX_SPEED: 600,
  MIN_RANGE: 150,
  MAX_RANGE: 420,
  /** Holding the throw button this long gives full power. */
  FULL_CHARGE_MS: 900,
  /** A person is hit when the apple passes this close to their body (px). */
  HIT_RADIUS: 15,
  /** Bodies are centred this far above the feet (px). */
  BODY_OFFSET: 12,
  /** Apples fly in steps of at most this many px (no tunnelling through people or walls). */
  STEP_PX: 6,
  MAX_IN_FLIGHT: 96,
  /** How long each reaction lasts (ms); people can't walk meanwhile (they bounce back up). */
  REACTION_MS: { flinch: 300, stumble: 600, fall: 1000 },
  /** How far a hit pushes them (px). */
  KNOCKBACK_PX: { flinch: 0, stumble: 14, fall: 30 },
} as const;

export const REACTIONS = ['flinch', 'stumble', 'fall'] as const;
export type Reaction = (typeof REACTIONS)[number];

export type ThrowTarget =
  { readonly kind: 'player'; readonly id: string } | { readonly kind: 'npc'; readonly id: number };

/** Shared world events about apples (everyone in the area sees them). */
export type ThrowEvent =
  | {
      readonly type: 'thrown';
      readonly id: number;
      /** Player who threw it. */
      readonly by: string;
      readonly x: number;
      readonly y: number;
      readonly dx: number;
      readonly dy: number;
      readonly speed: number;
      readonly range: number;
    }
  | {
      readonly type: 'hit';
      readonly id: number;
      readonly target: ThrowTarget;
      readonly reaction: Reaction;
      readonly impact: number;
      readonly x: number;
      readonly y: number;
      readonly dx: number;
      readonly dy: number;
    }
  | { readonly type: 'landed'; readonly id: number; readonly x: number; readonly y: number };

/** An apple in flight. */
export interface Projectile {
  readonly id: number;
  readonly by: string;
  readonly power: number;
  readonly dx: number;
  readonly dy: number;
  readonly speed: number;
  readonly range: number;
  position: Vec2;
  travelled: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function throwSpeed(power: number): number {
  return THROW.MIN_SPEED + (THROW.MAX_SPEED - THROW.MIN_SPEED) * clamp01(power);
}

export function throwRange(power: number): number {
  return THROW.MIN_RANGE + (THROW.MAX_RANGE - THROW.MIN_RANGE) * clamp01(power);
}

/** How hard an apple lands (0..1): the throw's power, softened over the distance flown. */
export function impactOf(power: number, travelled: number, range: number): number {
  const fade = range > 0 ? clamp01(travelled / range) : 1;
  return clamp01(0.2 + clamp01(power) * 0.85 - fade * 0.35);
}

export function reactionFor(impact: number): Reaction {
  return impact < 0.4 ? 'flinch' : impact < 0.75 ? 'stumble' : 'fall';
}

/** Throw power from how long the button was held. */
export const chargePower = (heldMs: number): number => clamp01(heldMs / THROW.FULL_CHARGE_MS);

/** Unit vector (or null for a zero vector). */
export function unit(dx: number, dy: number): Vec2 | null {
  const len = Math.hypot(dx, dy);
  return len < 1e-6 ? null : { x: dx / len, y: dy / len };
}
