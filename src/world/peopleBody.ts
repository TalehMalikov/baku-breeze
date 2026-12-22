import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, SphereGeometry, TorusGeometry, Vector3 } from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * The people's bodies: one mesh with everything anyone might wear or carry
 * (the parts a person doesn't have collapse to nothing in the shader, see
 * peopleShading.ts), built from smooth lofted tubes: a shaped torso, sleeves
 * with a shoulder cap, trouser legs, hands with a thumb, real shoes, a head
 * with a jaw, ears and a nose. Coats are one hem whose length the shader sets
 * per person (a hip-length jacket to a calf-length coat), down jackets are the
 * same garments puffed out along their normals, and short hair is the scalp
 * itself raised and painted, so most clothes cost no extra triangles.
 *
 * Model space: about 1.75 m tall, facing -Z, feet at the origin, +X to the right.
 */

/** Joints, in meters. */
export const J = {
  hip: 0.92,
  hipX: 0.09,
  knee: 0.5,
  ankle: 0.085,
  shoulder: 1.43,
  shoulderX: 0.185,
  elbow: 1.13,
  wrist: 0.875,
  neck: 1.535,
} as const;
/** The head's ellipsoid (before the jaw is shaped). */
export const HEAD = { y: 1.647, rx: 0.08, ry: 0.115, rz: 0.1 } as const;
/** How far a sitter's hip joint is above the seat. */
export const SIT_HIP = 0.09;
/** Where a coat's hem ends, by the style's hem index: a hip-length jacket down to a calf-length coat. */
export const HEMS = [0.8, 0.72, 0.64, 0.55, 0.45, 0.35] as const;

/** Body regions, colored and shaded per person. */
export const REGION = { skin: 0, top: 1, bottom: 2, shoes: 3, hair: 4, accent: 5, bag: 6, phone: 7, screen: 8, hand: 9, fur: 10 } as const;
/** Limbs: how each part moves. 1 and 3 are on the right. */
export const LIMB = { trunk: 0, legR: 1, legL: 2, armR: 3, armL: 4, head: 5, hem: 6, neck: 7, collar: 8 } as const;

/** What someone wears or carries: bit numbers in the per-person wear mask (24 at most: it travels as a float). */
export const WEAR = {
  hair: 0, // hair on the scalp (off: shaved or bald)
  curtain: 1, // hair falling to the jaw, shoulders or below (length in the style)
  ponytail: 2,
  bun: 3,
  beanie: 4,
  flatCap: 5,
  cap: 6, // a baseball cap
  headscarf: 7,
  hoodUp: 8,
  hoodDown: 9,
  scarf: 10,
  fur: 11, // fur trim round the hood
  skirt: 12,
  backpack: 13,
  handbag: 14, // a shoulder bag at the left hip
  crossbody: 15, // a small sling bag across the chest
  shoppingBag: 16,
  phone: 17, // a phone in the right hand
  boots: 18, // tall boots
  elder: 19, // a slight stoop (pose only)
  pockets: 20, // hands in the pockets
  gloves: 21,
} as const;

/** Per-person style fields packed into a second integer: [shift, bits]. */
export const STYLE = {
  female: [0, 1],
  beard: [1, 2], // none, stubble, a short beard, a moustache
  hem: [3, 3], // index into HEMS
  fabric: [6, 2], // the top: wool, down, leather, knit
  legs: [8, 2], // trousers, jeans, skinny jeans, leggings or tights
  shoes: [10, 2], // leather shoes, sneakers, boots, suede
  hairLength: [12, 2], // the curtain: jaw, shoulders, below them, long
  belly: [14, 2],
  tartan: [16, 1], // a checked scarf
  part: [17, 2], // where the hair parts: middle, left, right, swept back
} as const;
export type StyleField = keyof typeof STYLE;

export function packStyle(fields: Partial<Record<StyleField, number>>): number {
  let v = 0;
  for (const [k, n] of Object.entries(fields) as [StyleField, number][]) {
    const [shift, bits] = STYLE[k];
    v |= (Math.round(n) & ((1 << bits) - 1)) << shift;
  }
  return v;
}

/** Poses, read per person by the shader. */
export const POSE = { walk: 0, stand: 1, chat: 2, sit: 3, rail: 4, photo: 5, phone: 6, look: 7, rag: 8 } as const;

/** How finely a level of detail is built. */
interface Detail {
  /** Sides round the torso, the hem and the head-hugging shells. */
  round: number;
  /** Sides round arms and legs. */
  limb: number;
  /** The head sphere's segments. */
  head: [number, number];
  /** Keep every ring (true) or only the key ones. */
  fine: boolean;
}
export const DETAIL = {
  close: { round: 22, limb: 10, head: [22, 16], fine: true },
  mid: { round: 12, limb: 7, head: [14, 10], fine: false },
} satisfies Record<string, Detail>;

/** Tags every vertex with its region, limb and garment (+bit+1 shown only if worn, -(bit+1) hidden if worn, 0 always). */
function tag(g: BufferGeometry, region: number, limb: number, wear = 0): BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(n.attributes)) if (name !== 'position' && name !== 'normal') n.deleteAttribute(name);
  const count = n.getAttribute('position').count;
  const part = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) part.set([region, limb, wear], i * 3);
  n.setAttribute('aPart', new Float32BufferAttribute(part, 3));
  return n;
}
const shown = (bit: number) => bit + 1;
const hidden = (bit: number) => -(bit + 1);

