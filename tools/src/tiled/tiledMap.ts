import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** The Tiled writer lives in @lifesim/shared so the in-game map editor writes identical maps. */
export {
  buildTiledMap,
  prop,
  type TiledMapInput,
  type TiledObjectSpec,
  type TiledProperty,
  type TiledPropertyValue,
} from '@lifesim/shared';

export function writeJsonFile(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(data)}\n`);
}
