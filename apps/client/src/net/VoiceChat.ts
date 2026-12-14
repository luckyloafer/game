import { distance, VOICE, type Vec2, type VoiceConfig } from '@lifesim/shared';
import type { OtherPlayer } from './WorldSession';

/** How long to wait for network candidates before sending a description anyway (ms). */
const GATHER_TIMEOUT_MS = 2500;
/** After a failed connection, wait before trying the same player again (ms). */
const RETRY_AFTER_MS = 10_000;
/** User gestures that let the browser start audio. */
const UNLOCK_EVENTS = ['pointerdown', 'keydown', 'touchend'] as const;
/** After the other side hangs up, wait this long before calling them again (ms). */
const RECALL_AFTER_MS = 3000;
/** A call nobody answers is abandoned after this long (ms). */
const ANSWER_TIMEOUT_MS = 15_000;

export interface VoicePlan {
  /** Players to call now (we place the call: our id sorts first). */
  readonly call: readonly string[];
  /** Connections to end (they left, turned voice off, walked away, or others are closer). */
  readonly drop: readonly string[];
}

/**
 * Who to talk to: the closest players with voice on, within range, at most MAX_PEERS. Existing
 * connections are kept until DROP_PX (hysteresis). Exactly one side places each call (the lower
 * session id), so two players never call each other at once.
 */
export function planVoicePeers(
  selfId: string,
  me: Vec2,
  others: Iterable<OtherPlayer>,
  connected: ReadonlySet<string>,
): VoicePlan {
  const candidates: { id: string; d: number }[] = [];
  for (const p of others) {
    if (!p.voice || p.id === selfId) continue;
    const d = distance(me, p.position);
    const limit = connected.has(p.id) ? VOICE.DROP_PX : VOICE.RANGE_PX;
    if (d <= limit) candidates.push({ id: p.id, d });
  }
  candidates.sort((a, b) => a.d - b.d);
  const wanted = new Set(candidates.slice(0, VOICE.MAX_PEERS).map((c) => c.id));
  return {
    call: [...wanted].filter((id) => !connected.has(id) && selfId < id),
    drop: [...connected].filter((id) => !wanted.has(id)),
  };
}

/** Volume for a voice at some distance: full up close, fading to silence at DROP_PX. */
export function voiceVolume(d: number): number {
  const t = (d - VOICE.FULL_VOLUME_PX) / (VOICE.DROP_PX - VOICE.FULL_VOLUME_PX);
  const v = 1 - Math.min(1, Math.max(0, t));
  return v * v;
}

interface Peer {
  readonly pc: RTCPeerConnection;
  readonly createdAt: number;
  audio: HTMLAudioElement | null;
  /** When the connection dropped to "disconnected" (null while fine). */
  disconnectedAt: number | null;
  announced: boolean;
}

export type VoiceState = 'off' | 'starting' | 'on' | 'denied' | 'unsupported' | 'insecure';

/** What happened to a voice connection (for messages to the player). */
export type VoicePeerEvent = 'connected' | 'failed';

type Signal = (to: string, kind: 'offer' | 'answer' | 'bye', sdp?: string) => void;

/** A connection that stays "disconnected" this long is given up (it rarely comes back). */
const DISCONNECTED_GIVE_UP_MS = 6000;

/** Waits until the browser has found its network candidates (so one message carries all). */
function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = setTimeout(done, GATHER_TIMEOUT_MS);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

/**
 * Proximity voice chat: audio goes directly between nearby players' browsers (WebRTC), the
 * game server only passes the set-up messages. Voices get quieter with distance, connections
 * open and close as players move, and the microphone is only opened when the player asks.
 */
export class VoiceChat {
  private stream: MediaStream | null = null;
  private readonly peers = new Map<string, Peer>();
  private readonly failedAt = new Map<string, number>();
  private readonly positions = new Map<string, Vec2>();
  private readonly audioRoot: HTMLElement;
  private muted: ReadonlySet<string> = new Set();
  private current: VoiceState = 'off';
  /** Voices the browser refused to play until the player touches the page (autoplay rules). */
  private readonly blocked = new Set<HTMLAudioElement>();

