import { describe, expect, it } from 'vitest';
import { VOICE } from '@lifesim/shared';
import { planVoicePeers, voiceVolume } from './VoiceChat';
import type { OtherPlayer } from './WorldSession';

const player = (id: string, x: number, voice = true): OtherPlayer => ({
  id,
  name: id,
  gender: 'female',
  position: { x, y: 0 },
  facing: 'down',
  moving: false,
  voice,
  reaction: null,
  riding: false,
  driver: null,
  look: 0,
  kudos: 0,
  hits: 0,
});

describe('planVoicePeers', () => {
  it('calls nearby players with voice on, one side placing each call', () => {
    const others = [player('z', 100), player('b', 100), player('c', 100, false)];
    const plan = planVoicePeers('k', { x: 0, y: 0 }, others, new Set());
    // "k" calls "z" (k < z sorts first); "b" will call "k"; "c" has voice off.
    expect(plan).toEqual({ call: ['z'], drop: [] });
  });

  it('keeps connections until DROP_PX and drops leavers', () => {
    const between = (VOICE.RANGE_PX + VOICE.DROP_PX) / 2;
    const others = [player('b', between), player('c', VOICE.DROP_PX + 10)];
    const plan = planVoicePeers('a', { x: 0, y: 0 }, others, new Set(['b', 'c', 'gone']));
    expect(plan.call).toEqual([]);
    expect([...plan.drop].sort()).toEqual(['c', 'gone']);
    // Not yet connected at that distance: no new call.
    expect(planVoicePeers('a', { x: 0, y: 0 }, others, new Set()).call).toEqual([]);
  });

  it('talks to the closest few only', () => {
    const others = Array.from({ length: 10 }, (_, i) => player(`p${String(i)}`, 10 + i * 10));
    const plan = planVoicePeers('a', { x: 0, y: 0 }, others, new Set(['p9']));
    expect(plan.call).toHaveLength(VOICE.MAX_PEERS);
    expect(plan.drop).toEqual(['p9']);
  });

  it('fades voices with distance', () => {
    expect(voiceVolume(0)).toBe(1);
    expect(voiceVolume(VOICE.FULL_VOLUME_PX)).toBe(1);
    expect(voiceVolume(VOICE.DROP_PX)).toBe(0);
    expect(voiceVolume((VOICE.FULL_VOLUME_PX + VOICE.DROP_PX) / 2)).toBeCloseTo(0.25);
  });
});
