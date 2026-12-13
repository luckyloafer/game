import { PLAYER } from '../constants/game';
import { distance, type Vec2 } from '../math/vector';
import { facingFromVector, moveWithCollision, type Direction } from '../movement/movement';
import { THROW, type Reaction } from '../sim/throwing';
import type { CollisionGrid } from '../world/CollisionGrid';
import { findNearestTile, standingPointInTile, tileOf } from '../world/reachability';
import type { NpcSpawn } from './npcSpawn';
import { findPath, walkableRegion, type Cell } from './pathfinding';
import { npcRole, type NpcActivity } from './roles';

/** What the simulation needs to know about the world. */
export interface NpcWorld {
  readonly grid: CollisionGrid;
  /** Decor tile id (0-based, not a gid) at a cell, or undefined. */
  readonly decorAt: (x: number, y: number) => number | undefined;
  /** Door cells: people never path through them, so they stay in (or out of) buildings. */
  readonly isDoor: (x: number, y: number) => boolean;
}

export const NPC_TUNING = {
  /** People further than this from the focus (the player) are frozen (simulation LOD). */
  ACTIVE_RADIUS_PX: 1600,
  /** They notice the player this close (px): turn to look, maybe greet. */
  NOTICE_PX: 72,
  GREET_PX: 110,
  /** A talk ends when the player walks this far away (px). */
  TALK_RANGE_PX: 96,
  /** They pause rather than walk through the player when this close (px). */
  YIELD_PX: 22,
  MAX_YIELD_S: 2,
  GREET_COOLDOWN_S: 25,
  SPEECH_S: 2.4,
  /** Path searches allowed per update, so a crowd waking up doesn't stall a frame. */
  PATHS_PER_UPDATE: 12,
} as const;

/** How far (tiles) someone whose spawn got covered by a prop looks for a new home tile. */
const HOME_SEARCH_TILES = 3;

/** What people shout when an apple hits them, by how hard. */
const HIT_LINES: Readonly<Record<Reaction, readonly string[]>> = {
  flinch: ['Hey!', 'Oi!', 'What was that?', 'Arey!'],
  stumble: ['Ouch! Who threw that?', 'Arey baba!', 'Watch it!', 'Not funny!'],
  fall: ['Aiyyo! I fell!', 'Ammaaa!', 'Oof! My back!', 'Help, I am down!'],
};

type Mode =
  | { readonly kind: 'idle'; readonly until: number }
  | {
      readonly kind: 'walk';
      readonly path: Cell[];
      step: number;
      yieldedFor: number;
      readonly then: Then;
    }
  | { readonly kind: 'work'; readonly until: number }
  | { readonly kind: 'talk' }
  | { readonly kind: 'hurt'; readonly until: number };

/** What happens on arrival. */
type Then = { readonly kind: 'idle' } | { readonly kind: 'work'; readonly facing: Direction };

interface WorkSpot extends Cell {
  readonly facing: Direction;
}

/** Deterministic PRNG (mulberry32) so a server can reproduce the same crowd. */
function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NEIGHBOURS: readonly (readonly [number, number, Direction])[] = [
  [0, -1, 'up'],
  [0, 1, 'down'],
  [-1, 0, 'left'],
  [1, 0, 'right'],
];

/** One simulated person. Read-only state for views; mutated only by NpcSimulation. */
export class NpcAgent {
  position: Vec2;
  facing: Direction = 'down';
  moving = false;
  /** Job being done right now (shown as a bubble), or null. */
  activity: NpcActivity | null = null;
  /** Something said out loud (shown as a speech bubble), or null. */
  speech: string | null = null;
  /** How many times the player has talked to them (drives dialogue). */
  talks = 0;
  /** False while they are away (e.g. gone home for the night); absent people are hidden. */
  present = true;
  /** Reacting to being hit by an apple (can't walk meanwhile), or null. */
  reaction: Reaction | null = null;

  /** @internal */ mode: Mode = { kind: 'idle', until: 0 };
  /** @internal */ region: Set<number> | null = null;
  /**
   * @internal Where their area is centred: the spawn, or the nearest open tile if a prop now
   * covers it.
   */
  home: Cell;
  /** @internal */ spots: WorkSpot[] = [];
  /** @internal */ speechUntil = 0;
  /** @internal */ lastGreet = -Infinity;
  /** @internal */ readonly random: () => number;

