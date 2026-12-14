import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO, type Document } from '@gltf-transform/core';
import { KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, flatten, prune, quantize } from '@gltf-transform/functions';
import type { CityModelCatalog, CityModelKind, CityModelSpec } from '@lifesim/shared';
import { CLIENT_ASSETS_DIR } from '../paths';
import { KENNEY_DIR } from './kenney';

/** Kenney 3D packs (tools/vendor/kenney/*) and how the game uses them. */
const KITS = [
  { kit: 'commercial', dir: 'city-kit-commercial' },
  { kit: 'suburban', dir: 'city-kit-suburban' },
  { kit: 'industrial', dir: 'city-kit-industrial' },
  { kit: 'roads', dir: 'city-kit-roads' },
  // Nature Kit models are coloured by material, not a colour map: baked into vertex colours.
  { kit: 'nature', dir: 'nature-kit', vertexColors: true },
  { kit: 'cars', dir: 'car-kit' },
  { kit: 'holiday', dir: 'holiday-kit' },
  { kit: 'food', dir: 'food-kit' },
] as const;

/** Animated people (skinned, with their animations): copied as they are. */
const CHARACTERS_DIR = 'mini-characters';

/** Kenney's city kits are built on a ~0.4 unit storey. */
const KENNEY_STOREY = 0.42;

/** Which kinds of real building each model may stand in for (and its storeys). */
function classify(
  kit: string,
  name: string,
  height: number,
): Pick<CityModelSpec, 'kinds' | 'floors'> {
  const floorsFromHeight = Math.max(1, Math.round(height / KENNEY_STOREY));
  switch (kit) {
    case 'suburban':
      // Pitched-roof homes: the roof adds height without adding a floor.
      return { kinds: ['house'], floors: height < 0.9 ? 1 : 2 };
    case 'industrial':
      return { kinds: ['industrial'], floors: height < 0.95 ? 1 : height < 1.5 ? 2 : 3 };
    case 'roads':
      if (name.startsWith('light-')) return { kinds: ['lamp'], floors: 1 };
      if (name.startsWith('road-') || name.startsWith('tile-'))
        return { kinds: ['road'], floors: 1 };
      return { kinds: ['prop'], floors: 1 };
    case 'commercial': {
      if (name.startsWith('building-skyscraper')) {
        return { kinds: ['office'], floors: floorsFromHeight };
      }
      const kinds: CityModelKind[] = ['civic', 'house'];
      if (floorsFromHeight <= 4) kinds.push('shop');
      if (floorsFromHeight >= 3) kinds.push('office');
      return { kinds, floors: floorsFromHeight };
    }
    default:
      return { kinds: ['prop'], floors: 1 };
  }
}

/** Geometry bounds of every mesh in the scene, in model units (Y up). */
function bounds(doc: Document): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      const lo = pos.getMin([]);
      const hi = pos.getMax([]);
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i] ?? Infinity, lo[i] ?? Infinity);
        max[i] = Math.max(max[i] ?? -Infinity, hi[i] ?? -Infinity);
      }
    }
  }
  return { min, max };
}

/** Bakes every node's transform into its vertices (the game merges each model into one mesh). */
function bakeTransforms(doc: Document): void {
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      const nrm = prim.getAttribute('NORMAL');
      const v: number[] = [];
      if (pos) {
        for (let i = 0; i < pos.getCount(); i++) {
          pos.getElement(i, v);
          const [x = 0, y = 0, z = 0] = v;
          pos.setElement(i, [
            m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14],
          ]);
        }
      }
      if (nrm) {
        for (let i = 0; i < nrm.getCount(); i++) {
          nrm.getElement(i, v);
          const [x = 0, y = 0, z = 0] = v;
          const nx = m[0] * x + m[4] * y + m[8] * z;
          const ny = m[1] * x + m[5] * y + m[9] * z;
          const nz = m[2] * x + m[6] * y + m[10] * z;
          const len = Math.hypot(nx, ny, nz) || 1;
          nrm.setElement(i, [nx / len, ny / len, nz / len]);
        }
      }
    }
  }
  for (const node of doc.getRoot().listNodes()) {
    node.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
  }
}

