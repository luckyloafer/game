import {
  facingFromVector,
  frameDirection,
  PLAYER,
  stepPlayer,
  type Body,
  type CollisionGrid,
  type Direction,
  type InputFrame,
  type Vec2,
} from '@lifesim/shared';

/**
 * Local player. Position is predicted from input frames with the same movement function the
 * authority runs (stepPlayer), and corrected when the authority says otherwise; the 3D world
 * draws the character from this state.
 */
export class Player implements Body {
  readonly hitbox = PLAYER.HITBOX;
  /** In the world (after the player has said who they are). */
  visible = false;
  private feet: Vec2;
  private dir: Direction = 'down';
  private walking = false;
  private riding = false;

  constructor(spawn: Vec2) {
    this.feet = spawn;
  }

  get position(): Vec2 {
    return this.feet;
  }

  get facing(): Direction {
    return this.dir;
  }

  /** Applies this frame's input frames (prediction). */
  applyFrames(frames: readonly InputFrame[], grid: CollisionGrid): void {
    if (frames.length === 0) return;
    for (const frame of frames) {
      const direction = frameDirection(frame.keys, frame.dir);
      this.dir = facingFromVector(direction, this.dir);
      this.walking = direction.x !== 0 || direction.y !== 0;
      this.feet = stepPlayer(this.feet, frame.keys, frame.dt, grid, frame.dir, this.riding);
    }
  }

  /** On a scooter: moves faster (as the authority knows). */
  setRiding(riding: boolean): void {
    this.riding = riding;
  }

  get isRiding(): boolean {
    return this.riding;
  }

  /** The authority's position (with unacknowledged input replayed on top). */
  correct(feet: Vec2): void {
    this.feet = feet;
  }

  /** Stops walking (e.g. when a dialog opens). */
  idle(): void {
    this.walking = false;
  }

  /** Turns towards a direction (e.g. where an apple is thrown). */
  face(direction: Vec2): void {
    this.dir = facingFromVector(direction, this.dir);
  }

  get isWalking(): boolean {
    return this.walking;
  }
}
