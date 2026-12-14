import Phaser from 'phaser';
import {
  BuildingLayerError,
  carTile,
  CAR_COLORS,
  deriveBuildingsFromRoofs,
  facadeKindOf,
  parseBuildings,
  SCENERY,
  TILE,
  TILE_SIZE,
  TREE_SPECIES,
  type BuildingFootprint,
  type RoadPath,
  type Vec2,
  type WorldMapData,
} from '@lifesim/shared';
import type { FrameInput, StaticProp, StaticStall, WorldRenderer } from './WorldRenderer';

const T = TILE_SIZE;
/** Camera distance (world px) at zoom 1; zooming in brings it closer. */
const BASE_DISTANCE = 380;
const MIN_PITCH = 0.2;
const MAX_PITCH = 1.38;
/** Third-person: low behind the player's back. */
const DEFAULT_PITCH = 0.5;
/** How quickly the following camera swings round behind the player (per second). */
const FOLLOW_RATE = 2.6;
/** Only walking at least this much forwards (cos of the angle off straight ahead) turns it. */
const FOLLOW_MIN_ALONG = 0.3;

/** Whether players want the 3D world (B toggles it; kept while the page is open). */
let preferred = true;

export interface World3DInput {
  readonly scene: Phaser.Scene;
  readonly map: Phaser.Tilemaps.Tilemap;
  readonly tileset: Phaser.Tilemaps.Tileset;
  readonly mapData: WorldMapData;
  /** The map's Tiled JSON (for the optional `buildings` layer). */
  readonly json: unknown;
  readonly roads: readonly RoadPath[];
  /** False once the scene moved on (another visit started) while the world was loading. */
  readonly isCurrent: () => boolean;
}

const TREES = new Map<number, { model: string; height: number }>([
  [TREE_SPECIES[0]?.[0] ?? TILE.TREE_TRUNK, { model: 'nature/tree_default', height: 100 }],
  [SCENERY.TREE_LIGHT, { model: 'nature/tree_detailed', height: 96 }],
  [SCENERY.TREE_GULMOHAR, { model: 'nature/tree_oak', height: 92 }],
  [SCENERY.TREE_TEAL, { model: 'nature/tree_palmTall', height: 124 }],
  [SCENERY.TREE_CYPRESS, { model: 'nature/tree_cone', height: 104 }],
  [SCENERY.POTTED_TREE, { model: 'nature/plant_bushLarge', height: 22 }],
  [SCENERY.BUSH_LIME, { model: 'nature/plant_bush', height: 14 }],
  [SCENERY.BUSH_FLOWERING, { model: 'nature/flower_purpleA', height: 14 }],
]);
const CAR_MODELS = ['cars/hatchback-sports', 'cars/sedan', 'cars/suv'] as const;
const STALL_TILES = new Map<number, StaticStall['kind']>([
  [TILE.STALL_TEA, 'chai'],
  [TILE.STALL_FRUIT, 'fruit'],
  [SCENERY.VEG_STALL, 'fruit'],
  [SCENERY.FRUIT_CRATES, 'fruit'],
  [SCENERY.CART_SNACK, 'pani-puri'],
  [SCENERY.CART_CORN, 'corn'],
  [SCENERY.CART_SWEETS, 'sweets'],
  [SCENERY.STALL_JUICE, 'sugarcane'],
]);

const hash01 = (x: number, y: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Closest road point and the road's direction there (unit), or null without roads. */
function nearestRoad(
  roads: readonly RoadPath[],
  x: number,
  y: number,
): { at: Vec2; dir: Vec2 } | null {
  let best: { at: Vec2; dir: Vec2 } | null = null;
  let bestD = Infinity;
  for (const road of roads) {
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1];
      const b = road.points[i];
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      if (len2 === 0) continue;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2));
      const at = { x: a.x + dx * t, y: a.y + dy * t };
      const d = (at.x - x) ** 2 + (at.y - y) ** 2;
      if (d < bestD) {
        bestD = d;
        const len = Math.sqrt(len2);
        best = { at, dir: { x: dx / len, y: dy / len } };
      }
    }
  }
  return best;
}

/** Footprints from the map's `buildings` layer, or derived from its roofs. */
function footprintsOf(input: World3DInput): BuildingFootprint[] {
  try {
    const parsed = parseBuildings(input.json, T);
    if (parsed) return parsed;
  } catch (error: unknown) {
    if (!(error instanceof BuildingLayerError)) throw error;
    console.warn('Ignoring invalid buildings layer', error);
  }
  const { map, tileset } = input;
  const roofs = map.getLayer('roofs')?.data;
  if (!roofs) return [];
  const decor = map.getLayer('decor')?.data;
  const W = map.width;
  const roofed = new Uint8Array(W * map.height);
  const facade = new Uint8Array(W * map.height);
  roofs.forEach((row, y) => {
    row.forEach((cell, x) => {
      const tile = cell as Phaser.Tilemaps.Tile | null;
      if (!tile || tile.index < tileset.firstgid) return;
      roofed[y * W + x] = 1;
      if (facadeKindOf(tile.index - tileset.firstgid)) facade[y * W + x] = 1;
    });
  });
  return deriveBuildingsFromRoofs({
    widthTiles: W,
    heightTiles: map.height,
    roofed,
    facade,
    isWall: (i) => {
      const tile = decor?.[Math.floor(i / W)]?.[i % W] as Phaser.Tilemaps.Tile | null | undefined;
      return tile !== null && tile !== undefined;
    },
  });
}

