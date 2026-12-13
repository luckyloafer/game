import type { BuildingKind, PlaceCategory, Vec2 } from '@lifesim/shared';
import {
  facadePartFor,
  facadeTile,
  plasterPlainTile,
  plasterWallTile,
  ROOF,
  roofPropTile,
  roofTile,
  TILE,
  type FacadeKind,
  type PlasterColor,
  type RoofProp,
  type RoofStyle,
  type TileId,
} from '../tileset';
import { placeCategoryFromTags, sanitizeLabel, type Tags } from './classify';
import { pointInSegments, fillSegments, type Segment } from './raster';
import { CELL, cellNoise, DIRS4, NO_TILE, VEGETATION, type WorldGrid } from './worldGrid';

export interface BuildingFootprint {
  readonly tags: Tags;
  readonly segments: Segment[];
}

export interface Building {
  readonly id: number;
  readonly tags: Tags;
  readonly cells: number[];
  readonly walls: number[];
  /** Share of the footprint that stood on paved (commercial) land before the building. */
  readonly pavedShare: number;
  readonly centre: Vec2;
  category: PlaceCategory;
  name: string | null;
}

export interface Door {
  readonly wall: number;
  readonly outside: number;
}

/** Land-use areas that tell us what generic buildings inside them are (campus, hospital…). */
export interface PlaceArea {
  readonly category: PlaceCategory;
  readonly name: string | null;
  readonly segments: Segment[];
}

export interface BuildingStyle {
  /** Roof colours seen from outside (flat terraces are the norm); one is picked per building. */
  readonly roofs: readonly RoofStyle[];
  /** Ground-floor wall, or `'plaster'` for painted plaster in one of `paints`. */
  readonly wall: TileId | 'plaster';
  /** Upper floors, or `'plaster'` for the same paint as the ground floor. */
  readonly facade: FacadeKind | 'plaster';
  /** Paint colours for plaster buildings; one is picked per building. */
  readonly paints?: readonly PlasterColor[];
  /** Signboard across the frontage, just above the ground floor. */
  readonly sign?: FacadeKind;
  readonly floor: TileId;
  /** Replaces wall tiles beside entrances (display windows, awnings). */
  readonly frontage?: TileId;
  /** Picked per slot by deterministic noise; repeat a tile to make it more common. */
  readonly furniture: readonly TileId[];
}

const shopStyle: BuildingStyle = {
  roofs: ['grey', 'light'],
  wall: TILE.BRICK_WALL,
  facade: 'brick',
  sign: 'sign-brick',
  floor: TILE.OFFICE_FLOOR,
  frontage: TILE.SHOP_WINDOW,
  furniture: [TILE.SHELF, TILE.SHELF, TILE.SHELF, TILE.COUNTER],
};

