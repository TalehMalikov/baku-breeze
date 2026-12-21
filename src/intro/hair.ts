import { BufferGeometry, Color, Float32BufferAttribute, MathUtils, MeshStandardMaterial, Vector3, type Camera, type Object3D } from 'three';
import { patchMaterial } from '../render/patches';
import { HEAD, LIMB, REGION, headPoint } from '../world/peopleBody';
import { PARS } from '../world/peopleShading';

/*
 * The traveller's hair: thick, wavy and full, built in code. A smooth mass
 * stands off the scalp (the volume on top and at the sides), and a few
 * hundred flat, tapering locks grow out of it, overlapping like shingles:
 * they follow the hair's fall (away from the crown, over the forehead from a
 * loose parting, down over the tops of the ears and to the nape), wave as
 * they go and flick or curl at the ends. The people's own pose code
 * (peopleShading.ts) turns it with the head, so it sits on the body exactly
 * as the face does.
 *
 * Shading (hairMaterial): near black, lit mostly by its highlights, as black
 * hair is: strand highlights along the locks (Kajiya-Kay, two lobes) and rims
 * round the outline of the whole mass, warm from the sconce and the table
 * lamp, cool from the window, so it reads against the dark compartment.
 *
 * Model space of the people (peopleBody.ts): about 1.75 m tall, facing -Z,
 * +X to the person's right, the head's ellipsoid centered at y = HEAD.y.
 */

export interface HairLook {
  color: string;
  /** Locks over the scalp. */
  locks: number;
  /** Sides round each lock, and meters per ring along it (coarser on phones). */
  sides: number;
  step: number;
  /** How far the hair stands off the scalp on top and at the sides (m). */
  volume: { top: number; side: number };
  /** Where the hair ends (model heights, m): over the forehead, over the ears (covering their tops), at the jaw behind them, at the nape. */
  ends: { fringe: number; ear: number; jaw: number; nape: number };
  /** The loose parting's x (m, + to the right). */
  part: number;
  /** Wave amplitude and wavelength (m); the radius of the curls at the ends (m). */
  wave: number;
  waveLength: number;
  curl: number;
  seed: number;
}

const C = new Vector3(0, HEAD.y, 0);
const RX = HEAD.rx;
const RY = HEAD.ry;
const RZ = HEAD.rz;
/** Below this the hair no longer follows the skull in: it hangs. */
const YH = HEAD.y;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The people's hairline (peopleShading.ts pHairline, for a man): an elevation for each bearing (0 the front). */
function hairline(az: number): number {
  const a = Math.abs(az);
  return lerp(0.6, -0.56, smooth(0.35, 2.9, a)) + 0.24 * Math.exp(-(((a - 1.62) / 0.33) ** 2)) + 0.06 * Math.exp(-(((a - 0.75) / 0.25) ** 2));
}
/** How far the people's shader raises the scalp under painted short hair (a man's). */
function raise(e: number, az: number): number {
  return (0.0035 + 0.0125 * smooth(0.35, 0.95, e)) * smooth(-0.04, 0.3, e - hairline(az));
}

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

/** Bearing of a point round the head (0 the front, + toward the right), in the head's own proportions. */
const bearing = (p: Vector3) => Math.atan2(p.x / RX, -p.z / RZ);

const tmpD = new Vector3();

/** Locks passing the ears stand off far enough to cover their tops. */
function earClear(az: number, y: number): number {
  const a = Math.abs(az);
  return 0.019 * smooth(1.05, 1.3, a) * smooth(2.25, 2.0, a) * smooth(1.585, 1.61, y) * smooth(1.7, 1.675, y);
}

/**
 * The hair's surface `h` meters off the scalp under p: out along the skull above the ears' middle,
 * hanging (and tucking in a little toward the nape) below. Writes the point and the outward normal.
 */
