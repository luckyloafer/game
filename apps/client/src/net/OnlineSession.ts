import { Client, type Room } from '@colyseus/sdk';
import {
  appleMessageSchema,
  AREA_ROOM,
  byteToHeading,
  chatMessageSchema,
  CLIENT_MESSAGES,
  dialogMessageSchema,
  emoteMessageSchema,
  SOCIAL_CLIENT_MESSAGES,
  SOCIAL_SERVER_MESSAGES,
  type EmoteId,
  type ItemId,
  inventoryMessageSchema,
  isPlayerGender,
  NET,
  NPC_ACTIVITIES,
  REACTIONS,
  rideRequestMessageSchema,
  SERVER_MESSAGES,
  signalMessageSchema,
  TIMES_OF_DAY,
  toastMessageSchema,
  trafficMessageSchema,
  welcomeMessageSchema,
  type AreaStateView,
  type ChristmasDecorPlan,
  type Direction,
  type FestivalDecorPlan,
  type InputFrame,
  type JoinOptions,
  type NpcActivity,
  type NpcProfile,
  type PlayerGender,
  type Reaction,
  type SignalKind,
  type TimeOfDay,
  type Vec2,
  type VehicleProfile,
  type VoiceConfig,
  type WelcomeMessage,
} from '@lifesim/shared';
import type { z } from 'zod';
import type {
  AuthoritativeSelf,
  NpcLive,
  OtherPlayer,
  SessionListener,
  VehicleLive,
  WorldSession,
} from './WorldSession';

const WELCOME_TIMEOUT_MS = 10_000;
/**
 * Automatic reconnection after a network drop gives up after about 20 s, which is how long the
 * server keeps a dropped player's place.
 */
const RECONNECT_RETRIES = 9;
const RECONNECT_MAX_DELAY_MS = 4000;
/** Remote people and players glide towards their latest position at this rate (1/s). */
const SMOOTHING = 14;
/** Further than this (px) they jump instead (teleports, people going home). */
const SNAP_PX = 96;

const DIRECTIONS: ReadonlySet<string> = new Set(['up', 'down', 'left', 'right']);
const ACTIVITIES: ReadonlySet<string> = new Set(NPC_ACTIVITIES);
const toDirection = (value: string): Direction =>
  DIRECTIONS.has(value) ? (value as Direction) : 'down';
const toTimeOfDay = (value: string): TimeOfDay =>
  (TIMES_OF_DAY as readonly string[]).includes(value) ? (value as TimeOfDay) : 'day';

interface Smoothed {
  position: Vec2;
  target: Vec2;
}

/** Live person state (assignable to NpcLive). */
interface MutableNpc extends Smoothed {
  facing: Direction;
  moving: boolean;
  activity: NpcActivity | null;
  speech: string | null;
  present: boolean;
  isTalking: boolean;
  reaction: Reaction | null;
}

/** Another player (assignable to OtherPlayer). */
interface MutablePlayer extends Smoothed {
  readonly id: string;
  readonly name: string;
  readonly gender: PlayerGender;
  facing: Direction;
  moving: boolean;
  voice: boolean;
  reaction: Reaction | null;
  riding: boolean;
  driver: string | null;
  look: number;
  kudos: number;
  hits: number;
}

const toReaction = (value: string): Reaction | null =>
  (REACTIONS as readonly string[]).includes(value) ? (value as Reaction) : null;

function glide(s: Smoothed, x: number, y: number, k: number): void {
  s.target = { x, y };
  const dx = x - s.position.x;
  const dy = y - s.position.y;
  if (Math.abs(dx) > SNAP_PX || Math.abs(dy) > SNAP_PX) s.position = { x, y };
  else if (dx !== 0 || dy !== 0)
    s.position = { x: s.position.x + dx * k, y: s.position.y + dy * k };
}

export class ConnectError extends Error {
  override readonly name = 'ConnectError';
}

/** Parses a server message; anything malformed is dropped (and reported) rather than shown. */
function parse<T>(schema: z.ZodType<T>, payload: unknown, type: string): T | undefined {
  const result = schema.safeParse(payload);
  if (!result.success) console.warn(`Ignoring malformed "${type}" message from the server`);
  return result.success ? result.data : undefined;
}

/**
 * Online play: the game server owns the world. This class turns the synchronised room state
 * into what the scene renders (smoothing remote movement), forwards the player's intents, and
 * validates everything the server sends before it reaches the screen.
 */
