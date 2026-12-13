import { describe, expect, it } from 'vitest';
import { TILE_SIZE } from '../constants/game';
import { parseRoads } from '../world/roads';
import {
  FACADE_PART,
  facadeTile,
  ROOF,
  roofPropTile,
  roofTile,
  TILE,
  tileGid,
} from '../world/tileset';
import { parseWorldMap } from '../world/worldMap';
import { paletteEntry, type PaletteTool } from './catalog';
import { NPC_LIMITS } from '../npc/npcSpawn';
import { MapDocument, MapDocumentError } from './MapDocument';

const T = TILE_SIZE;

function tool(id: string): PaletteTool {
  const entry = paletteEntry(id);
  if (!entry) throw new Error(`no palette entry ${id}`);
  return entry.tool;
}

describe('MapDocument', () => {
  it('creates a playable blank map that round-trips through Tiled JSON', () => {
    const doc = MapDocument.create(20, 12, TILE.SAND);
    const json = doc.toTiled();
    const world = parseWorldMap(json);
    expect(world.widthTiles).toBe(20);
    expect(world.spawn).toEqual({ x: 10 * T + T / 2, y: 6 * T + T - 8 });
    expect(doc.validateForPlay()).toEqual([]);

    const copy = MapDocument.fromTiled(json);
    expect(copy.spawn).toEqual({ x: 10, y: 6 });
    expect(copy.gidAt('ground', 3, 3)).toBe(tileGid(TILE.SAND));
    expect(copy.toTiled()).toEqual(json);
  });

  it('rejects bad sizes and maps made for another tileset', () => {
    expect(() => MapDocument.create(5, 20)).toThrow(MapDocumentError);
    expect(() => MapDocument.create(20, 1000)).toThrow(MapDocumentError);
    const json = MapDocument.create(12, 12).toTiled() as { tilesets: { name: string }[] };
    const foreign = { ...json, tilesets: json.tilesets.map((t) => ({ ...t, name: 'other' })) };
    expect(() => MapDocument.fromTiled(foreign)).toThrow(/tileset/);
    expect(() => MapDocument.fromTiled({ hello: 'world' })).toThrow();
  });

  it('undoes and redoes edits and tracks unsaved changes', () => {
    const doc = MapDocument.create(12, 12);
    doc.markSaved();
    doc.paint(tool('tile:brick-wall'), [{ x: 1, y: 1 }]);
    expect(doc.gidAt('decor', 1, 1)).toBe(tileGid(TILE.BRICK_WALL));
    expect(doc.isDirty).toBe(true);
    expect(doc.undo()).toBe(true);
    expect(doc.gidAt('decor', 1, 1)).toBe(0);
    expect(doc.isDirty).toBe(false);
    expect(doc.redo()).toBe(true);
    expect(doc.gidAt('decor', 1, 1)).toBe(tileGid(TILE.BRICK_WALL));
    expect(doc.canRedo).toBe(false);
  });

  it('stays dirty when undo history was trimmed past the saved state', () => {
    const doc = MapDocument.create(20, 20);
    doc.markSaved();
    for (let i = 0; i < 201; i++) {
      doc.paint(tool(i % 2 ? 'tile:sand' : 'tile:stone'), [{ x: 0, y: 0 }]);
    }
    while (doc.undo()) {
      // undo everything still in history
    }
    expect(doc.gidAt('ground', 0, 0)).not.toBe(tileGid(TILE.GRASS));
    expect(doc.isDirty).toBe(true);
  });

  it('groups a brush stroke into one undo step and reports changes', () => {
    const doc = MapDocument.create(12, 12);
    const changes: number[] = [];
    doc.onChange((c) => changes.push(c.tiles.length));
    doc.beginStroke();
    doc.paint(tool('tile:sand'), [{ x: 0, y: 0 }]);
    doc.paint(tool('tile:sand'), [{ x: 1, y: 0 }]);
    doc.endStroke();
    expect(changes).toEqual([1, 1]);
    doc.undo();
    expect(doc.gidAt('ground', 0, 0)).toBe(tileGid(TILE.GRASS));
    expect(doc.gidAt('ground', 1, 0)).toBe(tileGid(TILE.GRASS));
    expect(doc.canUndo).toBe(false);
  });

  it('autotiles roofs as they are painted and erased', () => {
    const doc = MapDocument.create(12, 12);
    doc.paint(tool('roof:red'), [
      { x: 2, y: 2 },
      { x: 3, y: 2 },
    ]);
    expect(doc.gidAt('roofs', 2, 2)).toBe(tileGid(roofTile('red', ROOF.E)));
    expect(doc.gidAt('roofs', 3, 2)).toBe(tileGid(roofTile('red', ROOF.W)));
    doc.erase([{ x: 3, y: 2 }]);
    expect(doc.gidAt('roofs', 3, 2)).toBe(0);
    expect(doc.gidAt('roofs', 2, 2)).toBe(tileGid(roofTile('red', 0)));
  });

  it('joins facades into frontages and keeps terrace items on matching roofs', () => {
    const doc = MapDocument.create(12, 12);
    // A 3-wide roof with a facade row below it.
    doc.fillRect(tool('roof:grey'), { x: 2, y: 2 }, { x: 4, y: 3 });
    doc.fillRect(tool('facade:cream'), { x: 2, y: 4 }, { x: 4, y: 4 });
    expect([2, 3, 4].map((x) => doc.gidAt('roofs', x, 4))).toEqual(
      [FACADE_PART.LEFT, FACADE_PART.MIDDLE, FACADE_PART.RIGHT].map((p) =>
        tileGid(facadeTile('cream', p)),
      ),
    );
    // The roof's south edge shows above the facade.
    expect(doc.gidAt('roofs', 3, 3)).toBe(tileGid(roofTile('grey', ROOF.N | ROOF.E | ROOF.W)));

    // A tank takes the roof's colour, and neighbours still see it as roof.
    doc.paint(tool('roof-prop:tank'), [{ x: 3, y: 2 }]);
    expect(doc.gidAt('roofs', 3, 2)).toBe(tileGid(roofPropTile('grey', 'tank')));
    expect(doc.gidAt('roofs', 2, 2)).toBe(tileGid(roofTile('grey', ROOF.E | ROOF.S)));

    // Erasing the tank leaves the plain roof; erasing a facade end re-joins the rest.
    doc.erase([{ x: 3, y: 2 }]);
    expect(doc.gidAt('roofs', 3, 2)).toBe(tileGid(roofTile('grey', ROOF.E | ROOF.S | ROOF.W)));
    doc.erase([{ x: 4, y: 4 }]);
    expect(doc.gidAt('roofs', 3, 4)).toBe(tileGid(facadeTile('cream', FACADE_PART.RIGHT)));
  });

  it('places and erases multi-tile stamps as a unit', () => {
    const doc = MapDocument.create(12, 12);
    doc.paint(tool('stamp:tree'), [{ x: 4, y: 4 }]);
    expect(doc.gidAt('decor', 4, 4)).toBe(tileGid(TILE.TREE_TRUNK));
    expect(doc.gidAt('above', 4, 3)).toBe(tileGid(TILE.TREE_CANOPY));
    // Erasing the canopy (topmost at its cell) removes the trunk too.
    doc.erase([{ x: 4, y: 3 }]);
    expect(doc.gidAt('decor', 4, 4)).toBe(0);
    expect(doc.gidAt('above', 4, 3)).toBe(0);

    doc.fillRect(tool('stamp:car-green'), { x: 0, y: 0 }, { x: 3, y: 1 });
    expect(doc.gidAt('decor', 0, 0)).toBe(tileGid(47));
    expect(doc.gidAt('decor', 2, 0)).toBe(tileGid(47));
    expect(doc.gidAt('decor', 3, 1)).toBe(tileGid(50));

    // A one-row drag of trees puts the trunks on that row.
    doc.fillRect(tool('stamp:tree'), { x: 6, y: 8 }, { x: 8, y: 8 });
    expect([6, 7, 8].map((x) => doc.gidAt('decor', x, 8))).toEqual(
      Array(3).fill(tileGid(TILE.TREE_TRUNK)),
    );
    expect(doc.gidAt('above', 7, 7)).toBe(tileGid(TILE.TREE_CANOPY));
  });

  it('flood-fills only the connected region', () => {
    const doc = MapDocument.create(10, 10);
    // A vertical sand line splits the map in two.
    doc.fillRect(tool('tile:sand'), { x: 5, y: 0 }, { x: 5, y: 9 });
    const filled = doc.floodFill(tool('tile:stone'), { x: 0, y: 0 });
    expect(filled).toBe(50);
    expect(doc.gidAt('ground', 4, 9)).toBe(tileGid(TILE.STONE));
    expect(doc.gidAt('ground', 6, 0)).toBe(tileGid(TILE.GRASS));
    expect(doc.floodFill(tool('stamp:tree'), { x: 0, y: 0 })).toBe(0);
  });

  it('manages objects, signposts and the player start', () => {
    const doc = MapDocument.create(12, 12);
    const sign = { kind: 'sign', tileX: 2, tileY: 2, text: 'Hello', place: null } as const;
    expect(doc.addObject(sign)).toBe('ok');
    expect(doc.gidAt('decor', 2, 2)).toBe(tileGid(TILE.SIGN));
    expect(doc.addObject({ ...sign, text: 'Again' })).toBe('occupied');
    expect(doc.moveSpawn(2, 2)).toBe('occupied');
    expect(doc.moveObject(0, 3, 2)).toBe('ok');
    expect(doc.gidAt('decor', 2, 2)).toBe(0);
    expect(doc.gidAt('decor', 3, 2)).toBe(tileGid(TILE.SIGN));

    const door = {
      kind: 'door',
      tileX: 5,
      tileY: 5,
      open: false,
      place: { category: 'cafe', name: 'Chai Point' },
    } as const;
    doc.addObject(door);
    const world = parseWorldMap(doc.toTiled());
    expect(world.interactables.map((i) => i.kind)).toEqual(['sign', 'door']);
    expect(world.interactables[1]?.place).toEqual({ category: 'cafe', name: 'Chai Point' });

    doc.erase([{ x: 3, y: 2 }]);
    expect(doc.objects).toHaveLength(1);
    expect(doc.gidAt('decor', 3, 2)).toBe(0);
    doc.undo();
    expect(doc.objects).toHaveLength(2);
  });

  it('reports a blocked player start', () => {
    const doc = MapDocument.create(12, 12);
    doc.paint(tool('tile:brick-wall'), [doc.spawn]);
    expect(doc.validateForPlay()).toHaveLength(1);
  });

  it('turns water under roads into bridges and back', () => {
    const doc = MapDocument.create(12, 12);
    doc.fillRect(tool('tile:water'), { x: 0, y: 4 }, { x: 11, y: 6 });
    const road = {
      surface: 'asphalt',
      widthPx: 64,
      centerLine: true,
      capStart: true,
      capEnd: true,
      points: [
        { x: 5.5 * T, y: 0 },
        { x: 5.5 * T, y: 12 * T },
      ],
    } as const;
    expect(doc.addRoad(road)).toBe('ok');
    expect(doc.gidAt('ground', 5, 5)).toBe(tileGid(TILE.WATER_WALKABLE));
    expect(doc.gidAt('ground', 1, 5)).toBe(tileGid(TILE.WATER));
    expect(doc.roadIndexAt({ x: 5.5 * T, y: 100 })).toBe(0);
    expect(doc.roadIndexAt({ x: 0, y: 100 })).toBe(-1);

    const json = doc.toTiled();
    expect(parseRoads(json)).toEqual([road]);
    expect(MapDocument.fromTiled(json).roads).toEqual([road]);

    doc.removeRoad(0);
    expect(doc.roads).toHaveLength(0);
    expect(doc.gidAt('ground', 5, 5)).toBe(tileGid(TILE.WATER));
  });

  it('keeps map properties such as data attribution', () => {
    const json = {
      ...MapDocument.create(12, 12).toTiled(),
      properties: [
        { name: 'attribution', type: 'string', value: '© OpenStreetMap contributors' },
        { name: 'junk', value: { nested: true } },
      ],
    };
    const doc = MapDocument.fromTiled(json);
    expect(doc.property('attribution')).toBe('© OpenStreetMap contributors');
    expect(doc.property('junk')).toBeUndefined();
    const saved = doc.toTiled([{ name: 'name', type: 'string', value: 'My town' }]) as {
      properties: { name: string }[];
    };
    expect(saved.properties.map((p) => p.name)).toEqual(['attribution', 'name']);
  });

  it('keeps people through edits and saves', () => {
    const doc = MapDocument.create(12, 12);
    const person = {
      kind: 'npc',
      tileX: 3,
      tileY: 3,
      role: 'shopkeeper',
      name: 'Lakshmi',
      look: 6,
      behaviour: 'work',
      radius: 10,
      place: { category: 'shop', name: 'Ratnadeep' },
    } as const;
    expect(doc.addObject(person)).toBe('ok');
    const world = parseWorldMap(doc.toTiled());
    expect(world.npcs).toHaveLength(1);
    expect(world.npcs[0]).toMatchObject({ role: 'shopkeeper', name: 'Lakshmi', look: 6 });
    const copy = MapDocument.fromTiled(doc.toTiled());
    expect(copy.objects).toEqual([person]);
    copy.erase([{ x: 3, y: 3 }]);
    expect(copy.objects).toHaveLength(0);
  });

  it('refuses more people than a map may hold, so saved maps always reopen', () => {
    const doc = MapDocument.create(256, 256);
    const person = (i: number) =>
      ({
        kind: 'npc',
        tileX: i % 256,
        tileY: Math.floor(i / 256) + 1,
        role: 'pedestrian',
        name: 'Ravi',
        look: 0,
        behaviour: 'wander',
        radius: 18,
        place: null,
      }) as const;
    doc.beginStroke();
    for (let i = 0; i < NPC_LIMITS.MAX_PER_MAP; i++) expect(doc.addObject(person(i))).toBe('ok');
    expect(doc.addObject(person(NPC_LIMITS.MAX_PER_MAP))).toBe('limit');
    doc.endStroke();
    expect(MapDocument.fromTiled(doc.toTiled()).objects).toHaveLength(NPC_LIMITS.MAX_PER_MAP);
  });
});
