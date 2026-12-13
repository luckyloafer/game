import { z } from 'zod';
import { LIMITS } from '../constants/game';
import { sanitizeLabel } from '../text/sanitize';

export const CUSTOM_MAP_LIMITS = {
  /** Maps kept in the browser's library. */
  MAX_MAPS: 50,
  /** Largest map file accepted for import (the real-world DLF map is ~1.1 MB). */
  MAX_FILE_BYTES: 16 * 1024 * 1024,
  NAME_MAX: 60,
} as const;

/** Random UUID-style ids: never derived from user input, safe as storage keys and cache keys. */
export const CUSTOM_MAP_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const nameSchema = z.string().trim().min(1).max(CUSTOM_MAP_LIMITS.NAME_MAX);
const sideSchema = z.number().int().min(1).max(LIMITS.MAP_MAX_TILES_PER_SIDE);
const timeSchema = z.number().int().nonnegative();

/** What the map library lists for each saved map (the map itself is stored separately). */
export const customMapMetaSchema = z.object({
  id: z.string().min(8).max(64).regex(CUSTOM_MAP_ID_PATTERN),
  name: nameSchema,
  widthTiles: sideSchema,
  heightTiles: sideSchema,
  createdAt: timeSchema,
  updatedAt: timeSchema,
  /** Name of the built-in area the map started from, if any. */
  basedOn: z.string().max(80).nullable(),
  /** Data attribution that must be shown while playing (e.g. OpenStreetMap, ODbL). */
  attribution: z.string().max(200).nullable(),
});

export type CustomMapMeta = z.infer<typeof customMapMetaSchema>;

/** Parses stored metadata; returns null for anything malformed (storage is untrusted). */
export function parseCustomMapMeta(json: unknown): CustomMapMeta | null {
  const result = customMapMetaSchema.safeParse(json);
  return result.success ? result.data : null;
}

/** Cleans a user-entered map name; falls back to "Untitled map". */
export function normalizeMapName(input: string): string {
  return sanitizeLabel(input, CUSTOM_MAP_LIMITS.NAME_MAX) || 'Untitled map';
}
