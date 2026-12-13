import { describe, expect, it } from 'vitest';
import { joystickToMove, NO_MOVE } from './touchInput';

describe('joystickToMove', () => {
  it('ignores small nudges inside the dead zone', () => {
    expect(joystickToMove(5, -5, 60)).toEqual(NO_MOVE);
  });

  it('maps the knob to 8 directions', () => {
    expect(joystickToMove(0, -50, 60)).toEqual({ ...NO_MOVE, up: true });
    expect(joystickToMove(50, 5, 60)).toEqual({ ...NO_MOVE, right: true });
    expect(joystickToMove(-40, 40, 60)).toEqual({ ...NO_MOVE, down: true, left: true });
    expect(joystickToMove(30, -36, 60)).toEqual({ ...NO_MOVE, up: true, right: true });
  });
});
