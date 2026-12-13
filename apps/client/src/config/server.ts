/**
 * Address of the game server, set with VITE_GAME_SERVER_URL at build time:
 * - an http(s) URL, e.g. https://game.example.com (add it to the page's CSP connect-src);
 * - `same-origin` when the game server also serves this page (the Render setup);
 * - unset: local development, http://localhost:2567.
 */
function resolveServerUrl(): string {
  const configured: unknown = import.meta.env.VITE_GAME_SERVER_URL;
  const value = typeof configured === 'string' && configured !== '' ? configured : null;
  const fallback = 'http://localhost:2567';
  if (value === null) return fallback;
  if (value === 'same-origin') return window.location.origin;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('protocol');
    return url.origin;
  } catch {
    console.error('VITE_GAME_SERVER_URL is not a valid http(s) URL; using the default');
    return fallback;
  }
}

export const GAME_SERVER_URL = resolveServerUrl();
