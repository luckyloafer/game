import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from '@colyseus/core';
import { ColyseusTestServer } from '@colyseus/testing';
import {
  AREA_ROOM,
  CHAT,
  CLIENT_MESSAGES,
  encodeKeys,
  NET,
  SERVER_MESSAGES,
  SOCIAL,
  SOCIAL_CLIENT_MESSAGES,
  SOCIAL_SERVER_MESSAGES,
  type AreaStateView,
  type PlayerGender,
  type WelcomeMessage,
} from '@lifesim/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createGameServer } from './app';
import { ConfigError, loadConfig } from './config';
import { ContentStore } from './content/ContentStore';
import { createLogger } from './logger';
import {
  clientPageHeaders,
  ConnectionLimiter,
  createHttpServer,
  RateLimiter,
} from './security/network';

const PORT = 2569;
const BASE = `http://localhost:${PORT}`;
const RIGHT = encodeKeys({ up: false, down: false, left: false, right: true });

let server: Server;
let colyseus: ColyseusTestServer;

beforeAll(async () => {
  const config = loadConfig({ NODE_ENV: 'test', PORT: String(PORT) });
  const content = await ContentStore.load(config.contentDir);
  server = createGameServer({
    config,
    content,
    logger: createLogger('error'),
    handleSignals: false,
    // Every test joins from 127.0.0.1; the spoofing test below still exhausts this.
    joinLimit: { burst: 30, perMinute: 20 },
    // Christmas Eve, noon in Hyderabad.
    now: () => new Date('2026-12-24T06:30:00Z'),
  });
  await server.listen(PORT, 'localhost');
  colyseus = new ColyseusTestServer(server);
});

afterEach(async () => {
  await colyseus.cleanup();
});

afterAll(async () => {
  await colyseus.shutdown();
});

const join = async (
  name: string,
  areaId = 'maple-town',
  gender: PlayerGender = 'female',
  extra: { room?: string; near?: string; look?: number } = {},
) => {
  const room = await colyseus.sdk.joinOrCreate<AreaStateView>(AREA_ROOM, {
    areaId,
    name,
    gender,
    room: '',
    ...extra,
  });
  const welcome = room.waitForMessage(SERVER_MESSAGES.WELCOME) as Promise<WelcomeMessage>;
  return { room, welcome: await welcome };
};

