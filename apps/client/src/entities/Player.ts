import type Phaser from 'phaser';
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
import { CHARACTER } from '../config/assets';
import { entityDepth } from '../config/constants';
import { idleFrame, registerCharacterAnimations, walkAnimKey } from './characterAnimations';

/**
 * Local player. Position is predicted from input frames with the same movement function the
 * authority runs (stepPlayer), and corrected when the authority says otherwise; the sprite is
 * only a view of that state.
 */
export class Player implements Body {
  readonly sprite: Phaser.GameObjects.Sprite;
  readonly hitbox = PLAYER.HITBOX;
  private feet: Vec2;
  private dir: Direction = 'down';
  private walking = false;
  private riding = false;

  constructor(
    scene: Phaser.Scene,
    spawn: Vec2,
    private textureKey: string,
  ) {
    registerCharacterAnimations(scene.anims, textureKey);
    this.feet = spawn;
    this.sprite = scene.add
      .sprite(spawn.x, spawn.y, textureKey, idleFrame(this.dir))
      .setOrigin(0.5, CHARACTER.ORIGIN_Y);
    this.syncView();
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
    this.syncView();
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
    if (feet.x === this.feet.x && feet.y === this.feet.y) return;
    this.feet = feet;
    this.syncView();
  }

  /** Stops walking (e.g. when a dialog opens). */
  idle(): void {
    this.walking = false;
    this.syncView();
  }

  /** Turns towards a direction (e.g. where an apple is thrown). */
  face(direction: Vec2): void {
    const dir = facingFromVector(direction, this.dir);
    if (dir === this.dir) return;
    this.dir = dir;
    this.syncView();
  }

  /** Switches the character sheet (the look chosen when joining). */
  setLook(textureKey: string): void {
    if (textureKey === this.textureKey) return;
    registerCharacterAnimations(this.sprite.scene.anims, textureKey);
    this.textureKey = textureKey;
    this.sprite.anims.stop();
    this.sprite.setTexture(textureKey, idleFrame(this.dir));
    this.syncView();
  }

  get isWalking(): boolean {
    return this.walking;
  }

  private syncView(): void {
    this.sprite.setPosition(this.feet.x, this.feet.y).setDepth(entityDepth(this.feet.y));
    if (this.walking) {
      this.sprite.anims.play(walkAnimKey(this.textureKey, this.dir), true);
    } else {
      this.sprite.anims.stop();
      this.sprite.setFrame(idleFrame(this.dir));
    }
  }
}