export const BUILDING_STYLES: Readonly<Record<PlaceCategory, BuildingStyle>> = {
  office: {
    roofs: ['light', 'grey'],
    wall: TILE.GLASS_WALL,
    facade: 'glass',
    floor: TILE.OFFICE_FLOOR,
    furniture: [TILE.DESK_PC, TILE.DESK_PC, TILE.DESK_PC, TILE.PLANT_POT],
  },
  shop: shopStyle,
  stall: shopStyle,
  food: {
    roofs: ['beige', 'light'],
    wall: TILE.BRICK_WALL,
    facade: 'brick',
    sign: 'sign-brick',
    floor: TILE.CHECKER_FLOOR,
    frontage: TILE.AWNING,
    furniture: [TILE.DINING_TABLE, TILE.DINING_TABLE, TILE.DINING_TABLE, TILE.STOVE],
  },
  cafe: {
    roofs: ['beige', 'light'],
    wall: TILE.BRICK_WALL,
    facade: 'brick',
    sign: 'sign-brick',
    floor: TILE.FLOOR,
    frontage: TILE.AWNING,
    furniture: [TILE.DINING_TABLE, TILE.DINING_TABLE, TILE.SOFA, TILE.PLANT_POT],
  },
  hotel: {
    roofs: ['light'],
    wall: 'plaster',
    facade: 'plaster',
    paints: ['cream'],
    sign: 'sign-cream',
    floor: TILE.CARPET,
    furniture: [TILE.BED, TILE.BED, TILE.SOFA, TILE.PLANT_POT],
  },
  pg: {
    roofs: ['light', 'beige'],
    wall: 'plaster',
    facade: 'plaster',
    paints: ['cream'],
    sign: 'sign-cream',
    floor: TILE.FLOOR,
    furniture: [TILE.BUNK_BED, TILE.BUNK_BED, TILE.BUNK_BED, TILE.TABLE],
  },
  bank: {
    roofs: ['light'],
    wall: TILE.WHITE_WALL,
    facade: 'white',
    sign: 'sign-white',
    floor: TILE.OFFICE_FLOOR,
    furniture: [TILE.COUNTER, TILE.COUNTER, TILE.ATM, TILE.PLANT_POT],
  },
  health: {
    roofs: ['light'],
    wall: TILE.WHITE_WALL,
    facade: 'white',
    sign: 'sign-white',
    floor: TILE.CLINIC_FLOOR,
    furniture: [TILE.HOSPITAL_BED, TILE.HOSPITAL_BED, TILE.SHELF, TILE.PLANT_POT],
  },
  education: {
    roofs: ['light'],
    wall: TILE.WHITE_WALL,
    facade: 'white',
    floor: TILE.FLOOR,
    furniture: [TILE.SCHOOL_DESK, TILE.SCHOOL_DESK, TILE.SCHOOL_DESK, TILE.PLANT_POT],
  },
  gym: {
    roofs: ['grey'],
    wall: TILE.BRICK_WALL,
    facade: 'brick',
    sign: 'sign-brick',
    floor: TILE.STONE,
    furniture: [TILE.GYM_RACK, TILE.GYM_RACK, TILE.PLANT_POT],
  },
  fuel: {
    roofs: ['grey'],
    wall: TILE.WHITE_WALL,
    facade: 'white',
    floor: TILE.OFFICE_FLOOR,
    furniture: [TILE.SHELF, TILE.COUNTER],
  },
  community: {
    roofs: ['beige', 'light'],
    wall: 'plaster',
    facade: 'plaster',
    paints: ['cream', 'yellow'],
    floor: TILE.CARPET,
    furniture: [TILE.DINING_TABLE, TILE.DINING_TABLE, TILE.SOFA],
  },
  worship: {
    roofs: ['beige'],
    wall: 'plaster',
    facade: 'plaster',
    paints: ['cream', 'yellow'],
    floor: TILE.STONE,
    furniture: [TILE.PLANT_POT],
  },
  house: {
    // Independent houses: RCC frames with flat terraces, painted in pastel colours.
    roofs: ['light', 'light', 'beige'],
    wall: 'plaster',
    facade: 'plaster',
    paints: ['cream', 'cream', 'yellow', 'sky', 'peach'],
    floor: TILE.FLOOR,
    furniture: [TILE.BED, TILE.TABLE, TILE.SOFA, TILE.PLANT_POT],
  },
};

/** The concrete look of one building (deterministic per building id). */
export interface BuildingLook {
  readonly roof: RoofStyle;
  /** Ground-floor wall on the visible south facade (with windows). */
  readonly wall: number;
  /** Side and back walls (plain for plaster; other materials use `wall`). */
  readonly sideWall: number;
  readonly facade: FacadeKind;
  readonly sign: FacadeKind | undefined;
}

const pick = <T>(choices: readonly T[], noise: number): T | undefined =>
  choices[Math.floor(noise * choices.length)];

export function buildingLook(b: Building): BuildingLook {
  const style = BUILDING_STYLES[b.category];
  const paint = pick(style.paints ?? [], cellNoise(b.id, 0, 91)) ?? 'cream';
  const plaster = style.wall === 'plaster';
  return {
    roof: pick(style.roofs, cellNoise(b.id, 0, 92)) ?? 'light',
    wall: plaster ? plasterWallTile(paint) : style.wall,
    sideWall: plaster ? plasterPlainTile(paint) : style.wall,
    facade: style.facade === 'plaster' ? paint : style.facade,
    sign: style.sign,
  };
}

