import { BufferGeometry, CanvasTexture, Color, ConeGeometry, Float32BufferAttribute, Matrix4, Quaternion, SRGBColorSpace, Vector3 } from 'three';
import { rng } from '../treeCrowns';
import type { DecorBuilder } from './decorBuilder';
import type { FirSpec } from './firTree';
import { DARK, DEEP_RED, GOLD, ICING, LIGHT_BLUE, NAVY, RED, WARM, WAVES, WOOD, boardMatrix, gableRoof, hex, snowflake, star4, star5, type Lights } from './fairParts';

/** The fair's gates and signs, its mascots, and the tree's house and phone tree (fair.ts). */

const v = new Vector3();
const w = new Vector3();
const q = new Quaternion();

/** The mascots, about 2 m tall, facing +z: a polar bear in a red scarf and blue cap, and a penguin in a red scarf and hat. */
export function mascot(b: DecorBuilder, kind: 'bear' | 'penguin'): void {
  const BLACK = hex(0x16181c);
  if (kind === 'bear') {
    const FUR = hex(0xf4f1ea);
    const CAP = hex(0x2a5bc4);
    for (const s of [-1, 1]) b.sphere(s * 0.22, 0.32, 0, 0.21, 0.34, 0.22, FUR, 0.05);
    b.sphere(0, 1.0, 0, 0.5, 0.6, 0.42, FUR, 0.05);
    b.sphere(0, 0.95, 0.2, 0.36, 0.42, 0.26, hex(0xfffdf8), 0.05);
    b.sphere(-0.52, 1.1, 0.05, 0.15, 0.36, 0.15, FUR, 0.05, 0, 0, 0, 0.45);
    b.sphere(0.6, 1.5, 0.05, 0.15, 0.36, 0.15, FUR, 0.05, 0, 0, 0, -2.4);
    b.sphere(0, 1.86, 0.02, 0.36, 0.33, 0.34, FUR, 0.05);
    b.sphere(0, 1.78, 0.3, 0.17, 0.13, 0.15, hex(0xfffdf8), 0.05);
    b.sphere(0, 1.83, 0.45, 0.06, 0.045, 0.04, BLACK, 0.6);
    for (const s of [-1, 1]) {
      b.sphere(s * 0.13, 1.96, 0.3, 0.04, 0.045, 0.03, BLACK, 0.8);
      b.sphere(s * 0.27, 2.1, -0.02, 0.1, 0.1, 0.06, FUR, 0.05);
    }
    b.cylinder(0, 1.56, 0, 0.36, 0.13, RED, 0.1, 0.05, 10);
    b.box(0.16, 1.32, 0.36, 0.12, 0.42, 0.04, RED, 0.1, 0.05, 0, 0.1, 0.15);
    b.cylinder(0, 2.12, -0.01, 0.31, 0.16, CAP, 0.1, 0.05, 10, -0.15);
    b.sphere(0, 2.3, -0.04, 0.12, 0.12, 0.12, ICING, 0.05);
  } else {
    const BODY = hex(0x1b2333);
    const BEAK = hex(0xf09a18);
    b.sphere(0, 0.85, 0, 0.45, 0.75, 0.42, BODY, 0.3);
    b.sphere(0, 0.8, 0.16, 0.36, 0.6, 0.3, ICING, 0.15);
    b.sphere(0, 1.68, 0, 0.34, 0.32, 0.32, BODY, 0.3);
    b.sphere(0, 1.64, 0.14, 0.26, 0.22, 0.21, ICING, 0.15);
    b.sphere(0, 1.6, 0.36, 0.08, 0.06, 0.15, BEAK, 0.3);
    for (const s of [-1, 1]) {
      b.sphere(s * 0.11, 1.74, 0.31, 0.04, 0.045, 0.03, BLACK, 0.8);
      b.sphere(s * 0.48, 1.0, 0, 0.1, 0.42, 0.18, BODY, 0.3, 0, 0, 0, -s * 0.45);
      b.sphere(s * 0.17, 0.07, 0.15, 0.14, 0.06, 0.22, BEAK, 0.3);
    }
    b.cylinder(0, 1.38, 0, 0.35, 0.13, RED, 0.1, 0.05, 10);
    b.box(-0.15, 1.15, 0.38, 0.12, 0.4, 0.04, RED, 0.1, 0.05, 0, 0.1, -0.12);
    b.cylinder(0, 1.98, 0, 0.27, 0.14, RED, 0.1, 0.05, 10);
    b.sphere(0, 2.12, 0, 0.21, 0.2, 0.21, RED, 0.1);
    b.sphere(0, 2.33, 0, 0.1, 0.1, 0.1, ICING, 0.05);
  }
}

