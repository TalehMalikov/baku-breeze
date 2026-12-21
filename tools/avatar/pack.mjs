// The intro traveller's GLBs, compressed for the web: node tools/avatar/pack.mjs <work folder>
//
// Reads <work>/traveller-raw.glb (written by build_avatar.py in Blender) and writes
// public/intro/traveller.glb (desktop) and public/intro/traveller-low.glb (phones:
// simplified, smaller textures). Geometry is quantized and meshopt-compressed,
// textures are re-encoded as WebP at the sizes below.
//
// Setup, once (nothing of this is committed):
// - Blender 5.1, with MPFB 2.0.18 from https://extensions.blender.org/add-ons/mpfb/ installed
//   into a folder of its own: set BLENDER_USER_RESOURCES=<folder>, then
//   blender --command extension install-file -r user_default -e add-on-mpfb-v2.0.18.zip
// - The MakeHuman asset packs (https://static.makehumancommunity.org/assets/assetpacks.html),
//   unzipped into <folder>/extensions/.user/user_default/mpfb/data/: makehuman_system_assets
//   (CC0), and from shirts02 (CC-BY) the folder clothes/elvs_hooded_sweat_jacket1.
// - Then: blender -b --python tools/avatar/build_avatar.py -- --out <work>
//         node tools/avatar/pack.mjs <work>
import { writeFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization, KHRTextureTransform } from '@gltf-transform/extensions';
import { dedup, prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const WORK = resolve(process.argv[2] ?? 'tools/avatar/out');
const OUT = resolve(import.meta.dirname, '../../public/intro');

/** Longest texture side per material (and per map: base color, normal), desktop and phone. 0 drops the map. */
const SIZES = {
  skin: { color: [2048, 1024] },
  eyes: { color: [512, 256] },
  brows: { color: [256, 128] },
  lashes: { color: [256, 128] },
  hair: { color: [1024, 512], normal: [512, 0] },
  suit: { color: [1024, 512], normal: [1024, 0] },
  hoodie: { color: [1024, 512], normal: [1024, 0] },
  shoes: { color: [512, 256] },
};

/** Triangles kept on phones (a share of the desktop's), per piece. */
const PHONE_KEEP = { skin: 0.4, hair: 1, hairbase: 1, earbud: 1, hoodie: 0.3, suit: 0.4, shoes: 0.3, eyes: 0.35, brows: 1, lashes: 1 };

const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization, EXTTextureWebP, KHRTextureTransform])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptEncoder });

/** The T-shirt's printed logos (front and back) blurred into the plain white cotton around them. */
async function plainTee(png) {
  const img = sharp(png);
  const { width: w, height: h } = await img.metadata();
  const teeH = Math.round(h * 0.47);
  const tee = await sharp(png).extract({ left: 0, top: 0, width: w, height: teeH }).blur(28).toBuffer();
  return sharp(png).composite([{ input: tee, left: 0, top: 0 }]).png().toBuffer();
}

/** Runs `fn(r, g, b, v)` (sRGB 0..255; v is the row, 0 at the top) over every pixel; it returns the new color or nothing. */
async function eachPixel(png, fn) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0, n = info.width * info.height; i < n; i++) {
    const c = fn(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], Math.floor(i / info.width) / info.height);
    if (c) for (let k = 0; k < 3; k++) data[i * 4 + k] = Math.max(0, Math.min(255, Math.round(c[k])));
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * The clothes in the owner's colors (the assets' own textures, recolored): the hoodie a black cotton
 * knit (it comes near-black navy, too dark for its weave to show), the jeans a dark indigo wash (they
 * come stonewashed light blue), the sneakers white without their green trim, the eyes dark brown.
 * Each keeps its texture's own light and shade.
 */
const RECOLOR = {
  hoodie: (r, g, b) => {
    const l = luma(r, g, b);
    if (l > 120) return null; // (unused parts of the atlas)
    const k = Math.max(0.45, Math.min(1.5, 0.8 + (0.25 * (l - 2.2)) / 6.8));
    return [40 * k, 40 * k, 44 * k];
  },
  suit: (r, g, b, v) => {
    if (v < 0.47 || b < r + 12) return null; // (the tee above, and the leather patch and seams)
    const k = Math.pow(luma(r, g, b) / 95.5, 0.7);
    return [38 * k, 44 * k, 58 * k];
  },
  shoes: (r, g, b) => {
    const green = smooth(8, 25, g - Math.max(r, b));
    if (!green) return null;
    const l = luma(r, g, b) * 1.15;
    return [r + (l - r) * green, g + (l - g) * green, b + (l - b) * green];
  },
  eyes: (r, g, b) => {
    const iris = smooth(20, 45, r - g);
    if (!iris) return null;
    const k = Math.pow(luma(r, g, b) / 24.6, 0.9);
    return [r + (50 * k - r) * iris, g + (30 * k - g) * iris, b + (19 * k - b) * iris];
  },
};

