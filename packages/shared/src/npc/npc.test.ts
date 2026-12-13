import { describe, expect, it } from 'vitest';
import { TILE_SIZE } from '../constants/game';
import { CollisionGrid } from '../world/CollisionGrid';
import { standingPointInTile } from '../world/reachability';
import { TILE } from '../world/tileset';
import { describeDirection, npcDialogue } from './dialogue';
import type { NpcSpawn } from './npcSpawn';
import { NpcSimulation, NPC_TUNING, type NpcWorld } from './NpcSimulation';
import { findPath, walkableRegion } from './pathfinding';

const T = TILE_SIZE;

/**
 * A 12x8 test map: a 6x5 room (walls at x=0..5, y=0..4) with a door at (3,4) and a desk at
 * (2,2); open ground outside.
 */
function makeWorld(): NpcWorld & { blocked: Uint8Array } {
  const w = 12;
  const h = 8;
  const blocked = new Uint8Array(w * h);
  const decor = new Map<number, number>();
  for (let x = 0; x <= 5; x++) {
    blocked[x] = 1;
    blocked[4 * w + x] = 1;
  }
  for (let y = 0; y <= 4; y++) {
    blocked[y * w] = 1;
    blocked[y * w + 5] = 1;
  }
  blocked[4 * w + 3] = 0; // doorway (a door object makes it a door)
  blocked[2 * w + 2] = 1;
  decor.set(2 * w + 2, TILE.DESK_PC);
  const grid = new CollisionGrid(w, h, T, blocked);
  return {
    grid,
    blocked,
    decorAt: (x, y) => decor.get(y * w + x),
    isDoor: (x, y) => x === 3 && y === 4,
  };
}

const spawn = (overrides: Partial<NpcSpawn> = {}): NpcSpawn => ({
  id: 7,
  tileX: 2,
  tileY: 1,
  position: standingPointInTile({ x: 2, y: 1 }),
  role: 'office-worker',
  name: 'Kiran',
  look: 0,
  behaviour: 'work',
  radius: 10,
  place: { category: 'office', name: 'DLF Tower' },
  ...overrides,
});

describe('npc pathfinding', () => {
  it('keeps people inside their building (doors are not crossed)', () => {
    const world = makeWorld();
    const inside = walkableRegion(world.grid, { x: 2, y: 1 }, 10, world.isDoor);
    // Room interior is x 1..4, y 1..3 minus the desk = 11 cells.
    expect(inside.size).toBe(11);
    const outside = walkableRegion(world.grid, { x: 8, y: 6 }, 10, world.isDoor);
    expect(outside.has(3 * 12 + 3)).toBe(false);
  });

  it('finds shortest paths around obstacles and reports unreachable goals', () => {
    const world = makeWorld();
    const region = walkableRegion(world.grid, { x: 2, y: 1 }, 10, world.isDoor);
    const path = findPath(12, region, { x: 1, y: 2 }, { x: 3, y: 2 });
    expect(path).toHaveLength(4); // around the desk
    expect(path?.at(-1)).toEqual({ x: 3, y: 2 });
    expect(findPath(12, region, { x: 1, y: 1 }, { x: 8, y: 6 })).toBeUndefined();
  });
});

