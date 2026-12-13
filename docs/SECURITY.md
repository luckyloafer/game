# Security

## Reporting a vulnerability

Please do not open public issues for security problems. Contact the maintainers privately with
steps to reproduce; we aim to acknowledge reports within 72 hours.

## What is in place

### Client / web

- **Content Security Policy** with no `unsafe-inline` or `unsafe-eval` for scripts in
  production (`vite preview` serves the production policy; dev relaxes only what HMR needs).
- **Security headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` +
  `frame-ancestors 'none'` (clickjacking), `Referrer-Policy`, `Cross-Origin-Opener-Policy`,
  and a restrictive `Permissions-Policy` (camera/mic/geolocation disabled until needed).
- **No HTML injection:** all in-game text (signs, later chat) is rendered by Phaser to canvas;
  nothing is written with `innerHTML`. ESLint forbids `eval`, `new Function` and implied eval.
- **No secrets in the client.** Anything shipped to the browser is public. API keys and tokens
  must be issued by the server (e.g. short-lived LiveKit tokens in Phase 5).
- **Source maps disabled** in production builds.

### Data validation

- Map files are parsed with strict Zod schemas, size caps (`MAP_MAX_TILES_PER_SIDE`), GID
  range checks, unique object ids and per-kind property validation (`parseWorldMap`).
- The area manifest is schema-validated; area ids must be lowercase slugs and map URLs are
  derived from them, so neither the manifest nor a `?area=` deep link can cause path traversal
  or load an arbitrary URL. Unknown deep-link ids fall back to the area picker.
- Game rules re-validate every interaction (existence, state, range) instead of trusting the
  caller — the same code becomes the server's authority in Phase 2.
- Teleport destinations are never trusted: the authority's `resolveTeleport` snaps them to a
  reachable, unblocked tile within a bounded search radius, with a 1 s cooldown.

### Game server (apps/server)

- **Authoritative.** Clients only send intents; the server never accepts a client's position,
  inventory or door state. Movement is re-simulated from input frames with the shared
  movement code and **charged against real time** (`budgetMs`, at most 500 ms banked), so a
  modified client cannot move faster than the walk speed, replay frames (sequence numbers must
  increase) or claim long frames (≤ 100 ms each, ≤ 32 per batch). Interactions, conversations
  and teleports are range-, line-of-sight-, state- and cooldown-checked by `WorldSimulation`.
- **Validation.** Every client message is validated with a strict Zod schema
  (`shared/net/protocol.ts`) before its handler runs; unknown message types or invalid
  payloads disconnect the client (close code 4002). Join options are validated twice: at
  matchmaking (static `onAuth`, before a seat is reserved) and on the WebSocket join. Display
  names are NFKC-normalised, 2–16 characters of letters/digits/marks with single spaces and
  `_ . ' -` (no control, bidi or zero-width characters), and are only ever drawn as canvas text.
  Area ids are slugs checked against the loaded areas; nothing a client sends becomes a path.
- **Limits.** WebSocket frames ≤ 4 KiB; ≤ 40 messages/s per client (exceeding disconnects);
  ≤ 8 simultaneous connections per IP; ≤ 12 join attempts in a burst then 20/min per IP; ≤ 64
  players per room; map files ≤ 32 MB, read only from the configured content directory;
  HTTP header/request timeouts.
- **Origins and CORS.** Browser origins are an exact allowlist (`ALLOWED_ORIGINS`, https
  required in production; startup fails without it). WebSocket upgrades from other origins are
  refused before the handshake (`beforeUpgrade`), and `onAuth` checks again. Colyseus's
  permissive CORS defaults (`*` with credentials) are removed: only allowlisted origins are
  echoed back. Only `joinOrCreate` is exposed — clients cannot create rooms with arbitrary
  options or join by id.
- **Client IPs.** Colyseus trusts `X-Forwarded-For`/`X-Real-IP` blindly; unless
  `TRUST_PROXY=true` (only behind a proxy that overwrites them) the server strips those
  headers before anything reads them, so the per-IP limits use the real socket address. Behind
  an edge that sets an unforgeable single-address header (`CLIENT_IP_HEADER`, e.g.
  `cf-connecting-ip` on Render, where `X-Forwarded-For` keeps client-supplied values), that
  header (validated as an IP address) is used instead.
- **Serving the game.** With `CLIENT_DIR` the server also serves the client build with the
  production CSP (`connect-src` limited to its own origin and WebSocket), HSTS, `nosniff`,
  frame denial and immutable caching for hashed bundles only; dotfiles are never served.
- **HTTP headers** on every response: `nosniff`, `X-Frame-Options: DENY`,
  `Content-Security-Policy: default-src 'none'`, `Referrer-Policy: no-referrer`,
  `Cache-Control: no-store`; `X-Powered-By` removed.
- **Configuration** comes from environment variables validated with Zod at startup
  (`config.ts`); no secrets are needed yet, and `.env` files are git-ignored
  (`apps/server/.env.example` documents them).
- **Logging** is structured JSON without player names, IPs or message contents; framework
  errors caused by bad client input are logged as one-line warnings without stack traces, so
  clients can't flood the logs.