function project(p: Vector3, h: number, outP: Vector3, outN: Vector3): void {
  if (p.y >= YH) {
    const d = tmpD.set(p.x / RX, (p.y - C.y) / RY, p.z / RZ).normalize();
    const az = Math.atan2(d.x, -d.z);
    const s = headPoint(d);
    outN.set(d.x / RX, d.y / RY, d.z / RZ).normalize();
    outP.copy(s).addScaledVector(outN, raise(d.y, az) + Math.max(h, earClear(az, p.y)));
    return;
  }
  const az = bearing(p);
  const d = tmpD.set(Math.sin(az), 0, -Math.cos(az));
  const s = headPoint(d);
  const r0 = Math.hypot(s.x, s.z);
  // The back tucks in toward the nape; the sides fall nearly straight.
  const tuck = lerp(0.12, 0.45, smooth(1.7, 2.8, Math.abs(az)));
  const r = Math.max(r0 - tuck * (YH - p.y), 0.072);
  outN.set(s.x / (RX * RX), 0, s.z / (RZ * RZ)).normalize();
  outP.set((s.x * r) / r0, p.y, (s.z * r) / r0).addScaledVector(outN, raise(0, az) + Math.max(h, earClear(az, p.y)));
}

/** How far the hair stands off the scalp here: full on top, less at the sides, tapering as it hangs, close over the forehead. */
function volume(p: Vector3, look: HairLook): number {
  const az = bearing(p);
  const e = Math.max(-1, Math.min(1, (p.y - C.y) / RY));
  let v = lerp(look.volume.side, look.volume.top, smooth(0.2, 0.85, e));
  if (p.y < YH) v *= 1 - 0.4 * smooth(0, 0.09, YH - p.y);
  // Over the forehead, below the hairline, the fringe lies closer.
  const face = smooth(1.05, 0.7, Math.abs(az)) * smooth(hairline(az) + 0.05, hairline(az) - 0.12, e);
  return lerp(v, 0.011, face);
}

/** Where a lock ends at this bearing (a model height). */
function endHeight(az: number, look: HairLook): number {
  const a = Math.abs(az);
  const { fringe, ear, jaw, nape } = look.ends;
  if (a < 0.8) return fringe;
  if (a < 1.3) return lerp(fringe, ear, smooth(0.8, 1.3, a));
  if (a < 1.85) return ear;
  if (a < 2.5) return lerp(ear, jaw, smooth(1.85, 2.3, a));
  return lerp(jaw, nape, smooth(2.5, 2.9, a));
}

interface Strip {
  points: Vector3[];
  /** The lock's own frame (out from the head) along it. */
  normals: Vector3[];
  /** The mass's outward normal along it, for the rims and the highlights' shift (held through the curl at the end). */
  macros: Vector3[];
  heights: number[];
  width: number;
  thick: number;
  seed: number;
  /** A few fine strands over the locks (fewer sides). */
  wisp: boolean;
}

