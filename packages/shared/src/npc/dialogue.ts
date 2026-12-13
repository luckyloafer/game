import type { Vec2 } from '../math/vector';
import { PLACE_LABELS, placeTitle, type PlaceCategory } from '../world/places';
import type { NpcSpawn } from './npcSpawn';
import { CHRISTMAS_ROLES, npcRole } from './roles';

/** A named place on the map, for giving directions (world px). */
export interface KnownPlace {
  readonly x: number;
  readonly y: number;
  readonly category: PlaceCategory;
  readonly name: string | null;
}

export interface NpcDialogue {
  readonly title: string;
  readonly text: string;
}

/** Roughly how far one tile is on the ground (the real-world maps use 2 m per tile). */
const METERS_PER_PX = 2 / 32;

const COMPASS = [
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
  'north',
  'north-east',
];

/** "about 120 m to the north-east" (screen y grows southwards). */
export function describeDirection(from: Vec2, to: Vec2): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const meters = Math.hypot(dx, dy) * METERS_PER_PX;
  const rounded =
    meters < 100 ? Math.max(10, Math.round(meters / 10) * 10) : Math.round(meters / 50) * 50;
  const sector = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
  const dir = COMPASS[((sector % 8) + 8) % 8] ?? 'north';
  return `about ${rounded} m to the ${dir}`;
}

/** Categories people ask about, with how locals would phrase it. */
const ASKED_FOR: readonly (readonly [PlaceCategory, string])[] = [
  ['food', 'Hungry? '],
  ['cafe', 'Need a coffee? '],
  ['stall', 'Want some street food? '],
  ['bank', 'Looking for a bank? '],
  ['health', 'Not feeling well? '],
  ['shop', 'Need groceries? '],
  ['hotel', 'Need a place to stay? '],
  ['pg', 'Looking for a PG? '],
];

/** A helpful tip about the nearest place of some category (other than their own). */
function directionsTip(npc: NpcSpawn, from: Vec2, places: readonly KnownPlace[], pick: number) {
  const ownName = npc.place?.name ?? null;
  const options = ASKED_FOR.flatMap(([category, intro]) => {
    let best: KnownPlace | undefined;
    let bestD = Infinity;
    for (const p of places) {
      if (p.category !== category || (ownName !== null && p.name === ownName)) continue;
      const d = Math.hypot(p.x - from.x, p.y - from.y);
      if (d < bestD) {
        best = p;
        bestD = d;
      }
    }
    return best ? [{ intro, place: best }] : [];
  });
  const choice = options[pick % Math.max(1, options.length)];
  if (!choice) return undefined;
  const name = choice.place.name ?? `a ${PLACE_LABELS[choice.place.category].toLowerCase()}`;
  return `${choice.intro}${name} is ${describeDirection(from, choice.place)}.`;
}

const CHRISTMAS_LINES = [
  'Merry Christmas! The whole colony is lit up with stars this year.',
  'We are going for midnight mass tonight, then plum cake at home.',
  'My neighbours sent us cake and cookies — Christmas in Hyderabad is for everyone!',
  'Kids have been practising carols for weeks. Listen near the tree!',
] as const;

export interface DialogueOptions {
  /** Christmas is on: people talk about the festival now and then. */
  readonly christmas?: boolean;
  /** Where the Christmas tree stands, for directions (world px). */
  readonly celebration?: Vec2 | null;
}

/**
 * What someone says on the n-th conversation: their role's lines in turn (with their workplace
 * filled in), and every few talks a tip pointing to a real place nearby. During Christmas,
 * every other talk is about the festival (and where the big tree is).
 */
export function npcDialogue(
  npc: NpcSpawn,
  talks: number,
  from: Vec2,
  places: readonly KnownPlace[],
  options: DialogueOptions = {},
): NpcDialogue {
  const role = npcRole(npc.role);
  const placeName = npc.place ? placeTitle(npc.place) : null;
  const lines = role.lines
    .filter((l) => placeName !== null || !l.includes('{place}'))
    .map((l) => (placeName === null ? l : l.replaceAll('{place}', placeName)));
  const title = `${npc.name} · ${role.label}`;
  const n = Math.max(0, talks - 1);
  const festiveRole = CHRISTMAS_ROLES.has(npc.role);
  if (options.christmas && !festiveRole && n % 2 === 1) {
    const tree = options.celebration;
    const k = Math.floor(n / 2) + npc.id;
    if (tree && k % 2 === 0) {
      return {
        title,
        text: `Merry Christmas! Have you seen the big Christmas tree? It is ${describeDirection(from, tree)}. Santa is there too!`,
      };
    }
    return { title, text: CHRISTMAS_LINES[k % CHRISTMAS_LINES.length] ?? CHRISTMAS_LINES[0] };
  }
  // Every third talk is a tip, if there is anything to point to.
  if (n % 3 === 2 && !festiveRole) {
    const tip = directionsTip(npc, from, places, Math.floor(n / 3) + npc.id);
    if (tip) return { title, text: tip };
  }
  const line = lines[(n + npc.id) % Math.max(1, lines.length)] ?? 'Hello!';
  return { title, text: line };
}
