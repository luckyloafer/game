import type { ItemId } from '../items/items';
import { CAROLER_LOOKS, looksFor, SANTA_LOOK } from '../npc/looks';
import { CHRISTMAS_ROLES, npcRole, type NpcRole } from '../npc/roles';
import type { RoadSurface } from '../world/roads';
import {
  CAR_COLORS,
  carTile,
  FACADE_PART,
  facadeKindOf,
  facadeTile,
  plasterPlainTile,
  plasterWallTile,
  roofPropOf,
  roofPropTile,
  ROOF_STYLES,
  roofStyleOf,
  roofTile,
  SCENERY,
  TILE,
  type FacadeKind,
  type PlasterColor,
  type RoofStyle,
} from '../world/tileset';

/** Terrace items in the palette (a clothes line is the 3-tile `laundry-l/m/r` set). */
export type RoofPropKind = 'tank' | 'ac' | 'vent' | 'panel' | 'solar' | 'laundry';

/** Editable tile layers, bottom to top. */
export const EDIT_LAYERS = ['ground', 'decor', 'roofs', 'above'] as const;
export type EditLayer = (typeof EDIT_LAYERS)[number];

/** One tile of a multi-tile stamp, relative to the cell that was clicked. */
export interface StampPart {
  readonly dx: number;
  readonly dy: number;
  readonly layer: EditLayer;
  readonly tile: number;
}

export type EditorObjectKind = 'spawn' | 'door' | 'sign' | 'item' | 'npc';

export type PaletteTool =
  | { readonly kind: 'tile'; readonly layer: EditLayer; readonly tile: number }
  /** Several tiles placed together; the footprint is `width` x `height` cells. */
  | {
      readonly kind: 'stamp';
      readonly parts: readonly StampPart[];
      readonly width: number;
      readonly height: number;
    }
  /** Autotiled building roof: edges and corners follow the neighbouring roof cells. */
  | { readonly kind: 'roof'; readonly style: RoofStyle }
  /** Upper-floor facade or signboard: picks its left/middle/right piece from its neighbours. */
  | { readonly kind: 'facade'; readonly facade: FacadeKind }
  /** Terrace item placed on (and matching) the roof under it; clothes lines are 3 tiles wide. */
  | { readonly kind: 'roof-prop'; readonly prop: RoofPropKind }
  | {
      readonly kind: 'road';
      readonly surface: RoadSurface;
      readonly widthPx: number;
      readonly centerLine: boolean;
    }
  | {
      readonly kind: 'object';
      readonly object: EditorObjectKind;
      readonly itemId?: ItemId;
      readonly role?: NpcRole;
    };

export const PALETTE_GROUPS = [
  { id: 'ground', label: 'Ground' },
  { id: 'floors', label: 'Floors' },
  { id: 'walls', label: 'Walls' },
  { id: 'facades', label: 'Facades' },
  { id: 'furniture', label: 'Furniture' },
  { id: 'nature', label: 'Nature' },
  { id: 'street', label: 'Street' },
  { id: 'roofs', label: 'Roofs' },
  { id: 'roads', label: 'Roads' },
  { id: 'objects', label: 'Objects' },
  { id: 'people', label: 'People' },
] as const;
export type PaletteGroupId = (typeof PALETTE_GROUPS)[number]['id'];

export interface PaletteEntry {
  /** Stable id, e.g. "tile:grass", "stamp:tree", "roof:red", "road:main", "object:door". */
  readonly id: string;
  readonly name: string;
  readonly group: PaletteGroupId;
  /** Tile drawn as the swatch; roads and objects are previewed by the client instead. */
  readonly previewTile: number | null;
  readonly tool: PaletteTool;
  /** Optional one-line help shown when the entry is selected. */
  readonly hint?: string;
}

const tile = (
  key: string,
  name: string,
  group: PaletteGroupId,
  layer: EditLayer,
  id: number,
  hint?: string,
): PaletteEntry => ({
  id: `tile:${key}`,
  name,
  group,
  previewTile: id,
  tool: { kind: 'tile', layer, tile: id },
  ...(hint ? { hint } : {}),
});

