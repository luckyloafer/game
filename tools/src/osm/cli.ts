/**
 * Imports a real-world area from OpenStreetMap into a playable Tiled map.
 *
 *   npm run map:import -- <area-id> [--refresh]
 *   npm run map:import -- --list
 */
import { join } from 'node:path';
import { parseBuildings, parseWorldMap, TILE_SIZE } from '@lifesim/shared';
import { MAPS_DIR } from '../paths';
import { upsertArea } from '../tiled/areaManifest';
import { buildTiledMap, writeJsonFile } from '../tiled/tiledMap';
import { OSM_AREAS, OSM_ATTRIBUTION } from './areas';
import { buildWorld } from './buildWorld';
import { loadOsmData } from './overpass';

async function main(argv: readonly string[]): Promise<void> {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const [areaId] = argv.filter((a) => !a.startsWith('--'));

  if (flags.has('--list') || areaId === undefined) {
    console.info('Available areas:');
    for (const a of OSM_AREAS) console.info(`  ${a.id.padEnd(20)} ${a.name}`);
    if (areaId === undefined && !flags.has('--list')) process.exitCode = 1;
    return;
  }

  const config = OSM_AREAS.find((a) => a.id === areaId);
  if (!config) throw new Error(`Unknown area "${areaId}". Run with --list to see options.`);

  const data = await loadOsmData(config.id, config.bbox, { refresh: flags.has('--refresh') });
  console.info(`building ${config.name} from ${data.elements.length} OSM elements…`);
  const world = buildWorld(config, data);
  const tiled = buildTiledMap(world);

  // Validate with the exact parsers the game uses, so a broken map can never ship.
  const parsed = parseWorldMap(tiled);
  const footprints = parseBuildings(tiled, TILE_SIZE) ?? [];

  writeJsonFile(join(MAPS_DIR, `${config.id}.json`), tiled);
  console.info(`wrote maps/${config.id}.json`);
  upsertArea({
    id: config.id,
    name: config.name,
    description: config.description,
    source: 'openstreetmap',
    attribution: OSM_ATTRIBUTION,
  });
  const stats = {
    ...world.stats,
    interactables: parsed.interactables.length,
    footprintRects: footprints.reduce((n, b) => n + b.rects.length, 0),
  };
  for (const [key, value] of Object.entries(stats)) console.info(`  ${key.padEnd(22)} ${value}`);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
