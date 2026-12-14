import { describe, expect, it } from 'vitest';
import { PLAYER, TILE_SIZE } from '../constants/game';
import type { Interactable } from '../interaction/interactables';
import {
  decodeKeys,
  encodeKeys,
  inputBatchSchema,
  joinOptionsSchema,
  NET,
  normalizePlayerName,
} from '../net/protocol';
import { environmentAt, formatClock, timeOfDayAt } from '../world/environment';
import { standingPointInTile } from '../world/reachability';
import type { WorldMapData } from '../world/worldMap';
import { WorldSimulation } from './WorldSimulation';

const T = TILE_SIZE;
const W = 40;
const H = 24;
const RIGHT = encodeKeys({ up: false, down: false, left: false, right: true });
const DAY = { timeOfDay: 'day', christmas: false } as const;
const XMAS = { timeOfDay: 'day', christmas: true } as const;

/** An open 40x24 field: a sign, an item and a door well away from the start at tile (8,12). */
function field(): WorldMapData {
  const interactables: Interactable[] = [
    { kind: 'sign', id: 1, position: { x: 20.5 * T, y: 12.5 * T }, text: 'Hello' },
    { kind: 'item', id: 2, position: { x: 22.5 * T, y: 12.5 * T }, itemId: 'coin', quantity: 5 },
    {
      kind: 'door',
      id: 3,
      position: { x: 30.5 * T, y: 3.5 * T },
      tileX: 30,
      tileY: 3,
      initiallyOpen: false,
    },
  ];
  return {
    widthTiles: W,
    heightTiles: H,
    tileSize: T,
    staticBlocked: new Uint8Array(W * H),
    decor: new Int16Array(W * H).fill(-1),
    roofed: new Uint8Array(W * H),
    spawn: standingPointInTile({ x: 8, y: 12 }),
    interactables,
    npcs: [
      {
        id: 4,
        tileX: 30,
        tileY: 18,
        position: standingPointInTile({ x: 30, y: 18 }),
        role: 'vendor',
        name: 'Raju',
        look: 0,
        behaviour: 'stand',
        radius: 1,
      },
    ],
  };
}

const world = (env: { timeOfDay: 'day'; christmas: boolean } = DAY) =>
  new WorldSimulation({ map: field(), roads: [] }, env);

describe('WorldSimulation movement', () => {
  it('moves players from their inputs and ignores replayed frames', () => {
    const sim = world();
    const p = sim.addPlayer('a', 'Asha', 0);
    const start = p.position.x;
    sim.applyInputs('a', [{ seq: 1, keys: RIGHT, dt: 100 }], 100);
    expect(p.position.x).toBeCloseTo(start + PLAYER.SPEED * 0.1);
    expect(p.seq).toBe(1);
    expect(p.facing).toBe('right');
    expect(p.moving).toBe(true);
    // The same frame again (a replay) changes nothing.
    sim.applyInputs('a', [{ seq: 1, keys: RIGHT, dt: 100 }], 200);
    expect(p.position.x).toBeCloseTo(start + PLAYER.SPEED * 0.1);
  });

  it("can't be sped up by claiming more time than really passed", () => {
    const sim = world();
    const p = sim.addPlayer('a', 'Asha', 0);
    const start = p.position.x;
    // Ten 100 ms frames claimed only 100 ms after joining.
    const frames = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1, keys: RIGHT, dt: 100 }));
    sim.applyInputs('a', frames, 100);
    const allowed = (NET.INITIAL_MOVE_BUDGET_MS + 100) / 1000;
    expect(p.position.x - start).toBeCloseTo(PLAYER.SPEED * allowed);
    expect(p.seq).toBe(10);
  });
});

