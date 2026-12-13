import { PLACE_LABELS, sanitizeLabel, type PlaceCategory } from '@lifesim/shared';

export type Tags = Readonly<Record<string, string>>;

export type SurfaceKind = 'grass' | 'park' | 'forest' | 'sand' | 'dirt' | 'concrete' | 'parking';

export type AreaClass =
  | {
      readonly kind: 'building';
      /** `building=yes`: no type info, so its use is inferred from POIs, area and land use. */
      readonly generic: boolean;
    }
  | { readonly kind: 'water' }
  | { readonly kind: 'surface'; readonly surface: SurfaceKind };

export type LineClass =
  | {
      readonly kind: 'road';
      readonly surface: 'asphalt' | 'concrete' | 'dirt';
      readonly widthMeters: number;
    }
  | { readonly kind: 'waterway'; readonly widthMeters: number };

export type PointClass =
  | { readonly kind: 'tree' }
  | {
      readonly kind: 'poi';
      readonly name: string | null;
      /** Human-readable type, e.g. "Restaurant" or "Beauty". */
      readonly label: string;
      readonly category: PlaceCategory | null;
    };

const ROAD_WIDTH_M: Readonly<Record<string, number>> = {
  motorway: 16,
  trunk: 14,
  primary: 13,
  secondary: 11,
  tertiary: 9,
  motorway_link: 8,
  trunk_link: 8,
  primary_link: 7,
  secondary_link: 7,
  tertiary_link: 6,
  unclassified: 7,
  residential: 7,
  living_street: 6,
  busway: 7,
  road: 6,
  service: 5,
  track: 3,
};
const PATH_TYPES = new Set([
  'footway',
  'path',
  'pedestrian',
  'cycleway',
  'steps',
  'bridleway',
  'corridor',
]);
const UNPAVED = new Set([
  'unpaved',
  'dirt',
  'ground',
  'gravel',
  'fine_gravel',
  'earth',
  'mud',
  'sand',
  'grass',
  'compacted',
]);
const WATERWAY_WIDTH_M: Readonly<Record<string, number>> = {
  river: 12,
  canal: 8,
  stream: 3,
  drain: 2,
  ditch: 2,
};
const POI_KEYS = [
  'amenity',
  'shop',
  'office',
  'tourism',
  'leisure',
  'healthcare',
  'craft',
] as const;

const has = (tags: Tags, key: string, values: readonly string[]): boolean => {
  const v = tags[key];
  return v !== undefined && values.includes(v);
};

/** Parses OSM width values such as "7", "7 m", "7.5m". Returns undefined for anything else. */
export function parseMeters(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const match = /^\s*(\d+(?:\.\d+)?)\s*m?\s*$/.exec(value);
  if (!match?.[1]) return undefined;
  const meters = Number(match[1]);
  return meters >= 0.5 && meters <= 60 ? meters : undefined;
}

export { sanitizeLabel };