export class OnlineSession implements WorldSession {
  readonly online = true;
  readonly people: readonly NpcProfile[];
  readonly christmas: ChristmasDecorPlan;
  readonly festival: FestivalDecorPlan;
  readonly vehicles: readonly VehicleProfile[];
  readonly voice: VoiceConfig;
  private listener: SessionListener | undefined;
  private readonly npcs = new Map<number, MutableNpc>();
  private readonly players = new Map<string, MutablePlayer>();
  private readonly doors = new Map<string, boolean>();
  private readonly collected = new Set<string>();
  private outbox: InputFrame[] = [];
  private sinceSend = 0;
  private envKey = '';
  private disposed = false;
  private readonly unsubscribe: (() => void)[] = [];

  private constructor(
    private readonly room: Room<unknown, AreaStateView>,
    welcome: WelcomeMessage,
  ) {
    this.people = welcome.npcs;
    this.christmas = welcome.christmas;
    this.festival = welcome.festival;
    this.vehicles = welcome.vehicles;
    this.voice = welcome.voice;
    for (const p of welcome.npcs) {
      this.npcs.set(p.id, {
        position: { x: 0, y: 0 },
        target: { x: 0, y: 0 },
        facing: 'down',
        moving: false,
        activity: null,
        speech: null,
        present: false,
        isTalking: false,
        reaction: null,
      });
    }
  }