/**
 * Storeys above ground. OSM `building:levels` wins; otherwise an estimate from use and footprint
 * that matches the area (Gachibowli homes are mostly G+2, PGs G+3/G+4, IT towers 8–15 floors).
 */
export function estimateLevels(b: Building, metersPerTile: number): number {
  const tagged = Number(b.tags['building:levels']);
  if (Number.isInteger(tagged) && tagged >= 1 && tagged <= 100) return tagged;
  if (b.tags.building === 'roof') return 1; // canopies (fuel stations, parking)
  const area = b.cells.length * metersPerTile * metersPerTile;
  switch (b.category) {
    case 'office':
      return area >= 4000 ? 12 : area >= 1500 ? 8 : area >= 500 ? 5 : 3;
    case 'hotel':
      return area >= 1000 ? 7 : 4;
    case 'pg':
      return 5;
    case 'house':
      return area >= 600 ? 5 : area >= 80 ? 3 : 2;
    case 'bank':
    case 'health':
    case 'education':
      return 3;
    case 'shop':
    case 'food':
    case 'cafe':
    case 'gym':
    case 'community':
    case 'worship':
      return 2;
    case 'fuel':
    case 'stall':
      return 1;
  }
}

/** Facade rows drawn for a building's upper floors in the ¾ view (stylised: ~3 storeys a row). */
export const facadeRowsFor = (levels: number): number =>
  levels <= 1 ? 0 : levels <= 3 ? 1 : levels <= 6 ? 2 : 3;

/** OSM `building=*` values drawn with the industrial city kit (sheds, warehouses, works). */
const INDUSTRIAL_BUILDINGS = new Set([
  'industrial',
  'warehouse',
  'factory',
  'manufacture',
  'garage',
  'garages',
  'shed',
  'hangar',
  'service',
  'storage_tank',
  'transformer_tower',
]);

/** Which Kenney 3D city kit models stand in for the building (see BUILDING_KINDS). */
export function buildingKind(b: Building): BuildingKind {
  if (INDUSTRIAL_BUILDINGS.has(b.tags.building ?? '') || b.category === 'fuel') return 'industrial';
  switch (b.category) {
    case 'house':
      return 'house';
    case 'office':
      return 'office';
    case 'shop':
    case 'stall':
    case 'food':
    case 'cafe':
    case 'bank':
    case 'gym':
      return 'shop';
    case 'hotel':
    case 'pg':
    case 'health':
    case 'education':
    case 'community':
    case 'worship':
      return 'civic';
  }
}

const TUNING = {
  /** Doors on one building are at least this many tiles apart. */
  DOOR_SPACING: 12,
  /** One door per this many wall tiles, capped at MAX_DOORS. */
  WALL_TILES_PER_DOOR: 60,
  MAX_DOORS: 4,
  /** Furniture sits on a 3-tile grid, leaving 2-tile aisles so every room stays walkable. */
  FURNITURE_SPACING: 3,
  /** Tiles beside an entrance that become display windows/awnings. */
  FRONTAGE_REACH: 2,
  /** Upper-floor facade rows never leave less than this much visible terrace. */
  MIN_TERRACE_ROWS: 2,
  /** Signboards need a frontage at least this wide and are at most this long. */
  SIGN_MIN: 2,
  SIGN_MAX: 6,
  /** Walkways from doors to the road are paved for at most this many tiles. */
  WALKWAY_MAX: 14,
} as const;

