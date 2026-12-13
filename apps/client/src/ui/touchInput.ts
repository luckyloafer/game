import type { MoveInput } from '@lifesim/shared';

/** On-screen controls (touch gestures and Settings buttons); each acts like its keyboard key. */
export const TOUCH_ACTIONS = [
  'interact',
  'chat',
  'buildings',
  'exit',
  'throw-start',
  'throw-end',
  'throw-cancel',
] as const;
export type TouchAction = (typeof TOUCH_ACTIONS)[number];

/** Share of the joystick radius that does nothing (resting thumbs shouldn't walk). */
const DEAD_ZONE = 0.25;
/** tan(67.5°): within 22.5° of an axis only that axis counts, otherwise both (diagonals). */
const AXIS_ONLY = Math.tan((67.5 * Math.PI) / 180);

export const NO_MOVE: MoveInput = { up: false, down: false, left: false, right: false };

/**
 * Turns the joystick knob's offset from its centre (screen px, y down) into the same four
 * direction keys the keyboard produces, in 8 directions.
 */
export function joystickToMove(dx: number, dy: number, radius: number): MoveInput {
  const length = Math.hypot(dx, dy);
  if (radius <= 0 || length < radius * DEAD_ZONE) return NO_MOVE;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const horizontal = ay === 0 || ax / ay > 1 / AXIS_ONLY;
  const vertical = ax === 0 || ay / ax > 1 / AXIS_ONLY;
  return {
    up: vertical && dy < 0,
    down: vertical && dy > 0,
    left: horizontal && dx < 0,
    right: horizontal && dx > 0,
  };
}
