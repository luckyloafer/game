import type Phaser from 'phaser';
import {
  CUSTOM_MAP_LIMITS,
  EDITOR_LIMITS,
  ITEM_IDS,
  ITEMS,
  LIMITS,
  normalizeMapName,
  PLACE_CATEGORIES,
  PLACE_LABELS,
  ROAD_SURFACES,
  sanitizeLabel,
  sanitizeMultiline,
  TILE,
  isItemId,
  isNpcRole,
  isPlaceCategory,
  NPC_LIMITS,
  NPC_LOOKS,
  NPC_ROLE_IDS,
  npcRole,
  type ItemId,
  type MapObject,
  type PlaceInfo,
  type RoadPath,
  type RoadSurface,
} from '@lifesim/shared';
import { showForm, type FormField, type FormValues } from '../ui/dom/FormDialog';

export type EditResult<T> =
  { readonly action: 'save'; readonly value: T } | { readonly action: 'delete' } | null;

const NO_PLACE = '';

const placeFields = (place: PlaceInfo | null): FormField[] => [
  {
    kind: 'select',
    name: 'category',
    label: 'Place type',
    value: place?.category ?? NO_PLACE,
    options: [
      { value: NO_PLACE, label: '— None —' },
      ...PLACE_CATEGORIES.map((c) => ({ value: c, label: PLACE_LABELS[c] })),
    ],
  },
  {
    kind: 'text',
    name: 'placeName',
    label: 'Place name (optional, needs a type)',
    value: place?.name ?? '',
    maxLength: EDITOR_LIMITS.PLACE_NAME_MAX,
    placeholder: 'e.g. Chai Point',
  },
];

function readPlace(values: FormValues): PlaceInfo | null {
  const category = values.category;
  if (typeof category !== 'string' || !isPlaceCategory(category)) return null;
  const raw = values.placeName;
  const name = typeof raw === 'string' ? sanitizeLabel(raw, EDITOR_LIMITS.PLACE_NAME_MAX) : '';
  return { category, name: name || null };
}

const text = (values: FormValues, name: string): string => {
  const v = values[name];
  return typeof v === 'string' ? v : '';
};

export async function doorForm(
  game: Phaser.Game,
  door: Extract<MapObject, { kind: 'door' }>,
  isNew: boolean,
): Promise<EditResult<Extract<MapObject, { kind: 'door' }>>> {
  const result = await showForm(game, {
    title: isNew ? 'New door' : 'Door',
    message: 'Give the building a type and name to show an icon and label on the map.',
    fields: [
      ...placeFields(door.place),
      { kind: 'checkbox', name: 'open', label: 'Starts open', value: door.open },
    ],
    submitLabel: 'Done',
    dangerLabel: 'Delete',
  });
  if (!result) return null;
  if (result.action === 'danger') return { action: 'delete' };
  return {
    action: 'save',
    value: { ...door, open: result.values.open === true, place: readPlace(result.values) },
  };
}

export async function signForm(
  game: Phaser.Game,
  sign: Extract<MapObject, { kind: 'sign' }>,
  isNew: boolean,
): Promise<EditResult<Extract<MapObject, { kind: 'sign' }>>> {
  const result = await showForm(game, {
    title: isNew ? 'New sign' : 'Sign',
    message: 'Players read this when they press E next to the sign.',
    fields: [
      {
        kind: 'textarea',
        name: 'text',
        label: 'Text',
        value: sign.text,
        maxLength: LIMITS.SIGN_TEXT_MAX,
        required: true,
        rows: 5,
      },
      ...placeFields(sign.place),
    ],
    submitLabel: isNew ? 'Place sign' : 'Done',
    ...(isNew ? {} : { dangerLabel: 'Delete' }),
  });
  if (!result) return null;
  if (result.action === 'danger') return { action: 'delete' };
  const body = sanitizeMultiline(text(result.values, 'text'), LIMITS.SIGN_TEXT_MAX);
  if (body.length === 0) return null;
  return { action: 'save', value: { ...sign, text: body, place: readPlace(result.values) } };
}

