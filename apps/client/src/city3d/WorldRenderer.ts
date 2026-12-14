import * as THREE from 'three';
import {
  NPC_ACTIVITIES,
  NPC_BASES,
  NPC_LOOKS,
  npcRole,
  PLACE_CATEGORIES,
  THROW,
  throwRange,
  type BuildingFootprint,
  type ChristmasDecorPlan,
  type DoorInteractable,
  type Environment,
  type FestivalDecorPlan,
  type Interactable,
  type NpcProfile,
  type PlaceInfo,
  type PlayerGender,
  type Reaction,
  type RoadPath,
  type ThrowEvent,
  type TimeOfDay,
  type TrafficEvent,
  type Vec2,
} from '@lifesim/shared';
import type { NpcLive, OtherPlayer } from '../net/WorldSession';
import { isNearby } from '../systems/nearby';
import { CityAssets, loadCatalog } from './assets';
import { CharacterView, characterFor, type CharacterPose } from './characters';
import {
  addBunting,
  addChristmas,
  addStall,
  chunkKey,
  glowTexture,
  newBatches,
  type DecorBatches,
} from './decor';
import { buildGround, type GroundInput } from './ground';
import { buildRoads, ROAD_MODELS } from './roads';
import { Sky } from './sky';
import { roadDecalTexture, roadWearTexture, surfaceDetailTexture } from './textures';
import { LabelLayer } from './labels';
import { layoutCity, segmentHitsBlock, type Block, type CityLayout } from './layout';
import { VehicleViews, type VehicleInput } from './vehicles';

const T = 32;
/** Phones (high-density screens): cheaper shadows and no multisampling. */
const DENSE_SCREEN = window.devicePixelRatio >= 2;
const SHADOW_MAP = DENSE_SCREEN ? 1024 : 2048;
const INSIDE_ALPHA = 0.12;
const OCCLUDER_ALPHA = 0.3;
const FADE_PER_S = 5;
/** People drawn in 3D: the nearest ones within this many px of the camera's focus. */
const CROWD_RADIUS_PX = 900;
const MAX_CROWD = DENSE_SCREEN ? 40 : 60;
/** Only people this close to the focus cast shadows. */
const CROWD_SHADOW_PX = 360;
/** Place names show this close to you (px); people's speech and stall names only when nearby. */
const PLACE_RANGE_PX = 300;
/** Horns are shown this close to you (px). */
const HONK_RANGE_PX = 520;
/** A passenger sits this far behind the driver (px). */
const PILLION_PX = 8;
/** The dance emote: the character dances while it shows. */
const DANCE = '💃';

/** A player's name tag with their thumbs-ups and apple-fight score. */
function tagOf(name: string, p: { readonly kudos: number; readonly hits: number }): string {
  const extras = [
    p.kudos > 0 ? `👍${String(p.kudos)}` : '',
    p.hits > 0 ? `🍎${String(p.hits)}` : '',
  ].filter((s) => s !== '');
  return extras.length > 0 ? `${name} ${extras.join(' ')}` : name;
}

/** A steady scooter colour for each rider. */
const variantOf = (key: string): number => {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h;
};
const LAMP_LIGHTS = 6;
const ICONS_URL = 'assets/sprites/icons.png';
const EMOTES_URL = 'assets/sprites/emotes.png';

export interface StaticProp {
  readonly model: string;
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  /** World px tall. */
  readonly height: number;
}

export interface StaticStall {
  readonly kind: Parameters<typeof addStall>[2]['kind'];
  readonly x: number;
  readonly y: number;
  readonly facing: 'up' | 'down' | 'left' | 'right';
}

export interface WorldBuildInput {
  readonly ground: GroundInput;
  readonly footprints: readonly BuildingFootprint[];
  readonly roads: readonly RoadPath[];
  readonly props: readonly StaticProp[];
  readonly stalls: readonly StaticStall[];
  /** World px where street lamps shine from. */
  readonly lamps: readonly Vec2[];
  readonly interactables: readonly Interactable[];
  /** Tiles that block movement (walls), to hang doors on the outside face. */
  readonly isBlocked: (x: number, y: number) => boolean;
}

export interface SelfView {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly facing: OtherPlayer['facing'];
  readonly moving: boolean;
  readonly reaction: Reaction | null;
  readonly gender: PlayerGender;
  readonly name: string;
  /** Turned this way (radians, as `atan2(dx, dy)`) while aiming or throwing; else null. */
  readonly heading: number | null;
  /** On a scooter; and whose back seat (their player id) when a passenger. */
  readonly riding: boolean;
  readonly driver: string | null;
  /** Outfit index (0 = varied by id). */
  readonly look: number;
  readonly kudos: number;
  readonly hits: number;
}

/** A throw being aimed: unit direction (world) and power 0..1. */
export interface AimView {
  readonly x: number;
  readonly y: number;
  readonly power: number;
}

export interface FrameInput {
  /** What the camera looks at (the player, or the spawn before they join). */
  readonly focus: Vec2;
  readonly self: SelfView | null;
  /** An array (read more than once per frame: characters, then labels). */
  readonly others: readonly OtherPlayer[];
  readonly people: readonly NpcProfile[];
  readonly npc: (id: number) => NpcLive | undefined;
  readonly isDoorOpen: (id: number) => boolean;
  readonly isCollected: (id: number) => boolean;
  readonly target: Vec2 | null;
  /** Chat lines over heads: speaker key → text. */
  readonly chat: ReadonlyMap<string, string>;
  /** Emotes over heads: speaker key (as for chat) → emoji. */
  readonly emotes: ReadonlyMap<string, string>;
  /** Street party on: fireworks by day too, and everyone near you dances. */
  readonly party: boolean;
  readonly env: Environment | null;
  /** The throw being aimed (drawn as an arrow from the player to where it lands), if any. */
  readonly aim: AimView | null;
  /** Cars and scooters on the roads. */
  readonly vehicles: VehicleInput;
  readonly camera: { readonly yaw: number; readonly pitch: number; readonly distance: number };
}

interface Lighting {
  /** Top of the sky dome (its horizon is the background / fog colour). */
  readonly zenith: number;
  readonly sky: number;
  readonly ground: number;
  readonly hemi: number;
  readonly sun: number;
  readonly sunColor: number;
  readonly background: number;
  readonly night: number;
}