/** Grows one lock (or a fine wisp over the locks) from a root direction on the scalp. */
function grow(root: Vector3, look: HairLook, rand: () => number, whorl: Vector3, wisp: boolean): Strip {
  const ds = look.step;
  // Locks from the front of the head fall over the forehead and the temples: their ends turn under rather than
  // curling into hoops (a hoop there stood off the head against the window, see-through and catching the light).
  const front = smooth(1.15, 0.6, Math.abs(Math.atan2(root.x, -root.z))) * smooth(-0.2, 0.25, root.y);
  // (So do those from the crown: a flick there stood up off the top of the head.)
  const tame = Math.max(front, smooth(0.72, 0.88, root.y));
  const layer = wisp ? lerp(0.97, 1.07, rand()) : lerp(0.86, 1.1, rand());
  const h0 = 0.0015;
  const length = wisp ? lerp(0.05, 0.11, rand()) : lerp(0.08, 0.19, rand());
  const big = rand() < (wisp ? 0.06 : 0.2) * (1 - tame);
  const flickR = big ? look.curl * lerp(1.0, 1.4, rand()) : look.curl * lerp(1.6, 2.6, rand());
  const flickTotal = big ? lerp(2.0, 3.2, rand()) : lerp(0.6, 1.5, rand()) * (1 - 0.45 * tame);
  const out = rand() < 0.75 - 0.55 * tame;
  const beta = (rand() - 0.5) * (wisp ? 1.3 : 1.4);
  const jitterEnd = (rand() - 0.5) * 0.014;

  const p = new Vector3();
  const n = new Vector3();
  project(new Vector3().copy(root).multiply(new Vector3(RX, RY, RZ)).add(C), h0, p, n);
  const v = new Vector3();
  const tgt = new Vector3();
  const g = new Vector3();
  const axis = new Vector3();
  const b = new Vector3();
  const flow = (pos: Vector3, nrm: Vector3, s: number, into: Vector3) => {
    // Away from the crown's whorl, along the scalp; gravity takes over with length; the parting sends the fringe aside.
    into.copy(pos).sub(whorl);
    into.addScaledVector(nrm, -into.dot(nrm));
    if (into.lengthSq() < 1e-10) into.set(0, 0, -1);
    // Behind the crown the hair simply falls (no parting down the back).
    into.normalize().multiplyScalar(lerp(1, 0.2, smooth(whorl.z - 0.015, whorl.z + 0.035, pos.z)));
    g.set(0, -1, 0).addScaledVector(nrm, nrm.y);
    if (g.lengthSq() > 1e-8) into.addScaledVector(g.normalize(), 0.22 + 2.6 * (s / 0.08) ** 2);
    const side = Math.sign(pos.x - look.part);
    into.x += side * (0.55 * smooth(0.02, -0.07, pos.z) * smooth(1.7, 1.75, pos.y) + 0.5 * smooth(-0.05, -0.08, pos.z) * smooth(1.655, 1.68, pos.y) * smooth(1.74, 1.72, pos.y));
    into.addScaledVector(nrm, -into.dot(nrm));
    return into.normalize();
  };
  flow(p, n, 0, v);
  const heightAt = (s: number, at: Vector3) => h0 + (volume(at, look) * layer - h0) * smooth(0, 0.06, s);

  const points: Vector3[] = [];
  const normals: Vector3[] = [];
  const macros: Vector3[] = [];
  const heights: number[] = [];
  const held = new Vector3();
  let s = 0;
  let flicking = false;
  let flicked = 0;
  // Set where the end starts to flick: on top of the head it turns in, small (out there it stood up off the outline).
  let flickEnd = flickTotal;
  let flickOut = out;
  const prev = new Vector3();
  const q = new Vector3();
  const qn = new Vector3();
  for (let i = 0; i < 90; i++) {
    points.push(p.clone());
    normals.push(n.clone());
    if (!flicking) held.copy(n);
    macros.push(held.clone());
    heights.push(flicking ? heights[heights.length - 1] : heightAt(s, p));
    if (flicking && flicked >= flickEnd) break;
    if (!flicking) {
      flow(p, n, s, tgt);
      v.lerp(tgt, 0.3).normalize();
      if (p.y < endHeight(bearing(p), look) + jitterEnd + flickR * 0.7 || s > length) {
        flicking = true;
        const high = smooth(HEAD.y + 0.035, HEAD.y + 0.075, p.y);
        flickEnd = flickTotal * (1 - 0.65 * high);
        flickOut = out && high < 0.5;
      }
    }
    if (flicking) {
      // The end flicks out from the head (or turns aside), curling right round on some.
      b.crossVectors(v, n).normalize();
      axis.copy(b).multiplyScalar(Math.cos(beta) * (flickOut ? 1 : -1)).addScaledVector(n, Math.sin(beta)).normalize();
      const w = (ds / flickR) * (1 + 0.5 * (flicked / flickEnd));
      v.applyAxisAngle(axis, w).normalize();
      flicked += w;
    }
    prev.copy(p);
    p.addScaledVector(v, ds);
    s += ds;
    if (!flicking) {
      project(p, heightAt(s, p), p, n);
    } else {
      // Free of the surface, but never into the head.
      project(p, 0.004, q, qn);
      if (tgt.subVectors(p, q).dot(qn) < 0) p.copy(q);
      n.addScaledVector(v, -n.dot(v)).normalize();
    }
    v.subVectors(p, prev).normalize();
  }

  // Waves along the lock, in and out more than side to side (a quarter turn apart), growing from the root.
  const phase = rand() * Math.PI * 2;
  const amp = look.wave * lerp(0.6, 1.3, rand()) * (wisp ? 1.4 : 1);
  const lambda = look.waveLength * lerp(0.8, 1.3, rand());
  const dir = new Vector3();
  const waved = points.map((pt, i) => {
    const sAt = i * ds;
    const k = amp * smooth(0.015, 0.06, sAt);
    const a = (sAt / lambda) * Math.PI * 2 + phase;
    dir.subVectors(points[Math.min(i + 1, points.length - 1)], points[Math.max(i - 1, 0)]).normalize();
    b.crossVectors(dir, normals[i]).normalize();
    return pt.clone().addScaledVector(b, Math.sin(a) * k * 0.55).addScaledVector(normals[i], Math.cos(a) * k);
  });
  const width = wisp ? lerp(0.0035, 0.006, rand()) : lerp(0.016, 0.026, rand());
  return { points: waved, normals, macros, heights, width, thick: width * (wisp ? 0.45 : lerp(0.25, 0.32, rand())), seed: rand(), wisp };
}

