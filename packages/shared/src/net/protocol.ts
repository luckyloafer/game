import { z } from 'zod';
import { LIMITS } from '../constants/game';
import type { LightRun } from '../festival/christmas';
import { STALL_KINDS, type Bunting, type FestivalStall } from '../festival/festival';
import { ITEM_IDS, type ItemId } from '../items/items';
import { ZERO, type Vec2 } from '../math/vector';
import { inputToDirection, type MoveInput } from '../movement/movement';
import { NPC_LOOK_COUNT } from '../npc/looks';
import { NPC_LIMITS } from '../npc/npcSpawn';
import { isNpcRole, type NpcRole } from '../npc/roles';
import { REACTIONS, type ThrowEvent } from '../sim/throwing';
import {
  BIKE_VARIANTS,
  CAR_VARIANTS,
  TRAFFIC,
  VEHICLE_KINDS,
  type TrafficEvent,
  type VehicleProfile,
} from '../sim/traffic';
import { AREA_ID_PATTERN } from '../world/areas';
import { CHAT, isAudioOnlySdp, VOICE } from './chat';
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
  /** Largest WebSocket frame the server accepts (bytes; voice set-up messages are ~3 KB). */
  MAX_PAYLOAD_BYTES: 16_384,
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

/** Genders players choose when they join; picks their character's look. */
export const PLAYER_GENDERS = ['male', 'female'] as const;
export type PlayerGender = (typeof PLAYER_GENDERS)[number];
export const isPlayerGender = (value: unknown): value is PlayerGender =>
  PLAYER_GENDERS.includes(value as PlayerGender);

/** Private party rooms: everyone with the same code (and area) plays together. */
export const ROOM_CODE_PATTERN = /^[A-Z0-9]{4,8}$/;
/** Highest outfit index (looks are picked per gender from the character models). */
export const MAX_LOOK = 15;

/**
 * Unknown keys are dropped (the framework may add its own); the known ones are validated.
 * `room` is a private party code ('' = the public area), `near` the name of a friend to spawn
 * next to (from an invite link; ignored when invalid) and `look` the outfit.
 */
export const joinOptionsSchema = z.object({
  areaId: z.string().max(64).regex(AREA_ID_PATTERN),
  name: playerNameSchema,
  gender: z.enum(PLAYER_GENDERS),
  room: z.union([z.string().regex(ROOM_CODE_PATTERN), z.literal('')]).default(''),
  near: playerNameSchema.optional().catch(undefined),
  look: z.number().int().min(0).max(MAX_LOOK).default(0),
});
export type JoinOptions = z.input<typeof joinOptionsSchema>;

