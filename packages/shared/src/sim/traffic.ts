import { distance, type Vec2 } from '../math/vector';
import type { RoadPath } from '../world/roads';
import type { Reaction } from './throwing';

/**
 * Traffic: cars and scooters driving the map's asphalt roads, on the left as in India. They
 * turn at junctions, queue behind each other and stop for people walking in front of them —
 * but a vehicle at speed can't stop for a player who steps out in front of it: that's an
 * accident. The vehicle stops and honks, and waits for the player to get out of the way.
 * Deterministic for a seed; the server runs it, and the browser does offline.
 */
export const VEHICLE_KINDS = ['car', 'bike'] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

/** Car models (client), by variant. Scooters vary by colour instead. */
export const CAR_VARIANTS = 6;
export const BIKE_VARIANTS = 6;

interface VehicleSpec {
  /** Footprint (world px): along and across the road. */
  readonly length: number;
  readonly width: number;
  /** Cruising speed (px/s); each vehicle varies a little. */
  readonly speed: number;
}

export const TRAFFIC = {
  CAR: { length: 66, width: 32, speed: 150 } satisfies VehicleSpec,
  BIKE: { length: 34, width: 14, speed: 140 } satisfies VehicleSpec,
  ACCEL: 70,
  BRAKE: 360,
  /** One vehicle per this much road (px), up to MAX_VEHICLES. */
  PX_PER_VEHICLE: 1000,
  MAX_VEHICLES: 150,
  /** This share of the vehicles start near the area's spawn, where players arrive. */
  NEAR_SPAWN_SHARE: 0.4,
  NEAR_SPAWN_PX: 1800,
  /** Roads narrower than this are lanes and paths: no traffic. */
  MIN_ROAD_WIDTH: 32,
  /** Space kept to the vehicle in front (px). */
  GAP: 12,
  /** Below this speed (px/s) a vehicle can't hurt anyone: it stops for players instead. */
  HIT_MIN_SPEED: 35,
  STOP_AFTER_ACCIDENT_MS: 2500,
  /** A player isn't hit again this soon after an accident (ms). */
  IMMUNE_MS: 4500,
  /** People standing in the road: vehicles wait this long, then edge past (ms). */
  NPC_WAIT_MS: 2500,
  HONK_EVERY_MS: 1800,
  /** How long people lie / stagger after being hit (ms). */
  STUN_MS: { flinch: 500, stumble: 1400, fall: 3200 } satisfies Record<Reaction, number>,
} as const;

/** Fixed details of a vehicle (sent once). */
export interface VehicleProfile {
  readonly id: number;
  readonly kind: VehicleKind;
  readonly variant: number;
}

/** Where a vehicle is right now (world px; heading is a unit vector). */
export interface VehicleSnapshot {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly hx: number;
  readonly hy: number;
  readonly speed: number;
}

export type TrafficEvent =
  | {
      readonly type: 'accident';
      readonly vehicle: number;
      readonly player: string;
      readonly reaction: Reaction;
      readonly x: number;
      readonly y: number;
    }
  | { readonly type: 'honk'; readonly vehicle: number };

/** What traffic needs to know about a player. */
export interface TrafficPlayer {
  readonly id: string;
  readonly position: Vec2;
}

/** What traffic needs to know about a person on foot. */
export interface TrafficWalker {
  readonly position: Vec2;
  readonly present: boolean;
}

/** A player hit by a vehicle: the simulation knocks them down and pushes them aside. */
export interface Accident {
  readonly player: string;
  readonly reaction: Reaction;
  /** Unit direction to push them (out of the vehicle's way) and how far (px). */
  readonly push: Vec2;
  readonly pushPx: number;
}

// --- road graph ------------------------------------------------------------------------------

interface GraphNode {
  readonly x: number;
  readonly y: number;
  readonly edges: { to: number; length: number; width: number }[];
}

const SNAP_PX = 2.5;
const SPLIT_PX = 4;

/** Junctions and road segments of the drivable roads. */
export class RoadGraph {
  readonly nodes: GraphNode[] = [];
  /** Total length of all segments (each counted once). */
  readonly totalLength: number;
  private readonly segments: { a: number; b: number; width: number; length: number }[] = [];

