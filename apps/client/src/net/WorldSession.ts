import type {
  ChatMessage,
  ChristmasDecorPlan,
  DialogMessage,
  Direction,
  EmoteId,
  Environment,
  FestivalDecorPlan,
  InputFrame,
  ItemId,
  NpcActivity,
  NpcProfile,
  PlayerGender,
  Reaction,
  SignalKind,
  SignalMessage,
  ThrowEvent,
  TrafficEvent,
  Vec2,
  VehicleProfile,
  VoiceConfig,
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
  /** Reacting to an apple hit (falls over on hard hits), or null. */
  readonly reaction: Reaction | null;
}

/** Another player in the same area (smoothed for display). */
export interface OtherPlayer {
  readonly id: string;
  readonly name: string;
  readonly gender: PlayerGender;
  readonly position: Vec2;
  readonly facing: Direction;
  readonly moving: boolean;
  /** Voice chat switched on. */
  readonly voice: boolean;
  readonly reaction: Reaction | null;
  /** On a scooter (driving, or on someone's back seat). */
  readonly riding: boolean;
  /** On the back of this player's scooter, or null. */
  readonly driver: string | null;
  /** Outfit index. */
  readonly look: number;
  /** Thumbs-ups received, and apple hits landed, this visit. */
  readonly kudos: number;
  readonly hits: number;
}

/** A car or scooter right now (raw: the renderer smooths it). */
export interface VehicleLive {
  readonly position: Vec2;
  /** Unit vector the way it drives. */
  readonly heading: Vec2;
}

/** The authority's view of the local player: where it put them after which input frame. */
export interface AuthoritativeSelf {
  readonly x: number;
  readonly y: number;
  readonly seq: number;
  /** Knocked about by an apple right now (the player can't walk), or null. */
  readonly reaction: Reaction | null;
  /** On a scooter (faster), and whose back seat they're on (null when driving / walking). */
  readonly riding: boolean;
  readonly driver: string | null;
  /** Thumbs-ups received, and apple hits landed, this visit. */
  readonly kudos: number;
  readonly hits: number;
}

export interface SessionListener {
  readonly dialog: (message: DialogMessage) => void;
  readonly toast: (text: string) => void;
  readonly inventory: (items: Partial<Record<ItemId, number>>) => void;
  readonly door: (id: number, open: boolean) => void;
  readonly collected: (id: number) => void;
  /** `clockMinute` is the shared world clock online, null offline. */
  readonly environment: (env: Environment, clockMinute: number | null) => void;
  /** A chat line from a nearby player (or yourself), already cleaned up by the server. */
  readonly chat: (message: ChatMessage) => void;
  /** Voice connection set-up from another player. */
  readonly signal: (message: SignalMessage) => void;
  /** An apple was thrown, hit someone, or landed (everyone sees these). */
  readonly apple: (event: ThrowEvent) => void;
  /** A vehicle honked or ran into a player (everyone sees these). */
  readonly traffic: (event: TrafficEvent) => void;
  /** Someone nearby (or you) emoted; `from` is a session id (the local id offline). */
  readonly emote: (from: string, emote: EmoteId) => void;
  /** Someone nearby asks you (a rider) for a ride. */
  readonly rideRequest: (from: string, name: string) => void;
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
  /** The street festival (always on): stalls and flags. */
  readonly festival: FestivalDecorPlan;
  /** Cars and scooters on the roads (fixed details). */
  readonly vehicles: readonly VehicleProfile[];
  /** Your id in the shared world (null offline, where there is nobody else). */
  readonly selfId: string | null;
  /** How to reach other players for voice (null offline). */
  readonly voice: VoiceConfig | null;
  /** Begins delivering events, starting with the current environment. */
  start(listener: SessionListener): void;
  npc(id: number): NpcLive | undefined;
  vehicle(id: number): VehicleLive | undefined;
  others(): Iterable<OtherPlayer>;
  self(): AuthoritativeSelf | undefined;
  isDoorOpen(id: number): boolean;
  isCollected(id: number): boolean;
  sendInputs(frames: readonly InputFrame[]): void;
  interact(id: number): void;
  talk(id: number): void;
  endTalk(): void;
  teleport(x: number, y: number): void;
  /** Throws an apple along (dx, dy) with power 0..1. */
  throwApple(dx: number, dy: number, power: number): void;
  /** Gets on or off your scooter (a passenger: hops off). */
  ride(on: boolean): void;
  /** Asks a nearby rider for a ride. */
  requestRide(to: string): void;
  /** As a rider: accepts or declines someone's request. */
  answerRide(from: string, accept: boolean): void;
  /** Says something to the players nearby, or privately to one player (`to`, a session id). */
  chat(text: string, to?: string): void;
  setVoice(enabled: boolean): void;
  /** Shows an emote over your head to everyone nearby. */
  emote(emote: EmoteId): void;
  /** A thumbs-up to a player next to you (once per visit). */
  kudos(to: string): void;
  /** Hands one of your items to a player next to you. */
  gift(to: string, item: ItemId): void;
  /** Reports a player to the moderators. */
  report(to: string, reason: string): void;
  signal(to: string, kind: SignalKind, sdp?: string): void;
  /** Called every frame. */
  update(deltaMs: number): void;
  dispose(): void;
}
