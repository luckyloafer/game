import * as THREE from 'three';
import type { Vec2, VehicleProfile } from '@lifesim/shared';
import type { CityAssets } from './assets';
import { CharacterView, characterFor } from './characters';

/** Car models by variant (Kenney Car Kit). */
const CAR_MODELS = [
  'cars/sedan',
  'cars/hatchback-sports',
  'cars/suv',
  'cars/taxi',
  'cars/van',
  'cars/delivery',
] as const;
/** World px a car stands tall (the sedan is then ~66 px long, as the simulation assumes). */
const CAR_HEIGHT = 34;
const BIKE_COLORS = [0xd64541, 0x2e86de, 0xf2c94c, 0x27ae60, 0x8e44ad, 0x1b1d23] as const;
/** The rider sits this far above the ground (px). */
const RIDER_Y = 4;
/** Smoothing of the 20 Hz positions (1/s), and how far a jump snaps instead (px). */
const FOLLOW = 10;
const SNAP_PX = 140;
const TURN = 9;
/** Vehicles cast shadows this close to the focus (px). */
const SHADOW_PX = 420;

export interface VehicleInput {
  readonly profiles: readonly VehicleProfile[];
  readonly live: (id: number) => { position: Vec2; heading: Vec2 } | undefined;
}

interface View {
  readonly profile: VehicleProfile;
  readonly root: THREE.Group;
  readonly meshes: THREE.Mesh[];
  rider: CharacterView | null;
  x: number;
  y: number;
  angle: number;
  shadow: boolean;
}

/** Shared scooter parts (geometry and materials are made once). */
class BikeParts {
  readonly wheel = new THREE.CylinderGeometry(4.6, 4.6, 2.4, 14).rotateZ(Math.PI / 2);
  readonly body = new THREE.BoxGeometry(7, 6, 17);
  readonly floor = new THREE.BoxGeometry(8, 1.6, 10);
  readonly seat = new THREE.BoxGeometry(6.5, 2.4, 9);
  readonly shield = new THREE.BoxGeometry(8, 9, 1.8);
  readonly bar = new THREE.BoxGeometry(12, 1.4, 1.4);
  readonly tyre = new THREE.MeshLambertMaterial({ color: 0x222222 });
  readonly dark = new THREE.MeshLambertMaterial({ color: 0x2b2b2b });
  readonly paint = BIKE_COLORS.map((c) => new THREE.MeshLambertMaterial({ color: c }));
}