  constructor(roads: readonly RoadPath[]) {
    const cells = new Map<string, number[]>();
    const nodeAt = (p: Vec2): number => {
      const cx = Math.floor(p.x / 8);
      const cy = Math.floor(p.y / 8);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const i of cells.get(`${String(cx + dx)},${String(cy + dy)}`) ?? []) {
            const n = this.nodes[i];
            if (n && Math.hypot(n.x - p.x, n.y - p.y) <= SNAP_PX) return i;
          }
        }
      }
      const index = this.nodes.length;
      this.nodes.push({ x: p.x, y: p.y, edges: [] });
      const key = `${String(cx)},${String(cy)}`;
      const list = cells.get(key) ?? [];
      list.push(index);
      cells.set(key, list);
      return index;
    };
    const seen = new Set<string>();
    for (const road of roads) {
      if (road.surface !== 'asphalt' || road.widthPx < TRAFFIC.MIN_ROAD_WIDTH) continue;
      let prev = nodeAt(road.points[0] ?? { x: 0, y: 0 });
      for (const point of road.points.slice(1)) {
        const next = nodeAt(point);
        const key =
          prev < next ? `${String(prev)}-${String(next)}` : `${String(next)}-${String(prev)}`;
        if (next !== prev && !seen.has(key)) {
          seen.add(key);
          this.addSegment(prev, next, road.widthPx);
        }
        prev = next;
      }
    }
    this.joinTees();
    let total = 0;
    for (const s of this.segments) {
      total += s.length;
      const a = this.nodes[s.a];
      const b = this.nodes[s.b];
      a?.edges.push({ to: s.b, length: s.length, width: s.width });
      b?.edges.push({ to: s.a, length: s.length, width: s.width });
    }
    this.totalLength = total;
  }

  /** Picks a segment (weighted by length) and a point along it, for spawning. */
  randomPlace(random: () => number): { from: number; to: number; s: number } | null {
    if (this.totalLength <= 0) return null;
    let left = random() * this.totalLength;
    for (const seg of this.segments) {
      if (left <= seg.length) {
        return random() < 0.5
          ? { from: seg.a, to: seg.b, s: left }
          : { from: seg.b, to: seg.a, s: seg.length - left };
      }
      left -= seg.length;
    }
    const last = this.segments[this.segments.length - 1];
    return last ? { from: last.a, to: last.b, s: 0 } : null;
  }

  private addSegment(a: number, b: number, width: number): void {
    const na = this.nodes[a];
    const nb = this.nodes[b];
    if (!na || !nb) return;
    this.segments.push({ a, b, width, length: distance(na, nb) });
  }

  /** A road ending against the side of another (a T-junction) joins it there. */
  private joinTees(): void {
    const degree = new Array<number>(this.nodes.length).fill(0);
    for (const s of this.segments) {
      degree[s.a] = (degree[s.a] ?? 0) + 1;
      degree[s.b] = (degree[s.b] ?? 0) + 1;
    }
    this.nodes.forEach((n, i) => {
      if (degree[i] !== 1) return;
      for (let k = 0; k < this.segments.length; k++) {
        const seg = this.segments[k];
        if (!seg || seg.a === i || seg.b === i) continue;
        const a = this.nodes[seg.a];
        const b = this.nodes[seg.b];
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        if (len2 < 1) continue;
        const t = ((n.x - a.x) * dx + (n.y - a.y) * dy) / len2;
        if (t <= 0 || t >= 1) continue;
        const px = a.x + dx * t;
        const py = a.y + dy * t;
        if (Math.hypot(px - n.x, py - n.y) > SPLIT_PX) continue;
        if (Math.hypot(px - a.x, py - a.y) < 3 || Math.hypot(px - b.x, py - b.y) < 3) continue;
        this.segments[k] = { a: seg.a, b: i, width: seg.width, length: distance(a, n) };
        this.segments.push({ a: i, b: seg.b, width: seg.width, length: distance(n, b) });
        degree[i] = 3;
        return;
      }
    });
  }
}

// --- vehicles --------------------------------------------------------------------------------

