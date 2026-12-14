import { performance } from 'node:perf_hooks';
import { Room, ServerError, validate, type AuthContext, type Client } from '@colyseus/core';
import {
  CHAT,
  chatFilter,
  chatSchema,
  CLIENT_MESSAGES,
  DEFAULT_CHAT_BLOCKLIST,
  distance,
  normalizeChatText,
  signalSchema,
  VOICE,
  voiceSchema,
  type ChatMessage,
  type SignalMessage,
  endTalkSchema,
  environmentAt,
  headingToByte,
  inputBatchSchema,
  interactSchema,
  joinOptionsSchema,
  NET,
  rideAnswerSchema,
  rideRequestSchema,
  rideSchema,
  SERVER_MESSAGES,
  talkSchema,
  teleportSchema,
  throwSchema,
  worldClock,
  WorldSimulation,
  type ActionResult,
  type DialogMessage,
  type InventoryMessage,
  type PlayerGender,
  type RideRequestMessage,
  type ToastMessage,
  type WelcomeMessage,
  type WorldChange,
  emoteSchema,
  giftSchema,
  kudosSchema,
  reportSchema,
  SOCIAL,
  SOCIAL_CLIENT_MESSAGES,
  SOCIAL_SERVER_MESSAGES,
  type EmoteMessage,
  type ThrowEvent,
} from '@lifesim/shared';
import { z } from 'zod';
import type { ServerConfig } from '../config';
import type { ContentStore } from '../content/ContentStore';
import { errorFields, type Logger } from '../logger';
import { isOriginAllowed, RateLimiter, type ConnectionLimiter } from '../security/network';
import { AreaState, NpcState, PlayerState, VehicleState } from './AreaState';

export interface AreaRoomDeps {
  readonly config: ServerConfig;
  readonly content: ContentStore;
  readonly logger: Logger;
  readonly limiter: ConnectionLimiter;
  /** Join attempts per IP (matchmaking requests reserve seats, so they are limited too). */
  readonly joinLimiter: RateLimiter;
  /** Wall clock for the world's time of day (injectable for tests). */
  readonly now?: () => Date;
}

interface AuthResult {
  readonly name: string;
  readonly gender: PlayerGender;
  readonly ip: string;
  readonly look: number;
  /** A friend to spawn next to (from an invite link). */
  readonly near: string | undefined;
}

/** How often the world clock (time of day, Christmas) is re-read. */
const CLOCK_CHECK_MS = 15_000;
/** "You joined …" is sent this long after the welcome (ms). */
const JOINED_TOAST_DELAY_MS = 1500;
/** How long a dropped player's place is kept for them to reconnect. */
const RECONNECT_WINDOW_S = 20;

const createOptionsSchema = z.object({
  areaId: joinOptionsSchema.shape.areaId,
  room: joinOptionsSchema.shape.room,
});

const authOf = (client: Client): AuthResult => client.auth as AuthResult;

/**
 * Admission rules, checked both when a seat is requested over HTTP and again when the
 * WebSocket joins: allowed origin, per-IP connection limit and valid join options.
 */
function admit(deps: AreaRoomDeps, options: unknown, context: AuthContext): AuthResult {
  if (!isOriginAllowed(deps.config, context.headers.get('origin'))) {
    throw new ServerError(403, 'Origin not allowed');
  }
  const ip = context.ip ?? 'unknown';
  if (!deps.limiter.canAcquire(ip)) throw new ServerError(429, 'Too many connections');
  const parsed = joinOptionsSchema.safeParse(options);
  if (!parsed.success) throw new ServerError(400, 'Invalid name, gender or area');
  if (!deps.content.get(parsed.data.areaId)) throw new ServerError(404, 'Unknown area');
  const { name, gender, look, near } = parsed.data;
  return { name, gender, ip, look, near };
}

/**
 * One online area (a map) with its players. Wraps the shared WorldSimulation: clients only send
 * intents (input frames, "use this", "talk to them"), the room validates and applies them, and
 * the state everyone sees is synchronised back as binary deltas.
 */
export class AreaRoom extends Room<{ state: AreaState }> {
  /** Provided by {@link areaRoomWith}. */
  declare protected readonly deps: AreaRoomDeps;
  private sim!: WorldSimulation;
  private areaId = '';
  /** Private party code ('' for the public area). */
  private roomCode = '';
  private welcome!: WelcomeMessage;

