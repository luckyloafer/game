import { describe, expect, it } from 'vitest';
import { CHRISTMAS_ROLES, isNpcPresent } from '../npc/roles';
import { NPC_LOOKS, looksFor, SANTA_LOOK } from '../npc/looks';
import { npcDialogue } from '../npc/dialogue';
import { defaultEnvironment, nextTimeOfDay, parseEnvironment } from '../world/environment';
import { planChristmas, type ChristmasInput } from './christmas';

/** A 60x40 open field with a road along y = 5 and a row of home doors along y = 30. */
function field(overrides: Partial<ChristmasInput> = {}): ChristmasInput {
  return {
    width: 60,
    height: 40,
    isWalkable: (_x, y) => y !== 29, // a wall row the doors sit in
    isRoad: (_x, y) => y === 5,
    // Facades are interrupted by the doors (every 5th tile).
    isFacade: (x, y) => y === 29 && x % 5 !== 4,
    doors: Array.from({ length: 10 }, (_, k) => ({
      tileX: 4 + k * 5,
      tileY: 29,
      category: k < 7 ? ('house' as const) : ('shop' as const),
    })),
    spawn: { x: 30, y: 15 },
    firstNpcId: 1000,
    ...overrides,
  };
}

describe('planChristmas', () => {
  it('builds an open plaza near the start, off roads, never covering the start', () => {
    const plan = planChristmas(field());
    expect(plan.tree).not.toBeNull();
    const blocked = plan.blocked.map((p) => `${p.x},${p.y}`);
    expect(blocked).not.toContain('30,15');
    expect(plan.blocked.every((p) => p.y !== 5)).toBe(true);
    const roles = plan.npcs.map((n) => n.role);
    expect(roles.filter((r) => r === 'santa')).toHaveLength(1);
    expect(roles.filter((r) => r === 'caroler')).toHaveLength(4);
    expect(roles).toContain('cake-vendor');
    expect(plan.npcs.find((n) => n.role === 'santa')?.look).toBe(SANTA_LOOK);
    // Unique ids after the map's own, nobody standing on the tree or stall.
    expect(new Set(plan.npcs.map((n) => n.id)).size).toBe(plan.npcs.length);
    expect(Math.min(...plan.npcs.map((n) => n.id))).toBe(1000);
    for (const n of plan.npcs) expect(blocked).not.toContain(`${n.tileX},${n.tileY}`);
    // Nothing at all stands where players arrive.
    const onStart = (p: { x: number; y: number }) => p.x === 30 && p.y === 15;
    expect(plan.gifts.some(onStart)).toBe(false);
    expect(plan.npcs.some((n) => onStart({ x: n.tileX, y: n.tileY }))).toBe(false);
  });

  it('is deterministic and decorates homes and shops', () => {
    const a = planChristmas(field());
    expect(planChristmas(field())).toEqual(a);
    expect(a.lights.length).toBeGreaterThan(0);
    expect(a.smallTrees.length).toBeGreaterThan(0);
    expect(a.lanterns.every((l) => l.y === 29)).toBe(true);
  });

  it('keeps the plaza clear of entrances', () => {
    const base = field();
    const first = planChristmas(base).tree;
    expect(first).not.toBeNull();
    if (!first) return;
    // A shop door right beside where the tree would have gone (doors are walkable cells).
    const door = { tileX: first.x + 1, tileY: first.y + 1, category: 'shop' as const };
    const plan = planChristmas(field({ doors: [...base.doors, door] }));
    expect(plan.tree).not.toBeNull();
    expect(plan.tree).not.toEqual(first);
    const { x, y } = plan.tree ?? first;
    for (const d of [...base.doors, door]) {
      const nearPlaza =
        d.tileX >= x - 4 && d.tileX <= x + 4 && d.tileY >= y - 5 && d.tileY <= y + 4;
      expect(nearPlaza).toBe(false);
    }
  });

  it('skips the plaza when there is no room', () => {
    const plan = planChristmas(field({ isWalkable: () => false }));
    expect(plan.tree).toBeNull();
    expect(plan.npcs).toHaveLength(0);
  });
});

describe('environment', () => {
  it('cycles the time of day and validates stored settings', () => {
    expect(nextTimeOfDay('day')).toBe('evening');
    expect(nextTimeOfDay('night')).toBe('day');
    const december = new Date(2026, 11, 24);
    expect(defaultEnvironment(december).christmas).toBe(true);
    expect(defaultEnvironment(new Date(2026, 5, 1)).christmas).toBe(false);
    expect(parseEnvironment({ timeOfDay: 'night', christmas: false }, december)).toEqual({
      timeOfDay: 'night',
      christmas: false,
    });
    expect(parseEnvironment({ timeOfDay: '<script>', christmas: 'yes' }, december)).toEqual(
      defaultEnvironment(december),
    );
  });

  it('decides who is out at night and during Christmas', () => {
    const day = { timeOfDay: 'day', christmas: false } as const;
    const night = { timeOfDay: 'night', christmas: true } as const;
    expect(isNpcPresent(1, 'santa', day)).toBe(false);
    expect(isNpcPresent(1, 'santa', night)).toBe(true);
    // Vendors, guards and residents stay out at night; many office workers go home.
    expect(isNpcPresent(5, 'vendor', night)).toBe(true);
    expect(isNpcPresent(5, 'resident', night)).toBe(true);
    const workers = Array.from({ length: 200 }, (_, i) => isNpcPresent(i, 'office-worker', night));
    const out = workers.filter(Boolean).length;
    expect(out).toBeGreaterThan(20);
    expect(out).toBeLessThan(90);
    expect(CHRISTMAS_ROLES.has('caroler')).toBe(true);
  });

  it('keeps festive looks for festive people only', () => {
    expect(looksFor([]).some((i) => NPC_LOOKS[i]?.hat)).toBe(false);
    expect(looksFor([], true).some((i) => NPC_LOOKS[i]?.hat)).toBe(true);
  });

  it('talks about Christmas and points to the tree while it is on', () => {
    const spawn = {
      id: 3,
      tileX: 0,
      tileY: 0,
      position: { x: 0, y: 0 },
      role: 'resident' as const,
      name: 'Padma',
      look: 6,
      behaviour: 'work' as const,
      radius: 10,
    };
    const tree = { x: 0, y: -1600 };
    const texts = [1, 2, 3, 4].map(
      (n) => npcDialogue(spawn, n, { x: 0, y: 0 }, [], { christmas: true, celebration: tree }).text,
    );
    expect(texts.some((t) => t.includes('Christmas tree') && t.includes('to the north'))).toBe(
      true,
    );
    const plain = [1, 2, 3, 4].map((n) => npcDialogue(spawn, n, { x: 0, y: 0 }, []).text);
    expect(plain.join(' ')).not.toContain('Christmas');
  });
});