/** The arc's text and the gate's round sign, painted once. */
export function paintSigns(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 512;
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, 2048, 512);
  // The arch's lettering (top strip, 2048 x 128).
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'bold 84px Arial, Helvetica, sans-serif';
  const text = 'SOYUQ ƏLLƏR İSTİ ÜRƏK';
  const spread = 26;
  const chars = [...text];
  const widths = chars.map((c) => g.measureText(c).width);
  const total = widths.reduce((s, x) => s + x, 0) + spread * (chars.length - 1);
  let x = 1024 - total / 2;
  chars.forEach((c, i) => {
    g.fillText(c, x + widths[i] / 2, 66);
    x += widths[i] + spread;
  });
  // The round sign (384 x 384 below): white disc, light-blue ring, a penguin in a scarf, the name.
  const cx = 192;
  const cy = 128 + 192;
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(cx, cy, 186, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 14;
  g.strokeStyle = '#8cc0ec';
  g.beginPath();
  g.arc(cx, cy, 176, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#1b2a55';
  g.beginPath();
  g.ellipse(cx, cy - 30, 62, 82, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(cx, cy - 122, 46, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.ellipse(cx, cy - 22, 42, 64, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#f09a18';
  g.beginPath();
  g.moveTo(cx - 12, cy - 118);
  g.lineTo(cx + 12, cy - 118);
  g.lineTo(cx, cy - 98);
  g.fill();
  g.fillStyle = '#d0202a';
  g.fillRect(cx - 50, cy - 84, 100, 16);
  g.fillRect(cx + 18, cy - 74, 16, 44);
  g.fillStyle = '#5b3f9a';
  g.font = 'bold 44px Arial, Helvetica, sans-serif';
  g.fillText('SOYUQ ƏLLƏR', cx, cy + 86);
  g.fillText('İSTİ ÜRƏK', cx, cy + 134);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Quads for the sign material: positions and uvs, from corners in a frame. */
export class SignQuads {
  readonly pos: number[] = [];
  readonly uv: number[] = [];
  /** A quad with corners a (u0, v0), b (u1, v0), c (u1, v1), d (u0, v1), facing the side its winding shows. */
  quad(f: Matrix4, a: number[], bq: number[], c: number[], d: number[], u0: number, v0: number, u1: number, v1: number): void {
    const pts = [a, bq, c, a, c, d].map((p) => v.set(p[0], p[1], p[2]).applyMatrix4(f).toArray());
    const uvs = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v0],
      [u1, v1],
      [u0, v1],
    ];
    for (let i = 0; i < 6; i++) {
      this.pos.push(...pts[i]);
      this.uv.push(...uvs[i]);
    }
  }
  build(): BufferGeometry | null {
    if (!this.pos.length) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere();
    return g;
  }
}

/** The main gate: a navy arch on two pillars with lanterns, white neon along its edges and the fair's name along it. */
export function mainGate(b: DecorBuilder, L: Lights | null, signs: SignQuads | null, f: Matrix4, width: number, low: boolean): void {
  const R = width / 2 + 0.45; // the arc's middle line
  const yc = 3.3;
  const band = 0.9;
  for (const s of [-1, 1]) {
    b.box(s * R, yc / 2, 0, 0.9, yc, 0.9, NAVY, 0.3, 0.05);
    b.box(s * R, 0.08, 0, 1.05, 0.16, 1.05, ICING, 0.3, 0.05);
    b.box(s * R, yc - 0.05, 0, 1.0, 0.1, 1.0, ICING, 0.3, 0.05);
    if (!low) {
      // Lanterns on brackets either side of each pillar.
      for (const zz of [-1, 1]) {
        b.box(s * R, 2.35, zz * 0.62, 0.06, 0.06, 0.35, DARK, 0.6);
        b.box(s * R, 2.18, zz * 0.78, 0.22, 0.32, 0.22, WARM, 0.3, 1.0);
        b.box(s * R, 2.38, zz * 0.78, 0.28, 0.06, 0.28, DARK, 0.6);
        b.box(s * R, 1.99, zz * 0.78, 0.24, 0.05, 0.24, DARK, 0.6);
      }
      snowflake(b, s * R, 1.5, 0.46, 0.3, ICING, 0.4);
      snowflake(b, s * R, 1.5, -0.46, 0.3, ICING, 0.4, -1);
    }
  }
  const segs = low ? 12 : 28;
  for (let i = 0; i < segs; i++) {
    const a = (Math.PI * (i + 0.5)) / segs;
    const chord = 2 * R * Math.sin(Math.PI / segs / 2) + 0.03;
    b.box(Math.cos(a) * R, yc + Math.sin(a) * R, 0, band, chord, 0.9, NAVY, 0.3, 0.05, 0, 0, a);
  }
  if (low) return;
  if (L) {
    for (const zz of [-0.47, 0.47]) {
      for (const r of [R - band / 2 + 0.04, R + band / 2 - 0.04]) {
        const n = Math.round((Math.PI * r) / 0.08);
        for (let i = 0; i <= n; i++) {
          const a = (Math.PI * i) / n;
          L.at(Math.cos(a) * r, yc + Math.sin(a) * r, zz, 5);
        }
      }
      for (const s of [-1, 1]) for (const e of [-1, 1]) L.line(s * R + e * 0.41, 0.2, zz, s * R + e * 0.41, yc, zz, 0.08, 5);
    }
  }
  // The light-blue cloud hung in the arch's crown with a white polar bear on it, rimmed in white neon
  // (Day.Az's photos of the gate, 2026).
  const cy = yc + R - band / 2 - 0.78;
  const puffs: [number, number, number][] = [
    [-0.66, -0.06, 0.3],
    [-0.3, 0.13, 0.38],
    [0.14, 0.19, 0.4],
    [0.56, 0.02, 0.32],
    [0.0, -0.13, 0.34],
    [-0.38, -0.16, 0.27],
    [0.36, -0.17, 0.27],
  ];
  const CLOUD = hex(0x8fd8f2);
  for (const sx of [-0.45, 0.45]) b.rod(sx, cy + 0.3, 0, sx, yc + R - band / 2 + 0.02, 0, 0.012, DARK, 0.5);
  for (const [x, y, r] of puffs) {
    b.cylinder(x, cy + y, 0, r + 0.05, 0.07, ICING, 0.3, 0.3, 10, Math.PI / 2);
    b.cylinder(x, cy + y, 0, r, 0.13, CLOUD, 0.35, 0.16, 10, Math.PI / 2);
  }
  for (const z of [0.075, -0.075]) {
    const e = Math.sign(z);
    b.sphere(-0.04, cy - 0.04, z, 0.3, 0.15, 0.02, ICING, 0.3, 0.35);
    b.sphere(e * 0.28, cy + 0.05, z, 0.13, 0.1, 0.02, ICING, 0.3, 0.35);
    b.sphere(e * 0.22, cy + 0.15, z, 0.035, 0.035, 0.015, ICING, 0.3, 0.35);
    for (const lx of [-0.24, -0.1, 0.06, 0.18]) b.box(lx, cy - 0.21, z, 0.07, 0.14, 0.02, ICING, 0.3, 0.35);
  }
  if (L) {
    // Neon round the cloud's outline, both faces.
    for (const [x, y, r] of puffs) {
      const n = Math.round((2 * Math.PI * r) / 0.06);
      for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * i) / n;
        const px = x + Math.cos(a) * (r + 0.05);
        const py = y + Math.sin(a) * (r + 0.05);
        if (puffs.some(([qx, qy, qr]) => (qx !== x || qy !== y) && Math.hypot(px - qx, py - qy) < qr + 0.03)) continue;
        for (const z of [0.05, -0.05]) L.at(px, cy + py, z, 5);
      }
    }
  }
  if (signs) {
    // The name along the arc on both faces, read left to right from either side.
    const a0 = (20 * Math.PI) / 180;
    const a1 = (160 * Math.PI) / 180;
    const n = 30;
    const ri = R - 0.3;
    const ro = R + 0.3;
    for (const face of [1, -1]) {
      const z = face * 0.462;
      for (let i = 0; i < n; i++) {
        const ta = a0 + ((a1 - a0) * i) / n;
        const tb = a0 + ((a1 - a0) * (i + 1)) / n;
        // From the +z face the reader's left is -x (angle a1); from the -z face it is +x (angle a0).
        const ua = face > 0 ? (a1 - ta) / (a1 - a0) : (ta - a0) / (a1 - a0);
        const ub = face > 0 ? (a1 - tb) / (a1 - a0) : (tb - a0) / (a1 - a0);
        const p = (r: number, t: number) => [Math.cos(t) * r, yc + Math.sin(t) * r, z];
        if (face > 0) signs.quad(f, p(ri, tb), p(ri, ta), p(ro, ta), p(ro, tb), ub, 0.75, ua, 1);
        else signs.quad(f, p(ri, ta), p(ri, tb), p(ro, tb), p(ro, ta), ua, 0.75, ub, 1);
      }
    }
  }
}

/** The second gate: a white frame with cut corners, a light-blue wave fringe inside, neon, and the round sign on top. */
export function whiteGate(b: DecorBuilder, L: Lights | null, signs: SignQuads | null, f: Matrix4, width: number, low: boolean): void {
  const hw = width / 2 + 0.3;
  const pts: [number, number][] = [
    [-hw, 0],
    [-hw, 3.9],
    [-hw + 1.2, 5.0],
    [hw - 1.2, 5.0],
    [hw, 3.9],
    [hw, 0],
  ];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const len = Math.hypot(bx - ax, by - ay) + 0.5;
    b.box((ax + bx) / 2, (ay + by) / 2, 0, len, 0.55, 0.6, ICING, 0.35, 0.15, 0, 0, Math.atan2(by - ay, bx - ax));
  }
  if (low) return;
  // The fringe under the top, both faces.
  for (const zz of [-0.2, 0.2]) {
    for (let i = 1; i < 4; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[i + 1];
      const ang = Math.atan2(by - ay, bx - ax);
      const len = Math.hypot(bx - ax, by - ay);
      // Along the inner edge (below the beam): offset in toward the opening.
      const nx = Math.sin(ang);
      const ny = -Math.cos(ang);
      b.add(WAVES, boardMatrix(ax + nx * 0.27, ay + ny * 0.27, zz, ang, len), LIGHT_BLUE, 0.3, 0.3);
    }
  }
  // Snowflakes in the top corners, the round sign on top.
  for (const zz of [-0.31, 0.31]) for (const s of [-1, 1]) snowflake(b, s * (hw - 0.55), 4.35, zz, 0.3, LIGHT_BLUE, 0.4, zz > 0 ? 1 : -1);
  b.frame = f.clone().multiply(new Matrix4().makeTranslation(0, 6.0, 0));
  b.cylinder(0, 0, 0, 0.95, 0.16, LIGHT_BLUE, 0.3, 0.3, 10, Math.PI / 2);
  b.cylinder(0, 0, 0, 0.86, 0.2, ICING, 0.3, 0.2, 10, Math.PI / 2);
  b.box(0, -0.75, 0, 0.3, 0.5, 0.2, ICING, 0.3, 0.1);
  b.frame = f;
  if (L) {
    for (const zz of [-0.31, 0.31]) {
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay] = pts[i];
        const [bx, by] = pts[i + 1];
        const ang = Math.atan2(by - ay, bx - ax);
        const nx = Math.sin(ang) * 0.3;
        const ny = -Math.cos(ang) * 0.3;
        L.line(ax - nx, ay - ny, zz, bx - nx, by - ny, zz, 0.08, 5);
      }
      for (let k = 0; k < 40; k++) {
        const a = (k / 40) * Math.PI * 2;
        L.at(Math.cos(a) * 0.95, 6.0 + Math.sin(a) * 0.95, zz * 0.4, 5);
      }
    }
  }
  if (signs) {
    for (const face of [1, -1]) {
      const z = face * 0.105;
      const r = 0.84;
      const u0 = 0;
      const u1 = 384 / 2048;
      const v0 = 0;
      const v1 = 384 / 512;
      if (face > 0) signs.quad(f, [-r, 6 - r, z], [r, 6 - r, z], [r, 6 + r, z], [-r, 6 + r, z], u0, v0, u1, v1);
      else signs.quad(f, [r, 6 - r, z], [-r, 6 - r, z], [-r, 6 + r, z], [r, 6 + r, z], u0, v0, u1, v1);
    }
  }
}

