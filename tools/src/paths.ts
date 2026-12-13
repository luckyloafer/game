import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CLIENT_ASSETS_DIR = join(REPO_ROOT, 'apps', 'client', 'public', 'assets');
export const MAPS_DIR = join(CLIENT_ASSETS_DIR, 'maps');
export const AREA_MANIFEST_FILE = join(MAPS_DIR, 'areas.json');
export const CACHE_DIR = join(REPO_ROOT, 'tools', '.cache');
