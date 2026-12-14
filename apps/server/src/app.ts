import {
  createEndpoint,
  createRouter,
  defineRoom,
  defineServer,
  matchMaker,
  type Server,
} from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import express from 'express';
import { AREA_ROOM, NET } from '@lifesim/shared';
import type { ServerConfig } from './config';
import type { ContentStore } from './content/ContentStore';
import { frameworkLogger, type Logger } from './logger';
import { areaRoomWith } from './rooms/AreaRoom';
import {
  clientPageHeaders,
  ConnectionLimiter,
  createHttpServer,
  isOriginAllowed,
  RateLimiter,
  SECURITY_HEADERS,
} from './security/network';

/** Join attempts per IP: a burst (reloads, several tabs), then a steady rate. */
const JOIN_BURST = 12;
const JOINS_PER_MINUTE = 20;

export interface GameServerOptions {
  readonly config: ServerConfig;
  readonly content: ContentStore;
  readonly logger: Logger;
  /** Install SIGINT/SIGTERM handlers (off in tests). */
  readonly handleSignals?: boolean;
  readonly now?: () => Date;
  /** Join attempts per IP (defaults: a burst of 12, then 20 a minute). */
  readonly joinLimit?: { readonly burst: number; readonly perMinute: number };
}

/**
 * Locks the matchmaking HTTP API down: only allowlisted browser origins get CORS access, only
 * joining (never creating arbitrary rooms) is exposed, and every response carries security
 * headers. Colyseus keeps these settings module-wide.
 */
function configureMatchmaking(config: ServerConfig): void {
  const controller = matchMaker.controller;
  // The defaults allow any origin with credentials; remove them, then add per request.
  Reflect.deleteProperty(controller.DEFAULT_CORS_HEADERS, 'Access-Control-Allow-Origin');
  Reflect.deleteProperty(controller.DEFAULT_CORS_HEADERS, 'Access-Control-Allow-Credentials');
  controller.DEFAULT_CORS_HEADERS['Access-Control-Allow-Headers'] = 'Content-Type';
  controller.DEFAULT_CORS_HEADERS['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
  controller.DEFAULT_CORS_HEADERS['Access-Control-Max-Age'] = '600';
  controller.getCorsHeaders = (headers: Headers) => {
    const origin = headers.get('origin');
    return {
      ...SECURITY_HEADERS,
      Vary: 'Origin',
      // The SDK sends requests with credentials; the server sets no cookies, and only exact
      // allowlisted origins are ever echoed back.
      ...(origin !== null && config.allowedOrigins.has(origin)
        ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' }
        : {}),
    };
  };
  controller.exposedMethods = ['joinOrCreate'];
  controller.standardHttpStatus = true;
}

/** Builds (but does not start) the game server. */
export function createGameServer(options: GameServerOptions): Server {
  const { config, content, logger } = options;
  configureMatchmaking(config);
  const limiter = new ConnectionLimiter(NET.MAX_CONNECTIONS_PER_IP);
  const joinLimiter = new RateLimiter(
    options.joinLimit?.burst ?? JOIN_BURST,
    options.joinLimit?.perMinute ?? JOINS_PER_MINUTE,
  );
  const AreaRoom = areaRoomWith({
    config,
    content,
    logger,
    limiter,
    joinLimiter,
    ...(options.now ? { now: options.now } : {}),
  });

  return defineServer({
    greet: false,
    logger: frameworkLogger(logger),
    gracefullyShutdown: options.handleSignals ?? true,
    transport: new WebSocketTransport({
      server: createHttpServer(config),
      maxPayload: NET.MAX_PAYLOAD_BYTES,
      // Refuse WebSockets from other websites before the handshake completes.
      beforeUpgrade: (request) => {
        if (!isOriginAllowed(config, request.headers.get('origin'))) {
          return new Response(null, { status: 403 });
        }
        return undefined;
      },
    }),
    rooms: {
      // Private party rooms: the same area with a code gets its own instance.
      [AREA_ROOM]: defineRoom(AreaRoom).filterBy(['areaId', 'room']),
    },
    routes: createRouter({
      health: createEndpoint('/health', { method: 'GET' }, () =>
        Promise.resolve({ ok: true, areas: content.ids.length }),
      ),
    }),
    express: (app) => {
      app.disable('x-powered-by');
      const { clientDir } = config;
      if (clientDir !== null) {
        // The game itself, from the same origin as the API (one service to deploy).
        const page = Object.entries(clientPageHeaders(config));
        app.use(
          express.static(clientDir, {
            index: 'index.html',
            dotfiles: 'ignore',
            redirect: false,
            setHeaders: (res, file) => {
              for (const [name, value] of page) res.setHeader(name, value);
              // Hashed bundles never change; everything else is revalidated.
              const hashed = /[\\/]assets[\\/][^\\/]+-[A-Za-z0-9_-]{8,}\.(?:js|css)$/.test(file);
              res.setHeader(
                'Cache-Control',
                hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
              );
            },
          }),
        );
      }
      app.use((_req, res, next) => {
        for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
        next();
      });
    },
  });
}
