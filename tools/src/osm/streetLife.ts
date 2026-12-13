import {
  looksFor,
  NPC_LIMITS,
  npcRole,
  SCENERY,
  TREE_SPECIES,
  type NpcRole,
  type PlaceCategory,
  type PlaceInfo,
} from '@lifesim/shared';
import { TILE } from '../tileset';
import type { Building, Door } from './buildings';
import { CELL, cellNoise, DIRS4, NO_TILE, VEGETATION, type WorldGrid } from './worldGrid';

/**
 * Street life for imported areas: street lights, avenue trees, benches, parked scooters and
 * autos, front-garden plants, and the people who live and work here. Everything is placed
 * deterministically (per-cell noise) so re-imports produce the same world.
 */

const TUNING = {
  /** ~30 m between street lights, as on Hyderabad's arterial roads. */
  LAMP_SPACING: 15,
  AVENUE_TREE_SPACING: 6,
  /** Trees keep this far from street lights. */
  TREE_LAMP_GAP: 3,
  BENCH_SPACING: 20,
  AUTO_SPACING: 28,
  MAX_AUTOS: 14,
  SCOOTER_CHANCE: 0.45,
  PLANT_CHANCE: 0.5,
  PEDESTRIANS_PER_ROAD_CELLS: 40,
  MAX_PEDESTRIANS: 180,
  JOGGER_SHARE: 0.12,
} as const;

/** Tops drawn one cell up on the `above` layer for two-tile scenery. */
export const SCENERY_TOPS: ReadonlyMap<number, number> = new Map([
  [TILE.STALL_TEA, TILE.STALL_TEA_TOP],
  [TILE.STALL_FRUIT, TILE.STALL_FRUIT_TOP],
  [SCENERY.VEG_STALL, SCENERY.VEG_STALL_TOP],
  [SCENERY.STALL_JUICE, SCENERY.STALL_JUICE_TOP],
  [SCENERY.LAMP_POST, SCENERY.LAMP_TOP],
  ...TREE_SPECIES.map(([trunk, top]) => [trunk, top] as [number, number]),
]);

/** A tree species for a cell; forests favour the darker species. */
export function treeSpeciesAt(x: number, y: number, forest: boolean): readonly [number, number] {
  const pool = forest ? [0, 0, 3, 4] : [0, 1, 1, 2, 3, 4];
  const k = pool[Math.floor(cellNoise(x, y, 21) * pool.length)] ?? 0;
  return TREE_SPECIES[k] ?? [TILE.TREE_TRUNK, TILE.TREE_CANOPY];
}

const RING: readonly (readonly [number, number])[] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
];

/**
 * True if blocking cell i can't cut any walkable route: its walkable 4-neighbours stay connected
 * through the surrounding ring of cells. Keeps every street and garden reachable.
 */
export function isSafeToBlock(g: WorldGrid, i: number): boolean {
  const [x, y] = g.xy(i);
  const walk = RING.map(([dx, dy]) => {
    if (!g.inBounds(x + dx, y + dy)) return false;
    return g.isWalkableOutside(g.idx(x + dx, y + dy));
  });
  // Edge neighbours are the odd ring positions (N, E, S, W).
  const edges = [1, 3, 5, 7].filter((k) => walk[k]);
  if (edges.length <= 1) return true;
  // Label circular runs of walkable ring cells.
  const run = new Array<number>(8).fill(-1);
  let label = 0;
  const start = walk.findIndex((w) => !w);
  if (start === -1) return true; // fully open around: always safe
  for (let s = 1; s <= 8; s++) {
    const k = (start + s) % 8;
    if (!walk[k]) {
      label++;
      continue;
    }
    run[k] = label;
  }
  const first = run[edges[0] ?? 0];
  return edges.every((k) => run[k] === first);
}

/** Places a solid prop (with its top one cell up when it has one) if that is safe. */
export function placeScenery(g: WorldGrid, i: number, tile: number): boolean {
  if (g.cell[i] !== CELL.OPEN || g.reserved[i] === 1 || g.ground[i] === TILE.WATER) return false;
  if (!isSafeToBlock(g, i)) return false;
  const top = SCENERY_TOPS.get(tile);
  const y = g.xy(i)[1];
  if (top !== undefined) {
    if (y === 0 || g.above[i - g.width] !== NO_TILE || g.roof[i - g.width] !== NO_TILE) {
      return false;
    }
    g.above[i - g.width] = top;
  }
  g.placeProp(i, tile);
  return true;
}

function besideRoad(g: WorldGrid, i: number): boolean {
  const [x, y] = g.xy(i);
  return DIRS4.some(
    ([dx, dy]) => g.inBounds(x + dx, y + dy) && g.cell[g.idx(x + dx, y + dy)] === CELL.ROAD,
  );
}

