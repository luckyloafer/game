import type { BBox, LatLon } from './overpass';

export const OSM_ATTRIBUTION = '© OpenStreetMap contributors (ODbL)';

export interface OsmAreaConfig {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly bbox: BBox;
  /** Real-world metres per 32 px tile. ~2 m keeps characters (1 tile tall) roughly to scale. */
  readonly metersPerTile: number;
  /** Where to start; snapped to the nearest road. Defaults to the bbox centre. */
  readonly spawn?: LatLon;
  /**
   * Typical roadside stalls (chai, tiffin, fruit carts) added for atmosphere where OSM has no
   * data. They are labelled in-game as not coming from map data. Default 0.
   */
  readonly ambientStalls?: number;
}

/** Areas that can be imported with `npm run map:import -- <id>`. */
export const OSM_AREAS: readonly OsmAreaConfig[] = [
  {
    id: 'dlf-cyber-city',
    name: 'DLF Cyber City, Hyderabad',
    description:
      'The DLF Cybercity IT campus in Gachibowli and the streets around it, generated from OpenStreetMap.',
    // Campus (OSM way 116098923) plus ~165 m of surroundings on every side.
    bbox: { south: 17.4442, west: 78.352, north: 17.45, east: 78.3587 },
    metersPerTile: 2,
    spawn: { lat: 17.4471, lon: 78.3553 },
    ambientStalls: 30,
  },
];