export async function itemForm(
  game: Phaser.Game,
  item: Extract<MapObject, { kind: 'item' }>,
): Promise<EditResult<Extract<MapObject, { kind: 'item' }>>> {
  const result = await showForm(game, {
    title: 'Item',
    fields: [
      {
        kind: 'select',
        name: 'itemId',
        label: 'Item',
        value: item.itemId,
        options: ITEM_IDS.map((id) => ({ value: id, label: ITEMS[id].name })),
      },
      {
        kind: 'number',
        name: 'quantity',
        label: 'Quantity',
        value: item.quantity,
        min: 1,
        max: Math.max(...ITEM_IDS.map((id) => ITEMS[id].maxStack)),
      },
    ],
    submitLabel: 'Done',
    dangerLabel: 'Delete',
  });
  if (!result) return null;
  if (result.action === 'danger') return { action: 'delete' };
  const rawId = text(result.values, 'itemId');
  const itemId: ItemId = isItemId(rawId) ? rawId : item.itemId;
  const quantity = Number(result.values.quantity);
  return {
    action: 'save',
    value: {
      ...item,
      itemId,
      quantity: Math.min(ITEMS[itemId].maxStack, Math.max(1, Math.round(quantity) || 1)),
    },
  };
}

const SKIN_LABELS = { light: 'light', wheat: 'wheat', brown: 'brown', deep: 'deep' } as const;
const BASE_LABELS = {
  young: 'Young man',
  woman: 'Young woman',
  elder: 'Elder',
  worker: 'Worker',
  man: 'Man',
  lady: 'Woman',
} as const;

export async function npcForm(
  game: Phaser.Game,
  npc: Extract<MapObject, { kind: 'npc' }>,
  isNew: boolean,
): Promise<EditResult<Extract<MapObject, { kind: 'npc' }>>> {
  const result = await showForm(game, {
    title: isNew ? 'New person' : 'Person',
    message:
      'People work at furniture near them (desks, stoves, counters, stalls) and talk when you press E. Give them a workplace so they mention it.',
    fields: [
      {
        kind: 'text',
        name: 'name',
        label: 'Name',
        value: npc.name,
        maxLength: NPC_LIMITS.NAME_MAX,
        required: true,
      },
      {
        kind: 'select',
        name: 'role',
        label: 'Job',
        value: npc.role,
        options: NPC_ROLE_IDS.map((r) => ({ value: r, label: npcRole(r).label })),
      },
      {
        kind: 'select',
        name: 'look',
        label: 'Look',
        value: String(npc.look),
        options: NPC_LOOKS.map((l, i) => ({
          value: String(i),
          label: `${BASE_LABELS[l.base]} · ${SKIN_LABELS[l.skin]} skin · ${l.clothes === 'original' ? 'default' : l.clothes} clothes`,
        })),
      },
      ...placeFields(npc.place),
    ],
    submitLabel: 'Done',
    dangerLabel: 'Delete',
  });
  if (!result) return null;
  if (result.action === 'danger') return { action: 'delete' };
  const rawRole = text(result.values, 'role');
  const role = isNpcRole(rawRole) ? rawRole : npc.role;
  const look = Number(text(result.values, 'look'));
  const name = sanitizeLabel(text(result.values, 'name'), NPC_LIMITS.NAME_MAX) || npc.name;
  const roleChanged = role !== npc.role;
  return {
    action: 'save',
    value: {
      ...npc,
      name,
      role,
      look: Number.isInteger(look) && look >= 0 && look < NPC_LOOKS.length ? look : npc.look,
      // A new job brings that job's default routine.
      behaviour: roleChanged ? npcRole(role).behaviour : npc.behaviour,
      radius: roleChanged ? npcRole(role).radius : npc.radius,
      place: readPlace(result.values),
    },
  };
}
const SURFACE_LABELS: Readonly<Record<RoadSurface, string>> = {
  asphalt: 'Asphalt',
  concrete: 'Concrete (footpath)',
  dirt: 'Dirt',
};

