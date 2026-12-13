import { INTERACTION, PLAYER } from '../constants/game';
import {
  christmasInputFor,
  planChristmas,
  tileCentre,
  type ChristmasPlan,
} from '../festival/christmas';
import {
  WorldInteractions,
  type Body,
  type InteractionOutcome,
} from '../interaction/WorldInteractions';
import type { Interactable } from '../interaction/interactables';
import { Inventory } from '../items/Inventory';
import { ITEMS, type ItemId } from '../items/items';
import { distance, type Vec2 } from '../math/vector';
import {
  facingFromVector,
  hitboxRect,
  inputToDirection,
  moveWithCollision,
  type Direction,
} from '../movement/movement';
import { decodeKeys, NET, type InputFrame, type NpcProfile } from '../net/protocol';
import { npcDialogue, type KnownPlace } from '../npc/dialogue';
import { NPC_TUNING, NpcSimulation } from '../npc/NpcSimulation';
import { isNpcPresent } from '../npc/roles';
import type { CollisionGrid } from '../world/CollisionGrid';
import type { Environment } from '../world/environment';
import { placeTitle } from '../world/places';
import {
  computeReachableTiles,
  hasLineOfSight,
  resolveTeleport,
  tileOf,
} from '../world/reachability';
import type { RoadPath } from '../world/roads';
import { createCollisionGrid, type WorldMapData } from '../world/worldMap';

/** A parsed, validated map: everything the simulation needs. */
export interface WorldContent {
  readonly map: WorldMapData;
  readonly roads: readonly RoadPath[];
}

/** Something only one player sees (a dialog, a toast, their inventory). */
export type PlayerEvent =
  | { readonly type: 'dialog'; readonly title: string | null; readonly text: string }
  | { readonly type: 'toast'; readonly text: string }
  | { readonly type: 'inventory'; readonly items: Partial<Record<ItemId, number>> };

/** A change everyone in the area sees. */
export type WorldChange =
  | { readonly type: 'door'; readonly id: number; readonly open: boolean }
  | { readonly type: 'collected'; readonly id: number };

export interface ActionResult {
  readonly events: readonly PlayerEvent[];
  readonly change?: WorldChange;
}

const NOTHING: ActionResult = { events: [] };

/** One connected player, as the simulation sees them. */
export class WorldPlayer implements Body {
  readonly hitbox = PLAYER.HITBOX;
  readonly inventory = new Inventory();
  position: Vec2;
  facing: Direction = 'down';
  moving = false;
  /** Last input frame applied (0 = none yet; clients start at 1). */
  seq = 0;
  /** Person they are talking to, if any. */
  talkingTo: number | null = null;
  /** @internal People who already gave them a present. */
  readonly giftsFrom = new Set<number>();
  /** @internal Movement time they may still use (ms), refilled by real time. */
  budgetMs: number = NET.INITIAL_MOVE_BUDGET_MS;
  /** @internal */ budgetAt: number;
  /** @internal */ lastTeleportAt = -Infinity;

  constructor(
    readonly id: string,
    readonly name: string,
    spawn: Vec2,
    nowMs: number,
  ) {
    this.position = spawn;
    this.budgetAt = nowMs;
  }
}

/**
 * One input frame of player movement: the same function runs on the server (authority) and in
 * the browser (prediction), so both arrive at bit-identical positions.
 */
export function stepPlayer(position: Vec2, keys: number, dtMs: number, grid: CollisionGrid): Vec2 {
  const direction = inputToDirection(decodeKeys(keys));
  if (dtMs <= 0 || (direction.x === 0 && direction.y === 0)) return position;
  return moveWithCollision(position, direction, PLAYER.SPEED, dtMs / 1000, PLAYER.HITBOX, grid);
}

/** Dialog title for a sign; the body drops a first line that just repeats the title. */
export function signDialog(
  target: Interactable | undefined,
  text: string,
): { title: string | null; text: string } {
  const title = target?.place ? placeTitle(target.place) : null;
  const [first, ...rest] = text.split('\n');
  return title !== null && first === title
    ? { title, text: rest.join('\n').trim() }
    : { title, text };
}

/**
 * The authoritative world of one area: collision, doors, items, inventories, people, the
 * Christmas celebration and every player's movement. Engine-agnostic and deterministic: the
 * server runs it for online play, and the browser runs the very same code offline (maps being
 * play-tested in the editor).
 *
 * Never trusts its callers' claims: movement is re-simulated from inputs and charged against
 * real time, and every action is range- and state-checked here.
 */
export class WorldSimulation {
  readonly grid: CollisionGrid;
  readonly interactions: WorldInteractions;
  readonly npcs: NpcSimulation;
  readonly christmas: ChristmasPlan;
  /** Named places, for directions in dialogue (world px). */
  readonly places: readonly KnownPlace[];
  private readonly reachable: Uint8Array;
  private readonly players = new Map<string, WorldPlayer>();
  /** Person → the player talking to them. */
  private readonly talkPartner = new Map<number, string>();
  private readonly objects = new Map<number, Interactable>();
  private env: Environment;
  private decorOn = false;

