import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  BackSide,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  RingGeometry,
  SRGBColorSpace,
  Shape,
  ShapeUtils,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  type Material,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mat, part, type VehicleModel } from './kit';
import { addSkyReflection } from '../../render/patches';

/**
 * A modern four-door sedan, lofted from cross-sections along its length so the
 * body has real curvature: a sloping hood, raked windshield, tumblehome over
 * the doors and a short trunk. The cross-section grid also decides the
 * materials, so windows, pillars, door gaps and the wrap-around lamps have
 * crisp edges without textures.
 */

/** The shape of one body style: the sedan below, and SUVs, hatchbacks and cabs for traffic. */
export interface BodySpec {
  zf: number; // nose
  zr: number; // tail
  w: number; // half width at the doors
  endR: number; // rounding of the nose and tail faces
  wheelF: number; // front axle (z)
  wheelR: number; // rear axle (z)
  wheelX: number;
  wheelRad: number;
  lift: number; // ride height and beltline above the sedan's
  tumble: number; // how far the glasshouse leans in
  roofline: [number, number][]; // side silhouette (z, top of the body)
  creases: number[]; // z of the roofline's creases, kept as stations
  windshield: [number, number]; // z ranges of glass on the roof strip
  backlight: [number, number];
  windows: [number, number][]; // side windows front to back; the pillars between them are blacked out
  doorGaps: number[];
  tailY: number; // middle of the tail lamps
  cladding?: number; // unpainted plastic along the sills and arches up to this height
  rails?: boolean; // roof rails
}

const SEDAN: BodySpec = {
  zf: -2.27,
  zr: 2.27,
  w: 0.9,
  endR: 0.07,
  wheelF: -1.35,
  wheelR: 1.35,
  wheelX: 0.8,
  wheelRad: 0.34,
  lift: 0,
  tumble: 0.26,
  // Hood, windshield, roof, rear window, trunk.
  roofline: [
    [-2.27, 0.67], [-2.12, 0.765], [-1.5, 0.85], [-0.92, 0.93], [-0.76, 0.975], [-0.1, 1.4],
    [0.2, 1.445], [0.6, 1.45], [0.95, 1.42], [1.55, 1.04], [1.75, 1.02], [2.15, 1.0], [2.27, 0.93],
  ],
  creases: [-0.76, -0.1, 0.95, 1.55],
  windshield: [-0.74, -0.12],
  backlight: [0.97, 1.52],
  windows: [[-0.58, 0.27], [0.39, 1.22]],
  doorGaps: [-0.6, 0.33, 1.27],
  tailY: 0.835,
};

/** Traffic body styles: Baku's streets are full of SUVs, compact hatchbacks and aubergine London-style cabs besides sedans. */
export const BODY_STYLES = {
  sedan: SEDAN,
  // A big body-on-frame SUV: tall, square-shouldered, upright tailgate.
  suv: {
    zf: -2.4,
    zr: 2.38,
    w: 0.95,
    endR: 0.08,
    wheelF: -1.42,
    wheelR: 1.4,
    wheelX: 0.83,
    wheelRad: 0.38,
    lift: 0.14,
    tumble: 0.12,
    roofline: [
      [-2.4, 0.86], [-2.27, 0.99], [-1.7, 1.08], [-1.08, 1.15], [-0.92, 1.19], [-0.22, 1.74],
      [0.15, 1.8], [1.4, 1.8], [2.12, 1.77], [2.3, 1.3], [2.38, 1.08],
    ],
    creases: [-0.92, -0.22, 2.12, 2.3],
    windshield: [-0.9, -0.24],
    backlight: [2.14, 2.29],
    windows: [[-0.82, 0.3], [0.4, 1.35], [1.45, 2.0]],
    doorGaps: [-0.84, 0.35, 1.38],
    tailY: 1.0,
    cladding: 0.6,
    rails: true,
  },
  // A compact five-door hatchback.
  hatch: {
    zf: -2.02,
    zr: 2.02,
    w: 0.86,
    endR: 0.07,
    wheelF: -1.24,
    wheelR: 1.26,
    wheelX: 0.76,
    wheelRad: 0.31,
    lift: 0.03,
    tumble: 0.22,
    roofline: [
      [-2.02, 0.69], [-1.9, 0.79], [-1.35, 0.87], [-0.85, 0.94], [-0.7, 0.98], [-0.05, 1.44],
      [0.3, 1.48], [1.15, 1.47], [1.62, 1.4], [1.92, 1.06], [2.02, 0.95],
    ],
    creases: [-0.7, -0.05, 1.62, 1.92],
    windshield: [-0.68, -0.07],
    backlight: [1.64, 1.9],
    windows: [[-0.6, 0.3], [0.4, 1.25], [1.32, 1.58]],
    doorGaps: [-0.62, 0.35, 1.3],
    tailY: 0.9,
  },
  // The tall, upright London-style cab Baku runs as its taxi.
  cab: {
    zf: -2.29,
    zr: 2.29,
    w: 0.88,
    endR: 0.1,
    wheelF: -1.44,
    wheelR: 1.44,
    wheelX: 0.77,
    wheelRad: 0.33,
    lift: 0.07,
    tumble: 0.1,
    roofline: [
      [-2.29, 0.78], [-2.15, 0.92], [-1.6, 1.0], [-1.12, 1.06], [-0.98, 1.1], [-0.55, 1.76],
      [-0.3, 1.81], [1.6, 1.81], [2.02, 1.74], [2.22, 1.36], [2.29, 1.12],
    ],
    creases: [-0.98, -0.55, 2.02, 2.22],
    windshield: [-0.96, -0.57],
    backlight: [2.04, 2.21],
    windows: [[-0.85, -0.05], [0.1, 1.15], [1.25, 1.9]],
    doorGaps: [-0.9, 0.0, 1.2],
    tailY: 0.95,
  },
} satisfies Record<string, BodySpec>;
export type BodyStyle = keyof typeof BODY_STYLES;