const matchmake = (body: unknown, origin?: string) =>
  fetch(`${BASE}/matchmake/joinOrCreate/${AREA_ROOM}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) },
    body: JSON.stringify(body),
  });

describe('area room', () => {
  it('welcomes players with the cast and the shared clock, and moves them by their inputs', async () => {
    const { room, welcome } = await join('Asha');
    expect(welcome.areaId).toBe('maple-town');
    expect(welcome.npcs.length).toBeGreaterThan(0);
    expect(welcome.christmas.tree).not.toBeNull();
    await room.waitForNextPatch();
    expect(room.state.timeOfDay).toBe('day');
    expect(room.state.christmas).toBe(true);
    expect(room.state.clockMinute).toBe(12 * 60);
    const me = room.state.players.get(room.sessionId);
    expect(me?.name).toBe('Asha');
    const startX = me?.x ?? 0;

    room.send(CLIENT_MESSAGES.INPUT, { inputs: [{ seq: 1, keys: RIGHT, dt: 50 }] });
    for (let i = 0; i < 10 && room.state.players.get(room.sessionId)?.seq !== 1; i++) {
      await room.waitForNextPatch();
    }
    const moved = room.state.players.get(room.sessionId);
    expect(moved?.seq).toBe(1);
    expect(moved?.x).toBeGreaterThan(startX);
    expect(moved?.facing).toBe('right');
    await room.leave();
  });

  it('lets players see each other in the same area', async () => {
    const a = await join('Asha');
    const b = await join('Ben', 'maple-town', 'male');
    expect(b.room.roomId).toBe(a.room.roomId);
    await a.room.waitForNextPatch();
    const players: string[] = [];
    a.room.state.players.forEach((p) => players.push(`${p.name}:${p.gender}`));
    expect(players.sort()).toEqual(['Asha:female', 'Ben:male']);
    await b.room.leave();
    for (let i = 0; i < 10 && a.room.state.players.size > 1; i++) await a.room.waitForNextPatch();
    expect(a.room.state.players.size).toBe(1);
    await a.room.leave();
  });

  it('disconnects clients that break the protocol', async () => {
    const { room } = await join('Asha');
    const left = new Promise<number>((resolve) => {
      room.onLeave((code) => {
        resolve(code);
      });
    });
    // A frame claiming 10 s of movement is not a valid input.
    room.send(CLIENT_MESSAGES.INPUT, { inputs: [{ seq: 1, keys: RIGHT, dt: 10_000 }] });
    expect(await left).toBe(4002);
  });

  it('answers actions only to the player who acted', async () => {
    const { room } = await join('Asha');
    const toast = room.waitForMessage(SERVER_MESSAGES.TOAST) as Promise<{ text: string }>;
    room.send(CLIENT_MESSAGES.TELEPORT, { x: 200, y: 200 });
    expect((await toast).text).toBe('Teleported');
    await room.leave();
  });

  it('shares a door opened by one player with everyone', async () => {
    const content = await ContentStore.load(loadConfig({ NODE_ENV: 'test' }).contentDir);
    const door = content
      .get('maple-town')
      ?.content.map.interactables.find((it) => it.kind === 'door');
    expect(door).toBeDefined();
    if (door?.kind !== 'door') return;
    const a = await join('Asha');
    const b = await join('Ben');
    const key = String(door.id);
    const before = a.room.state.doors.get(key);
    // Stand just outside the door, then use it.
    a.room.send(CLIENT_MESSAGES.TELEPORT, { x: door.position.x, y: door.position.y + 32 });
    await a.room.waitForMessage(SERVER_MESSAGES.TOAST);
    a.room.send(CLIENT_MESSAGES.INTERACT, { id: door.id });
    for (let i = 0; i < 10 && b.room.state.doors.get(key) === before; i++) {
      await b.room.waitForNextPatch();
    }
    expect(b.room.state.doors.get(key)).toBe(!before);
    await a.room.leave();
    await b.room.leave();
  });
});

const AUDIO_SDP = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';

/** Collects messages of one type a client receives. */
const inbox = (
  room: { onMessage: (type: string, cb: (m: unknown) => void) => unknown },
  type: string,
) => {
  const got: unknown[] = [];
  room.onMessage(type, (m) => got.push(m));
  return got;
};

const settle = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));

describe('proximity chat and voice', () => {
  it('delivers chat to nearby players only, cleaned up', async () => {
    const a = await join('Asha');
    const b = await join('Ben');
    const c = await join('Cara');
    c.room.send(CLIENT_MESSAGES.TELEPORT, { x: 40, y: 40 });
    await c.room.waitForMessage(SERVER_MESSAGES.TOAST);
    await a.room.waitForNextPatch();
    const pa = a.room.state.players.get(a.room.sessionId);
    const pc = a.room.state.players.get(c.room.sessionId);
    expect(Math.hypot((pa?.x ?? 0) - (pc?.x ?? 0), (pa?.y ?? 0) - (pc?.y ?? 0))).toBeGreaterThan(
      CHAT.RANGE_PX,
    );
    const forA = inbox(a.room, SERVER_MESSAGES.CHAT);
    const forB = inbox(b.room, SERVER_MESSAGES.CHAT);
    const forC = inbox(c.room, SERVER_MESSAGES.CHAT);
    a.room.send(CLIENT_MESSAGES.CHAT, { text: '  hello\nthis is shit  ' });
    await settle();
    const expected = { from: a.room.sessionId, name: 'Asha', text: 'hello this is ****' };
    expect(forA).toEqual([expected]);
    expect(forB).toEqual([expected]);
    expect(forC).toEqual([]);
    // The same line again right away is dropped as spam.
    a.room.send(CLIENT_MESSAGES.CHAT, { text: 'hello this is shit' });
    await settle();
    expect(forB).toHaveLength(1);
    // Far away, nobody hears it: the speaker is told.
    const toast = c.room.waitForMessage(SERVER_MESSAGES.TOAST) as Promise<{ text: string }>;
    c.room.send(CLIENT_MESSAGES.CHAT, { text: 'anyone?' });
    expect((await toast).text).toBe('Nobody is close enough to hear you.');
    await Promise.all([a.room.leave(), b.room.leave(), c.room.leave()]);
  });

  it('relays voice set-up only between nearby players with voice on', async () => {
    const a = await join('Asha');
    const b = await join('Ben');
    const c = await join('Cara');
    a.room.send(CLIENT_MESSAGES.VOICE, { enabled: true });
    b.room.send(CLIENT_MESSAGES.VOICE, { enabled: true });
    for (let i = 0; i < 10 && b.room.state.players.get(a.room.sessionId)?.voice !== true; i++) {
      await b.room.waitForNextPatch();
    }
    await b.room.waitForNextPatch();
    expect(b.room.state.players.get(a.room.sessionId)?.voice).toBe(true);
    const forB = inbox(b.room, SERVER_MESSAGES.SIGNAL);
    const forC = inbox(c.room, SERVER_MESSAGES.SIGNAL);
    a.room.send(CLIENT_MESSAGES.SIGNAL, { to: b.room.sessionId, kind: 'offer', sdp: AUDIO_SDP });
    // Cara has voice off: no connection with her.
    a.room.send(CLIENT_MESSAGES.SIGNAL, { to: c.room.sessionId, kind: 'offer', sdp: AUDIO_SDP });
    await settle();
    expect(forB).toEqual([{ from: a.room.sessionId, kind: 'offer', sdp: AUDIO_SDP }]);
    expect(forC).toEqual([]);

    // Trying to open a camera through voice chat is a protocol violation.
    const left = new Promise<number>((resolve) => {
      b.room.onLeave((code) => {
        resolve(code);
      });
    });
    b.room.send(CLIENT_MESSAGES.SIGNAL, {
      to: a.room.sessionId,
      kind: 'answer',
      sdp: `${AUDIO_SDP}m=video 9 UDP/TLS/RTP/SAVPF 96\r\n`,
    });
    expect(await left).toBe(4002);
    await Promise.all([a.room.leave(), c.room.leave()]);
  });
});

describe('playing with friends', () => {
  it('keeps private rooms apart and puts invited friends next to their host', async () => {
    const pub = await join('Asha');
    const host = await join('Ben', 'maple-town', 'male', { room: 'K7Q2M', look: 3 });
    expect(host.room.roomId).not.toBe(pub.room.roomId);
    host.room.send(CLIENT_MESSAGES.TELEPORT, { x: 40 * 32, y: 12 * 32 });
    await host.room.waitForMessage(SERVER_MESSAGES.TOAST);
    const guest = await join('Cara', 'maple-town', 'female', { room: 'K7Q2M', near: 'ben' });
    expect(guest.room.roomId).toBe(host.room.roomId);
    for (let i = 0; i < 10 && guest.room.state.players.size < 2; i++) {
      await guest.room.waitForNextPatch();
    }
    const b = guest.room.state.players.get(host.room.sessionId);
    const c = guest.room.state.players.get(guest.room.sessionId);
    expect(b?.look).toBe(3);
    expect(Math.hypot((b?.x ?? 0) - (c?.x ?? 0), (b?.y ?? 0) - (c?.y ?? 0))).toBeLessThan(
      SOCIAL.GIFT_RANGE_PX,
    );
    await Promise.all([pub.room.leave(), host.room.leave(), guest.room.leave()]);
  });

  it('shares emotes nearby and counts one thumbs-up per player', async () => {
    const a = await join('Asha');
    const b = await join('Ben');
    const emotes = inbox(b.room, SOCIAL_SERVER_MESSAGES.EMOTE);
    a.room.send(SOCIAL_CLIENT_MESSAGES.EMOTE, { emote: 'dance' });
    a.room.send(SOCIAL_CLIENT_MESSAGES.KUDOS, { to: b.room.sessionId });
    a.room.send(SOCIAL_CLIENT_MESSAGES.KUDOS, { to: b.room.sessionId });
    await settle();
    await a.room.waitForNextPatch();
    expect(emotes).toEqual([{ from: a.room.sessionId, emote: 'dance' }]);
    expect(a.room.state.players.get(b.room.sessionId)?.kudos).toBe(1);
    await Promise.all([a.room.leave(), b.room.leave()]);
  });
});

describe('matchmaking security', () => {
  it('refuses other websites, bad names or genders, unknown areas and room creation', async () => {
    const ravi = { areaId: 'maple-town', name: 'Ravi', gender: 'male' };
    const evil = await matchmake(ravi, 'https://evil.example');
    expect(evil.status).toBe(403);
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
    expect((await matchmake({ ...ravi, name: '<script>' })).status).toBe(400);
    expect((await matchmake({ areaId: 'maple-town', name: 'Ravi' })).status).toBe(400);
    expect((await matchmake({ ...ravi, gender: 'robot' })).status).toBe(400);
    expect((await matchmake({ ...ravi, areaId: '../secrets' })).status).toBe(400);
    expect((await matchmake({ ...ravi, areaId: 'atlantis' })).status).toBe(404);
    const create = await fetch(`${BASE}/matchmake/create/${AREA_ROOM}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ areaId: 'maple-town' }),
    });
    expect(create.ok).toBe(false);

    const ok = await fetch(`${BASE}/health`, { headers: { origin: 'http://localhost:5173' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(ok.headers.get('access-control-allow-credentials')).toBe('true');
    expect(evil.headers.get('access-control-allow-credentials')).toBeNull();
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('ignores spoofed proxy headers unless told to trust a proxy', async () => {
    // Every request below claims a different X-Forwarded-For. If that were believed, the
    // per-IP join limit would never trigger.
    let refused = false;
    for (let i = 0; i < 40 && !refused; i++) {
      const res = await fetch(`${BASE}/matchmake/joinOrCreate/${AREA_ROOM}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${i}` },
        body: JSON.stringify({ areaId: 'nowhere', name: 'Ravi' }),
      });
      refused = res.status === 429;
    }
    expect(refused).toBe(true);
  });
});

