import { z } from 'zod';
import { TILE_SIZE } from '../constants/game';
import { ITEMS, type ItemId } from '../items/items';
import type { Vec2 } from '../math/vector';
import { npcRole, type NpcBehaviour, type NpcRole } from '../npc/roles';
import { NPC_LIMITS } from '../npc/npcSpawn';
import type { PlaceInfo } from '../world/places';
import { parseRoads, type RoadPath } from '../world/roads';
import {
  buildTiledMap,
  prop,
  type TiledObjectSpec,
  type TiledProperty,
} from '../world/tiledWriter';
import {
  FACADE_PART,
  facadeKindOf,
  facadePartFor,
  facadeTile,
  ROOF,
  roofPropOf,
  roofPropTile,
  roofStyleOf,
  roofSurfaceStyleOf,
  roofTile,
  TILE,
  TILESET,
  tileGid,
  tileOfGid,
  type RoofProp,
} from '../world/tileset';
import { createCollisionGrid, parseWorldMap } from '../world/worldMap';
import { EDIT_LAYERS, PALETTE, type EditLayer, type PaletteTool, type StampPart } from './catalog';
import type { TileCell } from './geometry';

export const EDITOR_LIMITS = {
  /** Size range offered for new maps (tiles per side). Imported maps may be up to the parser cap. */
  NEW_MAP_MIN: 10,
  NEW_MAP_MAX: 256,
  HISTORY_STEPS: 200,
  /** Upper bound on tile changes kept for undo, to bound memory on huge fills. */
  HISTORY_CELLS: 4_000_000,
  MAX_OBJECTS: 5_000,
  MAX_ROADS: 5_000,
  MAX_ROAD_POINTS: 200,
  MAX_MAP_PROPERTIES: 32,
  MAP_NAME_MAX: 60,
  PLACE_NAME_MAX: 80,
} as const;

const T = TILE_SIZE;
/** Tiled stores flip/rotation flags in the top 4 bits of each GID; the editor drops them. */
const GID_MASK = 0x0fffffff;

export type MapObject =
  | {
      readonly kind: 'door';
      readonly tileX: number;
      readonly tileY: number;
      readonly open: boolean;
      readonly place: PlaceInfo | null;
    }
  | {
      readonly kind: 'sign';
      readonly tileX: number;
      readonly tileY: number;
      readonly text: string;
      readonly place: PlaceInfo | null;
    }
  | {
      readonly kind: 'item';
      readonly tileX: number;
      readonly tileY: number;
      readonly itemId: ItemId;
      readonly quantity: number;
    }
  | {
      readonly kind: 'npc';
      readonly tileX: number;
      readonly tileY: number;
      readonly role: NpcRole;
      readonly name: string;
      readonly look: number;
      readonly behaviour: NpcBehaviour;
      readonly radius: number;
      readonly place: PlaceInfo | null;
    };

interface ObjectState {
  readonly spawn: TileCell;
  readonly objects: readonly MapObject[];
}

export interface TileChange {
  readonly layer: EditLayer;
  readonly x: number;
  readonly y: number;
  /** New global tile id (0 = empty). */
  readonly gid: number;
}

/** What changed after an edit, undo or redo, so views can update incrementally. */
export interface DocumentChange {
  readonly tiles: readonly TileChange[];
  readonly objects: boolean;
  readonly roads: boolean;
}

export type PlaceResult = 'ok' | 'occupied' | 'out-of-bounds' | 'limit';

export class MapDocumentError extends Error {
  override readonly name = 'MapDocumentError';
}

interface HistoryEntry {
  readonly id: number;
  /** layerIndex * cellCount + cellIndex */
  readonly keys: Uint32Array;
  readonly before: Uint16Array;
  readonly after: Uint16Array;
  readonly objects?: { readonly before: ObjectState; readonly after: ObjectState };
  readonly roads?: { readonly before: readonly RoadPath[]; readonly after: readonly RoadPath[] };
}

interface Transaction {
  readonly tilesBefore: Map<number, number>;
  objectsBefore?: ObjectState;
  roadsBefore?: readonly RoadPath[];
}

const propertySchema = z.object({
  name: z.string().min(1).max(64),
  type: z.enum(['string', 'int', 'float', 'bool']).optional(),
  value: z.union([z.string().max(1000), z.number(), z.boolean()]),
});

const rawMapSchema = z.object({
  width: z.number().int(),
  height: z.number().int(),
  layers: z.array(
    z.object({
      type: z.string(),
      name: z.string(),
      data: z.array(z.number().int().nonnegative()).optional(),
    }),
  ),
  tilesets: z.array(
    z.object({ firstgid: z.number().int(), name: z.string(), tilecount: z.number().int() }),
  ),
  properties: z.array(z.unknown()).optional(),
});

const LAYER_INDEX: Readonly<Record<EditLayer, number>> = {
  ground: 0,
  decor: 1,
  roofs: 2,
  above: 3,
};
/** Layers the eraser and eyedropper look at, top first. */
const TOP_DOWN: readonly EditLayer[] = ['above', 'roofs', 'decor', 'ground'];