  constructor(
    readonly spawn: NpcSpawn,
    seed: number,
  ) {
    this.position = spawn.position;
    this.home = { x: spawn.tileX, y: spawn.tileY };
    this.random = rng(seed ^ Math.imul(spawn.id, 2654435761));
  }

  get id(): number {
    return this.spawn.id;
  }

  get isTalking(): boolean {
    return this.mode.kind === 'talk';
  }
}

/**
 * Daily life for the people of a map: residents moving between rooms, office workers at their
 * desks, cooks at the stove, vendors at their stalls, pedestrians strolling. Engine-agnostic and
 * deterministic (seeded), so the multiplayer server can run the same simulation.
 */
export class NpcSimulation {
  readonly agents: readonly NpcAgent[];
  private readonly byId = new Map<number, NpcAgent>();
  private time = 0;

  constructor(
    private readonly world: NpcWorld,
    spawns: readonly NpcSpawn[],
    seed = 1,
  ) {
    this.agents = spawns.map((s) => new NpcAgent(s, seed));
    for (const a of this.agents) {
      this.byId.set(a.id, a);
      // Stagger start times so a crowd doesn't move in lock-step.
      a.mode = { kind: 'idle', until: a.random() * 4 };
    }
  }

  get(id: number): NpcAgent | undefined {
    return this.byId.get(id);
  }

  /**
   * Re-plans everyone's walkable area, e.g. after props were placed or removed. Each person's home
   * becomes their spawn, or the nearest open tile if a prop covers it; anyone standing on a
   * now-blocked tile steps back home, so nobody is stuck inside a prop.
   */
  resetRegions(): void {
    const { grid, isDoor } = this.world;
    const open = (x: number, y: number) => !grid.isBlockedTile(x, y) && !isDoor(x, y);
    for (const a of this.agents) {
      a.region = null;
      const { tileX, tileY } = a.spawn;
      a.home = open(tileX, tileY)
        ? { x: tileX, y: tileY }
        : (findNearestTile({ x: tileX, y: tileY }, HOME_SEARCH_TILES, open) ?? {
            x: tileX,
            y: tileY,
          });
      const here = tileOf(a.position);
      if (grid.isBlockedTile(here.x, here.y)) {
        a.position = this.homePosition(a);
        a.moving = false;
        a.activity = null;
        a.mode = { kind: 'idle', until: this.time + a.random() * 2 };
      } else if (a.mode.kind === 'walk') {
        a.mode = { kind: 'idle', until: this.time + a.random() * 2 };
      }
    }
  }

  /** Decides who is out (time of day, festivals). People who leave go back home. */
  setPresence(isPresent: (spawn: NpcSpawn) => boolean): void {
    for (const a of this.agents) {
      const present = isPresent(a.spawn);
      if (present === a.present) continue;
      a.present = present;
      a.moving = false;
      a.activity = null;
      a.speech = null;
      a.position = this.homePosition(a);
      a.mode = { kind: 'idle', until: this.time + a.random() * 3 };
    }
  }

  private homePosition(a: NpcAgent): Vec2 {
    const { home, spawn } = a;
    return home.x === spawn.tileX && home.y === spawn.tileY
      ? spawn.position
      : standingPointInTile(home);
  }