/** The mass under the locks: a smooth shell off the scalp, ending inside the hairline at the face and hanging to the nape behind. */
function mass(look: HairLook): { pos: number[]; nor: number[]; tan: number[]; idx: number[] } {
  const cols = 44;
  const rows = 22;
  const pos: number[] = [];
  const nor: number[] = [];
  const tan: number[] = [];
  const p = new Vector3();
  const n = new Vector3();
  const grid: Vector3[] = [];
  const norms: Vector3[] = [];
  for (let j = 0; j <= rows; j++) {
    const r = j / rows;
    for (let i = 0; i <= cols; i++) {
      const az = -Math.PI + (i / cols) * Math.PI * 2;
      const eh = hairline(az);
      // The skull from the crown down to the hairline (or to the widest ring), then hanging to the hair's end.
      const eBottom = Math.max(eh + 0.06, 0);
      // (Behind, down to the locks' ends: the hair reads as one mass to the nape, never the neck through it.)
      const hang = eh + 0.06 > 0 ? 0 : YH - (endHeight(az, look) + lerp(0.014, -0.002, smooth(1.9, 2.6, Math.abs(az))));
      const arc = Math.acos(eBottom);
      const total = arc * RY + hang;
      const t = r * total;
      if (t <= arc * RY || hang === 0) {
        const el = Math.PI / 2 - Math.min(t / RY, arc);
        const ce = Math.cos(el);
        p.set(Math.sin(az) * ce * RX, Math.sin(el) * RY, -Math.cos(az) * ce * RZ).add(C);
      } else {
        const d = tmpD.set(Math.sin(az), 0, -Math.cos(az));
        const s = headPoint(d);
        p.set(s.x, YH - (t - arc * RY), s.z);
      }
      // Thinner toward the face's edge, so it tucks in under the hairline.
      const edge = eh + 0.06 > 0 ? smooth(0.98, 0.7, r) : 1;
      project(p, volume(p, look) * 0.78 * edge, p, n);
      grid.push(p.clone());
      norms.push(n.clone());
    }
  }
  const idx: number[] = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const k = j * (cols + 1) + i;
      const a = grid[k];
      pos.push(a.x, a.y, a.z);
      nor.push(norms[k].x, norms[k].y, norms[k].z);
      // Combed down the shell.
      const below = grid[Math.min(j + 1, rows) * (cols + 1) + i];
      const above = grid[Math.max(j - 1, 0) * (cols + 1) + i];
      const t = below.clone().sub(above);
      if (t.lengthSq() < 1e-12) t.set(0, -1, 0);
      t.normalize();
      tan.push(t.x, t.y, t.z);
      if (j < rows && i < cols) {
        const b = k + 1;
        const c = k + cols + 1;
        const d = c + 1;
        // Facing out.
        idx.push(k, b, c, b, d, c);
      }
    }
  }
  return { pos, nor, tan, idx };
}

