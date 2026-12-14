# Architecture

## Principles

1. **Shared, engine-agnostic rules.** Everything that decides _what happens_ (movement, collision,
   interaction range, door/item state, inventory limits, map validation) lives in
   `@lifesim/shared` as pure TypeScript with no Phaser or DOM dependency. It is unit-tested in
   Node and runs unchanged on the server (`WorldSimulation`).
2. **The view is not the model.** The 3D world (three.js) and the Phaser HUD only _render_
   state. The scene renders from a `WorldSession`; `World3D` draws the session's players,
   people, doors, items and vehicles every frame.
3. **Server-authoritative.** Clients send _intents_ (input frames, "use object #12", "talk to
   person #40"); the server validates them with the same shared code and synchronises the
   results. The client runs the shared movement code locally only to _predict_ its own player.
4. **Untrusted input everywhere.** Map files, network messages and user text are validated at
   the boundary (Zod schemas, range checks), never assumed correct.

## Client scene flow

```
PreloadScene ──► AreaSelectScene ──(choose area)──► WorldScene  (map, collision, player, interactions)
   │  (shared assets + areas.json)   │    ▲                  └► UIScene  (HUD overlay, separate camera)
   └──(?area=<id> deep link)─────────┼────┼──► WorldScene
                                     │    └──── M key ◄──────┘
                                     ▼
                              MapLibraryScene ──(new / copy / import / edit)──► EditorScene ──► EditorUIScene
                                  ▲   └──(play saved map)──► WorldScene ──M──┘        │ P (play-test)
                                  └────────────── Back ◄──────────────────────────────┤
                                                    WorldScene (editor sleeps) ──M──► wakes the editor
```

`WorldScene` receives `{ areaId }` or `{ custom }` (a map from the editor/library). Area maps are
loaded on demand (cached after the first visit); every map — built-in, saved or imported — is
validated with `parseWorldMap` / `parseRoads` before anything is built.

`WorldScene` and `UIScene` communicate only through a typed event bus (`GameEventMap` in
`core/services.ts`). The world publishes state (`inventory-changed`, `prompt-changed`,
`dialog-opened`, `toast`); the UI is purely presentational. On start-up the UI emits
`ui-ready` and the world re-publishes its state, so scene start order cannot drop events.

## Map editor

- **Model (`@lifesim/shared/editor`).** `MapDocument` is the engine-agnostic editable map: four
  tile layers (`Uint16Array` of global tile ids), the player start, doors/signs/items and smooth
  roads. Every edit runs in a transaction that records only the cells that changed; strokes
  (a whole brush drag) are one undo step, history is bounded (200 steps / 4 M cells). Edits emit
  `DocumentChange` (changed cells, objects/roads flags) so views update incrementally.
  Roofs are autotiled on paint/erase (neighbour mask, same as the importer); multi-tile stamps
  (trees, stalls, cars) are placed and erased as a unit; water under a road becomes a walkable
  bridge (and turns back when the road is deleted).
- **One format.** `MapDocument.fromTiled` loads through the game's own validators
  (`parseWorldMap`, `parseRoads`) and requires the game's tileset; `toTiled` writes with the same
  `buildTiledMap` the content pipeline uses (`world/tiledWriter.ts`). Real maps round-trip with
  identical collision, objects, roads and attribution (covered by tests).
- **Catalog.** `editor/catalog.ts` lists every palette entry (tile, stamp, roof, road preset,
  object) with its layer; ids come from `world/tileset.ts`, the single source of truth shared by
  the art builder, importer and editor.
- **Client.** `EditorSession` holds tool/palette/view state and a typed event bus shared by
  `EditorScene` (renders the document with a sparse `insertNull` tilemap, vector roads and object
  sprites; turns pointer/keyboard input into document edits) and `EditorUIScene` (Kenney
  toolbar, palette with live previews, status bar). Text entry uses native `<dialog>` forms
  (`ui/dom/FormDialog.ts`); Phaser's keyboard is paused while one is open.
- **Storage.** `MapLibrary` keeps maps in IndexedDB (metadata and map data in separate stores, so
  listing never loads maps). Play-testing launches `WorldScene` with the in-memory map while the
  editor scenes sleep, so undo history survives the round trip.

## People (NPCs)

- **Data:** people are Tiled objects with `kind = npc` (`role`, optional `name`, `look`,
  `behaviour`, `radius`, `placeCategory`/`placeName`), validated by `parseWorldMap` into
  `NpcSpawn`s (`npc/npcSpawn.ts`). Roles (`npc/roles.ts`) define behaviour (`work` / `wander` /
  `stand`), the furniture they work at, activities, speed and dialogue lines. Looks
  (`npc/looks.ts`) are palette-swapped Kenney characters (skin tone × clothing colour), baked
  into `sprites/npcs.png` by the art pipeline.
- **Simulation (`npc/NpcSimulation.ts`, shared and deterministic):** each person gets a region —
  the walkable cells connected to their spawn without crossing a door, within their radius — so
  indoor staff stay inside and pedestrians stay outdoors. `work` people A\*-path (`pathfinding.ts`,
  bounded) to cells beside their role's furniture and work there facing it; `wander` people
  stroll; `stand` people (vendors, guards) hold their post. Only people within ~50 tiles of the
  player are simulated, and path searches are budgeted per frame. They yield to the player,
  notice and greet them, and stop to talk (`startTalk` / `endTalk`).
- **Dialogue (`npc/dialogue.ts`):** role lines with the workplace filled in, cycling per
  conversation, plus directions to the nearest real place of a useful kind.
- **Client:** the 3D world draws people as animated Mini Characters (buildings hiding them turn
  see-through) with their activity and speech. `WorldScene` picks the best
  target among objects and people in front of the player, with a line-of-sight check so you
  can't talk through walls.
- **Importer (`tools/src/osm/streetLife.ts`):** staffs buildings by use and floor area, adds
  gate guards, vendors and customers at stalls, pedestrians and joggers, and street scenery.
  `isSafeToBlock` only places a prop where its neighbours stay connected, so scenery can never
  seal off a path.

## Time of day and festivals

- **Who decides:** online, the server's world clock (`environmentAt`: Hyderabad time via
  `Intl`, Christmas through December) sets the environment for the whole area every 15 s and
  synchronises it (`timeOfDay`, `christmas`, `clockMinute`). Offline, the player's choice
  (EnvironmentStore, localStorage, validated on load) drives the local simulation. The HUD only
  sends `environment-change-requested`; WorldScene decides what it means (change it offline,
  explain the clock online) and renders `world-environment` updates.