interface Vehicle {
  readonly id: number;
  readonly kind: VehicleKind;
  readonly variant: number;
  readonly spec: VehicleSpec;
  readonly cruise: number;
  from: number;
  to: number;
  /** Distance along the current segment (px). */
  s: number;
  segLength: number;
  lane: number;
  speed: number;
  x: number;
  y: number;
  hx: number;
  hy: number;
  stoppedUntil: number;
  waitingSince: number | null;
  ignoreWalkersUntil: number;
  nextHonk: number;
}

/** Small, fast, deterministic PRNG (mulberry32). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Keeps to the left: a quarter of the road's width off its centre line. */
const laneFor = (width: number, kind: VehicleKind): number =>
  Math.min(26, Math.max(6, width * (kind === 'bike' ? 0.32 : 0.24)));

export class TrafficSimulation {
  readonly graph: RoadGraph;
  readonly profiles: readonly VehicleProfile[];
  private readonly vehicles: Vehicle[] = [];
  private readonly random: () => number;
  private readonly immuneUntil = new Map<string, number>();
  private events: TrafficEvent[] = [];

  constructor(roads: readonly RoadPath[], seed = 1, busyAt?: Vec2) {
    this.graph = new RoadGraph(roads);
    this.random = mulberry32(seed * 7919 + 17);
    const count = Math.min(
      TRAFFIC.MAX_VEHICLES,
      Math.floor(this.graph.totalLength / TRAFFIC.PX_PER_VEHICLE),
    );
    const nearCount = busyAt ? Math.round(count * TRAFFIC.NEAR_SPAWN_SHARE) : 0;
    for (let id = 1; id <= count; id++) {
      let place = this.graph.randomPlace(this.random);
      // The streets around the spawn are the busy ones (a few tries; else anywhere).
      for (let tries = 0; busyAt && id <= nearCount && place && tries < 30; tries++) {
        const node = this.graph.nodes[place.from];
        if (node && distance(node, busyAt) < TRAFFIC.NEAR_SPAWN_PX) break;
        place = this.graph.randomPlace(this.random);
      }
      if (!place) break;
      const kind: VehicleKind = this.random() < 0.45 ? 'bike' : 'car';
      const spec = kind === 'bike' ? TRAFFIC.BIKE : TRAFFIC.CAR;
      const variant = Math.floor(this.random() * (kind === 'bike' ? BIKE_VARIANTS : CAR_VARIANTS));
      const from = this.graph.nodes[place.from];
      const to = this.graph.nodes[place.to];
      const edge = from?.edges.find((e) => e.to === place.to);
      if (!from || !to || !edge) continue;
      const v: Vehicle = {
        id,
        kind,
        variant,
        spec,
        cruise: spec.speed * (0.8 + this.random() * 0.35),
        from: place.from,
        to: place.to,
        s: place.s,
        segLength: edge.length,
        lane: laneFor(edge.width, kind),
        speed: 0,
        x: 0,
        y: 0,
        hx: 1,
        hy: 0,
        stoppedUntil: 0,
        waitingSince: null,
        ignoreWalkersUntil: 0,
        nextHonk: 0,
      };
      v.speed = v.cruise;
      this.place(v);
      this.vehicles.push(v);
    }
    this.profiles = this.vehicles.map(({ id, kind, variant }) => ({ id, kind, variant }));
  }

  /** Where every vehicle is now. */
  states(): readonly VehicleSnapshot[] {
    return this.vehicles;
  }

  /** One vehicle (ids start at 1, in order). */
  state(id: number): VehicleSnapshot | undefined {
    const v = this.vehicles[id - 1];
    return v?.id === id ? v : this.vehicles.find((u) => u.id === id);
  }