  override messages = {
    [CLIENT_MESSAGES.INPUT]: validate(inputBatchSchema, (client, { inputs }) => {
      this.sim.applyInputs(client.sessionId, inputs, performance.now());
    }),
    [CLIENT_MESSAGES.INTERACT]: validate(interactSchema, (client, { id }) => {
      this.deliver(client, this.sim.interact(client.sessionId, id));
    }),
    [CLIENT_MESSAGES.TALK]: validate(talkSchema, (client, { id }) => {
      this.deliver(client, this.sim.talk(client.sessionId, id));
    }),
    [CLIENT_MESSAGES.END_TALK]: validate(endTalkSchema, (client) => {
      this.sim.endTalk(client.sessionId);
    }),
    [CLIENT_MESSAGES.TELEPORT]: validate(teleportSchema, (client, target) => {
      this.deliver(client, this.sim.teleport(client.sessionId, target, performance.now()));
    }),
    [CLIENT_MESSAGES.CHAT]: validate(chatSchema, (client, { text, to }) => {
      this.chat(client, text, to);
    }),
    [CLIENT_MESSAGES.VOICE]: validate(voiceSchema, (client, { enabled }) => {
      const view = this.state.players.get(client.sessionId);
      if (view) view.voice = enabled;
    }),
    [CLIENT_MESSAGES.SIGNAL]: validate(signalSchema, (client, signal) => {
      this.relaySignal(client, signal);
    }),
    [CLIENT_MESSAGES.THROW]: validate(throwSchema, (client, { dx, dy, power }) => {
      this.sim.throwApple(client.sessionId, { x: dx, y: dy }, power, performance.now());
    }),
    [CLIENT_MESSAGES.RIDE]: validate(rideSchema, (client, { on }) => {
      this.deliver(client, this.sim.setRiding(client.sessionId, on));
    }),
    [CLIENT_MESSAGES.RIDE_REQUEST]: validate(rideRequestSchema, (client, { to }) => {
      const result = this.sim.requestRide(client.sessionId, to, Date.now());
      this.deliver(client, result);
      const passenger = this.sim.player(client.sessionId);
      if (result.asked && passenger) {
        this.clients.get(to)?.send(SERVER_MESSAGES.RIDE_REQUEST, {
          from: client.sessionId,
          name: passenger.name,
        } satisfies RideRequestMessage);
      }
    }),
    [SOCIAL_CLIENT_MESSAGES.EMOTE]: validate(emoteSchema, (client, { emote }) => {
      this.emote(client, emote);
    }),
    [SOCIAL_CLIENT_MESSAGES.KUDOS]: validate(kudosSchema, (client, { to }) => {
      this.kudos(client, to);
    }),
    [SOCIAL_CLIENT_MESSAGES.GIFT]: validate(giftSchema, (client, { to, item }) => {
      const result = this.sim.giveItem(client.sessionId, to, item);
      this.deliver(client, result.giver);
      const receiver = this.clients.get(to);
      if (receiver) this.deliver(receiver, result.receiver);
    }),
    [SOCIAL_CLIENT_MESSAGES.REPORT]: validate(reportSchema, (client, { to, reason }) => {
      this.report(client, to, reason);
    }),
    [CLIENT_MESSAGES.RIDE_ANSWER]: validate(rideAnswerSchema, (client, { from, accept }) => {
      const result = this.sim.answerRide(client.sessionId, from, accept, Date.now());
      this.deliver(client, result.driver);
      const passenger = this.clients.get(from);
      if (passenger) this.deliver(passenger, result.passenger);
    }),
  };

  private readonly chatLimiter = new RateLimiter(CHAT.BURST, CHAT.PER_MINUTE);
  private readonly signalLimiter = new RateLimiter(VOICE.SIGNAL_BURST, VOICE.SIGNALS_PER_MINUTE);
  private readonly lastChat = new Map<string, { text: string; at: number }>();
  private readonly emoteLimiter = new RateLimiter(SOCIAL.EMOTE_BURST, SOCIAL.EMOTES_PER_MINUTE);
  private readonly reportLimiter = new RateLimiter(3, SOCIAL.REPORTS_PER_HOUR / 60);
  /** Thumbs-ups already given (`from>to`): one per pair per visit. */
  private readonly kudosGiven = new Set<string>();
  /** Who threw each apple still in flight (for the apple-fight score). */
  private readonly throwers = new Map<number, string>();
  private maskChat: (text: string) => string = (text) => text;

