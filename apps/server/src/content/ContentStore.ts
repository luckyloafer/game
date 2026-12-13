import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  AREA_MANIFEST_PATH,
  mapAssetPath,
  parseAreaManifest,
  parseRoads,
  parseWorldMap,
  type AreaDefinition,
  type WorldContent,
} from '@lifesim/shared';

/** Map files above this size are refused before parsing (DLF Cyber City is ~1.4 MB). */
const MAX_FILE_BYTES = 32 * 1024 * 1024;

export interface AreaBundle {
  readonly area: AreaDefinition;
  readonly content: WorldContent;
}

export class ContentError extends Error {
  override readonly name = 'ContentError';
}

async function readJson(dir: string, relative: string): Promise<unknown> {
  // Paths come from the validated manifest (slug ids), never from clients; still, refuse
  // anything that would resolve outside the content directory.
  const root = path.resolve(dir);
  const file = path.resolve(root, relative);
  if (!file.startsWith(root + path.sep)) throw new ContentError(`Refusing path ${relative}`);
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_FILE_BYTES) {
    throw new ContentError(`${relative} is not a file or is too large`);
  }
  return JSON.parse(await readFile(file, 'utf8')) as unknown;
}

/** The playable areas, loaded and validated once at startup so a bad map fails fast. */
export class ContentStore {
  private constructor(private readonly areas: ReadonlyMap<string, AreaBundle>) {}

  static async load(dir: string): Promise<ContentStore> {
    const manifest = parseAreaManifest(await readJson(dir, AREA_MANIFEST_PATH));
    const areas = new Map<string, AreaBundle>();
    for (const area of manifest.areas) {
      const json = await readJson(dir, mapAssetPath(area.id));
      try {
        areas.set(area.id, {
          area,
          content: { map: parseWorldMap(json), roads: parseRoads(json) },
        });
      } catch (error: unknown) {
        throw new ContentError(
          `Area "${area.id}": ${error instanceof Error ? error.message : 'invalid map'}`,
        );
      }
    }
    return new ContentStore(areas);
  }

  get(areaId: string): AreaBundle | undefined {
    return this.areas.get(areaId);
  }

  get ids(): string[] {
    return [...this.areas.keys()];
  }
}