/** A horizontal cross-section: center (cx, cz), half-width rx, front and back half-depths, squareness n (2 an ellipse). */
interface Ring {
  y: number;
  rx: number;
  zf: number;
  zb?: number;
  cx?: number;
  cz?: number;
  n?: number;
  /** Kept at every level of detail. */
  key?: boolean;
}

/**
 * A tube through horizontal rings, with smooth normals. Angle 0 is the front (-Z).
 * `arc` makes an open shell between two angles; `inward` turns its faces inward.
 */
function loft(rings: readonly Ring[], sides: number, arc?: [number, number], inward = false): BufferGeometry {
  const full = !arc;
  const [a0, a1] = arc ?? [0, Math.PI * 2];
  const cols = full ? sides : sides + 1;
  const pos: number[] = [];
  for (const r of rings) {
    const e = 2 / (r.n ?? 2);
    for (let k = 0; k < cols; k++) {
      const a = a0 + ((a1 - a0) * k) / sides;
      const s = Math.sin(a);
      const c = Math.cos(a);
      const ps = Math.sign(s) * Math.abs(s) ** e;
      const pc = Math.sign(c) * Math.abs(c) ** e;
      pos.push((r.cx ?? 0) + r.rx * ps, r.y, (r.cz ?? 0) - (c > 0 ? r.zf : (r.zb ?? r.zf)) * pc);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < rings.length - 1; j++) {
    for (let k = 0; k < sides; k++) {
      const k1 = full ? (k + 1) % sides : k + 1;
      const a = j * cols + k;
      const b = j * cols + k1;
      const c = (j + 1) * cols + k;
      const d = (j + 1) * cols + k1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  // Face outward (or inward): test one face of the widest ring against its center.
  let jw = 0;
  rings.forEach((r, j) => {
    if (r.rx + r.zf > rings[jw].rx + rings[jw].zf) jw = j;
  });
  const j0 = Math.min(jw, rings.length - 2);
  const k0 = Math.floor(sides / 4);
  const P = (i: number) => new Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  const A = P(j0 * cols + k0);
  const B = P(j0 * cols + k0 + 1);
  const C = P((j0 + 1) * cols + k0);
  const normal = B.clone().sub(A).cross(C.clone().sub(A));
  const out = A.clone().sub(new Vector3(rings[j0].cx ?? 0, A.y, rings[j0].cz ?? 0));
  if (normal.dot(out) < 0 !== inward) {
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    g.setIndex(idx);
  }
  g.computeVertexNormals();
  fixNormals(g);
  return g;
}

/** Points with no proper face around them get an upward normal rather than none (a zero normal is a NaN in the shader). */
function fixNormals(g: BufferGeometry): void {
  const n = g.getAttribute('normal');
  for (let i = 0; i < n.count; i++) if (Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) < 1e-6) n.setXYZ(i, 0, 1, 0);
}

/** An open shell with an inside: two lofts, the inner one a little smaller and facing in. */
function shell(rings: readonly Ring[], sides: number, arc: [number, number], thick: number): BufferGeometry {
  const inner = rings.map((r) => ({ ...r, rx: Math.max(r.rx - thick, 0.002), zf: Math.max(r.zf - thick, 0.002), zb: Math.max((r.zb ?? r.zf) - thick, 0.002) }));
  return mergeGeometries([loft(rings, sides, arc), loft(inner, sides, arc, true)])!;
}

/** Drops the rings not marked key at low detail. */
const pick = (rings: Ring[], d: Detail) => (d.fine ? rings : rings.filter((r) => r.key));

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

/** The head surface in a unit direction (z back), grown outward by `grow`: a skull with a narrower jaw and a flatter face. */
export function headPoint(d: Vector3, grow = 0): Vector3 {
  const lower = smooth(-0.05, -0.95, d.y);
  let x = d.x * HEAD.rx * (1 - 0.26 * lower);
  const y = d.y * HEAD.ry;
  let z = d.z * HEAD.rz;
  z *= d.z > 0 ? 1.05 - 0.42 * lower : 0.94 - 0.04 * lower;
  // The cheekbones stand out a touch, the temples are a little flatter.
  x *= 1 + 0.04 * Math.exp(-(((d.y + 0.15) / 0.25) ** 2)) * (d.z < 0 ? 1 : 0.4) - 0.05 * Math.exp(-(((d.y - 0.35) / 0.2) ** 2)) * Math.max(-d.z, 0);
  const p = new Vector3(x, y, z);
  if (grow) p.add(new Vector3(x / HEAD.rx, y / HEAD.ry, z / HEAD.rz).normalize().multiplyScalar(grow));
  return p.add(new Vector3(0, HEAD.y, 0));
}

/** The head's half-width and front and back half-depths at height y (above the jaw), grown by `grow`. */
function headRing(y: number, grow: number, extra: Partial<Ring> = {}): Ring {
  const t = Math.min(Math.abs(y - HEAD.y) / HEAD.ry, 0.999);
  const k = Math.sqrt(1 - t * t);
  return { y, rx: HEAD.rx * k + grow, zf: HEAD.rz * 0.94 * k + grow, zb: HEAD.rz * 1.05 * k + grow, ...extra };
}

/**
 * Tips a knit hat back: its lower edge rises at the front onto the forehead and drops at the back toward
 * the nape, while the crown stays where it is (sheared rather than turned, so the head can't poke through).
 */
function tipBack(g: BufferGeometry, rise: number): BufferGeometry {
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - p.getZ(i) * rise * (1 - smooth(HEAD.y + 0.02, HEAD.y + 0.13, p.getY(i))));
  g.computeVertexNormals();
  fixNormals(g);
  return g;
}

/** A sphere moved into the head's shape. */
function head(d: Detail): BufferGeometry {
  const s = new SphereGeometry(1, d.head[0], d.head[1]);
  s.deleteAttribute('normal');
  s.deleteAttribute('uv');
  const p = s.getAttribute('position');
  const v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i), p.getZ(i)).normalize();
    const q = headPoint(v);
    p.setXYZ(i, q.x, q.y, q.z);
  }
  const g = mergeVertices(s);
  g.computeVertexNormals();
  fixNormals(g);
  return g;
}

