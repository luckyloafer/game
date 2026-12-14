import * as THREE from 'three';

/**
 * Surface textures drawn at load time (no image files): tileable greyscale detail that shaders
 * multiply over the Kenney kits' flat colours, and an atlas of road decals. Each value is a
 * brightness multiplier stored at half scale, so mid grey (0.5) leaves a colour as it is.
 */

/** Small, fast, deterministic PRNG (mulberry32): the same textures every load. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise: `cells` lattice cells across a `size` square, smoothly interpolated. */
function valueNoise(size: number, cells: number, random: () => number): Float32Array {
  const lattice = Float32Array.from({ length: cells * cells }, random);
  const out = new Float32Array(size * size);
  const at = (x: number, y: number) =>
    lattice[((y + cells) % cells) * cells + ((x + cells) % cells)] ?? 0;
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const y0 = Math.floor(fy);
    const ty = smooth(fy - y0);
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const x0 = Math.floor(fx);
      const tx = smooth(fx - x0);
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
      const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
      out[y * size + x] = top + (bottom - top) * ty;
    }
  }
  return out;
}

/** Sum of noise octaves, roughly 0..1 around 0.5. */
function fbm(size: number, octaves: readonly [cells: number, weight: number][], seed: number) {
  const random = rng(seed);
  const out = new Float32Array(size * size);
  let total = 0;
  for (const [cells, weight] of octaves) {
    const layer = valueNoise(size, cells, random);
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + (layer[i] ?? 0) * weight;
    total += weight;
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) / total;
  return out;
}

function canvas2d(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas is not available');
  return ctx;
}

/** Draws `paint` at the origin and wrapped round all edges, so the result tiles seamlessly. */
function wrapped(size: number, paint: (dx: number, dy: number) => void): void {
  for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) paint(dx, dy);
}