  override onCreate(options: unknown): void {
    const parsed = createOptionsSchema.safeParse(options);
    const bundle = parsed.success ? this.deps.content.get(parsed.data.areaId) : undefined;
    if (!parsed.success || !bundle) throw new ServerError(404, 'Unknown area');
    this.areaId = bundle.area.id;
    this.roomCode = parsed.data.room;
    this.maxClients = NET.MAX_PLAYERS_PER_ROOM;
    this.patchRate = NET.TICK_MS;
    this.maxMessagesPerSecond = NET.MAX_MESSAGES_PER_SECOND;

    const now = this.deps.now?.() ?? new Date();
    this.sim = new WorldSimulation(bundle.content, environmentAt(now));
    this.maskChat = chatFilter([...DEFAULT_CHAT_BLOCKLIST, ...this.deps.config.chatBlocklist]);
    const state = new AreaState();
    for (const it of bundle.content.map.interactables) {
      if (it.kind === 'door')
        state.doors.set(String(it.id), this.sim.interactions.isDoorOpen(it.id));
    }
    for (const agent of this.sim.npcs.agents) state.npcs.set(String(agent.id), new NpcState());
    for (const v of this.sim.traffic.profiles) state.vehicles.set(String(v.id), new VehicleState());
    this.state = state;
    this.syncClock(now);
    this.syncPeople();
    this.syncVehicles();

    const { tree, blocked, gifts, cakeStall, lanterns, lights, smallTrees } = this.sim.christmas;
    this.welcome = {
      areaId: this.areaId,
      npcs: this.sim.npcProfiles(),
      christmas: { tree, blocked, gifts, cakeStall, lanterns, lights, smallTrees },
      festival: { stalls: this.sim.festival.stalls, bunting: this.sim.festival.bunting },
      vehicles: this.sim.traffic.profiles,
      voice: this.deps.config.voice,
    };

    this.setTimestep((deltaMs) => {
      this.sim.tick(deltaMs / 1000);
      this.syncPlayers();
      this.syncPeople();
      this.syncVehicles();
      this.broadcastApples();
    }, NET.TICK_MS);
    this.clock.setInterval(() => {
      this.syncClock(this.deps.now?.() ?? new Date());
    }, CLOCK_CHECK_MS);
    this.deps.logger.info('room created', {
      roomId: this.roomId,
      areaId: this.areaId,
      private: this.roomCode !== '',
    });
  }

  override onAuth(_client: Client, options: unknown, context: AuthContext): AuthResult {
    const auth = admit(this.deps, options, context);
    const join = joinOptionsSchema.parse(options);
    if (join.areaId !== this.areaId || join.room !== this.roomCode) {
      throw new ServerError(400, 'Invalid join options');
    }
    return auth;
  }

  override onJoin(client: Client): void {
    const { name, gender, ip, look, near } = authOf(client);
    this.deps.limiter.acquire(ip);
    const player = this.sim.addPlayer(client.sessionId, name, performance.now());
    if (near !== undefined && this.sim.spawnNear(client.sessionId, near)) {
      // After the welcome, once the client listens for toasts.
      this.clock.setTimeout(() => {
        client.send(SERVER_MESSAGES.TOAST, {
          text: `You joined ${near.slice(0, 32)}!`,
        } satisfies ToastMessage);
      }, JOINED_TOAST_DELAY_MS);
    }
    const view = new PlayerState();
    view.name = player.name;
    view.gender = gender;
    view.look = look;
    this.state.players.set(client.sessionId, view);
    this.syncPlayers();
    client.send(SERVER_MESSAGES.WELCOME, this.welcome);
    this.deps.logger.info('player joined', {
      roomId: this.roomId,
      players: this.state.players.size,
    });
  }

  override onLeave(client: Client): void {
    this.deps.limiter.release(authOf(client).ip);
    this.sim.removePlayer(client.sessionId);
    this.state.players.delete(client.sessionId);
    this.lastChat.delete(client.sessionId);
    for (const key of this.kudosGiven) {
      const [from, to] = key.split('>');
      if (from === client.sessionId || to === client.sessionId) this.kudosGiven.delete(key);
    }
    this.deps.logger.info('player left', { roomId: this.roomId, players: this.state.players.size });
  }