/** Rasterises footprints; walls are footprint cells touching the outside. Tiles are painted later. */
export function buildFootprints(
  g: WorldGrid,
  footprints: readonly BuildingFootprint[],
): Building[] {
  const raw = footprints.map((f, k) => {
    const id = k + 1;
    const cells: number[] = [];
    let paved = 0;
    fillSegments(f.segments, g.width, g.height, (x, y) => {
      const i = g.idx(x, y);
      if (g.ground[i] === TILE.CONCRETE) paved++;
      g.building[i] = id;
      cells.push(i);
    });
    return { id, tags: f.tags, cells, pavedShare: cells.length > 0 ? paved / cells.length : 0 };
  });

  const buildings: Building[] = [];
  // Resolve walls/floors after all footprints are known (later buildings may overlap earlier ones).
  for (const r of raw) {
    const cells = r.cells.filter((i) => g.building[i] === r.id);
    if (cells.length === 0) continue;
    const walls: number[] = [];
    let sx = 0;
    let sy = 0;
    for (const i of cells) {
      const [x, y] = g.xy(i);
      sx += x;
      sy += y;
      const isWall = DIRS4.some(
        ([dx, dy]) => !g.inBounds(x + dx, y + dy) || g.building[g.idx(x + dx, y + dy)] !== r.id,
      );
      g.vegetation[i] = VEGETATION.NONE;
      g.parking[i] = 0;
      g.decor[i] = NO_TILE;
      g.cell[i] = isWall ? CELL.WALL : CELL.FLOOR;
      if (isWall) walls.push(i);
    }
    const name = r.tags.name === undefined ? null : sanitizeLabel(r.tags.name) || null;
    buildings.push({
      id: r.id,
      tags: r.tags,
      cells,
      walls,
      pavedShare: r.pavedShare,
      centre: { x: sx / cells.length + 0.5, y: sy / cells.length + 0.5 },
      category: 'house',
      name,
    });
  }
  return buildings;
}

/**
 * Decides what each building is used for, most specific evidence first:
 * its own tags/name → a shop/office/etc. pin inside it → the campus/area it stands in →
 * paved commercial land (office) → otherwise a home.
 * Returns the POIs whose identity was absorbed into a building (no separate sign needed).
 */
export function categorizeBuildings<
  P extends { name: string | null; category: PlaceCategory | null },
>(
  buildings: Building[],
  poisInside: ReadonlyMap<number, readonly P[]>,
  areas: readonly PlaceArea[],
): Set<P> {
  const absorbed = new Set<P>();
  for (const b of buildings) {
    const own = placeCategoryFromTags(b.tags);
    const pois = poisInside.get(b.id) ?? [];
    const poi = pois.find((p) => p.category !== null);
    const area = areas.find((a) => pointInSegments(b.centre, a.segments));
    b.category =
      own ?? poi?.category ?? area?.category ?? (b.pavedShare > 0.5 ? 'office' : 'house');
    // An unnamed building takes the name of its (first) business, e.g. a shop on the ground
    // floor; any other businesses inside keep their own plaques.
    if (poi && (b.name === null || poi.name === b.name)) {
      b.name = poi.name;
      absorbed.add(poi);
    }
  }
  return absorbed;
}

/** Eateries and shops given to homes on busy street frontage (festival-season streets). */
const FRONTAGE_NAMES: Readonly<Record<'food' | 'cafe' | 'shop', readonly string[]>> = {
  food: [
    'Sri Krishna Tiffins',
    'Annapurna Meals',
    'Bawarchi Express',
    'Chutneys Corner',
    'Paradise Biryani Point',
    'Udupi Grand',
    'Ruchi Dosa House',
  ],
  cafe: ['Irani Chai Cafe', 'Cafe Niloufer', 'Brew & Bun', 'Filter Kaapi Corner', 'Chai Point'],
  shop: [
    'Toy World',
    'Balaji Kirana',
    'Lakshmi Sweets',
    'Fancy Bangle Store',
    'Gift Corner',
    'Festival Bazaar',
  ],
};

const FRONTAGE = {
  /** Share of eligible homes that run a business on their ground floor. */
  SHARE: 0.4,
  /** Their walls are at most this many tiles from a road. */
  MAX_ROAD_TILES: 3,
  MIN_CELLS: 12,
  MAX_CELLS: 400,
} as const;

/**
 * Hyderabad's streets are mixed-use: many homes facing a road run a tiffin centre, an Irani
 * café or a shop downstairs. Untagged homes on the street frontage become one, deterministically
 * (OSM rarely maps them). Returns how many were converted.
 */
