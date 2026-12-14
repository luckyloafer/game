import { describe, expect, it } from 'vitest';
import {
  EMOTES,
  emoteSchema,
  isPartyTime,
  makeRoomCode,
  normalizeRoomCode,
  visitSummary,
} from './social';

describe('social', () => {
  it('makes room codes that survive being typed back in', () => {
    let seed = 0;
    const random = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    for (let i = 0; i < 50; i++) {
      const code = makeRoomCode(random);
      expect(code).toMatch(/^[A-Z2-9]{5}$/);
      expect(normalizeRoomCode(` ${code.toLowerCase()} `)).toBe(code);
    }
    expect(normalizeRoomCode('ab')).toBeNull();
    expect(normalizeRoomCode('<script>')).toBeNull();
  });

  it('only accepts known emotes', () => {
    expect(EMOTES).toHaveLength(8);
    expect(emoteSchema.safeParse({ emote: 'wave' }).success).toBe(true);
    expect(emoteSchema.safeParse({ emote: 'rm -rf' }).success).toBe(false);
  });

  it('throws a party for the first minutes of every hour', () => {
    expect(isPartyTime(19 * 60)).toBe(true);
    expect(isPartyTime(19 * 60 + 4)).toBe(true);
    expect(isPartyTime(19 * 60 + 5)).toBe(false);
    expect(isPartyTime(23 * 60 + 59)).toBe(false);
  });

  it('summarises a visit, leaving out what the player never did', () => {
    const lines = visitSummary('Maple Town', {
      seconds: 600,
      distancePx: 3200,
      playersMet: 1,
      applesThrown: 0,
      hits: 0,
      rides: 2,
      emotes: 0,
      kudos: 3,
    });
    expect(lines).toEqual([
      '⏱ 10 min in Maple Town',
      '🚶 100 m explored',
      '🤝 Met 1 player',
      '🛵 2 scooter rides',
      '👍 3 kudos received',
    ]);
  });
});