  constructor(
    readonly content: WorldContent,
    environment: Environment,
    seed = 1,
  ) {
    const { map, roads } = content;
    this.grid = createCollisionGrid(map);
    this.interactions = new WorldInteractions(map, this.grid);
    for (const it of map.interactables) this.objects.set(it.id, it);
    this.reachable = computeReachableTiles(this.grid, tileOf(map.spawn));
    this.places = map.interactables.flatMap((it) =>
      it.place && it.place.category !== 'house'
        ? [{ x: it.position.x, y: it.position.y, ...it.place }]
        : [],
    );
    this.christmas = planChristmas(christmasInputFor(map, roads, this.grid));

    const { widthTiles: w, heightTiles: h } = map;
    const doors = new Set(
      map.interactables.flatMap((it) => (it.kind === 'door' ? [it.tileY * w + it.tileX] : [])),
    );
    this.npcs = new NpcSimulation(
      {
        grid: this.grid,
        decorAt: (x, y) => {
          if (x < 0 || y < 0 || x >= w || y >= h) return undefined;
          const tile = map.decor[y * w + x] ?? -1;
          return tile < 0 ? undefined : tile;
        },
        isDoor: (x, y) => doors.has(y * w + x),
      },
      [...map.npcs, ...this.christmas.npcs],
      seed,
    );
    this.env = environment;
    this.setDecor(environment.christmas);
    this.npcs.setPresence((spawn) => isNpcPresent(spawn.id, spawn.role, environment));
  }

  get environment(): Environment {
    return this.env;
  }

  get spawn(): Vec2 {
    return this.content.map.spawn;
  }

  /** Fixed details of everyone in the area (their live state changes every tick). */
  npcProfiles(): NpcProfile[] {
    return this.npcs.agents.map(({ spawn }) => ({
      id: spawn.id,
      name: spawn.name,
      look: spawn.look,
      role: spawn.role,
      ...(spawn.place ? { place: spawn.place } : {}),
    }));
  }

  player(id: string): WorldPlayer | undefined {
    return this.players.get(id);
  }

  allPlayers(): IterableIterator<WorldPlayer> {
    return this.players.values();
  }

  get playerCount(): number {
    return this.players.size;
  }

  addPlayer(id: string, name: string, nowMs: number): WorldPlayer {
    if (this.players.has(id)) throw new Error(`Player ${id} already joined`);
    const player = new WorldPlayer(id, name, this.spawn, nowMs);
    this.players.set(id, player);
    return player;
  }

  removePlayer(id: string): void {
    this.endTalk(id);
    this.players.delete(id);
  }

  /**
   * Applies a batch of movement frames. Frames must have increasing sequence numbers (older or
   * repeated ones are ignored), and their total time can't exceed the real time that passed.
   */
  applyInputs(id: string, frames: readonly InputFrame[], nowMs: number): void {
    const p = this.players.get(id);
    if (!p) return;
    const elapsed = Math.max(0, nowMs - p.budgetAt);
    p.budgetMs = Math.min(NET.MAX_MOVE_BUDGET_MS, p.budgetMs + elapsed);
    p.budgetAt = nowMs;
    for (const frame of frames) {
      if (frame.seq <= p.seq) continue;
      p.seq = frame.seq;
      const direction = inputToDirection(decodeKeys(frame.keys));
      p.moving = direction.x !== 0 || direction.y !== 0;
      p.facing = facingFromVector(direction, p.facing);
      const dt = Math.min(frame.dt, p.budgetMs);
      if (dt <= 0 || !p.moving) continue;
      p.budgetMs -= dt;
      p.position = stepPlayer(p.position, frame.keys, dt, this.grid);
    }
  }

  /** Uses a door, item or sign. */
  interact(id: string, targetId: number): ActionResult {
    const p = this.players.get(id);
    if (!p || p.talkingTo !== null) return NOTHING;
    const outcome = this.interactions.interact(p, targetId, p.inventory, this.players.values());
    return this.resultOf(p, outcome);
  }

