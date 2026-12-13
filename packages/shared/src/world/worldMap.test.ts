import { describe, expect, it } from 'vitest';
import { TILE_SIZE } from '../constants/game';
import { createCollisionGrid, MapParseError, parseWorldMap } from './worldMap';

type Obj = {
  id: number;
  x: number;
  y: number;
  width?: number;
  height?: number;
  properties?: unknown[];
};

function makeMap(overrides: { objects?: Obj[]; data?: number[] } = {}) {
  return {
    orientation: 'orthogonal',
    infinite: false,
    width: 3,
    height: 2,
    tilewidth: TILE_SIZE,
    tileheight: TILE_SIZE,
    tilesets: [
      {
        firstgid: 1,
        name: 'world',
        tilewidth: TILE_SIZE,
        tileheight: TILE_SIZE,
        tilecount: 4,
        columns: 4,
        image: 'world.png',
        tiles: [{ id: 1, properties: [{ name: 'collides', type: 'bool', value: true }] }],
      },
    ],
    layers: [
      {
        type: 'tilelayer',
        name: 'ground',
        width: 3,
        height: 2,
        data: overrides.data ?? [1, 2, 1, 1, 1, 1],
      },
      {
        type: 'objectgroup',
        name: 'objects',
        objects: overrides.objects ?? [
          { id: 1, x: 16, y: 48, properties: [{ name: 'kind', type: 'string', value: 'spawn' }] },
        ],
      },
    ],
  };
}

const kind = (value: string) => ({ name: 'kind', type: 'string', value });

describe('parseWorldMap', () => {
  it('parses collision and spawn', () => {
    const map = parseWorldMap(makeMap());
    expect(Array.from(map.staticBlocked)).toEqual([0, 1, 0, 0, 0, 0]);
    expect(map.spawn).toEqual({ x: 16, y: 48 });
  });

  it('strips Tiled flip flags from gids', () => {
    const flippedCollider = (0x80000000 | 2) >>> 0;
    const map = parseWorldMap(makeMap({ data: [1, 1, flippedCollider, 1, 1, 1] }));
    expect(map.staticBlocked[2]).toBe(1);
  });

  it('rejects gids that do not belong to any tileset', () => {
    expect(() => parseWorldMap(makeMap({ data: [1, 99, 1, 1, 1, 1] }))).toThrow(MapParseError);
  });

  it('rejects layer data with the wrong length', () => {
    expect(() => parseWorldMap(makeMap({ data: [1, 1] }))).toThrow(MapParseError);
  });

  it('rejects non-objects and malformed input', () => {
    expect(() => parseWorldMap(null)).toThrow(MapParseError);
    expect(() => parseWorldMap({ ...makeMap(), width: 1_000_000 })).toThrow(MapParseError);
  });

  it('requires exactly one spawn', () => {
    expect(() => parseWorldMap(makeMap({ objects: [] }))).toThrow(/spawn/);
    const twoSpawns = [
      { id: 1, x: 1, y: 1, properties: [kind('spawn')] },
      { id: 2, x: 2, y: 2, properties: [kind('spawn')] },
    ];
    expect(() => parseWorldMap(makeMap({ objects: twoSpawns }))).toThrow(/spawn/);
  });

  it('rejects unknown items and kinds', () => {
    const spawn = { id: 1, x: 1, y: 1, properties: [kind('spawn')] };
    const badItem = {
      id: 2,
      x: 40,
      y: 10,
      properties: [kind('item'), { name: 'itemId', type: 'string', value: 'sword' }],
    };
    expect(() => parseWorldMap(makeMap({ objects: [spawn, badItem] }))).toThrow(/itemId/);
    const badKind = { id: 3, x: 40, y: 10, properties: [kind('dragon')] };
    expect(() => parseWorldMap(makeMap({ objects: [spawn, badKind] }))).toThrow(/unknown kind/);
  });

  it('creates door blockers that reflect initial state', () => {
    const objects = [
      { id: 1, x: 1, y: 1, properties: [kind('spawn')] },
      { id: 2, x: 64, y: 32, width: 32, height: 32, properties: [kind('door')] },
    ];
    const map = parseWorldMap(makeMap({ objects }));
    const door = map.interactables[0];
    expect(door).toMatchObject({ kind: 'door', tileX: 2, tileY: 1, initiallyOpen: false });
    const grid = createCollisionGrid(map);
    expect(grid.isBlockedTile(2, 1)).toBe(true);
  });

  it('attaches validated place info to doors and signs', () => {
    const spawn = { id: 1, x: 1, y: 1, properties: [kind('spawn')] };
    const door = (id: number, props: { name: string; value: string }[]) => ({
      id,
      x: 64,
      y: 32,
      width: 32,
      height: 32,
      properties: [kind('door'), ...props],
    });
    const cafe = door(2, [
      { name: 'placeCategory', value: 'cafe' },
      { name: 'placeName', value: 'Am-Pm cafe' },
    ]);
    const map = parseWorldMap(makeMap({ objects: [spawn, cafe] }));
    expect(map.interactables[0]?.place).toEqual({ category: 'cafe', name: 'Am-Pm cafe' });

    const unknown = door(3, [{ name: 'placeCategory', value: 'casino' }]);
    expect(() => parseWorldMap(makeMap({ objects: [spawn, unknown] }))).toThrow(/placeCategory/);
    const nameOnly = door(4, [{ name: 'placeName', value: 'Nowhere' }]);
    expect(() => parseWorldMap(makeMap({ objects: [spawn, nameOnly] }))).toThrow(/placeCategory/);
  });

  it('parses people and rejects invalid ones', () => {
    const spawn = { id: 1, x: 1, y: 1, properties: [kind('spawn')] };
    const npc = (id: number, props: { name: string; value: unknown }[]) => ({
      id,
      x: 64,
      y: 0,
      width: 32,
      height: 32,
      properties: [kind('npc'), ...props],
    });
    const cook = npc(2, [
      { name: 'role', value: 'cook' },
      { name: 'look', value: 3 },
      { name: 'name', value: 'Imran\u202E' },
      { name: 'placeCategory', value: 'food' },
    ]);
    const map = parseWorldMap(makeMap({ objects: [spawn, cook] }));
    expect(map.npcs[0]).toMatchObject({
      role: 'cook',
      look: 3,
      name: 'Imran',
      tileX: 2,
      tileY: 0,
      behaviour: 'work',
      place: { category: 'food', name: null },
    });
    // A default name is generated when none is given.
    const unnamed = parseWorldMap(
      makeMap({ objects: [spawn, npc(3, [{ name: 'role', value: 'vendor' }])] }),
    );
    expect(unnamed.npcs[0]?.name.length).toBeGreaterThan(0);

    for (const bad of [
      [{ name: 'role', value: 'pirate' }],
      [
        { name: 'role', value: 'cook' },
        { name: 'look', value: 999 },
      ],
      [
        { name: 'role', value: 'cook' },
        { name: 'radius', value: 0 },
      ],
      [
        { name: 'role', value: 'cook' },
        { name: 'behaviour', value: 'fly' },
      ],
    ]) {
      expect(() => parseWorldMap(makeMap({ objects: [spawn, npc(4, bad)] }))).toThrow(
        MapParseError,
      );
    }
  });
});
