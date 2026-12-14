import { INTERACTION, MAX_DELTA_SECONDS, PLAYER, RIDE } from '../constants/game';
import {
  christmasInputFor,
  planChristmas,
  tileCentre,
  type ChristmasPlan,
} from '../festival/christmas';
import { planFestival, type FestivalPlan } from '../festival/festival';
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
  moveWithCollision,
  type Direction,
} from '../movement/movement';
import { frameDirection, NET, type InputFrame, type NpcProfile } from '../net/protocol';
import { npcDialogue, type KnownPlace } from '../npc/dialogue';
import { NPC_TUNING, NpcSimulation } from '../npc/NpcSimulation';
import { isNpcPresent } from '../npc/roles';
import type { CollisionGrid } from '../world/CollisionGrid';
import type { Environment } from '../world/environment';
import { placeTitle } from '../world/places';
import {
  impactOf,
  reactionFor,
  THROW,
  throwRange,
  throwSpeed,
  unit,
  type Projectile,
  type Reaction,
  type ThrowEvent,
  type ThrowTarget,
} from './throwing';
import { TRAFFIC, TrafficSimulation, type Accident, type TrafficEvent } from './traffic';
import {
  computeReachableTiles,
  hasLineOfSight,
  resolveTeleport,
  tileOf,
} from '../world/reachability';
import type { RoadPath } from '../world/roads';
import { createCollisionGrid, type WorldMapData } from '../world/worldMap';
import { SOCIAL } from '../social/social';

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
const toast = (text: string): ActionResult => ({ events: [{ type: 'toast', text }] });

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
  /** @internal */ lastThrowAt = -Infinity;
  /** Hit by an apple: can't move until this simulation time (ms). */
  stunnedUntil = 0;
  reaction: Reaction | null = null;
  /** On a scooter (driving it, or as the passenger). */
  riding = false;
  /** As a passenger: the player driving them (null otherwise). */
  driver: string | null = null;
  /** As a driver: the player on the back (null otherwise). */
  passenger: string | null = null;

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
export function stepPlayer(
  position: Vec2,
  keys: number,
  dtMs: number,
  grid: CollisionGrid,
  dir?: number,
  riding = false,
): Vec2 {
  const direction = frameDirection(keys, dir);
  if (dtMs <= 0 || (direction.x === 0 && direction.y === 0)) return position;
  const speed = riding ? PLAYER.RIDE_SPEED : PLAYER.SPEED;
  return moveWithCollision(position, direction, speed, dtMs / 1000, PLAYER.HITBOX, grid);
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
  readonly festival: FestivalPlan;
  /** Named places, for directions in dialogue (world px). */
  readonly places: readonly KnownPlace[];
  private readonly reachable: Uint8Array;
  private readonly players = new Map<string, WorldPlayer>();
  /** Person → the player talking to them. */
  private readonly talkPartner = new Map<number, string>();
  private readonly objects = new Map<number, Interactable>();
  private env: Environment;
  private decorOn = false;
  /** Simulation time (ms), advanced by tick. */
  private clockMs = 0;
  private projectiles: Projectile[] = [];
  private nextProjectileId = 1;
  private events: ThrowEvent[] = [];
  /** Ride requests waiting for an answer: passenger → the rider asked, and when. */
  private readonly rideRequests = new Map<string, { driver: string; at: number }>();
  /** Cars and scooters on the roads. */
  readonly traffic: TrafficSimulation;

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
    const festivalInput = christmasInputFor(map, roads, this.grid);
    const reserved = new Set<number>([
      ...this.christmas.blocked.map((t) => t.y * map.widthTiles + t.x),
      ...this.christmas.gifts.map((t) => t.y * map.widthTiles + t.x),
      ...this.christmas.npcs.map((n) => n.tileY * map.widthTiles + n.tileX),
      ...(this.christmas.cakeStall
        ? [this.christmas.cakeStall.y * map.widthTiles + this.christmas.cakeStall.x]
        : []),
    ]);
    this.festival = planFestival(
      {
        ...festivalInput,
        firstNpcId:
          Math.max(festivalInput.firstNpcId - 1, ...this.christmas.npcs.map((n) => n.id)) + 1,
      },
      roads,
      this.grid.tileSize,
      reserved,
    );
    // The festival is always on: its stalls block their tiles for good.
    for (const t of this.festival.blocked) this.grid.setDynamicBlocked(t.x, t.y, true);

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
      [...map.npcs, ...this.christmas.npcs, ...this.festival.npcs],
      seed,
    );
    this.env = environment;
    this.setDecor(environment.christmas);
    this.npcs.setPresence((spawn) => isNpcPresent(spawn.id, spawn.role, environment));
    this.traffic = new TrafficSimulation(roads, seed, map.spawn);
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
    this.dismount(id);
    for (const [passenger, request] of this.rideRequests) {
      if (passenger === id || request.driver === id) this.rideRequests.delete(passenger);
    }
    this.players.delete(id);
  }

  // --- scooters --------------------------------------------------------------------------------

  /**
   * Gets on a scooter (everyone has one), or off it. A passenger getting "off" hops off the
   * back; a driver getting off drops their passenger too.
   */
  setRiding(id: string, on: boolean): ActionResult {
    const p = this.players.get(id);
    if (!p) return NOTHING;
    if (p.driver !== null) {
      if (on) return NOTHING;
      this.dismount(id);
      return toast('You got off the scooter.');
    }
    if (on === p.riding) return NOTHING;
    if (on) {
      if (this.clockMs < p.stunnedUntil) return NOTHING;
      this.rideRequests.delete(id);
      p.riding = true;
      return toast('On your scooter: ride with the stick or WASD (R to get off)');
    }
    this.dismount(id);
    return toast('You got off your scooter.');
  }

  /** A player asks a nearby rider for a ride; the rider is asked to accept (see answerRide). */
  requestRide(id: string, driverId: string, nowMs: number): ActionResult & { asked: boolean } {
    const p = this.players.get(id);
    const d = this.players.get(driverId);
    const no = (text: string) => ({ ...toast(text), asked: false });
    if (!p || !d || id === driverId) return { ...NOTHING, asked: false };
    if (p.riding || p.driver !== null) return no('You are already on a scooter.');
    if (!d.riding || d.driver !== null) return no(`${d.name} isn't riding a scooter.`);
    if (d.passenger !== null) return no(`${d.name} already has someone on the back.`);
    if (distance(p.position, d.position) > RIDE.REQUEST_RANGE_PX + NET.RANGE_SLACK_PX) {
      return no(`Get closer to ${d.name} first.`);
    }
    const pending = this.rideRequests.get(id);
    if (pending?.driver === driverId && nowMs - pending.at < RIDE.REQUEST_TTL_MS) {
      return no(`Waiting for ${d.name} to answer…`);
    }
    this.rideRequests.set(id, { driver: driverId, at: nowMs });
    return { ...toast(`Asked ${d.name} for a ride…`), asked: true };
  }

  /**
   * The rider answers a request. Accepting puts the passenger on the back: from then on they
   * go wherever the rider goes (until either of them gets off, or they are knocked off).
   */
  answerRide(
    driverId: string,
    passengerId: string,
    accept: boolean,
    nowMs: number,
  ): { driver: ActionResult; passenger: ActionResult } {
    const d = this.players.get(driverId);
    const p = this.players.get(passengerId);
    const request = this.rideRequests.get(passengerId);
    const none = { driver: NOTHING, passenger: NOTHING };
    if (!d || !p || request?.driver !== driverId) return none;
    this.rideRequests.delete(passengerId);
    if (nowMs - request.at > RIDE.REQUEST_TTL_MS) {
      return { driver: toast(`${p.name}'s request has expired.`), passenger: NOTHING };
    }
    if (!accept) {
      return {
        driver: NOTHING,
        passenger: toast(`${d.name} can't give you a ride right now.`),
      };
    }
    const ok =
      d.riding &&
      d.driver === null &&
      d.passenger === null &&
      !p.riding &&
      p.driver === null &&
      distance(p.position, d.position) <= RIDE.REQUEST_RANGE_PX * 2 + NET.RANGE_SLACK_PX;
    if (!ok) return { driver: toast(`You can't take ${p.name} now.`), passenger: NOTHING };
    this.endTalk(passengerId);
    p.riding = true;
    p.driver = driverId;
    d.passenger = passengerId;
    p.position = d.position;
    p.facing = d.facing;
    p.moving = d.moving;
    return {
      driver: toast(`${p.name} hopped on the back. Off you go!`),
      passenger: toast(`You're riding with ${d.name} (R to get off)`),
    };
  }

  /** Who asked whom for a ride (pending requests), for the server to show to the rider. */
  rideRequest(passengerId: string): string | null {
    return this.rideRequests.get(passengerId)?.driver ?? null;
  }

  /** Off the scooter: a driver drops their passenger beside them. */
  private dismount(id: string): void {
    const p = this.players.get(id);
    if (!p) return;
    if (p.driver !== null) {
      const d = this.players.get(p.driver);
      if (d?.passenger === id) d.passenger = null;
      p.driver = null;
      p.riding = false;
      p.moving = false;
      // Step off to the side (wherever there is room).
      p.position = moveWithCollision(p.position, { x: 1, y: 0.4 }, 18, 1, p.hitbox, this.grid);
      return;
    }
    if (p.passenger !== null) this.dismount(p.passenger);
    p.riding = false;
  }

  /** Passengers sit on the back: they go where their rider goes. */
  private carryPassengers(): void {
    for (const p of this.players.values()) {
      if (p.driver === null) continue;
      const d = this.players.get(p.driver);
      if (!d?.riding || d.passenger !== p.id) {
        this.dismount(p.id);
        continue;
      }
      p.position = d.position;
      p.facing = d.facing;
      p.moving = d.moving;
    }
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
      // Knocked about by an apple: frames still count (so prediction stays in step) but nobody moves.
      if (this.clockMs < p.stunnedUntil) {
        p.moving = false;
        continue;
      }
      if (p.reaction !== null) p.reaction = null;
      // On the back of someone's scooter: they steer.
      if (p.driver !== null) continue;
      const direction = frameDirection(frame.keys, frame.dir);
      p.moving = direction.x !== 0 || direction.y !== 0;
      p.facing = facingFromVector(direction, p.facing);
      const dt = Math.min(frame.dt, p.budgetMs);
      if (dt <= 0 || !p.moving) continue;
      p.budgetMs -= dt;
      p.position = stepPlayer(p.position, frame.keys, dt, this.grid, frame.dir, p.riding);
    }
    this.carryPassengers();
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

  /**
   * Hands one item from one player to another standing next to them. Both see what happened
   * (and their new inventories).
   */
  giveItem(
    fromId: string,
    toId: string,
    item: ItemId,
  ): { readonly giver: ActionResult; readonly receiver: ActionResult } {
    const from = this.players.get(fromId);
    const to = this.players.get(toId);
    if (!from || !to || from === to) return { giver: NOTHING, receiver: NOTHING };
    const name = ITEMS[item].name.toLowerCase();
    if (distance(from.position, to.position) > SOCIAL.GIFT_RANGE_PX) {
      return { giver: toast(`Get closer to ${to.name} to give them a gift.`), receiver: NOTHING };
    }
    if (from.inventory.get(item) < 1) {
      return { giver: toast(`You have no ${name} to give.`), receiver: NOTHING };
    }
    if (!to.inventory.canAdd(item, 1)) {
      return { giver: toast(`${to.name} can't carry any more.`), receiver: NOTHING };
    }
    from.inventory.remove(item, 1);
    to.inventory.add(item, 1);
    return {
      giver: {
        events: [
          { type: 'toast', text: `🎁 You gave ${to.name} a ${name}.` },
          { type: 'inventory', items: from.inventory.snapshot() },
        ],
      },
      receiver: {
        events: [
          { type: 'toast', text: `🎁 ${from.name} gave you a ${name}!` },
          { type: 'inventory', items: to.inventory.snapshot() },
        ],
      },
    };
  }

  /** Whether two players are close enough for a thumbs-up or a gift. */
  areClose(aId: string, bId: string): boolean {
    const a = this.players.get(aId);
    const b = this.players.get(bId);
    return !!a && !!b && distance(a.position, b.position) <= SOCIAL.GIFT_RANGE_PX;
  }

  /** Puts a newly joined player next to a friend (by name), when that friend is here. */
  spawnNear(id: string, friendName: string): boolean {
    const p = this.players.get(id);
    if (!p) return false;
    const key = friendName.toLowerCase();
    const friend = [...this.players.values()].find((o) => o !== p && o.name.toLowerCase() === key);
    if (!friend) return false;
    const destination = resolveTeleport(this.grid, this.reachable, {
      x: friend.position.x + 28,
      y: friend.position.y + 8,
    });
    if (!destination) return false;
    p.position = destination;
    return true;
  }

  /** Moves a player as close as possible to a point they can walk to (map/minimap clicks). */
  teleport(id: string, target: Vec2, nowMs: number): ActionResult {
    const p = this.players.get(id);
    if (!p || p.talkingTo !== null) return NOTHING;
    if (nowMs - p.lastTeleportAt < NET.TELEPORT_COOLDOWN_MS) return NOTHING;
    const destination = resolveTeleport(this.grid, this.reachable, target);
    if (!destination) return { events: [{ type: 'toast', text: "You can't get there." }] };
    p.lastTeleportAt = nowMs;
    this.dismount(id);
    p.position = destination;
    p.moving = false;
    return { events: [{ type: 'toast', text: 'Teleported' }] };
  }

  /**
   * Throws an apple (apples are unlimited) along `direction` with power 0..1. Rate-limited per
   * player; the apple then flies with every tick until it hits someone, a wall, or the ground.
   */
  throwApple(id: string, direction: Vec2, power: number, nowMs: number): ActionResult {
    const p = this.players.get(id);
    if (!p || p.talkingTo !== null || this.clockMs < p.stunnedUntil) return NOTHING;
    if (nowMs - p.lastThrowAt < THROW.COOLDOWN_MS) return NOTHING;
    if (this.projectiles.length >= THROW.MAX_IN_FLIGHT) return NOTHING;
    const dir = unit(direction.x, direction.y);
    if (!dir || !Number.isFinite(power)) return NOTHING;
    p.lastThrowAt = nowMs;
    const strength = Math.min(1, Math.max(0, power));
    const projectile: Projectile = {
      id: this.nextProjectileId++,
      by: id,
      power: strength,
      dx: dir.x,
      dy: dir.y,
      speed: throwSpeed(strength),
      range: throwRange(strength),
      position: { x: p.position.x + dir.x * 8, y: p.position.y - THROW.BODY_OFFSET + dir.y * 8 },
      travelled: 0,
    };
    p.facing = facingFromVector(dir, p.facing);
    this.projectiles.push(projectile);
    this.events.push({
      type: 'thrown',
      id: projectile.id,
      by: id,
      x: projectile.position.x,
      y: projectile.position.y,
      dx: dir.x,
      dy: dir.y,
      speed: projectile.speed,
      range: projectile.range,
    });
    return NOTHING;
  }

  /** Apple events since the last call (everyone in the area should see them). */
  drainEvents(): ThrowEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Advances daily life around the players. */
  tick(deltaSeconds: number): void {
    this.clockMs += Math.max(0, deltaSeconds) * 1000;
    this.stepProjectiles(Math.min(Math.max(deltaSeconds, 0), 0.25));
    // Back on their feet when the stun ends (whether or not they are pressing anything: the
    // client holds input back while it sees them knocked down, so waiting for input would
    // leave them lying there for good).
    for (const p of this.players.values()) {
      if (p.reaction !== null && this.clockMs >= p.stunnedUntil) p.reaction = null;
    }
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
    this.carryPassengers();
    const accidents = this.traffic.step(
      deltaSeconds,
      this.clockMs,
      this.players.values(),
      this.npcs.agents,
    );
    for (const accident of accidents) this.runOver(accident);
  }

  /** Honks and accidents since the last call (everyone in the area should see them). */
  drainTrafficEvents(): TrafficEvent[] {
    return this.traffic.drainEvents();
  }

  /** A vehicle ran into a player: knocked aside and down for a few seconds. */
  private runOver(accident: Accident): void {
    const p = this.players.get(accident.player);
    if (!p) return;
    p.position = moveWithCollision(
      p.position,
      accident.push,
      accident.pushPx / MAX_DELTA_SECONDS,
      MAX_DELTA_SECONDS,
      p.hitbox,
      this.grid,
    );
    p.stunnedUntil = this.clockMs + TRAFFIC.STUN_MS[accident.reaction];
    p.reaction = accident.reaction;
    // Knocked off the scooter (and the passenger with it).
    if (p.riding) this.dismount(p.driver ?? p.id);
    p.moving = false;
    this.endTalk(p.id);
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

  private stepProjectiles(dt: number): void {
    if (this.projectiles.length === 0) return;
    const flying: Projectile[] = [];
    for (const a of this.projectiles) {
      let distanceLeft = Math.min(a.speed * dt, a.range - a.travelled);
      let done = false;
      while (distanceLeft > 0 && !done) {
        const step = Math.min(THROW.STEP_PX, distanceLeft);
        distanceLeft -= step;
        a.travelled += step;
        a.position = { x: a.position.x + a.dx * step, y: a.position.y + a.dy * step };
        done = this.hitSomeone(a) || this.hitWall(a);
      }
      if (done) continue;
      if (a.travelled >= a.range - 1e-6) {
        this.events.push({
          type: 'landed',
          id: a.id,
          x: a.position.x,
          y: a.position.y + THROW.BODY_OFFSET,
        });
        continue;
      }
      flying.push(a);
    }
    this.projectiles = flying;
  }

  private hitWall(a: Projectile): boolean {
    const t = tileOf({ x: a.position.x, y: a.position.y + THROW.BODY_OFFSET });
    if (!this.grid.isBlockedTile(t.x, t.y)) return false;
    this.events.push({
      type: 'landed',
      id: a.id,
      x: a.position.x,
      y: a.position.y + THROW.BODY_OFFSET,
    });
    return true;
  }

  private hitSomeone(a: Projectile): boolean {
    const r2 = THROW.HIT_RADIUS * THROW.HIT_RADIUS;
    const near = (pos: Vec2) => {
      const dx = pos.x - a.position.x;
      const dy = pos.y - THROW.BODY_OFFSET - a.position.y;
      return dx * dx + dy * dy <= r2;
    };
    const impact = impactOf(a.power, a.travelled, a.range);
    const reaction = reactionFor(impact);
    const dir = { x: a.dx, y: a.dy };
    for (const p of this.players.values()) {
      if (p.id === a.by || !near(p.position)) continue;
      // Nobody hits the person sharing their scooter.
      if (p.driver === a.by || p.passenger === a.by) continue;
      const push = THROW.KNOCKBACK_PX[reaction];
      if (push > 0) p.position = moveWithCollision(p.position, dir, push, 1, p.hitbox, this.grid);
      p.stunnedUntil = this.clockMs + THROW.REACTION_MS[reaction];
      p.reaction = reaction;
      p.moving = false;
      // A hard hit knocks a rider off the scooter (and the passenger with it).
      if (reaction === 'fall' && p.riding) this.dismount(p.driver ?? p.id);
      this.endTalk(p.id);
      this.pushHit(a, { kind: 'player', id: p.id }, reaction, impact, p.position);
      return true;
    }
    for (const agent of this.npcs.agents) {
      if (!agent.present || !near(agent.position)) continue;
      const partner = this.talkPartner.get(agent.id);
      if (partner !== undefined) this.endTalk(partner);
      if (!this.npcs.hit(agent.id, dir, reaction)) continue;
      this.pushHit(a, { kind: 'npc', id: agent.id }, reaction, impact, agent.position);
      return true;
    }
    return false;
  }

  private pushHit(
    a: Projectile,
    target: ThrowTarget,
    reaction: Reaction,
    impact: number,
    at: Vec2,
  ): void {
    this.events.push({
      type: 'hit',
      id: a.id,
      target,
      reaction,
      impact: Math.round(impact * 100) / 100,
      x: at.x,
      y: at.y,
      dx: a.dx,
      dy: a.dy,
    });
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