/** Keeps placements of one kind spaced out (Chebyshev distance). */
class Spacing {
  private readonly cells: [number, number][] = [];
  constructor(private readonly min: number) {}
  ok(x: number, y: number): boolean {
    return this.cells.every(([cx, cy]) => Math.max(Math.abs(cx - x), Math.abs(cy - y)) >= this.min);
  }
  add(x: number, y: number): void {
    this.cells.push([x, y]);
  }
}

export interface SceneryStats {
  lamps: number;
  avenueTrees: number;
  benches: number;
  bins: number;
  scooters: number;
  autos: number;
  plants: number;
}

/** Street lights and avenue trees along roads, benches by parks, vehicles and front gardens. */
export function addStreetScenery(
  g: WorldGrid,
  buildings: readonly Building[],
  doorsByBuilding: ReadonlyMap<number, readonly Door[]>,
): SceneryStats {
  const stats: SceneryStats = {
    lamps: 0,
    avenueTrees: 0,
    benches: 0,
    bins: 0,
    scooters: 0,
    autos: 0,
    plants: 0,
  };
  const verge: number[] = [];
  for (let i = 0; i < g.cell.length; i++) {
    if (g.cell[i] === CELL.OPEN && g.reserved[i] === 0 && besideRoad(g, i)) verge.push(i);
  }

  // Street lights, then trees between them.
  const lamps = new Spacing(TUNING.LAMP_SPACING);
  for (const i of verge) {
    const [x, y] = g.xy(i);
    if (!lamps.ok(x, y) || cellNoise(x, y, 31) < 0.3) continue;
    if (placeScenery(g, i, SCENERY.LAMP_POST)) {
      lamps.add(x, y);
      stats.lamps++;
    }
  }
  const trees = new Spacing(TUNING.AVENUE_TREE_SPACING);
  const lampGap = new Spacing(TUNING.TREE_LAMP_GAP);
  for (const i of verge) {
    const [x, y] = g.xy(i);
    if (g.decor[i] === SCENERY.LAMP_POST) lampGap.add(x, y);
  }
  for (const i of verge) {
    const [x, y] = g.xy(i);
    if (!trees.ok(x, y) || !lampGap.ok(x, y) || cellNoise(x, y, 32) < 0.35) continue;
    const [trunk] = treeSpeciesAt(x, y, false);
    if (placeScenery(g, i, trunk)) {
      trees.add(x, y);
      stats.avenueTrees++;
    }
  }

  // Benches with a bin beside them: along park edges and now and then by main roads.
  const benches = new Spacing(TUNING.BENCH_SPACING);
  for (let i = 0; i < g.cell.length; i++) {
    if (g.cell[i] !== CELL.OPEN || g.reserved[i] === 1) continue;
    const [x, y] = g.xy(i);
    const park = g.vegetation[i] === VEGETATION.PARK;
    const road = besideRoad(g, i);
    if (!park && !(road && cellNoise(x, y, 33) < 0.03)) continue;
    if (park && !road && cellNoise(x, y, 34) < 0.85) continue;
    if (!benches.ok(x, y)) continue;
    const tile = cellNoise(x, y, 35) < 0.5 ? SCENERY.BENCH_WOOD : SCENERY.BENCH_STONE;
    if (!placeScenery(g, i, tile)) continue;
    benches.add(x, y);
    stats.benches++;
    if (g.inBounds(x + 1, y) && placeScenery(g, g.idx(x + 1, y), SCENERY.BIN)) stats.bins++;
  }

  // Parked autos (two tiles wide) by the roadside.
  const autos = new Spacing(TUNING.AUTO_SPACING);
  for (const i of verge) {
    if (stats.autos >= TUNING.MAX_AUTOS) break;
    const [x, y] = g.xy(i);
    if (!autos.ok(x, y) || cellNoise(x, y, 36) < 0.5 || !g.inBounds(x + 1, y)) continue;
    const j = g.idx(x + 1, y);
    if (g.cell[j] !== CELL.OPEN || g.reserved[j] === 1 || !besideRoad(g, j)) continue;
    if (!placeScenery(g, i, SCENERY.AUTO_LEFT)) continue;
    if (!placeScenery(g, j, SCENERY.AUTO_RIGHT)) {
      // Undo the half auto.
      g.decor[i] = NO_TILE;
      g.cell[i] = CELL.OPEN;
      continue;
    }
    autos.add(x, y);
    stats.autos++;
  }

  // Front of homes and shops: a scooter parked by the door, potted plants beside it.
  for (const b of buildings) {
    const doors = doorsByBuilding.get(b.id) ?? [];
    const main = doors[0];
    if (!main) continue;
    const [wx, wy] = g.xy(main.wall);
    const [ox, oy] = g.xy(main.outside);
    const [nx, ny] = [ox - wx, oy - wy];
    const [tx, ty] = [ny, nx]; // along the facade
    const sideCell = (k: number) => {
      const x = ox + tx * k;
      const y = oy + ty * k;
      return g.inBounds(x, y) ? g.idx(x, y) : -1;
    };
    const homeLike = b.category === 'house' || b.category === 'pg';
    if (homeLike && cellNoise(wx, wy, 37) < TUNING.SCOOTER_CHANCE) {
      const i = sideCell(cellNoise(wx, wy, 38) < 0.5 ? 2 : -2);
      if (i >= 0 && placeScenery(g, i, SCENERY.SCOOTER)) stats.scooters++;
    }
    if (cellNoise(wx, wy, 39) < TUNING.PLANT_CHANCE) {
      for (const k of [3, -3]) {
        const i = sideCell(k);
        if (i < 0) continue;
        const [px, py] = g.xy(i);
        const plant =
          b.category === 'office' || b.category === 'hotel' || b.category === 'bank'
            ? SCENERY.POTTED_TREE
            : cellNoise(px, py, 40) < 0.5
              ? SCENERY.BUSH_LIME
              : SCENERY.BUSH_FLOWERING;
        if (placeScenery(g, i, plant)) stats.plants++;
      }
    }
  }
  return stats;
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export interface NpcPlacement {
  readonly cell: number;
  readonly role: NpcRole;
  readonly look: number;
  readonly place?: PlaceInfo;
}

/** A stall (or pump) that needs someone to run it. */
export interface StaffedSpot {
  readonly cell: number;
  readonly role: NpcRole;
  readonly place?: PlaceInfo;
  /** How many customers hang around it. */
  readonly customers: number;
}

type Staff = readonly (readonly [NpcRole, number])[];

/** Who is inside a building of each use, scaled by its free floor area (tiles). */
function staffFor(category: PlaceCategory, floor: number): { inside: Staff; guard: boolean } {
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));
  switch (category) {
    case 'house':
      return { inside: [['resident', clamp(floor / 35, 1, 3)]], guard: false };
    case 'office':
      return {
        inside: [
          ['office-worker', clamp(floor / 22, 2, 90)],
          ['receptionist', 1],
          ['cleaner', clamp(floor / 600, 0, 4)],
        ],
        guard: true,
      };
    case 'shop':
    case 'stall':
    case 'fuel':
      return {
        inside: [
          ['shopkeeper', 1],
          ['customer', clamp(floor / 30, 1, 3)],
        ],
        guard: false,
      };
    case 'food':
    case 'cafe':
      return {
        inside: [
          ['cook', 1],
          ['waiter', clamp(floor / 60, 1, 2)],
          ['diner', clamp(floor / 20, 2, 6)],
        ],
        guard: false,
      };
    case 'hotel':
      return {
        inside: [
          ['receptionist', 1],
          ['cleaner', 1],
          ['resident', clamp(floor / 40, 1, 5)],
        ],
        guard: true,
      };
    case 'pg':
      return {
        inside: [
          ['warden', 1],
          ['student', clamp(floor / 25, 2, 8)],
        ],
        guard: false,
      };
    case 'bank':
      return {
        inside: [
          ['banker', 2],
          ['customer', clamp(floor / 40, 1, 3)],
        ],
        guard: true,
      };
    case 'health':
      return {
        inside: [
          ['receptionist', 1],
          ['doctor', clamp(floor / 80, 1, 3)],
          ['patient', clamp(floor / 40, 1, 4)],
        ],
        guard: false,
      };
    case 'education':
      return {
        inside: [
          ['teacher', clamp(floor / 60, 1, 3)],
          ['student', clamp(floor / 15, 3, 12)],
        ],
        guard: true,
      };
    case 'gym':
      return {
        inside: [
          ['trainer', 1],
          ['member', clamp(floor / 25, 2, 6)],
        ],
        guard: false,
      };
    case 'community':
    case 'worship':
      return { inside: [['devotee', clamp(floor / 30, 2, 6)]], guard: false };
  }
}