/**
 * One person, with every optional part. `close` is the detailed body seen
 * within a few meters (about 7,000 triangles, most of them collapsed for any
 * one person); `mid` the same body more coarsely (about 3,000).
 */
export function personGeometry(level: keyof typeof DETAIL = 'close'): BufferGeometry {
  const d: Detail = DETAIL[level];
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, region: number, limb: number, wear = 0) => parts.push(tag(g, region, limb, wear));
  const R = d.round;
  const L = d.limb;

  for (const sx of [1, -1]) {
    const leg = sx > 0 ? LIMB.legR : LIMB.legL;
    const arm = sx > 0 ? LIMB.armR : LIMB.armL;
    // A trouser leg from the hip to the ankle: full thigh, the knee, a straight fall to the shoe.
    const lx = (y: number) => sx * (0.088 + 0.004 * smooth(0.95, 0.5, y));
    const lz = (y: number) => (y > J.knee ? 0.01 * (1 - (y - J.knee) / (J.hip - J.knee)) : 0.01 + 0.015 * ((J.knee - y) / (J.knee - J.ankle)));
    const legRings: Ring[] = [
      { y: 0.99, rx: 0.08, zf: 0.08, zb: 0.088, key: true },
      { y: 0.9, rx: 0.084, zf: 0.08, zb: 0.088 },
      { y: 0.8, rx: 0.078, zf: 0.074, zb: 0.08, key: true },
      { y: 0.7, rx: 0.07, zf: 0.067, zb: 0.071 },
      { y: 0.6, rx: 0.062, zf: 0.06, zb: 0.062, key: true },
      { y: 0.53, rx: 0.058, zf: 0.059, zb: 0.057 },
      { y: 0.47, rx: 0.056, zf: 0.057, zb: 0.056, key: true },
      { y: 0.38, rx: 0.055, zf: 0.054, zb: 0.058 },
      { y: 0.28, rx: 0.053, zf: 0.052, zb: 0.056, key: true },
      { y: 0.18, rx: 0.052, zf: 0.051, zb: 0.054 },
      { y: 0.1, rx: 0.053, zf: 0.054, zb: 0.054, key: true },
      { y: 0.075, rx: 0.046, zf: 0.047, zb: 0.047, key: true },
    ].map((r) => ({ ...r, cx: lx(r.y), cz: lz(r.y) }));
    add(loft(pick(legRings, d), L), REGION.bottom, leg);

    // A shoe, heel to toe: a low counter round the heel, the instep, a rounded toe box on a flat sole.
    const shoeRings: Ring[] = [
      { y: -0.082, rx: 0.018, zf: 0.024, zb: 0.02, key: true },
      { y: -0.074, rx: 0.034, zf: 0.04, zb: 0.04, n: 2.6, key: true },
      { y: -0.045, rx: 0.042, zf: 0.05, zb: 0.052, n: 3 },
      { y: 0.0, rx: 0.044, zf: 0.05, zb: 0.05, n: 3, key: true },
      { y: 0.05, rx: 0.046, zf: 0.042, zb: 0.038, n: 3 },
      { y: 0.1, rx: 0.048, zf: 0.034, zb: 0.026, n: 3, key: true },
      { y: 0.145, rx: 0.046, zf: 0.028, zb: 0.019, n: 2.8 },
      { y: 0.175, rx: 0.038, zf: 0.024, zb: 0.014, n: 2.5, key: true },
      { y: 0.192, rx: 0.022, zf: 0.019, zb: 0.008, key: true },
    ].map((r) => ({ ...r, cz: r.zf }));
    const shoe = loft(pick(shoeRings, d), L + 2).rotateX(-Math.PI / 2);
    shoe.rotateY(-sx * 0.07).translate(sx * 0.088, 0, 0.025);
    add(shoe, REGION.shoes, leg);

    // A sleeve from a rounded shoulder cap to the cuff (puffed out for down jackets in the shader).
    const ax = (y: number) => sx * (y > J.elbow ? 0.18 + ((1.455 - Math.min(y, 1.455)) / (1.455 - J.elbow)) * 0.032 : 0.212 + ((J.elbow - y) / (J.elbow - J.wrist)) * 0.003);
    const az = (y: number) => (y > J.elbow ? 0.02 * ((J.shoulder - Math.min(y, J.shoulder)) / (J.shoulder - J.elbow)) : 0.02 - 0.05 * ((J.elbow - y) / (J.elbow - J.wrist)));
    const armRings: Ring[] = [
      { y: 1.456, rx: 0.02, zf: 0.024, key: true },
      { y: 1.449, rx: 0.038, zf: 0.042 },
      { y: 1.433, rx: 0.052, zf: 0.056, key: true },
      { y: 1.405, rx: 0.059, zf: 0.062 },
      { y: 1.36, rx: 0.057, zf: 0.058, key: true },
      { y: 1.27, rx: 0.053, zf: 0.053 },
      { y: 1.19, rx: 0.05, zf: 0.05, key: true },
      { y: 1.13, rx: 0.049, zf: 0.049 },
      { y: 1.07, rx: 0.047, zf: 0.047, key: true },
      { y: 0.99, rx: 0.044, zf: 0.043 },
      { y: 0.91, rx: 0.043, zf: 0.043, key: true },
      { y: 0.893, rx: 0.044, zf: 0.044 },
      { y: 0.888, rx: 0.03, zf: 0.03, key: true },
    ].map((r) => ({ ...r, cx: ax(r.y), cz: az(r.y) }));
    add(loft(pick(armRings, d), L), REGION.top, arm);

    // A hand hanging relaxed: the palm toward the thigh, fingers curled in a little, a thumb in front (hidden in a pocket).
    const hx = sx * 0.215;
    const handRings: Ring[] = [
      { y: 0.9, rx: 0.019, zf: 0.022, key: true },
      { y: 0.875, rx: 0.018, zf: 0.026 },
      { y: 0.85, rx: 0.017, zf: 0.035, key: true },
      { y: 0.82, rx: 0.016, zf: 0.038 },
      { y: 0.795, rx: 0.0135, zf: 0.034, key: true },
      { y: 0.773, rx: 0.012, zf: 0.029 },
      { y: 0.756, rx: 0.0105, zf: 0.023, key: true },
      { y: 0.745, rx: 0.008, zf: 0.015 },
      { y: 0.74, rx: 0.003, zf: 0.006, key: true },
    ].map((r) => ({ ...r, cx: hx - sx * 0.022 * smooth(0.83, 0.74, r.y), cz: -0.032 - 0.006 * smooth(0.84, 0.74, r.y) }));
    add(loft(pick(handRings, d), Math.max(L - 2, 4)), REGION.hand, arm, hidden(WEAR.pockets));
    const thumb: Ring[] = [
      { y: 0.866, rx: 0.0115, zf: 0.0115, cx: hx - sx * 0.004, cz: -0.052 },
      { y: 0.835, rx: 0.0105, zf: 0.0105, cx: hx - sx * 0.007, cz: -0.06 },
      { y: 0.808, rx: 0.0085, zf: 0.0085, cx: hx - sx * 0.011, cz: -0.063 },
      { y: 0.799, rx: 0.004, zf: 0.004, cx: hx - sx * 0.012, cz: -0.062 },
    ];
    add(loft(thumb, 5), REGION.hand, arm, hidden(WEAR.pockets));
  }

  // Hips in trousers, closed between the legs.
  add(
    loft(
      pick(
        [
          { y: 0.785, rx: 0.05, zf: 0.04, zb: 0.045, key: true },
          { y: 0.81, rx: 0.13, zf: 0.08, zb: 0.095, key: true },
          { y: 0.86, rx: 0.158, zf: 0.092, zb: 0.112 },
          { y: 0.93, rx: 0.162, zf: 0.094, zb: 0.112, key: true },
          { y: 1.02, rx: 0.152, zf: 0.09, zb: 0.1, key: true },
        ],
        d,
      ),
      R,
    ),
    REGION.bottom,
    LIMB.trunk,
  );
  // The jacket: waist, chest and shoulders sloping to the collar (the shader shapes women, builds and bellies).
  const torso: Ring[] = [
    { y: 0.95, rx: 0.166, zf: 0.1, zb: 0.116, key: true },
    { y: 1.04, rx: 0.159, zf: 0.098, zb: 0.106 },
    { y: 1.13, rx: 0.163, zf: 0.104, zb: 0.107, key: true },
    { y: 1.22, rx: 0.175, zf: 0.114, zb: 0.11, n: 2.2 },
    { y: 1.3, rx: 0.184, zf: 0.117, zb: 0.111, n: 2.3, key: true },
    { y: 1.37, rx: 0.188, zf: 0.11, zb: 0.108, n: 2.3 },
    { y: 1.415, rx: 0.186, zf: 0.1, zb: 0.1, n: 2.3, key: true },
    { y: 1.455, rx: 0.172, zf: 0.087, zb: 0.088, n: 2.2 },
    { y: 1.485, rx: 0.135, zf: 0.074, zb: 0.077, key: true },
    { y: 1.505, rx: 0.088, zf: 0.062, zb: 0.066 },
    { y: 1.515, rx: 0.06, zf: 0.052, zb: 0.056, key: true },
  ];
  add(loft(pick(torso, d), R), REGION.top, LIMB.trunk);
  // A collar round the neck: stand-up on down jackets, folded down on coats (shaped in the shader).
  add(
    loft(
      [
        { y: 1.49, rx: 0.074, zf: 0.07, zb: 0.072, cz: 0.008 },
        { y: 1.54, rx: 0.07, zf: 0.066, zb: 0.07, cz: 0.012 },
        { y: 1.575, rx: 0.068, zf: 0.064, zb: 0.07, cz: 0.016 },
        { y: 1.578, rx: 0.06, zf: 0.056, zb: 0.062, cz: 0.016 },
      ],
      Math.max(R - 4, 8),
    ),
    REGION.top,
    LIMB.collar,
  );
  // The coat's or jacket's skirt, from the waist; the shader sets where it ends and swings it with the legs.
  add(
    loft(
      pick(
        [
          { y: 1.0, rx: 0.163, zf: 0.1, zb: 0.112, key: true },
          { y: 0.91, rx: 0.171, zf: 0.104, zb: 0.12 },
          { y: 0.82, rx: 0.178, zf: 0.108, zb: 0.124, key: true },
          { y: 0.73, rx: 0.183, zf: 0.112, zb: 0.127 },
          { y: 0.64, rx: 0.187, zf: 0.116, zb: 0.13, key: true },
          { y: 0.552, rx: 0.19, zf: 0.118, zb: 0.132, key: true },
          { y: 0.55, rx: 0.176, zf: 0.104, zb: 0.118, key: true },
        ],
        d,
      ),
      R,
    ),
    REGION.top,
    LIMB.hem,
  );
  // A long skirt down to the calves (under the coat's hem).
  add(
    loft(
      pick(
        [
          { y: 0.99, rx: 0.154, zf: 0.093, zb: 0.104, key: true },
          { y: 0.85, rx: 0.162, zf: 0.1, zb: 0.114 },
          { y: 0.7, rx: 0.166, zf: 0.104, zb: 0.118, key: true },
          { y: 0.5, rx: 0.172, zf: 0.11, zb: 0.122 },
          { y: 0.302, rx: 0.178, zf: 0.116, zb: 0.126, key: true },
          { y: 0.3, rx: 0.168, zf: 0.106, zb: 0.116, key: true },
        ],
        d,
      ),
      R,
    ),
    REGION.bottom,
    LIMB.hem,
    shown(WEAR.skirt),
  );

  // The neck, and the head: skull, jaw, ears and a nose (the face is painted on, hair raised from the scalp).
  add(
    loft(
      [
        { y: 1.47, rx: 0.054, zf: 0.05, zb: 0.052, cz: 0.012 },
        { y: 1.53, rx: 0.05, zf: 0.046, zb: 0.05, cz: 0.012 },
        { y: 1.6, rx: 0.049, zf: 0.045, zb: 0.05, cz: 0.014 },
      ],
      Math.max(L, 8),
    ),
    REGION.skin,
    LIMB.neck,
  );
  add(head(d), REGION.skin, LIMB.head);
  for (const sx of [1, -1]) {
    add(new SphereGeometry(1, 7, 5).scale(0.011, 0.031, 0.019).rotateZ(sx * 0.18).rotateY(sx * -0.25).translate(sx * 0.077, HEAD.y - 0.004, 0.008), REGION.skin, LIMB.head, hidden(WEAR.hoodUp));
  }
  add(new CylinderGeometry(0.004, 0.0125, 0.045, 6, 1).scale(1, 1, 0.82).rotateX(0.4).translate(0, HEAD.y - 0.01, -0.099), REGION.skin, LIMB.head);
  add(new SphereGeometry(1, 7, 4).scale(0.0145, 0.009, 0.01).translate(0, HEAD.y - 0.03, -0.1), REGION.skin, LIMB.head);

  // Long hair falling behind the shoulders, open at the face (the shader cuts it to its length).
  const hairY = [1.765, 1.73, 1.69, 1.645, 1.6, 1.555, 1.5, 1.44, 1.38, 1.33];
  const curtain: Ring[] = hairY.map((y, i) => {
    const grow = 0.013 + 0.005 * Math.min(i / 4, 1);
    if (y >= 1.6) return headRing(y, grow, { key: i % 2 === 0 || i === 3 });
    // Below the ears the hair falls straight, a little outward over the collar and the back.
    const t = (1.6 - y) / 0.27;
    return { y, rx: 0.088 + 0.02 * t, zf: 0.06 + 0.02 * t, zb: 0.112 + 0.03 * t, cz: 0.012 + 0.025 * t, key: i % 2 === 1 || i === hairY.length - 1 };
  });
  add(shell(pick(curtain, d), d.fine ? 18 : 10, [0.95, Math.PI * 2 - 0.95], 0.012), REGION.hair, LIMB.head, shown(WEAR.curtain));
  // A ponytail and a bun.
  add(
    loft(
      [
        { y: 1.7, rx: 0.026, zf: 0.024, cz: 0.098 },
        { y: 1.66, rx: 0.019, zf: 0.017, cz: 0.115 },
        { y: 1.6, rx: 0.028, zf: 0.024, cz: 0.122 },
        { y: 1.52, rx: 0.026, zf: 0.022, cz: 0.13 },
        { y: 1.45, rx: 0.016, zf: 0.014, cz: 0.135 },
        { y: 1.42, rx: 0.004, zf: 0.004, cz: 0.135 },
      ],
      7,
    ),
    REGION.hair,
    LIMB.head,
    shown(WEAR.ponytail),
  );
  add(new SphereGeometry(1, 9, 6).scale(0.048, 0.042, 0.044).translate(0, 1.745, 0.075), REGION.hair, LIMB.head, shown(WEAR.bun));

  // A knit beanie with a turned-up cuff, slouched a little at the back.
  add(
    tipBack(
      loft(
        [
          headRing(1.655, 0.016),
          headRing(1.69, 0.017),
          headRing(1.695, 0.012),
          headRing(1.72, 0.011, { cz: 0.006 }),
          headRing(1.75, 0.011, { cz: 0.012 }),
          { y: 1.778, rx: 0.045, zf: 0.042, zb: 0.052, cz: 0.016 },
          { y: 1.786, rx: 0.012, zf: 0.012, cz: 0.016 },
        ],
        R,
      ),
      0.22,
    ),
    REGION.accent,
    LIMB.head,
    shown(WEAR.beanie),
  );
  // An older man's flat cap with its short brim.
  add(
    loft(
      [
        headRing(1.7, 0.012),
        headRing(1.715, 0.02, { cz: -0.006 }),
        { y: 1.745, rx: 0.088, zf: 0.105, zb: 0.095, cz: -0.006 },
        { y: 1.765, rx: 0.06, zf: 0.075, zb: 0.06, cz: -0.012 },
        { y: 1.772, rx: 0.015, zf: 0.015, cz: -0.012 },
      ],
      R,
    ),
    REGION.accent,
    LIMB.head,
    shown(WEAR.flatCap),
  );
  add(new CylinderGeometry(0.075, 0.075, 0.008, 12, 1, false, Math.PI / 2, Math.PI).scale(1.1, 1, 0.62).rotateX(0.16).translate(0, 1.708, -0.085), REGION.accent, LIMB.head, shown(WEAR.flatCap));
  // A baseball cap: a crown and a curved peak.
  add(
    loft(
      [headRing(1.69, 0.009), headRing(1.72, 0.01), headRing(1.75, 0.01), { y: 1.772, rx: 0.045, zf: 0.05, zb: 0.05 }, { y: 1.78, rx: 0.01, zf: 0.01 }],
      R,
    ),
    REGION.accent,
    LIMB.head,
    shown(WEAR.cap),
  );
  add(new CylinderGeometry(0.07, 0.07, 0.007, 12, 1, false, Math.PI / 2, Math.PI).scale(1, 1, 1.05).rotateX(0.12).translate(0, 1.696, -0.086), REGION.accent, LIMB.head, shown(WEAR.cap));

  // A headscarf wrapped round the head with the face open, draped over the neck and shoulders.
  const scarfShell = (region: number, limb: number, wear: number, grow: number) => {
    add(loft([headRing(1.7, grow), headRing(1.74, grow), headRing(1.765, grow), { y: 1.777, rx: 0.02, zf: 0.02 }], R), region, limb, wear);
    add(
      loft(
        [
          headRing(1.705, grow),
          headRing(1.66, grow + 0.002),
          { ...headRing(1.6, grow + 0.004), rx: 0.074 + grow, zf: 0.078 + grow },
          { y: 1.55, rx: 0.064 + grow, zf: 0.064 + grow, zb: 0.07 + grow, cz: 0.006 },
          { y: 1.51, rx: 0.07 + grow, zf: 0.07 + grow, zb: 0.075 + grow, cz: 0.008 },
        ],
        R,
        [0.82, Math.PI * 2 - 0.82],
      ),
      region,
      limb,
      wear,
    );
    add(
      loft(
        [
          { y: 1.56, rx: 0.07 + grow, zf: 0.072 + grow, zb: 0.072 + grow, cz: 0.006 },
          { y: 1.5, rx: 0.1 + grow, zf: 0.08 + grow, zb: 0.09 + grow, cz: 0.008 },
          { y: 1.455, rx: 0.175 + grow, zf: 0.1 + grow, zb: 0.108 + grow },
          { y: 1.415, rx: 0.205 + grow, zf: 0.112 + grow, zb: 0.115 + grow },
          { y: 1.405, rx: 0.19 + grow, zf: 0.1 + grow, zb: 0.104 + grow },
        ],
        R,
      ),
      region,
      LIMB.trunk,
      wear,
    );
  };
  scarfShell(REGION.accent, LIMB.head, shown(WEAR.headscarf), 0.014);
  // A hood up (in the jacket's color, roomier), with a rim round the face that is fur on some.
  scarfShell(REGION.top, LIMB.head, shown(WEAR.hoodUp), 0.026);
  add(new TorusGeometry(0.1, 0.019, 5, d.fine ? 16 : 10).scale(0.84, 1.22, 1).rotateX(-0.32).translate(0, 1.64, -0.072), REGION.fur, LIMB.head, shown(WEAR.hoodUp));
  // A hood down on the back, its rim (or fur) round it.
  add(new SphereGeometry(1, 10, 6).scale(0.135, 0.08, 0.075).rotateX(-0.25).translate(0, 1.5, 0.118), REGION.top, LIMB.trunk, shown(WEAR.hoodDown));
  add(new TorusGeometry(0.1, 0.017, 5, 12).scale(1.15, 1, 0.62).rotateX(-1.2).translate(0, 1.535, 0.1), REGION.fur, LIMB.trunk, shown(WEAR.hoodDown));

  // A knitted scarf wound round the neck, its ends hanging down the front.
  add(new TorusGeometry(0.07, 0.027, 6, d.fine ? 14 : 9).rotateX(Math.PI / 2).scale(1, 1.35, 1).translate(0, 1.52, 0.006), REGION.accent, LIMB.trunk, shown(WEAR.scarf));
  add(new TorusGeometry(0.066, 0.022, 5, d.fine ? 12 : 8).rotateX(Math.PI / 2 - 0.25).translate(0, 1.485, -0.004), REGION.accent, LIMB.trunk, shown(WEAR.scarf));
  add(new BoxGeometry(0.068, 0.26, 0.016).rotateX(0.1).rotateZ(-0.05).translate(0.045, 1.35, -0.128), REGION.accent, LIMB.trunk, shown(WEAR.scarf));
  add(new BoxGeometry(0.064, 0.2, 0.014).rotateX(0.12).rotateZ(0.06).translate(-0.02, 1.38, -0.132), REGION.accent, LIMB.trunk, shown(WEAR.scarf));

  // A backpack, rounded, with its straps over the shoulders.
  add(
    loft(
      [
        { y: 1.0, rx: 0.1, zf: 0.035, zb: 0.04, cz: 0.165, n: 3 },
        { y: 1.02, rx: 0.13, zf: 0.05, zb: 0.065, cz: 0.17, n: 3.5 },
        { y: 1.25, rx: 0.13, zf: 0.05, zb: 0.065, cz: 0.17, n: 3.5 },
        { y: 1.32, rx: 0.11, zf: 0.045, zb: 0.05, cz: 0.165, n: 3 },
        { y: 1.34, rx: 0.06, zf: 0.03, zb: 0.03, cz: 0.16, n: 2.5 },
      ],
      12,
    ),
    REGION.bag,
    LIMB.trunk,
    shown(WEAR.backpack),
  );
  for (const sx of [1, -1]) add(new BoxGeometry(0.04, 0.36, 0.012).rotateX(-0.12).translate(sx * 0.095, 1.27, -0.122), REGION.bag, LIMB.trunk, shown(WEAR.backpack));
  // A shoulder bag at the left hip, its strap over the left shoulder.
  add(
    loft(
      [
        { y: 0.84, rx: 0.03, zf: 0.12, cx: -0.258, cz: 0.06, n: 3 },
        { y: 0.85, rx: 0.038, zf: 0.135, cx: -0.258, cz: 0.06, n: 4 },
        { y: 1.02, rx: 0.036, zf: 0.125, cx: -0.256, cz: 0.06, n: 4 },
        { y: 1.03, rx: 0.02, zf: 0.1, cx: -0.256, cz: 0.06, n: 3 },
      ],
      10,
    ),
    REGION.bag,
    LIMB.trunk,
    shown(WEAR.handbag),
  );
  add(new CylinderGeometry(0.007, 0.007, 0.48, 4, 1, true).rotateZ(-0.2).translate(-0.214, 1.255, 0.03), REGION.bag, LIMB.trunk, shown(WEAR.handbag));
  // A small sling bag on the front of the left hip, its strap across the chest.
  add(
    loft(
      [
        { y: 0.95, rx: 0.065, zf: 0.018, cx: -0.1, cz: -0.112, n: 3 },
        { y: 0.96, rx: 0.08, zf: 0.028, cx: -0.1, cz: -0.12, n: 4 },
        { y: 1.07, rx: 0.08, zf: 0.028, cx: -0.1, cz: -0.12, n: 4 },
        { y: 1.08, rx: 0.06, zf: 0.016, cx: -0.1, cz: -0.115, n: 3 },
      ],
      10,
    ),
    REGION.bag,
    LIMB.trunk,
    shown(WEAR.crossbody),
  );
  add(new TorusGeometry(0.25, 0.0055, 3, d.fine ? 22 : 14).scale(1, 0.58, 1).rotateX(Math.PI / 2).rotateZ(0.74).translate(0.0, 1.25, 0.004), REGION.bag, LIMB.trunk, shown(WEAR.crossbody));
  // A shopping bag in the right hand, and its handles.
  add(new BoxGeometry(0.11, 0.32, 0.29).translate(0.23, 0.6, -0.05), REGION.bag, LIMB.armR, shown(WEAR.shoppingBag));
  add(new BoxGeometry(0.012, 0.13, 0.1).translate(0.225, 0.8, -0.05), REGION.bag, LIMB.armR, shown(WEAR.shoppingBag));
  // A phone in the right hand, its screen toward the face once the forearm comes up.
  add(new BoxGeometry(0.072, 0.15, 0.009).translate(0.205, 0.79, -0.075), REGION.phone, LIMB.armR, shown(WEAR.phone));
  add(new BoxGeometry(0.064, 0.136, 0.001).translate(0.205, 0.79, -0.0802), REGION.screen, LIMB.armR, shown(WEAR.phone));

  const g = mergeVertices(mergeGeometries(parts)!);
  g.computeBoundingSphere();
  return g;
}

