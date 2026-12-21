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
  skin: { color: [1024, 512] },
  eyes: { color: [512, 128] },
  brows: { color: [256, 128] },
  lashes: { color: [256, 128] },
  hair: { color: [1024, 512], normal: [512, 0] },
  suit: { color: [1024, 256], normal: [512, 0] },
  hoodie: { color: [512, 256], normal: [512, 0] },
  shoes: { color: [512, 128] },
};

/** Triangles kept on phones (a share of the desktop's), per piece. */
const PHONE_KEEP = { skin: 0.4, hair: 1, hairbase: 1, earbud: 1, hoodie: 0.3, suit: 0.4, shoes: 0.3, eyes: 0.35, brows: 1, lashes: 1 };

/**
 * On phones, pieces drawn alike are joined into one, on one texture (an atlas), so the traveller
 * costs no more draw calls than the old figure did: the clothes, the eyes, the shell under the
 * hair and the earbud as one (their roughness per vertex, in COLOR_0's red), the brows and lashes
 * as another. Tiles are [left, top, size] in the atlas (solid ones a plain color).
 */
const PHONE_JOIN = [
  {
    name: 'clothes',
    atlas: [512, 512],
    parts: [
      { mesh: 'suit', tile: [0, 0, 256], rough: 0.9 },
      { mesh: 'hoodie', tile: [256, 0, 256], rough: 0.92 },
      { mesh: 'shoes', tile: [0, 256, 128], rough: 0.75 },
      { mesh: 'eyes', tile: [128, 256, 128], rough: 0.16 },
      { mesh: 'hairbase', tile: [256, 256, 16], solid: '#17120f', rough: 0.85 },
      { mesh: 'earbud', tile: [272, 256, 16], solid: '#f2f2ee', rough: 0.32 },
    ],
  },
  {
    name: 'brows',
    atlas: [256, 128],
    parts: [
      { mesh: 'brows', tile: [0, 0, 128], rough: 0.7 },
      { mesh: 'lashes', tile: [128, 0, 128], rough: 0.7 },
    ],
  },
];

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
  // Where the eyes are (the middle of the eyeballs), for the finale's camera.
  const eyes = root.listMeshes().find((m) => m.getName() === 'eyes').listPrimitives()[0].getAttribute('POSITION');
  const eye = [0, 0, 0];
  for (let i = 0, e = [0, 0, 0]; i < eyes.getCount(); i++) eyes.getElement(i, e).forEach((v, k) => (eye[k] += v / eyes.getCount()));
  // Kept in the head bone's space (quantizing changes the meshes' space, not the bones').
  const skin = root.listSkins()[0];
  const head = skin.listJoints().findIndex((j) => j.getName() === 'head');
  const m = skin.getInverseBindMatrices().getElement(head, []);
  const inHead = [0, 1, 2].map((r) => m[r] * eye[0] + m[4 + r] * eye[1] + m[8 + r] * eye[2] + m[12 + r]);
  root.listScenes()[0].setExtras({ eyeInHead: inHead.map((v) => +v.toFixed(4)) });
  if (phone) {
    for (const mesh of root.listMeshes()) {
      const keep = PHONE_KEEP[mesh.getName()] ?? 0.4;
      if (keep >= 1) continue;
      for (const prim of mesh.listPrimitives()) await simplifyPrimitive(prim, keep);
    }
    for (const group of PHONE_JOIN) await joinPieces(doc, group);
    await doc.transform(prune());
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

/** Joins the pieces of `group` (see PHONE_JOIN) into one skinned mesh on one atlas texture. */
async function joinPieces(doc, group) {
  const root = doc.getRoot();
  const nodes = group.parts.map((p) => root.listNodes().find((n) => n.getMesh()?.getName() === p.mesh));
  const [first] = nodes;
  for (const n of nodes) {
    if (!n || n.getSkin() !== first.getSkin() || n.getMatrix().some((v, i) => Math.abs(v - first.getMatrix()[i]) > 1e-6)) throw new Error(`can't join ${group.name}`);
  }
  // The atlas.
  const [W, H] = group.atlas;
  const tiles = [];
  for (const [i, p] of group.parts.entries()) {
    const [x, y, size] = p.tile;
    const prim = nodes[i].getMesh().listPrimitives()[0];
    const tex = prim.getMaterial().getBaseColorTexture();
    const img = p.solid
      ? await sharp({ create: { width: size, height: size, channels: 4, background: p.solid } }).png().toBuffer()
      : await sharp(Buffer.from(tex.getImage())).ensureAlpha().resize(size, size, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer();
    tiles.push({ input: img, left: x, top: y });
  }
  const atlas = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }).composite(tiles).webp({ quality: 84, alphaQuality: 92, effort: 5 }).toBuffer();
  const texture = doc.createTexture(`${group.name}-color`).setImage(new Uint8Array(atlas)).setMimeType('image/webp');
  const material = doc.createMaterial(group.name).setBaseColorTexture(texture).setAlphaMode('MASK').setDoubleSided(true);
  // The vertices, one piece after another.
  const out = { POSITION: [], NORMAL: [], TEXCOORD_0: [], JOINTS_0: [], WEIGHTS_0: [], COLOR_0: [] };
  const indices = [];
  let base = 0;
  for (const [i, p] of group.parts.entries()) {
    const prim = nodes[i].getMesh().listPrimitives()[0];
    const [x, y, size] = p.tile;
    const count = prim.getAttribute('POSITION').getCount();
    const uv = prim.getAttribute('TEXCOORD_0');
    // (A texel in from the tile's edges, so neighbours don't bleed in.)
    const inset = 1 / size;
    for (let v = 0; v < count; v++) {
      for (const k of ['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0']) out[k].push(...prim.getAttribute(k).getElement(v, []));
      const [u, t] = uv && !p.solid ? uv.getElement(v, []) : [0.5, 0.5];
      const cu = Math.min(Math.max(u, inset), 1 - inset);
      const cv = Math.min(Math.max(t, inset), 1 - inset);
      out.TEXCOORD_0.push((x + cu * size) / W, (y + cv * size) / H);
      out.COLOR_0.push(p.rough, 0, 0, 1);
    }
    for (const j of prim.getIndices().getArray()) indices.push(j + base);
    base += count;
  }
  const buffer = root.listBuffers()[0];
  const accessor = (k, type, Arr) => doc.createAccessor().setType(type).setArray(new Arr(out[k])).setBuffer(buffer);
  const prim = doc
    .createPrimitive()
    .setMaterial(material)
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(base < 65535 ? new Uint16Array(indices) : new Uint32Array(indices)).setBuffer(buffer))
    .setAttribute('POSITION', accessor('POSITION', 'VEC3', Float32Array))
    .setAttribute('NORMAL', accessor('NORMAL', 'VEC3', Float32Array))
    .setAttribute('TEXCOORD_0', accessor('TEXCOORD_0', 'VEC2', Float32Array))
    .setAttribute('JOINTS_0', accessor('JOINTS_0', 'VEC4', Uint16Array))
    .setAttribute('WEIGHTS_0', accessor('WEIGHTS_0', 'VEC4', Float32Array))
    .setAttribute('COLOR_0', accessor('COLOR_0', 'VEC4', Float32Array));
  first.setMesh(doc.createMesh(group.name).addPrimitive(prim)).setName(group.name);
  for (const n of nodes.slice(1)) n.dispose();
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
