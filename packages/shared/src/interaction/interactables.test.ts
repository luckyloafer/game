import { describe, expect, it } from 'vitest';
import { findInteractionTarget, type SignInteractable } from './interactables';

const sign = (id: number, x: number, y: number): SignInteractable => ({
  kind: 'sign',
  id,
  position: { x, y },
  text: 'hi',
});

describe('findInteractionTarget', () => {
  const player = { x: 100, y: 100 };

  it('ignores targets out of range', () => {
    expect(findInteractionTarget(player, 'down', [sign(1, 100, 200)], 40)).toBeUndefined();
  });

  it('prefers a target in front over a closer one behind', () => {
    const behind = sign(1, 100, 90);
    const inFront = sign(2, 100, 130);
    expect(findInteractionTarget(player, 'down', [behind, inFront], 40)).toBe(inFront);
  });

  it('picks the closest when several are in front', () => {
    const far = sign(1, 100, 135);
    const near = sign(2, 100, 115);
    expect(findInteractionTarget(player, 'down', [far, near], 40)).toBe(near);
  });

  it('falls back to a target behind when nothing is in front', () => {
    const behind = sign(1, 100, 80);
    expect(findInteractionTarget(player, 'down', [behind], 40)).toBe(behind);
  });
});
