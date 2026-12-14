import Phaser from 'phaser';
import {
  chargePower,
  createCollisionGrid,
  encodeDirection,
  findInteractionTarget,
  formatClock,
  hasLineOfSight,
  INTERACTION,
  isPlayerGender,
  ITEMS,
  MapParseError,
  mapAssetPath,
  npcRole,
  parseRoads,
  parseWorldMap,
  placeTitle,
  PLAYER_GENDERS,
  PLAYER_NAME,
  RIDE,
  RoadLayerError,
  setDoorOpen,
  stepPlayer,
  THROW,
  TRAFFIC,
  TIME_OF_DAY_LABELS,
  tileCentre,
  unit,
  VOICE,
  CHAT,
  EMOTES,
  emoteOf,
  isPartyTime,
  makeRoomCode,
  normalizeRoomCode,
  SOCIAL,
  visitSummary,
  type EmoteId,
  type VisitStats,
  type AreaDefinition,
  type CollisionGrid,
  type Direction,
  type DoorInteractable,
  type Environment,
  type Interactable,
  type ItemId,
  type MoveInput,
  type NpcProfile,
  type Reaction,
  type RoadPath,
  type ThrowEvent,
  type TrafficEvent,
  type Vec2,
  type WorldContent,
  type WorldMapData,
} from '@lifesim/shared';
import { AssetKeys, mapCacheKey, TILED_TILESET_NAME } from '../config/assets';
import { World3D } from '../city3d/World3D';
import type { AimView } from '../city3d/WorldRenderer';
import { SceneKeys } from '../config/constants';
import { GAME_SERVER_URL } from '../config/server';
import type { ConnectionStatus, GameServices, PlayerMarker } from '../core/services';
import { defaultZoomIndex, stepZoomIndex, ZOOM_LEVELS } from '../core/viewport';
import { Player } from '../entities/Player';
import { InputPredictor } from '../net/InputPredictor';
import { LocalSession, LOCAL_PLAYER_ID } from '../net/LocalSession';
import { OnlineSession } from '../net/OnlineSession';
import type { NpcLive, OtherPlayer, SessionListener, WorldSession } from '../net/WorldSession';
import { InputController, type ZoomStep } from '../systems/InputController';
import { ensureMinimapTexture } from '../systems/minimapTexture';
import { ChatBubbles } from '../systems/ChatBubbles';
import { VoiceChat, type VoicePeerEvent } from '../net/VoiceChat';
import { showForm } from '../ui/dom/FormDialog';
import { showPhoto } from '../ui/dom/PhotoOverlay';
import { inviteLink, shareText, showRoomInUrl, takeInviteParams } from '../ui/dom/share';
import { OUTFITS_PER_GENDER } from '../city3d/characters';
import { uiTextStyle } from '../ui/theme';

const GENDER_LABELS = { male: 'Male', female: 'Female' } as const;

/** Unit vectors for the four facings (throw direction when standing still). */
const FACING_VECTORS: Readonly<Record<Direction, Vec2>> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
const HIT_ME_TEXT: Readonly<Record<Reaction, string>> = {
  flinch: 'Splat! An apple hit you.',
  stumble: 'Ouch! You stumble back.',
  fall: 'Thud! You were knocked off your feet!',
};
const HIT_THEM_TEXT: Readonly<Record<Reaction, (name: string) => string>> = {
  flinch: (name) => `Hit ${name}!`,
  stumble: (name) => `Good shot! ${name} stumbled.`,
  fall: (name) => `Knockout! ${name} fell over!`,
};
const NO_LINES: ReadonlyMap<string, string> = new Map();

type Mode = 'explore' | 'dialog' | 'map';

/** Ignore wheel events closer together than this, so trackpads don't zoom through every level. */
const WHEEL_ZOOM_COOLDOWN_MS = 150;

const NO_KEYS: MoveInput = { up: false, down: false, left: false, right: false };
/** One frame's move further than this (px) was a teleport, not exploring. */
const TELEPORT_STEP_PX = 200;
/** Bubble key for the local player's own chat lines. */
const SELF = '@self'; // '@' never appears in session ids
const VOICE_UPDATE_MS = 250;
/** How often the HUD's player list and map markers are refreshed. */
const PLAYERS_UPDATE_MS = 250;
/** You hear about other players' accidents this close (px). */
const NEAR_ACCIDENT_PX = 700;
/** Voice hints about the same player are repeated at most this often (ms). */
const VOICE_NUDGE_MS = 60_000;

/** A map made in the editor: played from the library, or play-tested straight from the editor. */
export interface CustomWorldData {
  readonly name: string;
  readonly attribution: string | null;
  /** Tiled JSON — validated by parseWorldMap/parseRoads like any other map. */
  readonly json: unknown;
  readonly returnTo: 'library' | 'editor';
}

export type WorldSceneData =
  { readonly areaId: string; readonly quickJoin?: boolean } | { readonly custom: CustomWorldData };

interface WorldSource {
  readonly name: string;
  readonly attribution: string | null;
  readonly mapKey: string;
  readonly minimapKey: string;
  readonly area?: AreaDefinition;
  readonly custom?: CustomWorldData;
}

/** Cache keys for custom maps; they never collide with area keys ("map:<id>"). */
const CUSTOM_MAP_KEY = 'custom-map:play';
const CUSTOM_MINIMAP_KEY = 'custom-minimap:play';

const EXIT_LABELS = { area: 'Areas', library: 'My maps', editor: 'Editor' } as const;

/** Tile layers every map must have (the 3D world is built from them; `roofs` is optional). */
const REQUIRED_LAYERS = ['ground', 'decor', 'above'] as const;

/** A person the player could talk to right now. */
interface PersonTarget {
  readonly profile: NpcProfile;
  readonly live: NpcLive;
  readonly position: { readonly x: number; readonly y: number };
}

/** Prompt text shown next to the [E] key cap in the HUD. */
function promptFor(target: Interactable, doorOpen: boolean): string {
  const place = target.place;
  switch (target.kind) {
    case 'sign':
      if (!place) return 'Read sign';
      return place.category === 'stall' || place.category === 'food' || place.category === 'cafe'
        ? `Visit ${placeTitle(place)}`
        : `Read · ${placeTitle(place)}`;
    case 'door': {
      const action = doorOpen ? 'Close door' : 'Open door';
      return place ? `${action} · ${placeTitle(place)}` : action;
    }
    case 'item':
      return `Pick up ${ITEMS[target.itemId].name}`;
  }
}

/**
 * One area on screen. The world itself (movement rules, doors, items, people, the clock) is
 * owned by a session: the game server online, or the same simulation in the browser for maps
 * being play-tested offline. This scene renders the session's state, predicts the local
 * player's movement and sends the player's intents.
 */
