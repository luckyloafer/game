import { defineConfig, loadEnv } from 'vite';

/** The game server's origins for connect-src: HTTP(S) for matchmaking, WS(S) for play. */
function gameServerSources(configured: string | undefined): string {
  // Served by the game server itself: 'self' already covers it (the server sends its own CSP).
  if (configured === 'same-origin') return '';
  const url = new URL(configured && configured !== '' ? configured : 'http://localhost:2567');
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('VITE_GAME_SERVER_URL must be an http(s) URL');
  }
  const ws = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return ` ${url.origin} ${ws}//${url.host}`;
}

/**
 * Security headers. Production hosting (CDN / reverse proxy) must send the same headers —
 * see docs/SECURITY.md. `preview` mirrors production; `dev` relaxes only what HMR needs.
 */
const commonHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(self), geolocation=(), payment=(), usb=()',
};

const csp = (extra: { style?: string; connect?: string } = {}) =>
  [
    "default-src 'self'",
    "script-src 'self'",
    `style-src 'self'${extra.style ?? ''}`,
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${extra.connect ?? ''}`,
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

export default defineConfig(({ mode }) => {
  const gameServer = gameServerSources(loadEnv(mode, process.cwd(), 'VITE_').VITE_GAME_SERVER_URL);
  return {
    server: {
      host: 'localhost',
      port: 5173,
      strictPort: true,
      headers: {
        ...commonHeaders,
        // Vite injects CSS via <style> tags and uses a WebSocket for HMR during development only.
        'Content-Security-Policy': csp({
          style: " 'unsafe-inline'",
          connect: ` ws://localhost:5173${gameServer}`,
        }),
      },
    },
    preview: {
      host: 'localhost',
      port: 4173,
      strictPort: true,
      headers: { ...commonHeaders, 'Content-Security-Policy': csp({ connect: gameServer }) },
    },
    build: {
      target: 'es2022',
      sourcemap: false,
      assetsInlineLimit: 0,
      // Phaser alone is ~1.6 MB minified; it lives in its own long-cached chunk. three.js (3D
      // buildings) is loaded lazily when a map with buildings opens.
      chunkSizeWarningLimit: 1800,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'phaser', test: /node_modules[\\/]phaser[\\/]/, priority: 10 },
              { name: 'three', test: /node_modules[\\/]three[\\/]/, priority: 10 },
            ],
          },
        },
      },
    },
  };
});