/** The body being built. Module-private and only swapped for the duration of a synchronous build. */
let S: BodySpec = SEDAN;

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

function table(points: [number, number][], z: number): number {
  if (z <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [z1, y1] = points[i];
    if (z <= z1) {
      const [z0, y0] = points[i - 1];
      return y0 + ((y1 - y0) * (z - z0)) / (z1 - z0);
    }
  }
  return points[points.length - 1][1];
}

/** The roofline, lightly smoothed so the creases are soft but still read. */
function topY(z: number): number {
  let s = 0;
  for (let k = -2; k <= 2; k++) s += table(S.roofline, Math.min(Math.max(z + k * 0.035, S.zf), S.zr));
  return s / 5;
}

/** Underside: bumpers lift toward the ends, and the wheel arches cut up into the sides. */
function bottomY(z: number): number {
  const base = 0.22 + S.lift;
  let y = base + 0.08 * smoothstep(-S.zf - 0.42, -S.zf, -z) + 0.12 * smoothstep(S.zr - 0.47, S.zr, z);
  const archTop = 2 * S.wheelRad + 0.08 + S.lift * 0.5;
  for (const zc of [S.wheelF, S.wheelR]) {
    const d = Math.abs(z - zc) / (S.wheelRad + 0.1);
    if (d < 1) y = Math.max(y, base + (archTop - base) * Math.sqrt(1 - d * d));
  }
  return y;
}

const beltY = (z: number): number => 0.965 + S.lift + 0.05 * smoothstep(-0.8, 1.6, z);
/** How far along from the middle toward the nose (z < 0) or tail, 0 to 1. */
const endward = (z: number): number => (z < 0 ? z / S.zf : z / S.zr);
/** Plan view: the body narrows toward the nose and tail. */
const halfWidth = (z: number): number => {
  const e = smoothstep(0.64, 1, endward(z));
  return S.w * (1 - 0.1 * e * e);
};
/** Below the belt the doors bulge out a little around y = 0.6. */
const sideX = (y: number, w: number): number => {
  const t = (y - 0.6 - S.lift) / 0.42;
  return w * (0.955 + 0.045 * Math.max(0, 1 - t * t));
};
/** The nose and tail curve back at the corners (plan view). */
const bow = (x: number): number => 0.16 * (x / S.w) ** 2;

// Labels of the cross-section strips, from the underside to the roof's middle.
const BOTTOM = 0, ROCKER = 1, LOWER = 2, BELT = 3, UPPER = 4, CORNER = 5, TOP = 6, END = 7;

interface Half {
  x: number[];
  y: number[];
  seg: number[];
}

function halfSection(z: number): Half {
  const yb = bottomY(z);
  const yt = topY(z);
  const w = halfWidth(z);
  const rb = 0.07;
  const rt = Math.min(0.075, (yt - yb) * 0.3);
  const belt = beltY(z);
  const ys = yt - rt; // top of the straight side
  const yLowTop = Math.min(belt, ys);
  const h: Half = { x: [], y: [], seg: [] };
  const push = (px: number, py: number, s: number): void => {
    h.x.push(px);
    h.y.push(py);
    h.seg.push(s);
  };
  const y0 = yb + rb;
  const xb = sideX(y0, w) - rb;
  push(0, yb, BOTTOM);
  push(xb * 0.5, yb, BOTTOM);
  for (let k = 0; k < 4; k++) {
    const a = -Math.PI / 2 + (k / 4) * (Math.PI / 2);
    push(xb + rb * Math.cos(a), y0 + rb * Math.sin(a), ROCKER);
  }
  for (let k = 0; k < 6; k++) {
    const py = y0 + ((yLowTop - y0) * k) / 6;
    push(sideX(py, w), py, LOWER);
  }
  push(sideX(yLowTop, w), yLowTop, BELT);
  // The glasshouse leans in (tumblehome) above the belt.
  const hasUpper = ys > belt;
  const xUp = (py: number): number => w * (0.955 - (S.tumble * (py - belt)) / 0.45);
  const yU0 = Math.min(belt + 0.025, ys);
  for (let k = 0; k < 5; k++) {
    if (hasUpper) {
      const py = yU0 + ((ys - yU0) * k) / 5;
      push(xUp(py), py, UPPER);
    } else {
      push(sideX(ys, w), ys, UPPER);
    }
  }
  const xs = hasUpper ? xUp(ys) : sideX(ys, w);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * (Math.PI / 2);
    push(xs - rt + rt * Math.cos(a), ys + rt * Math.sin(a), CORNER);
  }
  const xt = xs - rt;
  for (let k = 0; k < 4; k++) {
    const px = xt * (1 - k / 4);
    push(px, yt + 0.012 * (1 - (px / xt) ** 2), TOP);
  }
  push(0, yt + 0.012, END);
  return h;
}

