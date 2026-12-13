import {
  buildingObjects,
  decomposeRects,
  LIMITS,
  PLACE_CATEGORIES,
  PLACE_LABELS,
  TILE_SIZE,
  type PlaceCategory,
  type PlaceInfo,
  type Vec2,
} from '@lifesim/shared';
import { prop, type TiledObjectSpec, type TiledProperty } from '../tiled/tiledMap';
import { CAR_COLORS, carTile, gid, SCENERY, TILE } from '../tileset';
import { OSM_ATTRIBUTION, type OsmAreaConfig } from './areas';
import {
  addFrontage,
  addStreetFrontage,
  buildFootprints,
  buildingKind,
  categorizeBuildings,
  estimateLevels,
  furnish,
  paintBuilding,
  paintRoof,
  paveWalkway,
  placeDoors,
  type BuildingFootprint,
  type Door,
  type PlaceArea,
} from './buildings';
import {
  classifyArea,
  classifyLine,
  classifyPoint,
  placeCategoryFromTags,
  sanitizeLabel,
  type AreaClass,
  type LineClass,
  type Tags,
} from './classify';
import type { LatLon, OsmData } from './overpass';
import { GeoProjection } from './projection';
import {
  fillSegments,
  polylineSegments,
  segmentsArea,
  strokePolyline,
  type Segment,
} from './raster';
import {
  addStreetScenery,
  placePeople,
  SCENERY_TOPS,
  treeSpeciesAt,
  type StaffedSpot,
} from './streetLife';
import { CELL, cellNoise, NO_TILE, VEGETATION, WorldGrid } from './worldGrid';

const T = TILE_SIZE;

const TUNING = {
  MAX_SIGNS: 150,
  FOREST_TREE_DENSITY: 0.07,
  PARK_TREE_DENSITY: 0.015,
  /** Thinnest stroke (tiles) that still yields a 4-connected walkable line. */
  MIN_LINE_RADIUS: 0.75,
  /** Minimum spacing (tiles) between signs/stalls. */
  SIGN_SPACING: 3,
  /** Ambient stalls keep at least this far from each other and from real places. */
  AMBIENT_SPACING: 9,
  /** Customers around each staffed stall. */
  STALL_CUSTOMERS: 2,
} as const;

/** Roadside stalls added for atmosphere when `ambientStalls` is set. Clearly labelled in-game. */
const AMBIENT_STALLS: readonly { label: string; tile: number; blurb: string }[] = [
  { label: 'Chai stall', tile: TILE.STALL_TEA, blurb: 'Hot cutting chai and Osmania biscuits.' },
  { label: 'Fruit cart', tile: TILE.STALL_FRUIT, blurb: 'Fresh seasonal fruit by the kilo.' },
  { label: 'Tiffin cart', tile: SCENERY.CART_SNACK, blurb: 'Idli, dosa, vada and punugulu.' },
  {
    label: 'Sugarcane juice',
    tile: SCENERY.STALL_JUICE,
    blurb: 'Fresh sugarcane juice with ginger and lime.',
  },
  {
    label: 'Vegetable stall',
    tile: SCENERY.VEG_STALL,
    blurb: 'Tomatoes, onions, greens, chillies.',
  },
  { label: 'Pani puri cart', tile: SCENERY.CART_SNACK, blurb: 'Pani puri and masala puri.' },
  { label: 'Bhutta cart', tile: SCENERY.CART_CORN, blurb: 'Roasted corn with lime and chilli.' },
  { label: 'Banana seller', tile: SCENERY.FRUIT_CRATES, blurb: 'Bananas, guavas and mangoes.' },
  { label: 'Mirchi bajji cart', tile: SCENERY.CART_SWEETS, blurb: 'Mirchi bajji and hot jalebi.' },
];

interface AreaFeature {
  readonly cls: AreaClass;
  readonly segments: Segment[];
  readonly area: number;
  readonly tags: Tags;
}

interface LineFeature {
  readonly cls: LineClass;
  readonly points: Vec2[];
}

interface PoiFeature {
  readonly at: Vec2;
  readonly tags: Tags;
  readonly name: string | null;
  readonly label: string;
  readonly category: PlaceCategory | null;
}

