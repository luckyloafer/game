export const SceneKeys = {
  PRELOAD: 'preload',
  AREA_SELECT: 'area-select',
  MAP_LIBRARY: 'map-library',
  WORLD: 'world',
  UI: 'ui',
  EDITOR: 'editor',
  EDITOR_UI: 'editor-ui',
} as const;

/** Render order. Entities are y-sorted between DECOR and ROOFS. */
export const Depth = {
  GROUND: 0,
  /** Smooth vector roads sit on the ground, under walls, props and characters. */
  ROADS: 0.5,
  DECOR: 1,
  ENTITIES: 10,
  /** Building roofs cover interiors (and anyone inside) until the player walks in. */
  ROOFS: 99_000,
  /** Doors stay visible on roof edges so side entrances can be found from outside. */
  DOORS: 99_001,
  HIGHLIGHT: 99_002,
  ABOVE: 100_000,
  /** Evening/night tint over the whole world, then lights added on top of it. */
  NIGHT: 100_050,
  NIGHT_LIGHTS: 100_051,
  /** Place icons and name labels float above everything in the world. */
  LABELS: 100_100,
} as const;

export const entityDepth = (feetY: number): number => Depth.ENTITIES + feetY;