/** Full ring (right half bottom to top, then the left half back down) as x, y pairs. */
function ring(h: Half): number[] {
  const half = h.x.length;
  const out: number[] = [];
  for (let k = 0; k < half; k++) out.push(h.x[k], h.y[k]);
  for (let k = half - 2; k >= 1; k--) out.push(-h.x[k], h.y[k]);
  return out;
}
/** Strip label for the quad from ring point j to j + 1. */
const labelOf = (h: Half, j: number): number => {
  const half = h.x.length;
  return j < half - 1 ? h.seg[j] : h.seg[half * 2 - 3 - j];
};

/** A coarser section: only the listed points of the full one (for traffic cars). */
function reduceHalf(h: Half, keep: number[]): Half {
  return { x: keep.map((k) => h.x[k]), y: keep.map((k) => h.y[k]), seg: keep.map((k) => h.seg[k]) };
}

interface ShellOptions {
  keep?: number[]; // section points to keep (all when absent)
  step: number; // spacing of plain stations along the body, m
  archSteps: number; // stations around each wheel arch, per side
  ends: number; // stations rounding the nose and tail faces
  gaps: boolean; // door gap strips
}
const HIGH: ShellOptions = { step: 0.055, archSteps: 12, ends: 5, gaps: true };

/** Moves every ring point inward (toward the section's middle) by d. */
function inset(r: number[], d: number): number[] {
  if (d <= 0) return r;
  const N = r.length / 2;
  let cx = 0;
  let cy = 0;
  for (let j = 0; j < N; j++) {
    cx += r[j * 2];
    cy += r[j * 2 + 1];
  }
  cx /= N;
  cy /= N;
  const out = r.slice();
  let lastNx = 0;
  let lastNy = 1;
  for (let j = 0; j < N; j++) {
    // Tangent from the nearest distinct neighbours (some points coincide).
    let a = (j + N - 1) % N;
    let b = (j + 1) % N;
    for (let s = 0; s < 4 && Math.hypot(r[a * 2] - r[j * 2], r[a * 2 + 1] - r[j * 2 + 1]) < 1e-4; s++) a = (a + N - 1) % N;
    for (let s = 0; s < 4 && Math.hypot(r[b * 2] - r[j * 2], r[b * 2 + 1] - r[j * 2 + 1]) < 1e-4; s++) b = (b + 1) % N;
    const tx = r[b * 2] - r[a * 2];
    const ty = r[b * 2 + 1] - r[a * 2 + 1];
    const len = Math.hypot(tx, ty);
    let nx = lastNx;
    let ny = lastNy;
    if (len > 1e-6) {
      nx = -ty / len;
      ny = tx / len;
      if (nx * (cx - r[j * 2]) + ny * (cy - r[j * 2 + 1]) < 0) {
        nx = -nx;
        ny = -ny;
      }
    }
    lastNx = nx;
    lastNy = ny;
    out[j * 2] += nx * d;
    out[j * 2 + 1] += ny * d;
  }
  return out;
}

// Material slots of the body.
const PAINT = 0, GLASS = 1, TRIM = 2, HEAD = 3, TAIL = 4, CHROME = 5;

function zoneOf(label: number, zc: number, yc: number, xc: number): number {
  const side = label === LOWER || label === BELT || label === CORNER;
  if (side && zc < S.zf + 0.32 && yc > 0.57 + S.lift && yc < 0.68 + S.lift && xc > 0.47 * S.w) return HEAD;
  if (side && zc > S.zr - 0.2 && Math.abs(yc - S.tailY) < 0.065 && xc > 0.4 * S.w) return TAIL;
  const win = S.windows;
  const first = win[0][0];
  const last = win[win.length - 1][1];
  switch (label) {
    case BOTTOM:
    case ROCKER:
      return TRIM;
    case LOWER:
      if (yc < (S.cladding ?? 0)) return TRIM;
      return S.doorGaps.some((g) => Math.abs(zc - g) < 0.007) && yc > 0.3 + S.lift && yc < 0.97 + S.lift ? TRIM : PAINT;
    case BELT:
      return zc > first - 0.04 && zc < last + 0.04 ? CHROME : PAINT;
    case UPPER:
      if (win.some(([a, b]) => zc > a && zc < b)) return GLASS;
      return zc > first && zc < last ? TRIM : PAINT; // pillars between the windows
    case TOP:
      if (zc > S.windshield[0] && zc < S.windshield[1]) return GLASS;
      if (zc > S.backlight[0] && zc < S.backlight[1]) return GLASS;
      return PAINT;
    default:
      return PAINT;
  }
}