/** A solid prop that players can read (sign, stall, ATM, pump…). */
interface ReadableProp {
  readonly cell: number;
  readonly text: string;
  readonly place?: PlaceInfo;
}

export interface BuiltWorld {
  readonly width: number;
  readonly height: number;
  readonly ground: number[];
  readonly decor: number[];
  readonly above: number[];
  readonly roofs: number[];
  readonly objects: TiledObjectSpec[];
  /** Smooth road centre-lines (Tiled polylines, world px). */
  readonly roads: TiledObjectSpec[];
  /** Building footprints for the 3D city (tile-aligned rectangles). */
  readonly buildings: TiledObjectSpec[];
  readonly properties: TiledProperty[];
  readonly stats: Readonly<Record<string, number>>;
}

interface RoadPiece {
  readonly points: Vec2[];
  readonly capStart: boolean;
  readonly capEnd: boolean;
}

/** Sampling step (tiles) when cutting roads where they pass under buildings / leave the map. */
const ROAD_CLIP_STEP = 0.25;
/** Roads are kept this many tiles beyond the map edge so they don't visibly stop short. */
const ROAD_EDGE_MARGIN = 2;

/**
 * Splits a road centre-line (tile units) into the pieces that lie on open ground, so vector
 * roads never paint over building interiors. Cut ends get flat caps; natural ends get round ones.
 */
function clipRoad(g: WorldGrid, points: readonly Vec2[]): RoadPiece[] {
  const blocked = (p: Vec2): boolean => {
    if (
      p.x < -ROAD_EDGE_MARGIN ||
      p.y < -ROAD_EDGE_MARGIN ||
      p.x > g.width + ROAD_EDGE_MARGIN ||
      p.y > g.height + ROAD_EDGE_MARGIN
    ) {
      return true;
    }
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    return g.inBounds(x, y) && g.building[g.idx(x, y)] !== 0;
  };

  const pieces: RoadPiece[] = [];
  let current: Vec2[] = [];
  let capStart = true;
  let lastOpen: Vec2 | null = null;
  let cutBefore = false;
  const finish = (capEnd: boolean) => {
    if (lastOpen && current[current.length - 1] !== lastOpen) current.push(lastOpen);
    if (current.length >= 2) pieces.push({ points: current, capStart, capEnd });
    current = [];
  };

  for (let s = 0; s + 1 < points.length; s++) {
    const a = points[s];
    const b = points[s + 1];
    if (!a || !b) continue;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / ROAD_CLIP_STEP));
    for (let k = s === 0 ? 0 : 1; k <= steps; k++) {
      const t = k / steps;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (blocked(p)) {
        if (current.length > 0) finish(false);
        cutBefore = true;
        lastOpen = null;
        continue;
      }
      if (current.length === 0) {
        current.push(p);
        capStart = !cutBefore;
      } else if (k === steps) {
        current.push(p); // original vertex
      }
      lastOpen = p;
      cutBefore = false;
    }
  }
  if (current.length > 0) finish(true);
  return pieces;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

function toPoints(
  geometry: readonly (LatLon | null)[] | undefined,
  proj: GeoProjection,
): Vec2[] | null {
  if (!geometry || geometry.length < 2) return null;
  const points: Vec2[] = [];
  for (const p of geometry) {
    if (!p) return null; // incomplete geometry: skip rather than guess
    points.push(proj.toTile(p));
  }
  return points;
}

function isClosed(points: readonly Vec2[]): boolean {
  const first = points[0];
  const last = points[points.length - 1];
  return points.length >= 4 && !!first && !!last && first.x === last.x && first.y === last.y;
}

