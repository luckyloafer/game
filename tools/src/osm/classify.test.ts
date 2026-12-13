import { describe, expect, it } from 'vitest';
import {
  classifyArea,
  classifyLine,
  classifyPoint,
  parseMeters,
  placeCategoryFromTags,
} from './classify';

describe('classifyLine', () => {
  it('sizes roads from lanes, then width, then defaults', () => {
    expect(classifyLine({ highway: 'secondary' })).toEqual({
      kind: 'road',
      surface: 'asphalt',
      widthMeters: 11,
    });
    expect(classifyLine({ highway: 'secondary', lanes: '1' })).toMatchObject({ widthMeters: 4.5 });
    expect(classifyLine({ highway: 'secondary', lanes: '1', width: '9 m' })).toMatchObject({
      widthMeters: 9,
    });
  });

  it('treats footpaths as narrow concrete and unpaved roads as dirt', () => {
    expect(classifyLine({ highway: 'footway' })).toMatchObject({
      surface: 'concrete',
      widthMeters: 2,
    });
    expect(classifyLine({ highway: 'service', surface: 'gravel' })).toMatchObject({
      surface: 'dirt',
    });
  });

  it('skips tunnels, proposed roads and unknown types', () => {
    expect(classifyLine({ highway: 'primary', tunnel: 'yes' })).toBeNull();
    expect(classifyLine({ highway: 'proposed' })).toBeNull();
    expect(classifyLine({ barrier: 'wall' })).toBeNull();
  });
});

describe('classifyArea', () => {
  it('marks buildings, flagging untyped ones as generic', () => {
    expect(classifyArea({ building: 'commercial' })).toEqual({ kind: 'building', generic: false });
    expect(classifyArea({ building: 'yes' })).toEqual({ kind: 'building', generic: true });
  });

  it('ignores open roofs and maps land cover', () => {
    expect(classifyArea({ building: 'roof' })).toBeNull();
    expect(classifyArea({ natural: 'water' })).toEqual({ kind: 'water' });
    expect(classifyArea({ leisure: 'park' })).toEqual({ kind: 'surface', surface: 'park' });
    expect(classifyArea({ amenity: 'parking' })).toEqual({ kind: 'surface', surface: 'parking' });
    expect(classifyArea({ amenity: 'parking', parking: 'underground' })).toBeNull();
    expect(classifyArea({ amenity: 'parking', layer: '-1' })).toBeNull();
  });
});

describe('classifyPoint', () => {
  it('turns places into POIs with a readable label and category', () => {
    expect(classifyPoint({ name: 'Chai Point', amenity: 'fast_food' })).toEqual({
      kind: 'poi',
      name: 'Chai Point',
      label: 'Café',
      category: 'cafe',
    });
    expect(classifyPoint({ amenity: 'atm' })).toMatchObject({ name: null, category: 'bank' });
    expect(classifyPoint({ name: 'Star Looks', shop: 'beauty' })).toMatchObject({
      label: 'Shop',
      category: 'shop',
    });
    expect(classifyPoint({ amenity: 'bench' })).toBeNull();
    expect(classifyPoint({ natural: 'tree' })).toEqual({ kind: 'tree' });
  });
});

describe('placeCategoryFromTags', () => {
  it('recognises PGs and hostels from tags and names', () => {
    expect(placeCategoryFromTags({ building: 'dormitory', name: "Happy Homes Men's PG" })).toBe(
      'pg',
    );
    expect(placeCategoryFromTags({ tourism: 'hostel', guest_house: 'paying_guest' })).toBe('pg');
    expect(placeCategoryFromTags({ building: 'yes', name: 'Sai Ladies Hostel' })).toBe('pg');
  });

  it('maps common Indian place names and tags to categories', () => {
    expect(placeCategoryFromTags({ amenity: 'restaurant', name: 'Sri Vindha Tiffins' })).toBe(
      'food',
    );
    expect(placeCategoryFromTags({ building: 'yes', name: 'Subhodayam Tiffins' })).toBe('food');
    expect(placeCategoryFromTags({ shop: 'supermarket' })).toBe('shop');
    expect(placeCategoryFromTags({ shop: 'kiosk' })).toBe('stall');
    expect(placeCategoryFromTags({ amenity: 'bank' })).toBe('bank');
    expect(placeCategoryFromTags({ office: 'educational_institution' })).toBe('education');
    expect(placeCategoryFromTags({ name: 'Sandhya Convention' })).toBe('community');
    expect(placeCategoryFromTags({ building: 'office' })).toBe('office');
  });

  it('does not guess for untyped, unnamed buildings', () => {
    expect(placeCategoryFromTags({ building: 'yes' })).toBeNull();
    // "Pgarden" must not match the PG keyword.
    expect(placeCategoryFromTags({ building: 'yes', name: 'Pgarden Towers' })).toBeNull();
  });
});

describe('parseMeters', () => {
  it('accepts metric values only', () => {
    expect(parseMeters('7.5 m')).toBe(7.5);
    expect(parseMeters("12'")).toBeUndefined();
    expect(parseMeters('9999')).toBeUndefined();
  });
});