const ROAD_GROUND_WATER = tileGid(TILE.WATER);
const ROAD_GROUND_BRIDGE = tileGid(TILE.WATER_WALKABLE);

function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

export function distanceToRoad(p: Vec2, road: RoadPath): number {
  let best = Infinity;
  for (let i = 1; i < road.points.length; i++) {
    const a = road.points[i - 1];
    const b = road.points[i];
    if (a && b) best = Math.min(best, distanceToSegment(p, a, b));
  }
  return best;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * An editable map: four tile layers, game objects (spawn, doors, signs, items) and smooth
 * roads, with undoable edits. Engine-agnostic — the client renders it; persistence is Tiled
 * JSON in exactly the format the game and the content pipeline use.
 */
export class MapDocument {
  private readonly layers: Uint16Array[];
  private objectState: ObjectState;
  private roadList: readonly RoadPath[];
  private readonly properties: readonly TiledProperty[];

  private tx: Transaction | null = null;
  private pendingTiles: TileChange[] = [];
  private pendingObjects = false;
  private pendingRoads = false;
  private readonly listeners = new Set<(change: DocumentChange) => void>();

  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private nextEntryId = 1;
  private savedStateId = 0;
  /** State id with an empty undo stack (changes once old history is trimmed). */
  private baseStateId = 0;

  private constructor(
    readonly width: number,
    readonly height: number,
    layers: Uint16Array[],
    objects: ObjectState,
    roads: readonly RoadPath[],
    properties: readonly TiledProperty[],
  ) {
    this.layers = layers;
    this.objectState = objects;
    this.roadList = roads;
    this.properties = properties;
  }

  /** A blank map filled with one ground tile, with the player start in the middle. */
  static create(width: number, height: number, groundTile: number = TILE.GRASS): MapDocument {
    const { NEW_MAP_MIN, NEW_MAP_MAX } = EDITOR_LIMITS;
    for (const n of [width, height]) {
      if (!Number.isInteger(n) || n < NEW_MAP_MIN || n > NEW_MAP_MAX) {
        throw new MapDocumentError(`Map sides must be ${NEW_MAP_MIN}-${NEW_MAP_MAX} tiles`);
      }
    }
    if (!Number.isInteger(groundTile) || groundTile < 0 || groundTile >= TILESET.count) {
      throw new MapDocumentError('Unknown ground tile');
    }
    const cells = width * height;
    const layers = EDIT_LAYERS.map(() => new Uint16Array(cells));
    layers[0]?.fill(tileGid(groundTile));
    const spawn = { x: Math.floor(width / 2), y: Math.floor(height / 2) };
    return new MapDocument(width, height, layers, { spawn, objects: [] }, [], []);
  }

  /**
   * Loads a Tiled map (built-in, saved or imported). Treat the input as untrusted: it is fully
   * validated by the same parsers the game uses, and must use this game's tileset.
   */
  static fromTiled(json: unknown): MapDocument {
    const world = parseWorldMap(json);
    const roads = parseRoads(json);
    const raw = rawMapSchema.safeParse(json);
    if (!raw.success) throw new MapDocumentError('Invalid map file');
    const tileset = raw.data.tilesets[0];
    if (
      raw.data.tilesets.length !== 1 ||
      !tileset ||
      tileset.name !== TILESET.name ||
      tileset.firstgid !== TILESET.firstGid ||
      tileset.tilecount > TILESET.count
    ) {
      throw new MapDocumentError(`The map must use the game's "${TILESET.name}" tileset`);
    }

    const { widthTiles: width, heightTiles: height } = world;
    const cells = width * height;
    const layers = EDIT_LAYERS.map((name) => {
      const out = new Uint16Array(cells);
      const layer = raw.data.layers.find((l) => l.type === 'tilelayer' && l.name === name);
      if (layer?.data) {
        // Sizes and gid ranges were already checked by parseWorldMap.
        for (let i = 0; i < cells; i++) out[i] = (layer.data[i] ?? 0) & GID_MASK;
      }
      return out;
    });

    const toCell = (p: Vec2): TileCell => ({
      x: Math.min(width - 1, Math.max(0, Math.floor(p.x / T))),
      y: Math.min(height - 1, Math.max(0, Math.floor(p.y / T))),
    });
    const objects: MapObject[] = [];
    for (const it of world.interactables) {
      const cell = toCell(it.position);
      if (it.kind === 'door') {
        objects.push({
          kind: 'door',
          tileX: it.tileX,
          tileY: it.tileY,
          open: it.initiallyOpen,
          place: it.place ?? null,
        });
      } else if (it.kind === 'sign') {
        objects.push({
          kind: 'sign',
          tileX: cell.x,
          tileY: cell.y,
          text: it.text,
          place: it.place ?? null,
        });
      } else {
        objects.push({
          kind: 'item',
          tileX: cell.x,
          tileY: cell.y,
          itemId: it.itemId,
          quantity: it.quantity,
        });
      }
    }
    for (const npc of world.npcs) {
      objects.push({
        kind: 'npc',
        tileX: npc.tileX,
        tileY: npc.tileY,
        role: npc.role,
        name: npc.name,
        look: npc.look,
        behaviour: npc.behaviour,
        radius: npc.radius,
        place: npc.place ?? null,
      });
    }

    const properties: TiledProperty[] = [];
    for (const rawProp of raw.data.properties ?? []) {
      const p = propertySchema.safeParse(rawProp);
      if (!p.success || properties.length >= EDITOR_LIMITS.MAX_MAP_PROPERTIES) continue;
      const { name, value } = p.data;
      const type =
        p.data.type ??
        (typeof value === 'string' ? 'string' : typeof value === 'boolean' ? 'bool' : 'float');
      properties.push(prop(name, type, value));
    }

    return new MapDocument(
      width,
      height,
      layers,
      { spawn: toCell(world.spawn), objects },
      roads,
      properties,
    );
  }

  /** Serialises to a Tiled map the game can load (and Tiled can open). */
  toTiled(extraProperties: readonly TiledProperty[] = []): Record<string, unknown> {
    const { spawn, objects } = this.objectState;
    const placeProps = (place: PlaceInfo | null): TiledProperty[] =>
      place
        ? [
            prop('placeCategory', 'string', place.category),
            ...(place.name ? [prop('placeName', 'string', place.name)] : []),
          ]
        : [];
    const rect = (o: { tileX: number; tileY: number }) => ({
      x: o.tileX * T,
      y: o.tileY * T,
      width: T,
      height: T,
    });

    const specs: TiledObjectSpec[] = [
      {
        name: 'player_spawn',
        point: true,
        x: spawn.x * T + T / 2,
        y: spawn.y * T + T - 8,
        width: 0,
        height: 0,
        properties: [prop('kind', 'string', 'spawn')],
      },
    ];
    for (const o of objects) {
      switch (o.kind) {
        case 'door':
          specs.push({
            ...rect(o),
            name: 'door',
            properties: [
              prop('kind', 'string', 'door'),
              prop('open', 'bool', o.open),
              ...placeProps(o.place),
            ],
          });
          break;
        case 'sign':
          specs.push({
            ...rect(o),
            name: 'sign',
            properties: [
              prop('kind', 'string', 'sign'),
              prop('text', 'string', o.text),
              ...placeProps(o.place),
            ],
          });
          break;
        case 'item':
          specs.push({
            ...rect(o),
            name: o.itemId,
            properties: [
              prop('kind', 'string', 'item'),
              prop('itemId', 'string', o.itemId),
              prop('quantity', 'int', o.quantity),
            ],
          });
          break;
        case 'npc': {
          const role = npcRole(o.role);
          specs.push({
            ...rect(o),
            name: 'npc',
            properties: [
              prop('kind', 'string', 'npc'),
              prop('role', 'string', o.role),
              prop('name', 'string', o.name),
              prop('look', 'int', o.look),
              // Only written when they differ from the role's defaults.
              ...(o.behaviour !== role.behaviour ? [prop('behaviour', 'string', o.behaviour)] : []),
              ...(o.radius !== role.radius ? [prop('radius', 'int', o.radius)] : []),
              ...placeProps(o.place),
            ],
          });
          break;
        }
      }
    }

    const roads: TiledObjectSpec[] = this.roadList.map((road) => {
      const origin = road.points[0] ?? { x: 0, y: 0 };
      const ox = round1(origin.x);
      const oy = round1(origin.y);
      return {
        name: 'road',
        x: ox,
        y: oy,
        width: 0,
        height: 0,
        polyline: road.points.map((p) => ({ x: round1(p.x - ox), y: round1(p.y - oy) })),
        properties: [
          prop('surface', 'string', road.surface),
          prop('width', 'float', road.widthPx),
          prop('centerLine', 'bool', road.centerLine),
          prop('capStart', 'bool', road.capStart),
          prop('capEnd', 'bool', road.capEnd),
        ],
      };
    });

    const overridden = new Set(extraProperties.map((p) => p.name));
    const [ground, decor, roofs, above] = this.layers as [
      Uint16Array,
      Uint16Array,
      Uint16Array,
      Uint16Array,
    ];
    return buildTiledMap({
      width: this.width,
      height: this.height,
      ground,
      decor,
      roofs,
      above,
      objects: specs,
      roads,
      properties: [...this.properties.filter((p) => !overridden.has(p.name)), ...extraProperties],
    });
  }

  // ---------------------------------------------------------------- reading

  get spawn(): TileCell {
    return this.objectState.spawn;
  }

  get objects(): readonly MapObject[] {
    return this.objectState.objects;
  }

  get roads(): readonly RoadPath[] {
    return this.roadList;
  }

  /** A map-level Tiled property, e.g. the OpenStreetMap `attribution` that must be kept. */
  property(name: string): string | number | boolean | undefined {
    return this.properties.find((p) => p.name === name)?.value;
  }

  inBounds(x: number, y: number): boolean {
    return (
      Number.isInteger(x) &&
      Number.isInteger(y) &&
      x >= 0 &&
      y >= 0 &&
      x < this.width &&
      y < this.height
    );
  }

  /** Global tile id at a cell (0 = empty or outside the map). */
  gidAt(layer: EditLayer, x: number, y: number): number {
    if (!this.inBounds(x, y)) return 0;
    return this.layers[LAYER_INDEX[layer]]?.[y * this.width + x] ?? 0;
  }

  /** Snapshot of a whole layer (global tile ids, row-major), for building views. */
  layerData(layer: EditLayer): Uint16Array {
    return this.layers[LAYER_INDEX[layer]]?.slice() ?? new Uint16Array(0);
  }

  objectIndexAt(x: number, y: number): number {
    return this.objectState.objects.findIndex((o) => o.tileX === x && o.tileY === y);
  }

  /** Index of the topmost road under a world-px point, or -1. */
  roadIndexAt(p: Vec2, tolerancePx = 4): number {
    for (let i = this.roadList.length - 1; i >= 0; i--) {
      const road = this.roadList[i];
      if (road && distanceToRoad(p, road) <= road.widthPx / 2 + tolerancePx) return i;
    }
    return -1;
  }

  /** Topmost tile at a cell, skipping hidden layers (for the eyedropper). */
  topTile(x: number, y: number, hidden: ReadonlySet<EditLayer> = new Set()): number | undefined {
    for (const layer of TOP_DOWN) {
      if (hidden.has(layer)) continue;
      const tile = tileOfGid(this.gidAt(layer, x, y));
      if (tile !== undefined) return tile;
    }
    return undefined;
  }

  /** Problems that would stop the map from being played (empty when it is playable). */
  validateForPlay(): string[] {
    const problems: string[] = [];
    try {
      const world = parseWorldMap(this.toTiled());
      const grid = createCollisionGrid(world);
      const { x, y } = this.spawn;
      if (grid.isBlockedTile(x, y)) {
        problems.push('The player start is on a blocked tile (wall, water, prop or closed door).');
      }
    } catch (error: unknown) {
      problems.push(error instanceof Error ? error.message : 'The map is invalid.');
    }
    return problems;
  }

  // ---------------------------------------------------------------- history

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** True when there are changes since the last markSaved() (undoing back to it clears this). */
  get isDirty(): boolean {
    return this.currentStateId() !== this.savedStateId;
  }

  /** Identifies the current content; pass it to markSaved() if the save started earlier. */
  get stateId(): number {
    return this.currentStateId();
  }

  /** Records which state is on disk (default: the current one). */
  markSaved(stateId: number = this.currentStateId()): void {
    this.savedStateId = stateId;
  }

  onChange(listener: (change: DocumentChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Groups every edit until endStroke() into one undo step (e.g. a brush drag). */
  beginStroke(): void {
    if (!this.tx) this.tx = { tilesBefore: new Map() };
  }

  endStroke(): void {
    this.commit();
  }

  undo(): boolean {
    this.commit();
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.applyEntry(entry, 'before');
    this.redoStack.push(entry);
    this.flush();
    return true;
  }

  redo(): boolean {
    this.commit();
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this.applyEntry(entry, 'after');
    this.undoStack.push(entry);
    this.flush();
    return true;
  }

  // ---------------------------------------------------------------- tile edits

  /** Paints a tile, stamp, roof, facade or roof-prop tool at each cell (roads/objects ignored). */
  paint(tool: PaletteTool, cells: Iterable<TileCell>): void {
    this.edit(() => {
      const roofCells: TileCell[] = [];
      const facadeCells: TileCell[] = [];
      for (const { x, y } of cells) {
        if (!this.inBounds(x, y)) continue;
        switch (tool.kind) {
          case 'tile':
            this.setGid(tool.layer, x, y, tileGid(tool.tile));
            break;
          case 'stamp':
            this.placeStamp(tool.parts, x, y);
            break;
          case 'roof':
            this.setGid('roofs', x, y, tileGid(roofTile(tool.style, 0)));
            roofCells.push({ x, y });
            facadeCells.push({ x, y });
            break;
          case 'facade':
            this.setGid('roofs', x, y, tileGid(facadeTile(tool.facade, FACADE_PART.SINGLE)));
            facadeCells.push({ x, y });
            roofCells.push({ x, y });
            break;
          case 'roof-prop': {
            const parts: readonly RoofProp[] =
              tool.prop === 'laundry' ? ['laundry-l', 'laundry-m', 'laundry-r'] : [tool.prop];
            parts.forEach((prop, k) => {
              if (!this.inBounds(x + k, y)) return;
              this.placeRoofProp(x + k, y, prop);
              roofCells.push({ x: x + k, y });
              facadeCells.push({ x: x + k, y });
            });
            break;
          }
          case 'road':
          case 'object':
            break;
        }
      }
      // A facade or prop may replace another facade/roof: neighbours re-pick their pieces.
      this.refreshRoofs(roofCells);
      this.refreshFacades(facadeCells);
    });
  }

  /** Fills a rectangle (inclusive corners). Stamps are tiled by their footprint. */
  fillRect(tool: PaletteTool, a: TileCell, b: TileCell): void {
    const x0 = Math.max(0, Math.min(a.x, b.x));
    const y0 = Math.max(0, Math.min(a.y, b.y));
    const x1 = Math.min(this.width - 1, Math.max(a.x, b.x));
    const y1 = Math.min(this.height - 1, Math.max(a.y, b.y));
    if (x0 > x1 || y0 > y1) return;
    if (tool.kind === 'stamp') {
      const minDx = Math.min(...tool.parts.map((p) => p.dx));
      const maxDx = Math.max(...tool.parts.map((p) => p.dx));
      const minDy = Math.min(...tool.parts.map((p) => p.dy));
      const maxDy = Math.max(...tool.parts.map((p) => p.dy));
      // Tile the rectangle with whole stamps; a rectangle smaller than one stamp still gets one,
      // anchored inside it (e.g. a one-row drag of trees puts the trunks on that row).
      const xs: number[] = [];
      for (let x = x0 - minDx; x + maxDx <= x1; x += tool.width) xs.push(x);
      if (xs.length === 0) xs.push(Math.min(x0 - minDx, x1));
      const ys: number[] = [];
      for (let y = y0 - minDy; y + maxDy <= y1; y += tool.height) ys.push(y);
      if (ys.length === 0) ys.push(Math.min(y0 - minDy, y1));
      this.paint(
        tool,
        ys.flatMap((y) => xs.map((x) => ({ x, y }))),
      );
      return;
    }
    const cells: TileCell[] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells.push({ x, y });
    this.paint(tool, cells);
  }

  /** Flood-fills the connected region under a cell on the tool's layer (tiles and roofs only). */
  floodFill(tool: PaletteTool, start: TileCell): number {
    if ((tool.kind !== 'tile' && tool.kind !== 'roof') || !this.inBounds(start.x, start.y))
      return 0;
    const layer: EditLayer = tool.kind === 'roof' ? 'roofs' : tool.layer;
    const data = this.layers[LAYER_INDEX[layer]];
    if (!data) return 0;
    // Roofs are compared by style (their tiles vary with the autotile mask and props).
    const keyOf = (gid: number): number => {
      if (layer !== 'roofs') return gid;
      const style = roofSurfaceStyleOf(tileOfGid(gid) ?? -1);
      return style === undefined ? -1 - gid : roofTile(style, 0);
    };
    const target = keyOf(data[start.y * this.width + start.x] ?? 0);
    const replacement = tool.kind === 'roof' ? roofTile(tool.style, 0) : tileGid(tool.tile);
    if (target === replacement) return 0;

    const seen = new Uint8Array(this.width * this.height);
    const region: TileCell[] = [];
    const stack = [start.y * this.width + start.x];
    seen[start.y * this.width + start.x] = 1;
    while (stack.length > 0) {
      const i = stack.pop() ?? 0;
      const x = i % this.width;
      const y = (i - x) / this.width;
      region.push({ x, y });
      const neighbours: [number, number][] = [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ];
      for (const [nx, ny] of neighbours) {
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * this.width + nx;
        if (seen[ni] === 1 || keyOf(data[ni] ?? 0) !== target) continue;
        seen[ni] = 1;
        stack.push(ni);
      }
    }
    this.paint(tool, region);
    return region.length;
  }

  /**
   * Erases the topmost thing at each cell: a game object (not the spawn), else the top tile of
   * the visible decor/roof/above layers. Whole stamps (trees, stalls, cars) go together; a
   * terrace item leaves the plain roof under it. The ground is never erased — paint over it.
   */
  erase(cells: Iterable<TileCell>, hidden: ReadonlySet<EditLayer> = new Set()): void {
    this.edit(() => {
      const roofCells: TileCell[] = [];
      for (const { x, y } of cells) {
        if (!this.inBounds(x, y)) continue;
        const index = this.objectIndexAt(x, y);
        if (index >= 0) {
          this.removeObjectInternal(index);
          continue;
        }
        for (const layer of TOP_DOWN) {
          if (layer === 'ground' || hidden.has(layer)) continue;
          const gid = this.gidAt(layer, x, y);
          if (gid === 0) continue;
          const prop = layer === 'roofs' ? roofPropOf(tileOfGid(gid) ?? -1) : undefined;
          if (layer === 'roofs') roofCells.push({ x, y });
          if (prop) this.setGid('roofs', x, y, tileGid(roofTile(prop.style, 0)));
          else if (!this.eraseStampAt(layer, x, y)) this.setGid(layer, x, y, 0);
          break;
        }
      }
      this.refreshRoofs(roofCells);
      this.refreshFacades(roofCells);
    });
  }

  // ---------------------------------------------------------------- objects

  /** Moves the player start. It may not share a cell with another object. */
  moveSpawn(x: number, y: number): PlaceResult {
    if (!this.inBounds(x, y)) return 'out-of-bounds';
    if (this.objectIndexAt(x, y) >= 0) return 'occupied';
    this.edit(() => {
      this.touchObjects();
      this.objectState = { ...this.objectState, spawn: { x, y } };
    });
    return 'ok';
  }

  /** Adds a door, sign or item on a free cell. A new sign gets a signpost if the cell is empty. */
  addObject(object: MapObject): PlaceResult {
    const { tileX: x, tileY: y } = object;
    if (!this.inBounds(x, y)) return 'out-of-bounds';
    if (this.isOccupied(x, y)) return 'occupied';
    if (this.objectState.objects.length >= EDITOR_LIMITS.MAX_OBJECTS) return 'limit';
    if (
      object.kind === 'npc' &&
      this.objectState.objects.filter((o) => o.kind === 'npc').length >= NPC_LIMITS.MAX_PER_MAP
    ) {
      return 'limit';
    }
    this.edit(() => {
      this.touchObjects();
      this.objectState = { ...this.objectState, objects: [...this.objectState.objects, object] };
      if (object.kind === 'sign' && this.gidAt('decor', x, y) === 0) {
        this.setGid('decor', x, y, tileGid(TILE.SIGN));
      }
    });
    return 'ok';
  }

  /** Replaces an object's properties (its cell stays the same). */
  updateObject(index: number, object: MapObject): void {
    const current = this.objectState.objects[index];
    if (!current || current.tileX !== object.tileX || current.tileY !== object.tileY) return;
    this.edit(() => {
      this.touchObjects();
      const objects = [...this.objectState.objects];
      objects[index] = object;
      this.objectState = { ...this.objectState, objects };
    });
  }

  removeObject(index: number): void {
    if (!this.objectState.objects[index]) return;
    this.edit(() => {
      this.removeObjectInternal(index);
    });
  }

  /** Moves an object to a free cell; a sign takes its signpost along. */
  moveObject(index: number, x: number, y: number): PlaceResult {
    const object = this.objectState.objects[index];
    if (!object) return 'out-of-bounds';
    if (!this.inBounds(x, y)) return 'out-of-bounds';
    if (object.tileX === x && object.tileY === y) return 'ok';
    if (this.isOccupied(x, y)) return 'occupied';
    this.edit(() => {
      this.touchObjects();
      const objects = [...this.objectState.objects];
      objects[index] = { ...object, tileX: x, tileY: y };
      this.objectState = { ...this.objectState, objects };
      const signpost = tileGid(TILE.SIGN);
      if (
        object.kind === 'sign' &&
        this.gidAt('decor', object.tileX, object.tileY) === signpost &&
        this.gidAt('decor', x, y) === 0
      ) {
        this.setGid('decor', object.tileX, object.tileY, 0);
        this.setGid('decor', x, y, signpost);
      }
    });
    return 'ok';
  }

  // ---------------------------------------------------------------- roads

  /**
   * Adds a smooth road. Roads are visual; walkability comes from tiles, so water under the
   * road becomes walkable (a bridge).
   */
  addRoad(road: RoadPath): PlaceResult {
    if (this.roadList.length >= EDITOR_LIMITS.MAX_ROADS) return 'limit';
    if (road.points.length < 2 || road.points.length > EDITOR_LIMITS.MAX_ROAD_POINTS) {
      return 'out-of-bounds';
    }
    this.edit(() => {
      this.touchRoads();
      this.roadList = [...this.roadList, road];
      for (const { x, y } of this.cellsUnderRoad(road)) {
        if (this.gidAt('ground', x, y) === ROAD_GROUND_WATER) {
          this.setGid('ground', x, y, ROAD_GROUND_BRIDGE);
        }
      }
    });
    return 'ok';
  }

  updateRoad(
    index: number,
    patch: Partial<Pick<RoadPath, 'surface' | 'widthPx' | 'centerLine'>>,
  ): void {
    const road = this.roadList[index];
    if (!road) return;
    this.edit(() => {
      this.touchRoads();
      const roads = [...this.roadList];
      roads[index] = { ...road, ...patch };
      this.roadList = roads;
    });
  }

  /** Removes a road; bridge water that no other road still covers turns back into water. */
  removeRoad(index: number): void {
    const road = this.roadList[index];
    if (!road) return;
    this.edit(() => {
      this.touchRoads();
      this.roadList = this.roadList.filter((_, i) => i !== index);
      for (const { x, y } of this.cellsUnderRoad(road)) {
        if (this.gidAt('ground', x, y) !== ROAD_GROUND_BRIDGE) continue;
        const centre = { x: (x + 0.5) * T, y: (y + 0.5) * T };
        const stillCovered = this.roadList.some((r) => distanceToRoad(centre, r) <= r.widthPx / 2);
        if (!stillCovered) this.setGid('ground', x, y, ROAD_GROUND_WATER);
      }
    });
  }

  // ---------------------------------------------------------------- internals

  private currentStateId(): number {
    return this.undoStack[this.undoStack.length - 1]?.id ?? this.baseStateId;
  }

  private isOccupied(x: number, y: number): boolean {
    const { spawn } = this.objectState;
    return (spawn.x === x && spawn.y === y) || this.objectIndexAt(x, y) >= 0;
  }

  /** Runs an edit inside the current stroke, or as its own undo step, then notifies views. */
  private edit(fn: () => void): void {
    const own = this.tx === null;
    if (own) this.tx = { tilesBefore: new Map() };
    try {
      fn();
    } finally {
      if (own) this.commit();
      this.flush();
    }
  }

  private setGid(layer: EditLayer, x: number, y: number, gid: number): void {
    const li = LAYER_INDEX[layer];
    const data = this.layers[li];
    if (!data || !this.inBounds(x, y)) return;
    const i = y * this.width + x;
    const previous = data[i] ?? 0;
    if (previous === gid) return;
    const key = li * this.width * this.height + i;
    if (this.tx && !this.tx.tilesBefore.has(key)) this.tx.tilesBefore.set(key, previous);
    data[i] = gid;
    this.pendingTiles.push({ layer, x, y, gid });
  }

  private placeStamp(parts: readonly StampPart[], x: number, y: number): void {
    for (const part of parts) this.setGid(part.layer, x + part.dx, y + part.dy, tileGid(part.tile));
  }

  /** If the tile at a cell is part of a complete stamp (tree, stall, car), erases the stamp. */
  private eraseStampAt(layer: EditLayer, x: number, y: number): boolean {
    const tile = tileOfGid(this.gidAt(layer, x, y));
    for (const entry of PALETTE) {
      if (entry.tool.kind !== 'stamp') continue;
      const { parts } = entry.tool;
      for (const part of parts) {
        if (part.layer !== layer || part.tile !== tile) continue;
        const ax = x - part.dx;
        const ay = y - part.dy;
        const complete = parts.every(
          (p) => this.gidAt(p.layer, ax + p.dx, ay + p.dy) === tileGid(p.tile),
        );
        if (!complete) continue;
        for (const p of parts) this.setGid(p.layer, ax + p.dx, ay + p.dy, 0);
        return true;
      }
    }
    return false;
  }

  /** Re-picks roof autotiles for the given cells and their neighbours (props count as roof). */
  private refreshRoofs(cells: readonly TileCell[]): void {
    if (cells.length === 0) return;
    const tileAt = (x: number, y: number) => tileOfGid(this.gidAt('roofs', x, y)) ?? -1;
    const styleAt = (x: number, y: number) => roofSurfaceStyleOf(tileAt(x, y));
    const todo = new Set<number>();
    for (const { x, y } of cells) {
      for (const [nx, ny] of [
        [x, y],
        [x, y - 1],
        [x + 1, y],
        [x, y + 1],
        [x - 1, y],
      ] as const) {
        if (this.inBounds(nx, ny)) todo.add(ny * this.width + nx);
      }
    }
    for (const i of todo) {
      const x = i % this.width;
      const y = (i - x) / this.width;
      // Only plain roof tiles are re-picked; props keep their art.
      const style = roofStyleOf(tileAt(x, y));
      if (!style) continue;
      let mask = 0;
      if (styleAt(x, y - 1) === style) mask |= ROOF.N;
      if (styleAt(x + 1, y) === style) mask |= ROOF.E;
      if (styleAt(x, y + 1) === style) mask |= ROOF.S;
      if (styleAt(x - 1, y) === style) mask |= ROOF.W;
      this.setGid('roofs', x, y, tileGid(roofTile(style, mask)));
    }
  }

  /** Re-picks facade pieces (left/middle/right/single) for cells and their row neighbours. */
  private refreshFacades(cells: readonly TileCell[]): void {
    const kindAt = (x: number, y: number) =>
      facadeKindOf(tileOfGid(this.gidAt('roofs', x, y)) ?? -1);
    const todo = new Set<number>();
    for (const { x, y } of cells) {
      for (const nx of [x - 1, x, x + 1]) {
        if (this.inBounds(nx, y)) todo.add(y * this.width + nx);
      }
    }
    for (const i of todo) {
      const x = i % this.width;
      const y = (i - x) / this.width;
      const kind = kindAt(x, y);
      if (!kind) continue;
      // Signboards join other signboards; facades join any facade (one continuous frontage).
      const joins = (nx: number) => {
        const other = kindAt(nx, y);
        return other !== undefined && other.startsWith('sign') === kind.startsWith('sign');
      };
      this.setGid(
        'roofs',
        x,
        y,
        tileGid(facadeTile(kind, facadePartFor(joins(x - 1), joins(x + 1)))),
      );
    }
  }

  /** Puts a terrace item on a roof cell, matching that roof's colour (light concrete if none). */
  private placeRoofProp(x: number, y: number, prop: RoofProp): void {
    const style = roofSurfaceStyleOf(tileOfGid(this.gidAt('roofs', x, y)) ?? -1) ?? 'light';
    this.setGid('roofs', x, y, tileGid(roofPropTile(style, prop)));
  }

  private removeObjectInternal(index: number): void {
    const object = this.objectState.objects[index];
    if (!object) return;
    this.touchObjects();
    this.objectState = {
      ...this.objectState,
      objects: this.objectState.objects.filter((_, i) => i !== index),
    };
    if (
      object.kind === 'sign' &&
      this.gidAt('decor', object.tileX, object.tileY) === tileGid(TILE.SIGN)
    ) {
      this.setGid('decor', object.tileX, object.tileY, 0);
    }
  }

  private cellsUnderRoad(road: RoadPath): TileCell[] {
    const r = road.widthPx / 2;
    const xs = road.points.map((p) => p.x);
    const ys = road.points.map((p) => p.y);
    const x0 = Math.max(0, Math.floor((Math.min(...xs) - r) / T));
    const y0 = Math.max(0, Math.floor((Math.min(...ys) - r) / T));
    const x1 = Math.min(this.width - 1, Math.floor((Math.max(...xs) + r) / T));
    const y1 = Math.min(this.height - 1, Math.floor((Math.max(...ys) + r) / T));
    const cells: TileCell[] = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (distanceToRoad({ x: (x + 0.5) * T, y: (y + 0.5) * T }, road) <= r) cells.push({ x, y });
      }
    }
    return cells;
  }

  private touchObjects(): void {
    if (this.tx && !this.tx.objectsBefore) this.tx.objectsBefore = this.objectState;
    this.pendingObjects = true;
  }

  private touchRoads(): void {
    if (this.tx && !this.tx.roadsBefore) this.tx.roadsBefore = this.roadList;
    this.pendingRoads = true;
  }

  private commit(): void {
    const tx = this.tx;
    this.tx = null;
    if (!tx) return;
    const cells = this.width * this.height;
    const keys: number[] = [];
    const before: number[] = [];
    const after: number[] = [];
    for (const [key, previous] of tx.tilesBefore) {
      const li = Math.floor(key / cells);
      const current = this.layers[li]?.[key - li * cells] ?? 0;
      if (current === previous) continue;
      keys.push(key);
      before.push(previous);
      after.push(current);
    }
    const objectsChanged = tx.objectsBefore !== undefined && tx.objectsBefore !== this.objectState;
    const roadsChanged = tx.roadsBefore !== undefined && tx.roadsBefore !== this.roadList;
    if (keys.length === 0 && !objectsChanged && !roadsChanged) return;

    this.undoStack.push({
      id: this.nextEntryId++,
      keys: Uint32Array.from(keys),
      before: Uint16Array.from(before),
      after: Uint16Array.from(after),
      ...(objectsChanged && tx.objectsBefore
        ? { objects: { before: tx.objectsBefore, after: this.objectState } }
        : {}),
      ...(roadsChanged && tx.roadsBefore
        ? { roads: { before: tx.roadsBefore, after: this.roadList } }
        : {}),
    });
    this.redoStack = [];
    // Bound memory: drop the oldest steps beyond the step and cell budgets.
    let total = this.undoStack.reduce((sum, e) => sum + e.keys.length, 0);
    while (
      this.undoStack.length > EDITOR_LIMITS.HISTORY_STEPS ||
      (total > EDITOR_LIMITS.HISTORY_CELLS && this.undoStack.length > 1)
    ) {
      const dropped = this.undoStack.shift();
      if (!dropped) break;
      total -= dropped.keys.length;
      // The oldest reachable state is now the one *after* the dropped step, not the original.
      this.baseStateId = dropped.id;
    }
  }

  private applyEntry(entry: HistoryEntry, side: 'before' | 'after'): void {
    const cells = this.width * this.height;
    const values = entry[side];
    entry.keys.forEach((key, k) => {
      const li = Math.floor(key / cells);
      const i = key - li * cells;
      const layer = EDIT_LAYERS[li];
      const data = this.layers[li];
      if (!layer || !data) return;
      const gid = values[k] ?? 0;
      data[i] = gid;
      const x = i % this.width;
      this.pendingTiles.push({ layer, x, y: (i - x) / this.width, gid });
    });
    if (entry.objects) {
      this.objectState = entry.objects[side];
      this.pendingObjects = true;
    }
    if (entry.roads) {
      this.roadList = entry.roads[side];
      this.pendingRoads = true;
    }
  }

  private flush(): void {
    if (this.pendingTiles.length === 0 && !this.pendingObjects && !this.pendingRoads) return;
    const change: DocumentChange = {
      tiles: this.pendingTiles,
      objects: this.pendingObjects,
      roads: this.pendingRoads,
    };
    this.pendingTiles = [];
    this.pendingObjects = false;
    this.pendingRoads = false;
    for (const listener of this.listeners) listener(change);
  }
}

/** Default quantity for a newly placed item. */
export function defaultItemQuantity(itemId: ItemId): number {
  return Math.min(itemId === 'coin' ? 5 : 1, ITEMS[itemId].maxStack);
}
