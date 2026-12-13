export const ITEM_IDS = ['apple', 'coin', 'gift', 'cake'] as const;

export type ItemId = (typeof ITEM_IDS)[number];

export interface ItemDefinition {
  readonly id: ItemId;
  readonly name: string;
  readonly maxStack: number;
}

export const ITEMS: Readonly<Record<ItemId, ItemDefinition>> = {
  apple: { id: 'apple', name: 'Apple', maxStack: 99 },
  coin: { id: 'coin', name: 'Coin', maxStack: 9999 },
  gift: { id: 'gift', name: 'Christmas gift', maxStack: 99 },
  cake: { id: 'cake', name: 'Plum cake', maxStack: 99 },
};

export function isItemId(value: string): value is ItemId {
  return (ITEM_IDS as readonly string[]).includes(value);
}
