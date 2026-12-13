import { describe, expect, it } from 'vitest';
import { PLAYER, TILE_SIZE } from '../constants/game';
import { Inventory } from '../items/Inventory';
import { createCollisionGrid, type WorldMapData } from '../world/worldMap';
import { WorldInteractions } from './WorldInteractions';

const TS = TILE_SIZE;

function setup() {
  const map: WorldMapData = {
    widthTiles: 6,
    heightTiles: 6,
    tileSize: TS,
    staticBlocked: new Uint8Array(36),
    decor: new Int16Array(36).fill(-1),
    roofed: new Uint8Array(36),
    spawn: { x: 16, y: 16 },
    interactables: [
      { kind: 'sign', id: 1, position: { x: 1.5 * TS, y: 0.5 * TS }, text: 'Hello' },
      {
        kind: 'door',
        id: 2,
        position: { x: 3.5 * TS, y: 3.5 * TS },
        tileX: 3,
        tileY: 3,
        initiallyOpen: false,
      },
      { kind: 'item', id: 3, position: { x: 5.5 * TS, y: 5.5 * TS }, itemId: 'coin', quantity: 5 },
    ],
    npcs: [],
  };
  const grid = createCollisionGrid(map);
  return { grid, world: new WorldInteractions(map, grid), inventory: new Inventory() };
}

const at = (x: number, y: number) => ({ position: { x, y }, facing: 'down' as const });

describe('WorldInteractions', () => {
  it('reads signs in range', () => {
    const { world, inventory } = setup();
    expect(world.interact(at(1.5 * TS, 1.5 * TS), 1, inventory, [])).toEqual({
      type: 'sign-read',
      targetId: 1,
      text: 'Hello',
    });
  });

  it('rejects out-of-range and unknown targets', () => {
    const { world, inventory } = setup();
    expect(world.interact(at(5 * TS, 5 * TS), 1, inventory, [])).toMatchObject({
      reason: 'out-of-range',
    });
    expect(world.interact(at(0, 0), 999, inventory, [])).toMatchObject({ reason: 'not-found' });
  });

  it('toggles doors and updates collision', () => {
    const { world, grid, inventory } = setup();
    const actor = at(3.5 * TS, 4.6 * TS);
    expect(grid.isBlockedTile(3, 3)).toBe(true);
    expect(world.interact(actor, 2, inventory, [])).toMatchObject({ open: true });
    expect(grid.isBlockedTile(3, 3)).toBe(false);
    expect(world.interact(actor, 2, inventory, [])).toMatchObject({ open: false });
    expect(grid.isBlockedTile(3, 3)).toBe(true);
  });

  it('refuses to close a door on someone standing in the doorway', () => {
    const { world, inventory } = setup();
    const actor = at(3.5 * TS, 4.6 * TS);
    world.interact(actor, 2, inventory, []);
    const inDoorway = { position: { x: 3.5 * TS, y: 3.8 * TS }, hitbox: PLAYER.HITBOX };
    expect(world.interact(actor, 2, inventory, [inDoorway])).toMatchObject({
      reason: 'door-blocked',
    });
    expect(world.isDoorOpen(2)).toBe(true);
  });

  it('collects items exactly once', () => {
    const { world, inventory } = setup();
    const actor = at(5.5 * TS, 5 * TS);
    expect(world.interact(actor, 3, inventory, [])).toMatchObject({ type: 'item-collected' });
    expect(inventory.get('coin')).toBe(5);
    expect(world.interact(actor, 3, inventory, [])).toMatchObject({ reason: 'not-found' });
    expect(inventory.get('coin')).toBe(5);
    expect([...world.active()].some((it) => it.id === 3)).toBe(false);
  });

  it('does not collect when the inventory stack is full', () => {
    const { world, inventory } = setup();
    inventory.add('coin', 9999);
    expect(world.interact(at(5.5 * TS, 5 * TS), 3, inventory, [])).toMatchObject({
      reason: 'inventory-full',
    });
    expect(world.isCollected(3)).toBe(false);
  });
});