describe('server building blocks', () => {
  it('requires explicit https origins in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(ConfigError);
    expect(() =>
      loadConfig({ NODE_ENV: 'production', ALLOWED_ORIGINS: 'http://play.example.com' }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({ NODE_ENV: 'production', ALLOWED_ORIGINS: 'http://localhost.evil.com' }),
    ).toThrow(ConfigError);
    expect(() => loadConfig({ ALLOWED_ORIGINS: 'https://play.example.com/path' })).toThrow(
      ConfigError,
    );
    const config = loadConfig({
      NODE_ENV: 'production',
      ALLOWED_ORIGINS: 'https://play.example.com, https://www.example.com',
    });
    expect([...config.allowedOrigins]).toEqual([
      'https://play.example.com',
      'https://www.example.com',
    ]);
  });

  it('limits connections and join attempts per IP', () => {
    const limiter = new ConnectionLimiter(NET.MAX_CONNECTIONS_PER_IP);
    for (let i = 0; i < NET.MAX_CONNECTIONS_PER_IP; i++) limiter.acquire('1.2.3.4');
    expect(limiter.canAcquire('1.2.3.4')).toBe(false);
    expect(limiter.canAcquire('5.6.7.8')).toBe(true);
    limiter.release('1.2.3.4');
    expect(limiter.canAcquire('1.2.3.4')).toBe(true);

    const joins = new RateLimiter(2, 60);
    expect(joins.take('ip', 0)).toBe(true);
    expect(joins.take('ip', 0)).toBe(true);
    expect(joins.take('ip', 0)).toBe(false);
    expect(joins.take('ip', 1000)).toBe(true); // one token per second
  });
});

