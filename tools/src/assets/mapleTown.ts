import { join } from 'node:path';
import { buildingObjects, TILE_SIZE } from '@lifesim/shared';
import { MAPS_DIR } from '../paths';
import { upsertArea } from '../tiled/areaManifest';
import { buildTiledMap, prop, writeJsonFile, type TiledObjectSpec } from '../tiled/tiledMap';
import { gid, TILE, type TileId } from '../tileset';
import { mulberry32 } from './canvas';

const T = TILE_SIZE;
export const MAPLE_TOWN_ID = 'maple-town';

/**
 * The houses (walls `#` and doors `D` around their rooms) as 3D building footprints: each
 * house's bounding rectangle, a two-storey home.
 */
function houseFootprints(): TiledObjectSpec[] {
  const H = MAP_ROWS.length;
  const W = MAP_ROWS[0]?.length ?? 0;
  const wall = (x: number, y: number) => '#D'.includes(MAP_ROWS[y]?.[x] ?? '.');
  const seen = new Set<number>();
  const out: TiledObjectSpec[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!wall(x, y) || seen.has(y * W + x)) continue;
      let x0 = x;
      let x1 = x;
      let y0 = y;
      let y1 = y;
      const stack = [[x, y] as const];
      seen.add(y * W + x);
      while (stack.length > 0) {
        const [cx, cy] = stack.pop() ?? [0, 0];
        x0 = Math.min(x0, cx);
        x1 = Math.max(x1, cx);
        y0 = Math.min(y0, cy);
        y1 = Math.max(y1, cy);
        for (const [nx, ny] of [
          [cx + 1, cy],
          [cx - 1, cy],
          [cx, cy + 1],
          [cx, cy - 1],
        ] as const) {
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || seen.has(ny * W + nx) || !wall(nx, ny))
            continue;
          seen.add(ny * W + nx);
          stack.push([nx, ny]);
        }
      }
      const rect = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
      out.push(
        ...buildingObjects({ id: out.length + 1, kind: 'house', levels: 2, rects: [rect] }, T),
      );
    }
  }
  return out;
}

/** One char per tile; every row must be exactly 40 chars. */
const MAP_ROWS = [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'T...................p..................T',
  'T..#########........p......ssssssssss..T',
  'T..#Bffffff#..T.....p......swwwwwwwws..T',
  'T..#fffffff#........p......swwwwwwwwsT.T',
  'T..#ffffftf#....T...p......swwwwwwwws..T',
  'T..#fffffff#........p.b....swwwwwwwws..T',
  'T..#fffffff#........p......ssssssssss..T',
  'T..####D####........p.........A........T',
  'T......p............p..................T',
  'T......p.S..........p..................T',
  'T......p............p......T...........T',
  'T......p.........ooooooo...............T',
  'T......p.........o$ooooo...............T',
  'Tppppppppppppppppooo@ooopppppppppppppppT',
  'T................ooooooo......p........T',
  'T.........C......ooooooo......p........T',
  'T..==========.......p.........p........T',
  'T..=A......A=.......p.....####D####....T',
  'T..=........=.......p.....#fffffff#....T',
  'T..=...A....=.......p.....#fftffff#....T',
  'T..=........=.......p.T...#fffffff#....T',
  'T..=.A....A.=.......p.....#ffffffB#....T',
  'T..=........=.......p.....#########....T',
  'T..=====G====.......p..........C.......T',
  'T.............T.....p..................T',
  'T....b..........C...p.......T..........T',
  'T...........T.......p..................T',
  'T...................p..................T',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
];

const SIGN_TEXT: Readonly<Record<string, string>> = {
  '9,10': 'Home sweet home.\n\nTip: walk up to a door and press E to open or close it.',
  '18,13':
    'Welcome to Maple Town!\n\nExplore the village, pick up apples and coins, and say hi to your neighbours.',
};

/** People of Maple Town (tile positions on free, walkable tiles). */
const VILLAGERS: readonly {
  x: number;
  y: number;
  role: 'resident' | 'pedestrian' | 'jogger' | 'vendor';
  name: string;
  look: number;
  home?: boolean;
}[] = [
  { x: 6, y: 5, role: 'resident', name: 'Lakshmi', look: 6, home: true },
  { x: 8, y: 7, role: 'resident', name: 'Venkat', look: 12, home: true },
  { x: 31, y: 21, role: 'resident', name: 'Ayesha', look: 26, home: true },
  { x: 21, y: 15, role: 'pedestrian', name: 'Ravi', look: 21 },
  { x: 30, y: 9, role: 'pedestrian', name: 'Sneha', look: 8 },
  { x: 12, y: 26, role: 'jogger', name: 'Arjun', look: 0 },
  { x: 25, y: 4, role: 'pedestrian', name: 'Gopal', look: 13 },
];

interface LegendEntry {
  readonly ground: TileId | 'grass';
  readonly decor?: TileId;
  readonly canopy?: boolean;
  readonly object?: 'sign' | 'door' | 'item' | 'spawn';
  readonly itemId?: 'apple' | 'coin';
  readonly quantity?: number;
}