  /** Honks and accidents since the last call. */
  drainEvents(): TrafficEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /**
   * Drives every vehicle for `dt` seconds. Returns the players run into: the caller knocks
   * them down (it owns the players).
   */
  step(
    dt: number,
    nowMs: number,
    players: Iterable<TrafficPlayer>,
    walkers: readonly TrafficWalker[],
  ): Accident[] {
    const t = Math.min(Math.max(dt, 0), 0.25);
    if (t === 0 || this.vehicles.length === 0) return [];
    const people = [...players];
    const crowd = this.walkerGrid(walkers);
    for (const v of this.vehicles) {
      const target = this.targetSpeed(v, nowMs, people, crowd);
      v.speed =
        target > v.speed
          ? Math.min(target, v.speed + TRAFFIC.ACCEL * t)
          : Math.max(target, v.speed - TRAFFIC.BRAKE * t);
      this.advance(v, v.speed * t);
    }
    const accidents: Accident[] = [];
    for (const v of this.vehicles) {
      if (v.speed < TRAFFIC.HIT_MIN_SPEED) continue;
      for (const p of people) {
        if ((this.immuneUntil.get(p.id) ?? 0) > nowMs) continue;
        const { along, lateral } = this.local(v, p.position);
        if (Math.abs(along) > v.spec.length / 2 + 5 || Math.abs(lateral) > v.spec.width / 2 + 6) {
          continue;
        }
        const hard = v.kind === 'car' || v.speed > v.cruise * 0.6;
        const reaction: Reaction = hard ? 'fall' : 'stumble';
        // Out of the vehicle's way: to the side the player is on, and a little forward.
        const side = lateral >= 0 ? 1 : -1;
        const lx = v.hy * -side;
        const ly = v.hx * side;
        const px = lx + v.hx * 0.5;
        const py = ly + v.hy * 0.5;
        const len = Math.hypot(px, py) || 1;
        accidents.push({
          player: p.id,
          reaction,
          push: { x: px / len, y: py / len },
          pushPx: Math.max(14, v.spec.width / 2 + 12 - Math.abs(lateral)) + v.speed * 0.08,
        });
        this.immuneUntil.set(p.id, nowMs + TRAFFIC.IMMUNE_MS);
        this.events.push({
          type: 'accident',
          vehicle: v.id,
          player: p.id,
          reaction,
          x: Math.round(p.position.x),
          y: Math.round(p.position.y),
        });
        v.speed = 0;
        v.stoppedUntil = nowMs + TRAFFIC.STOP_AFTER_ACCIDENT_MS;
        this.honk(v, nowMs);
      }
    }
    for (const [id, until] of this.immuneUntil) if (until <= nowMs) this.immuneUntil.delete(id);
    return accidents;
  }

  /** How fast a vehicle wants to go: cruising, unless something is in front of it. */
  private targetSpeed(
    v: Vehicle,
    nowMs: number,
    players: readonly TrafficPlayer[],
    crowd: Map<string, Vec2[]>,
  ): number {
    if (nowMs < v.stoppedUntil) return 0;
    let target = v.cruise;
    const brakeDistance = (v.speed * v.speed) / (2 * TRAFFIC.BRAKE);
    const look = v.spec.length / 2 + TRAFFIC.GAP + brakeDistance + 8;

    // Queue behind the vehicle in front (same way, same lane).
    for (const u of this.vehicles) {
      if (u === v || v.hx * u.hx + v.hy * u.hy < 0.2) continue;
      const { along, lateral } = this.local(v, u);
      if (along <= 0 || along > look + u.spec.length / 2) continue;
      if (Math.abs(lateral) > (v.spec.width + u.spec.width) * 0.4) continue;
      const free = along - (v.spec.length + u.spec.length) / 2 - TRAFFIC.GAP;
      target = Math.min(target, free <= 0 ? 0 : u.speed + free * 1.5);
    }

    // Players: at speed it's too late (accidents happen); moving off, wait for them.
    if (v.speed < TRAFFIC.HIT_MIN_SPEED) {
      for (const p of players) {
        const { along, lateral } = this.local(v, p.position);
        if (along > -v.spec.length / 2 && along < v.spec.length / 2 + 22) {
          if (Math.abs(lateral) < v.spec.width / 2 + 10) {
            this.honk(v, nowMs);
            return 0;
          }
        }
      }
    }

    // People walking in the road: stop for them, but don't wait for ever.
    if (nowMs >= v.ignoreWalkersUntil) {
      const reach = v.spec.length / 2 + 18 + v.speed * 0.4;
      const ahead = { x: v.x + v.hx * reach * 0.5, y: v.y + v.hy * reach * 0.5 };
      let blocked = false;
      for (const w of this.nearbyWalkers(crowd, ahead)) {
        const { along, lateral } = this.local(v, w);
        if (along > 0 && along < reach && Math.abs(lateral) < v.spec.width / 2 + 6) {
          blocked = true;
          break;
        }
      }
      if (blocked) {
        v.waitingSince ??= nowMs;
        if (nowMs - v.waitingSince < TRAFFIC.NPC_WAIT_MS) return 0;
        v.ignoreWalkersUntil = nowMs + 3000;
        v.waitingSince = null;
      } else {
        v.waitingSince = null;
      }
    }
    return target;
  }

