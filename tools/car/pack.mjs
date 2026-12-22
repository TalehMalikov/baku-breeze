/*
 * Packs the player's car for the web from the Ferrari 458 Italia by vicent091036 (CC BY 4.0), as
 * distributed in the three.js examples (examples/models/gltf/ferrari.glb):
 *
 *   node tools/car/pack.mjs ferrari.glb public/data/car
 *
 * (needs @gltf-transform/core, @gltf-transform/extensions, draco3dgltf and meshoptimizer, none of them in this project's
 * dependencies: run it from a folder that has them.) It bakes the parts into the car's frame (forward
 * -Z, up +Y, the origin on the ground in the middle of the body), merges them by surface into a few
 * meshes (colors baked into vertices where one mesh holds several), thins out triangles too small to
 * see, and writes ferrari.glb (computers) and ferrari-low.glb (phones), meshopt-compressed.
 */
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';

const [src, out] = process.argv.slice(2);
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});
const doc = await io.read(src);

/** The body's middle lies this far behind the file's origin (m): moved to the origin. */
const SHIFT_Z = 0.006;

/** Which merged mesh each part goes into, its color (linear) and roughness... the materials themselves are made in code. */
const BODY = {
  body: ['paint'],
  glass: ['glass'],
  plastic_gray: ['plastic', [0.02, 0.02, 0.021]],
  grills: ['plastic', [0.008, 0.008, 0.008]],
  wipers: ['plastic', [0.01, 0.01, 0.01]],
  yellow_trim: ['plastic', [0.85, 0.55, 0.01]],
  metal: ['metal', [0.42, 0.42, 0.43]],
  chrome: ['metal', [0.7, 0.71, 0.72]],
  lights_red: ['tail'],
  brakes: ['brake'],
  lights: ['lamp'],
  leds: ['led'],
  leather: ['interior', [0.022, 0.021, 0.022]],
  trim: ['interior', [0.16, 0.022, 0.016]],
  carpet: ['interior', [0.018, 0.018, 0.019]],
  interior_light: ['interior', [0.018, 0.018, 0.018]],
  interior_dark: ['interior', [0.04, 0.04, 0.042]],
  'carbon_fibre_trim': ['interior', [0.012, 0.012, 0.013]],
  'carbon fibre': ['interior', [0.012, 0.012, 0.013]],
  blue: ['interior', [0.05, 0.3, 0.7]],
};
const WHEEL = {
  wheel: ['rim', [0.36, 0.365, 0.375]],
  rim: ['rim', [0.55, 0.555, 0.565]],
  brake: ['rim', [0.3, 0.29, 0.28]],
  tire: ['tire', [0.012, 0.012, 0.0125]],
  nuts: ['tire', [0.02, 0.02, 0.02]],
  centre: ['tire', [0.85, 0.55, 0.01]],
};
const STEER = {
  steering_carbon: ['steer', [0.012, 0.012, 0.013]],
  steering_centre: ['steer', [0.85, 0.55, 0.01]],
  steering_column: ['steer', [0.018, 0.018, 0.018]],
  steering_leather: ['steer', [0.02, 0.019, 0.02]],
  steering_metal: ['steer', [0.35, 0.35, 0.36]],
  steering_red_lights: ['steer', [0.5, 0.01, 0.01]],
  steering_trim: ['steer', [0.16, 0.022, 0.016]],
};

/** Seen up close and shiny, or thin sheets: on computers thinned out only where nothing at all is lost. */
const SMOOTH = new Set(['paint', 'glass', 'plastic', 'interior']);

/** Per file: the largest error allowed (m) and the share of triangles aimed at, by merged mesh. */
const LEVELS = {
  'ferrari.glb': {
    bend: 0.003,
    paint: [0.0006, 0.5], glass: [0.0005, 1], plastic: [0.0012, 0.4], metal: [0.0012, 0.35], tail: [0.0012, 0.35], brake: [0.001, 0.3],
    lamp: [0.0005, 1], led: [0.0005, 1], interior: [0.0015, 0.35], rim: [0.0008, 0.5], tire: [0.0006, 0.9], steer: [0.001, 0.4],
  },
  'ferrari-low.glb': {
    bend: 0.012,
    paint: [0.006, 0.13], glass: [0.004, 0.2], plastic: [0.008, 0.12], metal: [0.008, 0.08], tail: [0.008, 0.06], brake: [0.008, 0.05],
    lamp: [0.003, 0.5], led: [0.003, 0.4], interior: [0.02, 0.05], rim: [0.005, 0.12], tire: [0.004, 0.4], steer: [0.006, 0.12],
  },
};