// Client → server messages.
export const CLIENT_MESSAGES = {
  INPUT: 'input',
  INTERACT: 'interact',
  TALK: 'talk',
  END_TALK: 'end-talk',
  TELEPORT: 'teleport',
  CHAT: 'chat',
  VOICE: 'voice',
  SIGNAL: 'signal',
  THROW: 'throw',
  /** Get on or off a scooter (a passenger: hop off). */
  RIDE: 'ride',
  /** Ask a nearby rider for a ride. */
  RIDE_REQUEST: 'ride-request',
  /** A rider accepts or declines a request. */
  RIDE_ANSWER: 'ride-answer',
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

/** Analog walking directions: 256 steps round the circle (y down, 0 = right). */
export const DIRECTION_STEPS = 256;
/**
 * Unit vectors for each step, rounded so the browser (prediction) and the server (authority)
 * use bit-identical numbers whatever their Math.sin/cos return in the last digits.
 */
const DIRECTION_TABLE: readonly Vec2[] = Array.from({ length: DIRECTION_STEPS }, (_, i) => {
  const a = (i / DIRECTION_STEPS) * Math.PI * 2;
  return { x: Math.round(Math.cos(a) * 1e6) / 1e6, y: Math.round(Math.sin(a) * 1e6) / 1e6 };
});

/** The analog direction step closest to a (non-zero) vector. */
export function encodeDirection(v: Vec2): number {
  const step = Math.round((Math.atan2(v.y, v.x) / (Math.PI * 2)) * DIRECTION_STEPS);
  return ((step % DIRECTION_STEPS) + DIRECTION_STEPS) % DIRECTION_STEPS;
}

/**
 * Which way an input frame walks: its analog direction when it has one (any angle), else the
 * pressed keys (8 directions). Keys of 0 always mean standing still.
 */
export function frameDirection(keys: number, dir: number | undefined): Vec2 {
  if (keys === 0) return ZERO;
  if (dir !== undefined) return DIRECTION_TABLE[dir] ?? ZERO;
  return inputToDirection(decodeKeys(keys));
}

const MAX_INT32 = 2 ** 31 - 1;
const objectIdSchema = z.number().int().positive().max(MAX_INT32);

export const inputFrameSchema = z.strictObject({
  /** Increments by one per frame; the server echoes the last one it applied. */
  seq: z.number().int().min(0).max(MAX_INT32),
  keys: z.number().int().min(0).max(15),
  /** Analog walking direction (see `encodeDirection`); without it the keys decide. */
  dir: z
    .number()
    .int()
    .min(0)
    .max(DIRECTION_STEPS - 1)
    .optional(),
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
/** Raw text; the server normalises it (normalizeChatText) before anyone sees it. */
const sessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);

/** Chat: to everyone nearby, or (with `to`) privately to one player anywhere in the area. */
export const chatSchema = z.strictObject({
  text: z
    .string()
    .min(1)
    .max(CHAT.MAX_LENGTH * 2),
  to: sessionIdSchema.optional(),
});
/** Voice chat on or off (the microphone is only ever opened by the player). */
export const voiceSchema = z.strictObject({ enabled: z.boolean() });
export const rideSchema = z.strictObject({ on: z.boolean() });
export const rideRequestSchema = z.strictObject({ to: sessionIdSchema });
export const rideAnswerSchema = z.strictObject({ from: sessionIdSchema, accept: z.boolean() });

/** Server → rider: someone nearby asks for a ride. */
export interface RideRequestMessage {
  readonly from: string;
  readonly name: string;
}
export const rideRequestMessageSchema = z.strictObject({
  from: sessionIdSchema,
  name: z.string().max(PLAYER_NAME.MAX * 4),
}) satisfies z.ZodType<RideRequestMessage>;

const SIGNAL_KINDS = ['offer', 'answer', 'bye'] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

/** Offers and answers carry an audio-only session description; bye ends a connection. */
const withSdp = (s: { readonly kind: SignalKind; readonly sdp?: string | undefined }) =>
  s.kind === 'bye' ? s.sdp === undefined : s.sdp !== undefined && isAudioOnlySdp(s.sdp);

/** Voice connection set-up, relayed by the server between two nearby players. */
export const signalSchema = z
  .strictObject({
    to: sessionIdSchema,
    kind: z.enum(SIGNAL_KINDS),
    sdp: z.string().max(VOICE.SDP_MAX).optional(),
  })
  .refine(withSdp, 'offers and answers need an audio-only description');

export const teleportSchema = z.strictObject({
  x: z.number().min(0).max(1e6),
  y: z.number().min(0).max(1e6),
});

/** Throw an apple along (dx, dy) with power 0..1 (the server normalises and rate-limits). */
export const throwSchema = z.strictObject({
  dx: z.number().min(-1).max(1),
  dy: z.number().min(-1).max(1),
  power: z.number().min(0).max(1),
});

// Server → client messages.
export const SERVER_MESSAGES = {
  WELCOME: 'welcome',
  DIALOG: 'dialog',
  TOAST: 'toast',
  INVENTORY: 'inventory',
  CHAT: 'chat',
  SIGNAL: 'signal',
  /** Apple events (thrown / hit / landed) for everyone in the area. */
  APPLE: 'apple',
  /** Traffic events (honks, accidents) for everyone in the area. */
  TRAFFIC: 'traffic',
  /** To a rider: someone asks for a ride. */
  RIDE_REQUEST: 'ride-request',
} as const;

/** How browsers reach each other for voice (STUN finds addresses; TURN relays audio). */
export interface IceServerConfig {
  readonly urls: readonly string[];
  readonly username?: string;
  readonly credential?: string;
}

export interface VoiceConfig {
  readonly iceServers: readonly IceServerConfig[];
  /** Audio only through the TURN relay, so players never see each other's IP address. */
  readonly relayOnly: boolean;
}

export interface ChatMessage {
  /** Session id of the speaker. */
  readonly from: string;
  readonly name: string;
  readonly text: string;
  /** Private messages: who it was sent to (session id and name). */
  readonly to?: string;
  readonly toName?: string;
}

export interface SignalMessage {
  readonly from: string;
  readonly kind: SignalKind;
  readonly sdp?: string;
}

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

/** The street festival's decorations (stalls in tiles, bunting in world px). */
export interface FestivalDecorPlan {
  readonly stalls: readonly FestivalStall[];
  readonly bunting: readonly Bunting[];
}

export interface WelcomeMessage {
  readonly areaId: string;
  readonly npcs: readonly NpcProfile[];
  readonly christmas: ChristmasDecorPlan;
  readonly festival: FestivalDecorPlan;
  /** The cars and scooters on the roads (positions come with the state). */
  readonly vehicles: readonly VehicleProfile[];
  readonly voice: VoiceConfig;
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
  festival: z.strictObject({
    stalls: z
      .array(
        z.strictObject({
          kind: z.enum(STALL_KINDS),
          x: z.number().int().min(0).max(LIMITS.MAP_MAX_TILES_PER_SIDE),
          y: z.number().int().min(0).max(LIMITS.MAP_MAX_TILES_PER_SIDE),
          facing: z.enum(['up', 'down', 'left', 'right']),
          name: z.string().max(80),
        }),
      )
      .max(500),
    bunting: z
      .array(
        z.strictObject({
          x0: z.number().min(-1e5).max(1e6),
          y0: z.number().min(-1e5).max(1e6),
          x1: z.number().min(-1e5).max(1e6),
          y1: z.number().min(-1e5).max(1e6),
        }),
      )
      .max(2000),
  }),
  vehicles: z
    .array(
      z.strictObject({
        id: objectIdSchema,
        kind: z.enum(VEHICLE_KINDS),
        variant: z
          .number()
          .int()
          .min(0)
          .max(Math.max(CAR_VARIANTS, BIKE_VARIANTS) - 1),
      }),
    )
    .max(TRAFFIC.MAX_VEHICLES),
  voice: z.strictObject({
    iceServers: z
      .array(
        z.strictObject({
          urls: z
            .array(
              z
                .string()
                .max(200)
                .regex(/^(?:stuns?|turns?):[^\s]+$/),
            )
            .min(1)
            .max(4),
          username: z.string().max(128).optional(),
          credential: z.string().max(256).optional(),
        }),
      )
      .max(4),
    relayOnly: z.boolean(),
  }),
}) satisfies z.ZodType<WelcomeMessage>;

export const chatMessageSchema = z.strictObject({
  from: sessionIdSchema,
  name: z.string().max(PLAYER_NAME.MAX * 4),
  text: z
    .string()
    .min(1)
    .max(CHAT.MAX_LENGTH * 2),
  to: sessionIdSchema.optional(),
  toName: z
    .string()
    .max(PLAYER_NAME.MAX * 4)
    .optional(),
}) satisfies z.ZodType<ChatMessage>;

export const signalMessageSchema = z
  .strictObject({
    from: sessionIdSchema,
    kind: z.enum(SIGNAL_KINDS),
    sdp: z.string().max(VOICE.SDP_MAX).optional(),
  })
  .refine(withSdp, 'offers and answers need an audio-only description');

export const dialogMessageSchema = z.strictObject({
  title: z.string().max(200).nullable(),
  text: z.string().max(MAX_TEXT),
}) satisfies z.ZodType<DialogMessage>;

export const toastMessageSchema = z.strictObject({
  text: z.string().max(200),
}) satisfies z.ZodType<ToastMessage>;

const coordSchema = z.number().min(-1e5).max(1e6);
const unitSchema = z.number().min(-1.0001).max(1.0001);

/** Apple events; validated before anything is drawn. */
export const appleMessageSchema: z.ZodType<ThrowEvent> = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('thrown'),
    id: objectIdSchema,
    by: z.string().max(64),
    x: coordSchema,
    y: coordSchema,
    dx: unitSchema,
    dy: unitSchema,
    speed: z.number().min(0).max(5000),
    range: z.number().min(0).max(5000),
  }),
  z.strictObject({
    type: z.literal('hit'),
    id: objectIdSchema,
    target: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('player'), id: z.string().max(64) }),
      z.strictObject({ kind: z.literal('npc'), id: objectIdSchema }),
    ]),
    reaction: z.enum(REACTIONS),
    impact: z.number().min(0).max(1),
    x: coordSchema,
    y: coordSchema,
    dx: unitSchema,
    dy: unitSchema,
  }),
  z.strictObject({ type: z.literal('landed'), id: objectIdSchema, x: coordSchema, y: coordSchema }),
]);