/** The hair, the mass and every lock in one geometry (region hair on the head, for the people's pose code). */
export function hairGeometry(look: HairLook): BufferGeometry {
  const rand = rng(look.seed);
  const whorl = headPoint(new Vector3(0.12, 0.9, 0.42).normalize());
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const tan: number[] = [];
  const mac: number[] = [];
  const lockAttr: number[] = [];
  const idx: number[] = [];

  // The mass: shaded darker (it's under the locks), its own normals as the outline's.
  const shell = mass(look);
  for (let i = 0; i < shell.pos.length / 3; i++) {
    col.push(0.42, 0.42, 0.42);
    lockAttr.push(0.5, rand(), rand(), 1);
  }
  pos.push(...shell.pos);
  nor.push(...shell.nor);
  mac.push(...shell.nor);
  tan.push(...shell.tan);
  idx.push(...shell.idx);

  // Roots: a golden spiral over the head, kept where the hair grows, jittered.
  const roots: Vector3[] = [];
  const total = Math.round(look.locks / 0.5);
  for (let i = 0; i < total && roots.length < look.locks; i++) {
    const y = 1 - (2 * (i + 0.5)) / total;
    const r = Math.sqrt(1 - y * y);
    const t = i * 2.399963 + rand() * 0.4;
    const d = new Vector3(Math.cos(t) * r, y + (rand() - 0.5) * 0.04, Math.sin(t) * r).normalize();
    const az = Math.atan2(d.x, -d.z);
    if (d.y - hairline(az) < 0.04 || d.y < -0.42) continue;
    roots.push(d);
  }
  const strips = roots.map((d) => grow(d, look, rand, whorl, false));
  // Fine strands over the locks, softening the outline (lying on the hair: none stray off it as wires).
  for (let i = 0; i < roots.length * 0.32; i++) {
    const d = roots[Math.floor(rand() * roots.length)].clone().add(new Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(0.12)).normalize();
    if (d.y - hairline(Math.atan2(d.x, -d.z)) < 0.04) continue;
    strips.push(grow(d, look, rand, whorl, true));
  }

  const v = new Vector3();
  const n = new Vector3();
  const b = new Vector3();
  const off = new Vector3();
  const vn = new Vector3();
  for (const L of strips) {
    const m = L.points.length;
    if (m < 3) continue;
    const S = L.wisp ? 3 : look.sides;
    const base = pos.length / 3;
    const tint = lerp(0.8, 1.2, L.seed) * (L.wisp ? 0.6 : 1);
    const warm = 1 + (L.seed - 0.5) * 0.12;
    for (let i = 0; i < m; i++) {
      const u = i / (m - 1);
      v.subVectors(L.points[Math.min(i + 1, m - 1)], L.points[Math.max(i - 1, 0)]).normalize();
      n.copy(L.normals[i]).addScaledVector(v, -L.normals[i].dot(v)).normalize();
      b.crossVectors(v, n).normalize();
      // Full a little way out of the root, tapering at the end.
      const taper = (0.75 + 0.25 * smooth(0, 0.15, u)) * (1 - (L.wisp ? 0.8 : 0.62) * smooth(0.45, 1, u));
      const hw = (L.width / 2) * taper;
      const ht = (L.thick / 2) * Math.max(taper, 0.55);
      // Darker toward the roots and deep in the hair.
      const ao = (0.45 + 0.55 * smooth(0.005, 0.03, L.heights[i])) * (0.6 + 0.4 * smooth(0, 0.3, u));
      for (let k = 0; k < S; k++) {
        const th = (k / S) * Math.PI * 2;
        const c = Math.cos(th);
        const sn = Math.sin(th);
        off.copy(b).multiplyScalar(c * hw).addScaledVector(n, sn * ht);
        pos.push(L.points[i].x + off.x, L.points[i].y + off.y, L.points[i].z + off.z);
        vn.copy(b).multiplyScalar(c * ht).addScaledVector(n, sn * hw).normalize();
        nor.push(vn.x, vn.y, vn.z);
        // The underside, toward the scalp, is in the lock's own shade.
        const face = 0.45 + 0.55 * Math.max(0, sn);
        const k2 = Math.max(0.12, ao * face * tint);
        col.push(k2 * warm, k2, k2 / warm);
        tan.push(v.x, v.y, v.z);
        mac.push(L.macros[i].x, L.macros[i].y, L.macros[i].z);
        // (w: 0 a lock, 0.5 a wisp, 1 the mass: the wisps and the mass catch less light.)
        lockAttr.push(u, k / S, L.seed, L.wisp ? 0.5 : 0);
      }
    }
    for (let i = 0; i < m - 1; i++) {
      for (let k = 0; k < S; k++) {
        const a = base + i * S + k;
        const bb = base + i * S + ((k + 1) % S);
        const c = base + (i + 1) * S + k;
        const d = base + (i + 1) * S + ((k + 1) % S);
        idx.push(a, c, bb, bb, c, d);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setAttribute('aTan', new Float32BufferAttribute(tan, 3));
  g.setAttribute('aMacro', new Float32BufferAttribute(mac, 3));
  g.setAttribute('aLock', new Float32BufferAttribute(lockAttr, 4));
  const count = pos.length / 3;
  const part = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) part.set([REGION.hair, LIMB.head, 0], i * 3);
  g.setAttribute('aPart', new Float32BufferAttribute(part, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** A light the hair's highlights and rims answer to (carriage space), and how strongly. */
export interface HairLight {
  at: Vector3;
  color: Color;
  /** Strand highlight and rim strengths. */
  spec: number;
  rim: number;
}

/**
 * Hair: near black, darker toward the roots and inside, fine strands, two strand highlights per light along
 * the locks (a sharp white one and a broad tinted one, shifted along the hair), and rims round the outline
 * of the whole mass. Posed with the head by the people's pose code.
 */
export function hairMaterial(look: HairLook, lights: HairLight[], holder: Object3D, headAt: Vector3): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: look.color, vertexColors: true, roughness: 0.62, metalness: 0, envMapIntensity: 0.45 });
  const N = lights.length;
  const uniforms = {
    uHairLightPos: { value: lights.map(() => new Vector3()) },
    uHairLightColor: { value: lights.map((l) => l.color) },
    uHairLightK: { value: lights.map((l) => new Vector3(l.spec, l.rim, 0)) },
    uHairNear: { value: 1 },
  };
  // The lights in view space, for this frame's camera.
  const v = new Vector3();
  const head = new Vector3();
  holder.onBeforeRender = (_r, _s, camera: Camera) => {
    lights.forEach((l, i) => uniforms.uHairLightPos.value[i].copy(v.copy(l.at).applyMatrix4(holder.matrixWorld).applyMatrix4(camera.matrixWorldInverse)));
    // A hand's width away (the finale passes beside the head), the strands' highlights and rims would glint silver: they fade.
    head.copy(headAt).applyMatrix4(holder.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    uniforms.uHairNear.value = MathUtils.smoothstep(head.length(), 0.25, 0.6);
  };
  m.userData.hair = uniforms;
  patchMaterial(m, 'intro-hair', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PARS}\nattribute vec4 aLock;\nattribute vec3 aTan;\nattribute vec3 aMacro;\nvarying vec4 vLock;\nvarying vec3 vHairT;\nvarying vec3 vHairN;`)
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>\nmat3 pR;\nvec3 pObj;\nvec3 pPosed = pPose( position, normal, pR, pObj );\nobjectNormal = pR * objectNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
transformed = pPosed;
vLock = aLock;
{
	// The strand's direction and the mass's outward normal, posed and into view space.
	mat3 toView = mat3( modelViewMatrix );
	#ifdef USE_INSTANCING
		toView = toView * mat3( instanceMatrix );
	#endif
	vHairT = toView * ( pR * aTan );
	vHairN = toView * ( pR * aMacro );
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vLock;
varying vec3 vHairT;
varying vec3 vHairN;
uniform vec3 uHairLightPos[ ${N} ];
uniform vec3 uHairLightColor[ ${N} ];
uniform vec3 uHairLightK[ ${N} ];
uniform float uHairNear;
float hHash( float n ) { return fract( sin( n ) * 43758.5453 ); }
float hNoise( float x ) { float i = floor( x ); float f = fract( x ); f = f * f * ( 3.0 - 2.0 * f ); return mix( hHash( i ), hHash( i + 1.0 ), f ); }
float hStrand( vec3 T, vec3 H, float e ) { float th = dot( T, H ); return pow( sqrt( max( 1.0 - th * th, 0.0 ) ), e ) * smoothstep( - 1.0, 0.0, th ); }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// Strands: fine streaks along the lock, a few lighter fibers.
float strand = hNoise( vLock.y * 23.0 + vLock.z * 91.0 ) * 0.6 + hNoise( vLock.y * 61.0 + vLock.z * 37.0 ) * 0.4;
float hairAO = diffuseColor.r / max( ${new Color(look.color).r.toFixed(5)}, 1e-4 );
diffuseColor.rgb *= 0.7 + 0.6 * strand;`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
	vec3 V = normalize( vViewPosition );
	vec3 T = normalize( vHairT + vec3( 1e-6 ) );
	vec3 Nm = normalize( vHairN + vec3( 0.0, 1e-6, 0.0 ) );
	float shift = ( vLock.z - 0.5 ) * 0.3 + ( strand - 0.5 ) * 0.25;
	vec3 T1 = normalize( T + Nm * ( 0.08 + shift ) );
	vec3 T2 = normalize( T + Nm * ( - 0.12 + shift ) );
	// Strongest right on the mass's outline (hair beyond it, seen past the head, fades again).
	float edge = pow( 1.0 - min( abs( dot( Nm, V ) ) * 1.15, 1.0 ), 6.0 );
	float ao = clamp( hairAO, 0.0, 1.5 );
	vec3 tint = vec3( 0.55, 0.4, 0.3 );
	vec3 sum = vec3( 0.0 );
	for ( int i = 0; i < ${N}; i ++ ) {
		vec3 L = normalize( uHairLightPos[ i ] + vViewPosition );
		vec3 H = normalize( L + V );
		float lit = smoothstep( - 0.2, 0.55, dot( Nm, L ) ) * ( 0.55 + 0.45 * clamp( dot( normal, L ) * 0.5 + 0.5, 0.0, 1.0 ) );
		float spec = hStrand( T1, H, 140.0 ) + 0.1 * hStrand( T2, H, 24.0 ) * ( 0.5 + strand );
		// A rim where the light is behind the hair as we see it.
		float rim = edge * smoothstep( - 0.25, 0.6, dot( Nm, L ) ) * smoothstep( 0.3, - 0.4, dot( L, V ) );
		// (The rim warm and soft on black hair: a few brighter fibres, never a blond or silver strand.)
		sum += uHairLightColor[ i ] * ( uHairLightK[ i ].x * spec * lit * mix( vec3( 1.0 ), tint, 0.4 ) + uHairLightK[ i ].y * rim * ( 0.08 + 1.1 * strand * strand * strand ) * vec3( 1.0, 0.78, 0.6 ) );
	}
	// The plain specular off the locks' surfaces reads as a sheen on plastic: the strands' own take its place.
	// (The mass under the locks only shows between them: it stays dim.)
	reflectedLight.directSpecular = reflectedLight.directSpecular * 0.2 * uHairNear + sum * ao * ( 0.7 + 0.3 * vLock.x ) * ( 1.0 - 0.7 * vLock.w ) * uHairNear;
	// (Up close, at the grazing angles of the locks beside us, any sheen glints silver: it all fades.)
	reflectedLight.indirectSpecular *= 0.2 * uHairNear;
}`,
      );
  });
  return m;
}
