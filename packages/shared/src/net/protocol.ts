import { z } from 'zod';
import { LIMITS } from '../constants/game';
import type { LightRun } from '../festival/christmas';
import { ITEM_IDS, type ItemId } from '../items/items';
import type { MoveInput } from '../movement/movement';
import { NPC_LOOK_COUNT } from '../npc/looks';
import { NPC_LIMITS } from '../npc/npcSpawn';
import { isNpcRole, type NpcRole } from '../npc/roles';
import { AREA_ID_PATTERN } from '../world/areas';
import { isPlaceCategory, type PlaceCategory, type PlaceInfo } from '../world/places';
import type { TilePoint } from '../world/reachability';

/**
 * Client ↔ server contract. Every client message is validated against these schemas on the
 * server; anything else disconnects the client. Keep payloads small and flat.
 */

/** Matchmaking name of the room type; one room instance per area (sharded when full). */
export const AREA_ROOM = 'area';

export const NET = {
  /** Server simulation step and state patch interval (ms). */
  TICK_MS: 50,
  /** The client batches movement inputs and sends them this often (ms). */
  INPUT_SEND_MS: 50,
  MAX_INPUTS_PER_BATCH: 32,
  /** Longest single input frame accepted (ms); longer frames are split by the client. */
  MAX_INPUT_DT_MS: 100,
  /**
   * Movement time a player may bank (ms). Input time is charged against real time, so a
   * modified client can't move faster than the walk speed by claiming longer frames.
   */
  MAX_MOVE_BUDGET_MS: 500,
  /** Budget granted on join, to absorb network jitter. */
  INITIAL_MOVE_BUDGET_MS: 250,
  /** Messages per second before a client is disconnected (inputs arrive at ~20/s). */
  MAX_MESSAGES_PER_SECOND: 40,
  /** Largest WebSocket frame the server accepts (bytes). */
  MAX_PAYLOAD_BYTES: 4096,
  MAX_PLAYERS_PER_ROOM: 64,
  MAX_CONNECTIONS_PER_IP: 8,
  TELEPORT_COOLDOWN_MS: 1000,
  /** Extra reach (px) the server allows on top of INTERACTION.RANGE for rounding. */
  RANGE_SLACK_PX: 6,
} as const;

export const PLAYER_NAME = { MIN: 2, MAX: 16 } as const;

/** Letters and digits of any script, single spaces and a little punctuation. */
const NAME_PATTERN = /^[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}_.'-]| (?! ))*$/u;

/** Normalises and validates a display name; returns null if it isn't acceptable. */
export function normalizePlayerName(raw: string): string | null {
  const name = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const length = Array.from(name).length;
  if (length < PLAYER_NAME.MIN || length > PLAYER_NAME.MAX) return null;
  return NAME_PATTERN.test(name) ? name : null;
}

export const playerNameSchema = z
  .string()
  .max(PLAYER_NAME.MAX * 4)
  .transform((raw, ctx) => {
    const name = normalizePlayerName(raw);
    if (name === null) {
      ctx.addIssue({ code: 'custom', message: 'Invalid name' });
      return z.NEVER;
    }
    return name;
  });

/** Unknown keys are dropped (the framework may add its own); the known ones are validated. */
export const joinOptionsSchema = z.object({
  areaId: z.string().max(64).regex(AREA_ID_PATTERN),
  name: playerNameSchema,
});
export type JoinOptions = z.input<typeof joinOptionsSchema>;

// Client → server messages.
export const CLIENT_MESSAGES = {
  INPUT: 'input',
  INTERACT: 'interact',
  TALK: 'talk',
  END_TALK: 'end-talk',
  TELEPORT: 'teleport',
} as const;

const KEY_BITS = { up: 1, down: 2, left: 4, right: 8 } as const;

/** Packs pressed arrow keys into 4 bits. */
export function encodeKeys(input: MoveInput): number {
  return (
    (input.up ? KEY_BITS.up : 0) |
    (input.down ? KEY_BITS.down : 0) |
    (input.left ? KEY_BITS.left : 0) |
    (input.right ? KEY_BITS.right : 0)
  );
}

export function decodeKeys(keys: number): MoveInput {
  return {
    up: (keys & KEY_BITS.up) !== 0,
    down: (keys & KEY_BITS.down) !== 0,
    left: (keys & KEY_BITS.left) !== 0,
    right: (keys & KEY_BITS.right) !== 0,
  };
}

const MAX_INT32 = 2 ** 31 - 1;
const objectIdSchema = z.number().int().positive().max(MAX_INT32);

export const inputFrameSchema = z.strictObject({
  /** Increments by one per frame; the server echoes the last one it applied. */
  seq: z.number().int().min(0).max(MAX_INT32),
  keys: z.number().int().min(0).max(15),
  /** Frame length in ms. */
  dt: z.number().int().min(1).max(NET.MAX_INPUT_DT_MS),
});
export type InputFrame = z.infer<typeof inputFrameSchema>;

export const inputBatchSchema = z.strictObject({
  inputs: z.array(inputFrameSchema).min(1).max(NET.MAX_INPUTS_PER_BATCH),
});
export const interactSchema = z.strictObject({ id: objectIdSchema });
export const talkSchema = z.strictObject({ id: objectIdSchema });
export const endTalkSchema = z.strictObject({});
export const teleportSchema = z.strictObject({
  x: z.number().min(0).max(1e6),
  y: z.number().min(0).max(1e6),
});

