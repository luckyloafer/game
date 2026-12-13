import http from 'node:http';
import { isIP } from 'node:net';
import type { ServerConfig } from '../config';

/** Headers Colyseus reads the client IP from, in preference to the socket address. */
const PROXY_IP_HEADERS = ['x-real-ip', 'x-forwarded-for', 'x-client-ip'] as const;

/** Headers added to every HTTP response (the API only serves JSON). */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-site',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
};

/**
 * HTTP server for the game. Client-supplied proxy headers are removed before anything reads
 * them, so the per-IP limits can't be dodged with a fake X-Forwarded-For. Behind an edge proxy
 * that sets a header clients can't forge (CLIENT_IP_HEADER, e.g. cf-connecting-ip), its value
 * becomes the client address; with TRUST_PROXY the proxy headers are left as they are.
 */
export function createHttpServer(
  config: Pick<ServerConfig, 'trustProxy' | 'clientIpHeader'>,
): http.Server {
  const server = http.createServer();
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.maxHeadersCount = 64;
  const { clientIpHeader } = config;
  if (clientIpHeader !== null || !config.trustProxy) {
    // Wrap emit (rather than adding a listener) so this runs before every other listener,
    // including ones the framework prepends later.
    const emit = server.emit.bind(server) as (event: string, ...args: unknown[]) => boolean;
    server.emit = ((event: string, ...args: unknown[]) => {
      const req = args[0];
      if ((event === 'request' || event === 'upgrade') && req instanceof http.IncomingMessage) {
        const forwarded = clientIpHeader === null ? undefined : req.headers[clientIpHeader];
        for (const name of PROXY_IP_HEADERS) Reflect.deleteProperty(req.headers, name);
        if (typeof forwarded === 'string' && isIP(forwarded.trim()) !== 0) {
          req.headers['x-real-ip'] = forwarded.trim();
        }
      }
      return emit(event, ...args);
    }) as typeof server.emit;
  }
  return server;
}

/**
 * Headers for the game page and its files when this server hosts the client (same policy as
 * `vite preview`): scripts, styles and assets from this origin only; network access to this
 * origin and its WebSocket twin.
 */
export function clientPageHeaders(
  config: Pick<ServerConfig, 'allowedOrigins' | 'env'>,
): Readonly<Record<string, string>> {
  const sockets = [...config.allowedOrigins].map((o) => {
    const url = new URL(o);
    return `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}`;
  });
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${sockets.join(' ')}`,
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  return {
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(self), geolocation=(), payment=(), usb=()',
    ...(config.env === 'production'
      ? { 'Strict-Transport-Security': 'max-age=63072000; includeSubDomains' }
      : {}),
  };
}

/**
 * Browsers always send Origin with WebSocket and CORS requests, so an allowlist stops other
 * websites from opening game sessions. Non-browser clients (tests, tools) send none; they are
 * only accepted outside production.
 */
export function isOriginAllowed(
  config: Pick<ServerConfig, 'allowedOrigins' | 'env'>,
  origin: string | null,
): boolean {
  if (origin === null) return config.env !== 'production';
  return config.allowedOrigins.has(origin);
}

/** Counts live connections per IP address. */
export class ConnectionLimiter {
  private readonly counts = new Map<string, number>();

  constructor(private readonly maxPerIp: number) {}

  canAcquire(ip: string): boolean {
    return (this.counts.get(ip) ?? 0) < this.maxPerIp;
  }

  acquire(ip: string): void {
    this.counts.set(ip, (this.counts.get(ip) ?? 0) + 1);
  }

  release(ip: string): void {
    const n = (this.counts.get(ip) ?? 0) - 1;
    if (n > 0) this.counts.set(ip, n);
    else this.counts.delete(ip);
  }
}

/**
 * Token bucket per key (an IP address): `capacity` actions at once, refilled at `perMinute`.
 * Idle keys are forgotten so the map can't grow without bound.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    private readonly capacity: number,
    private readonly perMinute: number,
    private readonly maxKeys = 100_000,
  ) {}

  /** Takes one token; false when the key is over its limit. */
  take(key: string, nowMs: number): boolean {
    const refill = this.perMinute / 60_000;
    const bucket = this.buckets.get(key);
    const tokens = bucket
      ? Math.min(this.capacity, bucket.tokens + (nowMs - bucket.at) * refill)
      : this.capacity;
    if (tokens < 1) {
      // Only a known key can be out of tokens (new keys start full).
      if (bucket) {
        bucket.tokens = tokens;
        bucket.at = nowMs;
      }
      return false;
    }
    if (!bucket && this.buckets.size >= this.maxKeys) this.prune(nowMs);
    this.buckets.set(key, { tokens: tokens - 1, at: nowMs });
    return true;
  }

  /** Drops buckets that have refilled completely (they behave like new keys). */
  private prune(nowMs: number): void {
    const full = this.capacity / (this.perMinute / 60_000);
    for (const [key, b] of this.buckets) if (nowMs - b.at >= full) this.buckets.delete(key);
    // Still full of active keys (an attack): start over rather than use unbounded memory.
    if (this.buckets.size >= this.maxKeys) this.buckets.clear();
  }
}
