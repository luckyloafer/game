import { TILE_SIZE } from '../constants/game';
import type { Vec2 } from '../math/vector';
import { CAROLER_LOOKS, looksFor, SANTA_LOOK } from '../npc/looks';
import type { NpcSpawn } from '../npc/npcSpawn';
import { npcRole, type NpcRole } from '../npc/roles';
import type { CollisionGrid } from '../world/CollisionGrid';
import type { PlaceCategory } from '../world/places';
import {
  findNearestTile,
  standingPointInTile,
  tileOf,
  type TilePoint,
} from '../world/reachability';
import { rasterizeRoads, type RoadPath } from '../world/roads';
import { PLASTER_COLORS, plasterPlainTile, plasterWallTile, TILE } from '../world/tileset';
import type { WorldMapData } from '../world/worldMap';

/** What the planner needs to know about a map (tile coordinates). */
export interface ChristmasInput {
  readonly width: number;
  readonly height: number;
  /** Walkable ground (not walls, water, props). */
  readonly isWalkable: (x: number, y: number) => boolean;
  /** Under a road (the celebration stays off the roads). */
  readonly isRoad: (x: number, y: number) => boolean;
  /** A ground-floor wall facing the viewer (walkable cell below it): fairy lights hang here. */
  readonly isFacade: (x: number, y: number) => boolean;
  readonly doors: readonly {
    readonly tileX: number;
    readonly tileY: number;
    readonly category: PlaceCategory | null;
  }[];
  readonly spawn: TilePoint;
  /** Ids for the festive people (must not clash with the map's object ids). */
  readonly firstNpcId: number;
}

export interface LightRun {
  readonly x0: number;
  readonly x1: number;
  readonly y: number;
}

export interface ChristmasPlan {
  /** Big tree: trunk at `tree` (bottom-centre tile); it spans 3 tiles wide, 4 tall. */
  readonly tree: TilePoint | null;
  /** Tiles the tree's base and the cake stall block. */
  readonly blocked: readonly TilePoint[];
  readonly gifts: readonly TilePoint[];
  readonly cakeStall: TilePoint | null;
  /** Paper star lanterns hung on facades beside home doors. */
  readonly lanterns: readonly TilePoint[];
  /** Fairy-light strings along facades. */
  readonly lights: readonly LightRun[];
  /** Small decorated trees beside shop/office entrances. */
  readonly smallTrees: readonly TilePoint[];
  readonly npcs: readonly NpcSpawn[];
}

export const CHRISTMAS_TUNING = {
  /** Share of homes with a star lantern by the door (a Christian custom in Indian cities). */
  LANTERN_SHARE: 0.35,
  /** Share of facades with fairy lights. */
  LIGHTS_SHARE: 0.45,
  MIN_LIGHT_RUN: 3,
  /** How far (tiles) from the spawn to look for an open plaza. */
  PLAZA_SEARCH: 90,
} as const;

const COMMERCIAL: ReadonlySet<PlaceCategory> = new Set([
  'office',
  'shop',
  'food',
  'cafe',
  'hotel',
  'bank',
  'health',
  'education',
  'community',
  'worship',
]);