export function addStreetFrontage(
  g: WorldGrid,
  buildings: Building[],
  roadDistance: Int32Array,
): number {
  let converted = 0;
  for (const b of buildings) {
    if (b.category !== 'house' || placeCategoryFromTags(b.tags) !== null || b.name !== null)
      continue;
    if (b.cells.length < FRONTAGE.MIN_CELLS || b.cells.length > FRONTAGE.MAX_CELLS) continue;
    let nearest = Infinity;
    for (const wall of b.walls) {
      const [x, y] = g.xy(wall);
      for (const [dx, dy] of DIRS4) {
        if (!g.inBounds(x + dx, y + dy)) continue;
        const d = roadDistance[g.idx(x + dx, y + dy)] ?? -1;
        if (d >= 0) nearest = Math.min(nearest, d);
      }
    }
    if (nearest > FRONTAGE.MAX_ROAD_TILES) continue;
    const roll = cellNoise(b.id, 7, 141);
    if (roll >= FRONTAGE.SHARE) continue;
    const kind =
      roll < FRONTAGE.SHARE * 0.45 ? 'food' : roll < FRONTAGE.SHARE * 0.7 ? 'cafe' : 'shop';
    const names = FRONTAGE_NAMES[kind];
    b.category = kind;
    b.name = names[Math.floor(cellNoise(b.id, 8, 142) * names.length)] ?? null;
    converted++;
  }
  return converted;
}

export function paintBuilding(g: WorldGrid, b: Building): void {
  const style = BUILDING_STYLES[b.category];
  const { wall, sideWall } = buildingLook(b);
  for (const i of b.cells) {
    g.ground[i] = style.floor;
    if (g.cell[i] !== CELL.WALL) continue;
    // Windows go on the south facade, the one the ¾ view shows from the street.
    const [x, y] = g.xy(i);
    const south = !g.inBounds(x, y + 1) || g.building[g.idx(x, y + 1)] !== b.id;
    g.decor[i] = south ? wall : sideWall;
  }
}

export function placeDoors(g: WorldGrid, b: Building, roadDistance: Int32Array): Door[] {
  const candidates: (Door & { score: number; offCentre: number })[] = [];
  for (const wall of b.walls) {
    const [x, y] = g.xy(wall);
    for (const [dx, dy] of DIRS4) {
      if (!g.inBounds(x + dx, y + dy) || !g.inBounds(x - dx, y - dy)) continue;
      const outside = g.idx(x + dx, y + dy);
      const inside = g.idx(x - dx, y - dy);
      if (!g.isWalkableOutside(outside)) continue;
      if (g.cell[inside] !== CELL.FLOOR || g.building[inside] !== b.id) continue;
      const d = roadDistance[outside] ?? -1;
      candidates.push({
        wall,
        outside,
        score: d < 0 ? Number.MAX_SAFE_INTEGER : d,
        // Prefer entrances near the middle of a facade rather than at corners.
        offCentre: Math.abs(dx === 0 ? x - b.centre.x : y - b.centre.y),
      });
    }
  }
  candidates.sort((p, q) => p.score - q.score || p.offCentre - q.offCentre || p.wall - q.wall);

  const maxDoors = Math.min(
    TUNING.MAX_DOORS,
    Math.max(1, Math.round(b.walls.length / TUNING.WALL_TILES_PER_DOOR)),
  );
  const chosen: Door[] = [];
  for (const c of candidates) {
    if (chosen.length >= maxDoors) break;
    const [cx, cy] = g.xy(c.wall);
    const tooClose = chosen.some((d) => {
      const [dx, dy] = g.xy(d.wall);
      return Math.max(Math.abs(dx - cx), Math.abs(dy - cy)) < TUNING.DOOR_SPACING;
    });
    if (!tooClose) chosen.push({ wall: c.wall, outside: c.outside });
  }

  for (const door of chosen) {
    g.decor[door.wall] = NO_TILE;
    g.cell[door.wall] = CELL.DOOR;
    g.reserveAround(door.outside);
  }
  return chosen;
}

