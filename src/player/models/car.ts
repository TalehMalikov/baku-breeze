import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  BackSide,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  SRGBColorSpace,
  ShapeUtils,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  type Material,
} from 'three';
import { mat, part, type VehicleModel } from './kit';

/**
 * A modern four-door sedan, lofted from cross-sections along its length so the
 * body has real curvature: a sloping hood, raked windshield, tumblehome over
 * the doors and a short trunk. The cross-section grid also decides the
 * materials, so windows, pillars, door gaps and the wrap-around lamps have
 * crisp edges without textures.
 */

const ZF = -2.27; // nose
const ZR = 2.27; // tail
const W = 0.9; // half width at the doors
const END_R = 0.07; // rounding of the nose and tail faces
const WHEEL_Z = 1.35;
const WHEEL_X = 0.8;
const WHEEL_R = 0.34;

// Side silhouette (z, top of the body): hood, windshield, roof, rear window, trunk.
const ROOFLINE: [number, number][] = [
  [-2.27, 0.67], [-2.12, 0.765], [-1.5, 0.85], [-0.92, 0.93], [-0.76, 0.975], [-0.1, 1.4],
  [0.2, 1.445], [0.6, 1.45], [0.95, 1.42], [1.55, 1.04], [1.75, 1.02], [2.15, 1.0], [2.27, 0.93],
];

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
  for (let k = -2; k <= 2; k++) s += table(ROOFLINE, Math.min(Math.max(z + k * 0.035, ZF), ZR));
  return s / 5;
}

/** Underside: bumpers lift toward the ends, and the wheel arches cut up into the sides. */
function bottomY(z: number): number {
  let y = 0.22 + 0.08 * smoothstep(1.85, 2.27, -z) + 0.12 * smoothstep(1.8, 2.27, z);
  for (const zc of [-WHEEL_Z, WHEEL_Z]) {
    const d = Math.abs(z - zc) / 0.44;
    if (d < 1) y = Math.max(y, 0.22 + 0.54 * Math.sqrt(1 - d * d));
  }
  return y;
}

const beltY = (z: number): number => 0.965 + 0.05 * smoothstep(-0.8, 1.6, z);
/** Plan view: the body narrows toward the nose and tail. */
const halfWidth = (z: number): number => {
  const e = smoothstep(1.45, 2.27, Math.abs(z));
  return W * (1 - 0.1 * e * e);
};
/** Below the belt the doors bulge out a little around y = 0.6. */
const sideX = (y: number, w: number): number => {
  const t = (y - 0.6) / 0.42;
  return w * (0.955 + 0.045 * Math.max(0, 1 - t * t));
};
/** The nose and tail curve back at the corners (plan view). */
const bow = (x: number): number => 0.16 * (x / W) ** 2;

// Labels of the cross-section strips, from the underside to the roof's middle.
const BOTTOM = 0, ROCKER = 1, LOWER = 2, BELT = 3, UPPER = 4, CORNER = 5, TOP = 6, END = 7;
const HALF = 28; // points in a half section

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
  const xUp = (py: number): number => w * (0.955 - (0.26 * (py - belt)) / 0.45);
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
  const out: number[] = [];
  for (let k = 0; k < HALF; k++) out.push(h.x[k], h.y[k]);
  for (let k = HALF - 2; k >= 1; k--) out.push(-h.x[k], h.y[k]);
  return out;
}
const N = HALF * 2 - 2;
/** Strip label for the quad from ring point j to j + 1. */
const labelOf = (h: Half, j: number): number => (j < HALF - 1 ? h.seg[j] : h.seg[N - 1 - j]);