function stationList(o: ShellOptions): { z: number; base: number; d: number }[] {
  const list: { z: number; base: number; d: number }[] = [];
  for (let k = 0; k <= o.ends; k++) {
    const phi = (Math.PI / 2) * (1 - k / o.ends);
    list.push({ z: S.zf + S.endR - S.endR * Math.sin(phi), base: S.zf + S.endR, d: S.endR - S.endR * Math.cos(phi) });
  }
  const keys = [...S.creases, ...S.windows.flat(), ...S.windshield, ...S.backlight];
  if (o.gaps) for (const g of S.doorGaps) keys.push(g - 0.006, g + 0.006);
  for (const zc of [S.wheelF, S.wheelR]) for (let k = -o.archSteps; k <= o.archSteps; k++) keys.push(zc + (k / o.archSteps) * (S.wheelRad + 0.12));
  for (let z = S.zf + S.endR + o.step; z < S.zr - S.endR - 0.02; z += o.step) keys.push(z);
  keys.sort((a, b) => a - b);
  let last = S.zf + S.endR;
  for (const z of keys) {
    if (z <= S.zf + S.endR + 0.004 || z >= S.zr - S.endR - 0.004 || z - last < 0.004) continue;
    list.push({ z, base: z, d: 0 });
    last = z;
  }
  for (let k = 0; k <= o.ends; k++) {
    const phi = (Math.PI / 2) * (k / o.ends);
    list.push({ z: S.zr - S.endR + S.endR * Math.sin(phi), base: S.zr - S.endR, d: S.endR - S.endR * Math.cos(phi) });
  }
  return list;
}

function buildBody(o: ShellOptions = HIGH): { body: BufferGeometry; front: number[]; rear: number[] } {
  const stations = stationList(o);
  let N = 0;
  const pos: number[] = [];
  const halves: Half[] = [];
  let front: number[] = [];
  let rear: number[] = [];
  stations.forEach((s, i) => {
    const full = halfSection(s.base);
    const h = o.keep ? reduceHalf(full, o.keep) : full;
    halves.push(h);
    const r = inset(ring(h), s.d);
    N = r.length / 2;
    // Front: corners pulled back (+z); rear: corners pulled forward (-z).
    const e = smoothstep(0.68, 1, endward(s.base)) * Math.sign(s.base);
    const ring3: number[] = [];
    for (let j = 0; j < N; j++) ring3.push(r[j * 2], r[j * 2 + 1], s.z - bow(r[j * 2]) * e);
    pos.push(...ring3);
    if (i === 0) front = ring3;
    if (i === stations.length - 1) rear = ring3;
  });

  const groups: number[][] = [[], [], [], [], [], []];
  for (let i = 0; i < stations.length - 1; i++) {
    const h = halves[i + 1];
    for (let j = 0; j < N; j++) {
      const a = i * N + j;
      const b = i * N + ((j + 1) % N);
      const c = (i + 1) * N + ((j + 1) % N);
      const d = (i + 1) * N + j;
      let yc = 0;
      let xc = 0;
      for (const v of [a, b, c, d]) {
        xc += Math.abs(pos[v * 3]) / 4;
        yc += pos[v * 3 + 1] / 4;
      }
      const m = zoneOf(labelOf(h, j), (stations[i].z + stations[i + 1].z) / 2, yc, xc);
      groups[m].push(a, c, b, a, d, c);
    }
  }
  const index: number[] = [];
  const geo = new BufferGeometry();
  groups.forEach((g, m) => {
    geo.addGroup(index.length, g.length, m);
    index.push(...g);
  });
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  // Make sure the winding faces outward (the roof's middle must face up).
  const mid = Math.floor(stations.length / 2) * N + (N / 2);
  if (geo.getAttribute('normal').getY(mid) < 0) {
    for (let t = 0; t < index.length; t += 3) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
    geo.setIndex(index);
    geo.computeVertexNormals();
  }
  return { body: geo, front, rear };
}