/** A prop with something drawn above it (tree canopy, stall umbrella), one cell up. */
const tallStamp = (
  key: string,
  name: string,
  group: PaletteGroupId,
  base: number,
  top: number,
): PaletteEntry => ({
  id: `stamp:${key}`,
  name,
  group,
  previewTile: base,
  tool: {
    kind: 'stamp',
    width: 1,
    height: 2,
    parts: [
      { dx: 0, dy: 0, layer: 'decor', tile: base },
      { dx: 0, dy: -1, layer: 'above', tile: top },
    ],
  },
});

const car = (color: number, name: string): PaletteEntry => ({
  id: `stamp:car-${CAR_COLORS[color] ?? color}`,
  name,
  group: 'street',
  previewTile: carTile(color, 2),
  tool: {
    kind: 'stamp',
    width: 2,
    height: 2,
    parts: ([0, 1, 2, 3] as const).map((part) => ({
      dx: part % 2,
      dy: Math.floor(part / 2),
      layer: 'decor' as const,
      tile: carTile(color, part),
    })),
  },
});

const ROOF_NAMES: Readonly<Record<RoofStyle, string>> = {
  red: 'Red tiles',
  grey: 'Grey slate',
  light: 'Light concrete',
  beige: 'Sand tiles',
};

const ROAD_HINT = 'Click to add points · double-click or Enter to finish · Esc to cancel';

const PEOPLE_HINT =
  'Works at nearby furniture (desks, stoves, counters, stalls) · stays inside the building they start in';
const PEOPLE_IN_PALETTE: readonly NpcRole[] = [
  'resident',
  'office-worker',
  'shopkeeper',
  'customer',
  'cook',
  'waiter',
  'diner',
  'vendor',
  'guard',
  'receptionist',
  'banker',
  'doctor',
  'patient',
  'teacher',
  'student',
  'trainer',
  'member',
  'warden',
  'cleaner',
  'devotee',
  'attendant',
  'pedestrian',
  'jogger',
  // Only appear while Christmas is switched on.
  'santa',
  'caroler',
  'cake-vendor',
  'visitor',
];

/** The look shown for a role in the palette (and given to newly placed people). */
export function defaultLookFor(role: NpcRole): number {
  if (role === 'santa') return SANTA_LOOK;
  if (role === 'caroler') return CAROLER_LOOKS[0] ?? SANTA_LOOK;
  const options = looksFor(npcRole(role).bases);
  // A stable, role-specific pick so the palette shows a varied crowd.
  let h = 0;
  for (let i = 0; i < role.length; i++) h = (Math.imul(h, 31) + role.charCodeAt(i)) | 0;
  return options[Math.abs(h) % Math.max(1, options.length)] ?? 0;
}

const plasterWall = (color: PlasterColor, name: string): PaletteEntry =>
  tile(
    `plaster-${color}`,
    name,
    'walls',
    'decor',
    plasterWallTile(color),
    'Ground floor with a grilled window',
  );

const FACADE_HINT = 'Upper floors, above the ground-floor wall · ends join up automatically';
const facade = (kind: FacadeKind, name: string, hint = FACADE_HINT): PaletteEntry => ({
  id: `facade:${kind}`,
  name,
  group: 'facades',
  previewTile: facadeTile(kind, FACADE_PART.SINGLE),
  tool: { kind: 'facade', facade: kind },
  hint,
});

const SIGN_HINT = 'Shop signboard just above the ground floor · drag along the frontage';
const ROOF_PROP_HINT = 'Place on a roof · takes the colour of the roof under it';
const roofProp = (prop: RoofPropKind, name: string, preview: number): PaletteEntry => ({
  id: `roof-prop:${prop}`,
  name,
  group: 'roofs',
  previewTile: preview,
  tool: { kind: 'roof-prop', prop },
  hint: ROOF_PROP_HINT,
});

