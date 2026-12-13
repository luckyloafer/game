import {
  AREA_MANIFEST_PATH,
  PLACE_CATEGORIES,
  TILESET,
  type Direction,
  type ItemId,
  type PlaceCategory,
  type PlayerGender,
} from '@lifesim/shared';

export const AssetKeys = {
  TILESET_WORLD: 'tiles-world',
  AREA_MANIFEST: 'area-manifest',
  PLAYER: 'sprite-player',
  PLAYER_FEMALE: 'sprite-player-female',
  NPCS: 'sprite-npcs',
  EMOTES: 'sprite-emotes',
  FESTIVE: 'sprite-festive',
  XMAS_TREE: 'sprite-xmas-tree',
  /** Soft radial light, generated at runtime. */
  GLOW: 'fx-glow',
  PROPS: 'sprite-props',
  ICONS: 'sprite-icons',
  BACKDROP: 'ui-backdrop',
} as const;

export const AssetPaths = {
  TILESET_WORLD: 'assets/tilesets/world.png',
  AREA_MANIFEST: AREA_MANIFEST_PATH,
  PLAYER: 'assets/sprites/player.png',
  PLAYER_FEMALE: 'assets/sprites/player-female.png',
  NPCS: 'assets/sprites/npcs.png',
  EMOTES: 'assets/sprites/emotes.png',
  FESTIVE: 'assets/sprites/festive.png',
  XMAS_TREE: 'assets/sprites/xmas-tree.png',
  PROPS: 'assets/sprites/props.png',
  ICONS: 'assets/sprites/icons.png',
  BACKDROP: 'assets/ui/backdrop.png',
  /** Kenney UI pack images; file names in ui/theme.ts. */
  UI_DIR: 'assets/ui/',
} as const;

/** Place icon badges: one 24x24 frame per PLACE_CATEGORIES entry, in that order. */
export const ICON_SIZE = 24;
export const iconFrame = (category: PlaceCategory): number => PLACE_CATEGORIES.indexOf(category);

/** Cache key for an area's tilemap. Area ids are validated by the manifest schema. */
export const mapCacheKey = (areaId: string): string => `map:${areaId}`;

/** Tileset name as authored in Tiled (not a file name); shared with the content pipeline. */
export const TILED_TILESET_NAME = TILESET.name;

export const SPRITE_FRAME_SIZE = 32;

/** Character sheet for a player's chosen gender. */
export const playerTexture = (gender: PlayerGender): string =>
  gender === 'female' ? AssetKeys.PLAYER_FEMALE : AssetKeys.PLAYER;

/** Character sheets: one row per direction, columns = idle, step A, step B. */
export const CHARACTER = {
  FRAMES_PER_ROW: 3,
  ROW: { down: 0, left: 1, right: 2, up: 3 } satisfies Record<Direction, number>,
  /** Feet sit 30px down a 32px frame. */
  ORIGIN_Y: 30 / 32,
} as const;

/** `sprites/npcs.png`: one row per NPC look with the 12 player-sheet frames side by side. */
export const NPC_FRAMES_PER_LOOK = 12;

export const PropFrame = {
  DOOR_CLOSED: 0,
  DOOR_OPEN: 1,
} as const;

export const ITEM_FRAME: Readonly<Record<ItemId, number>> = {
  apple: 2,
  coin: 3,
  gift: 4,
  cake: 5,
};

/** Frames of `sprites/festive.png` (see tools/src/assets/festiveArt.ts). */
export const FestiveFrame = {
  STAR_LANTERN: 0,
  LIGHTS_A: 1,
  LIGHTS_B: 2,
  SMALL_TREE_TOP: 3,
  SMALL_TREE: 4,
  GIFT_RED: 5,
  GIFT_GREEN: 6,
  CAKE_STALL_TOP: 7,
  CAKE_STALL: 8,
} as const;
