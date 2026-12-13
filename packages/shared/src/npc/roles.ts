import { SCENERY, TILE } from '../world/tileset';
import type { NpcBaseId } from './looks';

/**
 * What a person does:
 *  - `work`: moves between work spots (cells next to their role's furniture) and does their job
 *    there for a while, facing the furniture.
 *  - `wander`: strolls to random spots within `radius` tiles, pausing in between.
 *  - `stand`: stays at their post (guards, vendors), looking around now and then.
 */
export const NPC_BEHAVIOURS = ['work', 'wander', 'stand'] as const;
export type NpcBehaviour = (typeof NPC_BEHAVIOURS)[number];

/** Activity bubbles shown over a person's head (frames of `sprites/emotes.png`, in order). */
export const NPC_ACTIVITIES = [
  'chat',
  'typing',
  'cooking',
  'serving',
  'cash',
  'reading',
  'phone',
  'sleep',
  'sweep',
  'exercise',
  'medical',
  'teach',
  'shop',
  'tea',
  'pray',
  'wave',
  'sing',
  'gift',
] as const;
export type NpcActivity = (typeof NPC_ACTIVITIES)[number];

export interface NpcRoleDef {
  readonly label: string;
  readonly behaviour: NpcBehaviour;
  /** Furniture this role works at (decor tile ids); work spots are the free cells beside them. */
  readonly workTiles: readonly number[];
  readonly activities: readonly NpcActivity[];
  /** Walking speed, px/s (the player walks at 120). */
  readonly speed: number;
  /** Default wander radius in tiles. */
  readonly radius: number;
  /** Looks that suit the role (all looks when empty). */
  readonly bases: readonly NpcBaseId[];
  /** Things they say when you talk to them. `{place}` is their workplace's name. */
  readonly lines: readonly string[];
  /** Short calls shown in a bubble when you walk past (optional). */
  readonly calls?: readonly string[];
}

const HOME_FURNITURE = [
  TILE.BED,
  TILE.SOFA,
  TILE.TABLE,
  TILE.DINING_TABLE,
  TILE.STOVE,
  TILE.BUNK_BED,
];
const STALLS = [
  TILE.STALL_TEA,
  TILE.STALL_FRUIT,
  SCENERY.VEG_STALL,
  SCENERY.FRUIT_CRATES,
  SCENERY.CART_SNACK,
  SCENERY.CART_CORN,
  SCENERY.CART_SWEETS,
  SCENERY.STALL_JUICE,
];