describe('NpcSimulation', () => {
  it('walks office workers to their desk and has them work there', () => {
    const sim = new NpcSimulation(makeWorld(), [spawn()], 3);
    const agent = sim.agents[0];
    let worked = false;
    for (let t = 0; t < 600 && !worked; t++) {
      sim.update(0.1, [{ x: 2000, y: 2000 }]);
      if (agent?.activity !== null && agent?.moving === false) worked = true;
    }
    // Frozen: the focus is too far away.
    expect(worked).toBe(false);

    const near = { x: 9 * T, y: 6 * T };
    for (let t = 0; t < 600 && !worked; t++) {
      sim.update(0.1, [near]);
      if (agent && agent.activity !== null && !agent.moving) worked = true;
    }
    expect(worked).toBe(true);
    // At a desk-side cell, facing the desk (2,2).
    const cell = {
      x: Math.floor((agent?.position.x ?? 0) / T),
      y: Math.floor((agent?.position.y ?? 0) / T),
    };
    const besideDesk = Math.abs(cell.x - 2) + Math.abs(cell.y - 2) === 1;
    expect(besideDesk).toBe(true);
  });

  it('squeezes past a player standing in a corridor instead of crawling', () => {
    // A one-tile corridor along y = 6 (x 1..10) with the only desk at (10,5), past the player.
    const w = 12;
    const blocked = new Uint8Array(w * 8).fill(1);
    for (let x = 1; x <= 10; x++) blocked[6 * w + x] = 0;
    const world: NpcWorld = {
      grid: new CollisionGrid(w, 8, T, blocked),
      decorAt: (x, y) => (x === 10 && y === 5 ? TILE.DESK_PC : undefined),
      isDoor: () => false,
    };
    const worker = spawn({ tileX: 1, tileY: 6, position: standingPointInTile({ x: 1, y: 6 }) });
    const sim = new NpcSimulation(world, [worker], 3);
    const agent = sim.agents[0];
    const player = standingPointInTile({ x: 5, y: 6 });
    let arrivedAt = -1;
    for (let t = 0; t < 600 && arrivedAt < 0; t++) {
      sim.update(0.05, [player]);
      if ((agent?.position.x ?? 0) >= 9.5 * T) arrivedAt = t * 0.05;
    }
    // 9 tiles at 60 px/s plus a 2 s wait is ~7 s; crawling past would take close to a minute.
    expect(arrivedAt).toBeGreaterThan(0);
    expect(arrivedAt).toBeLessThan(20);
  });
  it('is deterministic for the same seed', () => {
    const run = () => {
      const sim = new NpcSimulation(
        makeWorld(),
        [
          spawn({
            role: 'pedestrian',
            behaviour: 'wander',
            tileX: 8,
            tileY: 6,
            position: standingPointInTile({ x: 8, y: 6 }),
          }),
        ],
        9,
      );
      for (let t = 0; t < 200; t++) sim.update(0.1, [{ x: 0, y: 0 }]);
      return sim.agents[0]?.position;
    };
    expect(run()).toEqual(run());
  });

  it('steps out of a prop placed on them and keeps walking around it', () => {
    const world = makeWorld();
    const walker = spawn({
      role: 'pedestrian',
      behaviour: 'wander',
      tileX: 8,
      tileY: 6,
      position: standingPointInTile({ x: 8, y: 6 }),
    });
    const sim = new NpcSimulation(world, [walker], 5);
    const agent = sim.agents[0];
    // A festival prop appears right on their spawn (and where they stand).
    world.grid.setDynamicBlocked(8, 6, true);
    sim.resetRegions();
    const tile = () => ({
      x: Math.floor((agent?.position.x ?? 0) / T),
      y: Math.floor((agent?.position.y ?? 0) / T),
    });
    expect(world.grid.isBlockedTile(tile().x, tile().y)).toBe(false);
    const start = tile();
    let moved = false;
    for (let t = 0; t < 400; t++) {
      sim.update(0.1, [{ x: 8 * T, y: 6 * T }]);
      const now = tile();
      expect(world.grid.isBlockedTile(now.x, now.y)).toBe(false);
      if (now.x !== start.x || now.y !== start.y) moved = true;
    }
    expect(moved).toBe(true);
  });

  it('stops to talk, faces the player, and resumes when they leave', () => {
    const sim = new NpcSimulation(makeWorld(), [spawn()], 3);
    const agent = sim.agents[0];
    const player = { x: agent?.position.x ?? 0, y: (agent?.position.y ?? 0) + T };
    expect(sim.startTalk(7, player)?.facing).toBe('down');
    expect(agent?.isTalking).toBe(true);
    sim.update(0.1, [player]);
    expect(agent?.isTalking).toBe(true);
    const far = { x: player.x + NPC_TUNING.TALK_RANGE_PX * 2, y: player.y };
    sim.update(0.1, [far]);
    expect(agent?.isTalking).toBe(false);
  });
});

describe('npc dialogue', () => {
  it('names their workplace, cycles lines and gives real directions', () => {
    const places = [
      { x: 0, y: -3200, category: 'food' as const, name: 'Paradise Biryani' },
      { x: 50, y: 0, category: 'office' as const, name: 'DLF Tower' },
    ];
    const first = npcDialogue(spawn(), 1, { x: 0, y: 0 }, places);
    expect(first.title).toBe('Kiran · Software engineer');
    const texts = [1, 2, 3].map((n) => npcDialogue(spawn(), n, { x: 0, y: 0 }, places).text);
    expect(new Set(texts).size).toBe(3);
    expect(texts[2]).toBe('Hungry? Paradise Biryani is about 200 m to the north.');
    expect(texts.join(' ')).not.toContain('{place}');
  });

  it('describes distance and compass direction', () => {
    expect(describeDirection({ x: 0, y: 0 }, { x: 320, y: 320 })).toBe(
      'about 30 m to the south-east',
    );
  });
});