  /**
   * Connection lost without saying goodbye (network blip, phone sleeping): keep their place for
   * a while. If they don't come back, onLeave follows.
   */
  override onDrop(client: Client): void {
    this.sim.endTalk(client.sessionId);
    const player = this.sim.player(client.sessionId);
    if (player) player.moving = false;
    // Their voice connections broke with the socket; they turn voice on again when back.
    const view = this.state.players.get(client.sessionId);
    if (view) view.voice = false;
    void this.allowReconnection(client, RECONNECT_WINDOW_S);
  }

  override onReconnect(client: Client): void {
    this.deps.logger.info('player reconnected', { roomId: this.roomId, session: client.sessionId });
  }

  override onDispose(): void {
    this.deps.logger.info('room disposed', { roomId: this.roomId, areaId: this.areaId });
  }

  /**
   * Proximity chat: only players near the speaker hear it (the speaker sees it too). Messages
   * are normalised and masked here, rate-limited and de-duplicated per player.
   */
  private chat(client: Client, raw: string, to?: string): void {
    const speaker = this.sim.player(client.sessionId);
    if (!speaker) return;
    const now = Date.now();
    const text = normalizeChatText(raw, this.maskChat);
    if (text === null) return;
    const last = this.lastChat.get(client.sessionId);
    if (last && last.text === text && now - last.at < CHAT.REPEAT_WINDOW_MS) return;
    if (!this.chatLimiter.take(client.sessionId, now)) {
      client.send(SERVER_MESSAGES.TOAST, {
        text: 'You are sending messages too quickly.',
      } satisfies ToastMessage);
      return;
    }
    this.lastChat.set(client.sessionId, { text, at: now });
    if (to !== undefined) {
      // Private: only the two of them see it, wherever they are in the area.
      const target = to === client.sessionId ? undefined : this.clients.get(to);
      const recipient = this.sim.player(to);
      if (!target || !recipient) {
        client.send(SERVER_MESSAGES.TOAST, {
          text: 'That player has left the area.',
        } satisfies ToastMessage);
        return;
      }
      const message: ChatMessage = {
        from: client.sessionId,
        name: speaker.name,
        text,
        to,
        toName: recipient.name,
      };
      target.send(SERVER_MESSAGES.CHAT, message);
      client.send(SERVER_MESSAGES.CHAT, message);
      return;
    }
    const message: ChatMessage = { from: client.sessionId, name: speaker.name, text };
    let heard = 0;
    for (const listener of this.clients) {
      const p = this.sim.player(listener.sessionId);
      if (!p || distance(p.position, speaker.position) > CHAT.RANGE_PX) continue;
      listener.send(SERVER_MESSAGES.CHAT, message);
      if (listener !== client) heard++;
    }
    if (heard === 0) {
      client.send(SERVER_MESSAGES.TOAST, {
        text: 'Nobody is close enough to hear you.',
      } satisfies ToastMessage);
    }
  }

  /**
   * Passes voice connection set-up between two nearby players who both have voice on. The
   * audio itself flows directly between their browsers; the server never hears it.
   */
  private relaySignal(client: Client, signal: z.output<typeof signalSchema>): void {
    if (signal.to === client.sessionId) return;
    const target = this.clients.get(signal.to);
    const from = this.sim.player(client.sessionId);
    const to = this.sim.player(signal.to);
    if (!target || !from || !to) return;
    if (!this.signalLimiter.take(client.sessionId, Date.now())) return;
    if (signal.kind !== 'bye') {
      const voiceOn = (id: string) => this.state.players.get(id)?.voice === true;
      if (!voiceOn(client.sessionId) || !voiceOn(signal.to)) return;
      if (distance(from.position, to.position) > VOICE.DROP_PX + NET.RANGE_SLACK_PX) return;
    }
    const message: SignalMessage = {
      from: client.sessionId,
      kind: signal.kind,
      ...(signal.sdp === undefined ? {} : { sdp: signal.sdp }),
    };
    target.send(SERVER_MESSAGES.SIGNAL, message);
  }