const LIGHTING: Readonly<Record<TimeOfDay, Lighting>> = {
  day: {
    zenith: 0x4f9be0,
    sky: 0xeaf4ff,
    ground: 0x80866e,
    hemi: 1.7,
    sun: 2.4,
    sunColor: 0xfff4e0,
    background: 0xa9d6f5,
    night: 0,
  },
  evening: {
    zenith: 0x5b5a9e,
    sky: 0xffc59a,
    ground: 0x4c3c46,
    hemi: 1.1,
    sun: 1.4,
    sunColor: 0xff9e5e,
    background: 0xe89a6c,
    night: 0.55,
  },
  night: {
    zenith: 0x03060f,
    sky: 0x5f74b8,
    ground: 0x1c1c2c,
    hemi: 0.55,
    sun: 0.35,
    sunColor: 0x9aa8ff,
    background: 0x101830,
    night: 1,
  },
};

interface Faded {
  readonly group: THREE.Group;
  readonly materials: THREE.Material[];
  opacity: number;
}

interface InstanceRef {
  readonly mesh: THREE.InstancedMesh;
  readonly index: number;
  readonly matrix: THREE.Matrix4;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material | THREE.Material[];
}

interface Flight {
  readonly mesh: THREE.Mesh;
  readonly from: Vec2;
  readonly dir: Vec2;
  readonly speed: number;
  readonly range: number;
  age: number;
  /** Set once it has landed: it lies on the ground until then (s). */
  restUntil: number | null;
}

interface Burst {
  readonly points: THREE.Points;
  readonly velocities: Float32Array;
  age: number;
  readonly life: number;
}

const BOX_COLORS: Readonly<Record<string, { wall: number; roof: number }>> = {
  commercial: { wall: 0xe9e8f0, roof: 0x4e5160 },
  suburban: { wall: 0xf1efe9, roof: 0x55b37c },
  industrial: { wall: 0xd9d8e6, roof: 0x5b5e6e },
};

/**
 * The 3D world: ground and roads, Kenney city-kit buildings, trees, lamps, cars, the street
 * festival, animated people, flying apples and fireworks, drawn by three.js into a canvas behind
 * the Phaser HUD. The game logic stays in the scene; this only shows it.
 */
