import type {
  ChristmasDecorPlan,
  DialogMessage,
  Direction,
  Environment,
  InputFrame,
  ItemId,
  NpcActivity,
  NpcProfile,
  Vec2,
} from '@lifesim/shared';

/** What the renderer needs about a person right now. */
export interface NpcLive {
  readonly position: Vec2;
  readonly facing: Direction;
  readonly moving: boolean;
  readonly activity: NpcActivity | null;
  readonly speech: string | null;
  readonly present: boolean;
  readonly isTalking: boolean;
}

/** Another player in the same area (smoothed for display). */
export interface OtherPlayer {
  readonly id: string;
  readonly name: string;
  readonly position: Vec2;
  readonly facing: Direction;
  readonly moving: boolean;
}

/** The authority's view of the local player: where it put them after which input frame. */
export interface AuthoritativeSelf {
  readonly x: number;
  readonly y: number;
  readonly seq: number;
}

export interface SessionListener {
  readonly dialog: (message: DialogMessage) => void;
  readonly toast: (text: string) => void;
  readonly inventory: (items: Partial<Record<ItemId, number>>) => void;
  readonly door: (id: number, open: boolean) => void;
  readonly collected: (id: number) => void;
  /** `clockMinute` is the shared world clock online, null offline. */
  readonly environment: (env: Environment, clockMinute: number | null) => void;
  /** The connection dropped and is being re-established, or is back (online only). */
  readonly connection: (state: 'online' | 'reconnecting') => void;
  /** The connection to the server was lost for good (never called offline). */
  readonly disconnected: () => void;
}

/**
 * The world as the scene sees it, wherever it runs: on the game server (online) or in this
 * browser (offline play-tests). The scene renders from here and sends only intents; the
 * session's authority decides what actually happens.
 */
export interface WorldSession {
  readonly online: boolean;
  /** Everyone who lives in the area (fixed details). */
  readonly people: readonly NpcProfile[];
  readonly christmas: ChristmasDecorPlan;
  /** Begins delivering events, starting with the current environment. */
  start(listener: SessionListener): void;
  npc(id: number): NpcLive | undefined;
  others(): Iterable<OtherPlayer>;
  self(): AuthoritativeSelf | undefined;
  isDoorOpen(id: number): boolean;
  isCollected(id: number): boolean;
  sendInputs(frames: readonly InputFrame[]): void;
  interact(id: number): void;
  talk(id: number): void;
  endTalk(): void;
  teleport(x: number, y: number): void;
  /** Called every frame. */
  update(deltaMs: number): void;
  dispose(): void;
}