/** A distant person: the same parts as boxes and coarse tubes, about 400 triangles, so coats, hair and bags still read. */
export function farPersonGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, region: number, limb: number, wear = 0) => parts.push(tag(g, region, limb, wear));
  for (const sx of [1, -1]) {
    const leg = sx > 0 ? LIMB.legR : LIMB.legL;
    const arm = sx > 0 ? LIMB.armR : LIMB.armL;
    add(
      loft(
        [
          { y: 0.98, rx: 0.082, zf: 0.084, cx: sx * 0.09 },
          { y: J.knee, rx: 0.058, zf: 0.058, cx: sx * 0.09, cz: 0.01 },
          { y: 0.08, rx: 0.05, zf: 0.05, cx: sx * 0.088, cz: 0.025 },
        ],
        4,
      ).rotateY(0),
      REGION.bottom,
      leg,
    );
    add(new BoxGeometry(0.09, 0.075, 0.26).translate(sx * 0.088, 0.0375, -0.045), REGION.shoes, leg);
    add(
      loft(
        [
          { y: 1.47, rx: 0.05, zf: 0.055, cx: sx * 0.19 },
          { y: J.elbow, rx: 0.05, zf: 0.05, cx: sx * 0.212, cz: 0.02 },
          { y: 0.87, rx: 0.042, zf: 0.042, cx: sx * 0.215, cz: -0.03 },
        ],
        4,
      ),
      REGION.top,
      arm,
    );
    add(new BoxGeometry(0.03, 0.12, 0.06).translate(sx * 0.215, 0.8, -0.035), REGION.hand, arm, hidden(WEAR.pockets));
  }
  add(
    loft(
      [
        { y: 0.8, rx: 0.13, zf: 0.08, zb: 0.095 },
        { y: 0.95, rx: 0.166, zf: 0.1, zb: 0.116 },
        { y: 1.13, rx: 0.163, zf: 0.104, zb: 0.107 },
        { y: 1.3, rx: 0.184, zf: 0.117, zb: 0.111 },
        { y: 1.42, rx: 0.19, zf: 0.1, zb: 0.1 },
        { y: 1.5, rx: 0.1, zf: 0.065, zb: 0.07 },
        { y: 1.53, rx: 0.05, zf: 0.045, zb: 0.05 },
      ],
      6,
    ),
    REGION.top,
    LIMB.trunk,
  );
  add(
    loft(
      [
        { y: 1.0, rx: 0.163, zf: 0.1, zb: 0.112 },
        { y: 0.552, rx: 0.19, zf: 0.118, zb: 0.132 },
      ],
      6,
    ),
    REGION.top,
    LIMB.hem,
  );
  add(
    loft(
      [
        { y: 0.99, rx: 0.156, zf: 0.094, zb: 0.106 },
        { y: 0.3, rx: 0.198, zf: 0.132, zb: 0.144 },
      ],
      6,
    ),
    REGION.bottom,
    LIMB.hem,
    shown(WEAR.skirt),
  );
  add(new IcosahedronGeometry(1, 0).scale(HEAD.rx, HEAD.ry, HEAD.rz).translate(0, HEAD.y, 0.0), REGION.skin, LIMB.head);
  add(new BoxGeometry(0.17, 0.07, 0.2).translate(0, 1.74, 0.01), REGION.hair, LIMB.head, shown(WEAR.hair));
  add(new BoxGeometry(0.18, 0.24, 0.07).translate(0, 1.57, 0.085), REGION.hair, LIMB.head, shown(WEAR.curtain));
  add(new IcosahedronGeometry(1, 0).scale(HEAD.rx + 0.022, HEAD.ry + 0.02, HEAD.rz + 0.02).translate(0, HEAD.y + 0.01, 0.01), REGION.accent, LIMB.head, shown(WEAR.headscarf));
  add(new IcosahedronGeometry(1, 0).scale(HEAD.rx + 0.03, HEAD.ry + 0.026, HEAD.rz + 0.028).translate(0, HEAD.y + 0.01, 0.012), REGION.top, LIMB.head, shown(WEAR.hoodUp));
  add(new BoxGeometry(0.18, 0.07, 0.2).translate(0, 1.75, 0.008), REGION.accent, LIMB.head, shown(WEAR.beanie));
  add(new BoxGeometry(0.2, 0.045, 0.26).translate(0, 1.74, -0.012), REGION.accent, LIMB.head, shown(WEAR.flatCap));
  add(new BoxGeometry(0.18, 0.05, 0.26).translate(0, 1.74, -0.02), REGION.accent, LIMB.head, shown(WEAR.cap));
  add(new BoxGeometry(0.26, 0.32, 0.12).translate(0, 1.17, 0.17), REGION.bag, LIMB.trunk, shown(WEAR.backpack));
  add(new BoxGeometry(0.07, 0.18, 0.25).translate(-0.258, 0.93, 0.06), REGION.bag, LIMB.trunk, shown(WEAR.handbag));
  add(new BoxGeometry(0.11, 0.3, 0.28).translate(0.23, 0.6, -0.05), REGION.bag, LIMB.armR, shown(WEAR.shoppingBag));
  const g = mergeVertices(mergeGeometries(parts)!);
  g.computeBoundingSphere();
  return g;
}
