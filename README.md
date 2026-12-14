# LifeSim

A 3D multiplayer life-simulation game for the browser: roam a living town — or a real-world
location — interact with the world, talk to other players and meet NPCs.

| Layer            | Technology                                | Status       |
| ---------------- | ----------------------------------------- | ------------ |
| Game client      | Phaser 4 + three.js + TypeScript + Vite   | ✅ Phase 1   |
| Shared rules     | TypeScript + Zod (engine-agnostic)        | ✅ Phase 1   |
| Maps             | Tiled (JSON)                              | ✅ Phase 1   |
| Real-world areas | OpenStreetMap → Tiled importer            | ✅ Phase 1.5 |
| Map editor       | In-game editor, IndexedDB library         | ✅ Phase 1.6 |
| Game server      | Colyseus 0.18 (authoritative), Node.js    | ✅ Phase 2   |
| Persistence      | PostgreSQL + Redis                        | Phase 3      |
| People (NPCs)    | Shared simulation: roles, A\* pathfinding | ✅ Phase 1.7 |
| NPC schedules    | Server-side day/night routines            | Phase 4      |
| Voice chat       | LiveKit (WebRTC, proximity)               | Phase 5      |

## Getting started

Requirements: Node.js ≥ 22.12 (see `.nvmrc`), npm ≥ 10.

```bash
npm install
npm run dev:server   # game server on http://localhost:2567 (terminal 1)
npm run dev          # game client on http://localhost:5173 (terminal 2)
```

Pick an area on the start screen, or deep-link one: `http://localhost:5173/?area=dlf-cyber-city`.
Before you join an area you're asked for your **name** and **gender** (prefilled with your
last choice); the gender picks your character's look, and others see your name above your head.
Open the game in a second browser (or a private window) to see another player walk around.

**Online and offline.** The built-in areas are played **online**: the game server owns the
world (movement, doors, items, inventories, people, the clock) and every player in an area
shares it. If no server is reachable the area opens **offline** in your browser instead (the
HUD says _Offline_). Maps made in the map editor are always played offline. A dropped
connection reconnects automatically within 20 s.

The screen stays clear while you play: only the **minimap** (top-right) with a **⚙ Settings**,
a small **⟲ Camera** and a **🛵 Ride** button under it, the **💬 Chat** button and recent chat
(top-left) and, on touch screens, the move and throw sticks are always shown. Everything else —
your name, status and items, zoom, the full-screen map, the player list, time of
day, Christmas, voice, leaving the area and the keyboard shortcuts — is in the Settings panel
(click outside it, × or Esc to close). Prompts, dialogs and messages appear only when needed.