/** Copies each primitive's material colour into a COLOR_0 attribute. */
function bakeMaterialColors(doc: Document): void {
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      const [r, g, b] = prim.getMaterial()?.getBaseColorFactor() ?? [1, 1, 1, 1];
      const colors = new Float32Array(pos.getCount() * 3);
      for (let i = 0; i < pos.getCount(); i++) colors.set([r, g, b], i * 3);
      const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
      const accessor = doc.createAccessor().setType('VEC3').setArray(colors).setBuffer(buffer);
      prim.setAttribute('COLOR_0', accessor);
    }
  }
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Prepares the Kenney 3D kits for the browser. Static models get their node transforms baked
 * in, their per-file colour map dropped (the game shares one texture per kit) and their vertex
 * data quantized (KHR_mesh_quantization, which three.js reads without a decoder). Animated
 * characters are copied as they are. Writes `models/catalog.json` with each model's bounds,
 * storeys and the buildings it suits.
 */
export async function buildCityModels(): Promise<void> {
  const io = new NodeIO().registerExtensions([KHRMeshQuantization]);
  const catalog: CityModelCatalog = { version: 1, kits: {}, models: [], characters: [] };
  for (const spec of KITS) {
    const { kit, dir } = spec;
    const vertexColors = 'vertexColors' in spec;
    const from = join(KENNEY_DIR, dir);
    const to = join(CLIENT_ASSETS_DIR, 'models', kit);
    mkdirSync(to, { recursive: true });
    if (vertexColors) {
      catalog.kits[kit] = {};
    } else {
      copyFileSync(join(from, 'Textures', 'colormap.png'), join(to, 'colormap.png'));
      catalog.kits[kit] = { texture: `assets/models/${kit}/colormap.png` };
    }

    for (const file of readdirSync(from)
      .filter((f) => f.endsWith('.glb'))
      .sort()) {
      const name = file.replace(/\.glb$/, '');
      const doc = await io.read(join(from, file));
      await doc.transform(flatten());
      bakeTransforms(doc);
      if (vertexColors) bakeMaterialColors(doc);
      const { min, max } = bounds(doc);
      for (const material of doc.getRoot().listMaterials()) material.setBaseColorTexture(null);
      for (const texture of doc.getRoot().listTextures()) texture.dispose();
      // Lambert shading needs no tangents.
      for (const mesh of doc.getRoot().listMeshes()) {
        for (const prim of mesh.listPrimitives()) prim.setAttribute('TANGENT', null);
      }
      // keepAttributes: UVs look unused once the texture is dropped, but the game needs them.
      // UVs stay float: quantizing them needs a texture transform, and the texture is shared.
      await doc.transform(
        dedup(),
        prune({ keepAttributes: true }),
        quantize({ pattern: /^(POSITION|NORMAL)$/, quantizePosition: 14, quantizeNormal: 10 }),
      );
      await io.write(join(to, file), doc);

      const size = [0, 1, 2].map((i) => round3((max[i] ?? 0) - (min[i] ?? 0)));
      catalog.models.push({
        id: `${kit}/${name}`,
        kit,
        file: `assets/models/${kit}/${file}`,
        size: [size[0] ?? 0, size[1] ?? 0, size[2] ?? 0],
        min: [round3(min[0] ?? 0), round3(min[1] ?? 0), round3(min[2] ?? 0)],
        ...classify(kit, name, size[1] ?? 0),
      });
    }
    console.info(`built models/${kit} (${catalog.models.filter((m) => m.kit === kit).length})`);
  }

  const from = join(KENNEY_DIR, CHARACTERS_DIR);
  const to = join(CLIENT_ASSETS_DIR, 'models', 'characters');
  mkdirSync(join(to, 'Textures'), { recursive: true });
  copyFileSync(join(from, 'Textures', 'colormap.png'), join(to, 'Textures', 'colormap.png'));
  for (const file of readdirSync(from)
    .filter((f) => f.endsWith('.glb'))
    .sort()) {
    copyFileSync(join(from, file), join(to, file));
    const id = file.replace(/\.glb$/, '');
    catalog.characters.push({
      id,
      file: `assets/models/characters/${file}`,
      gender: id.includes('female') ? 'female' : 'male',
    });
  }
  console.info(`copied models/characters (${catalog.characters.length})`);

  if (!existsSync(join(CLIENT_ASSETS_DIR, 'models'))) mkdirSync(join(CLIENT_ASSETS_DIR, 'models'));
  writeFileSync(
    join(CLIENT_ASSETS_DIR, 'models', 'catalog.json'),
    `${JSON.stringify(catalog, null, 1)}\n`,
  );
  console.info('wrote models/catalog.json');
}
