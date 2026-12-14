import * as THREE from 'three';
import type { Direction, PlayerGender, Reaction } from '@lifesim/shared';
import type { CityAssets } from './assets';

/** World px a character stands (Mini Characters are ~0.75 units tall). */
const CHARACTER_HEIGHT = 30;
const MODEL_HEIGHT = 0.75;
const TURN_RATE = 12;
const FADE_S = 0.15;

export type CharacterPose = 'idle' | 'walk' | 'run' | 'work' | 'cheer' | 'drive';

export interface CharacterState {
  readonly x: number;
  readonly y: number;
  readonly facing: Direction;
  readonly pose: CharacterPose;
  readonly reaction: Reaction | null;
  /** Face this way (radians, `atan2(dx, dy)`), e.g. while aiming a throw; else follow movement. */
  readonly heading?: number | null;
}

const FACING_ANGLE: Readonly<Record<Direction, number>> = {
  down: 0,
  up: Math.PI,
  right: Math.PI / 2,
  left: -Math.PI / 2,
};

/** Animation clip for each state (Kenney Mini Characters' clip names). */
const CLIPS = {
  idle: 'idle',
  walk: 'walk',
  run: 'sprint',
  work: 'interact-right',
  cheer: 'emote-yes',
  drive: 'drive',
  throw: 'attack-melee-right',
  flinch: 'emote-no',
  stumble: 'fall',
  fall: 'die',
} as const;
type Clip = keyof typeof CLIPS;
const ONCE: ReadonlySet<Clip> = new Set(['throw', 'fall']);

const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/**
 * Which Kenney character someone is: by gender, varied by id, or the outfit (look) a player
 * picked (1.. = the n-th look for their gender; 0 = varied by id).
 */
export function characterFor(
  assets: CityAssets,
  gender: PlayerGender,
  key: string,
  worker = false,
  look = 0,
): string {
  const all = assets.characterSpecs();
  if (worker && all.some((c) => c.id === 'character-worker')) return 'character-worker';
  const pool = all.filter((c) => c.gender === gender && c.id !== 'character-worker');
  const index = look > 0 ? look - 1 : hash(key);
  return pool[index % Math.max(1, pool.length)]?.id ?? all[0]?.id ?? '';
}

/** How many outfits there are for a gender (for the join form). */
export const OUTFITS_PER_GENDER: Readonly<Record<PlayerGender, number>> = { male: 7, female: 6 };

/**
 * One animated person in the 3D world. The position comes from the game (already smoothed);
 * this turns them towards where they go and plays the matching animation.
 */
export class CharacterView {
  readonly root = new THREE.Group();
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<Clip, THREE.AnimationAction>();
  private current: Clip | null = null;
  private heading = 0;
  private last: { x: number; y: number } | null = null;
  private throwFor = 0;
  private throwHeading: number | null = null;
  private flinchFor = 0;
  private shadow = true;

  constructor(
    assets: CityAssets,
    readonly model: string,
  ) {
    const source = assets.cloneCharacter(model);
    if (!source) throw new Error(`Character ${model} not loaded`);
    const s = CHARACTER_HEIGHT / MODEL_HEIGHT;
    source.scene.scale.setScalar(s);
    this.root.add(source.scene);
    this.mixer = new THREE.AnimationMixer(source.scene);
    for (const [clip, name] of Object.entries(CLIPS) as [Clip, string][]) {
      const animation = source.animations.find((a) => a.name === name);
      if (!animation) continue;
      const action = this.mixer.clipAction(animation);
      if (ONCE.has(clip)) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(clip, action);
    }
  }

  /** Plays the throwing animation once, turned the way the apple flies. */
  throwApple(heading?: number): void {
    this.throwFor = 0.5;
    this.throwHeading = heading ?? null;
    this.restart('throw');
  }

  /** A quick recoil (the light hit happens between state updates). */
  flinch(): void {
    this.flinchFor = 0.45;
  }

  /** Which way they face (radians, `atan2(dx, dy)`). */
  get facingAngle(): number {
    return this.heading;
  }

  /** Casting a shadow costs a draw per mesh: only people near the view do. */
  setShadow(on: boolean): void {
    if (on === this.shadow) return;
    this.shadow = on;
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.castShadow = on;
    });
  }

  update(dt: number, state: CharacterState): void {
    this.root.position.set(state.x, 0, state.y);
    let target = this.heading;
    if (this.last) {
      const dx = state.x - this.last.x;
      const dy = state.y - this.last.y;
      if (Math.hypot(dx, dy) > 0.05 && state.reaction === null) target = Math.atan2(dx, dy);
      else if (state.pose === 'idle' || state.pose === 'work') target = FACING_ANGLE[state.facing];
    } else {
      target = FACING_ANGLE[state.facing];
      this.heading = target;
    }
    this.last = { x: state.x, y: state.y };
    if (state.reaction === null) {
      if (state.heading !== undefined && state.heading !== null) target = state.heading;
      else if (this.throwFor > 0 && this.throwHeading !== null) target = this.throwHeading;
    }
    let delta = target - this.heading;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    this.heading += delta * Math.min(1, dt * TURN_RATE);
    this.root.rotation.y = this.heading;

    this.throwFor = Math.max(0, this.throwFor - dt);
    this.flinchFor = Math.max(0, this.flinchFor - dt);
    const clip: Clip =
      state.reaction === 'fall'
        ? 'fall'
        : state.reaction === 'stumble'
          ? 'stumble'
          : state.reaction === 'flinch' || this.flinchFor > 0
            ? 'flinch'
            : this.throwFor > 0
              ? 'throw'
              : state.pose;
    if (clip !== this.current) {
      if (clip === 'fall' || clip === 'throw') this.restart(clip);
      else this.play(clip);
    }
    this.mixer.update(dt);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.root.removeFromParent();
  }

  private play(clip: Clip): void {
    const next = this.actions.get(clip) ?? this.actions.get('idle');
    if (!next) return;
    const prev = this.current ? this.actions.get(this.current) : undefined;
    this.current = clip;
    if (prev === next) return;
    next.reset().setEffectiveWeight(1).fadeIn(FADE_S).play();
    prev?.fadeOut(FADE_S);
  }

  private restart(clip: Clip): void {
    const action = this.actions.get(clip);
    if (!action) return;
    const prev = this.current ? this.actions.get(this.current) : undefined;
    this.current = clip;
    action.reset().setEffectiveWeight(1).fadeIn(0.08).play();
    if (prev && prev !== action) prev.fadeOut(0.08);
  }
}