export class WorldScene extends Phaser.Scene {
  private source: WorldSource | undefined;
  private loadFailed = false;
  /** Collision mirror for predicting the local player (doors and decorations kept in sync). */
  private grid!: CollisionGrid;
  private player!: Player;
  private controls: InputController | undefined;
  private session: WorldSession | undefined;
  private predictor = new InputPredictor();
  /** The world is attached and running. */
  private ready = false;
  /** The connection was lost; any key returns to the area list. */
  private lost = false;
  private mode: Mode = 'explore';
  private currentTarget: Interactable | undefined;
  private currentNpc: PersonTarget | undefined;
  /** A rider next to you (E asks them for a ride). */
  private currentRider: OtherPlayer | undefined;
  /** The prompt is about scooters (asking for / getting off a ride). */
  private ridePrompt = false;
  private rideKey = '';
  /** A ride request is on screen: N declines it (rather than changing the time of day). */
  private rideRequestOpen = false;
  private lastPrompt: string | null = null;
  private minimapKey: string | null = null;
  private mapData: WorldMapData | undefined;
  private doors = new Map<number, DoorInteractable>();
  private zoomIndex = 0;
  private userZoomed = false;
  private lastWheelZoomAt = 0;
  private lastView = '';
  /** The 3D world (null until loaded, or when it couldn't be built). */
  private world: World3D | null = null;
  /** Resolves once the 3D world is built (null: it couldn't be). */
  private worldLoading: Promise<World3D | null> | null = null;
  /** Shown while the 3D world is being built. */
  private loadingText: Phaser.GameObjects.Text | undefined;
  /** Direction the player last walked (world), for the follow camera. */
  private aim: Vec2 | null = null;
  /** The throw stick (touch): undefined when not held; null while back in the middle. */
  private stickAim: { x: number; y: number; power: number } | null | undefined = undefined;
  /** Direction of the throw being aimed with F (towards the mouse), kept for the release. */
  private keyAim: Vec2 | null = null;
  /** The throw being aimed this frame (world direction + power), drawn as an arrow. */
  private currentAim: AimView | null = null;
  private canThrow = false;
  /** The player keeps facing where they threw for a moment. */
  private throwHeading: { heading: number; until: number } | null = null;
  private cameraModeKey = '';
  /** Hit by an apple: no walking until then (scene time, ms). */
  private stunnedUntil = 0;
  /** Apples this player threw that are still in flight. */
  private readonly ownApples = new Set<number>();
  /** Person the player asked to talk to (until their answer arrives). */
  private pendingTalk: number | null = null;
  /** Person the player is talking to while the dialog is open. */
  private talkingTo: number | null = null;
  /** The Christmas decorations' tiles are blocked (while Christmas is on). */
  private christmasBlocked = false;
  private env: Environment | null = null;
  private clockMinute: number | null = null;
  private items: Partial<Record<ItemId, number>> = {};
  private connection: 'online' | 'reconnecting' = 'online';
  private bubbles: ChatBubbles | undefined;
  private voice: VoiceChat | undefined;
  /** Players whose chat and voice this player has muted (session ids). */
  private muted = new Set<string>();
  private sinceVoiceUpdate = 0;
  /** Players near you with voice on (to tell you when someone switches it on). */
  private readonly voiceOnNear = new Set<string>();
  private readonly voiceNudgedAt = new Map<string, number>();
  private readonly voiceFailedToldAt = new Map<string, number>();
  private sincePlayersUpdate = 0;
  private publishedPeers = 0;
  /** Emotes over heads: speaker key → emoji and when it goes. */
  private readonly emotes = new Map<string, { emoji: string; until: number }>();
  /** Private party room code (null: the public area). */
  private roomCode: string | null = null;
  /** A friend to spawn next to (from an invite link), used once. */
  private near: string | null = null;
  /** What you did this visit, for the summary card when you leave. */
  private stats = { startedAt: 0, distancePx: 0, applesThrown: 0, rides: 0, emotes: 0 };
  private readonly met = new Set<string>();
  private lastPosition: Vec2 | null = null;
  private partyOn = false;
  private wasRiding = false;
  /** Join without the form (switching rooms as the same person). */
  private quickJoin = false;
  /** Bumped on every (re)start, so a connection finishing late can't attach to a newer visit. */
  private generation = 0;

  constructor(private readonly services: GameServices) {
    super({ key: SceneKeys.WORLD });
  }

  init(data: Partial<{ areaId: unknown; custom: CustomWorldData; quickJoin: unknown }>): void {
    // Switching private rooms keeps who you are: no join form.
    this.quickJoin = data.quickJoin === true && this.services.profile.gender !== null;
    this.source = undefined;
    if (data.custom) {
      const { custom } = data;
      this.source = {
        name: custom.name,
        attribution: custom.attribution,
        mapKey: CUSTOM_MAP_KEY,
        minimapKey: CUSTOM_MINIMAP_KEY,
        custom,
      };
    } else if (typeof data.areaId === 'string') {
      const area = this.services.areas.get(data.areaId);
      if (area) {
        this.source = {
          name: area.name,
          attribution: area.attribution ?? null,
          mapKey: mapCacheKey(area.id),
          minimapKey: `minimap:${area.id}`,
          area,
        };
      }
    }
    this.generation++;
    this.loadFailed = false;
    this.ready = false;
    this.lost = false;
    this.mapData = undefined;
    // Objects from a previous visit were destroyed with the scene.
    this.session = undefined;
    this.world = null;
    this.worldLoading = null;
    this.loadingText = undefined;
    this.aim = null;
    this.stunnedUntil = 0;
    this.ownApples.clear();
    this.christmasBlocked = false;
    this.emotes.clear();
    this.met.clear();
    this.lastPosition = null;
    this.partyOn = false;
    this.stats = { startedAt: 0, distancePx: 0, applesThrown: 0, rides: 0, emotes: 0 };
    const invite = takeInviteParams();
    this.roomCode = invite.room === null ? null : normalizeRoomCode(invite.room);
    this.near = invite.near;
    this.env = null;
    this.clockMinute = null;
    this.items = {};
    this.connection = 'online';
    this.bubbles = undefined;
    this.voice = undefined;
    this.muted = new Set();
  }