export async function roadForm(game: Phaser.Game, road: RoadPath): Promise<EditResult<RoadPath>> {
  const result = await showForm(game, {
    title: 'Road',
    fields: [
      {
        kind: 'select',
        name: 'surface',
        label: 'Surface',
        value: road.surface,
        options: ROAD_SURFACES.map((s) => ({ value: s, label: SURFACE_LABELS[s] })),
      },
      {
        kind: 'number',
        name: 'width',
        label: 'Width (pixels, 32 = one tile)',
        value: Math.round(road.widthPx),
        min: 16,
        max: 320,
      },
      { kind: 'checkbox', name: 'centerLine', label: 'Dashed centre line', value: road.centerLine },
    ],
    submitLabel: 'Done',
    dangerLabel: 'Delete',
  });
  if (!result) return null;
  if (result.action === 'danger') return { action: 'delete' };
  const surface = ROAD_SURFACES.find((s) => s === result.values.surface) ?? road.surface;
  return {
    action: 'save',
    value: {
      ...road,
      surface,
      widthPx: Number(result.values.width) || road.widthPx,
      centerLine: result.values.centerLine === true,
    },
  };
}

const GROUNDS = [
  { value: String(TILE.GRASS), label: 'Grass' },
  { value: String(TILE.SAND), label: 'Sand' },
  { value: String(TILE.DIRT), label: 'Dirt' },
  { value: String(TILE.CONCRETE), label: 'Concrete' },
  { value: String(TILE.STONE), label: 'Stone paving' },
  { value: String(TILE.WATER), label: 'Water' },
] as const;

export interface NewMapSpec {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly groundTile: number;
}

export async function newMapForm(game: Phaser.Game): Promise<NewMapSpec | null> {
  const { NEW_MAP_MIN: min, NEW_MAP_MAX: max } = EDITOR_LIMITS;
  const result = await showForm(game, {
    title: 'New map',
    message: `Sizes are in tiles (${min}–${max}). One tile is about 2 metres.`,
    fields: [
      {
        kind: 'text',
        name: 'name',
        label: 'Name',
        value: 'My map',
        maxLength: CUSTOM_MAP_LIMITS.NAME_MAX,
        required: true,
      },
      { kind: 'number', name: 'width', label: 'Width', value: 64, min, max },
      { kind: 'number', name: 'height', label: 'Height', value: 48, min, max },
      {
        kind: 'select',
        name: 'ground',
        label: 'Fill with',
        value: String(TILE.GRASS),
        options: GROUNDS,
      },
    ],
    submitLabel: 'Create',
  });
  if (result?.action !== 'submit') return null;
  const ground = Number(result.values.ground);
  return {
    name: normalizeMapName(text(result.values, 'name')),
    width: Number(result.values.width),
    height: Number(result.values.height),
    groundTile: GROUNDS.some((g) => Number(g.value) === ground) ? ground : TILE.GRASS,
  };
}

export async function renameForm(game: Phaser.Game, current: string): Promise<string | null> {
  const result = await showForm(game, {
    title: 'Rename map',
    fields: [
      {
        kind: 'text',
        name: 'name',
        label: 'Name',
        value: current,
        maxLength: CUSTOM_MAP_LIMITS.NAME_MAX,
        required: true,
      },
    ],
    submitLabel: 'Rename',
  });
  return result?.action === 'submit' ? normalizeMapName(text(result.values, 'name')) : null;
}

/** "save" = save then continue, "discard" = continue without saving, null = stay. */
export async function unsavedChangesForm(game: Phaser.Game): Promise<'save' | 'discard' | null> {
  const result = await showForm(game, {
    title: 'Unsaved changes',
    message: 'Save your map before leaving the editor?',
    submitLabel: 'Save',
    dangerLabel: "Don't save",
  });
  if (!result) return null;
  return result.action === 'submit' ? 'save' : 'discard';
}