describe('WorldSimulation actions', () => {
  it('validates range and shares doors and items between players', () => {
    const sim = world();
    const a = sim.addPlayer('a', 'Asha', 0);
    const b = sim.addPlayer('b', 'Ben', 0);
    // Too far away.
    expect(sim.interact('a', 2)).toEqual({ events: [] });
    a.position = { x: 22.5 * T, y: 13.5 * T };
    const picked = sim.interact('a', 2);
    expect(picked.change).toEqual({ type: 'collected', id: 2 });
    expect(picked.events).toContainEqual({ type: 'inventory', items: { coin: 5 } });
    b.position = a.position;
    expect(sim.interact('b', 2)).toEqual({ events: [] });

    a.position = { x: 30.5 * T, y: 4.6 * T };
    expect(sim.interact('a', 3).change).toEqual({ type: 'door', id: 3, open: true });
    expect(sim.grid.isBlockedTile(30, 3)).toBe(false);
    // Ben stands in the doorway, so it can't be closed on him.
    b.position = { x: 30.5 * T, y: 3.8 * T };
    expect(sim.interact('a', 3).events).toContainEqual({
      type: 'toast',
      text: 'Something is in the way.',
    });

    a.position = { x: 20.5 * T, y: 13.4 * T };
    expect(sim.interact('a', 1).events).toEqual([{ type: 'dialog', title: null, text: 'Hello' }]);
  });

  it('talks one at a time and gives presents once per player', () => {
    const sim = world(XMAS);
    const santa = sim.npcs.agents.find((n) => n.spawn.role === 'santa');
    expect(santa?.present).toBe(true);
    if (!santa) return;
    const a = sim.addPlayer('a', 'Asha', 0);
    const b = sim.addPlayer('b', 'Ben', 0);
    a.position = { x: santa.position.x + 20, y: santa.position.y };
    b.position = { x: santa.position.x - 20, y: santa.position.y };

    const first = sim.talk('a', santa.id);
    expect(first.events[0]?.type).toBe('dialog');
    expect(first.events).toContainEqual({ type: 'inventory', items: { gift: 1 } });
    expect(a.talkingTo).toBe(santa.id);
    expect(sim.talk('b', santa.id).events).toEqual([
      { type: 'toast', text: 'Santa is talking to someone else.' },
    ]);

    sim.endTalk('a');
    expect(santa.isTalking).toBe(false);
    expect(sim.talk('b', santa.id).events).toContainEqual({
      type: 'inventory',
      items: { gift: 1 },
    });
    sim.endTalk('b');
    // No second gift for Asha.
    expect(sim.talk('a', santa.id).events.some((e) => e.type === 'inventory')).toBe(false);
    // Leaving ends the conversation.
    sim.removePlayer('a');
    expect(santa.isTalking).toBe(false);
  });

  it('rate-limits teleports', () => {
    const sim = world();
    const p = sim.addPlayer('a', 'Asha', 0);
    expect(sim.teleport('a', { x: 25 * T, y: 20 * T }, 5000).events).toEqual([
      { type: 'toast', text: 'Teleported' },
    ]);
    expect(p.position).toEqual(standingPointInTile({ x: 25, y: 20 }));
    expect(sim.teleport('a', { x: 2 * T, y: 2 * T }, 5100)).toEqual({ events: [] });
    expect(p.position).toEqual(standingPointInTile({ x: 25, y: 20 }));
  });

  it('puts up the Christmas tree as an obstacle and moves anyone standing there', () => {
    const sim = world();
    const tree = sim.christmas.tree;
    expect(tree).not.toBeNull();
    if (!tree) return;
    const p = sim.addPlayer('a', 'Asha', 0);
    p.position = standingPointInTile(tree);
    expect(sim.grid.isBlockedTile(tree.x, tree.y)).toBe(false);
    sim.setEnvironment(XMAS);
    expect(sim.grid.isBlockedTile(tree.x, tree.y)).toBe(true);
    expect(p.position).not.toEqual(standingPointInTile(tree));
    expect(sim.npcs.agents.find((n) => n.spawn.role === 'santa')?.present).toBe(true);
    sim.setEnvironment(DAY);
    expect(sim.grid.isBlockedTile(tree.x, tree.y)).toBe(false);
  });

  it('only simulates people near some player', () => {
    const sim = world();
    const vendor = sim.npcs.get(4);
    sim.tick(0.1);
    expect(vendor?.speech).toBeNull();
    const p = sim.addPlayer('a', 'Asha', 0);
    p.position = { x: 30.5 * T, y: 19.8 * T };
    let spoke = false;
    for (let i = 0; i < 100 && !spoke; i++) {
      sim.tick(0.1);
      spoke = vendor?.speech !== null;
    }
    expect(spoke).toBe(true);
  });
});