**Camera.** The camera is a third-person view: low behind your character. Walking forwards
swings it round behind you (pushing forward-left or forward-right steers gently round a
corner); stepping sideways or backwards doesn't move it, so you can turn and walk any way you
like. You walk in any direction, not just 8: the stick's exact angle (or the keys, turned by the
camera's angle) is used. Drag the world (or press Z / C) to
look around yourself — the camera then stays where you put it and stops following; the
**⟲ Camera** button (yellow while you're looking around) or `0` puts it back behind you.

Controls:

| Key / input                     | Action                                                            |
| ------------------------------- | ----------------------------------------------------------------- |
| WASD / arrow keys               | Move (forward is away from the camera)                            |
| E / Space (or click the prompt) | Interact (talk to people, read signs, open doors, pick up items)  |
| F (hold) + mouse                | Aim an apple at the mouse (arrow), release F to throw             |
| Right-click or Esc while aiming | Cancel the throw                                                  |
| Drag with the mouse / finger    | Look around: turn and tilt the camera; it stops following you     |
| Z / C                           | Turn the camera left / right                                      |
| `0` or **⟲ Camera**             | Camera back behind you (following again); `0` also resets zoom    |
| Enter or `/` (or **💬 Chat**)   | Chat to players near you, or privately to anyone (Esc cancels)    |
| V (or **Voice** in Settings)    | Voice chat on/off: talk to players near you with your microphone  |
| Mouse wheel, `+` / `−`          | Zoom in / out (25 %–400 %) (also in Settings)                     |
| Click the minimap               | Teleport to that spot                                             |
| T (or **Map** in Settings)      | Full-screen map (see below); T/Esc close                          |
| P (or **Players** in Settings)  | Who has joined the area — click a name to find them on the map    |
| R (or **🛵 Ride**)              | Get on / off your scooter (a passenger: hop off)                  |
| E next to a rider               | Ask them for a ride; they answer with Y / N (or Accept / Decline) |
| M                               | Back to the area picker (or the map editor / My maps)             |
| 1–8                             | Emotes (wave, laugh, love, dance, clap, namaste, follow me, cool) |
| K                               | Photo mode (share or save a snapshot)                             |
| Esc                             | Cancel a throw / close dialogs, the map, Settings                 |

Teleports snap to the nearest tile you could walk to from the spawn (never into water, walls,
closed doors or sealed buildings).

**Players and the map.** Everyone shows their name above their head (yours in gold).
**Players** (in Settings, or **P**) lists who has joined the area, you first, with how far away each
person is; the minimap shows other players as blue dots. On the full-screen map (**T**):

- drag to move around; zoom with the mouse wheel, a two-finger pinch, the **+ / −** buttons or
  the + / − keys (`0` shows the whole map again);
- every player is a dot with their name; click one (or a name in the list beside the map, or in
  the Players list) to **follow** them — the map keeps them centred while they move, until you
  drag it. **Find me** follows you;
- click anywhere else to teleport there.

**Phones and tablets:** two sticks appear automatically on touch screens (or on the first touch):

- the **move stick** (bottom-left) walks in any direction;
- the **throw stick** (bottom-right, with the apple) aims: drag it the way you want to throw — an
  arrow on the ground shows where the apple will land, further out for a harder throw, and your
  character turns that way — and let go to throw. Slide it back to the middle ("Release to
  cancel") and let go to **cancel**;
- **tap the prompt** ("Tap · Talk to Ravi…") to use, talk or open; tap a dialog to close it;
- **drag** across the world to look around (the **⟲ Camera** button puts the camera back);
- chat is the **💬 Chat** button (top-left); the scooter is **🛵 Ride**; the map, zoom
  and leaving the area are in **⚙ Settings**.

**Throwing apples.** Apples are unlimited (with a short cooldown) and fly exactly where you aim
(any direction), arcing over the crowd. The server decides who gets hit
and how hard: a soft throw makes people **flinch**, a harder one makes them **stumble** back, and
a full-power throw knocks them **over** — they drop to the ground, bounce straight back up
(about a second) and tell you what they think of it. Players react the same way (and can't
move until they're up again). Missed
apples splat on walls or the ground.

## Scooters

Everyone has a scooter: press **R** (or **🛵 Ride**) to get on — you ride about twice as fast
as you walk, steering with WASD or the move stick — and again to get off.

**Giving someone a lift.** Walk up to a player riding alone and press **E** (or tap the prompt
"Ask Asha for a ride"). The rider sees "Ravi wants a ride on your scooter" with **Accept (Y)**
and **Decline (N)**. If they accept, you sit on the back and go wherever they ride (you can
still throw apples). Press **R** (or tap "Get off") to hop off; when the rider gets off, so do
you. A hard knock — a full-power apple, or a car — throws both of you off the scooter.

## Talking to other players

- **Text chat:** the **💬 Chat** button (top-left, with the number of unread messages) or
  **Enter** (or `/`) opens the chat box. With **To: Everyone nearby**, everyone within about 12
  tiles sees it in the chat box and in a bubble above your head; if nobody is close enough,
  you're told. Pick a player in **To** (or click their name in the chat) to send a **private
  message**: only the two of you see it (in purple, "✉ Ravi → you"), wherever they are in the
  area, and they get a notice. **🔇 Mute** (next to the selected player) mutes or unmutes their
  chat and voice.
- **Voice chat:** press **V** or **Voice** in Settings and allow the microphone. **Both** players
  need voice on: you're told when someone near you has switched it on (and, when you switch it
  on, whether anyone near you has). You hear the players within about 10 tiles who have voice
  on (their name tag gets a 🎙), louder the closer they are; connections open and close by
  themselves as you walk around (up to the 6 nearest), with a "Talking with …" message when
  one opens. The Voice button shows how many people you're talking with. On phones, a voice
  that the browser won't play yet starts with your next tap.
- Voice goes directly between browsers (WebRTC); the game server only introduces nearby players
  to each other and never hears the audio. Most home networks work as is. Office networks and
  mobile data often block direct connections: you then see "Couldn't connect voice with …"
  (it keeps retrying), and the fix is a TURN relay on the server (see _Deploy to Render_).
  The microphone only works on secure pages: `https://…` or `http://localhost` (not
  `http://192.168…` addresses on your network).

## Playing with friends

The **social bar** (top-left, beside 💬 Chat) and the **Players** list (P) hold everything for
playing together:

- **📨 Invite:** shares a link to the area (and your private room) that drops your friend right
  **next to you** — through your phone's share sheet (WhatsApp, Instagram…), or on desktops by
  copying the link and opening WhatsApp. Links look like
  `…/?area=maple-town&room=K7Q2M&near=Asha`.
- **🔒 Private party room:** your own copy of the area for you and your friends (strangers can't
  wander in). The room code shows beside the bar (`Room K7Q2M`); anyone with the link or the
  code in the URL (`&room=K7Q2M`) joins. **🌐** takes you back to the public area. Switching
  rooms keeps your name and outfit.
- **😀 Emotes:** keys **1–8** or the emote picker — 👋 wave, 😂 laugh, ❤️ love, 💃 dance (your
  character dances), 👏 clap, 🙏 namaste, 👉 follow me, 😎 cool. Players near you see them over
  your head.
- **📷 Photo mode** (or **K**): a snapshot of the 3D view with your name, the area and the date,
  ready to share or save.
- **Outfits:** pick one of the characters in the join form ("Surprise me" varies by player).
- **In the Players list**, next to each player: **👍** a thumbs-up (once per visit; it shows
  on their name tag), **🎁** hand them one of your items (stand next to them), **⛔** block (mutes
  their chat, voice and emotes for you) and **⚠️** report them to the moderators (also blocks).
  Chat is filtered for abuse on the server.
- **Apple fight:** every apple you land on another player scores a point (🍎 on your name
  tag and in the Players list).
- **Street party:** for the first 5 minutes of every hour (Hyderabad time online), fireworks fill
  the sky — even by day — and everyone near you dances.
- **Your visit:** when you leave an area, a summary card (time played, metres explored, players
  met, apples and hits, rides, emotes, thumbs-ups) can be shared to bring friends in.

## Day, night and Christmas

- **Time of day:** online, the world follows the **real clock in Hyderabad** (IST): day from
  6:30 am, evening from 5:30 pm, night from 8 pm (and dusk from 5:30 am). Settings shows the
  time. Offline (editor maps), press **N** or the time button in Settings to switch between day, evening
  (warm dusk) and night. Street lights, stalls and the tree glow, windows light up (and switch off while
  you're inside that building), and a soft light follows you. At night most office workers,
  joggers and shoppers have gone home; vendors, guards and residents stay out.
- **Christmas:** online it runs **all of December** for everyone; offline press **X** or
  **Xmas** in Settings (on by default in December). Every area
  gets a celebration plaza near the start with a big decorated tree, gifts, **Santa Claus**
  (he gives you a gift), **carol singers** in Santa hats, a **plum-cake stall** (a free slice),
  and visitors taking photos. Homes hang paper **star lanterns**, facades get twinkling
  **fairy lights**, and shops and offices put small trees by their doors. People wish you a
  Merry Christmas and tell you where the tree is. The plaza is listed on the world map.
- Offline choices are remembered in this browser. Decorations are planned automatically for any
  map (including your own editor maps), deterministically, so everyone sees the same scene.

## Street festival

Every area is in festival mode all year: the streets around the start are lined with roadside
**stalls and carts** — idli-vada, dosa, chai, pani puri, bhutta, fruit, sugarcane juice, toys,
balloons, bangles, flowers and kulfi — each with a vendor shouting their wares, strings of
colourful **bunting** across the roads, wandering **revellers**, and **drummers**. In the
evening the stall bulbs glow and **fireworks** go off over the crowd. Like Christmas, the
festival is planned deterministically from the map (`packages/shared/src/festival/festival.ts`),
so every player sees the same stalls. To keep the crowd readable, a stall's name and what people
say or do (speech and activity bubbles) only appear when you are within one tile of them.

## Traffic

Cars (sedans, hatchbacks, SUVs, taxis, vans, delivery vans) and scooters with riders drive the
asphalt roads — up to 150 of them in DLF, busiest around the start — keeping to the **left**,
turning at junctions (going straight more often than turning), queuing behind each other and
stopping for people crossing (and honking: **Beep beep!**). Everyone in the area sees the same
traffic: it is simulated on the game server (in the browser offline) and synced to all players.

**Watch out:** a vehicle at speed can't stop for a player who steps in front of it. A car
knocks you **down** (about 1.5 s); a slow scooter makes you **stumble**.
You're pushed out of its way, your screen shakes, and the driver stops and honks before driving
on. You can't walk until you're back on your feet, and you're safe from another hit for a few
seconds. Vehicles that are already slow (moving off, queuing) wait and honk at you instead.
Players nearby are told when someone gets hit.

## Map editor

Click **Map Editor** on the start screen. From there you can create a blank map (10–256 tiles
per side), start from a copy of any built-in area (e.g. DLF Cyber City), import a map file, and
manage your saved maps (**Edit**, **Play**, **Download**, **Delete**).

Everything in the game can be placed — every tile in the tileset, grouped in the palette:

| Palette group | Items                                                                                                                         |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Ground        | grass, flowers, dirt, sand, paving, concrete, asphalt, water, shallow water                                                   |
| Floors        | wood, office, checker, carpet, clinic                                                                                         |
| Walls         | stone, brick, 4 plaster paints (with or without windows), white, glass, shop window, awning, fence                            |
| Facades       | upper floors: glass, white grid, brick, 4 plaster paints; 3 shop signboards                                                   |
| Furniture     | tables, beds, bunk beds, sofa, shelves, counter, desks, stove, gym rack, plant                                                |
| Nature        | 5 tree species (trunk + canopy), bushes, bougainvillea, potted tree, canopy                                                   |
| Street        | tea / fruit / vegetable / juice stalls, food carts, street light, benches, bin, post box, scooter, auto, ATM, fuel pump, cars |
| Roofs         | 4 styles (edges join up) + water tank, AC unit, vent, panel, solar, clothes line                                              |
| Roads         | main road, street, footpath, dirt track (smooth vector roads)                                                                 |
| Objects       | player start, doors (with place type + name), readable signs, apples, coins                                                   |
| People        | 23 jobs (resident, software engineer, shopkeeper, vendor, cook, guard…) with name, look, workplace                            |

| Tool / key                          | Action                                                                             |
| ----------------------------------- | ---------------------------------------------------------------------------------- |
| Paint (B)                           | Click/drag to place; brush size 1/3/5 (`[` / `]`) for tiles and roofs              |
| Rect (R)                            | Drag a rectangle to fill it (stamps such as trees and cars are tiled)              |
| Fill (F)                            | Flood-fill a connected area                                                        |
| Erase (E)                           | Remove the top item (objects, then canopies/roofs/props); whole stamps go together |
| Sample (I)                          | Pick the tile under the cursor into the palette                                    |
| Select (V)                          | Click doors/signs/items/roads to edit or delete; drag objects to move them         |
| Roads                               | Click points; double-click, Enter or right-click to finish; Backspace, Esc         |
| G / H                               | Toggle grid / cycle roofs on → faded → off (to edit interiors)                     |
| Wheel, `+`/`−`/`0`                  | Zoom around the cursor (12.5 %–400 %)                                              |
| Right/middle drag, WASD, Space+drag | Pan                                                                                |
| Ctrl+Z / Ctrl+Y                     | Undo / redo (200 steps; a whole drag is one step)                                  |
| Ctrl+S, P                           | Save; play-test the current map (M in game returns to the editor)                  |

Maps are saved **in this browser** (IndexedDB) — use **Download** to keep a file or share it.
Downloaded maps are standard Tiled JSON: open them in [Tiled](https://www.mapeditor.org/), or
import them back. Maps copied from an OpenStreetMap area keep the OSM attribution, which is shown
while playing them.

## Scripts

| Command                           | What it does                                                            |
| --------------------------------- | ----------------------------------------------------------------------- |
| `npm run dev`                     | Start the client dev server with HMR                                    |
| `npm run dev:server`              | Start the game server (restarts on changes)                             |
| `npm run start:server`            | Run the built game server (`apps/server/dist`; reads `.env`)            |
| `npm run build`                   | Type-check and build every workspace                                    |
| `npm run preview`                 | Serve the production build locally (production CSP headers)             |
| `npm run check`                   | Everything CI runs: format, lint, typecheck, test, build                |
| `npm test`                        | Run unit tests (Vitest)                                                 |
| `npm run lint`                    | ESLint (type-aware, strict, zero warnings)                              |
| `npm run assets:generate`         | Rebuild art and 3D models from the Kenney packs, and the Maple Town map |
| `npm run map:import -- <area-id>` | Import a real-world area from OpenStreetMap (`--list`, `--refresh`)     |
| `npm run audit:prod`              | Fail on high/critical vulnerabilities in runtime deps                   |

## Project structure

```
.
├── apps/
│   ├── server/                  # Authoritative game server (Colyseus, Node.js)
│   │   └── src/
│   │       ├── content/         # Loads + validates the area maps at startup
│   │       ├── rooms/           # AreaRoom (one per area) + synchronised state schema
│   │       ├── security/        # Origin allowlist, proxy-header stripping, per-IP limits
│   │       ├── app.ts           # Server assembly (transport, CORS, routes, rooms)
│   │       ├── config.ts        # Environment variables, validated at startup
│   │       └── main.ts          # Entry point
│   └── client/                  # Phaser game (browser)
│       ├── public/assets/       # Static assets served as-is
│       │   ├── maps/            # areas.json (area list) + one Tiled map per area
│       │   └── models/          # Kenney 3D city-kit models (GLB) + catalog.json (generated)
│       └── src/
│           ├── city3d/          # 3D buildings: layout, camera, three.js renderer, Phaser layer
│           ├── config/          # Game config, asset keys, scene keys, depth layers
│           ├── core/            # Typed event bus, services, area registry, viewport
│           ├── editor/          # Map editor session state + forms
│           ├── entities/        # Game objects (Player, animations)
│           ├── net/             # World sessions (online / offline), input prediction
│           ├── scenes/          # Preload → AreaSelect → World (+ UI), MapLibrary → Editor (+ UI)
│           ├── storage/         # Saved maps (IndexedDB) + file download/import
│           ├── systems/         # Input, rendering of people, players, doors, lighting
│           └── ui/              # HUD widgets (dialog box, theme), dom/ modal forms
├── packages/
│   └── shared/                  # Pure game rules shared by client AND server
│       └── src/
│           ├── constants/       # Tile size, speeds, ranges, limits
│           ├── editor/          # Editable map model (undo/redo), palette catalog, saved-map schema
│           ├── interaction/     # Interactables + authoritative WorldInteractions
│           ├── items/           # Item catalogue + Inventory
│           ├── math/            # Vector helpers
│           ├── movement/        # Deterministic movement + tile collision
│           ├── net/             # Client↔server protocol: message schemas, limits, state shape
│           ├── npc/             # People: roles, looks, pathfinding, simulation, dialogue
│           ├── sim/             # WorldSimulation: the authoritative world (server + offline)
│           ├── text/            # Sanitising untrusted text
│           └── world/           # Map parsing/validation + Tiled writer, tileset ids, areas
├── tools/                       # Content pipeline (Node, not shipped to players)
│   ├── vendor/kenney/           # Kenney CC0 source packs (tiles, characters, UI, font, 3D city kits) + licences
│   └── src/
│       ├── assets/              # Builds tileset/sprites/UI/3D models from Kenney art + Maple Town map
│       ├── osm/                 # OpenStreetMap importer
│       └── tiled/               # Area manifest writer (+ re-exports of the shared Tiled writer)
├── docs/                        # Architecture and security docs
└── .github/                     # CI workflow + Dependabot
```

The server and the client both import `@lifesim/shared`, so movement, collision, interaction
and people rules are **the exact same code** on both sides.

## Deploy to Render

`render.yaml` is a [Render Blueprint](https://render.com/docs/infrastructure-as-code) for a
single web service that runs the game server **and** serves the game, so players just open the
service's URL (e.g. `https://lifesim.onrender.com`) and everyone there plays together.

1. Push this repository to GitHub (or GitLab / Bitbucket).
2. In the [Render Dashboard](https://dashboard.render.com) choose **New → Blueprint**, connect
   the repository and click **Apply**. Render builds the client and the server, then starts the
   service; the first deploy takes a few minutes.
3. Share the service's URL. Every push to `main` redeploys automatically.

Settings (all in `render.yaml`): region Singapore (closest to Hyderabad); the browser origin
allowed to connect defaults to the service's own URL (add custom domains to `ALLOWED_ORIGINS`);
client IPs for the per-IP limits come from Cloudflare's `CF-Connecting-IP` header.

**Voice chat on Render.** Out of the box, browsers find each other with a public STUN server
(`STUN_URLS`), which works when both players are on ordinary home networks. Players on office
networks or **mobile data** usually need a **TURN relay** (if voice says "Couldn't connect voice
with …", this is why) — e.g. a free tier from Metered (metered.ca/stun-turn) or Cloudflare
Calls, or your own coturn. Set `TURN_URLS` (e.g.
`turn:global.relay.metered.ca:80,turn:global.relay.metered.ca:443?transport=tcp,turns:global.relay.metered.ca:443`),
`TURN_USERNAME` and `TURN_CREDENTIAL` in the Render dashboard (Environment) and redeploy.
With a relay you can also set `VOICE_RELAY_ONLY=true` so players never learn each
other's IP addresses (without it, players who talk directly can see each other's IP).
The **free plan** sleeps after 15 minutes without visitors (the next visit takes about a minute
to wake it, and the world restarts); choose a paid plan for an always-on world.

## Running in production (other hosts)

The server can host the client too: set `CLIENT_DIR=apps/client/dist` and build the client
with `VITE_GAME_SERVER_URL=same-origin` — that is what the Render Blueprint does. To host them
separately:

1. `npm ci && npm run build`.
2. **Server:** copy `apps/server/.env.example` to `apps/server/.env` (or set the variables
   in your host) — at least `NODE_ENV=production` and `ALLOWED_ORIGINS` (your site's https
   origin). Run `npm run start:server` behind a TLS-terminating reverse proxy (so players
   connect over `wss://`); set `TRUST_PROXY=true` only if that proxy overwrites
   `X-Forwarded-For`. The server serves `GET /health` for load balancers.
3. **Client:** build with `VITE_GAME_SERVER_URL=https://<your game server>` (see
   `apps/client/.env.example`) and host `apps/client/dist` with the security headers from
   `vite.config.ts`, adding the server's `https://` and `wss://` origins to `connect-src`.

## Real-world areas (OpenStreetMap)

`DLF Cyber City, Hyderabad` is generated from OpenStreetMap data: smooth vector roads following
the real road geometry (sized by type/lanes, with centre markings on major roads), buildings with
walls, interiors and doors facing the nearest road, lakes, parks and mapped trees.

**What every building is.** Each building is classified as an office, shop, restaurant, café,
hotel, PG/hostel, bank, health care, education, gym, fuel station, community hall, place of
worship or home — from its own OSM tags, a shop/office pin inside it, the campus/area it stands
in, and its name ("… Men's PG", "… Tiffins", "… Convention"). Untagged buildings on commercial
land become offices; the rest are homes. Each category has its own look:

| Category                  | Walls / front                        | Floor            | Furniture                     |
| ------------------------- | ------------------------------------ | ---------------- | ----------------------------- |
| Office                    | glass curtain wall                   | office tiles     | desks with PCs, plants        |
| Shop                      | brick + display windows + signboard  | tiles            | shelves, cash counter         |
| Restaurant / Café         | brick + striped awning + signboard   | checkered / wood | dining tables, stove, sofa    |
| Hotel / Community hall    | cream / yellow plaster               | carpet           | beds or tables, sofas         |
| PG / Hostel               | cream plaster + signboard            | wood             | bunk beds, tables             |
| Bank / Health / Education | white with window grid (+ signboard) | tiles / clinic   | counters + ATM / beds / desks |
| Home                      | pastel plaster, grilled windows      | wood             | bed, table, sofa              |
| Gym                       | brick + signboard                    | stone            | racks                         |

Main entrances show a **category icon and the real name** (always readable at any zoom), the door
prompt names the place ("Open door · Am- Pm cafe"), and the full-screen map shows every place
with its name on hover. Eateries and shops that OSM maps without a building become **roadside
stalls/carts**. Optional `ambientStalls` adds typical chai/fruit/tiffin carts for atmosphere —
these say in-game that they are not from map data.

**Building details.** Buildings are drawn the way they look in Hyderabad:

- **Height:** storeys come from OSM `building:levels` when mapped, otherwise an estimate from use
  and footprint (homes G+1/G+2, PGs G+4, IT offices 3–12 floors). Upper floors are drawn as 1–3
  facade rows above the ground floor, so a tower looks taller than a house.
- **Facades:** homes, PGs and hotels are painted plaster (cream, yellow, sky blue, peach) with
  grilled windows under concrete sunshades on the street side; offices use glass curtain walls;
  shops and restaurants use brick with a **signboard** over the shopfront; banks and clinics
  are white with a window grid.
- **Terraces:** flat roofs carry black **water tanks**, AC units, kitchen exhausts, solar panels
  and **clothes lines**, matched to the building's use (offices get rows of HVAC units and
  solar arrays; PGs and homes get tanks and laundry).
- **Walkways:** each door gets a paved path to the nearest road.

**3D world.** The whole game is played in 3D.
The importer writes each building's footprint (tile-aligned rectangles), kind and storeys to a
`buildings` object layer; the game stands Kenney [City Kit](https://kenney.nl/assets/city-kit-commercial)
models on it — suburban homes, commercial blocks and towers, industrial sheds — stretched to
fill the footprint, with real height, sun shadows and lit windows at night. The ground (grass,
paving, water) is drawn from the map's tiles; roads are built from Kenney's City Kit (Roads)
(road pieces laid along each road and curved round its bends, T and cross junctions, zebra
crossings and traffic lights at big junctions, rounded dead ends, paving slabs for footpaths and
dirt tracks, with asphalt grain, cracks, repair patches and oil stains, worn lane paint,
manhole covers and drain grates); the ground gets slow shade variation and rippling water, and a
sky dome shows the sun by day, a warm glow at dusk and the moon and stars at night; and trees, street lamps,
benches, cars, autos, stalls, bunting and items are 3D models. Players and people are animated
Kenney Mini Characters (walk, idle, throw, flinch, fall). The camera follows behind you (third
person); drag or press Z / C to look around, zoom with the wheel. The building you walk into (or one that hides you)
turns see-through, so you can see inside. Maps without the layer (e.g. editor maps) get
footprints derived from their roofs. three.js is only downloaded when an area opens; the game needs WebGL
(without it, the area says so instead of opening).

**Street-front shops.** Real cities have more small businesses than OpenStreetMap lists, so the
importer turns some untagged road-facing buildings near busy roads into named cafés,
restaurants, tiffin centres and shops (deterministically).

**Streets and people.** The importer also brings the streets to life:

- **Street scenery:** street lights every ~30 m, avenue trees of five species (neem, ashoka,
  gulmohar, rain tree, cypress), benches with dustbins along parks, parked autos on the roadside,
  scooters outside homes and PGs, and plants or bougainvillea beside front doors. Scenery is
  only placed where it can't cut off any path (`isSafeToBlock`).
- **Roadside stalls:** chai, fruit, tiffin, sugarcane juice, vegetable, pani puri, bhutta, banana
  and mirchi bajji stalls (30 in DLF), each run by a vendor with customers around it.
- **People (771 in DLF):** every building is occupied according to its use and size. Homes have
  residents; offices have software engineers at their desks, a receptionist, housekeeping and a
  security guard at the gate; restaurants have a cook at the stove, waiters and diners; shops,
  banks, clinics, schools, PGs, gyms and temples have their own staff and visitors. Pedestrians
  and joggers walk the streets and parks.
- **Daily life:** people walk (A\* pathfinding) between the furniture of their job and work there,
  showing what they are doing in a bubble (typing, cooking, serving, taking cash, reading, on the
  phone, sweeping…) when you stand next to them (within one tile). They stay inside the building
  they work in, wait for you to pass instead of walking through you, turn to look at you, and
  vendors and guards call out as you walk by.
- **Conversations:** walk up to anyone and press **E**. They stop, face you and talk about their
  work and life in Hyderabad (in English with some Telugu and Hindi), mention their workplace by
  name, and every few conversations point you to a real nearby place ("Hungry? Subhodayam Tiffins
  is about 60 m to the north-west.").

**Add a new area**

1. Add an entry to `tools/src/osm/areas.ts` — an `id` (lowercase slug), name, description,
   bounding box (`south, west, north, east`), `metersPerTile` (2 is a good default) and an
   optional spawn point. Keep areas under ~1 km per side (the map limit is 512 tiles per side).
2. Run `npm run map:import -- <id>`. The raw download is cached in `tools/.cache/` so re-runs
   don't hit the public Overpass servers; pass `--refresh` to re-download.
3. The importer validates the result with the game's own parser and adds the area to
   `apps/client/public/assets/maps/areas.json`. It appears in the area picker immediately.

**Licensing:** map data © OpenStreetMap contributors, available under the
[Open Database Licence (ODbL)](https://opendatacommons.org/licenses/odbl/). The game shows this
attribution on the area picker and in-game. Generated map files are derivative databases: if
you distribute them publicly, they must be offered under the ODbL as well. Do not import data
from Google Maps or other sources whose terms forbid extraction.

## Editing hand-made maps

The easiest way is the in-game **Map Editor** (above). Built-in maps can also be edited in
[Tiled](https://www.mapeditor.org/): open `apps/client/public/assets/maps/maple-town.json`
(or edit `tools/src/assets/mapleTown.ts` and run `npm run assets:generate`).
Conventions (validated at load time by `parseWorldMap`):

- Tile layers: `ground`, `decor` (walls and props), optional `roofs` (building tops; the 3D
  buildings are derived from them when there is no `buildings` layer), `above` (canopies).
- Tiles with the boolean property `collides = true` block movement.
- Object layer `objects`: objects with a string property `kind`:
  - `spawn` — exactly one; the player start point.
  - `sign` — requires `text` (string, ≤ 500 chars).
  - `door` — optional `open` (bool); blocks its tile while closed.
  - `item` — requires `itemId` (`apple` | `coin`), optional `quantity` (int).
  - `sign` and `door` may carry `placeCategory` (one of `PLACE_CATEGORIES`, e.g. `cafe`, `pg`)
    and optional `placeName` (≤ 80 chars) to show an icon/name and richer prompts.
- Tilesets must be embedded in the map, 32×32 tiles, CSV/array layer encoding.
- Optional object layer `roads`: Tiled **polylines** drawn as smooth vector roads between the
  ground and decor layers (visual only — walkability still comes from the tiles). Properties:
  `surface` (`asphalt` | `concrete` | `dirt`), `width` (px), and optional `centerLine`,
  `capStart`, `capEnd` (bool). Validated by `parseRoads`.
- Optional object layer `buildings`: tile-aligned **rectangles** forming the 3D buildings
  (visual only). Properties: `building` (int id; rectangles with the same id form one building),
  `buildingKind` (`house` | `shop` | `office` | `civic` | `industrial`) and `levels` (int storeys).
  Validated by `parseBuildings`.

## Art & credits

All art, the UI and the heading font come from [Kenney](https://kenney.nl) (CC0 1.0, public
domain — credit appreciated, not required):

| Pack                                                                    | Used for                                                                               |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [Roguelike Modern City](https://kenney.nl/assets/roguelike-modern-city) | ground, building facades & roofs, awnings, trees, carts, cars, ATMs, fuel pumps, doors |
| [RPG Urban Pack](https://kenney.nl/assets/rpg-urban-pack)               | animated characters, water                                                             |
| [UI Pack](https://kenney.nl/assets/ui-pack)                             | panels, buttons, key caps, map frame                                                   |
| [Kenney Fonts](https://kenney.nl/assets/kenney-fonts)                   | "Kenney Future" headings                                                               |
| [City Kit (Commercial)](https://kenney.nl/assets/city-kit-commercial)   | 3D shops, apartment blocks and office towers                                           |
| [City Kit (Suburban)](https://kenney.nl/assets/city-kit-suburban)       | 3D homes                                                                               |
| [City Kit (Industrial)](https://kenney.nl/assets/city-kit-industrial)   | 3D warehouses, sheds and works                                                         |
| [City Kit (Roads)](https://kenney.nl/assets/city-kit-roads)             | 3D roads, junctions, crossings, paving, traffic lights and street lamps                |
| [Mini Characters](https://kenney.nl/assets/mini-characters)             | animated 3D players and people                                                         |
| [Nature Kit](https://kenney.nl/assets/nature-kit)                       | 3D trees, plants and rocks                                                             |
| [Car Kit](https://kenney.nl/assets/car-kit)                             | 3D cars, taxis and vans (parked and in traffic)                                        |
| [Holiday Kit](https://kenney.nl/assets/holiday-kit)                     | 3D Christmas tree, gifts and lights                                                    |
| [Food Kit](https://kenney.nl/assets/food-kit)                           | 3D apples and stall food                                                               |

The source packs live in `tools/vendor/kenney` (with their licence files). `npm run
assets:generate` stitches them into the game's 32 px tileset (16 px art scaled 2x), builds 4
autotiled roof styles, the character sheet, the start-screen backdrop and copies the UI images
and font. A few interior tiles (furniture, carpets), the place icons, the plaster facades with
grilled windows and the solar panels are hand-drawn on the same 16 px grid (scaled 2x) so they
match Kenney's pixels; tile ids are defined in `packages/shared/src/world/tileset.ts` (shared by
the pipeline and the map editor).

The tileset draws buildings in Kenney's ¾ view (roofs cover the building, the south facade with
doors, shop windows and awnings stays visible); it is what the map editor and the minimaps show.
In the game, a following three.js camera looks at Kenney's 3D models built on those maps; the
pipeline bakes, quantizes and catalogues them (`tools/src/assets/cityModels.ts`).

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Security](docs/SECURITY.md)

## Roadmap

1. ✅ **Foundation** — monorepo, tooling, CI, tile map, movement & collision, interactions, HUD.
2. ✅ **Real-world areas** — OpenStreetMap importer, area picker (DLF Cyber City, Hyderabad).
3. ✅ **Map editor** — design, save, import/export and play custom maps in the browser.
4. ✅ **Street life** — street scenery, roadside stalls, people working and walking, conversations.
5. ✅ **Day/night & festivals** — selectable time of day with lighting; Christmas celebration.
6. ✅ **Multiplayer** — Colyseus authoritative server, client prediction, shared world clock.
   ✅ Proximity text chat and voice chat (WebRTC).
7. **Accounts & persistence** — auth, PostgreSQL (players, inventory, shared custom maps), Redis.
8. **Living world** — NPC daily schedules (home → work → home), more festivals (Diwali, Sankranti, Bonalu), trading with vendors.
9. **Voice at scale** — an SFU (e.g. LiveKit) for crowded places, push-to-talk, reporting.
10. **Scale** — zones/rooms, interest management, horizontal scaling.
11. **Polish & moderation** — economy, jobs, reporting/muting tools.
