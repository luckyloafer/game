import { describe, expect, it } from 'vitest';
import {
  computeReachableTiles,
  createCollisionGrid,
  facadeKindOf,
  parseRoads,
  parseWorldMap,
  roofPropOf,
  tileOf,
  type Vec2,
} from '@lifesim/shared';
import { buildTiledMap } from '../tiled/tiledMap';
import { gid, PLASTER_COLORS, plasterWallTile, ROOF_FIRST, TILE, TREE_SPECIES } from '../tileset';
import type { OsmAreaConfig } from './areas';
import { buildWorld } from './buildWorld';
import type { OsmData } from './overpass';

function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

// ~111 m square near the equator => ~56 x 56 tiles at 2 m/tile.
const config: OsmAreaConfig = {
  id: 'test-area',
  name: 'Test Area',
  description: '',
  bbox: { south: 0, west: 0, north: 0.001, east: 0.001 },
  metersPerTile: 2,
  spawn: { lat: 0.0004, lon: 0.0005 },
};

const ring = (s: number, w: number, n: number, e: number) => [
  { lat: s, lon: w },
  { lat: s, lon: e },
  { lat: n, lon: e },
  { lat: n, lon: w },
  { lat: s, lon: w },
];

const data: OsmData = {
  elements: [
    {
      type: 'way',
      id: 1,
      tags: { highway: 'residential' },
      geometry: [
        { lat: 0.0004, lon: 0 },
        { lat: 0.0004, lon: 0.001 },
      ],
    },
    {
      type: 'way',
      id: 2,
      tags: { building: 'commercial', name: 'Tower A' },
      geometry: ring(0.0006, 0.0003, 0.0008, 0.0007),
    },
    { type: 'node', id: 3, lat: 0.0002, lon: 0.0002, tags: { natural: 'tree' } },
    {
      type: 'node',
      id: 4,
      lat: 0.0002,
      lon: 0.0008,
      tags: { amenity: 'cafe', name: 'Chai Point' },
    },
  ],
};