/** The cars and scooters near the view, eased along the positions the simulation sends. */
export class VehicleViews {
  private readonly views = new Map<number, View>();
  private readonly bike = new BikeParts();
  private readonly honks = new Map<number, number>();
  private time = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly assets: CityAssets,
  ) {}

  /** Places the vehicles within `radius` of the focus; the rest are not drawn. */
  update(dt: number, input: VehicleInput, focus: Vec2, radius: number): void {
    this.time += dt;
    const seen = new Set<number>();
    for (const profile of input.profiles) {
      const live = input.live(profile.id);
      if (!live) continue;
      const { position, heading } = live;
      if (Math.abs(position.x - focus.x) > radius || Math.abs(position.y - focus.y) > radius) {
        continue;
      }
      seen.add(profile.id);
      const angle = Math.atan2(heading.x, heading.y);
      let view = this.views.get(profile.id);
      if (!view) {
        view = this.create(profile, position, angle);
        this.views.set(profile.id, view);
      }
      // Ease towards the latest position and heading (they arrive 20 times a second).
      const k = 1 - Math.exp(-dt * FOLLOW);
      if (Math.hypot(position.x - view.x, position.y - view.y) > SNAP_PX) {
        view.x = position.x;
        view.y = position.y;
        view.angle = angle;
      } else {
        view.x += (position.x - view.x) * k;
        view.y += (position.y - view.y) * k;
        const delta = Math.atan2(Math.sin(angle - view.angle), Math.cos(angle - view.angle));
        view.angle += delta * Math.min(1, dt * TURN);
      }
      view.root.position.set(view.x, 0, view.y);
      view.root.rotation.y = view.angle;
      const shadow = Math.hypot(view.x - focus.x, view.y - focus.y) < SHADOW_PX;
      if (shadow !== view.shadow) {
        view.shadow = shadow;
        for (const m of view.meshes) m.castShadow = shadow;
        view.rider?.setShadow(shadow);
      }
      if (view.rider) {
        view.rider.update(dt, {
          x: view.x,
          y: view.y,
          facing: 'down',
          pose: 'drive',
          reaction: null,
          heading: view.angle,
        });
        view.rider.root.position.y = RIDER_Y;
      }
    }
    for (const [id, view] of this.views) {
      if (seen.has(id)) continue;
      this.remove(view);
      this.views.delete(id);
    }
  }

  /** A honk: shown over the vehicle for a moment. */
  honk(id: number): void {
    this.honks.set(id, this.time + 1.4);
  }

  /** Vehicles honking now (for the labels). */
  *honking(): Generator<{ x: number; y: number; id: number }> {
    for (const [id, until] of this.honks) {
      if (until < this.time) {
        this.honks.delete(id);
        continue;
      }
      const view = this.views.get(id);
      if (view) yield { x: view.x, y: view.y, id };
    }
  }

  /** Where a vehicle is drawn (for effects), if it is near. */
  positionOf(id: number): Vec2 | null {
    const view = this.views.get(id);
    return view ? { x: view.x, y: view.y } : null;
  }

  /** A scooter for a player to ride (no rider: the player's own character sits on it). */
  scooter(variant: number): THREE.Group {
    const root = new THREE.Group();
    this.buildScooter(root, [], variant);
    return root;
  }

  private buildScooter(root: THREE.Group, meshes: THREE.Mesh[], variant: number): void {
    const b = this.bike;
    const paint = b.paint[variant % b.paint.length] ?? b.dark;
    const part = (
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      x: number,
      y: number,
      z: number,
    ) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      root.add(mesh);
      meshes.push(mesh);
    };
    part(b.wheel, b.tyre, 0, 4.6, 10);
    part(b.wheel, b.tyre, 0, 4.6, -10);
    part(b.body, paint, 0, 9, -3);
    part(b.floor, b.dark, 0, 6, 3);
    part(b.seat, b.dark, 0, 13, -4);
    part(b.shield, paint, 0, 12, 9);
    part(b.bar, b.dark, 0, 18, 9);
  }

  dispose(): void {
    for (const view of this.views.values()) this.remove(view);
    this.views.clear();
  }

  private create(profile: VehicleProfile, position: Vec2, angle: number): View {
    const root = new THREE.Group();
    const meshes: THREE.Mesh[] = [];
    let rider: CharacterView | null = null;
    if (profile.kind === 'car') {
      const model = CAR_MODELS[profile.variant % CAR_MODELS.length] ?? 'cars/sedan';
      const spec = this.assets.spec(model);
      const geometry = this.assets.geometry(model);
      const material = spec ? this.assets.material(spec.kit) : undefined;
      if (spec && geometry && material) {
        const mesh = new THREE.Mesh(geometry, material);
        const s = CAR_HEIGHT / Math.max(0.01, spec.size[1]);
        mesh.scale.setScalar(s);
        mesh.position.set(
          -(spec.min[0] + spec.size[0] / 2) * s,
          -spec.min[1] * s,
          -(spec.min[2] + spec.size[2] / 2) * s,
        );
        mesh.receiveShadow = true;
        root.add(mesh);
        meshes.push(mesh);
      }
    } else {
      this.buildScooter(root, meshes, profile.variant);
      try {
        const gender = profile.id % 3 === 0 ? 'female' : 'male';
        rider = new CharacterView(
          this.assets,
          characterFor(this.assets, gender, `rider-${String(profile.id)}`),
        );
        this.scene.add(rider.root);
      } catch {
        rider = null;
      }
    }
    for (const m of meshes) m.castShadow = true;
    root.position.set(position.x, 0, position.y);
    root.rotation.y = angle;
    this.scene.add(root);
    return { profile, root, meshes, rider, x: position.x, y: position.y, angle, shadow: true };
  }

  private remove(view: View): void {
    view.root.removeFromParent();
    view.rider?.dispose();
  }
}