describe('hosting setup', () => {
  it('defaults to the Render URL and serves maps from the client build', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      RENDER_EXTERNAL_URL: 'https://lifesim.onrender.com',
      CLIENT_DIR: 'apps/client/dist',
      CLIENT_IP_HEADER: 'CF-Connecting-IP',
    });
    expect([...config.allowedOrigins]).toEqual(['https://lifesim.onrender.com']);
    expect(config.contentDir).toBe(config.clientDir);
    expect(config.clientIpHeader).toBe('cf-connecting-ip');
    expect(clientPageHeaders(config)['Content-Security-Policy']).toContain(
      "connect-src 'self' wss://lifesim.onrender.com",
    );
  });

  it('takes the client address only from the trusted header', async () => {
    const http = createHttpServer({ trustProxy: false, clientIpHeader: 'cf-connecting-ip' });
    const seen: (string | string[] | undefined)[] = [];
    http.on('request', (req: IncomingMessage, res: ServerResponse) => {
      seen.push(req.headers['x-real-ip'], req.headers['x-forwarded-for']);
      res.end();
    });
    await new Promise<void>((resolve) => http.listen(0, 'localhost', resolve));
    const { port } = http.address() as AddressInfo;
    const get = (headers: Record<string, string>) =>
      fetch(`http://localhost:${String(port)}/`, { headers });
    await get({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '10.9.9.9' });
    await get({ 'x-real-ip': '10.1.1.1', 'cf-connecting-ip': 'not-an-ip' });
    await new Promise((resolve) => http.close(resolve));
    expect(seen).toEqual(['203.0.113.7', undefined, undefined, undefined]);
  });
});