/** Flat end face filling a ring, facing -z (front) or +z (rear). */
function capGeometry(ring3: number[], facing: 1 | -1): BufferGeometry {
  const N = ring3.length / 3;
  const pts: Vector2[] = [];
  const pos: number[] = [];
  for (let j = 0; j < N; j++) {
    const x = ring3[j * 3];
    const y = ring3[j * 3 + 1];
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(prev.x - x, prev.y - y) < 1e-4) continue;
    pts.push(new Vector2(x, y));
    pos.push(x, y, ring3[j * 3 + 2]);
  }
  const tris = ShapeUtils.triangulateShape(pts, []);
  const index: number[] = [];
  for (const [a, b, c] of tris) {
    // Orient by the 2D winding so the face points along `facing`.
    const cross = (pts[b].x - pts[a].x) * (pts[c].y - pts[a].y) - (pts[b].y - pts[a].y) * (pts[c].x - pts[a].x);
    if (cross * facing > 0) index.push(a, b, c);
    else index.push(a, c, b);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** An Azerbaijani number plate: white, the flag and "AZ" on the left. */
function plateTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 56;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f4f0';
  g.fillRect(0, 0, 256, 56);
  g.strokeStyle = '#111';
  g.lineWidth = 3;
  g.strokeRect(2, 2, 252, 52);
  const bands = ['#0092bc', '#e4002b', '#00af66'];
  bands.forEach((col, i) => {
    g.fillStyle = col;
    g.fillRect(10, 9 + i * 7, 26, 7);
  });
  g.fillStyle = '#111';
  g.font = 'bold 15px Arial, sans-serif';
  g.textAlign = 'center';
  g.fillText('AZ', 23, 48);
  g.font = 'bold 34px Arial, sans-serif';
  g.fillText('10-BB-042', 148, 40);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A thin box laid on the curved nose or tail, split so it follows the curve (geometry in car space). */
function stripGeometries(width: number, height: number, depth: number, y: number, facing: 1 | -1, pieces = 1, x0 = 0): BufferGeometry[] {
  const zEnd = facing < 0 ? S.zf : S.zr;
  const pw = width / pieces;
  const out: BufferGeometry[] = [];
  for (let k = 0; k < pieces; k++) {
    const x = x0 - width / 2 + pw * (k + 0.5);
    const z = zEnd - facing * bow(x) + facing * (depth / 2 - 0.006);
    out.push(new BoxGeometry(pw + 0.002, height, depth).rotateY(facing * Math.atan((0.32 * x) / (S.w * S.w))).translate(x, y, z));
  }
  return out;
}

function faceStrip(parent: Object3D, width: number, height: number, depth: number, y: number, material: Material, facing: 1 | -1, pieces = 1, x0 = 0): void {
  for (const g of stripGeometries(width, height, depth, y, facing, pieces, x0)) parent.add(part(g, material));
}

function createWheel(tire: Material, rim: Material, dark: Material, disc: Material): Object3D {
  // Tire: a rounded sidewall turned around the axle.
  const profile = [
    [0.235, -0.1], [0.29, -0.112], [0.322, -0.106], [0.337, -0.088], [0.34, -0.045], [0.34, 0.045],
    [0.337, 0.088], [0.322, 0.106], [0.29, 0.112], [0.235, 0.1],
  ].map(([r, y]) => new Vector2(r, y));
  const wheel = new Group();
  wheel.add(part(new LatheGeometry(profile, 32).rotateZ(Math.PI / 2), tire));
  // Rim barrel and lip, dark well, brake disc, five double spokes and a centre cap (outer face on +x).
  wheel.add(part(new CylinderGeometry(0.236, 0.236, 0.19, 28, 1, true).rotateZ(Math.PI / 2), dark));
  wheel.add(part(new TorusGeometry(0.228, 0.011, 6, 32).rotateY(Math.PI / 2), rim, 0.085));
  wheel.add(part(new CylinderGeometry(0.225, 0.225, 0.01, 28).rotateZ(Math.PI / 2), dark, -0.02));
  wheel.add(part(new CylinderGeometry(0.155, 0.155, 0.02, 24).rotateZ(Math.PI / 2), disc, 0.0));
  for (let k = 0; k < 5; k++) {
    for (const off of [-0.11, 0.11]) {
      const spoke = part(new BoxGeometry(0.022, 0.19, 0.03), rim);
      const a = (k / 5) * Math.PI * 2 + off;
      spoke.position.set(0.075, Math.cos(a) * 0.125, Math.sin(a) * 0.125);
      spoke.rotation.x = a;
      wheel.add(spoke);
    }
  }
  wheel.add(part(new CylinderGeometry(0.05, 0.055, 0.04, 16).rotateZ(Math.PI / 2), rim, 0.08));
  return wheel;
}

export function createCarModel(): VehicleModel {
  const paint = new MeshPhysicalMaterial({ color: '#e7e8e9', metalness: 0.25, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.05 });
  const glass = new MeshPhysicalMaterial({ color: '#0b1015', metalness: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.03 });
  const trim = mat('#141516', 0.5);
  // Smoked lamp housings with a slim running-light strip inside.
  const lens = new MeshPhysicalMaterial({ color: '#1b1f24', metalness: 0.7, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.02 });
  const drl = new MeshStandardMaterial({ color: '#ffffff', emissive: '#fff6e6', emissiveIntensity: 1.6, roughness: 0.2 });
  const tail = new MeshStandardMaterial({ color: '#5e0a0a', emissive: '#c4120e', emissiveIntensity: 0.75, roughness: 0.15 });
  const chrome = mat('#d6dade', 0.14, 1);
  const tire = mat('#161617', 0.92);
  const rim = mat('#c3c6ca', 0.25, 0.85);
  const dark = mat('#1d1f21', 0.7, 0.2);
  const disc = mat('#6f7276', 0.45, 0.7);
  const plate = new MeshStandardMaterial({ map: plateTexture(), roughness: 0.4 });
  const caliper = mat('#8e1b17', 0.5);
  addSkyReflection(paint, 0.7);
  addSkyReflection(glass, 0.9);
  addSkyReflection(lens, 0.8);
  for (const m of [chrome, rim]) addSkyReflection(m, 0.75);

  const root = new Group();
  const body = new Group();
  root.add(body);

  const { body: shell, front, rear } = buildBody();
  const bodyMesh = new Mesh(shell, [paint, glass, trim, lens, tail, chrome]);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  body.add(bodyMesh);
  // The same shell seen from inside (door cards, pillars, headliner) for the
  // first-person view; the window strips stay open.
  const interior = mat('#2b2c2e', 0.9);
  interior.side = BackSide;
  const headliner = mat('#6b6964', 0.95);
  headliner.side = BackSide;
  const open = new MeshBasicMaterial({ visible: false });
  const inside = new Mesh(shell, [headliner, open, interior, interior, interior, interior]);
  body.add(inside);
  body.add(part(capGeometry(front, -1), paint), part(capGeometry(rear, 1), paint));
  // Underbody between the wheels, so the arches don't show daylight.
  body.add(part(new BoxGeometry(1.36, 0.06, 3.7), dark, 0, 0.25, 0));

  // Nose: grille with a chrome bar, lower intake, plate, headlamp inner ends.
  faceStrip(body, 0.86, 0.13, 0.03, 0.51, trim, -1, 5);
  faceStrip(body, 0.88, 0.016, 0.035, 0.585, chrome, -1, 5);
  faceStrip(body, 1.08, 0.08, 0.025, 0.335, trim, -1, 5);
  for (const sx of [-1, 1]) {
    faceStrip(body, 0.24, 0.05, 0.025, 0.612, lens, -1, 2, sx * 0.58);
    faceStrip(body, 0.22, 0.012, 0.032, 0.598, drl, -1, 2, sx * 0.58);
    // Projector lenses.
    for (const k of [0.5, 0.66]) {
      const x = sx * k;
      const p = part(new CylinderGeometry(0.022, 0.022, 0.02, 16).rotateX(Math.PI / 2), chrome, x, 0.622, S.zf + bow(x) - 0.012);
      body.add(p);
    }
  }
  faceStrip(body, 0.52, 0.112, 0.012, 0.4, plate, -1, 1);
  // Tail: light bar across the trunk, lamps, plate, diffuser.
  faceStrip(body, 1.3, 0.03, 0.02, 0.8, tail, 1, 7);
  for (const sx of [-1, 1]) faceStrip(body, 0.3, 0.07, 0.025, 0.79, tail, 1, 2, sx * 0.56);
  faceStrip(body, 0.52, 0.112, 0.012, 0.6, plate, 1, 1);
  faceStrip(body, 1.2, 0.09, 0.03, 0.37, trim, 1, 5);
  faceStrip(body, 0.16, 0.018, 0.022, 0.37, chrome, 1, 1, -0.45);

  // Mirrors on stalks at the A-pillar base, chrome door handles.
  for (const sx of [-1, 1]) {
    const housing = part(new SphereGeometry(1, 16, 10), paint, sx * 0.97, 1.03, -0.56);
    housing.scale.set(0.1, 0.06, 0.055);
    body.add(housing);
    body.add(part(new BoxGeometry(0.1, 0.03, 0.05), trim, sx * 0.9, 1.0, -0.58));
    const glassFace = part(new SphereGeometry(1, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), chrome, sx * 0.97, 1.03, -0.53);
    glassFace.scale.set(0.085, 0.048, 0.02);
    glassFace.rotation.x = -Math.PI / 2;
    body.add(glassFace);
    for (const z of [-0.05, 0.92]) body.add(part(new BoxGeometry(0.02, 0.026, 0.13), chrome, sx * (sideX(0.9, S.w) + 0.006), 0.9, z));
  }

  // Inside, for the first-person view: dashboard, instrument glow, steering wheel.
  const dashMat = mat('#2e2f31', 0.85);
  body.add(part(new BoxGeometry(1.56, 0.1, 0.26), dashMat, 0, 0.9, -0.62));
  body.add(part(new BoxGeometry(1.5, 0.03, 0.08), mat('#3a3b3d', 0.8), 0, 0.84, -0.47)); // trim strip
  body.add(part(new BoxGeometry(0.34, 0.07, 0.07), dashMat, -0.37, 0.97, -0.56)); // cluster hood
  body.add(part(new BoxGeometry(0.28, 0.05, 0.01), new MeshStandardMaterial({ color: '#07090c', emissive: '#7fb6ff', emissiveIntensity: 0.06, roughness: 0.2 }), -0.37, 0.965, -0.52));
  body.add(part(new BoxGeometry(0.24, 0.15, 0.015), new MeshStandardMaterial({ color: '#050608', emissive: '#2a3a55', emissiveIntensity: 0.12, roughness: 0.1 }), 0, 0.98, -0.6)); // centre screen
  body.add(part(new BoxGeometry(0.22, 0.12, 0.6), dashMat, 0, 0.62, -0.2)); // centre console
  const steeringWheel = new Group();
  steeringWheel.position.set(-0.37, 0.98, -0.4);
  steeringWheel.rotation.x = -0.4;
  steeringWheel.add(part(new TorusGeometry(0.18, 0.016, 8, 32), trim));
  steeringWheel.add(part(new CylinderGeometry(0.055, 0.055, 0.04, 16).rotateX(Math.PI / 2), trim));
  for (const a of [Math.PI / 2, -Math.PI / 6, Math.PI + Math.PI / 6]) {
    const spoke = part(new BoxGeometry(0.15, 0.025, 0.012), trim, Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0);
    spoke.rotation.z = a;
    steeringWheel.add(spoke);
  }
  body.add(steeringWheel);

  const wheels: Object3D[] = [];
  const steering: Object3D[] = [];
  for (const [x, z] of [[-S.wheelX, S.wheelF], [S.wheelX, S.wheelF], [-S.wheelX, S.wheelR], [S.wheelX, S.wheelR]] as const) {
    const pivot = new Group(); // steers
    pivot.position.set(x, S.wheelRad, z);
    const spin = new Group(); // spins
    const wheel = createWheel(tire, rim, dark, disc);
    if (x < 0) wheel.rotation.y = Math.PI; // outer face outward on the left too
    spin.add(wheel);
    pivot.add(spin);
    // The brake caliper stays put while the wheel turns.
    pivot.add(part(new BoxGeometry(0.05, 0.08, 0.1), caliper, Math.sign(x) * 0.02, 0.1, -0.09));
    root.add(pivot);
    wheels.push(spin);
    if (z < 0) steering.push(pivot);
  }
  return { root, body, wheels, steering, hideInFirstPerson: [] };
}

// ---------------------------------------------------------------------------
// Traffic: the same sedan as one merged geometry, at two coarser levels.

/** Material slots of the traffic car geometry, in group order. */
/** Material slots of traffic geometry, in the order traffic's materials come in ('cabin': bus windows lit inside at night). */
export const TRAFFIC_SLOTS = ['paint', 'glass', 'trim', 'lens', 'tail', 'chrome', 'plate', 'lamp', 'cabin'] as const;
const PLATE = 6;
const LAMP = 7;
const MID: ShellOptions = { keep: [0, 2, 4, 6, 8, 10, 12, 13, 15, 18, 20, 22, 25, 27], step: 0.32, archSteps: 4, ends: 2, gaps: false };
const LOW: ShellOptions = { keep: [0, 3, 6, 9, 12, 13, 16, 19, 22, 25, 27], step: 0.65, archSteps: 2, ends: 1, gaps: false };

/** A side profile (z, y) pushed out across the car's width, centered on x = 0. */
function prism(profile: [number, number][], width: number): BufferGeometry {
  const shape = new Shape(profile.map(([z, y]) => new Vector2(z, y)));
  return new ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 1 })
    .rotateY(-Math.PI / 2)
    .translate(width / 2, 0, 0);
}

