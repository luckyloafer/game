import { distance, dot, type Vec2 } from '../math/vector';
import type { ItemId } from '../items/items';
import { directionToVector, type Direction } from '../movement/movement';
import type { PlaceInfo } from '../world/places';

interface InteractableBase {
  /** Stable id from the Tiled object; unique per map. */
  readonly id: number;
  /** Centre of the interactable in world pixels. */
  readonly position: Vec2;
  /** The real-world place this belongs to (e.g. a shop's entrance), if any. */
  readonly place?: PlaceInfo;
}

export interface SignInteractable extends InteractableBase {
  readonly kind: 'sign';
  readonly text: string;
}

export interface DoorInteractable extends InteractableBase {
  readonly kind: 'door';
  readonly tileX: number;
  readonly tileY: number;
  readonly initiallyOpen: boolean;
}

export interface ItemInteractable extends InteractableBase {
  readonly kind: 'item';
  readonly itemId: ItemId;
  readonly quantity: number;
}

export type Interactable = SignInteractable | DoorInteractable | ItemInteractable;

export type InteractableKind = Interactable['kind'];

export function isWithinInteractionRange(actor: Vec2, target: Vec2, range: number): boolean {
  return distance(actor, target) <= range;
}

/**
 * Picks the best interactable for an actor: must be within range; targets in front of
 * the actor win over targets behind, then the closest wins. Works for anything with a position
 * (objects, people).
 */
export function findInteractionTarget<T extends { readonly position: Vec2 }>(
  actor: Vec2,
  facing: Direction,
  candidates: Iterable<T>,
  range: number,
): T | undefined {
  const forward = directionToVector(facing);
  let best: T | undefined;
  let bestBehind = true;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const candidate of candidates) {
    const d = distance(actor, candidate.position);
    if (d > range) continue;
    const toTarget = { x: candidate.position.x - actor.x, y: candidate.position.y - actor.y };
    const behind = dot(forward, toTarget) < 0;
    const better = behind !== bestBehind ? !behind : d < bestDistance;
    if (best === undefined || better) {
      best = candidate;
      bestBehind = behind;
      bestDistance = d;
    }
  }
  return best;
}