const hash01 = (x: number, y: number, seed: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Plaza footprint around the trunk tile (dx, dy): 7 wide, from 4 rows above to 3 rows below. */
const PLAZA: Readonly<Record<'left' | 'right' | 'top' | 'bottom', number>> = {
  left: -3,
  right: 3,
  top: -4,
  bottom: 3,
};

const SINGERS = ['Grace', 'Joseph', 'Mary', 'Samuel'] as const;
/** Where things stand relative to the trunk tile. */
const TREE_BASE: readonly (readonly [number, number])[] = [
  [-1, 0],
  [0, 0],
  [1, 0],
];
const CAKE_STALL = [3, -2] as const;
const CAKE_SELLER = [3, -1] as const;
const SANTA = [-3, 1] as const;
const GIFTS: readonly (readonly [number, number])[] = [
  [-2, 0],
  [2, 0],
  [-2, -1],
];
const SINGER_ROW = 2;
const SINGER_START = -1;
const VISITORS: readonly (readonly [number, number, string])[] = [
  [-2, 3, 'Anil'],
  [2, 3, 'Priya'],
  [-3, 2, 'Thomas'],
  [3, 2, 'Ruth'],
  [-1, 3, 'David'],
  [1, 3, 'Kavya'],
];
/** Every tile the celebration puts something or someone on. */
const OCCUPIED: readonly (readonly [number, number])[] = [
  ...TREE_BASE,
  CAKE_STALL,
  CAKE_SELLER,
  SANTA,
  ...GIFTS,
  ...SINGERS.map((_, k) => [SINGER_START + k, SINGER_ROW] as const),
  ...VISITORS.map(([dx, dy]) => [dx, dy] as const),
];

/**
 * Plans the Christmas celebration for a map: an open plaza near the player's start with a big
 * tree, gifts, Santa, carol singers, a plum-cake stall and visitors; star lanterns on homes,
 * fairy lights along facades and small trees at shop and office entrances. Deterministic, so
 * every player (and the server, later) sees the same decorations.
 */
export function planChristmas(input: ChristmasInput): ChristmasPlan {
  const { width, height } = input;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
  const open = (x: number, y: number) =>
    inside(x, y) && input.isWalkable(x, y) && !input.isRoad(x, y);

  const doorCells = new Set(input.doors.map((d) => d.tileY * width + d.tileX));
  const plazaFits = (cx: number, cy: number) => {
    // Players arrive at the start: nothing may stand on it (props, gifts or people).
    if (OCCUPIED.some(([dx, dy]) => cx + dx === input.spawn.x && cy + dy === input.spawn.y)) {
      return false;
    }
    // Nor block or crowd an entrance: no door inside the plaza or on its edge.
    for (let dy = PLAZA.top - 1; dy <= PLAZA.bottom + 1; dy++) {
      for (let dx = PLAZA.left - 1; dx <= PLAZA.right + 1; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (inside(x, y) && doorCells.has(y * width + x)) return false;
      }
    }
    for (let dy = PLAZA.top; dy <= PLAZA.bottom; dy++) {
      for (let dx = PLAZA.left; dx <= PLAZA.right; dx++) {
        if (!open(cx + dx, cy + dy)) return false;
      }
    }
    return true;
  };
  const tree = findNearestTile(input.spawn, CHRISTMAS_TUNING.PLAZA_SEARCH, plazaFits) ?? null;

  const npcs: NpcSpawn[] = [];
  let nextId = input.firstNpcId;
  const person = (x: number, y: number, role: NpcRole, look: number, name: string) => {
    const def = npcRole(role);
    npcs.push({
      id: nextId++,
      tileX: x,
      tileY: y,
      position: standingPointInTile({ x, y }),
      role,
      name,
      look,
      behaviour: def.behaviour,
      radius: def.radius,
      place: { category: 'community', name: 'Christmas celebration' },
    });
  };

  const blocked: TilePoint[] = [];
  const gifts: TilePoint[] = [];
  let cakeStall: TilePoint | null = null;
  if (tree) {
    const { x, y } = tree;
    for (const [dx, dy] of TREE_BASE) blocked.push({ x: x + dx, y: y + dy });
    for (const [dx, dy] of GIFTS) gifts.push({ x: x + dx, y: y + dy });
    person(x + SANTA[0], y + SANTA[1], 'santa', SANTA_LOOK, 'Santa');
    SINGERS.forEach((name, k) => {
      const look = CAROLER_LOOKS[k] ?? SANTA_LOOK + 1;
      person(x + SINGER_START + k, y + SINGER_ROW, 'caroler', look, name);
    });
    cakeStall = { x: x + CAKE_STALL[0], y: y + CAKE_STALL[1] };
    blocked.push(cakeStall);
    const sellers = looksFor(npcRole('cake-vendor').bases);
    person(x + CAKE_SELLER[0], y + CAKE_SELLER[1], 'cake-vendor', sellers[0] ?? 0, 'Rosy');
    const everyone = looksFor([]);
    for (const [dx, dy, name] of VISITORS) {
      const look = everyone[Math.floor(hash01(x + dx, y + dy, 71) * everyone.length)] ?? 0;
      person(x + dx, y + dy, 'visitor', look, name);
    }
  }

  // Star lanterns beside home doors; small trees beside commercial entrances.
  const lanterns: TilePoint[] = [];
  const smallTrees: TilePoint[] = [];
  const used = new Set<number>(blocked.map((p) => p.y * width + p.x));
  for (const n of npcs) used.add(n.tileY * width + n.tileX);
  const key = (p: TilePoint) => p.y * width + p.x;
  for (const door of input.doors) {
    const { tileX: x, tileY: y } = door;
    if (door.category === 'house') {
      if (hash01(x, y, 72) >= CHRISTMAS_TUNING.LANTERN_SHARE) continue;
      const spot = [
        { x: x - 1, y },
        { x: x + 1, y },
      ].find((p) => inside(p.x, p.y) && input.isFacade(p.x, p.y) && !used.has(key(p)));
      if (spot) {
        lanterns.push(spot);
        used.add(key(spot));
      }
    } else if (door.category !== null && COMMERCIAL.has(door.category)) {
      const spot = [
        { x: x - 1, y: y + 1 },
        { x: x + 1, y: y + 1 },
        { x: x - 1, y: y - 1 },
        { x: x + 1, y: y - 1 },
      ].find((p) => open(p.x, p.y) && !used.has(key(p)));
      if (spot) {
        smallTrees.push(spot);
        used.add(key(spot));
      }
    }
  }

  // Fairy lights on facade runs.
  const lights: LightRun[] = [];
  for (let y = 0; y < height; y++) {
    let x = 0;
    while (x < width) {
      if (!input.isFacade(x, y)) {
        x++;
        continue;
      }
      const x0 = x;
      while (x < width && input.isFacade(x, y)) x++;
      const x1 = x - 1;
      if (
        x1 - x0 + 1 >= CHRISTMAS_TUNING.MIN_LIGHT_RUN &&
        hash01(x0, y, 73) < CHRISTMAS_TUNING.LIGHTS_SHARE
      ) {
        lights.push({ x0, x1, y });
      }
    }
  }

  return { tree, blocked, gifts, cakeStall, lanterns, lights, smallTrees, npcs };
}

/** World-px centre of a tile. */
export const tileCentre = (t: TilePoint): Vec2 => ({
  x: (t.x + 0.5) * TILE_SIZE,
  y: (t.y + 0.5) * TILE_SIZE,
});

const FACADE_WALLS: ReadonlySet<number> = new Set<number>([
  TILE.WALL,
  TILE.BRICK_WALL,
  TILE.PLASTER_WALL,
  TILE.WHITE_WALL,
  TILE.GLASS_WALL,
  TILE.SHOP_WINDOW,
  TILE.AWNING,
  ...PLASTER_COLORS.map(plasterWallTile),
  ...PLASTER_COLORS.map(plasterPlainTile),
]);

/**
 * Planner input for a parsed map. `grid` must hold the static collision (doors may be in any
 * state). The festive people get ids after the map's own objects.
 */
export function christmasInputFor(
  map: WorldMapData,
  roads: readonly RoadPath[],
  grid: CollisionGrid,
): ChristmasInput {
  const { widthTiles: w, heightTiles: h } = map;
  const onRoad = rasterizeRoads(roads, w, h, grid.tileSize);
  const maxId = Math.max(0, ...map.interactables.map((i) => i.id), ...map.npcs.map((n) => n.id));
  return {
    width: w,
    height: h,
    isWalkable: (x, y) => !grid.isStaticBlockedTile(x, y),
    isRoad: (x, y) => onRoad[y * w + x] === 1,
    isFacade: (x, y) =>
      FACADE_WALLS.has(map.decor[y * w + x] ?? -1) &&
      !grid.isStaticBlockedTile(x, y + 1) &&
      map.roofed[y * w + x] !== 1,
    doors: map.interactables.flatMap((it) =>
      it.kind === 'door'
        ? [{ tileX: it.tileX, tileY: it.tileY, category: it.place?.category ?? null }]
        : [],
    ),
    spawn: tileOf(map.spawn),
    firstNpcId: maxId + 1,
  };
}
