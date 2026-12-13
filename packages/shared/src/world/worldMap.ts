import { z } from 'zod';
import { LIMITS, TILE_SIZE } from '../constants/game';
import type { DoorInteractable, Interactable } from '../interaction/interactables';
import { isItemId, ITEMS } from '../items/items';
import type { Vec2 } from '../math/vector';
import { NPC_LOOK_COUNT, npcName } from '../npc/looks';
import { NPC_LIMITS, type NpcSpawn } from '../npc/npcSpawn';
import { isNpcRole, NPC_BEHAVIOURS, npcRole, type NpcBehaviour } from '../npc/roles';
import { sanitizeLabel } from '../text/sanitize';
import { CollisionGrid } from './CollisionGrid';
import { isPlaceCategory, type PlaceInfo } from './places';
import { standingPointInTile } from './reachability';
import { TILESET } from './tileset';

/** Tiled stores flip/rotation flags in the top 4 bits of each GID. */
const GID_MASK = 0x0fffffff;

export const LAYER_NAMES = {
  GROUND: 'ground',
  DECOR: 'decor',
  ROOFS: 'roofs',
  ABOVE: 'above',
  OBJECTS: 'objects',
} as const;

const intSchema = z.number().int();
const dimensionSchema = intSchema.min(1).max(LIMITS.MAP_MAX_TILES_PER_SIDE);

const propertySchema = z.object({
  name: z.string(),
  type: z.string().optional(),
  value: z.union([z.string(), z.number(), z.boolean()]),
});

const tileLayerSchema = z.object({
  type: z.literal('tilelayer'),
  name: z.string(),
  width: dimensionSchema,
  height: dimensionSchema,
  data: z.array(intSchema.nonnegative().max(0xffffffff)),
});

const mapObjectSchema = z.object({
  id: intSchema.positive(),
  name: z.string().optional(),
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative().optional(),
  height: z.number().nonnegative().optional(),
  properties: z.array(propertySchema).optional(),
});

const objectLayerSchema = z.object({
  type: z.literal('objectgroup'),
  name: z.string(),
  objects: z.array(mapObjectSchema),
});

const tilesetSchema = z.object({
  firstgid: intSchema.positive(),
  name: z.string().min(1),
  tilewidth: z.literal(TILE_SIZE),
  tileheight: z.literal(TILE_SIZE),
  tilecount: intSchema.positive(),
  columns: intSchema.positive(),
  image: z.string().min(1),
  tiles: z
    .array(
      z.object({ id: intSchema.nonnegative(), properties: z.array(propertySchema).optional() }),
    )
    .optional(),
});

const tiledMapSchema = z.object({
  orientation: z.literal('orthogonal'),
  infinite: z.literal(false),
  width: dimensionSchema,
  height: dimensionSchema,
  tilewidth: z.literal(TILE_SIZE),
  tileheight: z.literal(TILE_SIZE),
  layers: z.array(z.discriminatedUnion('type', [tileLayerSchema, objectLayerSchema])),
  tilesets: z.array(tilesetSchema).min(1),
});

type TiledProperty = z.infer<typeof propertySchema>;
type TiledObject = z.infer<typeof mapObjectSchema>;

export interface WorldMapData {
  readonly widthTiles: number;
  readonly heightTiles: number;
  readonly tileSize: number;
  /** 1 = blocked, row-major, length widthTiles * heightTiles. */
  readonly staticBlocked: Uint8Array;
  /**
   * Decor layer as tile ids of the game tileset (0-based, -1 = empty or another tileset),
   * row-major. Lets the server find furniture and facades without a rendering engine.
   */
  readonly decor: Int16Array;
  /** 1 where the roofs layer has a tile (inside a building), row-major. */
  readonly roofed: Uint8Array;
  readonly spawn: Vec2;
  readonly interactables: readonly Interactable[];
  /** People living and working in the map. */
  readonly npcs: readonly NpcSpawn[];
}

export class MapParseError extends Error {
  override readonly name = 'MapParseError';
}

function getProperty(props: readonly TiledProperty[] | undefined, name: string) {
  return props?.find((p) => p.name === name)?.value;
}

function objectCentre(obj: TiledObject): Vec2 {
  return { x: obj.x + (obj.width ?? 0) / 2, y: obj.y + (obj.height ?? 0) / 2 };
}

/** Optional `placeCategory` / `placeName` properties linking an object to a real-world place. */
function parsePlace(obj: TiledObject, where: string): { place?: PlaceInfo } {
  const category = getProperty(obj.properties, 'placeCategory');
  const name = getProperty(obj.properties, 'placeName');
  if (category === undefined) {
    if (name !== undefined) throw new MapParseError(`${where}: "placeName" needs "placeCategory"`);
    return {};
  }
  if (typeof category !== 'string' || !isPlaceCategory(category)) {
    throw new MapParseError(`${where}: unknown "placeCategory"`);
  }
  if (name !== undefined && (typeof name !== 'string' || name.trim() === '' || name.length > 80)) {
    throw new MapParseError(`${where}: "placeName" must be 1-80 characters`);
  }
  return { place: { category, name: typeof name === 'string' ? name : null } };
}