/** Traffic events; validated before anything is shown. */
export const trafficMessageSchema: z.ZodType<TrafficEvent> = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('accident'),
    vehicle: objectIdSchema,
    player: z.string().max(64),
    reaction: z.enum(REACTIONS),
    x: coordSchema,
    y: coordSchema,
  }),
  z.strictObject({ type: z.literal('honk'), vehicle: objectIdSchema }),
]);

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
  /** A PlayerGender ('male' | 'female'). */
  readonly gender: string;
  readonly x: number;
  readonly y: number;
  readonly facing: string;
  readonly moving: boolean;
  /** Last input frame the server applied for this player. */
  readonly seq: number;
  /** Voice chat switched on. */
  readonly voice: boolean;
  /** Reaction to an apple hit ('' | Reaction). */
  readonly reaction: string;
  /** On a scooter (driving, or on the back). */
  readonly riding: boolean;
  /** On the back of this player's scooter ('' when not a passenger). */
  readonly driver: string;
  /** Outfit index (0..MAX_LOOK). */
  readonly look: number;
  /** Thumbs-ups received from other players this visit. */
  readonly kudos: number;
  /** Apple hits landed on other players this visit (the apple-fight score). */
  readonly hits: number;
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
  /** Reaction to an apple hit ('' | Reaction). */
  readonly reaction: string;
}