/** Display windows / awnings on the facade either side of each entrance (shops, food). */
export function addFrontage(g: WorldGrid, b: Building, doors: readonly Door[]): void {
  const frontage = BUILDING_STYLES[b.category].frontage;
  if (frontage === undefined) return;
  for (const door of doors) {
    const [wx, wy] = g.xy(door.wall);
    const [ox, oy] = g.xy(door.outside);
    const [nx, ny] = [ox - wx, oy - wy]; // outward normal
    const [tx, ty] = [ny, nx]; // along the facade
    for (const side of [-1, 1]) {
      for (let k = 1; k <= TUNING.FRONTAGE_REACH; k++) {
        const x = wx + tx * side * k;
        const y = wy + ty * side * k;
        if (!g.inBounds(x, y) || !g.inBounds(x + nx, y + ny)) break;
        const i = g.idx(x, y);
        if (g.cell[i] !== CELL.WALL || g.building[i] !== b.id) break;
        if (!g.isWalkableOutside(g.idx(x + nx, y + ny))) break; // only on the street-facing side
        g.decor[i] = frontage;
      }
    }
  }
}

/**
 * Furnishes the interior on a 3-tile grid. A cell is only used if all 8 neighbours are floor
 * and it is away from the entrances, so 2-tile aisles keep every room reachable.
 */
export function furnish(g: WorldGrid, b: Building, doors: readonly Door[]): number {
  const { furniture } = BUILDING_STYLES[b.category];
  if (furniture.length === 0) return 0;
  let minX = Infinity;
  let minY = Infinity;
  for (const i of b.cells) {
    const [x, y] = g.xy(i);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
  }
  const doorCells = doors.map((d) => g.xy(d.wall));
  const isFloor = (x: number, y: number) =>
    g.inBounds(x, y) && g.cell[g.idx(x, y)] === CELL.FLOOR && g.building[g.idx(x, y)] === b.id;

  let placed = 0;
  for (const i of b.cells) {
    const [x, y] = g.xy(i);
    const s = TUNING.FURNITURE_SPACING;
    if ((x - minX) % s !== 1 || (y - minY) % s !== 1 || g.cell[i] !== CELL.FLOOR) continue;
    if (doorCells.some(([dx, dy]) => Math.max(Math.abs(dx - x), Math.abs(dy - y)) <= 2)) continue;
    let enclosed = true;
    for (let oy = -1; oy <= 1 && enclosed; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        if (!isFloor(x + ox, y + oy)) {
          enclosed = false;
          break;
        }
      }
    }
    if (!enclosed) continue;
    const tile = furniture[Math.floor(cellNoise(x, y, 7 + b.id) * furniture.length)];
    if (tile === undefined) continue;
    g.placeProp(i, tile);
    placed++;
  }
  return placed;
}

/**
 * Paves a short walkway (driveway) from a door to the nearest road over grass or dirt, following
 * the road-distance field downhill. Keeps it clear of trees and stalls. Returns tiles paved.
 */
export function paveWalkway(g: WorldGrid, from: number, roadDistance: Int32Array): number {
  const unpaved = new Set<number>([TILE.GRASS, TILE.GRASS_TUFT, TILE.FLOWERS, TILE.DIRT]);
  let i = from;
  let paved = 0;
  for (let step = 0; step < TUNING.WALKWAY_MAX; step++) {
    const d = roadDistance[i] ?? -1;
    if (d <= 0) break;
    if (unpaved.has(g.ground[i] ?? -1)) {
      g.ground[i] = TILE.STONE;
      paved++;
    }
    g.reserved[i] = 1;
    const [x, y] = g.xy(i);
    let next = -1;
    for (const [dx, dy] of DIRS4) {
      if (!g.inBounds(x + dx, y + dy)) continue;
      const n = g.idx(x + dx, y + dy);
      if ((roadDistance[n] ?? -1) === d - 1) {
        next = n;
        break;
      }
    }
    if (next < 0) break;
    i = next;
  }
  return paved;
}