- **Client-side checks of server data.** The browser validates every server message too
  (people's looks and roles, text lengths, item ids), so a broken or compromised server can't
  push out-of-range data into the renderer. The client's CSP `connect-src` lists only its own
  origin and the configured game server.

### Chat and voice

- **Text chat** is normalised on the server (one line, control and bidi characters stripped,
  ≤ 200 characters, whole-word blocklist masking extendable with `CHAT_BLOCKLIST`),
  rate-limited per player (5 at once, then 30 a minute), de-duplicated (the same line within
  15 s is dropped) and delivered **only to players within 12 tiles** of the speaker. Lines are
  rendered as canvas text and DOM `textContent` — never HTML — and the client validates every
  chat message again. Players can mute anyone (chat and voice) by clicking their name. Message
  contents are never logged.
- **Voice chat** is opt-in: the microphone is opened only after the player presses V / the
  Voice button and the browser's permission prompt (`Permissions-Policy: microphone=(self)`;
  camera stays disabled). Audio flows peer-to-peer (WebRTC, encrypted with DTLS-SRTP); the
  server only relays connection set-up between two players who **both** have voice on and are
  within range, rate-limited per player. Session descriptions must be **audio-only** — any
  attempt to negotiate video or a data channel disconnects the sender — and are size-capped
  (10 KB). Each client also checks distance itself: it only accepts calls from nearby
  players, fades voices with distance and hangs up when either side walks away, at most six
  connections at a time.
- **IP addresses:** a direct connection lets two talking players see each other's IP address.
  Operators can configure a TURN relay and `VOICE_RELAY_ONLY=true` to prevent this (all audio
  through the relay). TURN credentials belong in the host's environment, never in the
  repository.

### Map editor

- **Imported files are untrusted:** size-capped (16 MB) before reading, parsed as JSON only,
  then loaded through `MapDocument.fromTiled`, i.e. the game's full validators plus a check that
  the map uses the game's own tileset. Nothing from a file is ever used as a URL or path.
- **Saved maps are untrusted too:** IndexedDB is origin-scoped but can be edited with dev tools,
  so metadata is schema-validated on every read and map data is validated again before it is
  edited or played. Map ids are random UUIDs (never derived from names) and validated by pattern.
- **User text is sanitised:** map names, place names and sign text have control characters and
  Unicode bidi overrides stripped and lengths capped (`text/sanitize.ts`). Forms are built with
  DOM APIs (`textContent`, `value`) — never `innerHTML` — in a native modal `<dialog>`; inputs
  carry `maxlength`, and game shortcuts are disabled while a dialog is open.
- **Bounded resources:** new maps ≤ 256 tiles per side (files ≤ 512), ≤ 5 000 objects/roads,
  ≤ 200 points per road, ≤ 50 saved maps, undo history ≤ 200 steps / 4 M cells.
- **Downloads** are generated `Blob`s with a slugified file name; the object URL is revoked
  afterwards. No CSP change was needed (no inline scripts or styles; forms are styled by the
  bundled stylesheet).
- **Licensing:** maps copied from OpenStreetMap areas keep the ODbL attribution in their map
  properties and display it while played.

### Settings

- Day/night and Christmas preferences and the display name in localStorage are untrusted: they
  are validated on load (the name with the server's own rules) and anything malformed falls
  back to the defaults. Storage failures are ignored.

### People (NPCs)

- People in map files are validated like everything else: known role and behaviour only, look
  index in range, radius 1–40, names ≤ 40 characters with control/bidi characters stripped, at
  most 3 000 per map. Names and dialogue are drawn on the canvas, never as HTML.
- The simulation is bounded per frame (only people near the player, a fixed number of path
  searches, capped A\* expansions and region sizes), so a hostile map can't stall the game.

### OpenStreetMap importer (offline tool)

- Overpass responses are treated as untrusted: size-capped (64 MB), request timeouts,
  Zod-validated, element count capped, and Overpass error remarks rejected.
- Names from OSM are sanitised (control characters and Unicode bidi overrides that can spoof
  text are stripped, whitespace collapsed, length capped) before they become in-game signs.
- Generated maps are validated with the game's parser before being written; a bad import can
  never ship.
- The importer runs only on developer machines/CI, caches downloads to respect the Overpass
  usage policy, and identifies itself with a descriptive User-Agent.

### Supply chain

- Exact dependency versions (`save-exact`) and a committed `package-lock.json`.
- CI installs with `npm ci --ignore-scripts`, runs `npm audit` for runtime dependencies, and
  uses least-privilege `permissions: contents: read`.
- GitHub Actions are pinned to full commit SHAs; Dependabot keeps npm and Actions updated.
- `engine-strict` enforces supported Node versions.

## Production hosting checklist

Serve `apps/client/dist` over **HTTPS only** and send these headers (example for nginx). Run the\ngame server behind the same TLS proxy (players connect with `wss://`), with\n`NODE_ENV=production` and `ALLOWED_ORIGINS` set to the site's origin:

```nginx
add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://YOUR_GAME_SERVER wss://YOUR_GAME_SERVER; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=()" always;
```

Hashed files under `/assets/*.js|css` can be cached immutably; `index.html` must not be.

## Planned controls by phase

| Phase            | Control                                                                                                                                                                                                                       |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 – Multiplayer  | ✅ in place (see _Game server_ above). Chat and voice ✅ (above). Still to come: reporting tools; custom maps uploaded to a server re-validated there with the same shared `MapDocument`/`parseWorldMap` code and size limits |
| 3 – Accounts     | Argon2id password hashing or OAuth/OIDC; HttpOnly + Secure + SameSite cookies or short-lived JWTs with rotation; parameterised SQL only; secrets via environment/secret manager (`.env` never committed); login rate limiting |
| 4 – NPCs         | CPU budgets per tick; LLM dialogue (if used) behind server-side proxy with prompt-injection filtering, rate limits and cost caps                                                                                              |
| 5 – Voice        | LiveKit tokens minted server-side, short TTL, room-scoped grants; `microphone=(self)` permission only then; mute/block/report                                                                                                 |
| 6+ – Scale & ops | TLS everywhere, DDoS protection at the edge, structured audit logs, moderation tooling, regular dependency and container scanning                                                                                             |
