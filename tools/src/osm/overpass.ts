import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { CACHE_DIR } from '../paths';

export interface BBox {
  readonly south: number;
  readonly west: number;
  readonly north: number;
  readonly east: number;
}

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
] as const;
const USER_AGENT = 'LifeSim-map-importer/0.1 (offline content pipeline)';
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

const latLonSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});
const tagsSchema = z.record(z.string(), z.string());
const geometrySchema = z.array(latLonSchema.nullable());

const nodeSchema = z.object({
  type: z.literal('node'),
  id: z.number().int(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  tags: tagsSchema.optional(),
});
const waySchema = z.object({
  type: z.literal('way'),
  id: z.number().int(),
  tags: tagsSchema.optional(),
  geometry: geometrySchema.optional(),
});
const relationSchema = z.object({
  type: z.literal('relation'),
  id: z.number().int(),
  tags: tagsSchema.optional(),
  members: z.array(
    z.object({
      type: z.enum(['node', 'way', 'relation']),
      ref: z.number().int(),
      role: z.string(),
      geometry: geometrySchema.optional(),
    }),
  ),
});

const overpassResponseSchema = z.object({
  osm3s: z.object({ timestamp_osm_base: z.string().optional() }).optional(),
  remark: z.string().optional(),
  elements: z
    .array(z.discriminatedUnion('type', [nodeSchema, waySchema, relationSchema]))
    .max(250_000),
});

export type LatLon = z.infer<typeof latLonSchema>;
export type OsmNode = z.infer<typeof nodeSchema>;
export type OsmWay = z.infer<typeof waySchema>;
export type OsmRelation = z.infer<typeof relationSchema>;
export type OsmData = z.infer<typeof overpassResponseSchema>;

export function buildOverpassQuery(b: BBox): string {
  const bbox = `${b.south},${b.west},${b.north},${b.east}`;
  return [
    '[out:json][timeout:90];',
    '(',
    `  way["building"](${bbox});`,
    `  relation["building"](${bbox});`,
    `  way["highway"](${bbox});`,
    `  way["natural"](${bbox});`,
    `  relation["natural"="water"](${bbox});`,
    `  way["waterway"](${bbox});`,
    `  way["water"](${bbox});`,
    `  way["landuse"](${bbox});`,
    `  relation["landuse"](${bbox});`,
    `  way["leisure"](${bbox});`,
    `  way["amenity"](${bbox});`,
    `  way["tourism"](${bbox});`,
    `  way["shop"](${bbox});`,
    `  way["office"](${bbox});`,
    `  way["place"="square"](${bbox});`,
    `  node["natural"="tree"](${bbox});`,
    `  node["shop"](${bbox});`,
    `  node["amenity"~"^(restaurant|cafe|fast_food|food_court|ice_cream|bar|pub|bank|atm|pharmacy|hospital|clinic|doctors|dentist|school|college|university|kindergarten|library|place_of_worship|fuel|community_centre)$"](${bbox});`,
    `  node["tourism"~"^(hotel|motel|hostel|guest_house)$"](${bbox});`,
    `  node["healthcare"](${bbox});`,
    `  node["name"]["amenity"](${bbox});`,
    `  node["name"]["office"](${bbox});`,
    `  node["name"]["tourism"](${bbox});`,
    `  node["name"]["leisure"](${bbox});`,
    ');',
    'out geom;',
  ].join('\n');
}

/** Validates an Overpass JSON response. Treat it as untrusted input. */
export function parseOverpassResponse(json: unknown): OsmData {
  const result = overpassResponseSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`Unexpected Overpass response:\n${z.prettifyError(result.error)}`);
  }
  if (result.data.remark?.toLowerCase().includes('error')) {
    throw new Error(`Overpass reported an error: ${result.data.remark}`);
  }
  return result.data;
}

async function fetchOverpass(query: string): Promise<unknown> {
  const failures: string[] = [];
  for (const endpoint of ENDPOINTS) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const declared = Number(response.headers.get('content-length') ?? 0);
      if (declared > MAX_RESPONSE_BYTES) throw new Error('response too large');
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) throw new Error('response too large');
      return JSON.parse(text) as unknown;
    } catch (error: unknown) {
      failures.push(`${endpoint}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`All Overpass endpoints failed:\n  ${failures.join('\n  ')}`);
}

const cacheEntrySchema = z.object({
  queryHash: z.string(),
  fetchedAt: z.string(),
  response: z.unknown(),
});

/**
 * Loads OSM data for an area, using a local cache so re-running the importer
 * does not hit the public Overpass servers (please respect their usage policy).
 */
export async function loadOsmData(
  areaId: string,
  bbox: BBox,
  options: { refresh: boolean },
): Promise<OsmData> {
  const query = buildOverpassQuery(bbox);
  const queryHash = createHash('sha256').update(query).digest('hex');
  const cacheFile = join(CACHE_DIR, 'osm', `${areaId}.json`);

  if (!options.refresh && existsSync(cacheFile)) {
    const cached = cacheEntrySchema.safeParse(JSON.parse(readFileSync(cacheFile, 'utf8')));
    if (cached.success && cached.data.queryHash === queryHash) {
      console.info(`using cached OSM data from ${cached.data.fetchedAt}`);
      return parseOverpassResponse(cached.data.response);
    }
  }

  console.info('downloading OSM data from Overpass…');
  const response = await fetchOverpass(query);
  const data = parseOverpassResponse(response);
  mkdirSync(join(CACHE_DIR, 'osm'), { recursive: true });
  writeFileSync(
    cacheFile,
    JSON.stringify({ queryHash, fetchedAt: new Date().toISOString(), response }),
  );
  return data;
}