/** Picks a look that suits a role (deterministic). */
function lookFor(role: NpcRole, noise: number): number {
  const options = looksFor(npcRole(role).bases);
  return options[Math.floor(noise * options.length)] ?? 0;
}

/**
 * Decides who lives and works where: occupants inside buildings (by use and size), a guard at
 * office/bank/hotel gates, vendors behind stalls with a few customers, and pedestrians and
 * joggers outdoors. No two people start on the same cell; everyone starts on a walkable cell.
 */
export function placePeople(
  g: WorldGrid,
  buildings: readonly Building[],
  doorsByBuilding: ReadonlyMap<number, readonly Door[]>,
  staffed: readonly StaffedSpot[],
): NpcPlacement[] {
  const taken = new Set<number>();
  const people: NpcPlacement[] = [];
  const add = (cell: number, role: NpcRole, place?: PlaceInfo) => {
    // Never exceed what the map parser accepts (big areas simply get fewer people).
    if (people.length >= NPC_LIMITS.MAX_PER_MAP) return;
    const [x, y] = g.xy(cell);
    taken.add(cell);
    people.push({
      cell,
      role,
      look: lookFor(role, cellNoise(x, y, 51)),
      ...(place ? { place } : {}),
    });
  };
  const free = (i: number) => !taken.has(i) && g.cell[i] !== CELL.DOOR;

  for (const b of buildings) {
    const floor = b.cells.filter(
      (i) => g.cell[i] === CELL.FLOOR && g.decor[i] === NO_TILE && free(i),
    );
    if (floor.length === 0) continue;
    // Spread people over the building: order cells by noise.
    floor.sort((p, q) => {
      const [px, py] = g.xy(p);
      const [qx, qy] = g.xy(q);
      return cellNoise(px, py, 52) - cellNoise(qx, qy, 52);
    });
    const place: PlaceInfo = { category: b.category, name: b.name };
    const { inside, guard } = staffFor(b.category, floor.length);
    const capacity = Math.floor(floor.length / 3);
    let k = 0;
    for (const [role, count] of inside) {
      for (let n = 0; n < count && k < capacity; n++) {
        const cell = floor[k++];
        if (cell !== undefined) add(cell, role, place);
      }
    }
    const main = (doorsByBuilding.get(b.id) ?? [])[0];
    if (guard && main) {
      const [wx, wy] = g.xy(main.wall);
      const [ox, oy] = g.xy(main.outside);
      const [tx, ty] = [oy - wy, ox - wx];
      for (const s of [1, -1]) {
        const x = ox + tx * s;
        const y = oy + ty * s;
        if (!g.inBounds(x, y)) continue;
        const i = g.idx(x, y);
        if (g.isWalkableOutside(i) && free(i)) {
          add(i, 'guard', place);
          break;
        }
      }
    }
  }

  // Vendors stand beside their stall; customers gather around.
  for (const spot of staffed) {
    const [sx, sy] = g.xy(spot.cell);
    const around: number[] = [];
    for (const [dx, dy] of [
      [0, 1],
      [-1, 0],
      [1, 0],
      [0, -1],
      [-1, 1],
      [1, 1],
      [-1, 2],
      [1, 2],
      [0, 2],
    ] as const) {
      if (!g.inBounds(sx + dx, sy + dy)) continue;
      const i = g.idx(sx + dx, sy + dy);
      if (g.isWalkableOutside(i) && free(i)) around.push(i);
    }
    const [vendorCell, ...rest] = around;
    if (vendorCell === undefined) continue;
    add(vendorCell, spot.role, spot.place);
    for (let n = 0; n < spot.customers; n++) {
      const cell = rest[n + 1];
      if (cell !== undefined) add(cell, 'customer', spot.place);
    }
  }

  // Pedestrians on the sidewalks (and some on the road edge), joggers in parks.
  const outdoors: number[] = [];
  const parks: number[] = [];
  let roadCells = 0;
  for (let i = 0; i < g.cell.length; i++) {
    if (g.cell[i] === CELL.ROAD) roadCells++;
    if (!g.isWalkableOutside(i) || !free(i)) continue;
    if (g.cell[i] === CELL.OPEN && besideRoad(g, i)) outdoors.push(i);
    if (g.vegetation[i] === VEGETATION.PARK) parks.push(i);
  }
  const byNoise = (seed: number) => (p: number, q: number) => {
    const [px, py] = g.xy(p);
    const [qx, qy] = g.xy(q);
    return cellNoise(px, py, seed) - cellNoise(qx, qy, seed);
  };
  outdoors.sort(byNoise(53));
  parks.sort(byNoise(54));
  const pedestrians = Math.min(
    TUNING.MAX_PEDESTRIANS,
    Math.floor(roadCells / TUNING.PEDESTRIANS_PER_ROAD_CELLS),
  );
  const joggers = Math.round(pedestrians * TUNING.JOGGER_SHARE);
  const spaced = new Spacing(4);
  const placeFrom = (cells: readonly number[], count: number, role: NpcRole) => {
    let placed = 0;
    for (const i of cells) {
      if (placed >= count) break;
      const [x, y] = g.xy(i);
      if (!free(i) || !spaced.ok(x, y)) continue;
      spaced.add(x, y);
      add(i, role);
      placed++;
    }
  };
  placeFrom(parks.length > 0 ? parks : outdoors, joggers, 'jogger');
  placeFrom(outdoors, pedestrians - joggers, 'pedestrian');
  return people;
}