export class WorldRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 4, 14000);
  private readonly sun = new THREE.DirectionalLight(0xffffff, 2.4);
  private readonly hemi = new THREE.HemisphereLight(0xffffff, 0x808080, 1.7);
  private readonly lampLights: THREE.PointLight[] = [];
  private readonly labels: LabelLayer;
  private readonly glow = glowTexture();
  /** Where the sunlight comes from (relative to the view's focus). */
  private readonly sunOffset = new THREE.Vector3(-600, 1100, 450);
  private readonly sky = new Sky(this.sunOffset);
  private readonly surfaceTextures = {
    detail: surfaceDetailTexture(),
    wear: roadWearTexture(),
    decals: roadDecalTexture(),
  };
  /** Seconds since the world was built, for animated surfaces (water). */
  private readonly clock = { value: 0 };
  private assets: CityAssets | null = null;
  private layout: CityLayout | null = null;
  private owner: Int32Array = new Int32Array(0);
  private widthTiles = 0;
  private blocks: Block[] = [];
  private readonly instances = new Map<number, InstanceRef[]>();
  private readonly faded = new Map<number, Faded>();
  private readonly opacity = new Map<number, number>();
  private readonly glowPoints: THREE.Points[] = [];
  private readonly bulbMaterials: THREE.MeshBasicMaterial[] = [];
  private christmasGroup: THREE.Group | null = null;
  private festivalGroup: THREE.Group | null = null;
  private lamps: readonly Vec2[] = [];
  private doorMesh: THREE.InstancedMesh | null = null;
  private readonly doorIndex = new Map<number, { index: number; matrix: THREE.Matrix4 }>();
  private readonly doorOpen = new Map<number, boolean>();
  private readonly items = new Map<number, THREE.Object3D>();
  private readonly ring: THREE.Mesh;
  private readonly aimArrow: THREE.Group;
  private readonly aimShaft: THREE.Mesh;
  private readonly aimHead: THREE.Mesh;
  private readonly aimMaterial: THREE.MeshBasicMaterial;
  private readonly raycaster = new THREE.Raycaster();
  private readonly people = new Map<string, CharacterView>();
  private vehicleViews: VehicleViews | null = null;
  /** Scooters players are riding (by character key). */
  private readonly riderScooters = new Map<string, THREE.Group>();
  private readonly flights = new Map<number, Flight>();
  private readonly bursts: Burst[] = [];
  private nextFirework = 0;
  private time = 0;
  private lightingKey: TimeOfDay | null = null;
  private nightLevel = 0;
  private shake = 0;
  private places: { x: number; y: number; place: PlaceInfo }[] = [];
  private readonly focus = new THREE.Vector3();
  private focusReady = false;
  private shadowsOn = true;
  private disposed = false;

  constructor(parent: HTMLElement, before: Element | null) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'ls-world3d';
    parent.insertBefore(this.canvas, before);
    this.labels = new LabelLayer(parent, before);
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: !DENSE_SCREEN,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.fog = new THREE.Fog(0xa9d6f5, 1600, 4200);
    this.scene.background = new THREE.Color(0xa9d6f5);

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 1.2;
    this.scene.add(this.hemi, this.sun, this.sun.target, this.sky.mesh);
    for (let i = 0; i < LAMP_LIGHTS; i++) {
      const light = new THREE.PointLight(0xffd59a, 0, 220, 1.6);
      this.lampLights.push(light);
      this.scene.add(light);
    }
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(11, 14, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }),
    );
    this.ring.visible = false;
    this.scene.add(this.ring);

    // The aiming arrow: a flat shaft and head on the ground, drawn over everything.
    this.aimMaterial = new THREE.MeshBasicMaterial({
      color: 0xffd32a,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    // Unit shaft along +Z from the origin; scaled to the throw's length each frame.
    this.aimShaft = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5),
      this.aimMaterial,
    );
    const head = new THREE.Shape();
    head.moveTo(-11, 0);
    head.lineTo(11, 0);
    head.lineTo(0, 18);
    head.closePath();
    this.aimHead = new THREE.Mesh(
      new THREE.ShapeGeometry(head).rotateX(Math.PI / 2),
      this.aimMaterial,
    );
    this.aimArrow = new THREE.Group();
    this.aimArrow.add(this.aimShaft, this.aimHead);
    this.aimArrow.renderOrder = 20;
    this.aimShaft.renderOrder = 20;
    this.aimHead.renderOrder = 20;
    this.aimArrow.visible = false;
    this.scene.add(this.aimArrow);
  }

  setVisible(visible: boolean): void {
    this.canvas.style.display = visible ? '' : 'none';
    this.labels.setVisible(visible);
  }

  /** Loads the models and builds everything that never moves. Throws if assets are missing. */
  async build(input: WorldBuildInput): Promise<void> {
    const catalog = await loadCatalog();
    const assets = new CityAssets(catalog);
    this.assets = assets;
    const layout = layoutCity(input.footprints, catalog.models, T);
    this.layout = layout;
    const props = catalog.models.filter(
      (m) => m.kinds.includes('prop') || m.kinds.includes('lamp'),
    );
    await Promise.all([
      assets.loadModels([
        ...layout.models.map((m) => m.model),
        ...props.map((m) => m.id),
        ...ROAD_MODELS,
      ]),
      assets.loadCharacters(catalog.characters.map((c) => c.id)),
    ]);
    if (this.disposed) return;

    this.scene.add(
      buildGround(input.ground, { detail: this.surfaceTextures.detail, time: this.clock }),
    );
    const roads = buildRoads(input.roads, assets, this.surfaceTextures);
    this.scene.add(roads.group);
    this.buildBuildings(
      input.footprints,
      layout,
      input.ground.widthTiles,
      input.ground.heightTiles,
    );

    const batches = newBatches();
    const ident = new THREE.Matrix4();
    for (const p of [...input.props, ...roads.props]) {
      batches.models.place(assets, p.model, ident, [p.x, 0, p.y], p.height, p.angle);
    }
    input.stalls.forEach((s, k) => {
      addStall(batches, assets, s, k);
    });
    for (const lamp of input.lamps) batches.glow.add(lamp.x, 66, lamp.y, 0xffd59a);
    this.lamps = input.lamps;
    this.scene.add(this.buildBatches(batches, 34));
    this.buildDoors(input);
    this.vehicleViews = new VehicleViews(this.scene, assets);
    this.places = input.interactables.flatMap((it) =>
      it.place && it.place.category !== 'house' && it.place.name
        ? [{ x: it.position.x, y: it.position.y, place: it.place }]
        : [],
    );
  }

  /** The festival (always on) and the Christmas decorations (shown while it's Christmas). */
  setCelebrations(festival: FestivalDecorPlan, christmas: ChristmasDecorPlan): void {
    const assets = this.assets;
    if (!assets) return;
    this.festivalGroup?.removeFromParent();
    this.christmasGroup?.removeFromParent();
    const fb = newBatches();
    festival.stalls.forEach((s, k) => {
      addStall(fb, assets, s, k);
    });
    festival.bunting.forEach((line, k) => {
      addBunting(fb, line, k);
    });
    this.festivalGroup = this.buildBatches(fb, 26);
    this.scene.add(this.festivalGroup);
    for (const s of festival.stalls) {
      this.places.push({
        x: (s.x + 0.5) * T,
        y: (s.y + 0.5) * T,
        place: { category: 'stall', name: s.name },
      });
    }
    const cb = newBatches();
    addChristmas(cb, assets, christmas);
    this.christmasGroup = this.buildBatches(cb, 26);
    this.christmasGroup.visible = false;
    this.scene.add(this.christmasGroup);
  }

  /** A horn (shown over the vehicle) or an accident (a bump, and a shake if it was you). */
  onTraffic(event: TrafficEvent, selfKey: string): void {
    this.vehicleViews?.honk(event.vehicle);
    if (event.type !== 'accident') return;
    if (event.player === selfKey) this.shake = 14;
    this.crash(event.x, event.y);
  }

  /** Shows an apple flying, splatting on someone, or dropping to the ground. */
  onApple(event: ThrowEvent, selfKey: string): void {
    const assets = this.assets;
    if (!assets) return;
    switch (event.type) {
      case 'thrown': {
        const geometry = assets.geometry('food/apple');
        const spec = assets.spec('food/apple');
        const material = assets.material('food');
        if (!geometry || !spec || !material) return;
        const mesh = new THREE.Mesh(geometry, material);
        mesh.scale.setScalar(7 / spec.size[1]);
        mesh.castShadow = true;
        this.scene.add(mesh);
        this.flights.set(event.id, {
          mesh,
          from: { x: event.x, y: event.y + THROW.BODY_OFFSET },
          dir: { x: event.dx, y: event.dy },
          speed: event.speed,
          range: event.range,
          age: 0,
          restUntil: null,
        });
        const thrower = event.by === selfKey ? 'self' : `p:${event.by}`;
        // The thrower turns the way the apple flies.
        this.people.get(thrower)?.throwApple(Math.atan2(event.dx, event.dy));
        break;
      }
      case 'hit': {
        const flight = this.flights.get(event.id);
        if (flight) {
          flight.mesh.removeFromParent();
          this.flights.delete(event.id);
        }
        const key =
          event.target.kind === 'npc'
            ? `npc:${String(event.target.id)}`
            : event.target.id === selfKey
              ? 'self'
              : `p:${event.target.id}`;
        if (event.reaction === 'flinch') this.people.get(key)?.flinch();
        if (key === 'self') this.shake = 4 + event.impact * 10;
        this.splat(event.x, event.y, 22);
        break;
      }
      case 'landed': {
        const flight = this.flights.get(event.id);
        if (!flight) return;
        flight.restUntil = this.time + 2.5;
        flight.mesh.position.set(event.x, 3, event.y);
        this.splat(event.x, event.y, 3);
        break;
      }
    }
  }

  frame(dt: number, f: FrameInput): void {
    if (this.disposed) return;
    this.time += dt;
    this.clock.value = this.time;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width === 0 || height === 0) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== width || size.y !== height) {
      this.renderer.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    }
    this.updateCamera(dt, f);
    this.updateLighting(dt, f.env);
    this.updateDoorsAndItems(f);
    this.updatePeople(dt, f);
    this.vehicleViews?.update(
      dt,
      f.vehicles,
      { x: this.focus.x, y: this.focus.z },
      Math.max(CROWD_RADIUS_PX, f.camera.distance * 1.4),
    );
    this.updateAim(f);
    this.updateFades(dt, f);
    this.updateFlights(dt);
    this.updateFireworks(dt, f.party);
    this.updateLabels(f, width, height);
    this.renderer.render(this.scene, this.camera);
  }

  /** The ground point (world px) under a point on the canvas (CSS px), or null. */
  /**
   * A snapshot of the 3D world as it is on screen (photo mode): rendered again right now so
   * the drawing buffer still holds it, then copied.
   */
  snapshot(): HTMLCanvasElement | null {
    if (this.disposed) return null;
    this.renderer.render(this.scene, this.camera);
    const out = document.createElement('canvas');
    out.width = this.canvas.width;
    out.height = this.canvas.height;
    const ctx = out.getContext('2d');
    if (!ctx || out.width === 0 || out.height === 0) return null;
    ctx.drawImage(this.canvas, 0, 0);
    return out;
  }

  groundAt(screenX: number, screenY: number): Vec2 | null {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width === 0 || height === 0) return null;
    const ndc = new THREE.Vector2((screenX / width) * 2 - 1, 1 - (screenY / height) * 2);
    this.raycaster.setFromCamera(ndc, this.camera);
    const { origin, direction } = this.raycaster.ray;
    if (direction.y >= -1e-4) return null;
    const t = -origin.y / direction.y;
    return { x: origin.x + direction.x * t, y: origin.z + direction.z * t };
  }

  /** The arrow from the player to where the apple would land, yellow to red with power. */
  private updateAim(f: FrameInput): void {
    const aim = f.aim;
    const me = f.self;
    if (!aim || !me) {
      this.aimArrow.visible = false;
      return;
    }
    const length = throwRange(aim.power);
    const head = 18;
    const start = 14;
    this.aimArrow.visible = true;
    this.aimArrow.position.set(me.x, 1.5, me.y);
    this.aimArrow.rotation.y = Math.atan2(aim.x, aim.y);
    this.aimShaft.position.z = start;
    this.aimShaft.scale.set(6, 1, Math.max(1, length - head - start));
    this.aimHead.position.z = length - head;
    this.aimMaterial.color.setHex(0xffd32a).lerp(new THREE.Color(0xff3b2f), aim.power);
  }

  dispose(): void {
    this.disposed = true;
    this.vehicleViews?.dispose();
    for (const view of this.people.values()) view.dispose();
    this.people.clear();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        if (obj instanceof THREE.InstancedMesh) obj.dispose();
      }
    });
    this.assets?.dispose();
    this.glow.dispose();
    this.sky.dispose();
    for (const texture of Object.values(this.surfaceTextures)) texture.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
    this.labels.dispose();
  }

  // --- building -----------------------------------------------------------------------------

  private buildBuildings(
    footprints: readonly BuildingFootprint[],
    layout: CityLayout,
    widthTiles: number,
    heightTiles: number,
  ): void {
    const assets = this.assets;
    if (!assets) return;
    this.widthTiles = widthTiles;
    this.owner = new Int32Array(widthTiles * heightTiles).fill(-1);
    this.blocks = [];
    for (const b of footprints) {
      const h = layout.heights.get(b.id) ?? 0;
      for (const r of b.rects) {
        this.blocks.push({
          building: b.id,
          x0: r.x * T,
          y0: r.y * T,
          x1: (r.x + r.w) * T,
          y1: (r.y + r.h) * T,
          h,
        });
        for (let y = r.y; y < r.y + r.h; y++) {
          this.owner.fill(b.id, y * widthTiles + r.x, y * widthTiles + r.x + r.w);
        }
      }
    }
    const byModel = new Map<string, typeof layout.models>();
    for (const p of layout.models) {
      // Grouped per model and chunk of the map, so buildings out of view are skipped.
      const key = `${p.model}|${chunkKey(p.x + p.w / 2, p.y + p.d / 2)}`;
      const list = byModel.get(key) ?? [];
      list.push(p);
      byModel.set(key, list);
    }
    for (const [key, lots] of byModel) {
      const model = key.slice(0, key.indexOf('|'));
      const spec = assets.spec(model);
      const geometry = assets.geometry(model);
      const material = spec ? assets.material(spec.kit) : undefined;
      if (!spec || !geometry || !material) continue;
      const mesh = new THREE.InstancedMesh(geometry, material, lots.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      lots.forEach((p, i) => {
        const sx = p.w / spec.size[0];
        const sz = p.d / spec.size[2];
        const s = p.scaleZ;
        // prettier-ignore
        const matrix = new THREE.Matrix4().set(
          sx, 0, 0, p.x - spec.min[0] * sx,
          0, s, 0, -spec.min[1] * s,
          0, 0, sz, p.y - spec.min[2] * sz,
          0, 0, 0, 1,
        );
        mesh.setMatrixAt(i, matrix);
        this.track(p.building, { mesh, index: i, matrix, geometry, material });
      });
      mesh.computeBoundingSphere();
      this.scene.add(mesh);
    }
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5);
    const boxGroups = new Map<string, typeof layout.boxes>();
    for (const b of layout.boxes) {
      const key = `${b.kit}|${chunkKey(b.x + b.w / 2, b.y + b.d / 2)}`;
      const list = boxGroups.get(key) ?? [];
      list.push(b);
      boxGroups.set(key, list);
    }
    const boxMaterials = new Map<string, THREE.Material[]>();
    for (const [key, mine] of boxGroups) {
      const kit = key.slice(0, key.indexOf('|'));
      let material = boxMaterials.get(kit);
      if (!material) {
        const colors = BOX_COLORS[kit] ?? { wall: 0xe9e8f0, roof: 0x4e5160 };
        const wall = new THREE.MeshLambertMaterial({ color: colors.wall });
        const roof = new THREE.MeshLambertMaterial({ color: colors.roof });
        material = [wall, wall, roof, roof, wall, wall];
        boxMaterials.set(kit, material);
      }
      const mesh = new THREE.InstancedMesh(box, material, mine.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mine.forEach((b, i) => {
        const matrix = new THREE.Matrix4()
          .makeTranslation(b.x, 0, b.y)
          .scale(new THREE.Vector3(b.w, b.h, b.d));
        mesh.setMatrixAt(i, matrix);
        this.track(b.building, { mesh, index: i, matrix, geometry: box, material });
      });
      mesh.computeBoundingSphere();
      this.scene.add(mesh);
    }
  }

  private track(building: number, ref: InstanceRef): void {
    const list = this.instances.get(building) ?? [];
    list.push(ref);
    this.instances.set(building, list);
  }

  private buildBatches(b: DecorBatches, glowSize: number): THREE.Group {
    const group = new THREE.Group();
    const assets = this.assets;
    const solidMaterial = new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    for (const solid of b.solid.build(solidMaterial)) {
      solid.castShadow = true;
      solid.receiveShadow = true;
      group.add(solid);
    }
    const bulbMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.bulbMaterials.push(bulbMaterial);
    for (const bulbs of b.bulbs.build(bulbMaterial)) group.add(bulbs);
    if (assets) for (const mesh of b.models.build(assets)) group.add(mesh);
    const glow = b.glow.build(this.glow, glowSize);
    if (glow) {
      this.glowPoints.push(glow);
      group.add(glow);
    }
    return group;
  }

  private buildDoors(input: WorldBuildInput): void {
    const doors = input.interactables.filter((it): it is DoorInteractable => it.kind === 'door');
    if (doors.length === 0) return;
    const geometry = new THREE.BoxGeometry(24, 40, 3).translate(0, 20, 0);
    const material = new THREE.MeshLambertMaterial({ color: 0x8a5a2e });
    const mesh = new THREE.InstancedMesh(geometry, material, doors.length);
    const W = this.widthTiles;
    // Doors hang on the wall face that opens onto the street (outside every footprint).
    const outside = (x: number, y: number) =>
      !input.isBlocked(x, y) && (x < 0 || y < 0 || x >= W || (this.owner[y * W + x] ?? -1) < 0);
    doors.forEach((door, i) => {
      const { tileX: x, tileY: y } = door;
      const cx = (x + 0.5) * T;
      const cy = (y + 0.5) * T;
      const placement = outside(x, y + 1)
        ? { px: cx, py: (y + 1) * T + 1.6, angle: 0 }
        : outside(x, y - 1)
          ? { px: cx, py: y * T - 1.6, angle: 0 }
          : outside(x + 1, y)
            ? { px: (x + 1) * T + 1.6, py: cy, angle: Math.PI / 2 }
            : outside(x - 1, y)
              ? { px: x * T - 1.6, py: cy, angle: Math.PI / 2 }
              : { px: cx, py: (y + 1) * T + 1.6, angle: 0 };
      const matrix = new THREE.Matrix4()
        .makeTranslation(placement.px, 0, placement.py)
        .multiply(new THREE.Matrix4().makeRotationY(placement.angle));
      mesh.setMatrixAt(i, matrix);
      this.doorIndex.set(door.id, { index: i, matrix });
    });
    mesh.castShadow = true;
    mesh.computeBoundingSphere();
    this.doorMesh = mesh;
    this.scene.add(mesh);

    const assets = this.assets;
    for (const it of input.interactables) {
      if (it.kind !== 'item' || !assets) continue;
      const model =
        it.itemId === 'apple'
          ? 'food/apple'
          : it.itemId === 'cake'
            ? 'food/cake'
            : it.itemId === 'gift'
              ? 'holiday/present-a-cube'
              : null;
      let obj: THREE.Object3D;
      const spec = model ? assets.spec(model) : undefined;
      const geometry = model ? assets.geometry(model) : undefined;
      const material = spec ? assets.material(spec.kit) : undefined;
      if (spec && geometry && material) {
        obj = new THREE.Mesh(geometry, material);
        obj.scale.setScalar(10 / spec.size[1]);
      } else {
        obj = new THREE.Mesh(
          new THREE.CylinderGeometry(5, 5, 1.6, 16).rotateX(Math.PI / 2),
          new THREE.MeshLambertMaterial({ color: 0xf1c40f, emissive: 0x6b4f00 }),
        );
      }
      obj.position.set(it.position.x, 6, it.position.y);
      obj.castShadow = true;
      this.items.set(it.id, obj);
      this.scene.add(obj);
    }
  }

  // --- per frame ----------------------------------------------------------------------------

  private updateCamera(dt: number, f: FrameInput): void {
    const { yaw, pitch, distance } = f.camera;
    // Third person: look a little ahead of the player, so they stand in the lower half.
    const ahead = Math.min(60, distance * 0.18);
    const goal = new THREE.Vector3(
      f.focus.x - Math.sin(yaw) * ahead,
      18,
      f.focus.y - Math.cos(yaw) * ahead,
    );
    if (!this.focusReady || goal.distanceTo(this.focus) > 600) {
      this.focus.copy(goal);
      this.focusReady = true;
    } else {
      this.focus.lerp(goal, Math.min(1, dt * 10));
    }
    const offset = new THREE.Vector3(
      Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch),
    ).multiplyScalar(distance);
    this.camera.position.copy(this.focus).add(offset);
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 30);
    }
    this.camera.lookAt(this.focus);
    const fog = this.scene.fog;
    if (fog instanceof THREE.Fog) {
      fog.near = distance * 2.2;
      fog.far = distance * 5 + 1200;
      // Nothing beyond the fog is visible: don't draw it (a low camera sees far).
      const far = fog.far + 100;
      if (Math.abs(this.camera.far - far) > 1) {
        this.camera.far = far;
        this.camera.updateProjectionMatrix();
      }
    }

    // Sun and shadows follow the view; far out, shadows go (blurry and costly).
    const shadows = distance < 1400;
    if (shadows !== this.shadowsOn) {
      this.shadowsOn = shadows;
      this.sun.castShadow = shadows;
    }
    const reach = Math.min(1400, Math.max(320, distance * 1.25));
    this.sun.target.position.copy(this.focus).setY(0);
    this.sun.position.copy(this.focus).add(this.sunOffset);
    const cam = this.sun.shadow.camera;
    cam.left = -reach;
    cam.right = reach;
    cam.top = reach;
    cam.bottom = -reach;
    cam.near = 10;
    cam.far = 3000;
    cam.updateProjectionMatrix();
  }

  private updateLighting(dt: number, env: Environment | null): void {
    const time = env?.timeOfDay ?? 'day';
    const want = LIGHTING[time];
    const k = this.lightingKey === null ? 1 : Math.min(1, dt * 1.5);
    this.lightingKey = time;
    const lerpColor = (c: THREE.Color, to: number) => c.lerp(new THREE.Color(to), k);
    lerpColor(this.hemi.color, want.sky);
    lerpColor(this.hemi.groundColor, want.ground);
    this.hemi.intensity += (want.hemi - this.hemi.intensity) * k;
    lerpColor(this.sun.color, want.sunColor);
    this.sun.intensity += (want.sun - this.sun.intensity) * k;
    if (this.scene.background instanceof THREE.Color)
      lerpColor(this.scene.background, want.background);
    if (this.scene.fog instanceof THREE.Fog) lerpColor(this.scene.fog.color, want.background);
    this.sky.update(
      this.camera,
      { zenith: want.zenith, horizon: want.background, sun: want.sunColor, night: want.night },
      k,
      this.time,
    );
    this.nightLevel += (want.night - this.nightLevel) * k;
    const night = this.nightLevel;
    for (const m of this.assets?.litMaterials() ?? []) m.emissiveIntensity = night * 1.4;
    for (const p of this.glowPoints) (p.material as THREE.PointsMaterial).opacity = night;
    for (const m of this.bulbMaterials) m.color.setScalar(0.55 + night * 0.45);
    if (this.christmasGroup) this.christmasGroup.visible = env?.christmas ?? false;

    // The street lamps nearest the view light the ground around them.
    const near = [...this.lamps]
      .map((l) => ({ l, d: Math.hypot(l.x - this.focus.x, l.y - this.focus.z) }))
      .sort((a, b) => a.d - b.d);
    this.lampLights.forEach((light, i) => {
      const lamp = near[i]?.l;
      light.intensity = lamp ? night * 9000 : 0;
      if (lamp) light.position.set(lamp.x, 60, lamp.y);
    });
  }

  private updateDoorsAndItems(f: FrameInput): void {
    const mesh = this.doorMesh;
    if (mesh) {
      let changed = false;
      for (const [id, { index, matrix }] of this.doorIndex) {
        const open = f.isDoorOpen(id);
        if (this.doorOpen.get(id) === open) continue;
        this.doorOpen.set(id, open);
        // An open door swings against the wall.
        const m = open
          ? matrix
              .clone()
              .multiply(new THREE.Matrix4().makeTranslation(-11, 0, 11))
              .multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2))
          : matrix;
        mesh.setMatrixAt(index, m);
        changed = true;
      }
      if (changed) mesh.instanceMatrix.needsUpdate = true;
    }
    for (const [id, obj] of this.items) {
      obj.visible = !f.isCollected(id);
      obj.position.y = 7 + Math.sin(this.time * 3 + id) * 2;
      obj.rotation.y = this.time * 1.5;
    }
    if (f.target) {
      this.ring.visible = true;
      this.ring.position.set(f.target.x, 1.2, f.target.y);
    } else {
      this.ring.visible = false;
    }
  }

  private updatePeople(dt: number, f: FrameInput): void {
    const assets = this.assets;
    if (!assets) return;
    const seen = new Set<string>();
    const ensure = (key: string, model: string) => {
      let view = this.people.get(key);
      if (view && view.model !== model) {
        view.dispose();
        view = undefined;
      }
      if (!view) {
        try {
          view = new CharacterView(assets, model);
        } catch {
          return undefined;
        }
        this.scene.add(view.root);
        this.people.set(key, view);
      }
      seen.add(key);
      return view;
    };

    // Players (you and the others): walking, or on a scooter — drivers first, so a passenger
    // can sit behind their driver, facing the same way.
    interface Person {
      readonly key: string;
      readonly model: string;
      readonly x: number;
      readonly y: number;
      readonly facing: OtherPlayer['facing'];
      readonly moving: boolean;
      readonly reaction: Reaction | null;
      readonly heading: number | null;
      readonly riding: boolean;
      readonly driverKey: string | null;
      readonly dancing: boolean;
    }
    const keyOf = (id: string) => (f.self && id === f.self.key ? 'self' : `p:${id}`);
    const players: Person[] = [];
    if (f.self) {
      players.push({
        key: 'self',
        model: characterFor(assets, f.self.gender, 'self-a', false, f.self.look),
        dancing: f.party || f.emotes.get('@self') === DANCE,
        x: f.self.x,
        y: f.self.y,
        facing: f.self.facing,
        moving: f.self.moving,
        reaction: f.self.reaction,
        heading: f.self.heading,
        riding: f.self.riding,
        driverKey: f.self.driver === null ? null : keyOf(f.self.driver),
      });
    }
    for (const p of f.others) {
      players.push({
        key: `p:${p.id}`,
        model: characterFor(assets, p.gender, p.id, false, p.look),
        dancing: f.party || f.emotes.get(p.id) === DANCE,
        x: p.position.x,
        y: p.position.y,
        facing: p.facing,
        moving: p.moving,
        reaction: p.reaction,
        heading: null,
        riding: p.riding,
        driverKey: p.driver === null ? null : keyOf(p.driver),
      });
    }
    players.sort((a, b) => Number(a.driverKey !== null) - Number(b.driverKey !== null));
    const scooters = new Set<string>();
    for (const person of players) {
      const view = ensure(person.key, person.model);
      if (!view) continue;
      const driver = person.driverKey === null ? undefined : this.people.get(person.driverKey);
      let { x, y, heading } = person;
      if (driver) {
        // On the back seat: a little behind the driver, facing where they go.
        heading = driver.facingAngle;
        x = driver.root.position.x - Math.sin(heading) * PILLION_PX;
        y = driver.root.position.z - Math.cos(heading) * PILLION_PX;
      }
      view.update(dt, {
        x,
        y,
        facing: person.facing,
        pose: person.riding ? 'drive' : person.moving ? 'walk' : person.dancing ? 'cheer' : 'idle',
        reaction: person.reaction,
        heading,
      });
      if (!person.riding) continue;
      view.root.position.y = driver ? 7 : 4;
      if (driver) continue;
      let scooter = this.riderScooters.get(person.key);
      if (!scooter && this.vehicleViews) {
        scooter = this.vehicleViews.scooter(variantOf(person.key));
        this.scene.add(scooter);
        this.riderScooters.set(person.key, scooter);
      }
      if (scooter) {
        scooter.position.set(view.root.position.x, 0, view.root.position.z);
        scooter.rotation.y = view.facingAngle;
        scooters.add(person.key);
      }
    }
    for (const [key, scooter] of this.riderScooters) {
      if (scooters.has(key)) continue;
      scooter.removeFromParent();
      this.riderScooters.delete(key);
    }

    // The crowd: only the people near the view are 3D (they are many).
    const cx = this.focus.x;
    const cy = this.focus.z;
    const radius = Math.max(CROWD_RADIUS_PX, f.camera.distance * 1.4);
    const near: { profile: NpcProfile; live: NpcLive; d: number }[] = [];
    for (const profile of f.people) {
      const live = f.npc(profile.id);
      if (!live?.present) continue;
      const d = Math.hypot(live.position.x - cx, live.position.y - cy);
      const kept = this.people.has(`npc:${String(profile.id)}`);
      if (d <= radius || (kept && d <= radius + 160)) near.push({ profile, live, d });
    }
    near.sort((a, b) => a.d - b.d);
    for (const { profile, live, d } of near.slice(0, MAX_CROWD)) {
      const base = NPC_BASES.find((b) => b.id === NPC_LOOKS[profile.look]?.base);
      const model = characterFor(
        assets,
        base?.gender ?? 'male',
        `npc${String(profile.id)}`,
        base?.id === 'worker',
      );
      const view = ensure(`npc:${String(profile.id)}`, model);
      const def = npcRole(profile.role);
      const pose: CharacterPose = live.moving
        ? def.speed >= 80
          ? 'run'
          : 'walk'
        : live.activity === 'sing' || live.activity === 'wave' || profile.role === 'drummer'
          ? 'cheer'
          : live.activity !== null
            ? 'work'
            : 'idle';
      view?.setShadow(d <= CROWD_SHADOW_PX);
      view?.update(dt, {
        x: live.position.x,
        y: live.position.y,
        facing: live.facing,
        pose,
        reaction: live.reaction,
      });
    }
    for (const [key, view] of this.people) {
      if (seen.has(key)) continue;
      view.dispose();
      this.people.delete(key);
    }
  }

  private updateFades(dt: number, f: FrameInput): void {
    const targets = new Map<number, number>();
    const me = f.self;
    if (me && this.layout) {
      const tx = Math.floor(me.x / T);
      const ty = Math.floor((me.y - 1) / T);
      const inside =
        tx >= 0 && ty >= 0 && tx < this.widthTiles
          ? (this.owner[ty * this.widthTiles + tx] ?? -1)
          : -1;
      if (inside >= 0) targets.set(inside, INSIDE_ALPHA);
      const from = { x: me.x, y: me.y, z: 18 };
      const eye = {
        x: this.camera.position.x,
        y: this.camera.position.z,
        z: this.camera.position.y,
      };
      for (const block of this.blocks) {
        if (targets.has(block.building) || !segmentHitsBlock(from, eye, block)) continue;
        targets.set(block.building, OCCLUDER_ALPHA);
      }
    }
    const step = dt * FADE_PER_S;
    for (const id of new Set([...this.opacity.keys(), ...targets.keys()])) {
      const current = this.opacity.get(id) ?? 1;
      const target = targets.get(id) ?? 1;
      const next =
        current + Math.sign(target - current) * Math.min(Math.abs(target - current), step);
      if (next >= 1) this.opacity.delete(id);
      else this.opacity.set(id, next);
    }
    this.applyFades();
  }

  private applyFades(): void {
    for (const [id, entry] of this.faded) {
      if (this.opacity.has(id)) continue;
      entry.group.removeFromParent();
      for (const m of entry.materials) m.dispose();
      for (const ref of this.instances.get(id) ?? []) {
        ref.mesh.setMatrixAt(ref.index, ref.matrix);
        ref.mesh.instanceMatrix.needsUpdate = true;
      }
      this.faded.delete(id);
    }
    for (const [id, opacity] of this.opacity) {
      let entry = this.faded.get(id);
      if (!entry) {
        entry = this.fadeBuilding(id);
        this.faded.set(id, entry);
      }
      if (entry.opacity !== opacity) {
        entry.opacity = opacity;
        for (const m of entry.materials) m.opacity = opacity;
      }
    }
  }

  /**
   * Hides a building's instances and draws them again see-through. A depth pre-pass keeps only
   * the nearest surface, so overlapping walls don't stack up into an opaque block.
   */
  private fadeBuilding(id: number): Faded {
    const group = new THREE.Group();
    const clones = new Map<THREE.Material | THREE.Material[], THREE.Material | THREE.Material[]>();
    const materials: THREE.Material[] = [];
    const clone = (m: THREE.Material) => {
      const c = m.clone();
      c.transparent = true;
      c.depthWrite = false;
      materials.push(c);
      return c;
    };
    const depthOnly = new THREE.MeshBasicMaterial({
      colorWrite: false,
      transparent: true,
      depthWrite: true,
    });
    materials.push(depthOnly);
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const ref of this.instances.get(id) ?? []) {
      ref.mesh.setMatrixAt(ref.index, zero);
      ref.mesh.instanceMatrix.needsUpdate = true;
      let material = clones.get(ref.material);
      if (!material) {
        material = Array.isArray(ref.material) ? ref.material.map(clone) : clone(ref.material);
        clones.set(ref.material, material);
      }
      for (const [mat, order] of [
        [depthOnly, 9],
        [material, 10],
      ] as const) {
        const mesh = new THREE.Mesh(ref.geometry, mat);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(ref.matrix);
        mesh.renderOrder = order;
        group.add(mesh);
      }
    }
    group.updateMatrixWorld(true);
    this.scene.add(group);
    return { group, materials, opacity: 1 };
  }

  private updateFlights(dt: number): void {
    for (const [id, flight] of this.flights) {
      flight.age += dt;
      if (flight.restUntil !== null) {
        if (this.time >= flight.restUntil) {
          flight.mesh.removeFromParent();
          this.flights.delete(id);
        }
        continue;
      }
      const travelled = Math.min(flight.range, flight.speed * flight.age);
      const t = flight.range > 0 ? travelled / flight.range : 1;
      const arc = 10 + flight.range * 0.06;
      const height = 20 * (1 - t) + 3 * t + arc * 4 * t * (1 - t);
      flight.mesh.position.set(
        flight.from.x + flight.dir.x * travelled,
        height,
        flight.from.y + flight.dir.y * travelled,
      );
      flight.mesh.rotation.x += dt * 14;
      // The authority normally reports the landing; don't leave apples hanging if it's late.
      if (flight.age > flight.range / flight.speed + 1.5) {
        flight.mesh.removeFromParent();
        this.flights.delete(id);
      }
    }
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const burst = this.bursts[i];
      if (!burst) continue;
      burst.age += dt;
      const pos = burst.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let p = 0; p < pos.count; p++) {
        const v = burst.velocities;
        v[p * 3 + 1] = (v[p * 3 + 1] ?? 0) - 260 * dt;
        pos.setXYZ(
          p,
          pos.getX(p) + (v[p * 3] ?? 0) * dt,
          Math.max(1, pos.getY(p) + (v[p * 3 + 1] ?? 0) * dt),
          pos.getZ(p) + (v[p * 3 + 2] ?? 0) * dt,
        );
      }
      pos.needsUpdate = true;
      (burst.points.material as THREE.PointsMaterial).opacity = Math.max(
        0,
        1 - burst.age / burst.life,
      );
      if (burst.age >= burst.life) {
        burst.points.removeFromParent();
        burst.points.geometry.dispose();
        (burst.points.material as THREE.Material).dispose();
        this.bursts.splice(i, 1);
      }
    }
  }

  /** Bits of apple flying off where it hit. */
  /** A bump: dust and sparks where a vehicle ran into someone. */
  private crash(x: number, y: number): void {
    const count = 26;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions.set([x, 8, y], i * 3);
      const a = Math.random() * Math.PI * 2;
      const s = 50 + Math.random() * 110;
      velocities.set([Math.cos(a) * s, 40 + Math.random() * 120, Math.sin(a) * s], i * 3);
      const c = i % 4 === 0 ? [1, 0.85, 0.3] : [0.75, 0.72, 0.68];
      colors.set(c, i * 3);
    }
    this.addBurst(positions, velocities, colors, 0.9, 7, THREE.NormalBlending);
  }

  private splat(x: number, y: number, height: number): void {
    const count = 14;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions.set([x, height, y], i * 3);
      const a = Math.random() * Math.PI * 2;
      const s = 40 + Math.random() * 80;
      velocities.set([Math.cos(a) * s, 60 + Math.random() * 90, Math.sin(a) * s], i * 3);
      const c = i % 3 === 0 ? [1, 0.95, 0.8] : [0.85, 0.1, 0.1];
      colors.set(c, i * 3);
    }
    this.addBurst(positions, velocities, colors, 0.7, 5, THREE.NormalBlending);
  }

  private addBurst(
    positions: Float32Array,
    velocities: Float32Array,
    colors: Float32Array,
    life: number,
    size: number,
    blending: THREE.Blending,
  ): void {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = new THREE.PointsMaterial({
      size,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending,
      ...(blending === THREE.AdditiveBlending ? { map: this.glow } : {}),
    });
    const points = new THREE.Points(g, material);
    points.frustumCulled = false;
    this.scene.add(points);
    this.bursts.push({ points, velocities, age: 0, life });
  }

  /** Festival fireworks over the streets in the evening and at night, and at street parties. */
  private updateFireworks(dt: number, party: boolean): void {
    if ((this.nightLevel < 0.3 && !party) || !this.focusReady) return;
    this.nextFirework -= dt;
    if (this.nextFirework > 0) return;
    this.nextFirework = party ? 0.25 + Math.random() * 0.6 : 0.5 + Math.random() * 1.4;
    const count = 70;
    const cx = this.focus.x + (Math.random() - 0.5) * 900;
    const cz = this.focus.z - 200 - Math.random() * 500;
    const cy = 260 + Math.random() * 160;
    const color = new THREE.Color().setHSL(Math.random(), 0.9, 0.6);
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions.set([cx, cy, cz], i * 3);
      const u = Math.random() * 2 - 1;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      const s = 140 + Math.random() * 40;
      velocities.set([r * Math.cos(a) * s, u * s + 60, r * Math.sin(a) * s], i * 3);
      colors.set([color.r, color.g, color.b], i * 3);
    }
    this.addBurst(positions, velocities, colors, 1.6, 22, THREE.AdditiveBlending);
  }

  private updateLabels(f: FrameInput, width: number, height: number): void {
    const labels = this.labels;
    labels.begin();
    const v = new THREE.Vector3();
    const screen = (x: number, y: number, h: number): { x: number; y: number } | null => {
      v.set(x, h, y).project(this.camera);
      if (v.z > 1 || v.x < -1.2 || v.x > 1.2 || v.y < -1.2 || v.y > 1.2) return null;
      return { x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height };
    };
    const me = f.self;
    const dist = (x: number, y: number) => (me ? Math.hypot(x - me.x, y - me.y) : Infinity);
    const head = 33;
    for (const p of f.others) {
      const s = screen(p.position.x, p.position.y, head);
      if (!s) continue;
      labels.show(`name:${p.id}`, 'name', tagOf(p.voice ? `🎙 ${p.name}` : p.name, p), s.x, s.y);
      const line = f.chat.get(p.id);
      if (line) labels.show(`chat:${p.id}`, 'chat', line, s.x, s.y - 22);
      const emote = f.emotes.get(p.id);
      if (emote) labels.show(`emote:${p.id}`, 'emote', emote, s.x, s.y - (line ? 52 : 22));
    }
    if (me) {
      const line = f.chat.get('@self');
      const s = screen(me.x, me.y, head);
      if (s) labels.show('name:@self', 'self', tagOf(me.name, me), s.x, s.y);
      if (s && line) labels.show('chat:@self', 'chat', line, s.x, s.y - 22);
      const emote = f.emotes.get('@self');
      if (s && emote) labels.show('emote:@self', 'emote', emote, s.x, s.y - (line ? 52 : 22));
    }
    for (const profile of f.people) {
      const live = f.npc(profile.id);
      if (!live?.present || !me || !isNearby(live.position, me)) continue;
      const s = screen(live.position.x, live.position.y, head);
      if (!s) continue;
      if (live.speech) {
        labels.show(`speech:${String(profile.id)}`, 'speech', live.speech, s.x, s.y);
      } else if (live.activity && !live.isTalking) {
        const frame = ACTIVITY_FRAMES.get(live.activity);
        if (frame !== undefined) {
          labels.show(`act:${String(profile.id)}`, 'name', '', s.x + 10, s.y + 6, {
            url: EMOTES_URL,
            frame,
            size: 32,
            columns: NPC_ACTIVITIES.length,
          });
        }
      }
    }
    if (f.target && me) {
      // The prompt itself is in the HUD; nothing more to draw here.
    }
    let shown = 0;
    for (const p of this.places) {
      if (shown >= 14 || dist(p.x, p.y) > PLACE_RANGE_PX) continue;
      // Stalls crowd the festival streets: their names only show when you're right there.
      if (p.place.category === 'stall' && (!me || !isNearby(p, me))) continue;
      const s = screen(p.x, p.y, 52);
      if (!s || !p.place.name) continue;
      labels.show(`place:${String(p.x)},${String(p.y)}`, 'place', p.place.name, s.x, s.y, {
        url: ICONS_URL,
        frame: PLACE_CATEGORIES.indexOf(p.place.category),
        size: 24,
        columns: PLACE_CATEGORIES.length,
      });
      shown++;
    }
    // Horns: a word over the vehicle, when it is close enough to hear.
    for (const honk of this.vehicleViews?.honking() ?? []) {
      if (dist(honk.x, honk.y) > HONK_RANGE_PX) continue;
      const s = screen(honk.x, honk.y, 40);
      if (s) labels.show(`honk:${String(honk.id)}`, 'speech', 'Beep beep!', s.x, s.y);
    }
    labels.end();
  }
}

/** Frames of `sprites/emotes.png`, one per activity (same order as NPC_ACTIVITIES). */
const ACTIVITY_FRAMES = new Map<string, number>(NPC_ACTIVITIES.map((a, i) => [a, i]));
