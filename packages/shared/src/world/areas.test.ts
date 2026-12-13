import { describe, expect, it } from 'vitest';
import { AreaManifestError, mapAssetPath, parseAreaManifest } from './areas';

const town = { id: 'maple-town', name: 'Maple Town', description: '', source: 'handmade' };

describe('parseAreaManifest', () => {
  it('accepts a valid manifest', () => {
    expect(parseAreaManifest({ version: 1, areas: [town] }).areas[0]?.id).toBe('maple-town');
  });

  it('rejects ids that could escape the maps folder', () => {
    for (const id of ['../secrets', 'a/b', 'Upper', 'x.json', '']) {
      expect(() => parseAreaManifest({ version: 1, areas: [{ ...town, id }] })).toThrow(
        AreaManifestError,
      );
    }
  });

  it('rejects duplicate ids', () => {
    expect(() => parseAreaManifest({ version: 1, areas: [town, town] })).toThrow(/unique/);
  });

  it('requires attribution for OpenStreetMap areas', () => {
    const osm = { ...town, id: 'osm', source: 'openstreetmap' };
    expect(() => parseAreaManifest({ version: 1, areas: [osm] })).toThrow(/attribution/);
    expect(() =>
      parseAreaManifest({
        version: 1,
        areas: [{ ...osm, attribution: '© OpenStreetMap contributors' }],
      }),
    ).not.toThrow();
  });
});

describe('mapAssetPath', () => {
  it('derives the map path from the id', () => {
    expect(mapAssetPath('dlf-cyber-city')).toBe('assets/maps/dlf-cyber-city.json');
  });

  it('refuses unsafe ids', () => {
    expect(() => mapAssetPath('../../etc/passwd')).toThrow(AreaManifestError);
  });
});
