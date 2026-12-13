import {
  WorldSimulation,
  type ActionResult,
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
  WorldSession,
} from './WorldSession';

const LOCAL_ID = 'local';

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
    return p ? { x: p.position.x, y: p.position.y, seq: p.seq } : undefined;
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

  chat(): void {
    this.listener?.toast('Chat works when you are connected to the game server.');
  }

  setVoice(): void {
    // Nobody else is here offline.
  }

  signal(): void {
    // Nobody else is here offline.
  }

  update(deltaMs: number): void {
    this.sim.tick(deltaMs / 1000);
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