/** What ends up on a building's terrace, by use (counts scale with the roof size). */
interface RoofRecipe {
  readonly tank?: number;
  readonly ac?: number;
  readonly vent?: number;
  readonly panel?: number;
  /** Rows of solar panels, each `solarLength` tiles long. */
  readonly solar?: number;
  readonly solarLength?: number;
  /** Clothes lines (3 tiles each). */
  readonly laundry?: number;
}

function roofRecipe(category: PlaceCategory, cells: number, noise: number): RoofRecipe {
  const per = (n: number, cap: number) => Math.min(cap, Math.floor(cells / n));
  switch (category) {
    case 'office':
      // IT campuses: rows of HVAC units, exhausts and solar arrays on large terraces.
      return {
        tank: 1 + per(400, 4),
        ac: Math.max(1, per(18, 80)),
        vent: per(60, 20),
        solar: per(90, 16),
        solarLength: 4,
      };
    case 'hotel':
      return { tank: 2, ac: Math.max(1, per(30, 6)), solar: cells >= 30 ? 1 : 0, solarLength: 3 };
    case 'pg':
      return { tank: Math.max(1, per(40, 3)), laundry: cells >= 60 ? 2 : 1 };
    case 'house':
      return {
        tank: cells >= 40 ? 2 : 1,
        laundry: noise < 0.6 ? 1 : 0,
        solar: noise > 0.55 ? 1 : 0,
        solarLength: 2,
      };
    case 'shop':
    case 'gym':
      return { tank: 1, ac: 1 + per(40, 4) };
    case 'food':
    case 'cafe':
      // Kitchen exhausts.
      return { tank: 1, ac: 1, vent: 2 };
    case 'bank':
    case 'health':
    case 'education':
      return { tank: 1, ac: 1 + per(40, 4), panel: 1 };
    case 'community':
    case 'worship':
      return { tank: 1 };
    case 'fuel':
    case 'stall':
      return {};
  }
}

/**
 * Puts props on a terrace's inner tiles, spaced apart (deterministic per building). Runs (clothes
 * lines, solar rows) go first since they need the most room.
 */
function decorateRoof(
  g: WorldGrid,
  b: Building,
  inner: readonly number[],
  roof: RoofStyle,
): number {
  if (inner.length === 0) return 0;
  const recipe = roofRecipe(b.category, inner.length, cellNoise(b.id, 1, 93));
  const free = new Set(inner);
  const used = new Set<number>();
  const order = [...inner].sort((p, q) => {
    const [px, py] = g.xy(p);
    const [qx, qy] = g.xy(q);
    return cellNoise(px, py, 94 + b.id) - cellNoise(qx, qy, 94 + b.id);
  });
  // A prop needs its cell and every neighbour to be free of other props (one-tile gaps).
  const canUse = (x: number, y: number): boolean => {
    if (!g.inBounds(x, y) || !free.has(g.idx(x, y))) return false;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        if (g.inBounds(x + ox, y + oy) && used.has(g.idx(x + ox, y + oy))) return false;
      }
    }
    return true;
  };
  let placed = 0;
  const placeRun = (props: readonly RoofProp[], count: number) => {
    let left = count;
    for (const start of order) {
      if (left <= 0) return;
      const [x, y] = g.xy(start);
      if (!props.every((_, k) => canUse(x + k, y))) continue;
      props.forEach((prop, k) => {
        const i = g.idx(x + k, y);
        g.roof[i] = roofPropTile(roof, prop);
        used.add(i);
      });
      placed += props.length;
      left--;
    }
  };
  placeRun(['laundry-l', 'laundry-m', 'laundry-r'], recipe.laundry ?? 0);
  placeRun(Array<RoofProp>(recipe.solarLength ?? 2).fill('solar'), recipe.solar ?? 0);
  for (const prop of ['tank', 'ac', 'vent', 'panel'] as const) placeRun([prop], recipe[prop] ?? 0);
  return placed;
}