  /** Starts a conversation: they stop, face the player and answer; some hand out presents. */
  talk(id: string, npcId: number): ActionResult {
    const p = this.players.get(id);
    const agent = this.npcs.get(npcId);
    if (!p || !agent?.present) return NOTHING;
    if (
      distance(p.position, agent.position) > INTERACTION.RANGE + NET.RANGE_SLACK_PX ||
      !hasLineOfSight(this.grid, p.position, agent.position)
    ) {
      return NOTHING;
    }
    const partner = this.talkPartner.get(npcId);
    if (partner !== undefined && partner !== id && agent.isTalking) {
      return {
        events: [{ type: 'toast', text: `${agent.spawn.name} is talking to someone else.` }],
      };
    }
    this.endTalk(id);
    this.npcs.startTalk(npcId, p.position);
    this.talkPartner.set(npcId, id);
    p.talkingTo = npcId;
    p.moving = false;

    const tree = this.christmas.tree;
    const dialog = npcDialogue(agent.spawn, agent.talks, agent.position, this.places, {
      christmas: this.env.christmas,
      celebration: tree ? tileCentre(tree) : null,
    });
    const events: PlayerEvent[] = [{ type: 'dialog', ...dialog }];
    // Santa hands out a gift and the cake seller a slice of plum cake (once per player).
    const role = agent.spawn.role;
    const present = role === 'santa' ? 'gift' : role === 'cake-vendor' ? 'cake' : null;
    if (present && !p.giftsFrom.has(npcId) && p.inventory.add(present, 1)) {
      p.giftsFrom.add(npcId);
      events.push(
        { type: 'inventory', items: p.inventory.snapshot() },
        { type: 'toast', text: `+1 ${ITEMS[present].name}` },
      );
    }
    return { events };
  }

  endTalk(id: string): void {
    const p = this.players.get(id);
    if (!p || p.talkingTo === null) return;
    const npcId = p.talkingTo;
    p.talkingTo = null;
    if (this.talkPartner.get(npcId) === id) {
      this.talkPartner.delete(npcId);
      this.npcs.endTalk(npcId);
    }
  }

  /** Moves a player as close as possible to a point they can walk to (map/minimap clicks). */
  teleport(id: string, target: Vec2, nowMs: number): ActionResult {
    const p = this.players.get(id);
    if (!p || p.talkingTo !== null) return NOTHING;
    if (nowMs - p.lastTeleportAt < NET.TELEPORT_COOLDOWN_MS) return NOTHING;
    const destination = resolveTeleport(this.grid, this.reachable, target);
    if (!destination) return { events: [{ type: 'toast', text: "You can't get there." }] };
    p.lastTeleportAt = nowMs;
    p.position = destination;
    p.moving = false;
    return { events: [{ type: 'toast', text: 'Teleported' }] };
  }

  /** Advances daily life around the players. */
  tick(deltaSeconds: number): void {
    for (const p of this.players.values()) {
      if (p.talkingTo === null) continue;
      const agent = this.npcs.get(p.talkingTo);
      if (
        !agent?.present ||
        distance(p.position, agent.position) > NPC_TUNING.TALK_RANGE_PX ||
        this.talkPartner.get(p.talkingTo) !== p.id
      ) {
        this.endTalk(p.id);
      }
    }
    const positions: Vec2[] = [];
    for (const p of this.players.values()) positions.push(p.position);
    this.npcs.update(deltaSeconds, positions);
  }

  /** Time of day and festivals: lighting is the clients' business, who is out is ours. */
  setEnvironment(env: Environment): void {
    if (env.christmas !== this.env.christmas) this.setDecor(env.christmas);
    this.env = env;
    this.npcs.setPresence((spawn) => isNpcPresent(spawn.id, spawn.role, env));
    for (const p of this.players.values()) {
      if (p.talkingTo !== null && !this.npcs.get(p.talkingTo)?.present) this.endTalk(p.id);
    }
  }

  private setDecor(on: boolean): void {
    if (on === this.decorOn) return;
    this.decorOn = on;
    for (const t of this.christmas.blocked) this.grid.setDynamicBlocked(t.x, t.y, on);
    this.npcs.resetRegions();
    // Never leave anyone inside the tree or stall that just appeared.
    for (const p of this.players.values()) {
      if (!this.grid.isRectBlocked(hitboxRect(p.position, p.hitbox))) continue;
      const spot = resolveTeleport(this.grid, this.reachable, p.position);
      if (spot) p.position = spot;
    }
  }

  private resultOf(p: WorldPlayer, outcome: InteractionOutcome): ActionResult {
    switch (outcome.type) {
      case 'sign-read':
        return {
          events: [
            { type: 'dialog', ...signDialog(this.objects.get(outcome.targetId), outcome.text) },
          ],
        };
      case 'door-toggled':
        return { events: [], change: { type: 'door', id: outcome.targetId, open: outcome.open } };
      case 'item-collected':
        return {
          events: [
            { type: 'inventory', items: p.inventory.snapshot() },
            { type: 'toast', text: `+${outcome.quantity} ${ITEMS[outcome.itemId].name}` },
          ],
          change: { type: 'collected', id: outcome.targetId },
        };
      case 'rejected':
        if (outcome.reason === 'door-blocked') {
          return { events: [{ type: 'toast', text: 'Something is in the way.' }] };
        }
        if (outcome.reason === 'inventory-full') {
          return { events: [{ type: 'toast', text: "You can't carry any more." }] };
        }
        return NOTHING;
    }
  }
}