function collectFeatures(data: OsmData, proj: GeoProjection) {
  const areas: AreaFeature[] = [];
  const lines: LineFeature[] = [];
  const pois: PoiFeature[] = [];
  const trees: Vec2[] = [];
  const placeAreas: PlaceArea[] = [];

  const addArea = (tags: Tags, segments: Segment[]) => {
    if (segments.length < 3) return;
    const cls = classifyArea(tags);
    if (cls) areas.push({ cls, segments, area: segmentsArea(segments), tags });
    // Campuses, fuel stations, hospitals… tell us what the buildings inside them are.
    const category = tags.building === undefined ? placeCategoryFromTags(tags) : null;
    if (category) {
      const name = tags.name === undefined ? null : sanitizeLabel(tags.name) || null;
      placeAreas.push({ category, name, segments });
    }
  };

  for (const el of data.elements) {
    const tags = el.tags ?? {};
    if (el.type === 'node') {
      const cls = classifyPoint(tags);
      if (cls?.kind === 'tree') trees.push(proj.toTile(el));
      else if (cls?.kind === 'poi') pois.push({ at: proj.toTile(el), tags, ...cls });
    } else if (el.type === 'way') {
      const pts = toPoints(el.geometry, proj);
      if (!pts) continue;
      const area = classifyArea(tags);
      const isArea = isClosed(pts) || area?.kind === 'building';
      if (isArea && (area || placeCategoryFromTags(tags))) {
        addArea(tags, polylineSegments(pts, true));
        continue;
      }
      const line = classifyLine(tags);
      if (line) lines.push({ cls: line, points: pts });
    } else if (tags.type === 'multipolygon') {
      const segments: Segment[] = [];
      let complete = true;
      for (const member of el.members) {
        if (member.type !== 'way' || (member.role !== 'outer' && member.role !== 'inner')) continue;
        const pts = toPoints(member.geometry, proj);
        if (!pts) {
          complete = false;
          break;
        }
        // Members are not closed individually; together they form closed rings (even-odd fill).
        segments.push(...polylineSegments(pts, false));
      }
      if (complete) addArea(tags, segments);
    }
  }
  return { areas, lines, pois, trees, placeAreas };
}

