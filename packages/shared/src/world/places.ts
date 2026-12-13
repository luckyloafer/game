/** What a building or point of interest is used for. Drives visuals, icons and labels. */
export const PLACE_CATEGORIES = [
  'office',
  'shop',
  'food',
  'cafe',
  'hotel',
  'pg',
  'bank',
  'health',
  'education',
  'gym',
  'fuel',
  'community',
  'worship',
  'house',
  'stall',
] as const;

export type PlaceCategory = (typeof PLACE_CATEGORIES)[number];

export const PLACE_LABELS: Readonly<Record<PlaceCategory, string>> = {
  office: 'Office',
  shop: 'Shop',
  food: 'Restaurant',
  cafe: 'Café',
  hotel: 'Hotel',
  pg: 'PG / Hostel',
  bank: 'Bank',
  health: 'Health care',
  education: 'Education',
  gym: 'Gym',
  fuel: 'Fuel station',
  community: 'Community hall',
  worship: 'Place of worship',
  house: 'Home',
  stall: 'Roadside stall',
};

/** Real-world place attached to an interactable (e.g. a building's entrance). */
export interface PlaceInfo {
  readonly name: string | null;
  readonly category: PlaceCategory;
}

export function isPlaceCategory(value: string): value is PlaceCategory {
  return (PLACE_CATEGORIES as readonly string[]).includes(value);
}

/** "Am-Pm cafe" → "Am-Pm cafe"; unnamed → its category label, e.g. "Bank". */
export function placeTitle(place: PlaceInfo): string {
  return place.name ?? PLACE_LABELS[place.category];
}
