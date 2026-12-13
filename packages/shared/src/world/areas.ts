import { z } from 'zod';

/** Lowercase slug, e.g. "dlf-cyber-city". Prevents path traversal when building asset URLs. */
export const AREA_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const AREA_MANIFEST_PATH = 'assets/maps/areas.json';

const areaSchema = z
  .object({
    id: z.string().max(64).regex(AREA_ID_PATTERN),
    name: z.string().trim().min(1).max(80),
    description: z.string().max(300),
    source: z.enum(['handmade', 'openstreetmap']),
    attribution: z.string().trim().min(1).max(200).optional(),
  })
  .refine((a) => a.source !== 'openstreetmap' || a.attribution !== undefined, {
    error: 'OpenStreetMap areas must carry attribution (ODbL requirement)',
    path: ['attribution'],
  });

const manifestSchema = z
  .object({
    version: z.literal(1),
    areas: z.array(areaSchema).min(1).max(100),
  })
  .refine((m) => new Set(m.areas.map((a) => a.id)).size === m.areas.length, {
    error: 'Area ids must be unique',
    path: ['areas'],
  });

export type AreaDefinition = z.infer<typeof areaSchema>;
export type AreaManifest = z.infer<typeof manifestSchema>;

export class AreaManifestError extends Error {
  override readonly name = 'AreaManifestError';
}

export function parseAreaManifest(json: unknown): AreaManifest {
  const result = manifestSchema.safeParse(json);
  if (!result.success) {
    throw new AreaManifestError(`Invalid area manifest:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** URL path of an area's Tiled map, derived from its validated id (never from untrusted paths). */
export function mapAssetPath(areaId: string): string {
  if (!AREA_ID_PATTERN.test(areaId) || areaId.length > 64) {
    throw new AreaManifestError(`Invalid area id "${areaId}"`);
  }
  return `assets/maps/${areaId}.json`;
}