- **Lighting (`city3d/`):** lighting presets per time of day drive the sun, hemisphere light,
  street-lamp point lights and the lit-window glow of the 3D buildings (see 3D world below).
- **Who is out:** isNpcPresent (shared, deterministic per person) hides most commuters and
  shoppers at night and shows festive roles only during Christmas; absent people are paused
  and hidden by NpcSimulation.setPresence.
- **Christmas (estival/christmas.ts, shared):** planChristmas picks an open, off-road plaza
  near the spawn (never covering it) for the tree, gifts, cake stall, Santa, carol singers and
  visitors, plus star lanterns beside home doors, fairy-light runs along facades and small trees
  at commercial entrances, and keeps every prop and person off the spawn tile. The simulation
  (server, or the browser offline) plans it and toggles the tree/stall as runtime blockers
  (people re-plan their walkable areas; anyone standing there is moved out); the server sends
  the plan in the welcome message; the client's 3D world draws it, and WorldScene mirrors the
  blockers for prediction.

## Simulation details

- **Coordinates:** world pixels; tiles are 32×32. Characters are positioned by their **feet**
  (bottom-centre) with an 18×10 hitbox, which gives natural top-down depth.
- **Movement:** `moveWithCollision` normalises input (no faster diagonals), clamps the time
  step, sub-steps at ≤ 4 px to prevent tunnelling, and resolves X then Y so characters slide
  along walls. It is deterministic, so a server can re-run it to validate client movement.
  An input frame walks in any direction: its optional `dir` (1/256 of a turn, looked up in a
  table of rounded unit vectors so browser and server agree to the bit) wins over the 4 key
  bits, which still say "moving" and give the 8-way fallback (`frameDirection`).
- **Collision:** `CollisionGrid` = static blockers from tiles with `collides=true` + dynamic
  blockers (closed doors). Out-of-bounds is always blocked.
- **Interactions:** `WorldInteractions.interact()` re-validates the target (exists, not
  collected, within range) on every call and refuses to close a door on an occupant.