const CONE = (() => {
  const g = new ConeGeometry(0.5, 1, 12, 1, true).toNonIndexed();
  g.deleteAttribute('uv');
  return g;
})();
const FIR_GREEN = new Color(0.018, 0.05, 0.026);

/** Phones' tree, in the decor mesh: tiers of cones following the fir's outline, a gold star on top. */
export function phoneFir(b: DecorBuilder, spec: FirSpec, envelope: (y: number) => number): void {
  b.cylinder(0, 0.6, 0, 0.3, 1.2, WOOD.clone().multiplyScalar(0.4), 0.1, 0, 6);
  const tiers = 8;
  for (let i = 0; i < tiers; i++) {
    const y0 = spec.skirt * 0.6 + ((spec.height - spec.skirt) * i) / tiers;
    const h = ((spec.height - spec.skirt) / tiers) * 1.9;
    const r = envelope(y0) * 1.05;
    b.add(CONE, new Matrix4().compose(v.set(0, y0 + h / 2, 0), q.identity(), w.set(r * 2, h, r * 2)), FIR_GREEN, 0.05, 0);
  }
  // Warm bulbs and red baubles on the cones' faces (little lit boxes: no LEDs on phones).
  const rand = rng(31);
  for (let k = 0; k < 110; k++) {
    const y = 1.2 + rand() * (spec.height - 2.5);
    const i = Math.min(tiers - 1, Math.floor(((y - spec.skirt * 0.6) / (spec.height - spec.skirt)) * tiers));
    const y0 = spec.skirt * 0.6 + ((spec.height - spec.skirt) * i) / tiers;
    const h = ((spec.height - spec.skirt) / tiers) * 1.9;
    const r = envelope(y0) * 1.05 * (1 - (y - y0) / h) + 0.03;
    const a = rand() * Math.PI * 2;
    const bauble = k % 4 === 0;
    const size = bauble ? 0.3 : 0.12;
    b.box(Math.cos(a) * r, y, Math.sin(a) * r, size, size, size, bauble ? DEEP_RED : WARM, bauble ? 0.8 : 0.2, bauble ? 0.1 : 1.4, a, 0.6, 0.6);
  }
  b.frame = b.frame!.clone().multiply(new Matrix4().makeTranslation(0, spec.height + 0.6, 0));
  star5(b, 0.9, GOLD, 0.85, 1);
}