  private honk(v: Vehicle, nowMs: number): void {
    if (nowMs < v.nextHonk) return;
    v.nextHonk = nowMs + TRAFFIC.HONK_EVERY_MS;
    this.events.push({ type: 'honk', vehicle: v.id });
  }

  /** Position relative to a vehicle: along its heading, and to its right (+) or left (-). */
  private local(v: Vehicle, p: Vec2): { along: number; lateral: number } {
    const dx = p.x - v.x;
    const dy = p.y - v.y;
    return { along: dx * v.hx + dy * v.hy, lateral: -dx * v.hy + dy * v.hx };
  }

  private advance(v: Vehicle, by: number): void {
    let left = by;
    // A few junctions per step at most (segments are short where roads bend).
    for (let guard = 0; guard < 32 && left > 0; guard++) {
      const remaining = v.segLength - v.s;
      if (left < remaining) {
        v.s += left;
        break;
      }
      left -= remaining;
      this.nextSegment(v);
    }
    this.place(v);
  }

  /** At a junction: carry on (straight ahead more likely than turning); dead ends turn round. */
  private nextSegment(v: Vehicle): void {
    const at = this.graph.nodes[v.to];
    const from = this.graph.nodes[v.from];
    if (!at || !from) return;
    const inX = at.x - from.x;
    const inY = at.y - from.y;
    const inLen = Math.hypot(inX, inY) || 1;
    const options = at.edges.filter((e) => e.to !== v.from);
    let choice = options[0];
    if (options.length > 1) {
      const weights = options.map((e) => {
        const n = this.graph.nodes[e.to];
        if (!n) return 0;
        const ox = n.x - at.x;
        const oy = n.y - at.y;
        const cos = (inX * ox + inY * oy) / (inLen * (Math.hypot(ox, oy) || 1));
        return 1 + Math.max(0, cos) * 3;
      });
      let pick = this.random() * weights.reduce((a, b) => a + b, 0);
      for (let i = 0; i < options.length; i++) {
        pick -= weights[i] ?? 0;
        if (pick <= 0) {
          choice = options[i];
          break;
        }
      }
    }
    const edge = choice ?? at.edges.find((e) => e.to === v.from);
    if (!edge) return;
    v.from = v.to;
    v.to = edge.to;
    v.s = 0;
    v.segLength = edge.length;
    v.lane = laneFor(edge.width, v.kind);
  }

  private place(v: Vehicle): void {
    const a = this.graph.nodes[v.from];
    const b = this.graph.nodes[v.to];
    if (!a || !b) return;
    const len = v.segLength || 1;
    const hx = (b.x - a.x) / len;
    const hy = (b.y - a.y) / len;
    v.hx = hx;
    v.hy = hy;
    // Left of the direction of travel (y points down): (hy, -hx).
    v.x = a.x + hx * v.s + hy * v.lane;
    v.y = a.y + hy * v.s - hx * v.lane;
  }

  private walkerGrid(walkers: readonly TrafficWalker[]): Map<string, Vec2[]> {
    const grid = new Map<string, Vec2[]>();
    for (const w of walkers) {
      if (!w.present) continue;
      const key = `${String(Math.floor(w.position.x / 64))},${String(Math.floor(w.position.y / 64))}`;
      const list = grid.get(key);
      if (list) list.push(w.position);
      else grid.set(key, [w.position]);
    }
    return grid;
  }

  private *nearbyWalkers(grid: Map<string, Vec2[]>, at: Vec2): Generator<Vec2> {
    const cx = Math.floor(at.x / 64);
    const cy = Math.floor(at.y / 64);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        yield* grid.get(`${String(cx + dx)},${String(cy + dy)}`) ?? [];
      }
    }
  }
}
