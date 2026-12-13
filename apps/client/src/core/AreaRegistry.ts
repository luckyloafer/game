import type { AreaDefinition, AreaManifest } from '@lifesim/shared';

/** Areas available to explore, loaded once from the validated manifest. */
export class AreaRegistry {
  private areas: readonly AreaDefinition[] = [];

  set(manifest: AreaManifest): void {
    this.areas = manifest.areas;
  }

  list(): readonly AreaDefinition[] {
    return this.areas;
  }

  get(id: string): AreaDefinition | undefined {
    return this.areas.find((a) => a.id === id);
  }
}