/** Joins vertices at the same spot that face (nearly) the same way: the file splits them where its textures were cut. */
function weld(b, cos) {
  const at = new Map();
  const to = new Uint32Array(b.pos.length / 3);
  const out = { pos: [], nrm: [], col: [], idx: [] };
  for (let i = 0; i < to.length; i++) {
    const [x, y, z] = b.pos.slice(i * 3, i * 3 + 3);
    const [a, c, d] = b.nrm.slice(i * 3, i * 3 + 3);
    const key = `${Math.round(x * 2e4)},${Math.round(y * 2e4)},${Math.round(z * 2e4)},${b.col[i * 3] ?? 0}`;
    let list = at.get(key);
    if (!list) at.set(key, (list = []));
    let j = list.find((k) => out.nrm[k * 3] * a + out.nrm[k * 3 + 1] * c + out.nrm[k * 3 + 2] * d > cos);
    if (j === undefined) {
      j = out.pos.length / 3;
      list.push(j);
      out.pos.push(x, y, z);
      out.nrm.push(a, c, d);
      if (b.col.length) out.col.push(b.col[i * 3], b.col[i * 3 + 1], b.col[i * 3 + 2]);
    }
    to[i] = j;
  }
  for (let i = 0; i < b.idx.length; i += 3) {
    const [p, q, r] = [to[b.idx[i]], to[b.idx[i + 1]], to[b.idx[i + 2]]];
    if (p !== q && q !== r && p !== r) out.idx.push(p, q, r);
  }
  return out;
}

/**
 * The body's sheets have an inside lying right on the outside, and thinning them out can give a triangle the
 * other side's vertex: takes, for each corner facing away from its triangle, the vertex at that spot that faces with it.
 */
function faceRight(idx, b) {
  const at = new Map();
  const key = (i) => `${Math.round(b.pos[i * 3] * 2e4)},${Math.round(b.pos[i * 3 + 1] * 2e4)},${Math.round(b.pos[i * 3 + 2] * 2e4)}`;
  for (let i = 0; i < b.pos.length / 3; i++) {
    const k = key(i);
    if (at.has(k)) at.get(k).push(i);
    else at.set(k, [i]);
  }
  let fixed = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [p, q, r] = [0, 1, 2].map((k) => b.pos.slice(idx[t + k] * 3, idx[t + k] * 3 + 3));
    const [u, v] = [q, r].map((e) => [e[0] - p[0], e[1] - p[1], e[2] - p[2]]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    const facing = (i) => (b.nrm[i * 3] * n[0] + b.nrm[i * 3 + 1] * n[1] + b.nrm[i * 3 + 2] * n[2]) / l;
    for (let k = 0; k < 3; k++) {
      if (facing(idx[t + k]) > 0.3) continue;
      const best = at.get(key(idx[t + k])).reduce((a, i) => (facing(i) > facing(a) ? i : a), idx[t + k]);
      if (best !== idx[t + k]) fixed++;
      idx[t + k] = best;
    }
  }
  return fixed;
}

const node = (name) => doc.getRoot().listNodes().find((n) => n.getName() === name);
const mul = (m, [x, y, z], w) => [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r] * w);

/** Adds a node's mesh to the bucket its part belongs to, moved by its world matrix less `origin`. */
function gather(into, n, table, origin) {
  const name = n.getName();
  const key = table[name] ? name : Object.keys(table).find((k) => name.startsWith(`${k}_`));
  if (!key) throw new Error(`No surface for ${name}`);
  const [bucket, color] = table[key];
  const b = (into[bucket] ??= { pos: [], nrm: [], col: [], idx: [] });
  const m = n.getWorldMatrix();
  for (const prim of n.getMesh().listPrimitives()) {
    const base = b.pos.length / 3;
    const [P, N, I] = [prim.getAttribute('POSITION'), prim.getAttribute('NORMAL'), prim.getIndices()];
    const v = [];
    for (let i = 0; i < P.getCount(); i++) {
      const p = mul(m, P.getElement(i, v), 1);
      b.pos.push(p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]);
      const q = mul(m, N.getElement(i, v), 0);
      const l = Math.hypot(...q) || 1;
      b.nrm.push(q[0] / l, q[1] / l, q[2] / l);
      if (color) b.col.push(...color);
    }
    for (let i = 0; i < I.getCount(); i++) b.idx.push(base + I.getScalar(i));
  }
}

const parts = {}; // merged mesh name -> buckets
const origin = [0, 0, SHIFT_Z];
parts.body = {};
for (const c of node('main').listChildren()) gather(parts.body, c, BODY, origin);
const hubs = {};
for (const w of ['fl', 'fr', 'rl', 'rr']) {
  const t = node(`wheel_${w}`).getWorldTranslation();
  hubs[w] = [t[0], t[1], t[2] - SHIFT_Z];
}
// The left wheels are the right ones turned round.
for (const w of ['fr', 'rr']) {
  parts[`wheel-${w[0]}`] = {};
  for (const c of node(`wheel_${w}`).listChildren()) gather(parts[`wheel-${w[0]}`], c, WHEEL, node(`wheel_${w}`).getWorldTranslation());
}
// The steering wheel turns about its column: its frame is the node's, kept as a rotation.
const sw = node('steering_wheel');
parts.steering = {};
gatherSteering();
function gatherSteering() {
  const inv = sw.getWorldMatrix();
  for (const c of sw.listChildren()) {
    gather(parts.steering, c, STEER, [0, 0, 0]);
  }
  // Into the wheel's own frame (the inverse of a rigid matrix).
  const b = parts.steering.steer;
  const back = (a, i, w) => {
    const d = [a[i] - (w ? inv[12] : 0), a[i + 1] - (w ? inv[13] : 0), a[i + 2] - (w ? inv[14] : 0)];
    for (let r = 0; r < 3; r++) a[i + r] = inv[r * 4] * d[0] + inv[r * 4 + 1] * d[1] + inv[r * 4 + 2] * d[2];
  };
  for (let i = 0; i < b.pos.length; i += 3) {
    back(b.pos, i, 1);
    back(b.nrm, i, 0);
  }
}