export interface ReadonlyMapLike<V> {
  get(key: string): V | undefined;
  forEach(callback: (value: V, key: string) => void): void;
  readonly size: number;
}

/** A vehicle on the road: whole pixels and a heading in 1/256 turns (0 = +x, y down). */
export interface VehicleStateView {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}

/** Heading (unit vector) ↔ the byte sent in the state. */
export const headingToByte = (hx: number, hy: number): number =>
  (Math.round((Math.atan2(hy, hx) / (Math.PI * 2)) * 256) + 256) % 256;
export const byteToHeading = (b: number): Vec2 => {
  const a = (b / 256) * Math.PI * 2;
  return { x: Math.cos(a), y: Math.sin(a) };
};

export interface AreaStateView {
  readonly players: ReadonlyMapLike<PlayerStateView>;
  readonly npcs: ReadonlyMapLike<NpcStateView>;
  readonly vehicles: ReadonlyMapLike<VehicleStateView>;
  /** Door id → open. */
  readonly doors: ReadonlyMapLike<boolean>;
  /** Ids of items already picked up (value is always true). */
  readonly collected: ReadonlyMapLike<boolean>;
  readonly timeOfDay: string;
  readonly christmas: boolean;
  /** Minutes after midnight on the world clock (Hyderabad time). */
  readonly clockMinute: number;
}
