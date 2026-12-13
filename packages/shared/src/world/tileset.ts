import { TILE_SIZE } from '../constants/game';

/**
 * The single source of truth for the world tileset layout, shared by the content pipeline
 * (art + map importer) and the in-game map editor. Ids are positions in `tilesets/world.png`
 * (row-major, 8 columns). Append new tiles only — never reorder, or every existing map breaks.
 */
export const TILE = {
  GRASS: 0,
  GRASS_TUFT: 1,
  FLOWERS: 2,
  PATH: 3,
  WATER: 4,
  SAND: 5,
  FLOOR: 6,
  WALL: 7,
  TREE_TRUNK: 8,
  TREE_CANOPY: 9,
  BUSH: 10,
  FENCE: 11,
  TABLE: 12,
  SIGN: 13,
  STONE: 14,
  BED: 15,
  ASPHALT: 16,
  CONCRETE: 17,
  OFFICE_FLOOR: 18,
  GLASS_WALL: 19,
  DIRT: 20,
  /** Looks like water but is walkable: placed under bridges (the smooth road is drawn on top). */
  WATER_WALKABLE: 21,
  // Building walls by use
  BRICK_WALL: 22,
  PLASTER_WALL: 23,
  WHITE_WALL: 24,
  SHOP_WINDOW: 25,
  AWNING: 26,
  // Floors by use
  CHECKER_FLOOR: 27,
  CARPET: 28,
  CLINIC_FLOOR: 29,
  // Furniture and street furniture
  SHELF: 30,
  COUNTER: 31,
  DESK_PC: 32,
  DINING_TABLE: 33,
  BUNK_BED: 34,
  STOVE: 35,
  GYM_RACK: 36,
  SCHOOL_DESK: 37,
  HOSPITAL_BED: 38,
  PLANT_POT: 39,
  SOFA: 40,
  STALL_TEA: 41,
  STALL_FRUIT: 42,
  ATM: 43,
  FUEL_PUMP: 44,
  /** Umbrella tops drawn on the `above` layer, one tile above a stall. */
  STALL_TEA_TOP: 45,
  STALL_FRUIT_TOP: 46,
} as const;

export type TileId = (typeof TILE)[keyof typeof TILE];

/** Parked cars: 2x2 tiles each — [top-left, top-right, bottom-left, bottom-right]. */
export const CAR_COLORS = ['green', 'grey', 'orange'] as const;
export const CAR_FIRST = 47;
export const carTile = (color: number, part: 0 | 1 | 2 | 3): number => CAR_FIRST + color * 4 + part;

/**
 * Roofs: one autotile set of 16 tiles per style, indexed by a 4-bit mask of roofed neighbours
 * (N=1, E=2, S=4, W=8) so each roof gets proper edges and corners.
 */
export const ROOF_STYLES = ['red', 'grey', 'light', 'beige'] as const;
export type RoofStyle = (typeof ROOF_STYLES)[number];
export const ROOF_FIRST = CAR_FIRST + CAR_COLORS.length * 4;
export const ROOF = { N: 1, E: 2, S: 4, W: 8 } as const;
export const roofTile = (style: RoofStyle, mask: number): number =>
  ROOF_FIRST + ROOF_STYLES.indexOf(style) * 16 + (mask & 15);

/** The roof style of an autotiled roof tile, or undefined when the tile is not one. */
export function roofStyleOf(tile: number): RoofStyle | undefined {
  if (
    !Number.isInteger(tile) ||
    tile < ROOF_FIRST ||
    tile >= ROOF_FIRST + ROOF_STYLES.length * 16
  ) {
    return undefined;
  }
  return ROOF_STYLES[Math.floor((tile - ROOF_FIRST) / 16)];
}

/**
 * Ground-floor walls in painted plaster (blocking, on the decor layer) — the pastel colours of
 * Hyderabad homes, PGs and hotels. Each has a grilled window under a concrete sunshade.
 */
export const PLASTER_COLORS = ['cream', 'yellow', 'sky', 'peach'] as const;
export type PlasterColor = (typeof PLASTER_COLORS)[number];
export const PLASTER_WALL_FIRST = ROOF_FIRST + ROOF_STYLES.length * 16;
export const plasterWallTile = (color: PlasterColor): number =>
  PLASTER_WALL_FIRST + PLASTER_COLORS.indexOf(color);
/** The same paint without a window: side and back walls (seen from above inside buildings). */
export const PLASTER_PLAIN_FIRST = PLASTER_WALL_FIRST + PLASTER_COLORS.length;
export const plasterPlainTile = (color: PlasterColor): number =>
  PLASTER_PLAIN_FIRST + PLASTER_COLORS.indexOf(color);