export function buildWorld(config: OsmAreaConfig, data: OsmData): BuiltWorld {
  const proj = new GeoProjection(config.bbox, config.metersPerTile);
  const { widthTiles: width, heightTiles: height } = proj;
  const maxSide = LIMITS.MAP_MAX_TILES_PER_SIDE;
  if (width > maxSide || height > maxSide) {
    throw new Error(
      `Area is ${width}x${height} tiles (max ${maxSide}). Shrink the bbox or raise metersPerTile.`,
    );
  }

  const g = new WorldGrid(width, height);
  const { areas, lines, pois, trees: mappedTrees, placeAreas } = collectFeatures(data, proj);
  const radiusFor = (meters: number) =>
    Math.max(TUNING.MIN_LINE_RADIUS, proj.metersToTiles(meters) / 2);
  const cellAt = (p: Vec2): number => {
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    return g.inBounds(x, y) ? g.idx(x, y) : -1;
  };

  // 1. Ground surfaces, largest first so smaller features (a park inside a campus) win.
  const surfaces = areas.filter((a) => a.cls.kind === 'surface').sort((a, b) => b.area - a.area);
  for (const s of surfaces) {
    if (s.cls.kind !== 'surface') continue;
    const surface = s.cls.surface;
    fillSegments(s.segments, width, height, (x, y) => {
      g.setSurface(x, y, surface);
    });
  }

  // 2. Water bodies and waterways.
  const plotWater = (x: number, y: number): void => {
    g.setWater(x, y);
  };
  for (const a of areas) {
    if (a.cls.kind === 'water') fillSegments(a.segments, width, height, plotWater);
  }
  for (const l of lines) {
    if (l.cls.kind !== 'waterway') continue;
    strokePolyline(l.points, radiusFor(l.cls.widthMeters), width, height, plotWater);
  }

  // 3. Roads and paths, narrowest first so wide roads win at junctions. Over water = bridge.
  const roads = lines
    .flatMap((l) => (l.cls.kind === 'road' ? [{ points: l.points, road: l.cls }] : []))
    .sort((a, b) => a.road.widthMeters - b.road.widthMeters);
  for (const { points: pts, road } of roads) {
    strokePolyline(pts, radiusFor(road.widthMeters), width, height, (x, y) => {
      g.setRoad(x, y);
    });
  }

  // 4. Buildings: footprint → what it is → look → doors → shop-fronts.
  const footprints: BuildingFootprint[] = areas.flatMap((a) =>
    a.cls.kind === 'building' ? [{ tags: a.tags, segments: a.segments }] : [],
  );
  const buildings = buildFootprints(g, footprints);
  const poisInside = new Map<number, PoiFeature[]>();
  for (const p of pois) {
    const i = cellAt(p.at);
    const id = i >= 0 ? (g.building[i] ?? 0) : 0;
    if (id !== 0) poisInside.set(id, [...(poisInside.get(id) ?? []), p]);
  }
  const absorbed = categorizeBuildings(buildings, poisInside, placeAreas);
  const roadDistance = g.distanceFromRoads();
  const frontage = addStreetFrontage(g, buildings, roadDistance);
  for (const b of buildings) paintBuilding(g, b);
  const doorsByBuilding = new Map<number, Door[]>();
  let walkways = 0;
  for (const b of buildings) {
    const doors = placeDoors(g, b, roadDistance);
    doorsByBuilding.set(b.id, doors);
    addFrontage(g, b, doors);
    for (const door of doors) walkways += paveWalkway(g, door.outside, roadDistance);
  }

  // 5. Trees: mapped trees first, then scattered in forests and parks.
  let trees = 0;
  const placeTree = (x: number, y: number, forest = false): void => {
    if (!g.inBounds(x, y)) return;
    const i = g.idx(x, y);
    if (g.cell[i] !== CELL.OPEN || g.reserved[i]) return;
    const [trunk, top] = treeSpeciesAt(x, y, forest);
    g.placeProp(i, trunk);
    if (y > 0 && g.above[i - width] === NO_TILE) g.above[i - width] = top;
    trees++;
  };
  for (const t of mappedTrees) placeTree(Math.floor(t.x), Math.floor(t.y));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const veg = g.vegetation[g.idx(x, y)];
      const density =
        veg === VEGETATION.FOREST
          ? TUNING.FOREST_TREE_DENSITY
          : veg === VEGETATION.PARK
            ? TUNING.PARK_TREE_DENSITY
            : 0;
      if (density > 0 && cellNoise(x, y, 3) < density) placeTree(x, y, veg === VEGETATION.FOREST);
    }
  }

  // 5b. Parked cars: 2x2 sprites on a grid with aisles, so parking lots stay walkable.
  let cars = 0;
  const parkable = (x: number, y: number) => {
    if (!g.inBounds(x, y)) return false;
    const i = g.idx(x, y);
    return g.parking[i] === 1 && g.cell[i] === CELL.OPEN && g.reserved[i] === 0;
  };
  for (let y = 1; y + 1 < height; y += 4) {
    for (let x = 1; x + 1 < width; x += 3) {
      if (!parkable(x, y) || !parkable(x + 1, y) || !parkable(x, y + 1) || !parkable(x + 1, y + 1))
        continue;
      if (cellNoise(x, y, 5) < 0.25) continue; // a few empty bays
      const color = Math.floor(cellNoise(x, y, 6) * CAR_COLORS.length);
      const parts = [
        [x, y],
        [x + 1, y],
        [x, y + 1],
        [x + 1, y + 1],
      ] as const;
      parts.forEach(([px, py], part) => {
        g.placeProp(g.idx(px, py), carTile(color, part as 0 | 1 | 2 | 3));
      });
      cars++;
    }
  }

  // 6. Spawn: the road cell nearest the requested point that belongs to a large walkable region.
  const { label, sizes } = g.walkableComponents();
  const largest = Math.max(0, ...sizes);
  const target = proj.toTile(
    config.spawn ?? {
      lat: (config.bbox.north + config.bbox.south) / 2,
      lon: (config.bbox.east + config.bbox.west) / 2,
    },
  );
  let spawnCell = -1;
  let best = Number.POSITIVE_INFINITY;
  for (const wanted of [CELL.ROAD, CELL.OPEN]) {
    for (let i = 0; i < g.cell.length; i++) {
      if (g.cell[i] !== wanted || g.reserved[i]) continue;
      const region = sizes[label[i] ?? -1] ?? 0;
      if (region < largest * 0.25) continue;
      const [x, y] = g.xy(i);
      const d = (x + 0.5 - target.x) ** 2 + (y + 0.5 - target.y) ** 2;
      if (d < best) {
        best = d;
        spawnCell = i;
      }
    }
    if (spawnCell !== -1) break;
  }
  if (spawnCell === -1) throw new Error('No walkable spawn location found in this area');
  const [spawnX, spawnY] = g.xy(spawnCell);
  g.reserved[spawnCell] = 1;

  // 7. Readable props: welcome sign, campus/fuel signs, pins inside buildings, roadside stalls.
  const readables: ReadableProp[] = [];
  const spacedFromProps = (i: number, spacing: number) => {
    const [x, y] = g.xy(i);
    return !readables.some((r) => {
      const [rx, ry] = g.xy(r.cell);
      return Math.max(Math.abs(rx - x), Math.abs(ry - y)) < spacing;
    });
  };
  const freeOutdoor = (i: number) =>
    g.cell[i] === CELL.OPEN && g.reserved[i] === 0 && spacedFromProps(i, TUNING.SIGN_SPACING);
  /** Stalls and pumps that someone runs (vendors are placed with the other people). */
  const staffed: StaffedSpot[] = [];
  const VENDED = new Set<number>([
    TILE.STALL_TEA,
    TILE.STALL_FRUIT,
    SCENERY.VEG_STALL,
    SCENERY.FRUIT_CRATES,
    SCENERY.CART_SNACK,
    SCENERY.CART_CORN,
    SCENERY.CART_SWEETS,
    SCENERY.STALL_JUICE,
  ]);
  const addReadable = (cell: number, tile: number, text: string, place?: PlaceInfo) => {
    if (cell < 0 || readables.length >= TUNING.MAX_SIGNS) return;
    g.placeProp(cell, tile);
    // Carts and stalls get their umbrella/awning on the layer above, like tree canopies.
    const top = SCENERY_TOPS.get(tile);
    if (top !== undefined && cell >= width && g.above[cell - width] === NO_TILE)
      g.above[cell - width] = top;
    readables.push({ cell, text, ...(place ? { place } : {}) });
    if (VENDED.has(tile)) {
      staffed.push({
        cell,
        role: 'vendor',
        customers: TUNING.STALL_CUSTOMERS,
        ...(place ? { place } : {}),
      });
    } else if (tile === TILE.FUEL_PUMP) {
      staffed.push({ cell, role: 'attendant', customers: 0, ...(place ? { place } : {}) });
    }
  };
  const describe = (name: string | null, labelText: string) =>
    name ? `${name}\n${labelText}` : labelText;

  addReadable(
    g.findNear(spawnX, spawnY, 6, freeOutdoor),
    TILE.SIGN,
    `Welcome to ${config.name}!\n\nThis area is generated from real-world map data.\nMap data © OpenStreetMap contributors.`,
  );

  let pumps = 0;
  for (const area of placeAreas) {
    let cx = 0;
    let cy = 0;
    for (const [a] of area.segments) {
      cx += a.x;
      cy += a.y;
    }
    cx = Math.floor(cx / area.segments.length);
    cy = Math.floor(cy / area.segments.length);
    const place: PlaceInfo = { name: area.name, category: area.category };
    if (area.category === 'fuel') {
      for (let k = 0; k < 2; k++) {
        const cell = g.findNear(cx + k * 3, cy, 6, freeOutdoor);
        if (cell >= 0) {
          addReadable(cell, TILE.FUEL_PUMP, describe(area.name, 'Fuel station'), place);
          pumps++;
        }
      }
    } else if (area.name) {
      const cell = g.findNear(cx, cy, 10, freeOutdoor);
      addReadable(cell, TILE.SIGN, describe(area.name, PLACE_LABELS[area.category]), place);
    }
  }

  let stalls = 0;
  for (const p of pois) {
    if (absorbed.has(p)) continue;
    const at = cellAt(p.at);
    if (at < 0) continue;
    const [px, py] = g.xy(at);
    const place: PlaceInfo | undefined = p.category
      ? { name: p.name, category: p.category }
      : undefined;
    const text = describe(p.name, p.label);
    const insideBuilding = g.building[at] ?? 0;
    if (insideBuilding !== 0) {
      // A company/shop inside a larger building: a plaque inside, on the floor near the pin.
      const floorOrOutside = (i: number) =>
        (g.cell[i] === CELL.FLOOR || g.cell[i] === CELL.OPEN) &&
        g.reserved[i] === 0 &&
        spacedFromProps(i, TUNING.SIGN_SPACING);
      addReadable(g.findNear(px, py, 6, floorOrOutside), TILE.SIGN, text, place);
      continue;
    }
    const cell = g.findNear(px, py, 4, freeOutdoor);
    if (p.tags.amenity === 'atm') {
      addReadable(cell, TILE.ATM, text, place);
    } else if (p.category === 'food' || p.category === 'cafe') {
      // Eateries with no mapped building: roadside stalls/carts, as tiffin centres often are.
      addReadable(cell, TILE.STALL_TEA, text, place);
      stalls++;
    } else if (p.category === 'shop' || p.category === 'stall') {
      addReadable(cell, TILE.STALL_FRUIT, text, place);
      stalls++;
    } else {
      addReadable(cell, TILE.SIGN, text, place);
    }
  }

  let ambient = 0;
  const wantedAmbient = config.ambientStalls ?? 0;
  if (wantedAmbient > 0) {
    const candidates: number[] = [];
    for (let i = 0; i < g.cell.length; i++) {
      if (g.cell[i] !== CELL.OPEN || g.reserved[i] || g.ground[i] === TILE.WATER) continue;
      const [x, y] = g.xy(i);
      const besideRoad = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].some(
        ([dx = 0, dy = 0]) =>
          g.inBounds(x + dx, y + dy) && g.cell[g.idx(x + dx, y + dy)] === CELL.ROAD,
      );
      if (besideRoad) candidates.push(i);
    }
    candidates.sort((a, b) => {
      const [ax, ay] = g.xy(a);
      const [bx, by] = g.xy(b);
      return cellNoise(ax, ay, 11) - cellNoise(bx, by, 11);
    });
    for (const cell of candidates) {
      if (ambient >= wantedAmbient) break;
      if (!spacedFromProps(cell, TUNING.AMBIENT_SPACING)) continue;
      const kind = AMBIENT_STALLS[ambient % AMBIENT_STALLS.length];
      if (!kind) break;
      addReadable(
        cell,
        kind.tile,
        `${kind.label}\n${kind.blurb}\n\n(A typical roadside stall, added for atmosphere — not from map data.)`,
        { name: kind.label, category: 'stall' },
      );
      ambient++;
    }
  }

  // 7b. Street scenery: lights, avenue trees, benches, parked vehicles, front-garden plants.
  const scenery = addStreetScenery(g, buildings, doorsByBuilding);

  // 8. Furnish interiors last, so plaques placed inside buildings keep their spots.
  let furniture = 0;
  for (const b of buildings) furniture += furnish(g, b, doorsByBuilding.get(b.id) ?? []);
  let roofCells = 0;
  let facadeCells = 0;
  let roofProps = 0;
  const footprintObjects: TiledObjectSpec[] = [];
  for (const b of buildings) {
    const r = paintRoof(g, b, config.metersPerTile);
    roofCells += r.roofCells;
    facadeCells += r.facadeCells;
    roofProps += r.roofProps;
    const footprint = {
      id: b.id,
      kind: buildingKind(b),
      levels: estimateLevels(b, config.metersPerTile),
      rects: decomposeRects(b.cells, width),
    };
    footprintObjects.push(...buildingObjects(footprint, T));
  }

  // 8b. People: occupants by building use, guards, vendors with customers, pedestrians.
  const people = placePeople(g, buildings, doorsByBuilding, staffed);

  // 9. Emit Tiled data.
  const toGids = (layer: Int16Array): number[] =>
    Array.from(layer, (t) => (t === NO_TILE ? 0 : gid(t)));
  const tileRect = (i: number) => {
    const [x, y] = g.xy(i);
    return { x: x * T, y: y * T, width: T, height: T };
  };
  const placeProps = (place: PlaceInfo | undefined): TiledProperty[] =>
    place
      ? [
          prop('placeCategory', 'string', place.category),
          ...(place.name ? [prop('placeName', 'string', place.name)] : []),
        ]
      : [];

  const objects: TiledObjectSpec[] = [
    {
      name: 'player_spawn',
      point: true,
      x: spawnX * T + T / 2,
      y: spawnY * T + T - 8,
      width: 0,
      height: 0,
      properties: [prop('kind', 'string', 'spawn')],
    },
  ];
  let doorCount = 0;
  const byCategory = Object.fromEntries(PLACE_CATEGORIES.map((c) => [c, 0])) as Record<
    PlaceCategory,
    number
  >;
  for (const b of buildings) {
    byCategory[b.category]++;
    (doorsByBuilding.get(b.id) ?? []).forEach((door, k) => {
      doorCount++;
      // The main entrance carries the place identity (icon + name); side doors are plain.
      const place = k === 0 ? placeProps({ name: b.name, category: b.category }) : [];
      objects.push({
        ...tileRect(door.wall),
        name: 'door',
        properties: [prop('kind', 'string', 'door'), prop('open', 'bool', false), ...place],
      });
    });
  }
  for (const r of readables) {
    objects.push({
      ...tileRect(r.cell),
      name: 'sign',
      properties: [
        prop('kind', 'string', 'sign'),
        prop('text', 'string', r.text),
        ...placeProps(r.place),
      ],
    });
  }
  const byRole: Record<string, number> = {};
  for (const p of people) {
    byRole[p.role] = (byRole[p.role] ?? 0) + 1;
    objects.push({
      ...tileRect(p.cell),
      name: 'npc',
      properties: [
        prop('kind', 'string', 'npc'),
        prop('role', 'string', p.role),
        prop('look', 'int', p.look),
        ...placeProps(p.place),
      ],
    });
  }

  // Smooth road centre-lines, narrowest first (wider roads draw over them at junctions).
  const roadObjects: TiledObjectSpec[] = [];
  for (const { points: pts, road } of roads) {
    const widthPx = round1(radiusFor(road.widthMeters) * 2 * T);
    const centerLine = road.surface === 'asphalt' && road.widthMeters >= 9;
    for (const piece of clipRoad(g, pts)) {
      const origin = piece.points[0] ?? { x: 0, y: 0 };
      const ox = round1(origin.x * T);
      const oy = round1(origin.y * T);
      roadObjects.push({
        name: 'road',
        x: ox,
        y: oy,
        width: 0,
        height: 0,
        polyline: piece.points.map((p) => ({ x: round1(p.x * T - ox), y: round1(p.y * T - oy) })),
        properties: [
          prop('surface', 'string', road.surface),
          prop('width', 'float', widthPx),
          prop('centerLine', 'bool', centerLine),
          prop('capStart', 'bool', piece.capStart),
          prop('capEnd', 'bool', piece.capEnd),
        ],
      });
    }
  }

  const { bbox } = config;
  return {
    width,
    height,
    ground: toGids(g.ground),
    decor: toGids(g.decor),
    above: toGids(g.above),
    roofs: toGids(g.roof),
    objects,
    roads: roadObjects,
    buildings: footprintObjects,
    properties: [
      prop('source', 'string', 'OpenStreetMap'),
      prop('attribution', 'string', OSM_ATTRIBUTION),
      prop('license', 'string', 'ODbL-1.0'),
      prop('osmTimestamp', 'string', data.osm3s?.timestamp_osm_base ?? 'unknown'),
      prop('bbox', 'string', `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`),
      prop('metersPerTile', 'float', config.metersPerTile),
    ],
    stats: {
      widthTiles: width,
      heightTiles: height,
      buildings: buildings.length,
      streetFrontage: frontage,
      buildingsWithoutDoor: buildings.filter((b) => (doorsByBuilding.get(b.id)?.length ?? 0) === 0)
        .length,
      doors: doorCount,
      roads: roads.length,
      roadPieces: roadObjects.length,
      surfaces: surfaces.length,
      trees,
      furniture,
      roofCells,
      facadeCells,
      roofProps,
      walkwayTiles: walkways,
      ...scenery,
      people: people.length,
      ...Object.fromEntries(Object.entries(byRole).map(([r, n]) => [`people:${r}`, n])),
      parkedCars: cars,
      signsAndProps: readables.length,
      stalls,
      ambientStalls: ambient,
      fuelPumps: pumps,
      ...Object.fromEntries(
        Object.entries(byCategory)
          .filter(([, n]) => n > 0)
          .map(([c, n]) => [`buildings:${c}`, n]),
      ),
    },
  };
}