export const NPC_ROLES = {
  resident: {
    label: 'Resident',
    behaviour: 'work',
    workTiles: HOME_FURNITURE,
    activities: ['reading', 'phone', 'tea', 'chat', 'cooking', 'sleep'],
    speed: 50,
    radius: 12,
    bases: [],
    lines: [
      'Namaskaram! Welcome, please come in. Chai thaguthara? (Will you have some tea?)',
      'The water tanker comes only at 6 in the morning — we fill every bucket in the house!',
      'My son works in one of the IT offices in Cyber City. Long hours, but good company.',
      'Evenings are nice here. We go for a walk to the lake once the heat goes down.',
      'Power cut again yesterday. Thank god for the inverter.',
    ],
  },
  'office-worker': {
    label: 'Software engineer',
    behaviour: 'work',
    workTiles: [TILE.DESK_PC],
    activities: ['typing', 'typing', 'phone', 'tea', 'chat'],
    speed: 60,
    radius: 20,
    bases: ['young', 'woman', 'man', 'lady'],
    lines: [
      'Sprint demo is tomorrow and the build is still red. Ask me after 7!',
      'Welcome to {place}. The cafeteria is on the ground floor — try the biryani on Fridays.',
      'I take the shuttle from Kukatpally every day. One hour each way in traffic!',
      'Stand-up meeting in five minutes. Any blockers? Just the coffee machine…',
      'Work from office three days a week now. The free snacks help.',
    ],
  },
  receptionist: {
    label: 'Receptionist',
    behaviour: 'work',
    workTiles: [TILE.COUNTER, TILE.DESK_PC],
    activities: ['typing', 'phone', 'chat'],
    speed: 55,
    radius: 8,
    bases: ['woman', 'lady', 'young'],
    lines: [
      'Good day! Welcome to {place}. How may I help you?',
      'Visitors need to sign the register and collect a badge, please.',
      'The lifts are on your left. Please keep your ID card visible.',
    ],
  },
  guard: {
    label: 'Security guard',
    behaviour: 'stand',
    workTiles: [],
    activities: ['phone', 'chat'],
    speed: 55,
    radius: 3,
    bases: ['man', 'elder', 'worker'],
    lines: [
      'Namaste sir/madam. ID card please… just kidding, go ahead!',
      'Twelve-hour shift today. Night duty is quieter, at least.',
      'Parking is full after 10 AM. Come early if you are driving.',
    ],
    calls: ['Namaste!', 'Good morning!'],
  },
  shopkeeper: {
    label: 'Shopkeeper',
    behaviour: 'work',
    workTiles: [TILE.COUNTER, TILE.SHELF],
    activities: ['cash', 'shop', 'phone'],
    speed: 50,
    radius: 10,
    bases: ['man', 'elder', 'lady', 'woman'],
    lines: [
      'Welcome to {place}! Fresh stock came in this morning. What do you need?',
      'Rice, dal, oil, biscuits — everything is here. UPI or cash, both are fine.',
      'Prices are going up every month, what to do. Still, best rates in the area.',
      'Rush hour is after 6 PM when the office people come home.',
    ],
  },
  customer: {
    label: 'Customer',
    behaviour: 'work',
    workTiles: [TILE.SHELF, TILE.COUNTER, TILE.DINING_TABLE, ...STALLS],
    activities: ['shop', 'tea', 'phone', 'chat'],
    speed: 50,
    radius: 10,
    bases: [],
    lines: [
      'Just picking up a few things on the way home.',
      'They have the best prices in the area. I always come here.',
      'Do you know if they take UPI? My wallet is at home!',
      'One cutting chai is never enough. I always take two.',
    ],
  },
  cook: {
    label: 'Cook',
    behaviour: 'work',
    workTiles: [TILE.STOVE],
    activities: ['cooking'],
    speed: 50,
    radius: 6,
    bases: ['man', 'worker', 'lady'],
    lines: [
      'Dum biryani needs patience — two hours on slow fire. Then magic!',
      'The secret of good idli is the batter. Soaked overnight, ground fresh.',
      'Careful, the kadai is hot! Sit down, food is coming.',
    ],
  },
  waiter: {
    label: 'Waiter',
    behaviour: 'work',
    workTiles: [TILE.DINING_TABLE],
    activities: ['serving', 'serving', 'chat'],
    speed: 70,
    radius: 10,
    bases: ['young', 'man', 'woman'],
    lines: [
      'Welcome to {place}! Table for one? Please sit, sir/madam.',
      "Today's special is mutton biryani and Irani chai. Shall I bring?",
      'Meals are unlimited — rice, sambar, rasam, curd. Only refill extra.',
    ],
  },
  diner: {
    label: 'Diner',
    behaviour: 'work',
    workTiles: [TILE.DINING_TABLE],
    activities: ['tea', 'chat', 'phone'],
    speed: 50,
    radius: 6,
    bases: [],
    lines: [
      'You have to try the biryani here. Best in Gachibowli, I promise.',
      'One more Irani chai and Osmania biscuits, then back to the office.',
      'The food here tastes like home. That is why I come every day.',
    ],
  },
  banker: {
    label: 'Bank officer',
    behaviour: 'work',
    workTiles: [TILE.COUNTER, TILE.DESK_PC, TILE.ATM],
    activities: ['cash', 'typing', 'phone'],
    speed: 55,
    radius: 10,
    bases: ['man', 'lady', 'woman', 'elder'],
    lines: [
      'Welcome to {place}. For deposits please take a token from the machine.',
      'KYC update? Bring your Aadhaar and PAN card, it takes five minutes.',
      'The ATM outside is working again. Cash withdrawal up to 25,000 per day.',
    ],
  },
  doctor: {
    label: 'Doctor',
    behaviour: 'work',
    workTiles: [TILE.HOSPITAL_BED, TILE.SHELF],
    activities: ['medical', 'reading'],
    speed: 55,
    radius: 10,
    bases: ['man', 'lady', 'elder', 'woman'],
    lines: [
      'Drink plenty of water — Hyderabad summers are no joke.',
      'Fever for two days? Rest, fluids, and come back if it does not go down.',
      'Welcome to {place}. Please wait, the doctor will see you shortly.',
    ],
  },
  patient: {
    label: 'Patient',
    behaviour: 'work',
    workTiles: [TILE.HOSPITAL_BED, TILE.SOFA],
    activities: ['sleep', 'phone'],
    speed: 35,
    radius: 6,
    bases: [],
    lines: ['Just a check-up. The doctor here is very good.', 'Waiting for my reports…'],
  },
  teacher: {
    label: 'Teacher',
    behaviour: 'work',
    workTiles: [TILE.SCHOOL_DESK],
    activities: ['teach', 'teach', 'reading'],
    speed: 50,
    radius: 14,
    bases: ['lady', 'man', 'elder', 'woman'],
    lines: [
      'Exams are next week. Revise chapters four to seven, all of you!',
      'Welcome to {place}. Admissions open in April.',
      'Telugu, Hindi, English — our students learn all three.',
    ],
  },
  student: {
    label: 'Student',
    behaviour: 'work',
    workTiles: [TILE.SCHOOL_DESK, TILE.TABLE, TILE.BUNK_BED],
    activities: ['reading', 'reading', 'phone', 'chat'],
    speed: 65,
    radius: 10,
    bases: ['young', 'woman'],
    lines: [
      'Preparing for placements. Data structures every day!',
      'Mess food is okay, but we go out for biryani on Sundays.',
      'Do you know any good coaching centre nearby?',
    ],
  },
  trainer: {
    label: 'Gym trainer',
    behaviour: 'work',
    workTiles: [TILE.GYM_RACK],
    activities: ['exercise', 'chat'],
    speed: 65,
    radius: 10,
    bases: ['man', 'young', 'lady'],
    lines: [
      'Three sets of fifteen. No excuses!',
      'Consistency is everything. Come at 6 AM tomorrow.',
      'First month free trial at {place}. Want to join?',
    ],
  },
  member: {
    label: 'Gym member',
    behaviour: 'work',
    workTiles: [TILE.GYM_RACK],
    activities: ['exercise', 'exercise', 'phone'],
    speed: 60,
    radius: 10,
    bases: ['young', 'man', 'woman', 'lady'],
    lines: [
      'Leg day. Tomorrow I will not be able to climb stairs!',
      'I come here after office. Helps with the stress.',
    ],
  },
  warden: {
    label: 'PG warden',
    behaviour: 'work',
    workTiles: [TILE.TABLE, TILE.COUNTER, TILE.BUNK_BED],
    activities: ['phone', 'cash', 'chat'],
    speed: 50,
    radius: 12,
    bases: ['elder', 'man', 'lady'],
    lines: [
      'Welcome to {place}. Rooms are sharing basis — two, three or four per room.',
      'Rent includes food, WiFi and laundry. Gate closes at 11 PM sharp!',
      'Breakfast is at 8, dinner at 8:30. Do not be late.',
    ],
  },
  cleaner: {
    label: 'Housekeeping',
    behaviour: 'wander',
    workTiles: [],
    activities: ['sweep'],
    speed: 45,
    radius: 10,
    bases: ['lady', 'worker', 'woman'],
    lines: ['Careful, the floor is wet!', 'This place stays clean because of us, you know.'],
  },
  vendor: {
    label: 'Street vendor',
    behaviour: 'stand',
    workTiles: STALLS,
    activities: ['cash', 'shop', 'tea'],
    speed: 45,
    radius: 2,
    bases: ['man', 'elder', 'worker', 'lady'],
    lines: [
      'Garam garam chai! Ten rupees only. Osmania biscuits also there.',
      'Fresh fruits — mango, guava, banana. Very sweet, sir!',
      'I have been at this corner for fifteen years. Everyone knows me here.',
      'Morning rush is from the office crowd. By noon it is quiet.',
    ],
    calls: ['Chai! Chai!', 'Fresh fruits!', 'Come, come!', 'Hot snacks!'],
  },
  attendant: {
    label: 'Fuel attendant',
    behaviour: 'stand',
    workTiles: [TILE.FUEL_PUMP],
    activities: ['phone'],
    speed: 55,
    radius: 3,
    bases: ['worker', 'young', 'man'],
    lines: [
      'Petrol or diesel? Check the zero on the meter, sir.',
      'Air in the tyres is free. Just ask.',
    ],
    calls: ['Petrol, diesel!'],
  },
  pedestrian: {
    label: 'Passer-by',
    behaviour: 'wander',
    workTiles: [],
    activities: ['phone', 'chat'],
    speed: 55,
    radius: 18,
    bases: [],
    lines: [
      'Traffic on the main road is crazy at this hour. Walking is faster!',
      'Hot today, no? Find some shade.',
      'I am new to Hyderabad too. The food alone was worth moving for.',
      'Ela unnaru? (How are you?) Nice to meet you.',
    ],
    calls: ['Hello!', 'Namaste!'],
  },
  jogger: {
    label: 'Jogger',
    behaviour: 'wander',
    workTiles: [],
    activities: ['exercise'],
    speed: 95,
    radius: 22,
    bases: ['young', 'woman', 'man'],
    lines: [
      'Five kilometres every morning before the sun gets strong!',
      'The air is fresher near the lake. Best time is 6 AM.',
    ],
  },
  devotee: {
    label: 'Devotee',
    behaviour: 'work',
    workTiles: [TILE.PLANT_POT, TILE.DINING_TABLE, TILE.SOFA],
    activities: ['pray'],
    speed: 40,
    radius: 10,
    bases: ['elder', 'lady', 'woman', 'man'],
    lines: [
      'Peaceful, isn’t it? I come here every evening.',
      'Festival season is coming — the whole street will be decorated.',
    ],
  },
  santa: {
    label: 'Santa Claus',
    behaviour: 'stand',
    workTiles: [],
    activities: ['gift', 'wave'],
    speed: 35,
    radius: 2,
    bases: ['elder'],
    lines: [
      'Ho ho ho! Merry Christmas! Here, this gift is for you.',
      'Have you been good this year? I think so! Merry Christmas!',
      'The children from the colony helped me decorate this tree. Isn’t it beautiful?',
    ],
    calls: ['Ho ho ho!', 'Merry Christmas!'],
  },
  caroler: {
    label: 'Carol singer',
    behaviour: 'stand',
    workTiles: [],
    activities: ['sing'],
    speed: 40,
    radius: 1,
    bases: [],
    lines: [
      '♪ Joy to the world, the Lord is come… ♪ Join us for the next one!',
      'We sing in Telugu and English. Tonight we visit every house in the colony!',
      '♪ Silent night, holy night… ♪ Merry Christmas to you!',
    ],
    calls: ['♪ Jingle bells! ♪', '♪ Joy to the world ♪', '♪ Silent night ♪'],
  },
  visitor: {
    label: 'Visitor',
    behaviour: 'wander',
    workTiles: [],
    activities: ['phone', 'chat', 'wave'],
    speed: 45,
    radius: 5,
    bases: [],
    lines: [
      'We came to see the tree lights. The kids love it!',
      'Taking a selfie with Santa — my mother will be so happy.',
      'Midnight mass is at the church at 11:30. Will you come?',
      'The plum cake here is the best — rich with dry fruits.',
    ],
  },
  'cake-vendor': {
    label: 'Cake seller',
    behaviour: 'stand',
    workTiles: [],
    activities: ['cash', 'shop'],
    speed: 40,
    radius: 1,
    bases: ['lady', 'woman', 'elder', 'man'],
    lines: [
      'Fresh plum cake, baked this morning! Here, a slice for you — Merry Christmas!',
      'Rum-and-raisin cake, walnut brownies, Christmas cookies — all homemade.',
      'We bake for three weeks before Christmas. Every order is booked!',
    ],
    calls: ['Plum cake!', 'Christmas cake!'],
  },
  'stall-vendor': {
    label: 'Festival vendor',
    behaviour: 'stand',
    workTiles: [],
    activities: ['cash', 'shop', 'tea'],
    speed: 40,
    radius: 1,
    bases: ['man', 'elder', 'worker', 'lady', 'woman'],
    lines: [
      'Festival rush! Since morning I have not sat down even once.',
      'Everything fresh, everything hot. Take, take — today special price!',
      'My father ran this cart before me. Thirty years on this street.',
      'Careful with the apples flying around, these youngsters are mad today!',
    ],
    calls: ['Come, come!', 'Special price!', 'Fresh, hot!', 'Last few left!'],
  },
  reveller: {
    label: 'Festival-goer',
    behaviour: 'wander',
    workTiles: [],
    activities: ['phone', 'chat', 'wave', 'sing'],
    speed: 50,
    radius: 6,
    bases: [],
    lines: [
      'What a crowd! The whole city is out on the street today.',
      'Try the idli at the corner cart — soft like cotton!',
      'My kids want every toy on that cart. Every single one!',
      'The drummers will play till midnight. Dance with us!',
      'Hyderabad festivals are the best — food, lights, music, everything.',
    ],
    calls: ['Happy festival!', 'Woohoo!', 'Look at the lights!'],
  },
  drummer: {
    label: 'Dhol player',
    behaviour: 'stand',
    workTiles: [],
    activities: ['sing'],
    speed: 40,
    radius: 1,
    bases: ['man', 'young', 'worker'],
    lines: [
      'Dhum dhum dhum! Feel the beat? Come, dance a little!',
      'We play at every festival in the colony. Tonight we go till late.',
    ],
    calls: ['♪ Dhum-tak! ♪', '♪ Dhol baje! ♪'],
  },
} as const satisfies Readonly<Record<string, NpcRoleDef>>;