function parseInteractable(
  obj: TiledObject,
  kind: string,
  map: { widthTiles: number; heightTiles: number },
): Interactable {
  const position = objectCentre(obj);
  const where = `object #${obj.id} (${kind})`;

  switch (kind) {
    case 'sign': {
      const text = getProperty(obj.properties, 'text');
      if (typeof text !== 'string' || text.trim().length === 0) {
        throw new MapParseError(`${where}: missing string property "text"`);
      }
      if (text.length > LIMITS.SIGN_TEXT_MAX) {
        throw new MapParseError(`${where}: text exceeds ${LIMITS.SIGN_TEXT_MAX} characters`);
      }
      return { kind, id: obj.id, position, text, ...parsePlace(obj, where) };
    }
    case 'door': {
      const tileX = Math.floor(position.x / TILE_SIZE);
      const tileY = Math.floor(position.y / TILE_SIZE);
      if (tileX < 0 || tileY < 0 || tileX >= map.widthTiles || tileY >= map.heightTiles) {
        throw new MapParseError(`${where}: outside map bounds`);
      }
      const open = getProperty(obj.properties, 'open') ?? false;
      if (typeof open !== 'boolean') {
        throw new MapParseError(`${where}: property "open" must be a boolean`);
      }
      return {
        kind,
        id: obj.id,
        // Snap to the tile centre so client and server agree exactly.
        position: { x: (tileX + 0.5) * TILE_SIZE, y: (tileY + 0.5) * TILE_SIZE },
        tileX,
        tileY,
        initiallyOpen: open,
        ...parsePlace(obj, where),
      };
    }
    case 'item': {
      const itemId = getProperty(obj.properties, 'itemId');
      if (typeof itemId !== 'string' || !isItemId(itemId)) {
        throw new MapParseError(`${where}: unknown or missing "itemId"`);
      }
      const quantity = getProperty(obj.properties, 'quantity') ?? 1;
      if (
        typeof quantity !== 'number' ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > ITEMS[itemId].maxStack
      ) {
        throw new MapParseError(`${where}: invalid "quantity"`);
      }
      return { kind, id: obj.id, position, itemId, quantity };
    }
    default:
      throw new MapParseError(`${where}: unknown kind`);
  }
}

function parseNpc(obj: TiledObject, map: { widthTiles: number; heightTiles: number }): NpcSpawn {
  const where = `object #${obj.id} (npc)`;
  const centre = objectCentre(obj);
  const tileX = Math.floor(centre.x / TILE_SIZE);
  const tileY = Math.floor(centre.y / TILE_SIZE);
  if (tileX < 0 || tileY < 0 || tileX >= map.widthTiles || tileY >= map.heightTiles) {
    throw new MapParseError(`${where}: outside map bounds`);
  }
  const role = getProperty(obj.properties, 'role');
  if (typeof role !== 'string' || !isNpcRole(role)) {
    throw new MapParseError(`${where}: unknown or missing "role"`);
  }
  const roleDef = npcRole(role);
  const look = getProperty(obj.properties, 'look') ?? 0;
  if (typeof look !== 'number' || !Number.isInteger(look) || look < 0 || look >= NPC_LOOK_COUNT) {
    throw new MapParseError(`${where}: "look" must be 0-${NPC_LOOK_COUNT - 1}`);
  }
  const rawName = getProperty(obj.properties, 'name');
  if (
    rawName !== undefined &&
    (typeof rawName !== 'string' || rawName.length > NPC_LIMITS.NAME_MAX)
  ) {
    throw new MapParseError(`${where}: "name" must be at most ${NPC_LIMITS.NAME_MAX} characters`);
  }
  const name = typeof rawName === 'string' ? sanitizeLabel(rawName, NPC_LIMITS.NAME_MAX) : '';
  const behaviour = getProperty(obj.properties, 'behaviour') ?? roleDef.behaviour;
  if (typeof behaviour !== 'string' || !(NPC_BEHAVIOURS as readonly string[]).includes(behaviour)) {
    throw new MapParseError(`${where}: unknown "behaviour"`);
  }
  const radius = getProperty(obj.properties, 'radius') ?? roleDef.radius;
  if (
    typeof radius !== 'number' ||
    !Number.isInteger(radius) ||
    radius < 1 ||
    radius > NPC_LIMITS.RADIUS_MAX
  ) {
    throw new MapParseError(`${where}: "radius" must be 1-${NPC_LIMITS.RADIUS_MAX}`);
  }
  return {
    id: obj.id,
    tileX,
    tileY,
    position: standingPointInTile({ x: tileX, y: tileY }),
    role,
    name: name || npcName(look, (obj.id * 0.6180339887) % 1),
    look,
    behaviour: behaviour as NpcBehaviour,
    radius,
    ...parsePlace(obj, where),
  };
}

