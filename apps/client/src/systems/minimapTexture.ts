import type Phaser from 'phaser';
import type { RoadPath } from '@lifesim/shared';
import { cssColor, ROAD_STYLE } from './RoadRenderer';

type Rgb = readonly [number, number, number];

/** Average colour of each tile's opaque pixels, indexed by tile id (0-based within the tileset). */
function tilePalette(
  image: HTMLImageElement | HTMLCanvasElement,
  tileSize: number,
): (Rgb | null)[] {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas is not available');
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const columns = Math.floor(canvas.width / tileSize);
  const rows = Math.floor(canvas.height / tileSize);
  const palette: (Rgb | null)[] = [];
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < columns; tx++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let weight = 0;
      for (let y = ty * tileSize; y < (ty + 1) * tileSize; y++) {
        for (let x = tx * tileSize; x < (tx + 1) * tileSize; x++) {
          const i = (y * canvas.width + x) * 4;
          const a = (data[i + 3] ?? 0) / 255;
          r += (data[i] ?? 0) * a;
          g += (data[i + 1] ?? 0) * a;
          b += (data[i + 2] ?? 0) * a;
          weight += a;
        }
      }
      palette.push(weight > 0 ? [r / weight, g / weight, b / weight] : null);
    }
  }
  return palette;
}

/**
 * Renders a 1 px-per-tile overview of a tilemap into a canvas texture (once per area).
 * Colours come from the tileset itself, so the minimap follows any art replacement.
 */
export function ensureMinimapTexture(
  scene: Phaser.Scene,
  textureKey: string,
  map: Phaser.Tilemaps.Tilemap,
  tileset: Phaser.Tilemaps.Tileset,
  roads: readonly RoadPath[],
): void {
  if (scene.textures.exists(textureKey)) return;

  const imageKey = tileset.image?.key;
  if (!imageKey) throw new Error('Tileset has no image for the minimap');
  const source = scene.textures.get(imageKey).getSourceImage();
  if (!(source instanceof HTMLImageElement || source instanceof HTMLCanvasElement)) {
    throw new Error('Tileset image is not available for the minimap');
  }
  const palette = tilePalette(source, tileset.tileWidth);
  const { width, height } = map;
  const texture = scene.textures.createCanvas(textureKey, width, height);
  if (!texture) throw new Error(`Could not create minimap texture "${textureKey}"`);

  // Topmost visible layer wins: tree canopies, roofs, walls/props, then the ground.
  const layers = ['above', 'roofs', 'decor', 'ground'].map((name) => map.getLayer(name)?.data);
  const image = texture.getContext().createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let color: Rgb | null = null;
      for (const layer of layers) {
        const tile = layer?.[y]?.[x];
        if (tile && tile.index >= tileset.firstgid) {
          color = palette[tile.index - tileset.firstgid] ?? null;
          if (color) break;
        }
      }
      const i = (y * width + x) * 4;
      const [r, g, b] = color ?? [27, 29, 35];
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      image.data[i + 3] = 255;
    }
  }
  texture.putData(image, 0, 0);

  // Smooth roads on top, scaled from world px to the 1 px-per-tile minimap.
  const ctx = texture.getContext();
  const scale = 1 / tileset.tileWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const road of roads) {
    ctx.strokeStyle = cssColor(ROAD_STYLE[road.surface].fill);
    ctx.lineWidth = Math.max(1, road.widthPx * scale);
    ctx.beginPath();
    road.points.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x * scale, p.y * scale);
      else ctx.lineTo(p.x * scale, p.y * scale);
    });
    ctx.stroke();
  }
  texture.refresh();
}