function dataTexture(ctx: CanvasRenderingContext2D): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(ctx.canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

/**
 * Fine detail, one surface per channel: R asphalt grain with soft blotches, G paving slabs
 * (staggered rows with dark joints and slab-to-slab shade), B gravel and packed earth.
 */
export function surfaceDetailTexture(): THREE.CanvasTexture {
  const size = 256;
  const random = rng(7);
  const grain = fbm(
    size,
    [
      [128, 1],
      [64, 0.6],
      [16, 0.5],
      [4, 0.4],
    ],
    11,
  );
  const earth = fbm(
    size,
    [
      [64, 1],
      [16, 0.8],
      [4, 0.5],
    ],
    23,
  );
  const ctx = canvas2d(size, size);
  const image = ctx.createImageData(size, size);
  // Paving: 8 rows of slabs, every other row offset by half a slab.
  const slab = 32;
  const rows = size / slab;
  const shade = Array.from({ length: rows * rows * 2 }, () => 0.9 + random() * 0.16);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const g = grain[i] ?? 0.5;
      const asphalt = 0.5 + (g - 0.5) * 0.55 + (random() - 0.5) * 0.08;
      const row = Math.floor(y / slab);
      const sx = (x + (row % 2) * (slab / 2)) % size;
      const col = Math.floor(sx / slab);
      const joint = y % slab < 2 || sx % slab < 2;
      const paving = joint
        ? 0.33
        : (shade[row * rows + col] ?? 1) * 0.5 + (g - 0.5) * 0.12 + (random() - 0.5) * 0.03;
      const e = earth[i] ?? 0.5;
      const pebble = random();
      const gravel =
        0.5 +
        (e - 0.5) * 0.5 +
        (pebble > 0.985 ? 0.18 : pebble < 0.015 ? -0.16 : 0) +
        (random() - 0.5) * 0.06;
      image.data[i * 4] = byte(asphalt);
      image.data[i * 4 + 1] = byte(paving);
      image.data[i * 4 + 2] = byte(gravel);
      image.data[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return dataTexture(ctx);
}

/**
 * Wear on the asphalt, sampled at a different scale and angle from the grain so the two never
 * repeat together: repair patches, cracks, oil stains and large faded areas.
 */
export function roadWearTexture(): THREE.CanvasTexture {
  const size = 512;
  const random = rng(31);
  const fade = fbm(
    size,
    [
      [8, 1],
      [4, 0.8],
      [2, 0.5],
    ],
    37,
  );
  const ctx = canvas2d(size, size);
  const image = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = byte(0.5 + ((fade[i] ?? 0.5) - 0.5) * 0.35);
    image.data[i * 4] = v;
    image.data[i * 4 + 1] = v;
    image.data[i * 4 + 2] = v;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);

  // Repair patches: darker (fresh) or lighter (old) rectangles with straight cut edges.
  for (let k = 0; k < 7; k++) {
    const w = 30 + random() * 80;
    const h = 20 + random() * 50;
    const x = random() * size;
    const y = random() * size;
    const shade = random() < 0.6 ? 0.4 : 0.56;
    ctx.fillStyle = `rgb(${String(byte(shade))},${String(byte(shade))},${String(byte(shade))})`;
    wrapped(size, (dx, dy) => {
      ctx.fillRect(x + dx, y + dy, w, h);
    });
  }
  // Oil stains: soft dark spots, mostly where cars stop (anywhere, at this scale).
  for (let k = 0; k < 14; k++) {
    const x = random() * size;
    const y = random() * size;
    const r = 6 + random() * 16;
    wrapped(size, (dx, dy) => {
      const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      g.addColorStop(0, 'rgba(40,40,40,0.55)');
      g.addColorStop(1, 'rgba(40,40,40,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    });
  }
  // Cracks: thin wandering lines with a few branches.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let k = 0; k < 10; k++) {
    const points: [number, number][] = [];
    let x = random() * size;
    let y = random() * size;
    let angle = random() * Math.PI * 2;
    const steps = 6 + Math.floor(random() * 10);
    for (let s = 0; s < steps; s++) {
      points.push([x, y]);
      angle += (random() - 0.5) * 1.1;
      const len = 4 + random() * 9;
      x += Math.cos(angle) * len;
      y += Math.sin(angle) * len;
    }
    points.push([x, y]);
    ctx.strokeStyle = 'rgba(30,30,30,0.85)';
    ctx.lineWidth = 0.8 + random() * 0.9;
    wrapped(size, (dx, dy) => {
      ctx.beginPath();
      points.forEach(([px, py], i) => {
        if (i === 0) ctx.moveTo(px + dx, py + dy);
        else ctx.lineTo(px + dx, py + dy);
      });
      ctx.stroke();
    });
  }
  return dataTexture(ctx);
}

/** Decals laid on the roads: a manhole cover (left half) and a drain grate (right half). */
export function roadDecalTexture(): THREE.CanvasTexture {
  const ctx = canvas2d(128, 64);
  // Manhole: an iron disc with a rim and a cross-hatched lid.
  ctx.fillStyle = '#3d3f48';
  ctx.beginPath();
  ctx.arc(32, 32, 29, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#5b5e6b';
  ctx.beginPath();
  ctx.arc(32, 32, 24, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(32, 32, 22, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = '#43454f';
  ctx.lineWidth = 2;
  for (let d = -40; d <= 40; d += 7) {
    ctx.beginPath();
    ctx.moveTo(32 + d - 30, 2);
    ctx.lineTo(32 + d + 30, 62);
    ctx.moveTo(32 + d + 30, 2);
    ctx.lineTo(32 + d - 30, 62);
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = '#2c2e36';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(32, 32, 24, 0, Math.PI * 2);
  ctx.stroke();
  // Drain grate: a frame with dark slots.
  ctx.fillStyle = '#4a4c57';
  ctx.fillRect(72, 14, 48, 36);
  ctx.fillStyle = '#1d1e24';
  for (let x = 77; x < 116; x += 7) ctx.fillRect(x, 19, 4, 26);
  const texture = new THREE.CanvasTexture(ctx.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