export function humanize(value: string): string {
  const text = sanitizeLabel(value.replace(/[_;]/g, ' '), 40);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function classifyLine(tags: Tags): LineClass | null {
  const highway = tags.highway;
  if (highway !== undefined && tags.area !== 'yes' && tags.tunnel !== 'yes') {
    if (PATH_TYPES.has(highway)) {
      return { kind: 'road', surface: 'concrete', widthMeters: parseMeters(tags.width) ?? 2 };
    }
    const defaultWidth = ROAD_WIDTH_M[highway];
    if (defaultWidth === undefined) return null;
    const lanes = Number(tags.lanes);
    const fromLanes =
      Number.isInteger(lanes) && lanes > 0 && lanes <= 12 ? lanes * 3.5 + 1 : undefined;
    const widthMeters = Math.min(
      30,
      Math.max(2, parseMeters(tags.width) ?? fromLanes ?? defaultWidth),
    );
    const unpaved =
      highway === 'track' || (tags.surface !== undefined && UNPAVED.has(tags.surface));
    return { kind: 'road', surface: unpaved ? 'dirt' : 'asphalt', widthMeters };
  }

  const waterway = tags.waterway;
  if (waterway !== undefined && tags.tunnel === undefined) {
    const defaultWidth = WATERWAY_WIDTH_M[waterway];
    if (defaultWidth !== undefined) {
      return { kind: 'waterway', widthMeters: parseMeters(tags.width) ?? defaultWidth };
    }
  }
  return null;
}

/** Classifies a polygon (closed way or multipolygon relation). */
export function classifyArea(tags: Tags): AreaClass | null {
  const building = tags.building;
  if (building !== undefined && building !== 'no') {
    if (building === 'roof') return null; // open canopy, e.g. a fuel station roof
    if (building === 'construction') return { kind: 'surface', surface: 'dirt' };
    return { kind: 'building', generic: building === 'yes' };
  }

  if (
    tags.natural === 'water' ||
    tags.waterway === 'riverbank' ||
    tags.water !== undefined ||
    has(tags, 'landuse', ['reservoir', 'basin'])
  ) {
    return { kind: 'water' };
  }
  if (tags.highway !== undefined && tags.area === 'yes')
    return { kind: 'surface', surface: 'concrete' };
  if (tags.landuse === 'forest' || tags.natural === 'wood')
    return { kind: 'surface', surface: 'forest' };
  if (has(tags, 'leisure', ['park', 'garden', 'nature_reserve', 'dog_park'])) {
    return { kind: 'surface', surface: 'park' };
  }
  if (
    has(tags, 'landuse', [
      'grass',
      'meadow',
      'recreation_ground',
      'village_green',
      'cemetery',
      'orchard',
      'allotments',
    ]) ||
    has(tags, 'leisure', ['pitch', 'playground', 'golf_course', 'common']) ||
    has(tags, 'natural', ['grassland', 'scrub', 'heath', 'wetland'])
  ) {
    return { kind: 'surface', surface: 'grass' };
  }
  if (has(tags, 'natural', ['sand', 'beach'])) return { kind: 'surface', surface: 'sand' };
  if (
    has(tags, 'landuse', [
      'construction',
      'brownfield',
      'greenfield',
      'quarry',
      'landfill',
      'farmland',
    ]) ||
    has(tags, 'natural', ['bare_rock', 'scree'])
  ) {
    return { kind: 'surface', surface: 'dirt' };
  }
  if (
    tags.amenity === 'parking' &&
    tags.parking !== 'underground' &&
    tags.parking !== 'multi-storey' &&
    !(Number(tags.layer) < 0)
  ) {
    return { kind: 'surface', surface: 'parking' };
  }
  if (
    has(tags, 'amenity', ['marketplace', 'fuel', 'bus_station']) ||
    has(tags, 'landuse', ['commercial', 'retail', 'industrial', 'garages', 'railway']) ||
    tags.place === 'square'
  ) {
    return { kind: 'surface', surface: 'concrete' };
  }
  return null;
}

export function classifyPoint(tags: Tags): PointClass | null {
  if (tags.natural === 'tree') return { kind: 'tree' };
  const name = tags.name === undefined ? '' : sanitizeLabel(tags.name);
  const category = placeCategoryFromTags(tags);
  let label: string | null = null;
  for (const key of POI_KEYS) {
    const value = tags[key];
    if (value !== undefined) {
      label = humanize(value === 'yes' ? key : value);
      break;
    }
  }
  if (category) label = PLACE_LABELS[category];
  if (label === null || (name.length === 0 && category === null)) return null;
  return { kind: 'poi', name: name.length > 0 ? name : null, label, category };
}

const has2 = (tags: Tags, key: string, pattern: RegExp): boolean => {
  const v = tags[key];
  return v !== undefined && pattern.test(v);
};

/**
 * Infers what a building or point is used for from OSM tags and, failing that, from its name
 * (e.g. "Happy Homes Men's PG", "Sri Vindha Tiffins"). Returns null when nothing is known.
 */
export function placeCategoryFromTags(tags: Tags): PlaceCategory | null {
  const name = (tags.name ?? '').toLowerCase();
  const nameHas = (pattern: RegExp) => pattern.test(name);

  if (
    has2(tags, 'tourism', /^(hostel|guest_house)$/) ||
    tags.guest_house !== undefined ||
    has2(tags, 'building', /^dormitory$/) ||
    nameHas(/\b(pg|p\.g\.|hostel|paying guest|co-?living|shared living)\b/)
  ) {
    return 'pg';
  }
  if (
    has2(tags, 'tourism', /^(hotel|motel)$/) ||
    has2(tags, 'building', /^hotel$/) ||
    nameHas(/\b(hotel|inn|suites|residency)\b/)
  ) {
    return 'hotel';
  }
  if (has2(tags, 'shop', /^kiosk$/)) return 'stall';
  if (
    has2(tags, 'amenity', /^(cafe|ice_cream)$/) ||
    has2(tags, 'shop', /^(coffee|tea)$/) ||
    nameHas(/\b(cafe|café|coffee|chai)\b/)
  ) {
    return 'cafe';
  }
  if (
    has2(tags, 'amenity', /^(restaurant|fast_food|food_court|bar|pub|biergarten)$/) ||
    has2(tags, 'shop', /^(bakery|confectionery|deli)$/) ||
    nameHas(/\b(tiffins?|restaurant|biryani|dhaba|mess|kitchen|bakery|bistro|grill)\b/)
  ) {
    return 'food';
  }
  if (has2(tags, 'amenity', /^(bank|atm|bureau_de_change)$/) || nameHas(/\bbank\b/)) return 'bank';
  if (
    has2(tags, 'amenity', /^(hospital|clinic|doctors|dentist|pharmacy)$/) ||
    tags.healthcare !== undefined ||
    has2(tags, 'shop', /^(chemist|medical_supply)$/) ||
    has2(tags, 'building', /^hospital$/)
  ) {
    return 'health';
  }
  if (
    has2(tags, 'amenity', /^(school|college|university|kindergarten|library)$/) ||
    has2(tags, 'office', /^educational_institution$/) ||
    has2(tags, 'building', /^(school|university|college|kindergarten)$/)
  ) {
    return 'education';
  }
  if (
    has2(tags, 'leisure', /^(fitness_centre|sports_centre|sports_hall)$/) ||
    nameHas(/\b(gym|fitness)\b/)
  ) {
    return 'gym';
  }
  if (has2(tags, 'amenity', /^fuel$/)) return 'fuel';
  if (
    has2(
      tags,
      'amenity',
      /^(community_centre|events_venue|conference_centre|townhall|social_centre)$/,
    ) ||
    nameHas(/\b(convention|function hall|banquet|kalyana mandapam)\b/)
  ) {
    return 'community';
  }
  if (
    has2(tags, 'amenity', /^place_of_worship$/) ||
    has2(tags, 'building', /^(temple|church|mosque|chapel|shrine)$/)
  ) {
    return 'worship';
  }
  if (tags.shop !== undefined || has2(tags, 'building', /^(retail|supermarket|kiosk)$/))
    return 'shop';
  if (tags.office !== undefined || has2(tags, 'building', /^(office|commercial)$/)) return 'office';
  if (
    has2(
      tags,
      'building',
      /^(house|residential|apartments|detached|semidetached_house|terrace|bungalow)$/,
    )
  ) {
    return 'house';
  }
  return null;
}
