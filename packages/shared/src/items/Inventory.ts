import { ITEMS, type ItemId } from './items';

/** Stack-limited item counts. Pure data so it can be persisted and validated server-side. */
export class Inventory {
  private readonly counts = new Map<ItemId, number>();

  get(itemId: ItemId): number {
    return this.counts.get(itemId) ?? 0;
  }

  canAdd(itemId: ItemId, quantity: number): boolean {
    return (
      Number.isInteger(quantity) &&
      quantity > 0 &&
      this.get(itemId) + quantity <= ITEMS[itemId].maxStack
    );
  }

  /** Adds all-or-nothing; returns false (and changes nothing) if it would exceed the stack limit. */
  add(itemId: ItemId, quantity: number): boolean {
    if (!this.canAdd(itemId, quantity)) return false;
    this.counts.set(itemId, this.get(itemId) + quantity);
    return true;
  }

  /** Takes all-or-nothing; returns false (and changes nothing) if there aren't enough. */
  remove(itemId: ItemId, quantity: number): boolean {
    if (!Number.isInteger(quantity) || quantity <= 0 || this.get(itemId) < quantity) return false;
    const left = this.get(itemId) - quantity;
    if (left === 0) this.counts.delete(itemId);
    else this.counts.set(itemId, left);
    return true;
  }

  snapshot(): Partial<Record<ItemId, number>> {
    return Object.fromEntries(this.counts);
  }
}