  /** Shows an emote over the player's head to everyone nearby (themselves included). */
  private emote(client: Client, emote: EmoteMessage['emote']): void {
    const me = this.sim.player(client.sessionId);
    if (!me || !this.emoteLimiter.take(client.sessionId, Date.now())) return;
    const message: EmoteMessage = { from: client.sessionId, emote };
    for (const listener of this.clients) {
      const p = this.sim.player(listener.sessionId);
      if (p && distance(p.position, me.position) <= SOCIAL.RANGE_PX) {
        listener.send(SOCIAL_SERVER_MESSAGES.EMOTE, message);
      }
    }
  }

  /** A thumbs-up to a player standing close by: once per pair per visit, shown on their tag. */
  private kudos(client: Client, to: string): void {
    const giver = this.sim.player(client.sessionId);
    const receiver = this.sim.player(to);
    const view = this.state.players.get(to);
    if (!giver || !receiver || !view || to === client.sessionId) return;
    if (!this.sim.areClose(client.sessionId, to)) {
      client.send(SERVER_MESSAGES.TOAST, {
        text: `Get closer to ${receiver.name} to give them a thumbs-up.`,
      } satisfies ToastMessage);
      return;
    }
    const key = `${client.sessionId}>${to}`;
    if (this.kudosGiven.has(key)) {
      client.send(SERVER_MESSAGES.TOAST, {
        text: `You already gave ${receiver.name} a thumbs-up.`,
      } satisfies ToastMessage);
      return;
    }
    this.kudosGiven.add(key);
    view.kudos = Math.min(65_535, view.kudos + 1);
    client.send(SERVER_MESSAGES.TOAST, {
      text: `👍 You gave ${receiver.name} a thumbs-up!`,
    } satisfies ToastMessage);
    this.clients.get(to)?.send(SERVER_MESSAGES.TOAST, {
      text: `👍 ${giver.name} gave you a thumbs-up!`,
    } satisfies ToastMessage);
  }

  /** Records a report for the moderators (the log); the reporter is told it was received. */
  private report(client: Client, to: string, reason: string): void {
    const reporter = this.sim.player(client.sessionId);
    const target = this.sim.player(to);
    if (!reporter || !target || to === client.sessionId) return;
    if (!this.reportLimiter.take(authOf(client).ip, Date.now())) {
      client.send(SERVER_MESSAGES.TOAST, {
        text: 'You have sent a lot of reports. Please try again later.',
      } satisfies ToastMessage);
      return;
    }
    const clean = normalizeChatText(reason, this.maskChat) ?? '';
    this.deps.logger.warn('player reported', {
      roomId: this.roomId,
      areaId: this.areaId,
      reporter: reporter.name,
      reporterSession: client.sessionId,
      reported: target.name,
      reportedSession: to,
      reason: clean.slice(0, 200),
    });
    client.send(SERVER_MESSAGES.TOAST, {
      text: `Thanks. ${target.name} was reported to the moderators.`,
    } satisfies ToastMessage);
  }

  /** The apple fight: a player's apple hitting another player scores them a point. */
  private scoreApple(event: ThrowEvent): void {
    if (event.type === 'thrown') {
      this.throwers.set(event.id, event.by);
      return;
    }
    const by = this.throwers.get(event.id);
    this.throwers.delete(event.id);
    if (event.type !== 'hit' || by === undefined) return;
    if (event.target.kind !== 'player' || event.target.id === by) return;
    const view = this.state.players.get(by);
    if (view) view.hits = Math.min(65_535, view.hits + 1);
  }

  /** Sends the acting player their events and applies world changes to the shared state. */
  private deliver(client: Client, result: ActionResult): void {
    for (const event of result.events) {
      switch (event.type) {
        case 'dialog':
          client.send(SERVER_MESSAGES.DIALOG, {
            title: event.title,
            text: event.text,
          } satisfies DialogMessage);
          break;
        case 'toast':
          client.send(SERVER_MESSAGES.TOAST, { text: event.text } satisfies ToastMessage);
          break;
        case 'inventory':
          client.send(SERVER_MESSAGES.INVENTORY, {
            items: event.items,
          } satisfies InventoryMessage);
          break;
      }
    }
    if (result.change) this.applyChange(result.change);
    // Teleports and door changes show up in the next patch.
    this.syncPlayers();
  }