export const PALETTE: readonly PaletteEntry[] = [
  // Ground
  tile('grass', 'Grass', 'ground', 'ground', TILE.GRASS),
  tile('grass-tuft', 'Tall grass', 'ground', 'ground', TILE.GRASS_TUFT),
  tile('flowers', 'Flowers', 'ground', 'ground', TILE.FLOWERS),
  tile('path', 'Dirt path', 'ground', 'ground', TILE.PATH),
  tile('dirt', 'Dirt', 'ground', 'ground', TILE.DIRT),
  tile('sand', 'Sand', 'ground', 'ground', TILE.SAND),
  tile('stone', 'Stone paving', 'ground', 'ground', TILE.STONE),
  tile('concrete', 'Concrete', 'ground', 'ground', TILE.CONCRETE),
  tile('asphalt', 'Asphalt', 'ground', 'ground', TILE.ASPHALT),
  tile('water', 'Water', 'ground', 'ground', TILE.WATER, 'Blocks movement'),
  tile('water-walkable', 'Shallow water', 'ground', 'ground', TILE.WATER_WALKABLE, 'Walkable'),
  // Floors
  tile('floor', 'Wood floor', 'floors', 'ground', TILE.FLOOR),
  tile('office-floor', 'Office floor', 'floors', 'ground', TILE.OFFICE_FLOOR),
  tile('checker-floor', 'Checker floor', 'floors', 'ground', TILE.CHECKER_FLOOR),
  tile('carpet', 'Carpet', 'floors', 'ground', TILE.CARPET),
  tile('clinic-floor', 'Clinic floor', 'floors', 'ground', TILE.CLINIC_FLOOR),
  // Walls
  tile('wall', 'Stone wall', 'walls', 'decor', TILE.WALL),
  tile('brick-wall', 'Brick wall', 'walls', 'decor', TILE.BRICK_WALL),
  tile('plaster-wall', 'Plaster wall', 'walls', 'decor', TILE.PLASTER_WALL),
  tile('white-wall', 'White wall', 'walls', 'decor', TILE.WHITE_WALL),
  tile('glass-wall', 'Glass wall', 'walls', 'decor', TILE.GLASS_WALL),
  tile('shop-window', 'Shop window', 'walls', 'decor', TILE.SHOP_WINDOW),
  tile('awning', 'Awning', 'walls', 'decor', TILE.AWNING),
  tile('fence', 'Fence', 'walls', 'decor', TILE.FENCE),
  plasterWall('cream', 'Cream plaster'),
  plasterWall('yellow', 'Yellow plaster'),
  plasterWall('sky', 'Sky-blue plaster'),
  plasterWall('peach', 'Peach plaster'),
  tile('plaster-cream-plain', 'Cream plaster (plain)', 'walls', 'decor', plasterPlainTile('cream')),
  tile(
    'plaster-yellow-plain',
    'Yellow plaster (plain)',
    'walls',
    'decor',
    plasterPlainTile('yellow'),
  ),
  tile('plaster-sky-plain', 'Sky-blue plaster (plain)', 'walls', 'decor', plasterPlainTile('sky')),
  tile('plaster-peach-plain', 'Peach plaster (plain)', 'walls', 'decor', plasterPlainTile('peach')),
  // Facades (upper floors) and signboards
  facade('glass', 'Glass curtain wall'),
  facade('white', 'White with window grid'),
  facade('brick', 'Brick with windows'),
  facade('cream', 'Cream plaster floors'),
  facade('yellow', 'Yellow plaster floors'),
  facade('sky', 'Sky-blue plaster floors'),
  facade('peach', 'Peach plaster floors'),
  facade('sign-brick', 'Signboard (orange, brick)', SIGN_HINT),
  facade('sign-white', 'Signboard (green, white)', SIGN_HINT),
  facade('sign-cream', 'Signboard (teal, cream)', SIGN_HINT),
  // Furniture
  tile('table', 'Table', 'furniture', 'decor', TILE.TABLE),
  tile('dining-table', 'Dining table', 'furniture', 'decor', TILE.DINING_TABLE),
  tile('bed', 'Bed', 'furniture', 'decor', TILE.BED),
  tile('bunk-bed', 'Bunk bed', 'furniture', 'decor', TILE.BUNK_BED),
  tile('sofa', 'Sofa', 'furniture', 'decor', TILE.SOFA),
  tile('shelf', 'Shelf', 'furniture', 'decor', TILE.SHELF),
  tile('counter', 'Counter', 'furniture', 'decor', TILE.COUNTER),
  tile('desk-pc', 'Desk with PC', 'furniture', 'decor', TILE.DESK_PC),
  tile('school-desk', 'School desk', 'furniture', 'decor', TILE.SCHOOL_DESK),
  tile('stove', 'Stove', 'furniture', 'decor', TILE.STOVE),
  tile('gym-rack', 'Gym rack', 'furniture', 'decor', TILE.GYM_RACK),
  tile('hospital-bed', 'Hospital bed', 'furniture', 'decor', TILE.HOSPITAL_BED),
  tile('plant-pot', 'Potted plant', 'furniture', 'decor', TILE.PLANT_POT),
  // Nature
  tallStamp('tree', 'Neem tree', 'nature', TILE.TREE_TRUNK, TILE.TREE_CANOPY),
  tallStamp('tree-light', 'Ashoka tree', 'nature', SCENERY.TREE_LIGHT, SCENERY.TREE_LIGHT_TOP),
  tallStamp(
    'tree-gulmohar',
    'Gulmohar',
    'nature',
    SCENERY.TREE_GULMOHAR,
    SCENERY.TREE_GULMOHAR_TOP,
  ),
  tallStamp('tree-teal', 'Rain tree', 'nature', SCENERY.TREE_TEAL, SCENERY.TREE_TEAL_TOP),
  tallStamp('tree-cypress', 'Cypress', 'nature', SCENERY.TREE_CYPRESS, SCENERY.TREE_CYPRESS_TOP),
  tile('bush', 'Bush', 'nature', 'decor', TILE.BUSH),
  tile('bush-lime', 'Shrub', 'nature', 'decor', SCENERY.BUSH_LIME),
  tile('bush-flowering', 'Bougainvillea', 'nature', 'decor', SCENERY.BUSH_FLOWERING),
  tile('potted-tree', 'Potted tree', 'nature', 'decor', SCENERY.POTTED_TREE),
  tile('canopy', 'Tree canopy', 'nature', 'above', TILE.TREE_CANOPY, 'Drawn above characters'),
  // Street
  tallStamp('tea-stall', 'Tea stall', 'street', TILE.STALL_TEA, TILE.STALL_TEA_TOP),
  tallStamp('fruit-stall', 'Fruit stall', 'street', TILE.STALL_FRUIT, TILE.STALL_FRUIT_TOP),
  tallStamp('veg-stall', 'Vegetable stall', 'street', SCENERY.VEG_STALL, SCENERY.VEG_STALL_TOP),
  tallStamp('juice-stall', 'Juice stall', 'street', SCENERY.STALL_JUICE, SCENERY.STALL_JUICE_TOP),
  tile('fruit-crates', 'Fruit crates', 'street', 'decor', SCENERY.FRUIT_CRATES),
  tile('cart-snack', 'Tiffin cart', 'street', 'decor', SCENERY.CART_SNACK),
  tile('cart-corn', 'Bhutta cart', 'street', 'decor', SCENERY.CART_CORN),
  tile('cart-sweets', 'Snack cart', 'street', 'decor', SCENERY.CART_SWEETS),
  tallStamp('lamp', 'Street light', 'street', SCENERY.LAMP_POST, SCENERY.LAMP_TOP),
  tile('bench-wood', 'Wooden bench', 'street', 'decor', SCENERY.BENCH_WOOD),
  tile('bench-stone', 'Stone bench', 'street', 'decor', SCENERY.BENCH_STONE),
  tile('bin', 'Dustbin', 'street', 'decor', SCENERY.BIN),
  tile('post-box', 'Post box', 'street', 'decor', SCENERY.POST_BOX),
  tile('scooter', 'Scooter', 'street', 'decor', SCENERY.SCOOTER),
  {
    id: 'stamp:auto',
    name: 'Auto-rickshaw',
    group: 'street',
    previewTile: SCENERY.AUTO_LEFT,
    tool: {
      kind: 'stamp',
      width: 2,
      height: 1,
      parts: [
        { dx: 0, dy: 0, layer: 'decor', tile: SCENERY.AUTO_LEFT },
        { dx: 1, dy: 0, layer: 'decor', tile: SCENERY.AUTO_RIGHT },
      ],
    },
  },
  tile('atm', 'ATM', 'street', 'decor', TILE.ATM),
  tile('fuel-pump', 'Fuel pump', 'street', 'decor', TILE.FUEL_PUMP),
  tile(
    'signpost',
    'Signpost',
    'street',
    'decor',
    TILE.SIGN,
    'Decoration only; use Objects › Sign for readable text',
  ),
  car(0, 'Green car'),
  car(1, 'Grey car'),
  car(2, 'Orange car'),
  // Roofs
  ...ROOF_STYLES.map((style): PaletteEntry => ({
    id: `roof:${style}`,
    name: ROOF_NAMES[style],
    group: 'roofs',
    // The isolated piece (no neighbours) shows the roof's edges.
    previewTile: roofTile(style, 0),
    tool: { kind: 'roof', style },
    hint: 'Edges join up automatically · faded while the player is inside',
  })),
  roofProp('tank', 'Water tank', roofPropTile('light', 'tank')),
  roofProp('ac', 'AC unit', roofPropTile('light', 'ac')),
  roofProp('vent', 'Exhaust vent', roofPropTile('light', 'vent')),
  roofProp('panel', 'Electrical panel', roofPropTile('light', 'panel')),
  roofProp('solar', 'Solar panel', roofPropTile('light', 'solar')),
  roofProp('laundry', 'Clothes line', roofPropTile('light', 'laundry-m')),
  // Roads (smooth vector roads; water underneath becomes a walkable bridge)
  {
    id: 'road:main',
    name: 'Main road',
    group: 'roads',
    previewTile: null,
    tool: { kind: 'road', surface: 'asphalt', widthPx: 112, centerLine: true },
    hint: ROAD_HINT,
  },
  {
    id: 'road:street',
    name: 'Street',
    group: 'roads',
    previewTile: null,
    tool: { kind: 'road', surface: 'asphalt', widthPx: 72, centerLine: false },
    hint: ROAD_HINT,
  },
  {
    id: 'road:footpath',
    name: 'Footpath',
    group: 'roads',
    previewTile: null,
    tool: { kind: 'road', surface: 'concrete', widthPx: 36, centerLine: false },
    hint: ROAD_HINT,
  },
  {
    id: 'road:dirt',
    name: 'Dirt track',
    group: 'roads',
    previewTile: null,
    tool: { kind: 'road', surface: 'dirt', widthPx: 48, centerLine: false },
    hint: ROAD_HINT,
  },
  // Game objects
  {
    id: 'object:spawn',
    name: 'Player start',
    group: 'objects',
    previewTile: null,
    tool: { kind: 'object', object: 'spawn' },
    hint: 'Where players appear · every map has exactly one',
  },
  {
    id: 'object:door',
    name: 'Door',
    group: 'objects',
    previewTile: null,
    tool: { kind: 'object', object: 'door' },
    hint: 'Opens and closes · can name the building (shop, hotel, PG…)',
  },
  {
    id: 'object:sign',
    name: 'Sign',
    group: 'objects',
    previewTile: TILE.SIGN,
    tool: { kind: 'object', object: 'sign' },
    hint: 'A readable sign · press E next to it in game',
  },
  {
    id: 'object:apple',
    name: 'Apple',
    group: 'objects',
    previewTile: null,
    tool: { kind: 'object', object: 'item', itemId: 'apple' },
  },
  {
    id: 'object:coin',
    name: 'Coins',
    group: 'objects',
    previewTile: null,
    tool: { kind: 'object', object: 'item', itemId: 'coin' },
  },
  // People (each has a job, walks about and talks to the player)
  ...PEOPLE_IN_PALETTE.map((role): PaletteEntry => ({
    id: `npc:${role}`,
    name: npcRole(role).label,
    group: 'people',
    previewTile: null,
    tool: { kind: 'object', object: 'npc', role },
    hint: CHRISTMAS_ROLES.has(role) ? `Christmas only · ${PEOPLE_HINT}` : PEOPLE_HINT,
  })),
];

const BY_ID = new Map(PALETTE.map((entry) => [entry.id, entry]));

export function paletteEntry(id: string): PaletteEntry | undefined {
  return BY_ID.get(id);
}

export function paletteGroup(group: PaletteGroupId): readonly PaletteEntry[] {
  return PALETTE.filter((entry) => entry.group === group);
}

/** Palette entry that places a given tile, for the eyedropper (stamps and roofs included). */
export function paletteEntryForTile(tileId: number): PaletteEntry | undefined {
  const style = roofStyleOf(tileId);
  if (style) return BY_ID.get(`roof:${style}`);
  const facadeKind = facadeKindOf(tileId);
  if (facadeKind) return BY_ID.get(`facade:${facadeKind}`);
  const prop = roofPropOf(tileId)?.prop;
  if (prop) return BY_ID.get(`roof-prop:${prop.startsWith('laundry') ? 'laundry' : prop}`);
  return (
    PALETTE.find((entry) => entry.tool.kind === 'tile' && entry.tool.tile === tileId) ??
    PALETTE.find(
      (entry) => entry.tool.kind === 'stamp' && entry.tool.parts.some((p) => p.tile === tileId),
    )
  );
}
