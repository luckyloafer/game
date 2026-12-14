import type { Direction } from '@lifesim/shared';
import { CHARACTER, NPC_FRAMES_PER_LOOK } from '../config/assets';

const idleFrame = (dir: Direction): number => CHARACTER.ROW[dir] * CHARACTER.FRAMES_PER_ROW;

/** Standing frame for one look and direction in the NPC sheet (map editor previews). */
export const npcIdleFrame = (look: number, dir: Direction): number =>
  look * NPC_FRAMES_PER_LOOK + idleFrame(dir);