  /** Joins an area on the game server. Rejects with a ConnectError the UI can show. */
  static async connect(serverUrl: string, options: JoinOptions): Promise<OnlineSession> {
    const client = new Client(serverUrl);
    let room: Room<unknown, AreaStateView>;
    try {
      room = await client.joinOrCreate<AreaStateView>(AREA_ROOM, options);
    } catch (error: unknown) {
      throw new ConnectError(error instanceof Error ? error.message : 'Could not join');
    }
    room.reconnection.maxRetries = RECONNECT_RETRIES;
    room.reconnection.maxDelay = RECONNECT_MAX_DELAY_MS;
    // Registered right after joining, before any later message can be processed.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const welcome = await new Promise<WelcomeMessage | undefined>((resolve) => {
      room.onMessage(SERVER_MESSAGES.WELCOME, (payload: unknown) => {
        resolve(parse(welcomeMessageSchema, payload, SERVER_MESSAGES.WELCOME));
      });
      timer = setTimeout(() => {
        resolve(undefined);
      }, WELCOME_TIMEOUT_MS);
    });
    clearTimeout(timer);
    if (!welcome || welcome.areaId !== options.areaId) {
      void room.leave();
      throw new ConnectError('The server sent an invalid welcome');
    }
    return new OnlineSession(room, welcome);
  }

  start(listener: SessionListener): void {
    this.listener = listener;
    const { room } = this;
    this.unsubscribe.push(
      room.onMessage(SERVER_MESSAGES.DIALOG, (payload: unknown) => {
        const message = parse(dialogMessageSchema, payload, SERVER_MESSAGES.DIALOG);
        if (message) this.listener?.dialog(message);
      }),
      room.onMessage(SERVER_MESSAGES.TOAST, (payload: unknown) => {
        const message = parse(toastMessageSchema, payload, SERVER_MESSAGES.TOAST);
        if (message) this.listener?.toast(message.text);
      }),
      room.onMessage(SERVER_MESSAGES.INVENTORY, (payload: unknown) => {
        const message = parse(inventoryMessageSchema, payload, SERVER_MESSAGES.INVENTORY);
        if (message) this.listener?.inventory(message.items);
      }),
      room.onMessage(SERVER_MESSAGES.CHAT, (payload: unknown) => {
        const message = parse(chatMessageSchema, payload, SERVER_MESSAGES.CHAT);
        if (message) this.listener?.chat(message);
      }),
      room.onMessage(SERVER_MESSAGES.SIGNAL, (payload: unknown) => {
        const message = parse(signalMessageSchema, payload, SERVER_MESSAGES.SIGNAL);
        if (message) this.listener?.signal(message);
      }),
      room.onMessage(SERVER_MESSAGES.APPLE, (payload: unknown) => {
        const message = parse(appleMessageSchema, payload, SERVER_MESSAGES.APPLE);
        if (message) this.listener?.apple(message);
      }),
      room.onMessage(SERVER_MESSAGES.TRAFFIC, (payload: unknown) => {
        const message = parse(trafficMessageSchema, payload, SERVER_MESSAGES.TRAFFIC);
        if (message) this.listener?.traffic(message);
      }),
      room.onMessage(SOCIAL_SERVER_MESSAGES.EMOTE, (payload: unknown) => {
        const message = parse(emoteMessageSchema, payload, SOCIAL_SERVER_MESSAGES.EMOTE);
        if (message) this.listener?.emote(message.from, message.emote);
      }),
      room.onMessage(SERVER_MESSAGES.RIDE_REQUEST, (payload: unknown) => {
        const message = parse(rideRequestMessageSchema, payload, SERVER_MESSAGES.RIDE_REQUEST);
        if (message) this.listener?.rideRequest(message.from, message.name.slice(0, 32));
      }),
    );
    const onLeave = () => {
      if (!this.disposed) this.listener?.disconnected();
    };
    const onDrop = () => {
      this.listener?.connection('reconnecting');
    };
    const onReconnect = () => {
      this.listener?.connection('online');
    };
    room.onLeave(onLeave);
    room.onDrop(onDrop);
    room.onReconnect(onReconnect);
    this.unsubscribe.push(() => {
      room.onLeave.remove(onLeave);
      room.onDrop.remove(onDrop);
      room.onReconnect.remove(onReconnect);
    });
    const onState = () => {
      this.syncShared();
    };
    room.onStateChange(onState);
    this.unsubscribe.push(() => {
      room.onStateChange.remove(onState);
    });
    this.syncShared(true);
    this.syncMoving(1);
  }

  get selfId(): string {
    return this.room.sessionId;
  }

  chat(text: string, to?: string): void {
    this.send(CLIENT_MESSAGES.CHAT, to === undefined ? { text } : { text, to });
  }

  setVoice(enabled: boolean): void {
    this.send(CLIENT_MESSAGES.VOICE, { enabled });
  }

  emote(emote: EmoteId): void {
    this.send(SOCIAL_CLIENT_MESSAGES.EMOTE, { emote });
  }

  kudos(to: string): void {
    this.send(SOCIAL_CLIENT_MESSAGES.KUDOS, { to });
  }

  gift(to: string, item: ItemId): void {
    this.send(SOCIAL_CLIENT_MESSAGES.GIFT, { to, item });
  }

  report(to: string, reason: string): void {
    this.send(SOCIAL_CLIENT_MESSAGES.REPORT, { to, reason: reason.slice(0, 200) });
  }

  signal(to: string, kind: SignalKind, sdp?: string): void {
    this.send(CLIENT_MESSAGES.SIGNAL, { to, kind, ...(sdp === undefined ? {} : { sdp }) });
  }

  npc(id: number): NpcLive | undefined {
    return this.npcs.get(id);
  }

  vehicle(id: number): VehicleLive | undefined {
    const s = this.room.state.vehicles.get(String(id));
    return s ? { position: { x: s.x, y: s.y }, heading: byteToHeading(s.heading) } : undefined;
  }

  others(): Iterable<OtherPlayer> {
    return this.players.values();
  }

  self(): AuthoritativeSelf | undefined {
    const me = this.room.state.players.get(this.room.sessionId);
    return me
      ? {
          x: me.x,
          y: me.y,
          seq: me.seq,
          reaction: toReaction(me.reaction),
          riding: me.riding,
          driver: me.driver === '' ? null : me.driver,
          kudos: me.kudos,
          hits: me.hits,
        }
      : undefined;
  }

  ride(on: boolean): void {
    this.flush();
    this.send(CLIENT_MESSAGES.RIDE, { on });
  }

  requestRide(to: string): void {
    this.send(CLIENT_MESSAGES.RIDE_REQUEST, { to });
  }

  answerRide(from: string, accept: boolean): void {
    this.send(CLIENT_MESSAGES.RIDE_ANSWER, { from, accept });
  }

  isDoorOpen(id: number): boolean {
    return this.doors.get(String(id)) ?? false;
  }

  isCollected(id: number): boolean {
    return this.collected.has(String(id));
  }

  sendInputs(frames: readonly InputFrame[]): void {
    for (const frame of frames) {
      this.outbox.push(frame);
      if (this.outbox.length >= NET.MAX_INPUTS_PER_BATCH) this.flush();
    }
  }

  interact(id: number): void {
    this.flush();
    this.send(CLIENT_MESSAGES.INTERACT, { id });
  }

  talk(id: number): void {
    this.flush();
    this.send(CLIENT_MESSAGES.TALK, { id });
  }

  endTalk(): void {
    this.send(CLIENT_MESSAGES.END_TALK, {});
  }

  teleport(x: number, y: number): void {
    this.flush();
    this.send(CLIENT_MESSAGES.TELEPORT, { x: Math.max(0, x), y: Math.max(0, y) });
  }

  throwApple(dx: number, dy: number, power: number): void {
    const clamp = (v: number, lo: number) => Math.min(1, Math.max(lo, Number.isFinite(v) ? v : 0));
    this.flush();
    this.send(CLIENT_MESSAGES.THROW, {
      dx: clamp(dx, -1),
      dy: clamp(dy, -1),
      power: clamp(power, 0),
    });
  }

  update(deltaMs: number): void {
    this.sinceSend += deltaMs;
    if (this.sinceSend >= NET.INPUT_SEND_MS) this.flush();
    this.syncMoving(Math.min(1, (SMOOTHING * deltaMs) / 1000));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.unsubscribe) off();
    this.listener = undefined;
    void this.room.leave();
  }

  private send(type: string, payload: unknown): void {
    if (!this.disposed) this.room.send(type, payload);
  }

  private flush(): void {
    this.sinceSend = 0;
    if (this.outbox.length === 0) return;
    this.send(CLIENT_MESSAGES.INPUT, { inputs: this.outbox });
    this.outbox = [];
  }

  /** People and other players: positions glide, the rest is copied as is. */
  private syncMoving(k: number): void {
    const state = this.room.state;
    state.npcs.forEach((s, key) => {
      const npc = this.npcs.get(Number(key));
      if (!npc) return;
      if (!npc.present && s.present) npc.position = { x: s.x, y: s.y };
      glide(npc, s.x, s.y, k);
      npc.facing = toDirection(s.facing);
      npc.moving = s.moving;
      npc.activity = ACTIVITIES.has(s.activity) ? (s.activity as NpcActivity) : null;
      npc.speech = s.speech === '' ? null : s.speech.slice(0, 200);
      npc.present = s.present;
      npc.isTalking = s.talking;
      npc.reaction = toReaction(s.reaction);
    });

    const seen = new Set<string>();
    state.players.forEach((s, id) => {
      if (id === this.room.sessionId) return;
      seen.add(id);
      let p = this.players.get(id);
      if (!p) {
        p = {
          id,
          name: s.name.slice(0, 32),
          gender: isPlayerGender(s.gender) ? s.gender : 'male',
          position: { x: s.x, y: s.y },
          target: { x: s.x, y: s.y },
          facing: 'down',
          moving: false,
          voice: false,
          reaction: null,
          riding: false,
          driver: null,
          look: 0,
          kudos: 0,
          hits: 0,
        };
        this.players.set(id, p);
      }
      glide(p, s.x, s.y, k);
      p.facing = toDirection(s.facing);
      p.moving = s.moving;
      p.voice = s.voice;
      p.reaction = toReaction(s.reaction);
      p.riding = s.riding;
      p.driver = s.driver === '' ? null : s.driver;
      p.look = s.look;
      p.kudos = s.kudos;
      p.hits = s.hits;
    });
    for (const id of this.players.keys()) if (!seen.has(id)) this.players.delete(id);
  }

  /** Doors, picked-up items and the clock: reported as events when they change. */
  private syncShared(initial = false): void {
    const state = this.room.state;
    const listener = this.listener;
    if (!listener) return;
    state.doors.forEach((open, key) => {
      if (this.doors.get(key) === open) return;
      this.doors.set(key, open);
      if (!initial) listener.door(Number(key), open);
    });
    state.collected.forEach((_value, key) => {
      if (this.collected.has(key)) return;
      this.collected.add(key);
      if (!initial) listener.collected(Number(key));
    });
    const env = { timeOfDay: toTimeOfDay(state.timeOfDay), christmas: state.christmas };
    const minute = Math.min(1439, Math.max(0, Math.floor(state.clockMinute)));
    const key = `${env.timeOfDay}|${String(env.christmas)}|${minute}`;
    if (key !== this.envKey) {
      this.envKey = key;
      listener.environment(env, minute);
    }
  }
}