describe('WorldSimulation social', () => {
  it('hands items only to players close by, all or nothing', () => {
    const sim = world();
    const a = sim.addPlayer('a', 'Asha', 0);
    const b = sim.addPlayer('b', 'Ben', 0);
    a.inventory.add('coin', 2);
    b.position = { x: a.position.x + 400, y: a.position.y };
    expect(sim.giveItem('a', 'b', 'coin').receiver).toEqual({ events: [] });
    b.position = { x: a.position.x + 40, y: a.position.y };
    const given = sim.giveItem('a', 'b', 'coin');
    expect(given.receiver.events).toContainEqual({ type: 'inventory', items: { coin: 1 } });
    expect(a.inventory.get('coin')).toBe(1);
    expect(b.inventory.get('coin')).toBe(1);
    // Nothing to give: nothing moves.
    expect(sim.giveItem('a', 'b', 'apple').receiver).toEqual({ events: [] });
    expect(sim.giveItem('a', 'a', 'coin').giver).toEqual({ events: [] });
  });

  it('spawns a newcomer next to the friend who invited them', () => {
    const sim = world();
    const host = sim.addPlayer('a', 'Asha', 0);
    host.position = { x: 20.5 * T, y: 6.5 * T };
    sim.addPlayer('b', 'Ben', 0);
    expect(sim.spawnNear('b', 'asha')).toBe(true);
    expect(sim.areClose('a', 'b')).toBe(true);
    expect(sim.spawnNear('b', 'Nobody')).toBe(false);
  });
});

describe('protocol', () => {
  it('accepts friendly names in any script and rejects unsafe ones', () => {
    expect(normalizePlayerName('  Ravi   Kumar ')).toBe('Ravi Kumar');
    expect(normalizePlayerName('రవి')).toBe('రవి');
    expect(normalizePlayerName("D'Souza-2")).toBe("D'Souza-2");
    expect(normalizePlayerName('<script>')).toBeNull();
    expect(normalizePlayerName('a')).toBeNull();
    expect(normalizePlayerName('Admin\u202e')).toBeNull();
    expect(normalizePlayerName('x'.repeat(17))).toBeNull();
    expect(joinOptionsSchema.safeParse({ areaId: '../etc', name: 'Ravi' }).success).toBe(false);
    const join = { areaId: 'maple-town', name: ' Ravi ', gender: 'male', admin: true };
    expect(joinOptionsSchema.parse(join)).toEqual({
      areaId: 'maple-town',
      name: 'Ravi',
      gender: 'male',
      room: '',
      look: 0,
    });
    expect(joinOptionsSchema.safeParse({ ...join, gender: undefined }).success).toBe(false);
    // Private room codes and outfits are checked; a bad friend name is just ignored.
    expect(joinOptionsSchema.safeParse({ ...join, room: 'ab<c' }).success).toBe(false);
    expect(joinOptionsSchema.safeParse({ ...join, look: 99 }).success).toBe(false);
    expect(joinOptionsSchema.parse({ ...join, room: 'K7Q2M', near: '<b>' })).toMatchObject({
      room: 'K7Q2M',
      near: undefined,
    });
  });

  it('packs keys and bounds input batches', () => {
    const keys = { up: true, down: false, left: true, right: false };
    expect(decodeKeys(encodeKeys(keys))).toEqual(keys);
    const frame = { seq: 1, keys: 1, dt: 16 };
    expect(inputBatchSchema.safeParse({ inputs: [frame] }).success).toBe(true);
    expect(inputBatchSchema.safeParse({ inputs: [{ ...frame, dt: 5000 }] }).success).toBe(false);
    expect(inputBatchSchema.safeParse({ inputs: [{ ...frame, x: 9 }] }).success).toBe(false);
    expect(inputBatchSchema.safeParse({ inputs: [] }).success).toBe(false);
  });
});

describe('world clock', () => {
  it('follows Hyderabad time', () => {
    // 06:30 UTC = 12:00 IST; 13:00 UTC = 18:30 IST; 15:00 UTC = 20:30 IST.
    expect(environmentAt(new Date('2026-12-13T06:30:00Z'))).toEqual({
      timeOfDay: 'day',
      christmas: true,
    });
    expect(environmentAt(new Date('2026-06-01T13:00:00Z')).timeOfDay).toBe('evening');
    expect(environmentAt(new Date('2026-06-01T15:00:00Z'))).toEqual({
      timeOfDay: 'night',
      christmas: false,
    });
    // 31 Dec 20:00 UTC is already 1 January in Hyderabad.
    expect(environmentAt(new Date('2026-12-31T20:00:00Z')).christmas).toBe(false);
    expect(timeOfDayAt(6 * 60)).toBe('evening');
    expect(formatClock(0)).toBe('12:00 AM');
    expect(formatClock(21 * 60 + 5)).toBe('9:05 PM');
  });
});