/** The red house you step into at the tree's foot: a door up steps, a gold gable, white stars on its base. */
export function stepHouse(b: DecorBuilder, L: Lights | null, low: boolean): void {
  const W = 1.9;
  const D = 1.4;
  const base = 0.72;
  const H = 2.7;
  b.box(0, base / 2, 0, W + 0.4, base, D + 0.3, RED, 0.35, 0.1);
  b.box(0, base + H / 2, 0, W, H, D, RED, 0.35, 0.1);
  b.box(0, base + 1.15, D / 2 + 0.02, 1.15, 2.2, 0.04, hex(0xd42027), 0.4, 0.15);
  gableRoof(b, L, 0, 0, W, D, base + H, 0.62, { roof: RED, barge: GOLD, gable: RED, stars: false, led: 2 }, low);
  // Steps up to the door.
  const steps = 4;
  for (let i = 0; i < steps; i++) b.box(0, (base * (i + 0.5)) / steps, D / 2 + 0.15 + (steps - i) * 0.3 - 0.15, W + 0.2, base / steps, 0.3, RED, 0.35, 0.08);
  if (low) return;
  for (const [px, py] of [
    [-0.27, 0.6],
    [0.27, 0.6],
    [-0.27, 1.55],
    [0.27, 1.55],
  ]) b.box(px, base + py, D / 2 + 0.05, 0.4, 0.75, 0.03, hex(0xe0262d), 0.45, 0.15);
  b.sphere(0.42, base + 1.1, D / 2 + 0.09, 0.05, 0.05, 0.04, GOLD, 0.95, 0.3);
  b.rod(-0.05, base + 1.32, D / 2 + 0.08, 0.32, base + 1.32, D / 2 + 0.08, 0.02, GOLD, 0.95, 0.3);
  // Red handrails down the steps, and white stars on the base.
  for (const s of [-1, 1]) {
    b.rod(s * (W / 2 + 0.05), base + 0.9, D / 2 + 0.2, s * (W / 2 + 0.05), 0.9, D / 2 + 0.2 + steps * 0.3, 0.03, RED, 0.5, 0.1);
    b.rod(s * (W / 2 + 0.05), 0, D / 2 + 0.2 + steps * 0.3, s * (W / 2 + 0.05), 0.9, D / 2 + 0.2 + steps * 0.3, 0.03, RED, 0.5, 0.1);
    star4(b, s * 0.75, base * 0.5, D / 2 + 0.16, 0.18, ICING, 0.4);
  }
}