const LEGEND: Readonly<Record<string, LegendEntry>> = {
  '.': { ground: 'grass' },
  p: { ground: TILE.PATH },
  o: { ground: TILE.STONE },
  w: { ground: TILE.WATER },
  s: { ground: TILE.SAND },
  f: { ground: TILE.FLOOR },
  '#': { ground: TILE.FLOOR, decor: TILE.WALL },
  T: { ground: 'grass', decor: TILE.TREE_TRUNK, canopy: true },
  b: { ground: 'grass', decor: TILE.BUSH },
  '=': { ground: 'grass', decor: TILE.FENCE },
  t: { ground: TILE.FLOOR, decor: TILE.TABLE },
  B: { ground: TILE.FLOOR, decor: TILE.BED },
  S: { ground: 'grass', decor: TILE.SIGN, object: 'sign' },
  $: { ground: TILE.STONE, decor: TILE.SIGN, object: 'sign' },
  D: { ground: TILE.FLOOR, object: 'door' },
  G: { ground: 'grass', object: 'door' },
  A: { ground: 'grass', object: 'item', itemId: 'apple', quantity: 1 },
  C: { ground: 'grass', object: 'item', itemId: 'coin', quantity: 5 },
  '@': { ground: TILE.STONE, object: 'spawn' },
};

export function generateMapleTown(): void {
  const height = MAP_ROWS.length;
  const width = MAP_ROWS[0]?.length ?? 0;
  MAP_ROWS.forEach((row, y) => {
    if (row.length !== width)
      throw new Error(`Map row ${y} has ${row.length} chars, expected ${width}`);
  });

  const ground = new Array<number>(width * height).fill(0);
  const decor = new Array<number>(width * height).fill(0);
  const above = new Array<number>(width * height).fill(0);
  const objects: TiledObjectSpec[] = [];
  const rng = mulberry32(42);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ch = MAP_ROWS[y]?.[x] ?? '';
      const def = LEGEND[ch];
      if (!def) throw new Error(`Unknown map char "${ch}" at ${x},${y}`);
      const i = y * width + x;

      if (def.ground === 'grass') {
        const r = rng();
        ground[i] = gid(r < 0.08 ? TILE.FLOWERS : r < 0.25 ? TILE.GRASS_TUFT : TILE.GRASS);
      } else {
        ground[i] = gid(def.ground);
      }
      if (def.canopy && y === 0) {
        // No row above for the canopy, so top-edge trees become bushes.
        decor[i] = gid(TILE.BUSH);
      } else if (def.decor !== undefined) {
        decor[i] = gid(def.decor);
      }
      if (def.canopy && y > 0) above[i - width] = gid(TILE.TREE_CANOPY);

      const tile = { x: x * T, y: y * T, width: T, height: T };
      switch (def.object) {
        case undefined:
          break;
        case 'spawn':
          objects.push({
            name: 'player_spawn',
            point: true,
            x: x * T + T / 2,
            y: y * T + T - 8,
            width: 0,
            height: 0,
            properties: [prop('kind', 'string', 'spawn')],
          });
          break;
        case 'sign': {
          const text = SIGN_TEXT[`${x},${y}`];
          if (!text) throw new Error(`Sign at ${x},${y} has no text`);
          objects.push({
            ...tile,
            name: 'sign',
            properties: [prop('kind', 'string', 'sign'), prop('text', 'string', text)],
          });
          break;
        }
        case 'door':
          objects.push({
            ...tile,
            name: ch === 'G' ? 'gate' : 'door',
            properties: [prop('kind', 'string', 'door'), prop('open', 'bool', false)],
          });
          break;
        case 'item':
          objects.push({
            ...tile,
            name: def.itemId ?? 'item',
            properties: [
              prop('kind', 'string', 'item'),
              prop('itemId', 'string', def.itemId ?? ''),
              prop('quantity', 'int', def.quantity ?? 1),
            ],
          });
          break;
      }
    }
  }

  // Villagers: at home, out for a walk, by the pond and in the plaza.
  for (const v of VILLAGERS) {
    const i = v.y * width + v.x;
    if (decor[i] !== 0 || objects.some((o) => o.x === v.x * T && o.y === v.y * T)) {
      throw new Error(`Villager ${v.name} at ${v.x},${v.y} is not on a free tile`);
    }
    objects.push({
      x: v.x * T,
      y: v.y * T,
      width: T,
      height: T,
      name: 'npc',
      properties: [
        prop('kind', 'string', 'npc'),
        prop('role', 'string', v.role),
        prop('name', 'string', v.name),
        prop('look', 'int', v.look),
        ...(v.home ? [prop('placeCategory', 'string', 'house')] : []),
      ],
    });
  }

  writeJsonFile(
    join(MAPS_DIR, `${MAPLE_TOWN_ID}.json`),
    buildTiledMap({ width, height, ground, decor, above, objects, buildings: houseFootprints() }),
  );
  console.info(`wrote maps/${MAPLE_TOWN_ID}.json`);
  upsertArea({
    id: MAPLE_TOWN_ID,
    name: 'Maple Town',
    description: 'A small hand-made village with houses, a pond and an orchard.',
    source: 'handmade',
  });
}