describe('buildWorld', () => {
  const world = buildWorld(config, data);
  const tiled = buildTiledMap(world);
  const map = parseWorldMap(tiled);
  const at = (layer: number[], x: number, y: number) => layer[y * world.width + x];

  it('produces a map the game accepts', () => {
    expect(world.width).toBe(map.widthTiles);
    expect(world.width).toBeGreaterThan(50);
  });

  it('spawns the player on the (smooth) road', () => {
    const roads = parseRoads(tiled);
    expect(roads.length).toBeGreaterThan(0);
    const onRoad = roads.some((r) =>
      r.points.slice(1).some((b, i) => {
        const a = r.points[i] ?? b;
        return distanceToSegment(map.spawn, a, b) <= r.widthPx / 2;
      }),
    );
    expect(onRoad).toBe(true);
  });

  it('draws roads as vectors instead of staircase asphalt tiles', () => {
    expect(world.ground).not.toContain(gid(TILE.ASPHALT));
    expect(parseRoads(tiled)[0]).toMatchObject({
      surface: 'asphalt',
      capStart: true,
      capEnd: true,
    });
  });

  it('puts a door in the building wall that faces the road', () => {
    const doors = map.interactables.filter((i) => i.kind === 'door');
    expect(doors).toHaveLength(1);
    const door = doors[0];
    if (door?.kind !== 'door') throw new Error('expected a door');
    // The road is south of the building, so the door is on the southern wall, with floor inside.
    expect(at(world.ground, door.tileX, door.tileY)).toBe(gid(TILE.OFFICE_FLOOR));
    expect(at(world.decor, door.tileX, door.tileY)).toBe(0);
    expect(at(world.decor, door.tileX, door.tileY + 1)).toBe(0);
    expect(at(world.ground, door.tileX, door.tileY - 1)).toBe(gid(TILE.OFFICE_FLOOR));
    expect(at(world.decor, door.tileX - 1, door.tileY)).toBe(gid(TILE.GLASS_WALL));
  });

  it('places mapped trees, a welcome sign and labels the main entrance', () => {
    const trunks = TREE_SPECIES.map(([trunk]) => gid(trunk));
    expect(world.decor.some((t) => trunks.includes(t))).toBe(true);
    const texts = map.interactables.flatMap((i) => (i.kind === 'sign' ? [i.text] : []));
    expect(texts.some((t) => t.startsWith('Welcome to Test Area'))).toBe(true);
    const entrance = map.interactables.find((i) => i.kind === 'door');
    expect(entrance?.place).toEqual({ name: 'Tower A', category: 'office' });
  });

  it('turns an eatery with no mapped building into a roadside stall', () => {
    expect(world.decor).toContain(gid(TILE.STALL_TEA));
    const stall = map.interactables.find((i) => i.kind === 'sign' && i.place?.category === 'cafe');
    expect(stall).toMatchObject({ text: 'Chai Point\nCafé', place: { name: 'Chai Point' } });
  });

  it('furnishes and styles buildings by what they are, keeping every room walkable', () => {
    const shopAndPg: OsmData = {
      elements: [
        data.elements[0] as OsmData['elements'][number], // the road
        {
          type: 'way',
          id: 40,
          tags: { building: 'yes' },
          geometry: ring(0.0006, 0.0001, 0.0009, 0.0004),
        },
        {
          type: 'node',
          id: 41,
          lat: 0.00075,
          lon: 0.00025,
          tags: { shop: 'general', name: "Uncle's" },
        },
        {
          type: 'way',
          id: 42,
          tags: { building: 'dormitory', name: "Happy Homes Men's PG" },
          geometry: ring(0.0006, 0.0006, 0.0009, 0.0009),
        },
      ],
    };
    const built = buildWorld(config, shopAndPg);
    const parsed = parseWorldMap(buildTiledMap(built));
    const entrances = parsed.interactables.flatMap((i) =>
      i.kind === 'door' && i.place ? [i.place] : [],
    );
    expect(entrances).toEqual(
      expect.arrayContaining([
        { name: "Uncle's", category: 'shop' },
        { name: "Happy Homes Men's PG", category: 'pg' },
      ]),
    );
    for (const tile of [
      TILE.SHOP_WINDOW,
      TILE.SHELF,
      TILE.BRICK_WALL,
      plasterWallTile('cream'),
      TILE.BUNK_BED,
    ]) {
      expect(built.decor).toContain(gid(tile));
    }
    // Both are multi-storey with a signboard over the ground floor.
    const kinds = new Set(built.roofs.map((t) => (t > 0 ? facadeKindOf(t - 1) : undefined)));
    for (const kind of ['brick', 'sign-brick', 'cream', 'sign-cream'] as const) {
      expect(kinds).toContain(kind);
    }

    // Every interior floor tile is reachable once doors are opened (furniture never seals a room).
    const grid = createCollisionGrid(parsed);
    const reachable = computeReachableTiles(grid, tileOf(parsed.spawn));
    const floors = [gid(TILE.OFFICE_FLOOR), gid(TILE.FLOOR)];
    built.ground.forEach((tile, i) => {
      const x = i % built.width;
      const y = Math.floor(i / built.width);
      if (floors.includes(tile) && !grid.isStaticBlockedTile(x, y)) expect(reachable[i]).toBe(1);
    });
  });

  it('adds clearly-labelled ambient stalls only when asked', () => {
    const lively = buildWorld({ ...config, ambientStalls: 2 }, data);
    const ambient = parseWorldMap(buildTiledMap(lively)).interactables.filter(
      (i) => i.kind === 'sign' && i.text.includes('not from map data'),
    );
    expect(ambient).toHaveLength(2);
    expect(ambient[0]?.place?.category).toBe('stall');
    expect(
      world.objects.some((o) =>
        o.properties.some((p) => String(p.value).includes('not from map data')),
      ),
    ).toBe(false);
  });

  it('roofs buildings except their south facade, and parks cars with aisles', () => {
    const lot: OsmData = {
      elements: [
        data.elements[0] as OsmData['elements'][number],
        {
          type: 'way',
          id: 50,
          tags: { building: 'house' },
          geometry: ring(0.0006, 0.0002, 0.0009, 0.0005),
        },
        {
          type: 'way',
          id: 51,
          tags: { amenity: 'parking' },
          geometry: ring(0.00005, 0.0001, 0.00035, 0.0009),
        },
      ],
    };
    const built = buildWorld(config, lot);
    const parsed = parseWorldMap(buildTiledMap(built));
    const isRoof = (t: number) => t >= gid(ROOF_FIRST);
    // The house is the only building: its cells are those under the roofs layer or a wall/door.
    const houseWalls = PLASTER_COLORS.map((c) => gid(plasterWallTile(c)));
    const houseCells = built.roofs.flatMap((t, i) =>
      isRoof(t) || houseWalls.includes(built.decor[i] ?? 0) ? [i] : [],
    );
    expect(houseCells.length).toBeGreaterThan(20);
    const bottom = Math.max(...houseCells.map((i) => Math.floor(i / built.width)));
    for (const i of houseCells) {
      const onFacade = Math.floor(i / built.width) === bottom;
      expect(isRoof(built.roofs[i] ?? 0)).toBe(!onFacade);
    }
    // A G+2 home: one row of upper-floor facade above the ground floor, a tank on the terrace.
    const upper = houseCells.filter((i) => Math.floor(i / built.width) === bottom - 1);
    for (const i of upper) expect(facadeKindOf((built.roofs[i] ?? 0) - 1)).toBeDefined();
    expect(built.roofs.some((t) => roofPropOf(t - 1)?.prop === 'tank')).toBe(true);
    expect(built.stats.parkedCars).toBeGreaterThan(0);
    // Cars never cut the lot off: every parking cell that is not a car is reachable.
    const grid = createCollisionGrid(parsed);
    const reachable = computeReachableTiles(grid, tileOf(parsed.spawn));
    built.ground.forEach((tile, i) => {
      const x = i % built.width;
      const y = Math.floor(i / built.width);
      if (tile === gid(TILE.ASPHALT) && !grid.isStaticBlockedTile(x, y))
        expect(reachable[i]).toBe(1);
    });
  });

  it('is deterministic', () => {
    expect(buildWorld(config, data)).toEqual(world);
  });

  it('cuts roads where they pass under a building, with flat caps at the cut', () => {
    const through: OsmData = {
      elements: [
        {
          type: 'way',
          id: 20,
          tags: { highway: 'service' },
          geometry: [
            { lat: 0.0007, lon: 0 },
            { lat: 0.0007, lon: 0.001 },
          ],
        },
        {
          type: 'way',
          id: 21,
          tags: { building: 'yes' },
          geometry: ring(0.0006, 0.0004, 0.0008, 0.0006),
        },
        {
          type: 'way',
          id: 22,
          tags: { highway: 'residential' },
          geometry: [
            { lat: 0.0003, lon: 0 },
            { lat: 0.0003, lon: 0.001 },
          ],
        },
      ],
    };
    // A 5 m service road at 2 m/tile is 80 px wide; the residential road is wider.
    const service = parseRoads(buildTiledMap(buildWorld(config, through))).filter(
      (r) => r.widthPx === 80,
    );
    expect(service).toHaveLength(2);
    expect(service[0]).toMatchObject({ capStart: true, capEnd: false });
    expect(service[1]).toMatchObject({ capStart: false, capEnd: true });
  });

  it('makes bridges walkable over water', () => {
    const bridge: OsmData = {
      elements: [
        {
          type: 'way',
          id: 30,
          tags: { natural: 'water' },
          geometry: ring(0.0002, 0, 0.0006, 0.001),
        },
        {
          type: 'way',
          id: 31,
          tags: { highway: 'residential', bridge: 'yes' },
          geometry: [
            { lat: 0, lon: 0.0005 },
            { lat: 0.001, lon: 0.0005 },
          ],
        },
      ],
    };
    const built = buildWorld({ ...config, spawn: { lat: 0.0009, lon: 0.0005 } }, bridge);
    expect(built.ground).toContain(gid(TILE.WATER_WALKABLE));
    const parsed = parseWorldMap(buildTiledMap(built));
    const midX = Math.floor(built.width / 2);
    const midY = Math.floor(built.height / 2);
    expect(parsed.staticBlocked[midY * built.width + midX]).toBe(0); // on the bridge
    expect(parsed.staticBlocked[midY * built.width + 2]).toBe(1); // in the lake
  });

  it('styles untyped buildings on commercial land as offices', () => {
    const generic = (withLanduse: boolean): OsmData => ({
      elements: [
        ...(withLanduse
          ? [
              {
                type: 'way' as const,
                id: 10,
                tags: { landuse: 'commercial' },
                geometry: ring(0, 0, 0.001, 0.001),
              },
            ]
          : []),
        {
          type: 'way',
          id: 11,
          tags: { building: 'yes' },
          geometry: ring(0.0006, 0.0003, 0.0008, 0.0007),
        },
        {
          type: 'way',
          id: 12,
          tags: { highway: 'residential' },
          geometry: [
            { lat: 0.0004, lon: 0 },
            { lat: 0.0004, lon: 0.001 },
          ],
        },
      ],
    });
    expect(buildWorld(config, generic(true)).decor).toContain(gid(TILE.GLASS_WALL));
    expect(buildWorld(config, generic(false)).decor).not.toContain(gid(TILE.GLASS_WALL));
  });

  it('populates buildings and streets with people on walkable cells', () => {
    const lively = buildWorld({ ...config, ambientStalls: 2 }, data);
    const map = parseWorldMap(buildTiledMap(lively));
    const grid = createCollisionGrid(map);
    const roles = new Set(map.npcs.map((n) => n.role));
    // Tower A is an office: workers, a receptionist and a guard at the gate; vendors run stalls.
    for (const role of ['office-worker', 'receptionist', 'guard', 'vendor'] as const) {
      expect(roles).toContain(role);
    }
    const cells = new Set<number>();
    const doors = new Set(
      map.interactables.flatMap((i) =>
        i.kind === 'door' ? [i.tileY * map.widthTiles + i.tileX] : [],
      ),
    );
    for (const n of map.npcs) {
      expect(grid.isStaticBlockedTile(n.tileX, n.tileY)).toBe(false);
      const key = n.tileY * map.widthTiles + n.tileX;
      expect(doors.has(key)).toBe(false);
      expect(cells.has(key)).toBe(false); // nobody starts on top of someone else
      cells.add(key);
    }
    const workers = map.npcs.filter((n) => n.role === 'office-worker');
    expect(workers.every((n) => n.place?.name === 'Tower A')).toBe(true);
  });

  it('adds street lights and scenery without cutting off any walkable area', () => {
    const plain = buildWorld({ ...config, ambientStalls: 0 }, data);
    expect(plain.stats.lamps).toBeGreaterThan(0);
    const map = parseWorldMap(buildTiledMap(plain));
    const grid = createCollisionGrid(map);
    const reachable = computeReachableTiles(grid, tileOf(map.spawn));
    // Every open outdoor tile is still reachable from the spawn.
    plain.ground.forEach((_, i) => {
      const x = i % plain.width;
      const y = Math.floor(i / plain.width);
      const outdoors = plain.roofs[i] === 0 && (plain.decor[i] ?? 0) === 0;
      if (outdoors && !grid.isStaticBlockedTile(x, y)) expect(reachable[i]).toBe(1);
    });
  });
});