/**
 * Upper-floor facades, drawn on the roofs layer between a building's ground floor and its roof
 * so taller buildings look taller (¾ view). Each kind has a single/left/middle/right piece so
 * frontages get proper ends. `sign-*` kinds are shop signboards over that facade.
 */
export const FACADE_KINDS = [
  'glass',
  'brick',
  'white',
  'cream',
  'yellow',
  'sky',
  'peach',
  'sign-brick',
  'sign-white',
  'sign-cream',
] as const;
export type FacadeKind = (typeof FACADE_KINDS)[number];
export const FACADE_PART = { SINGLE: 0, LEFT: 1, MIDDLE: 2, RIGHT: 3 } as const;
export type FacadePart = (typeof FACADE_PART)[keyof typeof FACADE_PART];
export const FACADE_FIRST = PLASTER_PLAIN_FIRST + PLASTER_COLORS.length;
export const facadeTile = (kind: FacadeKind, part: FacadePart): number =>
  FACADE_FIRST + FACADE_KINDS.indexOf(kind) * 4 + part;

/** The facade kind of a tile, or undefined when the tile is not a facade. */
export function facadeKindOf(tile: number): FacadeKind | undefined {
  if (!Number.isInteger(tile) || tile < FACADE_FIRST) return undefined;
  if (tile >= FACADE_FIRST + FACADE_KINDS.length * 4) return undefined;
  return FACADE_KINDS[Math.floor((tile - FACADE_FIRST) / 4)];
}

/** Picks the facade piece from whether the frontage continues to the west/east. */
export const facadePartFor = (west: boolean, east: boolean): FacadePart =>
  west && east
    ? FACADE_PART.MIDDLE
    : west
      ? FACADE_PART.RIGHT
      : east
        ? FACADE_PART.LEFT
        : FACADE_PART.SINGLE;

/**
 * Things on flat terraces (water tanks, AC units, solar panels, clothes lines), baked onto the
 * plain inner roof tile of each roof style so they fade with the roof.
 */
export const ROOF_PROPS = [
  'tank',
  'ac',
  'vent',
  'panel',
  'solar',
  'laundry-l',
  'laundry-m',
  'laundry-r',
] as const;
export type RoofProp = (typeof ROOF_PROPS)[number];
export const ROOF_PROP_FIRST = FACADE_FIRST + FACADE_KINDS.length * 4;
export const roofPropTile = (style: RoofStyle, prop: RoofProp): number =>
  ROOF_PROP_FIRST + ROOF_STYLES.indexOf(style) * ROOF_PROPS.length + ROOF_PROPS.indexOf(prop);

/** Style and prop of a roof-prop tile, or undefined when the tile is not one. */
export function roofPropOf(tile: number): { style: RoofStyle; prop: RoofProp } | undefined {
  if (!Number.isInteger(tile) || tile < ROOF_PROP_FIRST) return undefined;
  const k = tile - ROOF_PROP_FIRST;
  if (k >= ROOF_STYLES.length * ROOF_PROPS.length) return undefined;
  const style = ROOF_STYLES[Math.floor(k / ROOF_PROPS.length)];
  const prop = ROOF_PROPS[k % ROOF_PROPS.length];
  return style && prop ? { style, prop } : undefined;
}

/**
 * Street scenery and extra stalls/vehicles: street lights, benches, bins, post boxes, more tree
 * species, plants, vegetable/fruit/juice stalls, food carts, parked scooters and autos.
 * Two-tile props have a `_TOP` (above layer, drawn over characters) one cell up.
 */
export const SCENERY_FIRST = ROOF_PROP_FIRST + ROOF_STYLES.length * ROOF_PROPS.length;
export const SCENERY = {
  LAMP_POST: SCENERY_FIRST,
  LAMP_TOP: SCENERY_FIRST + 1,
  BENCH_WOOD: SCENERY_FIRST + 2,
  BENCH_STONE: SCENERY_FIRST + 3,
  BIN: SCENERY_FIRST + 4,
  POST_BOX: SCENERY_FIRST + 5,
  VEG_STALL: SCENERY_FIRST + 6,
  VEG_STALL_TOP: SCENERY_FIRST + 7,
  FRUIT_CRATES: SCENERY_FIRST + 8,
  CART_SNACK: SCENERY_FIRST + 9,
  CART_CORN: SCENERY_FIRST + 10,
  CART_SWEETS: SCENERY_FIRST + 11,
  STALL_JUICE: SCENERY_FIRST + 12,
  STALL_JUICE_TOP: SCENERY_FIRST + 13,
  TREE_LIGHT: SCENERY_FIRST + 14,
  TREE_LIGHT_TOP: SCENERY_FIRST + 15,
  TREE_GULMOHAR: SCENERY_FIRST + 16,
  TREE_GULMOHAR_TOP: SCENERY_FIRST + 17,
  TREE_TEAL: SCENERY_FIRST + 18,
  TREE_TEAL_TOP: SCENERY_FIRST + 19,
  TREE_CYPRESS: SCENERY_FIRST + 20,
  TREE_CYPRESS_TOP: SCENERY_FIRST + 21,
  POTTED_TREE: SCENERY_FIRST + 22,
  BUSH_LIME: SCENERY_FIRST + 23,
  BUSH_FLOWERING: SCENERY_FIRST + 24,
  SCOOTER: SCENERY_FIRST + 25,
  AUTO_LEFT: SCENERY_FIRST + 26,
  AUTO_RIGHT: SCENERY_FIRST + 27,
} as const;
export const SCENERY_COUNT = Object.keys(SCENERY).length;

