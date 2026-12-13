import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IceServerConfig, VoiceConfig } from '@lifesim/shared';
import { z } from 'zod';

const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Map files and the area manifest are shared with the client build (apps/client/public). */
const DEFAULT_CONTENT_DIR = fileURLToPath(new URL('../../client/public', import.meta.url));
const DEV_ORIGINS = 'http://localhost:5173,http://localhost:4173';

const originSchema = z
  .string()
  .trim()
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === 'https:' || url.protocol === 'http:') &&
        url.origin === value &&
        url.username === ''
      );
    } catch {
      return false;
    }
  }, 'must be a bare origin such as https://play.example.com');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().trim().min(1).default('localhost'),
    PORT: z.coerce.number().int().min(1).max(65535).default(2567),
    /** Comma-separated browser origins allowed to connect (exact match). */
    ALLOWED_ORIGINS: z.string().optional(),
    /** Only behind a reverse proxy that overwrites X-Forwarded-For / X-Real-IP. */
    TRUST_PROXY: z.enum(['true', 'false']).default('false'),
    /**
     * A single-address header the edge proxy sets and clients cannot forge (e.g.
     * cf-connecting-ip on Render / Cloudflare). Takes precedence over TRUST_PROXY.
     */
    CLIENT_IP_HEADER: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]{1,64}$/)
      .optional(),
    /** Built game client (apps/client/dist) to serve from this server, if any. */
    CLIENT_DIR: z.string().trim().min(1).optional(),
    /** Area maps; defaults to CLIENT_DIR when serving the client, else apps/client/public. */
    CONTENT_DIR: z.string().trim().min(1).optional(),
    /** Set by Render: the service's public https URL, used as the default allowed origin. */
    RENDER_EXTERNAL_URL: z.string().trim().optional(),
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    /** Extra words masked in chat (comma-separated), on top of the built-in list. */
    CHAT_BLOCKLIST: z.string().max(10_000).optional(),
    /** STUN servers for voice chat (comma-separated stun: URLs; empty for none). */
    STUN_URLS: z.string().default('stun:stun.l.google.com:19302'),
    /** Optional TURN relay for voice (comma-separated turn:/turns: URLs) and its login. */
    TURN_URLS: z.string().optional(),
    TURN_USERNAME: z.string().max(128).optional(),
    TURN_CREDENTIAL: z.string().max(256).optional(),
    /** Route all voice through TURN, so players never learn each other's IP addresses. */
    VOICE_RELAY_ONLY: z.enum(['true', 'false']).default('false'),
  })
  .transform((env, ctx) => {
    // On Render the game is served from the service's own URL, so that is the default origin.
    const renderOrigin = env.RENDER_EXTERNAL_URL
      ? URL.parse(env.RENDER_EXTERNAL_URL)?.origin
      : undefined;
    const allowed = env.ALLOWED_ORIGINS ?? renderOrigin;
    if (env.NODE_ENV === 'production' && allowed === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOWED_ORIGINS'],
        message: 'required in production',
      });
      return z.NEVER;
    }
    const raw = (allowed ?? DEV_ORIGINS).split(',').filter((o) => o.trim() !== '');
    const origins = z.array(originSchema).min(1).safeParse(raw);
    if (!origins.success) {
      ctx.addIssue({ code: 'custom', path: ['ALLOWED_ORIGINS'], message: origins.error.message });
      return z.NEVER;
    }
    const isLocal = (o: string) =>
      ['localhost', '127.0.0.1', '[::1]'].includes(new URL(o).hostname);
    if (
      env.NODE_ENV === 'production' &&
      origins.data.some((o) => o.startsWith('http:') && !isLocal(o))
    ) {
      ctx.addIssue({ code: 'custom', path: ['ALLOWED_ORIGINS'], message: 'must use https' });
      return z.NEVER;
    }
    const urls = (list: string | undefined, scheme: RegExp, name: string) => {
      const items = (list ?? '')
        .split(',')
        .map((u) => u.trim())
        .filter((u) => u !== '');
      const bad = items.find((u) => !scheme.test(u) || u.length > 200 || /\s/.test(u));
      if (bad !== undefined)
        ctx.addIssue({ code: 'custom', path: [name], message: `invalid URL ${bad}` });
      return items.slice(0, 4);
    };
    const stun = urls(env.STUN_URLS, /^stuns?:/, 'STUN_URLS');
    const turn = urls(env.TURN_URLS, /^turns?:/, 'TURN_URLS');
    const relayOnly = env.VOICE_RELAY_ONLY === 'true';
    if (relayOnly && turn.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['VOICE_RELAY_ONLY'], message: 'needs TURN_URLS' });
    }
    if (turn.length > 0 && (!env.TURN_USERNAME || !env.TURN_CREDENTIAL)) {
      ctx.addIssue({
        code: 'custom',
        path: ['TURN_URLS'],
        message: 'needs TURN_USERNAME and TURN_CREDENTIAL',
      });
    }
    const iceServers: IceServerConfig[] = [
      ...(stun.length > 0 ? [{ urls: stun }] : []),
      ...(turn.length > 0 && env.TURN_USERNAME && env.TURN_CREDENTIAL
        ? [{ urls: turn, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL }]
        : []),
    ];
    return {
      env: env.NODE_ENV,
      chatBlocklist: (env.CHAT_BLOCKLIST ?? '')
        .split(',')
        .map((w) => w.trim())
        .filter((w) => w !== ''),
      voice: { iceServers, relayOnly } satisfies VoiceConfig,
      host: env.HOST,
      port: env.PORT,
      allowedOrigins: new Set(origins.data),
      trustProxy: env.TRUST_PROXY === 'true',
      clientIpHeader: env.CLIENT_IP_HEADER ?? null,
      clientDir: env.CLIENT_DIR ? path.resolve(env.CLIENT_DIR) : null,
      contentDir: path.resolve(env.CONTENT_DIR ?? env.CLIENT_DIR ?? DEFAULT_CONTENT_DIR),
      logLevel: env.LOG_LEVEL,
    };
  });

export type ServerConfig = z.output<typeof envSchema>;

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Reads and validates configuration from environment variables; fails fast on bad values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(`Invalid server configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
