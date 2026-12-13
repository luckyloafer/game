import { describe, expect, it } from 'vitest';
import {
  CollisionGrid,
  NET,
  stepPlayer,
  TILE_SIZE,
  WorldSimulation,
  type InputFrame,
  type MoveInput,
  type Vec2,
  type WorldMapData,
} from '@lifesim/shared';
import { InputPredictor } from './InputPredictor';

const RIGHT: MoveInput = { up: false, down: false, left: false, right: true };
const IDLE: MoveInput = { up: false, down: false, left: false, right: false };
const W = 30;
const H = 10;

function map(): WorldMapData {
  return {
    widthTiles: W,
    heightTiles: H,
    tileSize: TILE_SIZE,
    staticBlocked: new Uint8Array(W * H),
    decor: new Int16Array(W * H).fill(-1),
    roofed: new Uint8Array(W * H),
    spawn: { x: 2.5 * TILE_SIZE, y: 5 * TILE_SIZE },
    interactables: [],
    npcs: [],
  };
}

describe('InputPredictor', () => {
  it('turns rendered frames into whole-millisecond input frames', () => {
    const p = new InputPredictor();
    expect(p.frames(IDLE, 16)).toEqual([]);
    // 16.6 ms frames: the fractions carry over so no time is lost.
    const a = p.frames(RIGHT, 16.6);
    const b = p.frames(RIGHT, 16.6);
    const c = p.frames(RIGHT, 16.8);
    expect([...a, ...b, ...c].reduce((sum, f) => sum + f.dt, 0)).toBe(50);
    expect(a[0]?.seq).toBe(1);
    // A long frame (a hiccup) is split so no frame exceeds the server's limit.
    const long = p.frames(RIGHT, 250);
    expect(long.map((f) => f.dt)).toEqual([100, 100, 50]);
    // Letting go sends exactly one stop frame.
    expect(p.frames(IDLE, 16)).toEqual([{ seq: 7, keys: 0, dt: 1 }]);
    expect(p.frames(IDLE, 16)).toEqual([]);
  });

  it('replays unacknowledged frames on top of the authority', () => {
    const grid = new CollisionGrid(W, H, TILE_SIZE, new Uint8Array(W * H));
    const replay = (from: Vec2, f: InputFrame) => stepPlayer(from, f.keys, f.dt, grid);
    const p = new InputPredictor();
    const frames = [...p.frames(RIGHT, 50), ...p.frames(RIGHT, 50), ...p.frames(RIGHT, 50)];
    // The server has applied the first frame only, from x = 100.
    const corrected = p.reconcile({ x: 100, y: 160, seq: frames[0]?.seq ?? 0 }, replay);
    expect(corrected?.x).toBeCloseTo(100 + 120 * 0.1);
    expect(p.pendingCount).toBe(2);
    // Same authority again: nothing to do.
    expect(p.reconcile({ x: 100, y: 160, seq: frames[0]?.seq ?? 0 }, replay)).toBeUndefined();
  });

  it('predicts exactly what the server computes', () => {
    const sim = new WorldSimulation(
      { map: map(), roads: [] },
      { timeOfDay: 'day', christmas: false },
    );
    const server = sim.addPlayer('me', 'Asha', 0);
    const grid = new CollisionGrid(W, H, TILE_SIZE, new Uint8Array(W * H));
    const p = new InputPredictor();
    let predicted = server.position;
    let now = 0;
    for (let i = 0; i < 20; i++) {
      const frames = p.frames(RIGHT, 16.7);
      for (const f of frames) predicted = stepPlayer(predicted, f.keys, f.dt, grid);
      now += 16.7;
      sim.applyInputs('me', frames, now + NET.INITIAL_MOVE_BUDGET_MS);
    }
    const authority = { x: server.position.x, y: server.position.y, seq: server.seq };
    expect(p.reconcile(authority, (from, f) => stepPlayer(from, f.keys, f.dt, grid))).toEqual(
      predicted,
    );
  });
});
