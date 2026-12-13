import { INTERACTION } from '../constants/game';
import type { Inventory } from '../items/Inventory';
import type { ItemId } from '../items/items';
import type { Vec2 } from '../math/vector';
import { hitboxRect, type Direction, type Hitbox } from '../movement/movement';
import type { CollisionGrid, Rect } from '../world/CollisionGrid';
import { setDoorOpen, type WorldMapData } from '../world/worldMap';
import {
  findInteractionTarget,
  isWithinInteractionRange,
  type DoorInteractable,
  type Interactable,
} from './interactables';

export interface Actor {
  readonly position: Vec2;
  readonly facing: Direction;
}

export interface Body {
  readonly position: Vec2;
  readonly hitbox: Hitbox;
}

export type RejectReason = 'not-found' | 'out-of-range' | 'door-blocked' | 'inventory-full';

export type InteractionOutcome =
  | { readonly type: 'sign-read'; readonly targetId: number; readonly text: string }
  | { readonly type: 'door-toggled'; readonly targetId: number; readonly open: boolean }
  | {
      readonly type: 'item-collected';
      readonly targetId: number;
      readonly itemId: ItemId;
      readonly quantity: number;
    }
  | { readonly type: 'rejected'; readonly targetId: number; readonly reason: RejectReason };

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * Authoritative state and rules for interactive world objects (doors, items, signs).
 * Runs on the client in single-player and on the server in multiplayer.
 */
export class WorldInteractions {
  private readonly byId = new Map<number, Interactable>();
  private readonly doorOpen = new Map<number, boolean>();
  private readonly collected = new Set<number>();

  constructor(
    map: WorldMapData,
    private readonly grid: CollisionGrid,
  ) {
    for (const it of map.interactables) {
      this.byId.set(it.id, it);
      if (it.kind === 'door') {
        this.doorOpen.set(it.id, it.initiallyOpen);
        setDoorOpen(grid, it, it.initiallyOpen);
      }
    }
  }

  isDoorOpen(doorId: number): boolean {
    return this.doorOpen.get(doorId) ?? false;
  }

  isCollected(interactableId: number): boolean {
    return this.collected.has(interactableId);
  }

  /** Interactables that can currently be targeted (collected items are excluded). */
  *active(): Generator<Interactable> {
    for (const it of this.byId.values()) {
      if (!this.collected.has(it.id)) yield it;
    }
  }

  findTarget(actor: Actor): Interactable | undefined {
    return findInteractionTarget(actor.position, actor.facing, this.active(), INTERACTION.RANGE);
  }

  /**
   * Validates and applies an interaction. Never trust the caller's target: it is re-checked
   * for existence, availability and range here.
   */
  interact(
    actor: Actor,
    targetId: number,
    inventory: Inventory,
    occupants: Iterable<Body>,
  ): InteractionOutcome {
    const target = this.byId.get(targetId);
    if (!target || this.collected.has(targetId)) {
      return { type: 'rejected', targetId, reason: 'not-found' };
    }
    if (!isWithinInteractionRange(actor.position, target.position, INTERACTION.RANGE)) {
      return { type: 'rejected', targetId, reason: 'out-of-range' };
    }

    switch (target.kind) {
      case 'sign':
        return { type: 'sign-read', targetId, text: target.text };
      case 'door':
        return this.toggleDoor(target, occupants);
      case 'item': {
        if (!inventory.add(target.itemId, target.quantity)) {
          return { type: 'rejected', targetId, reason: 'inventory-full' };
        }
        this.collected.add(targetId);
        return {
          type: 'item-collected',
          targetId,
          itemId: target.itemId,
          quantity: target.quantity,
        };
      }
    }
  }

  private toggleDoor(door: DoorInteractable, occupants: Iterable<Body>): InteractionOutcome {
    const open = !this.isDoorOpen(door.id);
    if (!open) {
      const ts = this.grid.tileSize;
      const doorRect: Rect = {
        left: door.tileX * ts,
        top: door.tileY * ts,
        right: (door.tileX + 1) * ts,
        bottom: (door.tileY + 1) * ts,
      };
      for (const body of occupants) {
        if (rectsOverlap(hitboxRect(body.position, body.hitbox), doorRect)) {
          return { type: 'rejected', targetId: door.id, reason: 'door-blocked' };
        }
      }
    }
    this.doorOpen.set(door.id, open);
    setDoorOpen(this.grid, door, open);
    return { type: 'door-toggled', targetId: door.id, open };
  }
}
