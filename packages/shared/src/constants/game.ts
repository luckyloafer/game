/** Size of one map tile in world pixels. Must match the Tiled map. */
export const TILE_SIZE = 32;

/** Largest simulation step accepted; protects against huge deltas after tab switches. */
export const MAX_DELTA_SECONDS = 0.25;

/** Movement is resolved in sub-steps no longer than this (px) to prevent tunnelling. */
export const MAX_MOVE_STEP_PX = 4;

export const PLAYER = {
  /** Walk speed in pixels per second. */
  SPEED: 120,
  /** On a scooter. */
  RIDE_SPEED: 250,
  /** Collision box anchored at the character's feet (bottom-centre). */
  HITBOX: { width: 18, height: 10 },
} as const;

export const RIDE = {
  /** A passenger asks a rider this close (px). */
  REQUEST_RANGE_PX: 80,
  /** An unanswered request lapses after this long (ms). */
  REQUEST_TTL_MS: 20_000,
} as const;

export const INTERACTION = {
  /** Max distance (px) between the player's feet and an interactable's centre. */
  RANGE: 44,
} as const;

export const LIMITS = {
  /** Max characters for sign text authored in maps. */
  SIGN_TEXT_MAX: 500,
  /** Hard cap on map dimensions (tiles) to bound memory use when parsing. */
  MAP_MAX_TILES_PER_SIDE: 512,
} as const;
