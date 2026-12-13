import { looksFor } from '../npc/looks';
import type { NpcSpawn } from '../npc/npcSpawn';
import { npcRole, type NpcRole } from '../npc/roles';
import { standingPointInTile, type TilePoint } from '../world/reachability';
import type { RoadPath } from '../world/roads';
import type { ChristmasInput } from './christmas';

/** Roadside stalls and carts of the street festival. */
export const STALL_KINDS = [
  'idli',
  'dosa',
  'chai',
  'pani-puri',
  'toys',
  'balloons',
  'flowers',
  'sugarcane',
  'bangles',
  'sweets',
  'fruit',
  'corn',
] as const;
export type StallKind = (typeof STALL_KINDS)[number];

export const STALL_LABELS: Readonly<Record<StallKind, string>> = {
  idli: 'Idli Vada Cart',
  dosa: 'Dosa Corner',
  chai: 'Chai Stall',
  'pani-puri': 'Pani Puri',
  toys: 'Toy Shop',
  balloons: 'Balloon Seller',
  flowers: 'Flower Stall',
  sugarcane: 'Sugarcane Juice',
  bangles: 'Bangle Stall',
  sweets: 'Sweet Shop',
  fruit: 'Fruit Cart',
  corn: 'Bhutta Cart',
};

const OWNERS = [
  'Lakshmi',
  'Ramu',
  'Venkat',
  'Sita',
  'Anjali',
  'Babu',
  'Raju',
  'Padma',
  'Srinu',
  'Gopal',
  'Kavitha',
  'Yadagiri',
] as const;

export interface FestivalStall {
  readonly kind: StallKind;
  readonly x: number;
  readonly y: number;
  /** Side the customers stand on (towards the road). */
  readonly facing: 'up' | 'down' | 'left' | 'right';
  readonly name: string;
}

