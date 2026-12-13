import type { Vec2 } from '../math/vector';
import type { PlaceInfo } from '../world/places';
import type { NpcBehaviour, NpcRole } from './roles';

/** Limits for authored people (map files are untrusted). */
export const NPC_LIMITS = {
  MAX_PER_MAP: 3000,
  NAME_MAX: 40,
  RADIUS_MAX: 40,
} as const;

/** A person placed in a map (Tiled object with `kind = npc`). */
export interface NpcSpawn {
  /** Tiled object id, unique per map. */
  readonly id: number;
  readonly tileX: number;
  readonly tileY: number;
  /** Feet position at the centre of the spawn tile (world px). */
  readonly position: Vec2;
  readonly role: NpcRole;
  readonly name: string;
  /** Index into NPC_LOOKS. */
  readonly look: number;
  readonly behaviour: NpcBehaviour;
  /** How far (tiles) they roam from their spawn. */
  readonly radius: number;
  /** Where they work or live, e.g. a café's name. */
  readonly place?: PlaceInfo;
}