async function encode(png, size, { alpha }) {
  const meta = await sharp(png).metadata();
  const k = Math.min(1, size / Math.max(meta.width, meta.height));
  let img = sharp(png).resize(Math.round(meta.width * k), Math.round(meta.height * k), { kernel: 'lanczos3' });
  if (!alpha) img = img.removeAlpha();
  return new Uint8Array(await img.webp({ quality: 84, alphaQuality: 92, effort: 5 }).toBuffer());
}

async function pack(phone) {
  const doc = await io.read(join(WORK, phone ? 'traveller-low-raw.glb' : 'traveller-raw.glb'));
  const root = doc.getRoot();
  const tier = phone ? 1 : 0;
  // Textures: per material and map, resized and re-encoded (a texture shared by two maps is encoded once per use).
  for (const mat of root.listMaterials()) {
    const sizes = SIZES[mat.getName()] ?? { color: [512, 256] };
    const maps = [
      ['color', mat.getBaseColorTexture(), (t) => mat.setBaseColorTexture(t)],
      ['normal', mat.getNormalTexture(), (t) => mat.setNormalTexture(t)],
    ];
    for (const [kind, tex, set] of maps) {
      if (!tex) continue;
      const size = (sizes[kind] ?? [0, 0])[tier];
      if (!size) {
        set(null);
        continue;
      }
      let png = Buffer.from(tex.getImage());
      if (mat.getName() === 'suit' && kind === 'color') png = await plainTee(png);
      if (kind === 'color' && RECOLOR[mat.getName()]) png = await eachPixel(png, RECOLOR[mat.getName()]);
      const alpha = kind === 'color' && ['hair', 'brows', 'lashes', 'eyes'].includes(mat.getName());
      const t = doc.createTexture(`${mat.getName()}-${kind}`).setImage(await encode(png, size, { alpha })).setMimeType('image/webp');
      set(t);
    }
    // The intro makes its own materials from these: no occlusion, emission or roughness maps needed.
    mat.setOcclusionTexture(null).setEmissiveTexture(null).setMetallicRoughnessTexture(null);
  }
  // (Materials are left alone: the intro tells the pieces apart by their materials' names.)
  await doc.transform(prune(), dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE] }), weld());
  if (phone) {
    for (const mesh of root.listMeshes()) {
      const keep = PHONE_KEEP[mesh.getName()] ?? 0.4;
      if (keep >= 1) continue;
      for (const prim of mesh.listPrimitives()) await simplifyPrimitive(prim, keep);
    }
  }
  await doc.transform(
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12, quantizeWeight: 8 }),
    prune(),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const file = join(OUT, phone ? 'traveller-low.glb' : 'traveller.glb');
  writeFileSync(file, await io.writeBinary(doc));
  let tris = 0;
  for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
  console.log(`${file}: ${(statSync(file).size / 1024).toFixed(0)} KB, ${Math.round(tris)} triangles`);
}

/** Simplifies one primitive to about `keep` of its triangles (meshoptimizer, keeping UV seams and borders). */
async function simplifyPrimitive(prim, keep) {
  await MeshoptSimplifier.ready;
  const pos = prim.getAttribute('POSITION');
  const idx = prim.getIndices();
  const positions = new Float32Array(pos.getCount() * 3);
  for (let i = 0, e = [0, 0, 0]; i < pos.getCount(); i++) positions.set(pos.getElement(i, e), i * 3);
  const indices = new Uint32Array(idx.getArray());
  const target = Math.floor((indices.length * keep) / 3) * 3;
  const [out] = MeshoptSimplifier.simplify(indices, positions, 3, target, 0.02, ['LockBorder']);
  const Arr = pos.getCount() < 65535 ? Uint16Array : Uint32Array;
  idx.setArray(new Arr(out));
}

await MeshoptEncoder.ready;
await pack(false);
await pack(true);