/** The distant car: body, glasshouse and roof as three prisms on four blocks, about 150 triangles. */
function farCar(lists: BufferGeometry[][]): void {
  const belt = S.roofline.slice(0, 5).concat(S.roofline.slice(9));
  lists[PAINT].push(prism([...belt, [S.zr, 0.3], [S.zf, 0.3]], S.w * 1.96));
  lists[GLASS].push(prism(S.roofline.slice(4, 10), S.w * 1.66));
  lists[PAINT].push(prism([[-0.1, 1.385], [-0.1, 1.405], [0.2, 1.45], [0.6, 1.455], [0.95, 1.425], [0.95, 1.4]], S.w * 1.68));
  for (const x of [-S.wheelX, S.wheelX]) {
    for (const z of [S.wheelF, S.wheelR]) lists[TRIM].push(new BoxGeometry(0.24, S.wheelRad * 1.8, S.wheelRad * 1.8).translate(x, S.wheelRad, z));
  }
  for (const sx of [-1, 1]) {
    // Oversized, so they still read as points of light from far away at night.
    lists[LAMP].push(new BoxGeometry(0.36, 0.14, 0.06).translate(sx * 0.58, 0.64, S.zf + 0.02));
    lists[TAIL].push(new BoxGeometry(0.38, 0.14, 0.06).translate(sx * 0.56, 0.84, S.zr - 0.02));
  }
}