/** Tile ids of a layer (0-based in the game tileset, -1 = empty), row-major. */
function layerIds(input: World3DInput, name: string): Int32Array {
  const { map, tileset } = input;
  const ids = new Int32Array(map.width * map.height).fill(-1);
  map.getLayer(name)?.data.forEach((row, y) => {
    row.forEach((cell, x) => {
      const tile = cell as Phaser.Tilemaps.Tile | null;
      if (tile && tile.index >= tileset.firstgid)
        ids[y * map.width + x] = tile.index - tileset.firstgid;
    });
  });
  return ids;
}

/**
 * The 3D world for a map: builds it (three.js is only downloaded now), mounts it behind the
 * Phaser HUD and holds the camera the player turns and zooms. The scene feeds it every frame.
 */
export class World3D {
  private enabled = false;
  yaw = 0;
  pitch = DEFAULT_PITCH;
  private zoom = 1;
  private following = true;

  private constructor(
    private readonly input: World3DInput,
    private readonly renderer: WorldRenderer,
  ) {
    input.scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.setEnabled(false);
      this.renderer.dispose();
    });
    this.setEnabled(preferred);
  }

  /** Builds the 3D world, or returns null when 3D isn't available (no WebGL, assets missing). */
  static async create(input: World3DInput): Promise<World3D | null> {
    const canvas = input.scene.game.canvas;
    const parent = canvas.parentElement;
    if (!parent) return null;
    let renderer: WorldRenderer | null = null;
    try {
      const { WorldRenderer: Renderer } = await import('./WorldRenderer');
      if (!input.isCurrent()) return null;
      renderer = new Renderer(parent, canvas);
      renderer.setVisible(false);
      await renderer.build(World3D.buildInput(input));
      if (!input.isCurrent()) {
        renderer.dispose();
        return null;
      }
      return new World3D(input, renderer);
    } catch (error: unknown) {
      console.warn('3D world unavailable; showing the 2D map', error);
      renderer?.dispose();
      return null;
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /** Camera distance for the HUD's zoom level. */
  setZoom(zoom: number): void {
    this.zoom = zoom;
  }

  /** Turns (radians) and tilts the camera by hand: it stops following the player. */
  orbit(dYaw: number, dPitch: number): void {
    this.following = false;
    this.yaw = (this.yaw + dYaw) % (Math.PI * 2);
    this.pitch = Math.min(MAX_PITCH, Math.max(MIN_PITCH, this.pitch + dPitch));
  }

  /** The default camera: low behind the player (facing `heading`), following them again. */
  resetCamera(heading?: Vec2): void {
    this.following = true;
    this.pitch = DEFAULT_PITCH;
    if (heading) this.yaw = Math.atan2(heading.x, heading.y) + Math.PI;
  }

  /** True while the camera swings round behind the player by itself (not turned by hand). */
  get isFollowing(): boolean {
    return this.following;
  }

  /**
   * Following camera: walking forwards (away from the camera) swings it round behind the
   * player, more the straighter they go; stepping sideways or backwards leaves it alone, so
   * turning left or right really turns instead of the camera undoing it.
   */
  follow(direction: Vec2 | null, dt: number): void {
    if (!this.following || !direction || !this.enabled) return;
    const forward = { x: -Math.sin(this.yaw), y: -Math.cos(this.yaw) };
    const along = direction.x * forward.x + direction.y * forward.y;
    if (along <= FOLLOW_MIN_ALONG) return;
    const target = Math.atan2(direction.x, direction.y) + Math.PI;
    const delta = Math.atan2(Math.sin(target - this.yaw), Math.cos(target - this.yaw));
    this.yaw += delta * Math.min(1, dt * FOLLOW_RATE * along);
  }

  /** The ground point (world px) under a screen point (CSS px), or null (e.g. the sky). */
  groundAt(screenX: number, screenY: number): Vec2 | null {
    return this.enabled ? this.renderer.groundAt(screenX, screenY) : null;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    preferred = enabled;
    this.renderer.setVisible(enabled);
    // The 2D world stays simulated (and is the fallback view) but isn't drawn under the 3D one.
    this.input.scene.cameras.main.setVisible(!enabled);
  }

  toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  get renderers(): WorldRenderer {
    return this.renderer;
  }

  frame(dt: number, frame: Omit<FrameInput, 'camera'>): void {
    if (!this.enabled) return;
    this.renderer.frame(dt, {
      ...frame,
      camera: { yaw: this.yaw, pitch: this.pitch, distance: BASE_DISTANCE / this.zoom },
    });
  }

  /**
   * Turns screen-relative movement (right, down) into world movement for the camera's heading,
   * so "up" always walks away from the camera.
   */
  toWorld(sx: number, sy: number): Vec2 {
    if (!this.enabled) return { x: sx, y: sy };
    const c = Math.cos(this.yaw);
    const s = Math.sin(this.yaw);
    return { x: sx * c + sy * s, y: -sx * s + sy * c };
  }

  private static buildInput(input: World3DInput): Parameters<WorldRenderer['build']>[0] {
    const { map, mapData, roads } = input;
    const W = map.width;
    const decor = layerIds(input, 'decor');
    const props: StaticProp[] = [];
    const stalls: StaticStall[] = [];
    const lamps: Vec2[] = [];
    const carIds = new Map<number, number>();
    CAR_COLORS.forEach((_, c) => {
      for (let part = 0; part < 4; part++)
        carIds.set(carTile(c, part as 0 | 1 | 2 | 3), part === 0 ? c : -1);
    });
    const hidden = new Set<number>([
      ...TREES.keys(),
      ...STALL_TILES.keys(),
      ...carIds.keys(),
      SCENERY.LAMP_POST,
      SCENERY.BENCH_WOOD,
      SCENERY.BENCH_STONE,
      SCENERY.AUTO_LEFT,
      SCENERY.AUTO_RIGHT,
    ]);
    for (let i = 0; i < decor.length; i++) {
      const id = decor[i] ?? -1;
      if (id < 0 || !hidden.has(id)) continue;
      const x = i % W;
      const y = Math.floor(i / W);
      const cx = (x + 0.5) * T;
      const cy = (y + 0.5) * T;
      const r = hash01(x, y);
      const tree = TREES.get(id);
      if (tree) {
        props.push({
          model: tree.model,
          x: cx,
          y: (y + 0.8) * T,
          angle: r * Math.PI * 2,
          height: tree.height * (0.85 + r * 0.3),
        });
        continue;
      }
      const kind = STALL_TILES.get(id);
      if (kind) {
        const road = nearestRoad(roads, cx, cy);
        const dx = road ? road.at.x - cx : 0;
        const dy = road ? road.at.y - cy : 1;
        const facing =
          Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
        stalls.push({ kind, x, y, facing });
        continue;
      }
      if (id === SCENERY.LAMP_POST) {
        const road = nearestRoad(roads, cx, cy);
        const rx = road ? road.at.x - cx : 0;
        const ry = road ? road.at.y - cy : -1;
        const len = Math.hypot(rx, ry) || 1;
        props.push({
          model: 'roads/light-square',
          x: cx,
          y: (y + 0.8) * T,
          angle: Math.atan2(-rx / len, -ry / len),
          height: 70,
        });
        lamps.push({ x: cx + (rx / len) * 18, y: (y + 0.8) * T + (ry / len) * 18 });
        continue;
      }
      if (id === SCENERY.BENCH_WOOD || id === SCENERY.BENCH_STONE) {
        props.push({ model: 'holiday/bench', x: cx, y: cy, angle: 0, height: 12 });
        continue;
      }
      const color = carIds.get(id);
      if ((color !== undefined && color >= 0) || id === SCENERY.AUTO_LEFT) {
        const auto = id === SCENERY.AUTO_LEFT;
        const px = (x + 1) * T;
        const py = auto ? cy : (y + 1) * T;
        const road = nearestRoad(roads, px, py);
        const angle = road ? Math.atan2(road.dir.x, road.dir.y) : Math.PI / 2;
        const model = auto ? 'cars/taxi' : (CAR_MODELS[color ?? 0] ?? 'cars/sedan');
        props.push({ model, x: px, y: py, angle, height: auto ? 34 : 40 });
      }
    }
    for (let i = 0; i < decor.length; i++) if (hidden.has(decor[i] ?? -1)) decor[i] = -1;

    const image = input.tileset.image?.getSourceImage() as HTMLImageElement | undefined;
    if (!image) throw new Error('Tileset image missing');
    const blocked = mapData.staticBlocked;
    return {
      ground: {
        widthTiles: W,
        heightTiles: map.height,
        tileSize: T,
        ground: layerIds(input, 'ground'),
        decor,
        tileset: image,
        tilesetColumns: input.tileset.columns,
      },
      footprints: footprintsOf(input),
      roads,
      props,
      stalls,
      lamps,
      interactables: mapData.interactables,
      isBlocked: (x, y) => x < 0 || y < 0 || x >= W || y >= map.height || blocked[y * W + x] === 1,
    };
  }
}