/**
 * Validates and converts a Tiled JSON map (embedded tilesets, CSV/array encoding) into
 * engine-agnostic world data. Treat map files as untrusted input.
 *
 * Conventions:
 *  - Tiles with boolean property `collides = true` block movement (any tile layer).
 *  - Objects with string property `kind` are game objects: `spawn`, `sign`, `door`, `item`,
 *    `npc` (a person: `role`, optional `name`, `look`, `behaviour`, `radius`, place).
 */
export function parseWorldMap(json: unknown): WorldMapData {
  const result = tiledMapSchema.safeParse(json);
  if (!result.success) {
    throw new MapParseError(`Invalid Tiled map:\n${z.prettifyError(result.error)}`);
  }
  const map = result.data;
  const widthTiles = map.width;
  const heightTiles = map.height;
  const cellCount = widthTiles * heightTiles;

  const gidRanges = map.tilesets.map((ts) => ({
    first: ts.firstgid,
    last: ts.firstgid + ts.tilecount - 1,
  }));
  const collidingGids = new Set<number>();
  for (const tileset of map.tilesets) {
    for (const tile of tileset.tiles ?? []) {
      if (tile.id >= tileset.tilecount) {
        throw new MapParseError(`Tileset "${tileset.name}": tile id ${tile.id} out of range`);
      }
      if (getProperty(tile.properties, 'collides') === true) {
        collidingGids.add(tileset.firstgid + tile.id);
      }
    }
  }

  const staticBlocked = new Uint8Array(cellCount);
  const decor = new Int16Array(cellCount).fill(-1);
  const roofed = new Uint8Array(cellCount);
  const gameTileset = map.tilesets.find((ts) => ts.name === TILESET.name);
  const objects: TiledObject[] = [];

  for (const layer of map.layers) {
    if (layer.type === 'objectgroup') {
      objects.push(...layer.objects);
      continue;
    }
    if (
      layer.width !== widthTiles ||
      layer.height !== heightTiles ||
      layer.data.length !== cellCount
    ) {
      throw new MapParseError(`Tile layer "${layer.name}": size does not match map`);
    }
    for (let i = 0; i < cellCount; i++) {
      const gid = (layer.data[i] ?? 0) & GID_MASK;
      if (gid === 0) continue;
      if (!gidRanges.some((r) => gid >= r.first && gid <= r.last)) {
        throw new MapParseError(
          `Tile layer "${layer.name}": unknown tile gid ${gid} at index ${i}`,
        );
      }
      if (collidingGids.has(gid)) staticBlocked[i] = 1;
      if (layer.name === LAYER_NAMES.ROOFS) roofed[i] = 1;
      if (
        layer.name === LAYER_NAMES.DECOR &&
        gameTileset &&
        gid >= gameTileset.firstgid &&
        gid < gameTileset.firstgid + gameTileset.tilecount
      ) {
        decor[i] = gid - gameTileset.firstgid;
      }
    }
  }

  const seenIds = new Set<number>();
  const interactables: Interactable[] = [];
  const npcs: NpcSpawn[] = [];
  let spawn: Vec2 | undefined;

  for (const obj of objects) {
    if (seenIds.has(obj.id)) throw new MapParseError(`Duplicate object id ${obj.id}`);
    seenIds.add(obj.id);

    const kind = getProperty(obj.properties, 'kind');
    if (kind === undefined) continue;
    if (typeof kind !== 'string')
      throw new MapParseError(`object #${obj.id}: "kind" must be a string`);

    const centre = objectCentre(obj);
    if (
      centre.x < 0 ||
      centre.y < 0 ||
      centre.x >= widthTiles * TILE_SIZE ||
      centre.y >= heightTiles * TILE_SIZE
    ) {
      throw new MapParseError(`object #${obj.id}: outside map bounds`);
    }

    if (kind === 'spawn') {
      if (spawn) throw new MapParseError('Map must contain exactly one spawn object');
      spawn = centre;
      continue;
    }
    if (kind === 'npc') {
      if (npcs.length >= NPC_LIMITS.MAX_PER_MAP) {
        throw new MapParseError(`Maps can have at most ${NPC_LIMITS.MAX_PER_MAP} people`);
      }
      npcs.push(parseNpc(obj, { widthTiles, heightTiles }));
      continue;
    }
    interactables.push(parseInteractable(obj, kind, { widthTiles, heightTiles }));
  }

  if (!spawn) throw new MapParseError('Map must contain exactly one spawn object');

  return {
    widthTiles,
    heightTiles,
    tileSize: TILE_SIZE,
    staticBlocked,
    decor,
    roofed,
    spawn,
    interactables,
    npcs,
  };
}

export function setDoorOpen(grid: CollisionGrid, door: DoorInteractable, open: boolean): void {
  grid.setDynamicBlocked(door.tileX, door.tileY, !open);
}

/** Builds a fresh collision grid for a map, with doors in their initial state. */
export function createCollisionGrid(map: WorldMapData): CollisionGrid {
  const grid = new CollisionGrid(map.widthTiles, map.heightTiles, map.tileSize, map.staticBlocked);
  for (const it of map.interactables) {
    if (it.kind === 'door') setDoorOpen(grid, it, it.initiallyOpen);
  }
  return grid;
}