export function createTrafficCarGeometry(detail: 'mid' | 'low' | 'far', style: BodyStyle = 'sedan'): BufferGeometry {
  const lists: BufferGeometry[][] = TRAFFIC_SLOTS.map(() => []);
  S = BODY_STYLES[style];
  try {
    if (detail === 'far') farCar(lists);
    else nearCar(lists, detail, style);
  } finally {
    S = SEDAN;
  }
  return mergeTrafficSlots(lists);
}

/** One geometry from per-slot part lists (in TRAFFIC_SLOTS order), with a group per slot. */
export function mergeTrafficSlots(lists: BufferGeometry[][]): BufferGeometry {
  const merged = lists.map((list) => {
    const parts = list.map((g) => {
      const n = g.index ? g.toNonIndexed() : g;
      for (const name of Object.keys(n.attributes)) if (name !== 'position' && name !== 'normal') n.deleteAttribute(name);
      return n;
    });
    if (!parts.length) {
      const empty = new BufferGeometry();
      empty.setAttribute('position', new Float32BufferAttribute(new Float32Array(9), 3));
      empty.setAttribute('normal', new Float32BufferAttribute(new Float32Array(9), 3));
      return empty;
    }
    return mergeGeometries(parts)!;
  });
  // Shared corners get one vertex, so the GPU shades each only once.
  const geo = mergeVertices(mergeGeometries(merged, true)!);
  geo.computeBoundingSphere();
  return geo;
}