/** Moves every ring point inward (toward the section's middle) by d. */
function inset(r: number[], d: number): number[] {
  if (d <= 0) return r;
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
const DOOR_GAPS = [-0.6, 0.33, 1.27];
const FRONT_WINDOW: [number, number] = [-0.58, 0.27];
const REAR_WINDOW: [number, number] = [0.39, 1.22];

function zoneOf(label: number, zc: number, yc: number, xc: number): number {
  const side = label === LOWER || label === BELT || label === CORNER;
  if (side && zc < ZF + 0.32 && yc > 0.57 && yc < 0.68 && xc > 0.42) return HEAD;
  if (side && zc > ZR - 0.2 && yc > 0.77 && yc < 0.9 && xc > 0.36) return TAIL;
  switch (label) {
    case BOTTOM:
    case ROCKER:
      return TRIM;
    case LOWER:
      return DOOR_GAPS.some((g) => Math.abs(zc - g) < 0.007) && yc > 0.3 && yc < 0.97 ? TRIM : PAINT;
    case BELT:
      return zc > FRONT_WINDOW[0] - 0.04 && zc < REAR_WINDOW[1] + 0.04 ? CHROME : PAINT;
    case UPPER:
      if (zc > FRONT_WINDOW[1] && zc < REAR_WINDOW[0]) return TRIM; // B-pillar
      if ((zc > FRONT_WINDOW[0] && zc < FRONT_WINDOW[1]) || (zc > REAR_WINDOW[0] && zc < REAR_WINDOW[1])) return GLASS;
      return PAINT;
    case TOP:
      if (zc > -0.74 && zc < -0.12) return GLASS; // windshield
      if (zc > 0.97 && zc < 1.52) return GLASS; // rear window
      return PAINT;
    default:
      return PAINT;
  }
}

function stationList(): { z: number; base: number; d: number }[] {
  const list: { z: number; base: number; d: number }[] = [];
  for (let k = 0; k <= 5; k++) {
    const phi = (Math.PI / 2) * (1 - k / 5);
    list.push({ z: ZF + END_R - END_R * Math.sin(phi), base: ZF + END_R, d: END_R - END_R * Math.cos(phi) });
  }
  const keys = [-0.76, -0.1, 0.95, 1.55, ...FRONT_WINDOW, ...REAR_WINDOW, -0.74, -0.12, 0.97, 1.52];
  for (const g of DOOR_GAPS) keys.push(g - 0.006, g + 0.006);
  for (const zc of [-WHEEL_Z, WHEEL_Z]) for (let k = -12; k <= 12; k++) keys.push(zc + (k / 12) * 0.46);
  for (let z = ZF + END_R + 0.055; z < ZR - END_R - 0.02; z += 0.055) keys.push(z);
  keys.sort((a, b) => a - b);
  let last = ZF + END_R;
  for (const z of keys) {
    if (z <= ZF + END_R + 0.004 || z >= ZR - END_R - 0.004 || z - last < 0.004) continue;
    list.push({ z, base: z, d: 0 });
    last = z;
  }
  for (let k = 0; k <= 5; k++) {
    const phi = (Math.PI / 2) * (k / 5);
    list.push({ z: ZR - END_R + END_R * Math.sin(phi), base: ZR - END_R, d: END_R - END_R * Math.cos(phi) });
  }
  return list;
}

function buildBody(): { body: BufferGeometry; front: number[]; rear: number[] } {
  const stations = stationList();
  const pos: number[] = [];
  const halves: Half[] = [];
  let front: number[] = [];
  let rear: number[] = [];
  stations.forEach((s, i) => {
    const h = halfSection(s.base);
    halves.push(h);
    const r = inset(ring(h), s.d);
    // Front: corners pulled back (+z); rear: corners pulled forward (-z).
    const e = smoothstep(1.55, 2.27, Math.abs(s.base)) * Math.sign(s.base);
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
  const mid = Math.floor(stations.length / 2) * N + (HALF - 1);
  if (geo.getAttribute('normal').getY(mid) < 0) {
    for (let t = 0; t < index.length; t += 3) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
    geo.setIndex(index);
    geo.computeVertexNormals();
  }
  return { body: geo, front, rear };
}

/** Flat end face filling a ring, facing -z (front) or +z (rear). */
function capGeometry(ring3: number[], facing: 1 | -1): BufferGeometry {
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

/** A thin box laid on the curved nose or tail, split so it follows the curve. */
function faceStrip(parent: Object3D, width: number, height: number, depth: number, y: number, material: Material, facing: 1 | -1, pieces = 1, x0 = 0): void {
  const zEnd = facing < 0 ? ZF : ZR;
  const pw = width / pieces;
  for (let k = 0; k < pieces; k++) {
    const x = x0 - width / 2 + pw * (k + 0.5);
    const z = zEnd - facing * bow(x) + facing * (depth / 2 - 0.006);
    const m = part(new BoxGeometry(pw + 0.002, height, depth), material, x, y, z);
    m.rotation.y = facing * Math.atan((0.32 * x) / (W * W));
    parent.add(m);
  }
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
      const p = part(new CylinderGeometry(0.022, 0.022, 0.02, 16).rotateX(Math.PI / 2), chrome, x, 0.622, ZF + bow(x) - 0.012);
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
    for (const z of [-0.05, 0.92]) body.add(part(new BoxGeometry(0.02, 0.026, 0.13), chrome, sx * (sideX(0.9, W) + 0.006), 0.9, z));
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
  for (const [x, z] of [[-WHEEL_X, -WHEEL_Z], [WHEEL_X, -WHEEL_Z], [-WHEEL_X, WHEEL_Z], [WHEEL_X, WHEEL_Z]] as const) {
    const pivot = new Group(); // steers
    pivot.position.set(x, WHEEL_R, z);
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