/** A string of festive flags across a street (world px), hung between two poles. */
export interface Bunting {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface FestivalPlan {
  readonly stalls: readonly FestivalStall[];
  readonly bunting: readonly Bunting[];
  /** Tiles the stalls stand on. */
  readonly blocked: readonly TilePoint[];
  readonly npcs: readonly NpcSpawn[];
}

export const FESTIVAL_TUNING = {
  MAX_STALLS: 64,
  MIN_STALLS: 6,
  /** One stall per this many street-side tiles, between MIN and MAX. */
  TILES_PER_STALL: 30,
  /** Stalls keep at least this many tiles between them (Chebyshev). */
  SPACING: 3,
  /** Revellers per stall (customers + people strolling). */
  CROWD_PER_STALL: 3,
  DRUMMERS: 3,
  /** Flags across the road every this many px, within the festival area. */
  BUNTING_EVERY_PX: 260,
  MAX_BUNTING: 140,
  /** Bunting only where stalls are (px around the festival's furthest stall). */
  BUNTING_MARGIN_PX: 320,
} as const;

const hash01 = (x: number, y: number, seed: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const DIRS = [
  [0, 1, 'down'],
  [0, -1, 'up'],
  [1, 0, 'right'],
  [-1, 0, 'left'],
] as const;

/**
 * Plans the street festival for a map: food carts, toy and flower stalls lining the streets
 * near the start (each run by a vendor with customers), crowds strolling between them, a band of
 * dhol players, and flags strung across the roads. Deterministic, so the server and every
 * browser build the same festival. `reserved` tiles (e.g. Christmas) are left alone.
 */
export function planFestival(
  input: ChristmasInput,
  roads: readonly RoadPath[],
  tileSize: number,
  reserved: ReadonlySet<number>,
): FestivalPlan {
  const { width, height, spawn } = input;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
  const key = (x: number, y: number) => y * width + x;
  const open = (x: number, y: number) =>
    inside(x, y) && input.isWalkable(x, y) && !input.isRoad(x, y) && !reserved.has(key(x, y));
  const doorNear = new Set<number>();
  for (const d of input.doors) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) doorNear.add(key(d.tileX + dx, d.tileY + dy));
    }
  }

  // Street-side tiles: open, a road right next to them, away from doors and the start.
  const candidates: { x: number; y: number; road: (typeof DIRS)[number]; score: number }[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (!open(x, y) || doorNear.has(key(x, y))) continue;
      if (Math.abs(x - spawn.x) <= 2 && Math.abs(y - spawn.y) <= 2) continue;
      const road = DIRS.find(([dx, dy]) => inside(x + dx, y + dy) && input.isRoad(x + dx, y + dy));
      if (!road) continue;
      const d = Math.hypot(x - spawn.x, y - spawn.y);
      candidates.push({ x, y, road, score: d * (0.6 + 0.8 * hash01(x, y, 91)) });
    }
  }
  candidates.sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x);
  const target = Math.min(
    FESTIVAL_TUNING.MAX_STALLS,
    Math.max(
      FESTIVAL_TUNING.MIN_STALLS,
      Math.round(candidates.length / FESTIVAL_TUNING.TILES_PER_STALL),
    ),
  );

  const used = new Set<number>();
  const stalls: FestivalStall[] = [];
  const npcs: NpcSpawn[] = [];
  let nextId = input.firstNpcId;
  const person = (x: number, y: number, role: NpcRole, name: string, stall?: FestivalStall) => {
    const def = npcRole(role);
    const looks = looksFor(def.bases);
    npcs.push({
      id: nextId++,
      tileX: x,
      tileY: y,
      position: standingPointInTile({ x, y }),
      role,
      name,
      look: looks[Math.floor(hash01(x, y, 92) * looks.length)] ?? 0,
      behaviour: def.behaviour,
      radius: def.radius,
      place: stall
        ? { category: 'stall', name: stall.name }
        : { category: 'community', name: 'Street festival' },
    });
    used.add(key(x, y));
  };
  const free = (x: number, y: number) => open(x, y) && !used.has(key(x, y));

  for (const c of candidates) {
    if (stalls.length >= target) break;
    const s = FESTIVAL_TUNING.SPACING;
    const crowded = stalls.some((t) => Math.abs(t.x - c.x) <= s && Math.abs(t.y - c.y) <= s);
    if (crowded || used.has(key(c.x, c.y))) continue;
    // The vendor stands behind the cart (away from the road), customers in front or beside it.
    const [rdx, rdy, facing] = c.road;
    const behind = { x: c.x - rdx, y: c.y - rdy };
    const sides = [
      { x: c.x + rdy, y: c.y + rdx },
      { x: c.x - rdy, y: c.y - rdx },
    ];
    const vendorSpot = free(behind.x, behind.y) ? behind : sides.find((p) => free(p.x, p.y));
    if (!vendorSpot) continue;
    const kind = STALL_KINDS[Math.floor(hash01(c.x, c.y, 93) * STALL_KINDS.length)] ?? 'chai';
    const owner = OWNERS[Math.floor(hash01(c.x, c.y, 94) * OWNERS.length)] ?? 'Ramu';
    const stall: FestivalStall = {
      kind,
      x: c.x,
      y: c.y,
      facing,
      name: `${owner}'s ${STALL_LABELS[kind]}`,
    };
    stalls.push(stall);
    used.add(key(c.x, c.y));
    person(vendorSpot.x, vendorSpot.y, 'stall-vendor', owner, stall);
    // Customers and strollers around it.
    const around = [
      ...sides,
      { x: c.x + rdx, y: c.y + rdy },
      ...sides.map((p) => ({ x: p.x - rdx, y: p.y - rdy })),
    ];
    let crowd = 0;
    for (const p of around) {
      if (crowd >= FESTIVAL_TUNING.CROWD_PER_STALL) break;
      if (!inside(p.x, p.y) || used.has(key(p.x, p.y))) continue;
      if (!input.isWalkable(p.x, p.y) || reserved.has(key(p.x, p.y))) continue;
      const names = [
        'Asha',
        'Kiran',
        'Meena',
        'Arjun',
        'Divya',
        'Sai',
        'Pooja',
        'Ravi',
        'Nikhil',
        'Swathi',
      ];
      person(
        p.x,
        p.y,
        'reveller',
        names[Math.floor(hash01(p.x, p.y, 95) * names.length)] ?? 'Asha',
      );
      crowd++;
    }
  }

  // A dhol band next to the stall closest to the start.
  const first = stalls[0];
  if (first) {
    let placed = 0;
    for (let r = 1; r <= 3 && placed < FESTIVAL_TUNING.DRUMMERS; r++) {
      for (let dy = -r; dy <= r && placed < FESTIVAL_TUNING.DRUMMERS; dy++) {
        for (let dx = -r; dx <= r && placed < FESTIVAL_TUNING.DRUMMERS; dx++) {
          const x = first.x + dx;
          const y = first.y + dy;
          if (!free(x, y)) continue;
          person(x, y, 'drummer', ['Bhaskar', 'Mallesh', 'Ravi'][placed] ?? 'Ravi');
          placed++;
        }
      }
    }
  }

  // Flags across the roads where the stalls are.
  const bunting: Bunting[] = [];
  const reach =
    Math.max(0, ...stalls.map((s) => Math.hypot(s.x - spawn.x, s.y - spawn.y))) * tileSize +
    FESTIVAL_TUNING.BUNTING_MARGIN_PX;
  const sx = (spawn.x + 0.5) * tileSize;
  const sy = (spawn.y + 0.5) * tileSize;
  for (const road of roads) {
    let carried = FESTIVAL_TUNING.BUNTING_EVERY_PX / 2;
    for (let i = 1; i < road.points.length && bunting.length < FESTIVAL_TUNING.MAX_BUNTING; i++) {
      const a = road.points[i - 1];
      const b = road.points[i];
      if (!a || !b) continue;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len === 0) continue;
      const ux = (b.x - a.x) / len;
      const uy = (b.y - a.y) / len;
      let t = FESTIVAL_TUNING.BUNTING_EVERY_PX - carried;
      while (t <= len && bunting.length < FESTIVAL_TUNING.MAX_BUNTING) {
        const px = a.x + ux * t;
        const py = a.y + uy * t;
        if (Math.hypot(px - sx, py - sy) <= reach) {
          const half = road.widthPx / 2 + 18;
          bunting.push({
            x0: px - uy * half,
            y0: py + ux * half,
            x1: px + uy * half,
            y1: py - ux * half,
          });
        }
        t += FESTIVAL_TUNING.BUNTING_EVERY_PX;
      }
      carried = (carried + len) % FESTIVAL_TUNING.BUNTING_EVERY_PX;
    }
  }

  return {
    stalls,
    bunting,
    blocked: stalls.map((s) => ({ x: s.x, y: s.y })),
    npcs,
  };
}