/** Signboard cells: a centred board along the frontage, just above the ground floor. */
function signboardCells(g: WorldGrid, facade: ReadonlySet<number>): Set<number> {
  const bottom = [...facade].filter((i) => {
    const [x, y] = g.xy(i);
    return !g.inBounds(x, y + 1) || !facade.has(g.idx(x, y + 1));
  });
  bottom.sort((p, q) => p - q); // row-major: segments are consecutive indices on one row
  const sign = new Set<number>();
  let start = 0;
  for (let k = 1; k <= bottom.length; k++) {
    const prev = bottom[k - 1];
    const cur = bottom[k];
    const continues =
      prev !== undefined && cur !== undefined && cur === prev + 1 && g.xy(cur)[1] === g.xy(prev)[1];
    if (continues) continue;
    const length = k - start;
    if (length >= TUNING.SIGN_MIN) {
      const board = Math.min(length, TUNING.SIGN_MAX);
      const from = start + Math.floor((length - board) / 2);
      for (let j = from; j < from + board; j++) {
        const i = bottom[j];
        if (i !== undefined) sign.add(i);
      }
    }
    start = k;
  }
  return sign;
}

export interface RoofResult {
  readonly roofCells: number;
  readonly facadeCells: number;
  readonly roofProps: number;
}

/**
 * Covers the building in the ¾ view used by Kenney's art: the south ground-floor facade stays
 * visible, upper floors appear as facade rows above it (1–3, from the estimated storeys), and a
 * flat terrace with water tanks, AC units, solar panels or clothes lines tops it. Everything on
 * the roofs layer fades out while the player is inside.
 */
export function paintRoof(g: WorldGrid, b: Building, metersPerTile: number): RoofResult {
  const look = buildingLook(b);
  const own = (x: number, y: number) => g.inBounds(x, y) && g.building[g.idx(x, y)] === b.id;
  const isGroundFacade = (i: number) => {
    const [x, y] = g.xy(i);
    const c = g.cell[i];
    return (c === CELL.WALL || c === CELL.DOOR) && !own(x, y + 1);
  };
  const roofed = new Set(b.cells.filter((i) => !isGroundFacade(i)));
  const inRoof = (x: number, y: number) => own(x, y) && roofed.has(g.idx(x, y));

  // Upper floors: the lowest rows of every roofed column, keeping at least 2 rows of terrace.
  const rows = facadeRowsFor(estimateLevels(b, metersPerTile));
  const facade = new Set<number>();
  if (rows > 0) {
    for (const i of roofed) {
      const [x, y] = g.xy(i);
      if (inRoof(x, y + 1)) continue;
      let run = 0;
      while (inRoof(x, y - run)) run++;
      const k = Math.min(rows, run - TUNING.MIN_TERRACE_ROWS);
      for (let j = 0; j < k; j++) facade.add(g.idx(x, y - j));
    }
  }

  const terrace = (x: number, y: number) => inRoof(x, y) && !facade.has(g.idx(x, y));
  const inner: number[] = [];
  for (const i of roofed) {
    if (facade.has(i)) continue;
    const [x, y] = g.xy(i);
    const mask =
      (terrace(x, y - 1) ? ROOF.N : 0) |
      (terrace(x + 1, y) ? ROOF.E : 0) |
      (terrace(x, y + 1) ? ROOF.S : 0) |
      (terrace(x - 1, y) ? ROOF.W : 0);
    g.roof[i] = roofTile(look.roof, mask);
    if (mask === (ROOF.N | ROOF.E | ROOF.S | ROOF.W)) inner.push(i);
  }

  const sign = look.sign ? signboardCells(g, facade) : new Set<number>();
  const inSet = (set: ReadonlySet<number>, x: number, y: number) =>
    own(x, y) && set.has(g.idx(x, y));
  for (const i of facade) {
    const [x, y] = g.xy(i);
    const signKind = sign.has(i) ? look.sign : undefined;
    const group = signKind ? sign : facade;
    const part = facadePartFor(inSet(group, x - 1, y), inSet(group, x + 1, y));
    g.roof[i] = facadeTile(signKind ?? look.facade, part);
  }

  const roofProps = decorateRoof(g, b, inner, look.roof);
  return { roofCells: roofed.size - facade.size, facadeCells: facade.size, roofProps };
}