export type NpcRole = keyof typeof NPC_ROLES;
export const NPC_ROLE_IDS = Object.keys(NPC_ROLES) as NpcRole[];

/** Roles that only appear while Christmas is on. */
export const CHRISTMAS_ROLES: ReadonlySet<NpcRole> = new Set([
  'santa',
  'caroler',
  'visitor',
  'cake-vendor',
]);

/** Share of a role that is out and about at night (the rest have gone home). */
const NIGHT_PRESENCE: Partial<Record<NpcRole, number>> = {
  'office-worker': 0.25,
  receptionist: 0.5,
  pedestrian: 0.35,
  jogger: 0.15,
  customer: 0.6,
  teacher: 0,
  student: 0.7,
  diner: 0.8,
  member: 0.5,
  patient: 0.5,
  devotee: 0.5,
  cleaner: 0.5,
};

const hash01 = (n: number): number => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/**
 * Whether a person is out right now: Christmas people only during Christmas, and at night most
 * office workers, shoppers and walkers have gone home (vendors, guards and residents stay).
 */
export function isNpcPresent(
  id: number,
  role: NpcRole,
  env: { readonly timeOfDay: 'day' | 'evening' | 'night'; readonly christmas: boolean },
): boolean {
  if (CHRISTMAS_ROLES.has(role)) return env.christmas;
  if (env.timeOfDay !== 'night') return true;
  return hash01(id) < (NIGHT_PRESENCE[role] ?? 1);
}

export function isNpcRole(value: string): value is NpcRole {
  return Object.hasOwn(NPC_ROLES, value);
}

export function npcRole(role: NpcRole): NpcRoleDef {
  return NPC_ROLES[role];
}
