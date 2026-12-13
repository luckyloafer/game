import type { Vec2 } from '@lifesim/shared';
import type { BBox, LatLon } from './overpass';

/**
 * Local equirectangular projection around the bbox centre. Accurate to well under a tile
 * for areas a few kilometres across, which is all a single game map covers.
 * Output is in tile units with y growing southwards (screen space).
 */
export class GeoProjection {
  readonly widthTiles: number;
  readonly heightTiles: number;
  private readonly metersPerDegLat: number;
  private readonly metersPerDegLon: number;

  constructor(
    readonly bbox: BBox,
    readonly metersPerTile: number,
  ) {
    if (!(bbox.north > bbox.south && bbox.east > bbox.west)) throw new RangeError('Invalid bbox');
    if (!(metersPerTile > 0)) throw new RangeError('metersPerTile must be positive');
    const phi = (((bbox.north + bbox.south) / 2) * Math.PI) / 180;
    this.metersPerDegLat = 111132.954 - 559.822 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi);
    this.metersPerDegLon =
      111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi) + 0.118 * Math.cos(5 * phi);
    this.widthTiles = Math.ceil(((bbox.east - bbox.west) * this.metersPerDegLon) / metersPerTile);
    this.heightTiles = Math.ceil(
      ((bbox.north - bbox.south) * this.metersPerDegLat) / metersPerTile,
    );
  }

  toTile(p: LatLon): Vec2 {
    return {
      x: ((p.lon - this.bbox.west) * this.metersPerDegLon) / this.metersPerTile,
      y: ((this.bbox.north - p.lat) * this.metersPerDegLat) / this.metersPerTile,
    };
  }

  metersToTiles(meters: number): number {
    return meters / this.metersPerTile;
  }
}
