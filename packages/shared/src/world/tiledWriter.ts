import { COLLIDING_TILES, TILESET, TILESET_ROWS } from './tileset';

export type TiledPropertyValue = string | number | boolean;

export interface TiledProperty {
  readonly name: string;
  readonly type: 'string' | 'int' | 'float' | 'bool';
  readonly value: TiledPropertyValue;
}

export const prop = (
  name: string,
  type: TiledProperty['type'],
  value: TiledPropertyValue,
): TiledProperty => ({ name, type, value });

export interface TiledObjectSpec {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly point?: boolean;
  /** Polyline vertices relative to (x, y), in pixels. */
  readonly polyline?: readonly { readonly x: number; readonly y: number }[];
  readonly properties: readonly TiledProperty[];
}

export interface TiledMapInput {
  readonly width: number;
  readonly height: number;
  /** Global tile ids (0 = empty), row-major, length width * height. */
  readonly ground: ArrayLike<number>;
  readonly decor: ArrayLike<number>;
  readonly above: ArrayLike<number>;
  /** Optional building roofs, drawn over characters and faded when the player is inside. */
  readonly roofs?: ArrayLike<number>;
  readonly objects: readonly TiledObjectSpec[];
  /** Smooth vector roads, written to a `roads` object layer drawn between ground and decor. */
  readonly roads?: readonly TiledObjectSpec[];
  /** Building footprints for the 3D city (`buildings` object layer, see world/buildings.ts). */
  readonly buildings?: readonly TiledObjectSpec[];
  readonly properties?: readonly TiledProperty[];
}

/**
 * Builds a Tiled 1.10 JSON map following the game's layer/object conventions. Used by the
 * content pipeline (hand-made and OpenStreetMap maps) and by the in-game map editor.
 */
export function buildTiledMap(input: TiledMapInput): Record<string, unknown> {
  const { width, height } = input;
  const cells = width * height;
  const layers = {
    ground: input.ground,
    decor: input.decor,
    above: input.above,
    ...(input.roofs ? { roofs: input.roofs } : {}),
  };
  for (const [name, data] of Object.entries(layers)) {
    if (data.length !== cells) {
      throw new Error(`Layer "${name}" has ${data.length} cells, expected ${cells}`);
    }
  }

  const tileLayer = (id: number, name: string, data: ArrayLike<number>) => ({
    id,
    name,
    type: 'tilelayer',
    x: 0,
    y: 0,
    width,
    height,
    opacity: 1,
    visible: true,
    data: Array.from(data),
  });

  // Object ids must be unique across every object layer in a Tiled map.
  let nextObjectId = 1;
  const toTiledObjects = (specs: readonly TiledObjectSpec[]) =>
    specs.map((obj) => ({
      id: nextObjectId++,
      name: obj.name,
      type: '',
      rotation: 0,
      visible: true,
      x: obj.x,
      y: obj.y,
      width: obj.width,
      height: obj.height,
      ...(obj.point ? { point: true } : {}),
      ...(obj.polyline ? { polyline: obj.polyline } : {}),
      properties: obj.properties,
    }));
  const objectLayer = (id: number, name: string, specs: readonly TiledObjectSpec[]) => ({
    id,
    name,
    type: 'objectgroup',
    draworder: 'topdown',
    x: 0,
    y: 0,
    opacity: 1,
    visible: true,
    objects: toTiledObjects(specs),
  });

  const roadLayers = input.roads ? [objectLayer(5, 'roads', input.roads)] : [];
  const gameObjects = objectLayer(4, 'objects', input.objects);
  const buildingLayers = input.buildings ? [objectLayer(7, 'buildings', input.buildings)] : [];

  return {
    type: 'map',
    version: '1.10',
    tiledversion: '1.11.0',
    orientation: 'orthogonal',
    renderorder: 'right-down',
    infinite: false,
    compressionlevel: -1,
    width,
    height,
    tilewidth: TILESET.tileSize,
    tileheight: TILESET.tileSize,
    nextlayerid: input.buildings ? 8 : 7,
    nextobjectid: nextObjectId,
    ...(input.properties ? { properties: input.properties } : {}),
    layers: [
      tileLayer(1, 'ground', input.ground),
      ...roadLayers,
      tileLayer(2, 'decor', input.decor),
      ...(input.roofs ? [tileLayer(6, 'roofs', input.roofs)] : []),
      tileLayer(3, 'above', input.above),
      gameObjects,
      ...buildingLayers,
    ],
    tilesets: [
      {
        firstgid: TILESET.firstGid,
        name: TILESET.name,
        image: TILESET.image,
        imagewidth: TILESET.columns * TILESET.tileSize,
        imageheight: TILESET_ROWS * TILESET.tileSize,
        tilewidth: TILESET.tileSize,
        tileheight: TILESET.tileSize,
        tilecount: TILESET.count,
        columns: TILESET.columns,
        margin: 0,
        spacing: 0,
        tiles: COLLIDING_TILES.map((id) => ({ id, properties: [prop('collides', 'bool', true)] })),
      },
    ],
  };
}
