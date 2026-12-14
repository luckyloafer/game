import { schema, t, type SchemaType } from '@colyseus/schema';
import type {
  AreaStateView,
  NpcStateView,
  PlayerStateView,
  VehicleStateView,
} from '@lifesim/shared';

/**
 * Synchronised room state. Players use float64 positions so client-side prediction replays
 * exactly what the server computed; people (NPCs) are not predicted, so whole pixels do.
 */
export const PlayerState = schema(
  {
    name: t.string().default(''),
    gender: t.string().default('male'),
    x: t.float64().default(0),
    y: t.float64().default(0),
    facing: t.string().default('down'),
    moving: t.boolean().default(false),
    seq: t.uint32().default(0),
    voice: t.boolean().default(false),
    reaction: t.string().default(''),
    riding: t.boolean().default(false),
    driver: t.string().default(''),
    look: t.uint8().default(0),
    kudos: t.uint16().default(0),
    hits: t.uint16().default(0),
  },
  'PlayerState',
);
export type PlayerState = SchemaType<typeof PlayerState>;

export const NpcState = schema(
  {
    x: t.int16().default(0),
    y: t.int16().default(0),
    facing: t.string().default('down'),
    moving: t.boolean().default(false),
    activity: t.string().default(''),
    speech: t.string().default(''),
    present: t.boolean().default(true),
    talking: t.boolean().default(false),
    reaction: t.string().default(''),
  },
  'NpcState',
);
export type NpcState = SchemaType<typeof NpcState>;

/** A car or scooter: whole pixels and a heading byte (only these change as it drives). */
export const VehicleState = schema(
  {
    x: t.int16().default(0),
    y: t.int16().default(0),
    heading: t.uint8().default(0),
  },
  'VehicleState',
);
export type VehicleState = SchemaType<typeof VehicleState>;

export const AreaState = schema(
  {
    players: t.map(PlayerState),
    npcs: t.map(NpcState),
    vehicles: t.map(VehicleState),
    doors: t.map('boolean'),
    collected: t.map('boolean'),
    timeOfDay: t.string().default('day'),
    christmas: t.boolean().default(false),
    clockMinute: t.uint16().default(0),
  },
  'AreaState',
);
export type AreaState = SchemaType<typeof AreaState>;

// Compile-time guarantee that the wire state matches what clients expect.
type Satisfies<T, _U extends T> = true;
export type StateContract = [
  Satisfies<PlayerStateView, PlayerState>,
  Satisfies<NpcStateView, NpcState>,
  Satisfies<VehicleStateView, VehicleState>,
  Satisfies<AreaStateView, AreaState>,
];