/** Alloy wheel face: a rim lip, five spokes and a hub on the tire's outer side (x sign sx). */
function wheelFace(lists: BufferGeometry[][], sx: number, z: number): void {
  const R = S.wheelRad;
  const x = sx * (S.wheelX + 0.112);
  const outward = (g: BufferGeometry): BufferGeometry => g.rotateY((sx * Math.PI) / 2).translate(x, R, z);
  lists[CHROME].push(outward(new RingGeometry(R * 0.58, R * 0.67, 14)));
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    lists[CHROME].push(new BoxGeometry(0.018, R * 0.5, 0.05).translate(0, R * 0.31, 0).rotateX(a).translate(x - sx * 0.008, R, z));
  }
  lists[CHROME].push(new CylinderGeometry(R * 0.14, R * 0.14, 0.03, 8).rotateZ(Math.PI / 2).translate(x - sx * 0.006, R, z));
}

function nearCar(lists: BufferGeometry[][], detail: 'mid' | 'low', style: BodyStyle): void {
  const o = detail === 'mid' ? MID : LOW;
  const { body, front, rear } = buildBody(o);
  const index = body.getIndex()!;
  for (const g of body.groups) {
    if (!g.count) continue;
    const sub = new BufferGeometry();
    sub.setAttribute('position', body.getAttribute('position'));
    sub.setAttribute('normal', body.getAttribute('normal'));
    sub.setIndex(Array.from(index.array.slice(g.start, g.start + g.count)));
    lists[g.materialIndex ?? 0].push(sub.toNonIndexed());
  }
  lists[PAINT].push(capGeometry(front, -1).toNonIndexed(), capGeometry(rear, 1).toNonIndexed());
  const strips = (slot: number, ...args: Parameters<typeof stripGeometries>): void => {
    lists[slot].push(...stripGeometries(...args));
  };
  // Nose and tail details sit at the same heights over the body's ride height, scaled to its width.
  const k = S.w / 0.9;
  const up = S.lift;
  const tail = S.tailY;
  strips(TRIM, 0.86 * k, 0.13, 0.03, 0.51 + up, -1, 3);
  strips(TRIM, 1.08 * k, 0.08, 0.025, 0.335 + up, -1, 3);
  strips(TRIM, 1.2 * k, 0.09, 0.03, 0.37 + up, 1, 3);
  for (const sx of [-1, 1]) {
    strips(HEAD, 0.24, 0.05, 0.025, 0.612 + up, -1, 1, sx * 0.58 * k);
    strips(LAMP, 0.22, 0.014, 0.032, 0.598 + up, -1, 1, sx * 0.58 * k);
    strips(TAIL, 0.3, 0.07, 0.025, tail - 0.045, 1, 1, sx * 0.56 * k);
  }
  strips(TAIL, 1.3 * k, 0.03, 0.02, tail - 0.035, 1, 4);
  strips(PLATE, 0.52, 0.112, 0.012, 0.4 + up, -1);
  strips(PLATE, 0.52, 0.112, 0.012, tail - 0.235, 1);
  const mid = detail === 'mid';
  const sides = mid ? 14 : 6;
  for (const x of [-S.wheelX, S.wheelX]) {
    for (const z of [S.wheelF, S.wheelR]) {
      lists[TRIM].push(new CylinderGeometry(S.wheelRad, S.wheelRad, 0.22, sides).rotateZ(Math.PI / 2).translate(x, S.wheelRad, z));
      if (mid) wheelFace(lists, Math.sign(x), z);
    }
  }
  if (mid) {
    const zm = S.windows[0][0] + 0.02;
    for (const sx of [-1, 1]) lists[PAINT].push(new BoxGeometry(0.15, 0.09, 0.07).translate(sx * (S.w + 0.035), beltY(zm) + 0.06, zm));
  }
  if (S.rails) {
    const [z0, z1] = [S.windows[0][0] + 0.75, S.windows[S.windows.length - 1][1] - 0.05];
    for (const sx of [-1, 1]) lists[TRIM].push(new BoxGeometry(0.04, 0.05, z1 - z0).translate(sx * 0.6 * S.w, topY((z0 + z1) / 2) + 0.035, (z0 + z1) / 2));
  }
  if (style === 'cab') {
    // The roof sign.
    const roof = topY(-0.2);
    lists[PLATE].push(new BoxGeometry(0.46, 0.11, 0.15).translate(0, roof + 0.07, -0.2));
    lists[TRIM].push(new BoxGeometry(0.5, 0.025, 0.18).translate(0, roof + 0.012, -0.2));
  }
}
