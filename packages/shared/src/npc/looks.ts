/**
 * Appearance of non-player characters. Each look is one of the five Kenney RPG Urban people
 * not used by the player, with a skin tone and clothing colour applied by palette swap, so a
 * crowd of a few hundred people doesn't look cloned.
 */

/** Kenney RPG Urban characters available to NPCs (sheet rows = sheetCharacter * 3). */
export const NPC_BASES = [
  { id: 'young', sheetCharacter: 0, gender: 'male', age: 'young' },
  { id: 'woman', sheetCharacter: 1, gender: 'female', age: 'adult' },
  { id: 'elder', sheetCharacter: 2, gender: 'male', age: 'elder' },
  { id: 'worker', sheetCharacter: 3, gender: 'male', age: 'adult' },
  { id: 'man', sheetCharacter: 4, gender: 'male', age: 'adult' },
  { id: 'lady', sheetCharacter: 5, gender: 'female', age: 'adult' },
] as const;
export type NpcBase = (typeof NPC_BASES)[number];
export type NpcBaseId = NpcBase['id'];

export const SKIN_TONES = ['light', 'wheat', 'brown', 'deep'] as const;
export type SkinTone = (typeof SKIN_TONES)[number];

export const CLOTHING_COLORS = [
  'original',
  'blue',
  'yellow',
  'white',
  'maroon',
  'teal',
  'orange',
  'purple',
  'pink',
  'navy',
  'red',
  'green',
] as const;
export type ClothingColor = (typeof CLOTHING_COLORS)[number];

export interface NpcLook {
  readonly base: NpcBaseId;
  readonly skin: SkinTone;
  readonly clothes: ClothingColor;
  /** Festive headwear drawn over the sprite. */
  readonly hat?: 'santa';
}

const look = (base: NpcBaseId, skin: SkinTone, clothes: ClothingColor, hat?: 'santa'): NpcLook => ({
  base,
  skin,
  clothes,
  ...(hat ? { hat } : {}),
});

/**
 * The fixed set of looks baked into `sprites/npcs.png` (index = look id). Append only: maps
 * store look ids. Hyderabad's crowd is mostly wheat/brown skin tones.
 */
export const NPC_LOOKS: readonly NpcLook[] = [
  look('young', 'wheat', 'blue'),
  look('young', 'brown', 'white'),
  look('young', 'deep', 'original'),
  look('young', 'wheat', 'maroon'),
  look('young', 'brown', 'navy'),
  look('young', 'light', 'teal'),
  look('woman', 'wheat', 'original'),
  look('woman', 'brown', 'yellow'),
  look('woman', 'wheat', 'pink'),
  look('woman', 'deep', 'teal'),
  look('woman', 'brown', 'purple'),
  look('woman', 'light', 'orange'),
  look('elder', 'wheat', 'white'),
  look('elder', 'brown', 'original'),
  look('elder', 'deep', 'white'),
  look('elder', 'wheat', 'maroon'),
  look('worker', 'deep', 'original'),
  look('worker', 'brown', 'blue'),
  look('worker', 'brown', 'orange'),
  look('worker', 'deep', 'navy'),
  look('man', 'wheat', 'original'),
  look('man', 'brown', 'white'),
  look('man', 'deep', 'blue'),
  look('man', 'wheat', 'navy'),
  look('man', 'brown', 'maroon'),
  look('man', 'light', 'teal'),
  look('lady', 'wheat', 'original'),
  look('lady', 'brown', 'maroon'),
  look('lady', 'deep', 'purple'),
  look('lady', 'wheat', 'teal'),
  look('lady', 'brown', 'pink'),
  look('lady', 'light', 'yellow'),
  // Christmas: Santa Claus and carol singers in Santa hats.
  look('elder', 'wheat', 'red', 'santa'),
  look('woman', 'wheat', 'red', 'santa'),
  look('young', 'brown', 'green', 'santa'),
  look('lady', 'wheat', 'red', 'santa'),
  look('man', 'brown', 'green', 'santa'),
];

/** Look ids of the Christmas looks (Santa first, then carol singers). */
export const SANTA_LOOK = 32;
export const CAROLER_LOOKS: readonly number[] = [33, 34, 35, 36];

export const NPC_LOOK_COUNT = NPC_LOOKS.length;

const DEFAULT_BASE: NpcBase = NPC_BASES[4];

export function npcBase(lookId: number): NpcBase {
  const base = NPC_LOOKS[lookId]?.base;
  return NPC_BASES.find((b) => b.id === base) ?? DEFAULT_BASE;
}

/** Look ids whose base is one of `bases` (all looks when empty); festive looks only on request. */
export function looksFor(bases: readonly NpcBaseId[], includeFestive = false): number[] {
  const ids: number[] = [];
  NPC_LOOKS.forEach((l, i) => {
    if (l.hat && !includeFestive) return;
    if (bases.length === 0 || bases.includes(l.base)) ids.push(i);
  });
  return ids;
}

const MALE_NAMES = [
  'Ravi',
  'Srinivas',
  'Venkat',
  'Kiran',
  'Rahul',
  'Mohammed',
  'Imran',
  'Suresh',
  'Arjun',
  'Ramesh',
  'Harish',
  'Prakash',
  'Naveen',
  'Abdul',
  'Teja',
  'Sai',
  'Mahesh',
  'Rajesh',
  'Anil',
  'Sameer',
  'Vikram',
  'Chandu',
  'Farhan',
  'Gopal',
  'Krishna',
  'Nikhil',
  'Pavan',
  'Sandeep',
  'Yusuf',
  'Vamsi',
] as const;

const FEMALE_NAMES = [
  'Lakshmi',
  'Priya',
  'Anjali',
  'Swathi',
  'Sneha',
  'Ayesha',
  'Farah',
  'Divya',
  'Kavya',
  'Padma',
  'Meena',
  'Bhavani',
  'Sowmya',
  'Zoya',
  'Pooja',
  'Haritha',
  'Sushma',
  'Nandini',
  'Rukhsar',
  'Deepika',
  'Shalini',
  'Keerthi',
  'Mounika',
  'Sana',
  'Vani',
  'Radha',
  'Anusha',
  'Bindu',
  'Jyothi',
  'Samreen',
] as const;

/** A name that suits a look, picked by a deterministic noise value in [0, 1). */
export function npcName(lookId: number, noise: number): string {
  const names = npcBase(lookId).gender === 'female' ? FEMALE_NAMES : MALE_NAMES;
  const k = Math.floor(Math.max(0, Math.min(0.9999, noise)) * names.length);
  return names[k] ?? 'Ravi';
}