- **3D world (`city3d/`):** the game is drawn only in 3D. A three.js scene (lazy-loaded chunk)
  renders into its own canvas behind Phaser's transparent canvas, and only the UIScene HUD draws
  on top; the WorldScene loads the tilemap as data (no tile layers are drawn) and shows a
  message instead of the world when WebGL isn't available. `World3D` is the
  Phaser glue: it derives the scene input from the tilemap (ground/decor tile ids, roads, props
  read from decor tiles, stall positions), mounts the canvases and owns the camera
  (yaw/pitch/zoom; screen input is rotated by the yaw so WASD and the move stick walk relative
  to the camera at their exact angle, sent as `dir`). By default it is a third-person camera
  that eases round behind the player while they walk forwards (`follow`, scaled by how
  straight ahead they go; sideways or backwards steps leave it, so turning isn't undone);
  turning it by hand (`orbit`: drag,
  Z/C) stops following until `resetCamera` (the HUD's Camera button, or `0`). The renderer
  looks a little ahead of the player and sets the far plane to the fog distance. `WorldRenderer` builds the scene: `ground.ts` (one
  plane whose shader looks tiles up in an RGBA tile-id texture, with slow shade variation and
  animated ripples on water tiles), `textures.ts` (surface textures drawn on canvases at load time, no
  image files: tileable asphalt grain / paving slabs / gravel detail, asphalt wear with repair patches,
  cracks and oil stains, and a manhole / drain-grate decal atlas), `sky.ts` (a sky dome shaded from
  the fog colour at the horizon to the zenith, with the sun's disc and glow, dusk glow, the moon and
  twinkling stars at night), `roads.ts` (City Kit (Roads)
  pieces: the road polylines become a network joined at shared points and T-junctions;
  `road-straight` tiles are laid along each segment, swept round the inside corner at bends,
  `road-intersection` / `road-crossroad` tiles sit at junctions (square to the through road,
  over a pavement apron) with zebra crossings and traffic lights at big ones, `road-end-round`
  caps dead ends, and footpaths / dirt tracks are `tile-low` paving; merged per 512 px chunk. The kit
  material gets world-projected surface detail chosen by palette colour: asphalt grain and wear, patchy
  worn lane paint, paving slabs on sidewalks, gravel on dirt; manholes and drain grates are decals),
  `layout.ts`
  (footprints → Kenney city-kit lots, instanced per model and 512 px chunk so off-screen chunks
  are culled), `decor.ts` (chunked merged geometry and instanced props: trees, lamps, benches,
  cars, stalls, bunting, Christmas), `characters.ts` (skinned Kenney Mini Characters with
  animation clips per pose/reaction; only the nearest crowd members are drawn, and only those
  near the focus cast shadows), `labels.ts` (DOM name labels) and `assets.ts` (catalog, shared
  materials, night window glow injected into the kit material). Lighting presets per time of
  day drive sun, hemisphere and lamp point lights; the player's building and buildings
  between the camera and the player fade (instanced copies re-drawn transparent). Apples,
  splats and evening fireworks are animated from server `apple` events.
- **Throwing (`sim/throwing.ts`, shared):** `WorldSimulation.throwApple` (cooldown, power
  clamped) spawns a projectile that `stepProjectiles` moves each tick along a ballistic arc;
  it hits the first player/NPC whose hitbox it crosses (not the thrower) or lands on a wall /
  the ground. The impact (speed × power) picks a reaction — flinch, stumble (knock-back) or
  fall (stun) — applied by `NpcSimulation.hit` or to the player (`stunnedUntil`; inputs are
  ignored meanwhile, and `tick` clears the reaction when the stun ends — the client holds
  input back while it sees the reaction, so clearing it on input would never happen). Events (`thrown`, `hit`, `landed`) are drained each tick and broadcast as
  `APPLE` messages (offline, LocalSession forwards them directly); reactions are synced in the
  state so late joiners see people lying on the ground. Aiming is client-side: the throw stick
  (screen vector → world via the camera yaw, power from how far it is pushed) or F held with
  the mouse (`World3D.groundAt` raycasts the pointer onto the ground; power from hold time).
  The aim is drawn as an arrow as long as the throw's range, the player's character turns
  to it, and the exact direction is sent; letting go in the stick's middle, Esc or a
  right-click cancels. Every client turns the thrower towards the apple's flight.
- **Traffic (`sim/traffic.ts`, shared):** `RoadGraph` turns the asphalt road polylines (≥ 32 px
  wide) into a graph — vertices within 2.5 px merge, and a road ending on the side of another is
  split into a T-junction. `TrafficSimulation` (seeded, owned by `WorldSimulation`) places one
  vehicle per ~1000 px of road (max 150, 40 % near the spawn) and drives them on the left lane
  offset, choosing at junctions with a bias for straight on. Each tick a vehicle's target speed
  drops for the vehicle ahead in its lane (gap + braking distance), for NPCs walking in front
  (it waits up to 2.5 s, then edges past) and, when it is already slow, for players. Above
  35 px/s it can't stop: a player inside its footprint is an `Accident` — `WorldSimulation`
  pushes them out of the lane and stuns them (`reaction` fall / stumble, like an apple hit); the
  vehicle stops for 2.5 s and the player is immune for 4.5 s. Positions sync as `vehicles`
  in the room state (int16 x/y and a heading byte); kinds come once in the welcome message;
  `accident` / `honk` events are broadcast as `TRAFFIC` messages. The client draws them with
  `city3d/vehicles.ts` (Car Kit models; scooters built from boxes with a Mini Character rider in
  the `drive` pose; eased between 20 Hz updates, only near the view).
- **Festival (`festival/festival.ts`, shared):** `planFestival` places stalls on street-side
  tiles near the spawn (after Christmas, avoiding its reserved tiles), each with a vendor and
  revellers, plus drummers and bunting lines across roads. Stalls are dynamic blockers; the
  plan is sent in the welcome message like Christmas.
- **UI:** all HUD widgets are Kenney UI Pack images drawn as Phaser NineSlices
  (`ui/widgets.ts`: panels, depth buttons, round buttons, key caps). Headings use the Kenney
  Future font (preloaded via `document.fonts` before the game boots, so canvas text never
  renders with a fallback); body text uses the system UI font for readability. Names and
  messages that come from data or players (place and map names, prompts, toasts) use the bold
  body font (`labelStyle`): at small canvas sizes Kenney Future's K and X look like H.
- **HUD layout (`UIScene`):** only the minimap card, the Settings and Camera buttons and (touch)
  the move and throw sticks (`ui/TouchControls`) stay on screen. The Settings panel is a modal
  whose contents (player info, zoom, view, map, players, time, Christmas, voice, chat, exit,
  key list) flow into rows that fit the screen width. The prompt and dialogs are tappable
  (they emit the `interact` touch action); the throw stick sends `throw-aim` / `throw-release`;
  dragging the world turns the camera (`camera-drag`).
- **Input:** action keys are latched from key-down events (not polled), so fast taps are never
  lost and OS key-repeat does not re-trigger actions. Zoom keys match the produced character
  (`+`, `-`, `0`), so they work across keyboard layouts and browsers.
- **Camera & navigation:** zoom steps are `ZOOM_LEVELS` (0.25×–4×); the default is the largest
  integer zoom that fits the screen, and a manual choice persists across areas. The minimap is a
  1 px-per-tile canvas texture rendered once per area from the tilemap, with colours averaged
  from the tileset itself (so it follows any art swap). The world publishes `view-changed`
  (player + camera rect) and the UI draws markers — the UI never reads world state directly.
- **Teleport:** `computeReachableTiles` (shared) flood-fills walkable tiles from the spawn,
  treating doors as passable; `resolveTeleport` snaps a requested point to the nearest reachable,
  currently-unblocked tile. The authority (server or offline simulation) runs it for every
  teleport request, with a 1 s cooldown.

## Areas and the content pipeline

- `apps/client/public/assets/maps/areas.json` lists explorable areas. It is validated by
  `parseAreaManifest` (shared), and an area's map URL is **derived from its validated id**
  (`mapAssetPath`), never read from data — so the manifest or a URL cannot point the game at an
  arbitrary file.
- `tools/` is a Node-only workspace (never shipped to players):
  - `assets/` draws placeholder art and the hand-made Maple Town map.
  - `osm/` imports real places from OpenStreetMap:
    `Overpass download (cached) → Zod validation → projection (lat/lon → tiles) →
classification (tags → terrain) → rasterisation → doors/trees/signs/spawn → Tiled JSON`.
    Features are drawn in priority order: land surfaces (largest first) → water → roads
    (narrowest first, so bridges cross water) → buildings (walls + floor). Roads are rasterised
    only to mark walkable road cells (doors, spawn, keeping trees off the road); what players see
    is the real OSM centre-line exported as Tiled polylines (`roads` layer), cut where it passes
    under buildings, and drawn client-side as smooth vector strokes (edge pass, fill pass, dashed
    markings). Bridges use a walkable water tile under the vector road. Each building gets
    1–4 doors on the walls closest (by walking distance) to a road; entrances are kept clear.
    Buildings are then categorised (`buildings.ts`: own tags → POI inside → containing campus
    area → paved land → home), painted with a per-category style (walls, floor, frontage) and
    furnished on a 3-tile grid that only uses cells whose 8 neighbours are floor and that are
    away from doors — so furniture can never seal a room (covered by a reachability test).
    POIs outside buildings become stalls/ATMs/signs; the main entrance carries `placeCategory`
    / `placeName`, which the client renders as zoom-independent icons and labels.
    Each building then gets a deterministic "look" (`buildingLook`: roof colour, paint, facade,
    signboard) and a storey estimate (`estimateLevels`: OSM `building:levels`, else use + area).
    `paintRoof` lays out the ¾ view on the `roofs` layer: 1–3 upper-floor facade rows above the
    south ground-floor wall (always leaving ≥ 2 rows of terrace), a centred signboard on
    commercial frontages, the autotiled terrace, and terrace props per use (`decorateRoof`, with
    one-tile gaps). Doors get paved walkways down the road-distance field (`paveWalkway`).
    Footprints are also written to a `buildings` object layer for the 3D city (`decomposeRects`
    → tile-aligned rectangles, plus `buildingKind` from category/tags and the storey count).
    The spawn is the road cell nearest the configured point within the largest walkable region.
  - `assets/cityModels.ts` prepares the Kenney 3D city kits: bakes node transforms, drops the
    per-file texture (one colour map per kit), quantizes positions/normals
    (`KHR_mesh_quantization`, no decoder needed) and writes `models/catalog.json` with each
    model's bounds, storeys and the building kinds it suits.
  - Output is checked with the game's own `parseWorldMap` before it is written.
- `packages/shared/src/world/tileset.ts` is the single source of truth for tile ids (re-exported
  by `tools/src/tileset.ts`); tiles may only be appended.

## Multiplayer server

```
Browser (apps/client)                                Game server (apps/server, Colyseus 0.18)
┌──────────────────────────────┐   HTTP matchmake   ┌───────────────────────────────────────┐
│ WorldScene                   │ ─────────────────► │ static onAuth: join rate, origin,     │
│  ├ InputPredictor            │   (seat reserved)  │  per-IP limit, join options (Zod)     │
│  ├ Player (predicted)        │                    │                                       │
│  └ views ◄─ WorldSession ────│ ◄── WebSocket ───► │ AreaRoom (one per area, ≤ 64 players) │
│        OnlineSession  ───────│  input batches,    │  ├ WorldSimulation (shared)            │
│        LocalSession (offline)│  intents ▲ deltas  │  ├ AreaState schema (binary deltas)    │
└──────────────────────────────┘          │ + msgs  │  └ world clock (Hyderabad time)        │
                                                    └───────────────────────────────────────┘
```

- **One room per area.** `defineRoom(AreaRoom).filterBy(['areaId', 'room'])`: everyone in an
  area shares one `WorldSimulation`; a full room (64 players) opens a second instance. A private
  party code (`room`, 4–8 of A–Z/0–9; '' for the public area) gets its own instance of the area.
  Rooms are created on demand and disposed when empty. Area maps are loaded and validated once
  at startup (`ContentStore`) from the same files the client renders.
- **Social** (`shared/social/social.ts`, `AreaRoom`): join options also carry `look` (outfit,
  synced in the player state) and `near` (an invite link's host: `spawnNear` puts the newcomer
  next to them). `emote` is rate-limited and relayed to players within 420 px; `kudos` (one per
  pair per visit) and `gift` (`giveItem`, all-or-nothing between inventories) need the players
  within 120 px; `report` is rate-limited per IP and written to the server log (filtered like
  chat) for moderators. Apple hits on other players count in the player state (`hits`). The
  client tracks the visit summary, the hourly street party (`isPartyTime`, from the world clock)
  and photos (`WorldRenderer.snapshot`).
- **WorldSimulation** (`packages/shared/src/sim`) is the authoritative world: collision and
  doors, items, per-player inventories and gifts, people (`NpcSimulation`, now driven by
  every player's position for LOD, greetings and yielding), conversations (one player at a time
  per person), teleports and the Christmas plan. The browser runs the very same class offline.
- **State sync.** `AreaState` (Colyseus schema 5, builder API, `rooms/AreaState.ts`):
  players (name, float64 position, facing, moving, last applied input `seq`), people (int16
  position, facing, activity, speech, present, talking), door states, collected items and the
  clock — patched 20×/s as binary deltas; only changed fields are written. The schema types are
  checked at compile time against the plain interfaces in `shared/net/protocol.ts`, which is
  all the client imports.
- **Messages** (`shared/net/protocol.ts`): client → server `input` (batches of ≤ 32 frames,
  each `{seq, keys (4 bits), dt ≤ 100 ms}`), `interact`, `talk`, `end-talk`,
  `teleport`. Server → client `welcome` (people's fixed details + the Christmas plan),
  `dialog`, `toast`, `inventory` — sent only to the player concerned. Every payload is
  validated with Zod on receipt, on _both_ sides.
- **Movement and prediction.** The client turns each rendered frame into whole-millisecond
  input frames, applies them immediately with `stepPlayer` (shared) and sends them every
  50 ms. The server applies the same frames with the same function, charging their time
  against real elapsed time (`budgetMs`, ≤ 500 ms banked), so speed hacks can't work.
  When a patch reports "position P after frame N", the client replays its unacknowledged
  frames on top of P (`InputPredictor`) — no visible correction unless the server disagrees
  (a door closed by someone else, a teleport). Other players and people glide towards their
  latest synchronised position.
- **Reconnection.** An unexpected drop keeps the player's place for 20 s (`onDrop` →
  `allowReconnection`); the SDK retries for about as long and the HUD shows
  _Reconnecting…_. After that, a _Disconnected_ dialog takes the player back to the area list.
- **Proximity and private chat.** `chat` → the room normalises the line (`normalizeChatText`,
  shared), rate-limits it and sends `{from, name, text}` to every client whose player is within
  `CHAT.RANGE_PX`. With `to` (a session id) it is private: only the recipient (anywhere in the
  area) and the sender get it, with `to` / `toName`. The client shows it in the always-visible
  DOM chat box (`ui/dom/ChatPanel`: Chat button with unread count, a recipient select, mute
  for the selected player) and — public lines only — as a speech bubble
  (`systems/ChatBubbles`); mutes are client-side.
- **Scooters (shared, `WorldSimulation`).** `setRiding` toggles `WorldPlayer.riding`
  (`stepPlayer` then uses `PLAYER.RIDE_SPEED`; the client predicts with the authority's
  `riding`). `requestRide` stores a pending request (≤ `RIDE.REQUEST_RANGE_PX`, 20 s) and the
  room sends the rider a `RIDE_REQUEST` message; `answerRide` links `passenger.driver` /
  `driver.passenger`. Passengers' inputs are ignored and `carryPassengers` puts them on the
  driver each tick; getting off, teleporting, leaving or a hard knock (`fall` apple, traffic
  accident) unlinks both. `riding` and `driver` are synced in `PlayerState`; renderers put
  a scooter under each driver and seat passengers behind (3D: Mini Character `drive` pose).
- **Proximity voice.** `net/VoiceChat` runs a small WebRTC mesh: every 250 ms
  `planVoicePeers` picks the nearest players with voice on (≤ 6, within `VOICE.RANGE_PX`,
  kept until `DROP_PX`); the lower session id places each call so two players never call each
  other at once. Offers and answers carry all ICE candidates (gathered before sending, so one
  message each way) and travel through the room's `signal` message, which only connects
  nearby players who both have voice on. Remote audio plays from hidden `<audio>` elements
  whose volume follows distance (`voiceVolume`). ICE servers (STUN, optional TURN) come from
  the server's configuration in the welcome message.
- **Offline fallback.** If the server can't be reached, built-in areas open in a
  `LocalSession` (the same simulation in the browser); editor maps always do.
