import { existsSync, readFileSync } from 'node:fs';
import { parseAreaManifest, type AreaDefinition, type AreaManifest } from '@lifesim/shared';
import { AREA_MANIFEST_FILE } from '../paths';
import { writeJsonFile } from '../tiled/tiledMap';

/** Inserts or replaces an area entry in assets/maps/areas.json, keeping existing order. */
export function upsertArea(area: AreaDefinition): void {
  const current: AreaManifest = existsSync(AREA_MANIFEST_FILE)
    ? parseAreaManifest(JSON.parse(readFileSync(AREA_MANIFEST_FILE, 'utf8')))
    : { version: 1, areas: [] as AreaDefinition[] };

  const areas = [...current.areas];
  const index = areas.findIndex((a) => a.id === area.id);
  if (index === -1) areas.push(area);
  else areas[index] = area;

  // Validate before writing so a bad entry can never reach the game.
  const next = parseAreaManifest({ version: 1, areas });
  writeJsonFile(AREA_MANIFEST_FILE, next);
  console.info(`updated maps/areas.json (${area.id})`);
}