  preload(): void {
    const area = this.source?.area;
    if (!area || this.cache.tilemap.exists(mapCacheKey(area.id))) return;

    const { width, height } = this.scale;
    const label = this.add
      .text(width / 2, height / 2, `Loading ${area.name}…`, uiTextStyle())
      .setOrigin(0.5);
    const onProgress = (progress: number) => {
      label.setText(`Loading ${area.name}… ${Math.round(progress * 100)}%`);
    };
    const onError = () => {
      this.loadFailed = true;
    };
    this.load.on(Phaser.Loader.Events.PROGRESS, onProgress);
    this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, onError);
    this.load.once(Phaser.Loader.Events.COMPLETE, () => {
      this.load.off(Phaser.Loader.Events.PROGRESS, onProgress);
      this.load.off(Phaser.Loader.Events.FILE_LOAD_ERROR, onError);
      label.destroy();
    });
    this.load.tilemapTiledJSON(mapCacheKey(area.id), mapAssetPath(area.id));
  }

  create(): void {
    const source = this.source;
    if (!source) {
      this.scene.start(SceneKeys.AREA_SELECT);
      return;
    }

    const controls = new InputController(this.input.keyboard);
    this.controls = controls;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      controls.destroy();
      this.controls = undefined;
      this.voice?.dispose();
      this.voice = undefined;
      this.session?.dispose();
      this.session = undefined;
    });

    if (source.custom) {
      // Custom maps change between plays: always start from a fresh cache entry and minimap.
      const clear = () => {
        if (this.cache.tilemap.exists(source.mapKey)) this.cache.tilemap.remove(source.mapKey);
        if (this.textures.exists(source.minimapKey)) this.textures.remove(source.minimapKey);
      };
      clear();
      this.cache.tilemap.add(source.mapKey, {
        format: Phaser.Tilemaps.Formats.TILED_JSON,
        data: source.custom.json,
      });
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, clear);
    }

    const loaded = this.loadFailed ? undefined : this.loadMapData(source);
    if (!loaded) {
      if (this.loadFailed) this.showError(`Could not download the map for ${source.name}.`);
      return;
    }
    const { map: mapData, roads } = loaded;

    let built: ReturnType<WorldScene['buildTilemap']>;
    try {
      built = this.buildTilemap(source);
    } catch (error: unknown) {
      // e.g. a hand-edited map without the game's tileset or layers. Report it instead of
      // letting the exception stop Phaser's frame loop.
      console.error(`Failed to build map "${source.name}"`, error);
      this.children.removeAll(true);
      this.showError(`${source.name} could not be opened.\n\nThe map file is invalid.`);
      return;
    }
    const { map, tileset } = built;
    this.grid = createCollisionGrid(mapData);
    this.mapData = mapData;
    this.doors = new Map(
      mapData.interactables.flatMap((it) => (it.kind === 'door' ? [[it.id, it] as const] : [])),
    );
    // Nobody is placed in the world until they have said who they are.
    this.player = new Player(mapData.spawn);
    this.sincePlayersUpdate = PLAYERS_UPDATE_MS;
    this.stickAim = undefined;
    this.keyAim = null;
    this.currentAim = null;
    this.throwHeading = null;
    this.cameraModeKey = '';
    this.predictor = new InputPredictor();
    this.mode = 'explore';
    this.currentTarget = undefined;
    this.currentNpc = undefined;
    this.pendingTalk = null;
    this.talkingTo = null;
    this.lastPrompt = null;
    this.lastView = '';
    this.minimapKey = source.minimapKey;
    try {
      ensureMinimapTexture(this, this.minimapKey, map, tileset, roads);
    } catch (error: unknown) {
      // The minimap is a convenience; the game stays playable without it.
      console.error('Could not build the minimap', error);
      this.minimapKey = null;
    }

    this.setupZoom();
    this.subscribe();
    this.scene.launch(SceneKeys.UI);
    this.worldLoading = this.loadWorld3d(source, map, tileset, mapData, roads);
    void this.join(source, { map: mapData, roads });
  }

  /** Asks the player's name and gender (prefilled from last time), then joins the world. */
  private async join(source: WorldSource, content: WorldContent): Promise<void> {
    const generation = this.generation;
    const { profile } = this.services;
    let message = `Who are you in ${source.name}?`;
    while (!this.quickJoin) {
      const result = await showForm(this.game, {
        title: `Join ${source.name}`,
        message,
        fields: [
          {
            kind: 'text',
            name: 'name',
            label: 'Name',
            value: profile.name,
            maxLength: PLAYER_NAME.MAX,
            required: true,
          },
          {
            kind: 'select',
            name: 'gender',
            label: 'Gender',
            value: profile.gender ?? '',
            placeholder: 'Choose…',
            required: true,
            options: PLAYER_GENDERS.map((g) => ({ value: g, label: GENDER_LABELS[g] })),
          },
          {
            kind: 'select',
            name: 'look',
            label: 'Outfit',
            value: String(profile.look),
            options: [
              { value: '0', label: 'Surprise me' },
              ...Array.from({ length: Math.max(...Object.values(OUTFITS_PER_GENDER)) }, (_, i) => ({
                value: String(i + 1),
                label: `Outfit ${String(i + 1)}`,
              })),
            ],
          },
        ],
        submitLabel: 'Join',
        cancelLabel: 'Back',
      });
      if (generation !== this.generation || !this.sys.isActive()) return;
      if (result?.action !== 'submit') {
        this.changeArea();
        return;
      }
      const gender = result.values.gender;
      if (!profile.setName(String(result.values.name))) {
        message = `Names are ${PLAYER_NAME.MIN}–${PLAYER_NAME.MAX} letters or digits.`;
        continue;
      }
      if (!isPlayerGender(gender)) {
        message = 'Please choose a gender.';
        continue;
      }
      profile.setGender(gender);
      profile.setLook(Number(result.values.look) || 0);
      break;
    }
    // The 3D world is built while the player fills in the form; wait for it if it isn't yet.
    const world = await this.worldLoading;
    if (generation !== this.generation || !this.sys.isActive() || !world) return;
    this.player.visible = true;
    if (source.area) {
      await this.connect(source.area, content);
    } else {
      this.attach(this.offlineSession(content));
    }
  }

  override update(_time: number, deltaMs: number): void {
    this.step(deltaMs);
    this.render3d(deltaMs);
  }

  private step(deltaMs: number): void {
    const controls = this.controls;
    if (!controls) return;
    // Changing area works even when the map failed to load, so the player is never stuck.
    if (controls.consumeChangeArea()) {
      this.changeArea();
      return;
    }
    const turn = controls.readTurn();
    if (turn !== 0) this.world?.orbit((turn * 2.2 * deltaMs) / 1000, 0);
    if (this.lost) {
      if (controls.consumeInteract() || controls.consumeCancel()) this.changeArea();
      return;
    }
    const session = this.session;
    if (!this.ready || !session) return;
    const { bus } = this.services;
    const zoomStep = controls.consumeZoom();
    if (zoomStep !== null) {
      if (this.mode === 'map') bus.emit('map-zoom-requested', { step: zoomStep });
      else this.applyZoomStep(zoomStep);
    }
    if (controls.consumeToggleMap() && this.mode !== 'dialog')
      bus.emit('map-toggle-requested', null);
    if (controls.consumePlayers() && this.mode !== 'dialog')
      bus.emit('players-toggle-requested', null);
    const interactPressed = controls.consumeInteract();
    const cancelPressed = controls.consumeCancel();
    if (controls.consumeTimeOfDay() && this.mode !== 'dialog' && !this.rideRequestOpen)
      this.requestEnvironment('time');
    if (controls.consumeChristmas() && this.mode !== 'dialog') this.requestEnvironment('christmas');
    const chatPressed = controls.consumeChat();
    if (chatPressed && this.mode === 'explore') this.openChat();
    if (controls.consumeVoice()) this.toggleVoice();
    const emoteKey = controls.consumeEmote();
    const emote = emoteKey === null ? undefined : EMOTES[emoteKey];
    if (emote && this.mode !== 'dialog') this.sendEmote(emote.id);
    if (controls.consumePhoto()) this.takePhoto();

    // Knocked about by an apple: no walking or throwing until they're back on their feet.
    const stunned =
      this.time.now < this.stunnedUntil || (session.self()?.reaction ?? null) !== null;
    this.canThrow = this.mode === 'explore' && !stunned;
    const held = controls.consumeThrow();
    if (held !== null && this.canThrow) {
      this.releaseThrow(
        session,
        this.keyAim ?? FACING_VECTORS[this.player.facing],
        chargePower(held),
      );
    }
    if (!this.canThrow) {
      controls.cancelCharge();
      this.stickAim = undefined;
    }
    this.currentAim = this.canThrow ? this.readAim() : null;
    if (this.currentAim && !this.player.isWalking) this.player.face(this.currentAim);

    // Scooters: R (or the Ride button) gets on / off; a passenger can't steer.
    const before = session.self();
    const riding = before?.riding ?? false;
    const passenger = (before?.driver ?? null) !== null;
    if (controls.consumeRide() && this.mode === 'explore') this.toggleRide(session);
    this.trackVisit(session);
    this.player.setRiding(riding);
    this.publishRide(riding, passenger);

    // Predict the local player, then let the authority have the final word.
    const move: { keys: MoveInput; dir: number | undefined } =
      this.mode === 'explore' && !stunned && !passenger
        ? this.relativeMove(controls.readMove(), controls.readStick())
        : { keys: NO_KEYS, dir: undefined };
    const input = move.keys;
    const walking = input.up || input.down || input.left || input.right;
    // The default camera swings round behind the player as they walk forwards.
    this.world?.follow(walking ? this.aim : null, deltaMs / 1000);
    this.publishCameraMode();
    const frames = this.predictor.frames(input, deltaMs, move.dir);
    this.player.applyFrames(frames, this.grid);
    session.sendInputs(frames);
    session.update(deltaMs);
    const authority = session.self();
    if (authority) {
      const corrected = this.predictor.reconcile(authority, (from, f) =>
        stepPlayer(from, f.keys, f.dt, this.grid, f.dir, authority.riding),
      );
      if (corrected) this.player.correct(corrected);
    }

    this.updateChatAndVoice(session, deltaMs);

    if (this.mode === 'map') {
      if (cancelPressed) bus.emit('map-toggle-requested', null);
      this.publishView();
      return;
    }
    if (this.mode === 'dialog') {
      if (interactPressed || cancelPressed || chatPressed) bus.emit('dialog-closed', null);
      return;
    }

    this.updateTarget();
    if (interactPressed && (session.self()?.driver ?? null) !== null) {
      session.ride(false);
    } else if (interactPressed && this.currentRider) {
      session.requestRide(this.currentRider.id);
    } else if (interactPressed && this.currentNpc) {
      this.pendingTalk = this.currentNpc.profile.id;
      session.talk(this.currentNpc.profile.id);
    } else if (interactPressed && this.currentTarget) {
      this.pendingTalk = null;
      session.interact(this.currentTarget.id);
    }
    this.publishView();
  }

  /** Builds the 3D world (behind the join form); says so on screen, or why it failed. */
  private async loadWorld3d(
    source: WorldSource,
    map: Phaser.Tilemaps.Tilemap,
    tileset: Phaser.Tilemaps.Tileset,
    mapData: WorldMapData,
    roads: readonly RoadPath[],
  ): Promise<World3D | null> {
    const generation = this.generation;
    const cached: unknown = this.cache.tilemap.get(source.mapKey);
    const json =
      typeof cached === 'object' && cached !== null && 'data' in cached ? cached.data : undefined;
    const { width, height } = this.scale;
    this.loadingText = this.add
      .text(width / 2, height / 2, `Building ${source.name} in 3D…`, uiTextStyle())
      .setOrigin(0.5);
    const world = await World3D.create({
      scene: this,
      map,
      tileset,
      mapData,
      json,
      roads,
      isCurrent: () => generation === this.generation && this.sys.isActive(),
    });
    if (generation !== this.generation || !this.sys.isActive()) return null;
    this.loadingText.destroy();
    this.loadingText = undefined;
    if (!world) {
      this.showError(
        `${source.name} could not be shown in 3D.\n\n` +
          'This game needs WebGL: try another browser or turn on hardware acceleration.',
      );
      return null;
    }
    this.world = world;
    world.setZoom(ZOOM_LEVELS[this.zoomIndex] ?? 1);
    this.resetCamera();
    const session = this.session;
    if (session) world.renderers.setCelebrations(session.festival, session.christmas);
    return world;
  }

  /** Feeds the 3D world what happens this frame (it renders behind the HUD). */
  private render3d(deltaMs: number): void {
    const world = this.world;
    if (!world) return;
    const session = this.session;
    const position = this.player.position;
    world.frame(deltaMs / 1000, {
      focus: position,
      self: this.player.visible
        ? {
            key: this.selfKey(),
            x: position.x,
            y: position.y,
            facing: this.player.facing,
            moving: this.player.isWalking,
            reaction: session?.self()?.reaction ?? null,
            gender: this.services.profile.gender ?? 'male',
            name: this.services.profile.name,
            heading: this.selfHeading(),
            riding: session?.self()?.riding ?? false,
            driver: session?.self()?.driver ?? null,
            look: this.services.profile.look,
            kudos: session?.self()?.kudos ?? 0,
            hits: session?.self()?.hits ?? 0,
          }
        : null,
      others: session ? [...session.others()] : [],
      people: session?.people ?? [],
      npc: (id) => session?.npc(id),
      isDoorOpen: (id) => session?.isDoorOpen(id) ?? false,
      isCollected: (id) => session?.isCollected(id) ?? false,
      target: this.currentNpc?.position ?? this.currentTarget?.position ?? null,
      chat: this.bubbles?.lines() ?? NO_LINES,
      emotes: this.emoteLines(),
      party: this.partyOn,
      env: this.env,
      aim: this.currentAim,
      vehicles: {
        profiles: session?.vehicles ?? [],
        live: (id) => session?.vehicle(id),
      },
    });
  }

  private selfKey(): string {
    return this.session?.selfId ?? LOCAL_PLAYER_ID;
  }

  /**
   * Keys and the move stick are relative to the screen: in 3D, "up" walks away from the camera
   * whichever way it faces. The walking direction is exact (any angle, sent as `dir`); the keys
   * sent with it are the nearest of the 8 directions (they only say "moving", and which way
   * for older code paths).
   */
  private relativeMove(
    move: MoveInput,
    stick: Vec2 | null,
  ): { keys: MoveInput; dir: number | undefined } {
    const kx = (move.right ? 1 : 0) - (move.left ? 1 : 0);
    const ky = (move.down ? 1 : 0) - (move.up ? 1 : 0);
    const sx = stick ? stick.x : kx;
    const sy = stick ? stick.y : ky;
    if (sx === 0 && sy === 0) return { keys: move, dir: undefined };
    const world = this.world?.toWorld(sx, sy) ?? { x: sx, y: sy };
    const exact = unit(world.x, world.y);
    if (!exact) return { keys: move, dir: undefined };
    this.aim = exact;
    const octant = Math.round(Math.atan2(exact.y, exact.x) / (Math.PI / 4));
    const dx = Math.round(Math.cos((octant * Math.PI) / 4));
    const dy = Math.round(Math.sin((octant * Math.PI) / 4));
    return {
      keys: { up: dy < 0, down: dy > 0, left: dx < 0, right: dx > 0 },
      dir: encodeDirection(exact),
    };
  }

  /** The throw being aimed: the throw stick (touch) or F held towards the mouse (desktop). */
  private readAim(): AimView | null {
    const stick = this.stickAim;
    if (stick !== undefined) {
      if (stick === null) return null;
      const w = this.world?.toWorld(stick.x, stick.y) ?? { x: stick.x, y: stick.y };
      const dir = unit(w.x, w.y);
      return dir ? { x: dir.x, y: dir.y, power: stick.power } : null;
    }
    const charge = this.controls?.chargeLevel() ?? null;
    if (charge === null) return null;
    const dir = this.mouseAim() ?? this.keyAim ?? FACING_VECTORS[this.player.facing];
    this.keyAim = dir;
    return { x: dir.x, y: dir.y, power: charge };
  }

  /** Direction from the player to the ground under the mouse (null on touch or too close). */
  private mouseAim(): Vec2 | null {
    const pointer = this.input.activePointer;
    if (pointer.wasTouch) return null;
    const ground = this.world?.groundAt(pointer.x, pointer.y);
    if (!ground) return null;
    const me = this.player.position;
    const dx = ground.x - me.x;
    const dy = ground.y - me.y;
    return Math.hypot(dx, dy) < 6 ? null : unit(dx, dy);
  }

  /** Throws exactly where aimed; the player turns that way. */
  private releaseThrow(session: WorldSession, dir: Vec2, power: number): void {
    session.throwApple(dir.x, dir.y, power);
    this.player.face(dir);
    this.throwHeading = { heading: Math.atan2(dir.x, dir.y), until: this.time.now + 600 };
    this.keyAim = null;
  }

  private cancelThrow(): void {
    this.stickAim = undefined;
    this.keyAim = null;
    this.services.bus.emit('toast', { text: 'Throw cancelled' });
  }

  /** Where the player's 3D character faces: the aim, or the throw just made. */
  private selfHeading(): number | null {
    const aim = this.currentAim;
    if (aim) return Math.atan2(aim.x, aim.y);
    const thrown = this.throwHeading;
    return thrown && this.time.now < thrown.until ? thrown.heading : null;
  }

  /** Tells the HUD whether to show the camera button, and if the camera follows by itself. */
  private publishCameraMode(): void {
    const world = this.world;
    const available = world !== null;
    const following = world?.isFollowing ?? true;
    const key = `${String(available)}|${String(following)}`;
    if (key === this.cameraModeKey) return;
    this.cameraModeKey = key;
    this.services.bus.emit('camera-mode', { available, following });
  }

  /** Back to the default camera: behind the player, following them. */
  private resetCamera(): void {
    this.world?.resetCamera(this.aim ?? FACING_VECTORS[this.player.facing]);
  }

  /** Gets on or off your scooter (a passenger hops off). */
  private toggleRide(session: WorldSession): void {
    const me = session.self();
    if (!me) return;
    if (me.driver !== null) session.ride(false);
    else session.ride(!me.riding);
  }

  /** Tells the HUD whether you're riding (for the Ride button). */
  private publishRide(riding: boolean, passenger: boolean): void {
    const key = `${String(riding)}|${String(passenger)}`;
    if (key === this.rideKey) return;
    this.rideKey = key;
    this.services.bus.emit('ride-state', { riding, passenger });
    // Riding changes what you can do with E (ask for a ride, get off).
    this.updateTarget(true);
  }

  /** Horns and accidents: drawn in 3D; a word for you when you (or someone near) are hit. */
  private onTraffic(event: TrafficEvent): void {
    const self = this.selfKey();
    this.world?.renderers.onTraffic(event, self);
    if (event.type !== 'accident') return;
    const kind = this.session?.vehicles.find((v) => v.id === event.vehicle)?.kind ?? 'car';
    const what = kind === 'bike' ? 'scooter' : 'car';
    const { bus } = this.services;
    if (event.player === self) {
      this.stunnedUntil = this.time.now + TRAFFIC.STUN_MS[event.reaction];
      this.player.idle();
      this.controls?.cancelCharge();
      this.stickAim = undefined;
      bus.emit('toast', {
        text:
          event.reaction === 'fall'
            ? `Crash! A ${what} knocked you down. Watch the traffic!`
            : `Ouch! A ${what} bumped into you.`,
      });
      return;
    }
    const me = this.player.position;
    if (Math.hypot(event.x - me.x, event.y - me.y) > NEAR_ACCIDENT_PX) return;
    const name =
      [...(this.session?.others() ?? [])].find((p) => p.id === event.player)?.name ?? 'Someone';
    bus.emit('toast', { text: `${name} was hit by a ${what}!` });
  }

  /** Apples in flight and hits: drawn in 3D, with a word for you when you hit or get hit. */
  private onApple(event: ThrowEvent): void {
    const self = this.selfKey();
    this.world?.renderers.onApple(event, self);
    const { bus } = this.services;
    if (event.type === 'thrown') {
      if (event.by === self) {
        this.ownApples.add(event.id);
        this.stats.applesThrown++;
      }
      return;
    }
    if (event.type === 'landed') {
      this.ownApples.delete(event.id);
      return;
    }
    const mine = this.ownApples.delete(event.id);
    if (event.target.kind === 'player' && event.target.id === self) {
      this.stunnedUntil = this.time.now + THROW.REACTION_MS[event.reaction];
      this.player.idle();
      bus.emit('toast', { text: HIT_ME_TEXT[event.reaction] });
      return;
    }
    if (!mine) return;
    const name =
      event.target.kind === 'npc'
        ? (this.session?.people.find((p) => p.id === event.target.id)?.name ?? 'them')
        : ([...(this.session?.others() ?? [])].find((p) => p.id === event.target.id)?.name ??
          'them');
    bus.emit('toast', { text: HIT_THEM_TEXT[event.reaction](name) });
  }

  /** Joins the area on the game server; without a server the area is played offline. */
  private async connect(area: AreaDefinition, content: WorldContent): Promise<void> {
    const { bus, profile } = this.services;
    const generation = this.generation;
    bus.emit('toast', { text: 'Connecting to the game server…' });
    let session: WorldSession;
    try {
      session = await OnlineSession.connect(GAME_SERVER_URL, {
        areaId: area.id,
        name: profile.name,
        gender: profile.gender ?? 'male',
        room: this.roomCode ?? '',
        look: profile.look,
        ...(this.near === null ? {} : { near: this.near }),
      });
      this.near = null;
    } catch (error: unknown) {
      console.warn('Playing offline: could not join the game server', error);
      session = this.offlineSession(content);
      bus.emit('toast', { text: "Couldn't reach the game server: playing offline." });
    }
    // The player may have left while we were connecting.
    if (generation !== this.generation || !this.sys.isActive() || this.session) {
      session.dispose();
      return;
    }
    this.attach(session);
  }

  private offlineSession(content: WorldContent): LocalSession {
    return new LocalSession(content, this.services.environment.get(), this.services.profile.name);
  }

  /** Builds everything that depends on the world's state, then starts playing. */
  private attach(session: WorldSession): void {
    if (!this.mapData) return;
    this.session = session;
    session.start(this.listener());
    // The street festival is always on: its stalls block their tiles (for prediction too).
    for (const stall of session.festival.stalls) {
      this.grid.setDynamicBlocked(stall.x, stall.y, true);
    }
    this.world?.renderers.setCelebrations(session.festival, session.christmas);
    for (const door of this.doors.values()) {
      setDoorOpen(this.grid, door, session.isDoorOpen(door.id));
    }
    this.bubbles = new ChatBubbles();
    if (session.voice) {
      this.voice = new VoiceChat(
        session.voice,
        (to, kind, sdp) => {
          session.signal(to, kind, sdp);
        },
        (state) => {
          session.setVoice(state === 'on');
          this.publishVoice();
        },
        (id, event) => {
          this.onVoicePeer(id, event);
        },
      );
    }
    const self = session.self();
    if (self) this.player.correct({ x: self.x, y: self.y });
    this.ready = true;
    this.publishState();
  }

  private listener(): SessionListener {
    const { bus } = this.services;
    return {
      dialog: (message) => {
        this.mode = 'dialog';
        this.player.idle();
        this.talkingTo = this.pendingTalk;
        this.pendingTalk = null;
        bus.emit('dialog-opened', message);
      },
      toast: (text) => {
        this.pendingTalk = null;
        bus.emit('toast', { text });
      },
      inventory: (items) => {
        this.items = items;
        bus.emit('inventory-changed', { items });
      },
      door: (id, open) => {
        const door = this.doors.get(id);
        if (door) setDoorOpen(this.grid, door, open);
        this.updateTarget(true);
      },
      collected: () => {
        this.updateTarget(true);
      },
      environment: (env, clockMinute) => {
        this.applyEnvironment(env, clockMinute);
      },
      chat: (message) => {
        const self = message.from === this.session?.selfId;
        if (!self && this.muted.has(message.from)) return;
        const whisper = message.to !== undefined;
        // Private messages stay in the chat box (no bubble for everyone to read).
        if (!whisper) this.bubbles?.say(self ? SELF : message.from, message.text, this.time.now);
        bus.emit('chat-line', {
          id: message.from,
          name: message.name,
          text: message.text,
          self,
          to: whisper ? { id: message.to, name: message.toName ?? 'them' } : null,
        });
        if (whisper && !self) bus.emit('toast', { text: `✉ Private message from ${message.name}` });
      },
      signal: (message) => {
        if (this.muted.has(message.from) && message.kind !== 'bye') return;
        void this.voice?.handleSignal(message.from, message.kind, message.sdp);
      },
      apple: (event) => {
        this.onApple(event);
      },
      traffic: (event) => {
        this.onTraffic(event);
      },
      emote: (from, emote) => {
        this.showEmote(
          from === this.session?.selfId || from === LOCAL_PLAYER_ID ? SELF : from,
          emote,
        );
      },
      rideRequest: (from, name) => {
        bus.emit('ride-request', { from, name });
      },
      connection: (state) => {
        this.connection = state;
        // The server forgets voice on a drop; say it's on again once back.
        if (state === 'online' && this.voice?.enabled) this.session?.setVoice(true);
        bus.emit('toast', {
          text: state === 'online' ? 'Reconnected' : 'Connection lost. Reconnecting…',
        });
        this.publishStatus();
      },
      disconnected: () => {
        this.onDisconnected();
      },
    };
  }

  private subscribe(): void {
    const { bus } = this.services;
    const subscriptions = [
      bus.on('dialog-closed', () => {
        this.mode = 'explore';
        if (this.talkingTo !== null) {
          this.session?.endTalk();
          this.talkingTo = null;
        }
      }),
      bus.on('ui-ready', () => {
        this.cameraModeKey = '';
        this.rideKey = '';
        this.publishState();
      }),
      bus.on('teleport-requested', ({ x, y }) => {
        if (this.ready && this.mode !== 'dialog') this.session?.teleport(x, y);
      }),
      bus.on('zoom-requested', ({ step }) => {
        this.applyZoomStep(step);
      }),
      bus.on('touch-move', ({ move, vector }) => {
        this.controls?.setVirtualMove(move, vector);
      }),
      bus.on('touch-action', ({ action }) => {
        this.controls?.press(action);
      }),
      bus.on('camera-drag', ({ dx, dy }) => {
        this.world?.orbit(-dx * 0.008, dy * 0.005);
      }),
      bus.on('camera-reset-requested', () => {
        this.resetCamera();
      }),
      bus.on('ride-toggle-requested', () => {
        if (this.ready && this.session && this.mode === 'explore') this.toggleRide(this.session);
      }),
      bus.on('ride-answer', ({ from, accept }) => {
        this.session?.answerRide(from, accept);
      }),
      bus.on('ride-request-open', ({ open }) => {
        this.rideRequestOpen = open;
      }),
      bus.on('throw-aim', ({ aim }) => {
        this.stickAim = this.canThrow ? aim : undefined;
      }),
      bus.on('throw-release', () => {
        const held = this.stickAim;
        const aim = this.currentAim;
        this.stickAim = undefined;
        if (held === undefined) return;
        const session = this.session;
        if (held !== null && aim && session && this.canThrow) {
          this.releaseThrow(session, aim, aim.power);
        } else {
          this.cancelThrow();
        }
      }),
      bus.on('environment-change-requested', ({ kind }) => {
        this.requestEnvironment(kind);
      }),
      bus.on('chat-send-requested', ({ text, to }) => {
        if (this.ready) this.session?.chat(text, to ?? undefined);
      }),
      bus.on('mute-toggle-requested', ({ id, name }) => {
        this.toggleMute(id, name);
      }),
      bus.on('emote-requested', ({ emote }) => {
        this.sendEmote(emote);
      }),
      bus.on('photo-requested', () => {
        this.takePhoto();
      }),
      bus.on('invite-requested', () => {
        this.invite();
      }),
      bus.on('room-requested', ({ mode }) => {
        this.switchRoom(mode);
      }),
      bus.on('kudos-requested', ({ id }) => {
        if (this.ready) this.session?.kudos(id);
      }),
      bus.on('gift-requested', ({ id, item }) => {
        if (this.ready) this.session?.gift(id, item);
      }),
      bus.on('report-requested', ({ id, name }) => {
        void this.reportPlayer(id, name);
      }),
      bus.on('block-toggle-requested', ({ id, name }) => {
        this.toggleMute(id, name);
      }),
      bus.on('voice-toggle-requested', () => {
        this.toggleVoice();
      }),
      bus.on('environment-changed', (env) => {
        // The player's own choice only rules offline; online the world clock does.
        if (this.session instanceof LocalSession) this.session.setEnvironment(env);
      }),
      bus.on('map-visibility-changed', ({ open }) => {
        if (open && this.mode === 'explore') this.mode = 'map';
        else if (!open && this.mode === 'map') this.mode = 'explore';
        if (open) this.player.idle();
      }),
    ];
    const onWheel = (_p: unknown, _over: unknown, _dx: number, dy: number) => {
      const now = this.time.now;
      // With the full-screen map open, the wheel zooms the map (UIScene) instead.
      if (this.mode === 'map') return;
      if (dy === 0 || now - this.lastWheelZoomAt < WHEEL_ZOOM_COOLDOWN_MS) return;
      this.lastWheelZoomAt = now;
      this.applyZoomStep(dy > 0 ? -1 : 1);
    };
    this.input.on(Phaser.Input.Events.POINTER_WHEEL, onWheel);
    // Right-click while aiming with F cancels the throw (and never opens the browser menu).
    this.input.mouse?.disableContextMenu();
    const onRightClick = (pointer: Phaser.Input.Pointer) => {
      if (pointer.rightButtonDown() && this.controls?.cancelCharge()) this.cancelThrow();
    };
    this.input.on(Phaser.Input.Events.POINTER_DOWN, onRightClick);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      for (const off of subscriptions) off();
      this.input.off(Phaser.Input.Events.POINTER_WHEEL, onWheel);
      this.input.off(Phaser.Input.Events.POINTER_DOWN, onRightClick);
    });
  }

  /** N / X keys and the HUD buttons: offline they change the world, online they explain. */
  private requestEnvironment(kind: 'time' | 'christmas'): void {
    if (!this.ready) return;
    if (this.session instanceof LocalSession) {
      if (kind === 'time') this.services.environment.cycleTimeOfDay();
      else this.services.environment.toggleChristmas();
      return;
    }
    const clock = this.clockMinute === null ? '' : ` It's ${formatClock(this.clockMinute)} there.`;
    const text =
      kind === 'time'
        ? `Online, day and night follow the clock in Hyderabad.${clock}`
        : 'Online, Christmas is celebrated all through December.';
    this.services.bus.emit('toast', { text });
  }

  private onDisconnected(): void {
    this.ready = false;
    this.lost = true;
    this.voice?.dispose();
    this.voice = undefined;
    this.session?.dispose();
    this.session = undefined;
    this.player.idle();
    this.publishStatus();
    this.services.bus.emit('dialog-opened', {
      title: 'Disconnected',
      text: 'Lost the connection to the game server.\n\nPress E to go back to the areas.',
    });
  }

  /** Named places for the world map; the Christmas celebration is listed while it is on. */
  private publishPlaces(): void {
    const places = (this.mapData?.interactables ?? []).flatMap((it) =>
      it.place && it.place.category !== 'house'
        ? [{ x: it.position.x, y: it.position.y, ...it.place }]
        : [],
    );
    const tree = this.session?.christmas.tree;
    if (tree && this.env?.christmas) {
      places.push({ ...tileCentre(tree), category: 'community', name: 'Christmas celebration' });
    }
    this.services.bus.emit('places-ready', { places });
  }

  /** Lighting and decorations for the world's time of day and festival. */
  private applyEnvironment(env: Environment, clockMinute: number | null): void {
    const previous = this.env;
    this.env = env;
    this.clockMinute = clockMinute;
    this.setChristmasBlocked(env.christmas);
    this.updateTarget(true);
    const { bus } = this.services;
    bus.emit('world-environment', { env, clockMinute });
    if (previous?.christmas !== env.christmas) this.publishPlaces();
    if (!previous) return;
    if (previous.christmas !== env.christmas) {
      bus.emit('toast', {
        text: env.christmas
          ? 'Merry Christmas! Find the big tree and Santa.'
          : 'Christmas decorations off',
      });
    } else if (previous.timeOfDay !== env.timeOfDay) {
      bus.emit('toast', { text: TIME_OF_DAY_LABELS[env.timeOfDay] });
    }
  }

  /** The big Christmas tree and cake stall block their tiles only while Christmas is on. */
  private setChristmasBlocked(blocked: boolean): void {
    const plan = this.session?.christmas;
    if (!plan || blocked === this.christmasBlocked) return;
    this.christmasBlocked = blocked;
    for (const p of plan.blocked) this.grid.setDynamicBlocked(p.x, p.y, blocked);
  }

  private applyZoomStep(step: ZoomStep): void {
    if (step === 0) {
      this.userZoomed = false;
      this.zoomIndex = defaultZoomIndex(this.scale.width, this.scale.height);
      this.resetCamera();
    } else {
      this.userZoomed = true;
      this.zoomIndex = stepZoomIndex(this.zoomIndex, step);
    }
    this.applyZoom();
  }

  private applyZoom(): void {
    const zoom = ZOOM_LEVELS[this.zoomIndex] ?? 1;
    this.world?.setZoom(zoom);
    this.services.bus.emit('zoom-changed', { zoom });
  }

  /**
   * Sends the player and the area around them (the screen's size at the current zoom, as on
   * the HUD's maps) to the UI when they change.
   */
  private publishView(force = false): void {
    const { x, y } = this.player.position;
    const zoom = ZOOM_LEVELS[this.zoomIndex] ?? 1;
    const { widthPx, heightPx } = this.grid;
    const width = Math.min(widthPx, this.scale.width / zoom);
    const height = Math.min(heightPx, this.scale.height / zoom);
    const view = {
      x: Phaser.Math.Clamp(x - width / 2, 0, widthPx - width),
      y: Phaser.Math.Clamp(y - height / 2, 0, heightPx - height),
      width,
      height,
    };
    const key = [x, y, view.x, view.y, view.width, view.height].map(Math.round).join(',');
    if (!force && key === this.lastView) return;
    this.lastView = key;
    this.services.bus.emit('view-changed', {
      player: { x, y },
      view,
      worldWidth: widthPx,
      worldHeight: heightPx,
    });
  }

  /** Emotes still showing, as the renderer wants them (expired ones are dropped). */
  private emoteLines(): ReadonlyMap<string, string> {
    const now = this.time.now;
    const out = new Map<string, string>();
    for (const [key, e] of this.emotes) {
      if (now >= e.until) this.emotes.delete(key);
      else out.set(key, e.emoji);
    }
    return out;
  }

  private showEmote(key: string, emote: EmoteId): void {
    this.emotes.set(key, { emoji: emoteOf(emote).emoji, until: this.time.now + SOCIAL.EMOTE_MS });
  }

  private sendEmote(emote: EmoteId): void {
    const session = this.session;
    if (!this.ready || !session) return;
    this.stats.emotes++;
    session.emote(emote);
  }

  /** Photo mode: the 3D world as it is on screen, captioned, to share or save. */
  private takePhoto(): void {
    const shot = this.world?.renderers.snapshot();
    if (!shot) {
      this.services.bus.emit('toast', { text: 'The camera is not ready yet.' });
      return;
    }
    const where = this.source?.name ?? 'LifeSim';
    const date = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    void showPhoto(shot, `${this.services.profile.name} in ${where} · ${date}`);
  }

  /** Shares a link that brings friends to this area (and private room), next to you. */
  private invite(): void {
    const area = this.source?.area;
    const { bus, profile } = this.services;
    if (!area) {
      bus.emit('toast', { text: 'Invites work in the shared areas, not in your own maps.' });
      return;
    }
    const url = inviteLink(area.id, this.roomCode, profile.name);
    const text = this.roomCode
      ? `Join my private party in ${area.name} on LifeSim! Room ${this.roomCode}.`
      : `Come hang out with me in ${area.name} on LifeSim!`;
    void shareText('LifeSim', text, url).then((outcome) => {
      if (outcome === 'copied')
        bus.emit('toast', { text: 'Invite link copied: paste it to your friends' });
      else if (outcome === 'opened') bus.emit('toast', { text: 'Send the invite on WhatsApp' });
      else if (outcome === 'failed') bus.emit('toast', { text: 'Invite not sent' });
    });
  }

  /** Starts a private party room (a fresh copy of this area for you and your friends), or leaves it. */
  private switchRoom(mode: 'new' | 'leave'): void {
    const area = this.source?.area;
    if (!area) {
      this.services.bus.emit('toast', { text: 'Private rooms work in the shared areas.' });
      return;
    }
    const code = mode === 'new' ? makeRoomCode() : null;
    showRoomInUrl(area.id, code);
    // Restart the visit in the other room (the URL now says which one), as the same person.
    this.scene.stop(SceneKeys.UI);
    this.scene.restart({ areaId: area.id, quickJoin: true });
    if (code) {
      this.services.bus.emit('toast', {
        text: `Private room ${code}: invite friends with 📨`,
      });
    }
  }

  /** Asks why, then reports a player to the moderators; they are also muted for you. */
  private async reportPlayer(id: string, name: string): Promise<void> {
    const session = this.session;
    if (!session?.online) return;
    const result = await showForm(this.game, {
      title: `Report ${name}`,
      message: 'Tell the moderators what happened. They are also muted for you.',
      fields: [
        {
          kind: 'select',
          name: 'reason',
          label: 'Reason',
          value: 'harassment',
          options: [
            { value: 'harassment', label: 'Harassment or bullying' },
            { value: 'hate', label: 'Hate speech' },
            { value: 'spam', label: 'Spam' },
            { value: 'inappropriate', label: 'Inappropriate name or content' },
            { value: 'cheating', label: 'Cheating' },
            { value: 'other', label: 'Something else' },
          ],
        },
        { kind: 'text', name: 'details', label: 'Details (optional)', value: '', maxLength: 120 },
      ],
      submitLabel: 'Report',
      cancelLabel: 'Cancel',
    });
    if (result?.action !== 'submit' || this.session !== session) return;
    const details = String(result.values.details).trim();
    const reason = `${String(result.values.reason)}${details ? `: ${details}` : ''}`;
    session.report(id, reason);
    if (!this.muted.has(id)) this.toggleMute(id, name);
  }

  /** Distance walked, rides taken and players met, and the hourly street party. */
  private trackVisit(session: WorldSession): void {
    if (this.stats.startedAt === 0) this.stats.startedAt = this.time.now;
    const here = this.player.position;
    const last = this.lastPosition;
    // Teleports don't count as exploring.
    if (last) {
      const step = Math.hypot(here.x - last.x, here.y - last.y);
      if (step < TELEPORT_STEP_PX) this.stats.distancePx += step;
    }
    this.lastPosition = { x: here.x, y: here.y };
    const riding = session.self()?.riding ?? false;
    if (riding && !this.wasRiding) this.stats.rides++;
    this.wasRiding = riding;
    for (const p of session.others()) {
      if (Math.hypot(p.position.x - here.x, p.position.y - here.y) <= CHAT.RANGE_PX)
        this.met.add(p.id);
    }
    const party = this.clockMinute !== null && isPartyTime(this.clockMinute);
    if (party !== this.partyOn) {
      this.partyOn = party;
      if (party) {
        this.services.bus.emit('toast', {
          text: '🎉 Street party! Fireworks for 5 minutes: dance with 💃 (key 4)',
        });
      }
    }
  }

  /** The visit summary card (when leaving an area): what you did, to share. */
  private showSummary(): void {
    const session = this.session;
    const source = this.source;
    if (!session || !source || this.stats.startedAt === 0) return;
    const stats: VisitStats = {
      seconds: (this.time.now - this.stats.startedAt) / 1000,
      distancePx: this.stats.distancePx,
      playersMet: this.met.size,
      applesThrown: this.stats.applesThrown,
      hits: session.self()?.hits ?? 0,
      rides: this.stats.rides,
      emotes: this.stats.emotes,
      kudos: session.self()?.kudos ?? 0,
    };
    this.stats.startedAt = 0;
    const lines = visitSummary(source.name, stats);
    const area = source.area;
    void showForm(this.game, {
      title: 'Your visit',
      message: lines.join('\n'),
      fields: [],
      submitLabel: area ? 'Share' : 'Done',
      cancelLabel: 'Close',
    }).then((result) => {
      if (result?.action !== 'submit' || !area) return;
      void shareText(
        'LifeSim',
        `My LifeSim visit: ${lines.join(' · ')}. Come play!`,
        inviteLink(area.id, null, this.services.profile.name),
      );
    });
  }

  private changeArea(): void {
    this.showSummary();
    this.scene.stop(SceneKeys.UI);
    const returnTo = this.source?.custom?.returnTo;
    if (returnTo === 'editor') {
      // The editor slept during the play-test; wake it with its undo history intact.
      this.voice?.dispose();
      this.voice = undefined;
      this.session?.dispose();
      this.session = undefined;
      this.scene.wake(SceneKeys.EDITOR);
      this.scene.wake(SceneKeys.EDITOR_UI);
      this.scene.stop();
    } else if (returnTo === 'library') {
      this.scene.start(SceneKeys.MAP_LIBRARY);
    } else {
      this.scene.start(SceneKeys.AREA_SELECT);
    }
  }

  private loadMapData(source: WorldSource): { map: WorldMapData; roads: RoadPath[] } | undefined {
    const cached: unknown = this.cache.tilemap.get(source.mapKey);
    const raw =
      typeof cached === 'object' && cached !== null && 'data' in cached ? cached.data : undefined;
    try {
      return { map: parseWorldMap(raw), roads: parseRoads(raw) };
    } catch (error: unknown) {
      console.error(`Failed to parse map "${source.name}"`, error);
      const invalid = error instanceof MapParseError || error instanceof RoadLayerError;
      const detail = invalid ? '\n\nThe map file is invalid.' : '';
      this.showError(`${source.name} could not be opened.${detail}`);
      return undefined;
    }
  }

  private showError(message: string): void {
    const { width, height } = this.scale;
    const exit = EXIT_LABELS[this.source?.custom?.returnTo ?? 'area'].toLowerCase();
    this.add
      .text(
        width / 2,
        height / 2,
        `${message}\n\nPress M to go back to ${exit}.`,
        uiTextStyle({ color: '#ff8a80', align: 'center' }),
      )
      .setOrigin(0.5);
  }

  /**
   * Loads the map's tiles as data (the 3D world and the minimap are built from them) and checks
   * it has the game's tileset and layers.
   */
  private buildTilemap(source: WorldSource): {
    map: Phaser.Tilemaps.Tilemap;
    tileset: Phaser.Tilemaps.Tileset;
  } {
    // insertNull keeps memory low on large real-world maps: empty cells are null, not Tile objects.
    const map = this.make.tilemap({ key: source.mapKey, insertNull: true });
    const tileset = map.addTilesetImage(TILED_TILESET_NAME, AssetKeys.TILESET_WORLD);
    if (!tileset) throw new Error(`Tileset "${TILED_TILESET_NAME}" not found in map`);
    for (const name of REQUIRED_LAYERS) {
      if (!map.getLayer(name)) throw new Error(`Tile layer "${name}" not found in map`);
    }
    return { map, tileset };
  }

  private setupZoom(): void {
    // Follow the screen size until the player picks a zoom; their choice persists across areas.
    const onResize = () => {
      if (!this.userZoomed) this.zoomIndex = defaultZoomIndex(this.scale.width, this.scale.height);
      this.applyZoom();
      this.loadingText?.setPosition(this.scale.width / 2, this.scale.height / 2);
    };
    onResize();
    this.scale.on(Phaser.Scale.Events.RESIZE, onResize);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, onResize);
    });
  }

  /** Pushes the full current state to the UI (initial load, or after the UI (re)subscribes). */
  private publishState(): void {
    const source = this.source;
    if (!this.mapData || !source) return;
    const { bus } = this.services;
    bus.emit('area-entered', {
      name: source.name,
      attribution: source.attribution,
      exitLabel: EXIT_LABELS[source.custom?.returnTo ?? 'area'],
    });
    this.publishStatus();
    bus.emit('inventory-changed', { items: this.items });
    bus.emit('prompt-changed', { text: this.lastPrompt });
    bus.emit('zoom-changed', { zoom: ZOOM_LEVELS[this.zoomIndex] ?? 1 });
    if (this.env) bus.emit('world-environment', { env: this.env, clockMinute: this.clockMinute });
    if (this.minimapKey) {
      bus.emit('minimap-ready', {
        textureKey: this.minimapKey,
        widthTiles: this.grid.widthTiles,
        heightTiles: this.grid.heightTiles,
      });
    }
    this.publishPlaces();
    bus.emit('room-changed', { code: source.area ? this.roomCode : null });
    this.publishView(true);
  }

  private publishStatus(): void {
    const connection: ConnectionStatus = this.session?.online ? this.connection : 'offline';
    const { profile } = this.services;
    this.services.bus.emit('player-status', {
      name: profile.name,
      gender: profile.gender ?? 'male',
      connection,
    });
    this.services.bus.emit('chat-available', { available: connection !== 'offline' });
    this.publishVoice();
  }

  private publishVoice(): void {
    this.publishedPeers = this.voice?.connectedCount ?? 0;
    this.services.bus.emit('voice-state', {
      state: this.voice?.state ?? 'unavailable',
      peers: this.publishedPeers,
    });
  }

  private openChat(): void {
    if (this.session?.online) this.services.bus.emit('chat-open-requested', null);
    else
      this.services.bus.emit('toast', {
        text: 'Chat works when you are connected to the game server.',
      });
  }

  private toggleVoice(): void {
    const voice = this.voice;
    const { bus } = this.services;
    if (!voice) {
      bus.emit('toast', { text: 'Voice chat works when you are connected to the game server.' });
      return;
    }
    if (voice.enabled || voice.state === 'starting') {
      voice.disable();
      bus.emit('toast', { text: 'Voice chat off' });
      return;
    }
    void voice.enable().then((on) => {
      if (on) {
        const me = this.player.position;
        const anyone = [...(this.session?.others() ?? [])].some(
          (p) => p.voice && Math.hypot(p.position.x - me.x, p.position.y - me.y) <= VOICE.RANGE_PX,
        );
        bus.emit('toast', {
          text: anyone
            ? 'Voice on: connecting to people near you…'
            : 'Voice on. Nobody near you has voice on yet: they need to switch it on too',
        });
      } else if (voice.state === 'denied') {
        bus.emit('toast', { text: 'Microphone blocked: allow it in your browser to use voice' });
      } else if (voice.state === 'insecure') {
        bus.emit('toast', {
          text: 'Voice needs a secure page: open the game with https:// (or on localhost)',
        });
      } else if (voice.state === 'unsupported') {
        bus.emit('toast', { text: "This browser doesn't support voice chat" });
      }
    });
  }

  private toggleMute(id: string, name: string): void {
    if (this.muted.has(id)) this.muted.delete(id);
    else this.muted.add(id);
    this.voice?.setMuted(this.muted);
    this.services.bus.emit('toast', {
      text: this.muted.has(id) ? `Muted ${name}` : `Unmuted ${name}`,
    });
  }

  /** Who has joined, for the HUD's player list and the maps (you first, then by name). */
  private publishPlayers(session: WorldSession, others: Iterable<OtherPlayer>): void {
    const { profile } = this.services;
    const me = this.player.position;
    const players: PlayerMarker[] = [
      {
        id: this.selfKey(),
        name: profile.name,
        gender: profile.gender ?? 'male',
        x: me.x,
        y: me.y,
        self: true,
        voice: this.voice?.state === 'on',
        kudos: session.self()?.kudos ?? 0,
        hits: session.self()?.hits ?? 0,
      },
    ];
    const rest = [...others]
      .filter((p) => p.id !== session.selfId)
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const p of rest) {
      players.push({
        id: p.id,
        name: p.name,
        gender: p.gender,
        x: p.position.x,
        y: p.position.y,
        self: false,
        voice: p.voice,
        kudos: p.kudos,
        hits: p.hits,
      });
    }
    this.services.bus.emit('players-changed', { players });
  }

  /** Chat lines expire; voice connections follow who is near (4×/s). */
  private updateChatAndVoice(session: WorldSession, deltaMs: number): void {
    const others = new Map<string, OtherPlayer>();
    for (const p of session.others()) others.set(p.id, p);
    const me = this.player.position;
    this.bubbles?.update(this.time.now, (id) => id === SELF || others.has(id));
    this.sinceVoiceUpdate += deltaMs;
    this.sincePlayersUpdate += deltaMs;
    if (this.sincePlayersUpdate >= PLAYERS_UPDATE_MS) {
      this.sincePlayersUpdate = 0;
      this.publishPlayers(session, others.values());
    }
    const selfId = session.selfId;
    if (!this.voice || selfId === null || this.sinceVoiceUpdate < VOICE_UPDATE_MS) return;
    this.sinceVoiceUpdate = 0;
    this.voice.update(selfId, me, others.values());
    this.nudgeVoice(me, others);
    // Connections complete between ticks; publish whenever the count differs from the HUD's.
    if (this.voice.connectedCount !== this.publishedPeers) this.publishVoice();
  }

  /**
   * Voice needs both players to switch it on: tell them when the other one has (or hasn't).
   * Each player is mentioned at most once a minute.
   */
  private nudgeVoice(me: Vec2, others: ReadonlyMap<string, OtherPlayer>): void {
    const voice = this.voice;
    if (!voice) return;
    const now = this.time.now;
    for (const p of others.values()) {
      const near = Math.hypot(p.position.x - me.x, p.position.y - me.y) <= VOICE.RANGE_PX;
      const was = this.voiceOnNear.has(p.id);
      const on = near && p.voice;
      if (on) this.voiceOnNear.add(p.id);
      else this.voiceOnNear.delete(p.id);
      if (!on || was || voice.enabled || voice.state === 'starting') continue;
      if (now < (this.voiceNudgedAt.get(p.id) ?? -Infinity) + VOICE_NUDGE_MS) continue;
      this.voiceNudgedAt.set(p.id, now);
      this.services.bus.emit('toast', {
        text: `🎙 ${p.name} has voice on nearby: press V (or Settings → Voice) to talk`,
      });
    }
    for (const id of this.voiceOnNear) if (!others.has(id)) this.voiceOnNear.delete(id);
  }

  /** A voice connection opened, or couldn't be made (said once a minute per player). */
  private onVoicePeer(id: string, event: VoicePeerEvent): void {
    const name = [...(this.session?.others() ?? [])].find((p) => p.id === id)?.name ?? 'them';
    if (event === 'connected') {
      this.services.bus.emit('toast', { text: `🎙 Talking with ${name}` });
      this.publishVoice();
      return;
    }
    const now = this.time.now;
    if (now < (this.voiceFailedToldAt.get(id) ?? -Infinity) + VOICE_NUDGE_MS) return;
    this.voiceFailedToldAt.set(id, now);
    this.services.bus.emit('toast', {
      text: `Couldn't connect voice with ${name}: a network is blocking it (retrying)`,
    });
  }

  private updateTarget(force = false): void {
    const session = this.session;
    const mapData = this.mapData;
    if (!this.ready || !session || !mapData) return;
    const p = this.player.position;
    const me = session.self();
    // On the back of a scooter: the only thing to do is get off.
    if (me?.driver) {
      const driver = [...session.others()].find((o) => o.id === me.driver);
      this.ridePrompt = true;
      this.setTargets(undefined, undefined, undefined);
      this.setPrompt(`Get off ${driver?.name ?? 'the'}'s scooter (R)`);
      return;
    }
    // Next to someone riding alone: ask them for a ride.
    if (!me?.riding) {
      const others = [...session.others()];
      const taken = new Set(others.flatMap((o) => (o.driver ? [o.driver] : [])));
      let rider: OtherPlayer | undefined;
      let best: number = RIDE.REQUEST_RANGE_PX;
      for (const o of others) {
        if (!o.riding || o.driver !== null || taken.has(o.id)) continue;
        const d = Math.hypot(o.position.x - p.x, o.position.y - p.y);
        if (d <= best) {
          best = d;
          rider = o;
        }
      }
      if (rider) {
        this.ridePrompt = true;
        this.setTargets(undefined, undefined, rider);
        this.setPrompt(`Ask ${rider.name} for a ride`);
        return;
      }
    }
    const near = (q: { readonly x: number; readonly y: number }) =>
      Math.abs(q.x - p.x) <= INTERACTION.RANGE && Math.abs(q.y - p.y) <= INTERACTION.RANGE;
    const objects = mapData.interactables.filter(
      (it) => near(it.position) && (it.kind !== 'item' || !session.isCollected(it.id)),
    );
    const object = findInteractionTarget(p, this.player.facing, objects, INTERACTION.RANGE);
    const people: PersonTarget[] = [];
    for (const profile of session.people) {
      const live = session.npc(profile.id);
      if (!live?.present || live.isTalking || !near(live.position)) continue;
      if (!hasLineOfSight(this.grid, p, live.position)) continue;
      people.push({ profile, live, position: live.position });
    }
    const person = findInteractionTarget(p, this.player.facing, people, INTERACTION.RANGE);
    // The better of the two (in front first, then closest) wins.
    const candidates: { position: { x: number; y: number }; person?: PersonTarget }[] = [];
    if (object) candidates.push({ position: object.position });
    if (person) candidates.push({ position: person.position, person });
    const best = findInteractionTarget(p, this.player.facing, candidates, INTERACTION.RANGE);
    const npc = best?.person;
    const target = npc ? undefined : object;
    if (
      !force &&
      !this.ridePrompt &&
      target === this.currentTarget &&
      npc?.profile.id === this.currentNpc?.profile.id
    ) {
      return;
    }
    this.ridePrompt = false;
    this.setTargets(target, npc, undefined);
    const prompt = npc
      ? `Talk to ${npc.profile.name} · ${npcRole(npc.profile.role).label}`
      : target
        ? promptFor(target, session.isDoorOpen(target.id))
        : null;
    this.setPrompt(prompt);
  }

  private setTargets(
    target: Interactable | undefined,
    npc: PersonTarget | undefined,
    rider: OtherPlayer | undefined,
  ): void {
    this.currentTarget = target;
    this.currentNpc = npc;
    this.currentRider = rider;
  }

  private setPrompt(prompt: string | null): void {
    if (prompt === this.lastPrompt) return;
    this.lastPrompt = prompt;
    this.services.bus.emit('prompt-changed', { text: prompt });
  }
}