  /**
   * Advances people near any player (simulation LOD). Each person reacts to the nearest player:
   * greeting them, turning to look, and stepping aside for them.
   */
  update(deltaSeconds: number, players: readonly Vec2[]): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.25);
    this.time += dt;
    let pathBudget: number = NPC_TUNING.PATHS_PER_UPDATE;
    for (const a of this.agents) {
      if (!a.present) continue;
      let nearest: Vec2 | undefined;
      let near = Infinity;
      for (const p of players) {
        const d = distance(a.position, p);
        if (d < near) {
          near = d;
          nearest = p;
        }
      }
      if (!nearest || near > NPC_TUNING.ACTIVE_RADIUS_PX) {
        a.moving = false;
        continue;
      }
      if (a.speech !== null && this.time >= a.speechUntil) a.speech = null;
      pathBudget -= this.step(a, dt, nearest, near, pathBudget > 0) ? 1 : 0;
    }
  }

  /** A player starts talking to someone: they stop and face the player. */
  startTalk(id: number, player: Vec2): NpcAgent | undefined {
    const a = this.byId.get(id);
    if (!a?.present) return undefined;
    a.mode = { kind: 'talk' };
    a.moving = false;
    a.activity = null;
    a.speech = null;
    a.facing = facingFromVector(
      { x: player.x - a.position.x, y: player.y - a.position.y },
      a.facing,
    );
    a.talks++;
    return a;
  }

  endTalk(id: number): void {
    const a = this.byId.get(id);
    if (a?.mode.kind === 'talk') a.mode = { kind: 'idle', until: this.time + 1 + a.random() * 2 };
  }

  /**
   * Someone was hit by an apple: pushed along `dir`, stunned for the reaction, and they say so.
   * Returns false when they can't be hit (away).
   */
  hit(id: number, dir: Vec2, reaction: Reaction): boolean {
    const a = this.byId.get(id);
    if (!a?.present) return false;
    const push = THROW.KNOCKBACK_PX[reaction];
    if (push > 0) {
      a.position = moveWithCollision(a.position, dir, push, 1, PLAYER.HITBOX, this.world.grid);
    }
    a.facing = facingFromVector({ x: -dir.x, y: -dir.y }, a.facing);
    a.moving = false;
    a.activity = null;
    a.reaction = reaction;
    a.mode = { kind: 'hurt', until: this.time + THROW.REACTION_MS[reaction] / 1000 };
    const lines = HIT_LINES[reaction];
    this.say(a, lines[Math.floor(a.random() * lines.length)] ?? 'Hey!');
    return true;
  }

  /** Returns true when a path search was spent. */
  private step(a: NpcAgent, dt: number, player: Vec2, near: number, canPlan: boolean): boolean {
    const mode = a.mode;

    if (mode.kind === 'hurt') {
      if (this.time < mode.until) return false;
      a.reaction = null;
      a.mode = { kind: 'idle', until: this.time + 0.5 + a.random() };
      return false;
    }

    if (mode.kind === 'talk') {
      // Everyone walked away: carry on.
      if (near > NPC_TUNING.TALK_RANGE_PX) this.endTalk(a.id);
      return false;
    }

    if (mode.kind === 'walk') {
      this.walk(a, mode, dt, player);
      return false;
    }

    // Standing still (idle or working): notice and greet the player.
    if (near <= NPC_TUNING.GREET_PX) this.notice(a, player, near);
    if (this.time < mode.until) return false;
    if (!canPlan) return false;
    this.chooseNext(a);
    return true;
  }

  private notice(a: NpcAgent, player: Vec2, near: number): void {
    if (this.time - a.lastGreet < NPC_TUNING.GREET_COOLDOWN_S) return;
    a.lastGreet = this.time;
    const role = npcRole(a.spawn.role);
    const calls = role.calls ?? [];
    if (near <= NPC_TUNING.NOTICE_PX || calls.length > 0) {
      if (a.mode.kind === 'idle' || a.spawn.behaviour === 'stand') {
        a.facing = facingFromVector(
          { x: player.x - a.position.x, y: player.y - a.position.y },
          a.facing,
        );
      }
      const call = calls[Math.floor(a.random() * calls.length)];
      if (call !== undefined && a.random() < 0.7) this.say(a, call);
      else if (a.random() < 0.35) this.say(a, a.random() < 0.5 ? 'Namaste!' : 'Hi!');
    }
  }

  private say(a: NpcAgent, text: string): void {
    a.speech = text;
    a.speechUntil = this.time + NPC_TUNING.SPEECH_S;
  }

  private ensureRegion(a: NpcAgent): Set<number> {
    if (a.region) return a.region;
    const { grid } = this.world;
    const { spawn, home } = a;
    const radius = spawn.behaviour === 'stand' ? Math.min(spawn.radius, 2) : spawn.radius;
    a.region = walkableRegion(grid, home, radius, (x, y) => this.world.isDoor(x, y));
    const workTiles = new Set<number>(npcRole(spawn.role).workTiles);
    const spots: WorkSpot[] = [];
    // Post-holders with no furniture (Santa, carol singers) work right where they stand.
    if (workTiles.size === 0 && spawn.behaviour === 'stand') {
      spots.push({ x: home.x, y: home.y, facing: 'down' });
    }
    if (workTiles.size > 0) {
      const w = grid.widthTiles;
      for (const i of a.region) {
        const x = i % w;
        const y = (i - x) / w;
        for (const [dx, dy, facing] of NEIGHBOURS) {
          const tile = this.world.decorAt(x + dx, y + dy);
          if (tile !== undefined && workTiles.has(tile)) {
            spots.push({ x, y, facing });
            break;
          }
        }
      }
    }
    a.spots = spots;
    return a.region;
  }

  private chooseNext(a: NpcAgent): void {
    const region = this.ensureRegion(a);
    const { spawn } = a;
    const r = a.random;
    a.activity = null;
    const w = this.world.grid.widthTiles;
    if (region.size === 0) {
      // Their home tile is walled in (e.g. props all around it): wait for it to clear.
      a.mode = { kind: 'idle', until: this.time + 5 + r() * 5 };
      return;
    }
    let here = tileOf(a.position);
    if (!region.has(here.y * w + here.x)) {
      // Displaced outside their area (blockers changed): step back home.
      a.position = this.homePosition(a);
      here = a.home;
    }

    if (spawn.behaviour === 'stand') {
      // Look around; sometimes do their job (serve, take cash) for a while.
      const spot = a.spots.find((s) => s.x === here.x && s.y === here.y);
      const activities = npcRole(spawn.role).activities;
      if (spot && r() < 0.6) {
        a.facing = spot.facing;
        a.activity = activities[Math.floor(r() * activities.length)] ?? null;
        a.mode = { kind: 'work', until: this.time + 4 + r() * 6 };
      } else {
        a.facing = (['down', 'left', 'right', 'down'] as const)[Math.floor(r() * 4)] ?? 'down';
        a.mode = { kind: 'idle', until: this.time + 3 + r() * 5 };
      }
      return;
    }

    if (spawn.behaviour === 'work' && a.spots.length > 0 && r() < 0.8) {
      const spot = a.spots[Math.floor(r() * a.spots.length)];
      if (spot) {
        const path = findPath(w, region, here, spot);
        if (path) {
          a.mode = {
            kind: 'walk',
            path,
            step: 0,
            yieldedFor: 0,
            then: { kind: 'work', facing: spot.facing },
          };
          return;
        }
      }
    }

    // Wander: a random cell of the region, not too far for a single trip.
    const cells = [...region];
    for (let attempt = 0; attempt < 4 && cells.length > 1; attempt++) {
      const i = cells[Math.floor(r() * cells.length)] ?? 0;
      const target = { x: i % w, y: Math.floor(i / w) };
      if (target.x === here.x && target.y === here.y) continue;
      const path = findPath(w, region, here, target, 3000);
      if (path && path.length > 0) {
        a.mode = { kind: 'walk', path, step: 0, yieldedFor: 0, then: { kind: 'idle' } };
        return;
      }
    }
    a.mode = { kind: 'idle', until: this.time + 2 + r() * 4 };
  }

  private walk(a: NpcAgent, mode: Extract<Mode, { kind: 'walk' }>, dt: number, player: Vec2): void {
    const cell = mode.path[mode.step];
    if (!cell) {
      this.arrive(a, mode.then);
      return;
    }
    const target = standingPointInTile(cell);
    const dx = target.x - a.position.x;
    const dy = target.y - a.position.y;
    const dist = Math.hypot(dx, dy);
    const speed = npcRole(a.spawn.role).speed;
    const stepLen = Math.min(dist, speed * dt);
    const next =
      dist === 0
        ? a.position
        : { x: a.position.x + (dx / dist) * stepLen, y: a.position.y + (dy / dist) * stepLen };

    // Polite: wait for the player to pass instead of walking through them. After waiting
    // MAX_YIELD_S they squeeze past, without stopping again until they are clear of the player.
    const blocked =
      distance(next, player) < NPC_TUNING.YIELD_PX &&
      distance(next, player) < distance(a.position, player);
    if (blocked && mode.yieldedFor < NPC_TUNING.MAX_YIELD_S) {
      mode.yieldedFor += dt;
      a.moving = false;
      return;
    }
    if (!blocked && distance(next, player) >= NPC_TUNING.YIELD_PX) mode.yieldedFor = 0;
    a.facing = facingFromVector({ x: dx, y: dy }, a.facing);
    a.position = next;
    a.moving = dist > 0;
    if (stepLen >= dist) mode.step++;
  }

  private arrive(a: NpcAgent, then: Then): void {
    a.moving = false;
    const r = a.random;
    const role = npcRole(a.spawn.role);
    if (then.kind === 'work') {
      a.facing = then.facing;
      a.activity = role.activities[Math.floor(r() * role.activities.length)] ?? null;
      a.mode = { kind: 'work', until: this.time + 6 + r() * 12 };
    } else {
      // Pedestrians sometimes stop to check their phone.
      a.activity =
        r() < 0.25 ? (role.activities[Math.floor(r() * role.activities.length)] ?? null) : null;
      a.mode = { kind: 'idle', until: this.time + 1.5 + r() * 4 };
    }
  }
}