for (const [file, level] of Object.entries(LEVELS)) {
  const low = file.includes('low');
  const o = new Document();
  o.createExtension(KHRMeshQuantization).setRequired(true);
  o.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const buffer = o.createBuffer();
  const scene = o.createScene('ferrari');
  let total = 0;
  for (const [name, buckets] of Object.entries(parts)) {
    const group = o.createNode(name);
    if (name === 'steering') group.setTranslation([sw.getWorldTranslation()[0], sw.getWorldTranslation()[1], sw.getWorldTranslation()[2] - SHIFT_Z]).setRotation(sw.getWorldRotation());
    scene.addChild(group);
    for (const [bucket, raw] of Object.entries(buckets)) {
      const b = weld(raw, low ? 0.8 : 0.97);
      const pos = new Float32Array(b.pos);
      const nrm = new Float32Array(b.nrm);
      const col = b.col.length ? new Float32Array(b.col) : null;
      const [error, share] = level[bucket];
      const scale = MeshoptSimplifier.getScale(pos, 3);
      const attrs = new Float32Array((pos.length / 3) * (col ? 6 : 3));
      const stride = col ? 6 : 3;
      for (let i = 0; i < pos.length / 3; i++) {
        attrs.set(nrm.subarray(i * 3, i * 3 + 3), i * stride);
        if (col) attrs.set(col.subarray(i * 3, i * 3 + 3), i * stride + 3);
      }
      // A normal turned right over counts as `bend` meters of error.
      const w = level.bend / scale;
      const weights = col ? [w, w, w, w, w, w] : [w, w, w];
      const flags = low ? ['Prune', 'Permissive'] : SMOOTH.has(bucket) ? [] : ['Permissive'];
      const target = Math.floor((b.idx.length * share) / 3) * 3;
      const [idx] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(b.idx), pos, 3, attrs, stride, weights, null, target, error / scale, flags);
      const fixed = faceRight(idx, b);
      const [remap, unique] = MeshoptEncoder.reorderMesh(idx, true, true);
      // 16-bit positions; the node's scale takes them back to meters (car loader: floats again).
      let reach = 0;
      for (const v of pos) reach = Math.max(reach, Math.abs(v));
      const P = new Int16Array(unique * 3);
      const N = new Int8Array(unique * 3);
      const C = col ? new Uint8Array(unique * 3) : null;
      for (let i = 0; i < remap.length; i++) {
        const t = remap[i];
        if (t === 0xffffffff) continue;
        for (let k = 0; k < 3; k++) {
          P[t * 3 + k] = Math.round((pos[i * 3 + k] / reach) * 32767);
          N[t * 3 + k] = Math.round(nrm[i * 3 + k] * 127);
          if (C) C[t * 3 + k] = Math.round(Math.sqrt(col[i * 3 + k]) * 255); // square root, so darks keep their steps (squared again on load)
        }
      }
      const prim = o.createPrimitive()
        .setAttribute('POSITION', o.createAccessor().setType('VEC3').setArray(P).setNormalized(true).setBuffer(buffer))
        .setAttribute('NORMAL', o.createAccessor().setType('VEC3').setArray(N).setNormalized(true).setBuffer(buffer))
        .setIndices(o.createAccessor().setType('SCALAR').setArray(unique < 65536 ? new Uint16Array(idx) : idx).setBuffer(buffer));
      if (C) prim.setAttribute('COLOR_0', o.createAccessor().setType('VEC3').setArray(C).setNormalized(true).setBuffer(buffer));
      group.addChild(o.createNode(`${name}_${bucket}`).setScale([reach, reach, reach]).setMesh(o.createMesh(`${name}_${bucket}`).addPrimitive(prim)));
      total += idx.length / 3;
      console.log(file, name, bucket, b.idx.length / 3, '->', idx.length / 3, 'tris,', unique, 'verts,', fixed, 'corners turned');
    }
  }
  o.getRoot().getAsset().copyright = 'Ferrari 458 Italia by vicent091036 (Sketchfab), CC BY 4.0, via the three.js examples; merged and simplified for Baku Breeze';
  o.getRoot().setExtras({ hubs });
  await io.write(`${out}/${file}`, o);
  console.log(file, Math.round(total), 'triangles');
}
console.log(JSON.stringify(hubs));