  constructor(
    private readonly config: VoiceConfig,
    private readonly signal: Signal,
    private readonly onState: (state: VoiceState) => void,
    private readonly onPeer: (id: string, event: VoicePeerEvent) => void = () => undefined,
  ) {
    this.audioRoot = document.createElement('div');
    this.audioRoot.className = 'ls-voice-audio';
    this.audioRoot.setAttribute('aria-hidden', 'true');
    document.body.append(this.audioRoot);
    for (const type of UNLOCK_EVENTS) document.addEventListener(type, this.unlock, true);
  }

  /** Any tap, click or key press lets blocked voices play (phones block audio until then). */
  private readonly unlock = (): void => {
    for (const audio of [...this.blocked]) {
      audio
        .play()
        .then(() => this.blocked.delete(audio))
        .catch(() => undefined);
    }
  };

  get state(): VoiceState {
    return this.current;
  }

  get enabled(): boolean {
    return this.current === 'on';
  }

  /** Players you are talking with right now. */
  get connectedCount(): number {
    let n = 0;
    for (const peer of this.peers.values()) if (peer.pc.connectionState === 'connected') n++;
    return n;
  }

  /** Opens the microphone (the browser asks the player for permission the first time). */
  async enable(): Promise<boolean> {
    if (this.current === 'on' || this.current === 'starting') return this.current === 'on';
    // Browsers only give the microphone to secure pages (https, or localhost).
    if (!window.isSecureContext) {
      this.setState('insecure');
      return false;
    }
    if (typeof RTCPeerConnection === 'undefined' || !('mediaDevices' in navigator)) {
      this.setState('unsupported');
      return false;
    }
    this.setState('starting');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } catch {
      this.setState('denied');
      return false;
    }
    // Read through the getter: the state may have changed while we awaited.
    if (this.state !== 'starting') {
      // Switched off (or disposed) while the permission prompt was open.
      this.releaseMic();
      return false;
    }
    this.setState('on');
    return true;
  }

  disable(): void {
    for (const id of [...this.peers.keys()]) this.close(id, true);
    this.releaseMic();
    this.setState('off');
  }

  setMuted(muted: ReadonlySet<string>): void {
    this.muted = muted;
    for (const [id, peer] of this.peers) if (peer.audio) peer.audio.muted = muted.has(id);
  }

  /** Call a few times a second: opens, closes and fades connections as players move. */
  update(selfId: string, me: Vec2, others: Iterable<OtherPlayer>): void {
    this.positions.clear();
    const list = [...others];
    for (const p of list) this.positions.set(p.id, p.position);
    if (!this.enabled) return;
    const now = performance.now();
    const plan = planVoicePeers(selfId, me, list, new Set(this.peers.keys()));
    for (const id of plan.drop) this.close(id, true);
    for (const id of plan.call) {
      if (now - (this.failedAt.get(id) ?? -Infinity) < RETRY_AFTER_MS) continue;
      void this.call(id);
    }
    for (const [id, peer] of [...this.peers]) {
      const state = peer.pc.connectionState;
      if (state !== 'connected' && now - peer.createdAt > ANSWER_TIMEOUT_MS && !peer.announced) {
        this.fail(id);
        continue;
      }
      if (state === 'disconnected') {
        peer.disconnectedAt ??= now;
        if (now - peer.disconnectedAt > DISCONNECTED_GIVE_UP_MS) {
          this.fail(id);
          continue;
        }
      } else {
        peer.disconnectedAt = null;
      }
      const at = this.positions.get(id);
      if (peer.audio && at) peer.audio.volume = voiceVolume(distance(me, at));
    }
  }

  /** Set-up messages from other players (already validated: audio only). */
  async handleSignal(from: string, kind: 'offer' | 'answer' | 'bye', sdp?: string): Promise<void> {
    if (kind === 'bye') {
      // Don't ring straight back (they may have just turned voice off or walked away).
      this.failedAt.set(from, performance.now() - RETRY_AFTER_MS + RECALL_AFTER_MS);
      this.close(from, false);
      return;
    }
    if (!this.enabled) {
      if (kind === 'offer') this.signal(from, 'bye');
      return;
    }
    try {
      if (kind === 'offer' && sdp !== undefined) {
        // Only accept calls from someone we can see nearby.
        if (!this.positions.has(from)) return;
        this.close(from, false);
        const peer = this.open(from);
        await peer.pc.setRemoteDescription({ type: 'offer', sdp });
        await peer.pc.setLocalDescription(await peer.pc.createAnswer());
        await gathered(peer.pc);
        const answer = peer.pc.localDescription?.sdp;
        if (this.peers.get(from) === peer && answer) this.signal(from, 'answer', answer);
      } else if (kind === 'answer' && sdp !== undefined) {
        const peer = this.peers.get(from);
        if (peer?.pc.signalingState === 'have-local-offer') {
          await peer.pc.setRemoteDescription({ type: 'answer', sdp });
        }
      }
    } catch (error: unknown) {
      console.warn('Voice connection set-up failed', error);
      this.fail(from);
    }
  }

  /** The player left the area. */
  forget(id: string): void {
    this.close(id, false);
    this.failedAt.delete(id);
  }

  dispose(): void {
    this.disable();
    for (const type of UNLOCK_EVENTS) document.removeEventListener(type, this.unlock, true);
    this.blocked.clear();
    this.audioRoot.remove();
  }

  private async call(id: string): Promise<void> {
    try {
      const peer = this.open(id);
      await peer.pc.setLocalDescription(await peer.pc.createOffer());
      await gathered(peer.pc);
      const offer = peer.pc.localDescription?.sdp;
      if (this.peers.get(id) === peer && offer) this.signal(id, 'offer', offer);
    } catch (error: unknown) {
      console.warn('Could not start a voice connection', error);
      this.fail(id);
    }
  }

  private open(id: string): Peer {
    const pc = new RTCPeerConnection({
      iceServers: this.config.iceServers.map((s) => ({
        urls: [...s.urls],
        ...(s.username === undefined ? {} : { username: s.username }),
        ...(s.credential === undefined ? {} : { credential: s.credential }),
      })),
      iceTransportPolicy: this.config.relayOnly ? 'relay' : 'all',
      bundlePolicy: 'max-bundle',
    });
    const peer: Peer = {
      pc,
      createdAt: performance.now(),
      audio: null,
      disconnectedAt: null,
      announced: false,
    };
    this.peers.set(id, peer);
    for (const track of this.stream?.getAudioTracks() ?? []) {
      if (this.stream) pc.addTrack(track, this.stream);
    }
    pc.addEventListener('track', (event) => {
      if (event.track.kind !== 'audio' || this.peers.get(id) !== peer) return;
      const audio = peer.audio ?? document.createElement('audio');
      audio.autoplay = true;
      audio.muted = this.muted.has(id);
      audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
      if (!peer.audio) this.audioRoot.append(audio);
      peer.audio = audio;
      audio.play().catch(() => {
        // Blocked by the browser's autoplay rules: played on the player's next tap or key.
        this.blocked.add(audio);
      });
    });
    pc.addEventListener('connectionstatechange', () => {
      if (this.peers.get(id) !== peer) return;
      if (pc.connectionState === 'failed') {
        this.fail(id);
      } else if (pc.connectionState === 'connected' && !peer.announced) {
        peer.announced = true;
        this.onPeer(id, 'connected');
      }
    });
    return peer;
  }

  private fail(id: string): void {
    const peer = this.peers.get(id);
    // Only tell the player about connections that never worked (not ones they walked out of).
    if (peer && !peer.announced) this.onPeer(id, 'failed');
    this.failedAt.set(id, performance.now());
    this.close(id, true);
  }

  private close(id: string, tell: boolean): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    peer.pc.close();
    if (peer.audio) {
      this.blocked.delete(peer.audio);
      peer.audio.srcObject = null;
      peer.audio.remove();
    }
    if (tell) this.signal(id, 'bye');
  }

  private releaseMic(): void {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
  }

  private setState(state: VoiceState): void {
    this.current = state;
    this.onState(state);
  }
}
