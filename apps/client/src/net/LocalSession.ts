import {
  WorldSimulation,
  type ActionResult,
  type EmoteId,
  type Environment,
  type InputFrame,
  type NpcProfile,
  type WorldContent,
} from '@lifesim/shared';
import type {
  AuthoritativeSelf,
  NpcLive,
  OtherPlayer,
  SessionListener,
  VehicleLive,
  WorldSession,
} from './WorldSession';

const LOCAL_ID = 'local';
/** The local player's id in apple events offline. */
export const LOCAL_PLAYER_ID = LOCAL_ID;

/**
 * Offline play (maps being made in the editor): the authoritative simulation runs in this
 * browser. It is the same code the game server runs, so behaviour matches online play exactly.
 */
export class LocalSession implements WorldSession {
  readonly online = false;
  readonly selfId = null;
  readonly voice = null;
  readonly people: readonly NpcProfile[];
  private readonly sim: WorldSimulation;
  private listener: SessionListener | undefined;

  constructor(content: WorldContent, environment: Environment, name: string) {
    this.sim = new WorldSimulation(content, environment);
    this.sim.addPlayer(LOCAL_ID, name, performance.now());
    this.people = this.sim.npcProfiles();
  }

  get christmas() {
    return this.sim.christmas;
  }

  get festival() {
    return this.sim.festival;
  }

  get vehicles() {
    return this.sim.traffic.profiles;
  }

  vehicle(id: number): VehicleLive | undefined {
    const v = this.sim.traffic.state(id);
    return v ? { position: { x: v.x, y: v.y }, heading: { x: v.hx, y: v.hy } } : undefined;
  }

  start(listener: SessionListener): void {
    this.listener = listener;
    listener.environment(this.sim.environment, null);
  }

  /** The player picked a time of day or festival (offline only). */
  setEnvironment(env: Environment): void {
    this.sim.setEnvironment(env);
    this.listener?.environment(env, null);
  }

  npc(id: number): NpcLive | undefined {
    return this.sim.npcs.get(id);
  }

  others(): Iterable<OtherPlayer> {
    return [];
  }

  self(): AuthoritativeSelf | undefined {
    const p = this.sim.player(LOCAL_ID);
    return p
      ? {
          x: p.position.x,
          y: p.position.y,
          seq: p.seq,
          reaction: p.reaction,
          riding: p.riding,
          driver: p.driver,
          kudos: 0,
          hits: 0,
        }
      : undefined;
  }

  ride(on: boolean): void {
    this.deliver(this.sim.setRiding(LOCAL_ID, on));
  }

  requestRide(): void {
    // Nobody else is here offline.
  }

  answerRide(): void {
    // Nobody else is here offline.
  }

  isDoorOpen(id: number): boolean {
    return this.sim.interactions.isDoorOpen(id);
  }

  isCollected(id: number): boolean {
    return this.sim.interactions.isCollected(id);
  }

  sendInputs(frames: readonly InputFrame[]): void {
    if (frames.length > 0) this.sim.applyInputs(LOCAL_ID, frames, performance.now());
  }

  interact(id: number): void {
    this.deliver(this.sim.interact(LOCAL_ID, id));
  }

  talk(id: number): void {
    this.deliver(this.sim.talk(LOCAL_ID, id));
  }

  endTalk(): void {
    this.sim.endTalk(LOCAL_ID);
  }

  teleport(x: number, y: number): void {
    this.deliver(this.sim.teleport(LOCAL_ID, { x, y }, performance.now()));
  }

  throwApple(dx: number, dy: number, power: number): void {
    this.deliver(this.sim.throwApple(LOCAL_ID, { x: dx, y: dy }, power, performance.now()));
  }

  chat(): void {
    this.listener?.toast('Chat works when you are connected to the game server.');
  }

  setVoice(): void {
    // Nobody else is here offline.
  }

  emote(emote: EmoteId): void {
    this.listener?.emote(LOCAL_ID, emote);
  }

  kudos(): void {
    this.listener?.toast('Thumbs-ups and gifts work when you are connected to the game server.');
  }

  gift(): void {
    this.kudos();
  }

  report(): void {
    // Nobody else is here offline.
  }

  signal(): void {
    // Nobody else is here offline.
  }

  update(deltaMs: number): void {
    this.sim.tick(deltaMs / 1000);
    for (const event of this.sim.drainEvents()) {
      // Offline the only player has the local id; online events name the session.
      this.listener?.apple(event);
    }
    for (const event of this.sim.drainTrafficEvents()) this.listener?.traffic(event);
  }

  dispose(): void {
    this.listener = undefined;
  }

  private deliver(result: ActionResult): void {
    const listener = this.listener;
    if (!listener) return;
    if (result.change?.type === 'door') listener.door(result.change.id, result.change.open);
    if (result.change?.type === 'collected') listener.collected(result.change.id);
    for (const event of result.events) {
      if (event.type === 'dialog') listener.dialog({ title: event.title, text: event.text });
      else if (event.type === 'toast') listener.toast(event.text);
      else listener.inventory(event.items);
    }
  }
}