/** Scenery drawn above characters (tree tops, umbrellas); everything else in SCENERY is solid. */
const SCENERY_OVERHEAD: ReadonlySet<number> = new Set([
  SCENERY.LAMP_TOP,
  SCENERY.VEG_STALL_TOP,
  SCENERY.STALL_JUICE_TOP,
  SCENERY.TREE_LIGHT_TOP,
  SCENERY.TREE_GULMOHAR_TOP,
  SCENERY.TREE_TEAL_TOP,
  SCENERY.TREE_CYPRESS_TOP,
]);

/** Tree species as [trunk (decor, solid), top (above)] pairs, including the original tree. */
export const TREE_SPECIES: readonly (readonly [number, number])[] = [
  [8, 9], // TILE.TREE_TRUNK, TILE.TREE_CANOPY
  [SCENERY.TREE_LIGHT, SCENERY.TREE_LIGHT_TOP],
  [SCENERY.TREE_GULMOHAR, SCENERY.TREE_GULMOHAR_TOP],
  [SCENERY.TREE_TEAL, SCENERY.TREE_TEAL_TOP],
  [SCENERY.TREE_CYPRESS, SCENERY.TREE_CYPRESS_TOP],
];

/** Roof style of anything that is part of a roof surface (plain roof or roof prop). */
export function roofSurfaceStyleOf(tile: number): RoofStyle | undefined {
  return roofStyleOf(tile) ?? roofPropOf(tile)?.style;
}

/** Everything solid: walls, water, trees, furniture, stalls, cars. Floors and roofs are not. */
export const COLLIDING_TILES: readonly number[] = [
  TILE.WATER,
  TILE.WALL,
  TILE.TREE_TRUNK,
  TILE.BUSH,
  TILE.FENCE,
  TILE.TABLE,
  TILE.SIGN,
  TILE.BED,
  TILE.GLASS_WALL,
  TILE.BRICK_WALL,
  TILE.PLASTER_WALL,
  TILE.WHITE_WALL,
  TILE.SHOP_WINDOW,
  TILE.AWNING,
  TILE.SHELF,
  TILE.COUNTER,
  TILE.DESK_PC,
  TILE.DINING_TABLE,
  TILE.BUNK_BED,
  TILE.STOVE,
  TILE.GYM_RACK,
  TILE.SCHOOL_DESK,
  TILE.HOSPITAL_BED,
  TILE.PLANT_POT,
  TILE.SOFA,
  TILE.STALL_TEA,
  TILE.STALL_FRUIT,
  TILE.ATM,
  TILE.FUEL_PUMP,
  ...Array.from({ length: CAR_COLORS.length * 4 }, (_, i) => CAR_FIRST + i),
  ...PLASTER_COLORS.map(plasterWallTile),
  ...PLASTER_COLORS.map(plasterPlainTile),
  ...Object.values(SCENERY).filter((t) => !SCENERY_OVERHEAD.has(t)),
];

export const TILESET = {
  /** Tileset name as authored in Tiled; the client looks the image up by this name. */
  name: 'world',
  columns: 8,
  count: SCENERY_FIRST + SCENERY_COUNT,
  tileSize: TILE_SIZE,
  /** Relative to the map files in assets/maps. */
  image: '../tilesets/world.png',
  firstGid: 1,
} as const;

export const TILESET_ROWS = Math.ceil(TILESET.count / TILESET.columns);

/** Global tile id as stored in Tiled layer data (0 = empty). */
export const tileGid = (tile: number): number => tile + TILESET.firstGid;

/** Tile id of a global tile id, or undefined for an empty cell. */
export const tileOfGid = (gid: number): number | undefined =>
  gid >= TILESET.firstGid ? gid - TILESET.firstGid : undefined;