  private applyChange(change: WorldChange): void {
    if (change.type === 'door') this.state.doors.set(String(change.id), change.open);
    else this.state.collected.set(String(change.id), true);
  }

  private syncPlayers(): void {
    for (const p of this.sim.allPlayers()) {
      const view = this.state.players.get(p.id);
      if (!view) continue;
      if (view.x !== p.position.x) view.x = p.position.x;
      if (view.y !== p.position.y) view.y = p.position.y;
      if (view.facing !== p.facing) view.facing = p.facing;
      if (view.moving !== p.moving) view.moving = p.moving;
      if (view.seq !== p.seq) view.seq = p.seq;
      const reaction = p.reaction ?? '';
      if (view.reaction !== reaction) view.reaction = reaction;
      if (view.riding !== p.riding) view.riding = p.riding;
      const driver = p.driver ?? '';
      if (view.driver !== driver) view.driver = driver;
    }
  }

  /** Copies people's live state; only fields that changed are written (and so sent). */
  private syncPeople(): void {
    const npcs = this.state.npcs;
    for (const a of this.sim.npcs.agents) {
      const view = npcs.get(String(a.id));
      if (!view) continue;
      const x = Math.round(a.position.x);
      const y = Math.round(a.position.y);
      if (view.x !== x) view.x = x;
      if (view.y !== y) view.y = y;
      if (view.facing !== a.facing) view.facing = a.facing;
      if (view.moving !== a.moving) view.moving = a.moving;
      const activity = a.activity ?? '';
      if (view.activity !== activity) view.activity = activity;
      const speech = a.speech ?? '';
      if (view.speech !== speech) view.speech = speech;
      if (view.present !== a.present) view.present = a.present;
      if (view.talking !== a.isTalking) view.talking = a.isTalking;
      const reaction = a.reaction ?? '';
      if (view.reaction !== reaction) view.reaction = reaction;
    }
  }

  /** Apples in flight, hits and misses, honks and accidents: everyone in the area sees them. */
  private broadcastApples(): void {
    for (const event of this.sim.drainEvents()) {
      this.scoreApple(event);
      this.broadcast(SERVER_MESSAGES.APPLE, event);
    }
    for (const event of this.sim.drainTrafficEvents()) {
      this.broadcast(SERVER_MESSAGES.TRAFFIC, event);
    }
  }

  /** Vehicle positions (only what changed is written, and so sent). */
  private syncVehicles(): void {
    const views = this.state.vehicles;
    for (const v of this.sim.traffic.states()) {
      const view = views.get(String(v.id));
      if (!view) continue;
      const x = Math.round(v.x);
      const y = Math.round(v.y);
      const heading = headingToByte(v.hx, v.hy);
      if (view.x !== x) view.x = x;
      if (view.y !== y) view.y = y;
      if (view.heading !== heading) view.heading = heading;
    }
  }

  /** Hyderabad time drives day and night (and who is out), plus Christmas in December. */
  private syncClock(now: Date): void {
    try {
      const env = environmentAt(now);
      const current = this.sim.environment;
      if (env.timeOfDay !== current.timeOfDay || env.christmas !== current.christmas) {
        this.sim.setEnvironment(env);
        this.syncPlayers();
      }
      this.state.timeOfDay = env.timeOfDay;
      this.state.christmas = env.christmas;
      this.state.clockMinute = worldClock(now).minuteOfDay;
    } catch (error: unknown) {
      this.deps.logger.error('clock update failed', { roomId: this.roomId, ...errorFields(error) });
    }
  }
}

/** Binds the room to its dependencies (Colyseus instantiates room classes itself). */
export function areaRoomWith(deps: AreaRoomDeps): typeof AreaRoom {
  return class extends AreaRoom {
    protected override readonly deps = deps;

    /** Runs at matchmaking, before a seat is reserved (called without `this`). */
    static override onAuth(_token: string, options: unknown, context: AuthContext) {
      if (!deps.joinLimiter.take(context.ip ?? 'unknown', Date.now())) {
        return Promise.reject(new ServerError(429, 'Too many join attempts'));
      }
      try {
        admit(deps, options, context);
        return Promise.resolve(true);
      } catch (error: unknown) {
        return Promise.reject(error instanceof Error ? error : new ServerError(400, 'Refused'));
      }
    }
  };
}
