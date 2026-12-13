import { performance } from 'node:perf_hooks';
import { Room, ServerError, validate, type AuthContext, type Client } from '@colyseus/core';
import {
  CLIENT_MESSAGES,
  endTalkSchema,
  environmentAt,
  inputBatchSchema,
  interactSchema,
  joinOptionsSchema,
  NET,
  SERVER_MESSAGES,
  talkSchema,
  teleportSchema,
  worldClock,
  WorldSimulation,
  type ActionResult,
  type DialogMessage,
  type InventoryMessage,
  type ToastMessage,
  type WelcomeMessage,
  type WorldChange,
} from '@lifesim/shared';
import { z } from 'zod';
import type { ServerConfig } from '../config';
import type { ContentStore } from '../content/ContentStore';
import { errorFields, type Logger } from '../logger';
import { isOriginAllowed, type ConnectionLimiter, type RateLimiter } from '../security/network';
import { AreaState, NpcState, PlayerState } from './AreaState';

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
  readonly ip: string;
}

/** How often the world clock (time of day, Christmas) is re-read. */
const CLOCK_CHECK_MS = 15_000;
/** How long a dropped player's place is kept for them to reconnect. */
const RECONNECT_WINDOW_S = 20;

const createOptionsSchema = z.object({ areaId: joinOptionsSchema.shape.areaId });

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
  if (!parsed.success) throw new ServerError(400, 'Invalid name or area');
  if (!deps.content.get(parsed.data.areaId)) throw new ServerError(404, 'Unknown area');
  return { name: parsed.data.name, ip };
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
  };

  override onCreate(options: unknown): void {
    const parsed = createOptionsSchema.safeParse(options);
    const bundle = parsed.success ? this.deps.content.get(parsed.data.areaId) : undefined;
    if (!parsed.success || !bundle) throw new ServerError(404, 'Unknown area');
    this.areaId = bundle.area.id;
    this.maxClients = NET.MAX_PLAYERS_PER_ROOM;
    this.patchRate = NET.TICK_MS;
    this.maxMessagesPerSecond = NET.MAX_MESSAGES_PER_SECOND;

    const now = this.deps.now?.() ?? new Date();
    this.sim = new WorldSimulation(bundle.content, environmentAt(now));
    const state = new AreaState();
    for (const it of bundle.content.map.interactables) {
      if (it.kind === 'door')
        state.doors.set(String(it.id), this.sim.interactions.isDoorOpen(it.id));
    }
    for (const agent of this.sim.npcs.agents) state.npcs.set(String(agent.id), new NpcState());
    this.state = state;
    this.syncClock(now);
    this.syncPeople();

    const { tree, blocked, gifts, cakeStall, lanterns, lights, smallTrees } = this.sim.christmas;
    this.welcome = {
      areaId: this.areaId,
      npcs: this.sim.npcProfiles(),
      christmas: { tree, blocked, gifts, cakeStall, lanterns, lights, smallTrees },
    };

    this.setTimestep((deltaMs) => {
      this.sim.tick(deltaMs / 1000);
      this.syncPlayers();
      this.syncPeople();
    }, NET.TICK_MS);
    this.clock.setInterval(() => {
      this.syncClock(this.deps.now?.() ?? new Date());
    }, CLOCK_CHECK_MS);
    this.deps.logger.info('room created', { roomId: this.roomId, areaId: this.areaId });
  }

  override onAuth(_client: Client, options: unknown, context: AuthContext): AuthResult {
    const auth = admit(this.deps, options, context);
    if (joinOptionsSchema.parse(options).areaId !== this.areaId) {
      throw new ServerError(400, 'Invalid join options');
    }
    return auth;
  }

  override onJoin(client: Client): void {
    const { name, ip } = authOf(client);
    this.deps.limiter.acquire(ip);
    const player = this.sim.addPlayer(client.sessionId, name, performance.now());
    const view = new PlayerState();
    view.name = player.name;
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
    void this.allowReconnection(client, RECONNECT_WINDOW_S);
  }

  override onReconnect(client: Client): void {
    this.deps.logger.info('player reconnected', { roomId: this.roomId, session: client.sessionId });
  }

  override onDispose(): void {
    this.deps.logger.info('room disposed', { roomId: this.roomId, areaId: this.areaId });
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
