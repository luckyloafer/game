import { MAX_DELTA_SECONDS, MAX_MOVE_STEP_PX } from '../constants/game';
import { normalize, ZERO, type Vec2 } from '../math/vector';
import type { CollisionGrid, Rect } from '../world/CollisionGrid';

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface MoveInput {
  readonly up: boolean;
  readonly down: boolean;
  readonly left: boolean;
  readonly right: boolean;
}

export interface Hitbox {
  readonly width: number;
  readonly height: number;
}

/** Converts directional input into a unit vector (diagonals are not faster). */
export function inputToDirection(input: MoveInput): Vec2 {
  const x = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const y = (input.down ? 1 : 0) - (input.up ? 1 : 0);
  return x === 0 && y === 0 ? ZERO : normalize({ x, y });
}

/** Facing for a movement vector; horizontal wins on exact diagonals. Keeps `previous` when idle. */
export function facingFromVector(v: Vec2, previous: Direction): Direction {
  if (v.x === 0 && v.y === 0) return previous;
  if (Math.abs(v.x) >= Math.abs(v.y)) return v.x > 0 ? 'right' : 'left';
  return v.y > 0 ? 'down' : 'up';
}

export function directionToVector(direction: Direction): Vec2 {
  switch (direction) {
    case 'up':
      return { x: 0, y: -1 };
    case 'down':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
    case 'right':
      return { x: 1, y: 0 };
  }
}

/** Hitbox rect for an entity whose position is its feet (bottom-centre). */
export function hitboxRect(feet: Vec2, hitbox: Hitbox): Rect {
  const halfW = hitbox.width / 2;
  return {
    left: feet.x - halfW,
    right: feet.x + halfW,
    top: feet.y - hitbox.height,
    bottom: feet.y,
  };
}

function moveAxis(
  feet: Vec2,
  delta: number,
  axis: 'x' | 'y',
  hitbox: Hitbox,
  grid: CollisionGrid,
): Vec2 {
  if (delta === 0) return feet;
  const next = axis === 'x' ? { x: feet.x + delta, y: feet.y } : { x: feet.x, y: feet.y + delta };
  if (!grid.isRectBlocked(hitboxRect(next, hitbox))) return next;

  // Blocked: snap flush against the near edge of the tile we ran into.
  // Sub-steps are smaller than a tile, so only the leading row/column can be newly blocked.
  const ts = grid.tileSize;
  const rect = hitboxRect(next, hitbox);
  let snapped: Vec2;
  if (axis === 'x') {
    snapped =
      delta > 0
        ? { x: (Math.ceil(rect.right / ts) - 1) * ts - hitbox.width / 2, y: feet.y }
        : { x: (Math.floor(rect.left / ts) + 1) * ts + hitbox.width / 2, y: feet.y };
  } else {
    snapped =
      delta > 0
        ? { x: feet.x, y: (Math.ceil(rect.bottom / ts) - 1) * ts }
        : { x: feet.x, y: (Math.floor(rect.top / ts) + 1) * ts + hitbox.height };
  }

  // Only accept the snap if it is valid and does not move us backwards.
  const progressed =
    axis === 'x' ? (snapped.x - feet.x) * delta >= 0 : (snapped.y - feet.y) * delta >= 0;
  if (progressed && !grid.isRectBlocked(hitboxRect(snapped, hitbox))) return snapped;
  return feet;
}

/**
 * Moves an entity with axis-separated, sub-stepped tile collision so it slides along walls.
 * Deterministic and engine-agnostic: the server will run this exact function to validate movement.
 */
export function moveWithCollision(
  feet: Vec2,
  direction: Vec2,
  speed: number,
  deltaSeconds: number,
  hitbox: Hitbox,
  grid: CollisionGrid,
): Vec2 {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return feet;
  const dir = normalize(direction);
  if (dir.x === 0 && dir.y === 0) return feet;

  const dt = Math.min(deltaSeconds, MAX_DELTA_SECONDS);
  const dx = dir.x * speed * dt;
  const dy = dir.y * speed * dt;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / MAX_MOVE_STEP_PX));

  let pos = feet;
  for (let i = 0; i < steps; i++) {
    pos = moveAxis(pos, dx / steps, 'x', hitbox, grid);
    pos = moveAxis(pos, dy / steps, 'y', hitbox, grid);
  }
  return pos;
}
