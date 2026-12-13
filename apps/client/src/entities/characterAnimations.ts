import type Phaser from 'phaser';
import type { Direction } from '@lifesim/shared';
import { CHARACTER, NPC_FRAMES_PER_LOOK } from '../config/assets';

const DIRECTIONS: readonly Direction[] = ['down', 'left', 'right', 'up'];
const WALK_FRAME_RATE = 8;

export const walkAnimKey = (textureKey: string, dir: Direction): string =>
  `${textureKey}:walk:${dir}`;

export const idleFrame = (dir: Direction): number => CHARACTER.ROW[dir] * CHARACTER.FRAMES_PER_ROW;

/** Animation key and idle frame for one look in the NPC sheet. */
export const npcWalkAnimKey = (textureKey: string, look: number, dir: Direction): string =>
  `${textureKey}:${look}:walk:${dir}`;
export const npcIdleFrame = (look: number, dir: Direction): number =>
  look * NPC_FRAMES_PER_LOOK + idleFrame(dir);

/** Registers walk cycles for every look in the NPC sheet (idempotent). */
export function registerNpcAnimations(
  anims: Phaser.Animations.AnimationManager,
  textureKey: string,
  lookCount: number,
): void {
  for (let look = 0; look < lookCount; look++) {
    for (const dir of DIRECTIONS) {
      const key = npcWalkAnimKey(textureKey, look, dir);
      if (anims.exists(key)) continue;
      const base = npcIdleFrame(look, dir);
      anims.create({
        key,
        frames: anims.generateFrameNumbers(textureKey, {
          frames: [base + 1, base, base + 2, base],
        }),
        frameRate: WALK_FRAME_RATE,
        repeat: -1,
      });
    }
  }
}

/** Registers walk cycles for a character sheet. Safe to call repeatedly (e.g. scene restarts). */
export function registerCharacterAnimations(
  anims: Phaser.Animations.AnimationManager,
  textureKey: string,
): void {
  for (const dir of DIRECTIONS) {
    const key = walkAnimKey(textureKey, dir);
    if (anims.exists(key)) continue;
    const base = idleFrame(dir);
    anims.create({
      key,
      frames: anims.generateFrameNumbers(textureKey, { frames: [base + 1, base, base + 2, base] }),
      frameRate: WALK_FRAME_RATE,
      repeat: -1,
    });
  }
}