// Server → client messages.
export const SERVER_MESSAGES = {
  WELCOME: 'welcome',
  DIALOG: 'dialog',
  TOAST: 'toast',
  INVENTORY: 'inventory',
} as const;

/** A person's fixed details (their live state is in the room state). */
export interface NpcProfile {
  readonly id: number;
  readonly name: string;
  readonly look: number;
  readonly role: NpcRole;
  readonly place?: PlaceInfo;
}

/** Decorations of the Christmas celebration (positions in tiles). */
export interface ChristmasDecorPlan {
  readonly tree: TilePoint | null;
  readonly blocked: readonly TilePoint[];
  readonly gifts: readonly TilePoint[];
  readonly cakeStall: TilePoint | null;
  readonly lanterns: readonly TilePoint[];
  readonly lights: readonly LightRun[];
  readonly smallTrees: readonly TilePoint[];
}

export interface WelcomeMessage {
  readonly areaId: string;
  readonly npcs: readonly NpcProfile[];
  readonly christmas: ChristmasDecorPlan;
}

export interface DialogMessage {
  readonly title: string | null;
  readonly text: string;
}

export interface ToastMessage {
  readonly text: string;
}

export interface InventoryMessage {
  readonly items: Partial<Record<ItemId, number>>;
}

// The client validates server messages too: a broken or compromised server must not be able to
// feed the renderer out-of-range sprite frames, huge texts or odd types.
const MAX_TEXT = 2000;
const tileSchema = z.strictObject({
  x: z.number().int().min(0).max(LIMITS.MAP_MAX_TILES_PER_SIDE),
  y: z.number().int().min(0).max(LIMITS.MAP_MAX_TILES_PER_SIDE),
});
const placeSchema = z.strictObject({
  category: z.custom<PlaceCategory>((v) => typeof v === 'string' && isPlaceCategory(v)),
  name: z.string().max(80).nullable(),
});

export const welcomeMessageSchema = z.strictObject({
  areaId: z.string().max(64).regex(AREA_ID_PATTERN),
  npcs: z
    .array(
      z.strictObject({
        id: objectIdSchema,
        name: z.string().max(NPC_LIMITS.NAME_MAX),
        look: z
          .number()
          .int()
          .min(0)
          .max(NPC_LOOK_COUNT - 1),
        role: z.custom<NpcRole>((v) => typeof v === 'string' && isNpcRole(v)),
        place: placeSchema.optional(),
      }),
    )
    .max(NPC_LIMITS.MAX_PER_MAP + 100),
  christmas: z.strictObject({
    tree: tileSchema.nullable(),
    blocked: z.array(tileSchema).max(64),
    gifts: z.array(tileSchema).max(64),
    cakeStall: tileSchema.nullable(),
    lanterns: z.array(tileSchema).max(20_000),
    lights: z
      .array(
        z.strictObject({
          x0: z.number().int().min(0),
          x1: z.number().int().min(0),
          y: z.number().int().min(0),
        }),
      )
      .max(20_000),
    smallTrees: z.array(tileSchema).max(20_000),
  }),
}) satisfies z.ZodType<WelcomeMessage>;

export const dialogMessageSchema = z.strictObject({
  title: z.string().max(200).nullable(),
  text: z.string().max(MAX_TEXT),
}) satisfies z.ZodType<DialogMessage>;

export const toastMessageSchema = z.strictObject({
  text: z.string().max(200),
}) satisfies z.ZodType<ToastMessage>;

export const inventoryMessageSchema = z.strictObject({
  items: z.partialRecord(
    z.enum(ITEM_IDS),
    z
      .number()
      .int()
      .min(0)
      .max(2 ** 31 - 1),
  ),
}) satisfies z.ZodType<InventoryMessage>;

/**
 * Shape of the synchronised room state, as the client reads it. The server's schema classes
 * must satisfy these interfaces, so the two can't drift apart silently.
 */
export interface PlayerStateView {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly facing: string;
  readonly moving: boolean;
  /** Last input frame the server applied for this player. */
  readonly seq: number;
}

export interface NpcStateView {
  readonly x: number;
  readonly y: number;
  readonly facing: string;
  readonly moving: boolean;
  /** Current job (an NpcActivity), or '' for none. */
  readonly activity: string;
  /** Said out loud right now, or ''. */
  readonly speech: string;
  readonly present: boolean;
  readonly talking: boolean;
}

export interface ReadonlyMapLike<V> {
  get(key: string): V | undefined;
  forEach(callback: (value: V, key: string) => void): void;
  readonly size: number;
}

export interface AreaStateView {
  readonly players: ReadonlyMapLike<PlayerStateView>;
  readonly npcs: ReadonlyMapLike<NpcStateView>;
  /** Door id → open. */
  readonly doors: ReadonlyMapLike<boolean>;
  /** Ids of items already picked up (value is always true). */
  readonly collected: ReadonlyMapLike<boolean>;
  readonly timeOfDay: string;
  readonly christmas: boolean;
  /** Minutes after midnight on the world clock (Hyderabad time). */
  readonly clockMinute: number;
}
