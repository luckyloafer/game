import type {
  EmoteId,
  Environment,
  ItemId,
  MoveInput,
  PlaceCategory,
  PlayerGender,
  Vec2,
} from '@lifesim/shared';
import type { VoiceState } from '../net/VoiceChat';
import type { TouchAction } from '../ui/touchInput';
import { MapLibrary } from '../storage/MapLibrary';
import { AreaRegistry } from './AreaRegistry';
import { EnvironmentStore } from './EnvironmentStore';
import { ProfileStore } from './ProfileStore';
import { TypedEventBus } from './TypedEventBus';

export type ConnectionStatus = 'online' | 'reconnecting' | 'offline';

/** A player in the area, as the HUD lists them and the maps show them (world px). */
export interface PlayerMarker {
  readonly id: string;
  readonly name: string;
  readonly gender: PlayerGender;
  readonly x: number;
  readonly y: number;
  readonly self: boolean;
  readonly voice: boolean;
  /** Thumbs-ups received and apple hits landed this visit. */
  readonly kudos: number;
  readonly hits: number;
}

/** Events flowing between the world simulation and the UI layer. */
export interface GameEventMap {
  'area-entered': {
    readonly name: string;
    readonly attribution: string | null;
    /** HUD label for the M key, e.g. "Areas" or "Editor". */
    readonly exitLabel: string;
  };
  'inventory-changed': { readonly items: Partial<Record<ItemId, number>> };
  'prompt-changed': { readonly text: string | null };
  'dialog-opened': { readonly title: string | null; readonly text: string };
  'dialog-closed': null;
  toast: { readonly text: string };
  /** UI finished subscribing; the world should re-publish its current state. */
  'ui-ready': null;
  /** Overview texture of the current area (1 px per tile) for the minimap / world map. */
  'minimap-ready': {
    readonly textureKey: string;
    readonly widthTiles: number;
    readonly heightTiles: number;
  };
  /** Player and camera view in world px; sent whenever either changes. */
  'view-changed': {
    readonly player: { readonly x: number; readonly y: number };
    readonly view: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
    readonly worldWidth: number;
    readonly worldHeight: number;
  };
  /** World → UI: everyone who has joined the area (you first), a few times a second. */
  'players-changed': { readonly players: readonly PlayerMarker[] };
  /** World → UI: the P key — show or hide the list of players. */
  'players-toggle-requested': null;
  /** World → UI: zoom keys while the full-screen map is open zoom the map instead. */
  'map-zoom-requested': { readonly step: -1 | 0 | 1 };
  'zoom-changed': { readonly zoom: number };
  /** Named / categorised places of the current area, for the world map (world px). */
  'places-ready': {
    readonly places: readonly {
      readonly x: number;
      readonly y: number;
      readonly category: PlaceCategory;
      readonly name: string | null;
    }[];
  };
  /** UI → world: zoom one step in (+1) or out (-1), or reset to the default (0). */
  'zoom-requested': { readonly step: -1 | 0 | 1 };
  /** UI → world: the move stick (touch devices): keys (8 ways) and its exact direction. */
  'touch-move': { readonly move: MoveInput; readonly vector: Vec2 | null };
  /** UI → world: the world was dragged (CSS px): turn / tilt the camera. */
  'camera-drag': { readonly dx: number; readonly dy: number };
  /** UI → world: back to the default camera (behind the player, following them). */
  'camera-reset-requested': null;
  /** UI → world: get on / off the scooter (the Ride button). */
  'ride-toggle-requested': null;
  /** World → UI: riding a scooter (driving or on the back). */
  'ride-state': { readonly riding: boolean; readonly passenger: boolean };
  /** World → UI: someone asks you (riding) for a ride. */
  'ride-request': { readonly from: string; readonly name: string };
  /** UI → world: your answer to a ride request. */
  'ride-answer': { readonly from: string; readonly accept: boolean };
  /** UI → world: a ride request is on screen (Y / N answer it instead of their usual jobs). */
  'ride-request-open': { readonly open: boolean };
  /** World → UI: whether the 3D camera is shown, and if it follows the player by itself. */
  'camera-mode': { readonly available: boolean; readonly following: boolean };
  /**
   * UI → world: the throw stick's aim (screen-space unit vector, y down, and power 0..1), or
   * null while it is back in the middle (letting go there cancels).
   */
  'throw-aim': { readonly aim: { x: number; y: number; power: number } | null };
  /** UI → world: the throw stick was let go: throw at the last aim (or cancel). */
  'throw-release': null;
  /** UI → world: an on-screen button, acting like its keyboard key. */
  'touch-action': { readonly action: TouchAction };
  /** UI → world: teleport the player as close as possible to this point (world px). */
  'teleport-requested': { readonly x: number; readonly y: number };
  /** World → UI: toggle the full-screen map. */
  'map-toggle-requested': null;
  /** UI → world: the full-screen map opened/closed (world pauses movement while open). */
  'map-visibility-changed': { readonly open: boolean };
  /** Map + UI: the world's time of day and festival, and who controls it. */
  'world-environment': {
    readonly env: Environment;
    /** Online the shared clock rules (minutes after midnight in Hyderabad); null offline. */
    readonly clockMinute: number | null;
  };
  /** UI → world: the player asked to change the time of day or switch Christmas. */
  'environment-change-requested': { readonly kind: 'time' | 'christmas' };
  /** World → UI: who you are and whether you are connected. */
  'player-status': {
    readonly name: string;
    readonly gender: PlayerGender;
    readonly connection: ConnectionStatus;
  };
  /** World → UI: chat can be used (online) or not. */
  'chat-available': { readonly available: boolean };
  /** World → UI: open the chat box (Enter or /). */
  'chat-open-requested': null;
  /** UI → world: send a chat line (to everyone nearby, or privately to one player). */
  'chat-send-requested': { readonly text: string; readonly to: string | null };
  /** World → UI: a chat line to show (already cleaned up by the server). */
  'chat-line': {
    readonly id: string;
    readonly name: string;
    readonly text: string;
    readonly self: boolean;
    /** Private messages: who it was sent to. */
    readonly to: { readonly id: string; readonly name: string } | null;
  };
  /** UI → world: mute or unmute a player (their chat and voice). */
  'mute-toggle-requested': { readonly id: string; readonly name: string };
  /** UI → world: switch voice chat on or off. */
  'voice-toggle-requested': null;
  /** World → UI: voice chat state; 'unavailable' offline. */
  'voice-state': { readonly state: VoiceState | 'unavailable'; readonly peers: number };
  /** UI → world: show an emote over your head. */
  'emote-requested': { readonly emote: EmoteId };
  /** UI → world: take a photo of the world (photo mode). */
  'photo-requested': null;
  /** UI → world: share an invite link to where you are. */
  'invite-requested': null;
  /** UI → world: start a private party room ('new'), or go back to the public area. */
  'room-requested': { readonly mode: 'new' | 'leave' };
  /** UI → world: a thumbs-up to a player next to you. */
  'kudos-requested': { readonly id: string };
  /** UI → world: give a player next to you one of your items. */
  'gift-requested': { readonly id: string; readonly item: ItemId };
  /** UI → world: report a player to the moderators (asks why first). */
  'report-requested': { readonly id: string; readonly name: string };
  /** UI → world: block (mute and hide the chat of) a player, or unblock them. */
  'block-toggle-requested': { readonly id: string; readonly name: string };
  /** World → UI: the private room you're in (null: the public area). */
  'room-changed': { readonly code: string | null };
  /** The player's own choice of time of day / festival changed (used offline). */
  'environment-changed': Environment;
}

export interface GameServices {
  readonly bus: TypedEventBus<GameEventMap>;
  readonly areas: AreaRegistry;
  /** Maps made in the editor, saved in this browser. */
  readonly library: MapLibrary;
  /** Day/evening/night and Christmas chosen by the player (offline play). */
  readonly environment: EnvironmentStore;
  /** The player's display name. */
  readonly profile: ProfileStore;
}

export function createServices(): GameServices {
  const bus = new TypedEventBus<GameEventMap>();
  return {
    bus,
    areas: new AreaRegistry(),
    library: new MapLibrary(),
    environment: new EnvironmentStore(bus),
    profile: new ProfileStore(),
  };
}
