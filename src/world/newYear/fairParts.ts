import { BufferGeometry, Color, ExtrudeGeometry, Matrix4, Quaternion, Shape, Vector3 } from 'three';
import type { DecorBuilder } from './decorBuilder';
import type { LedBuilder, LedKind } from './leds';

/** The fair's palette and the parts its houses, gates and trees share (fair.ts). */

export const hex = (h: number) => new Color(h);
export const BOARDS = [hex(0x415a8c), hex(0x465d8a), hex(0x3b5486), hex(0x4a6292)];
export const SNOW = hex(0xeef2f6);
export const ICING = hex(0xffffff);
export const WARM = hex(0xf3d2a0);
export const WOOD = hex(0xa87a4c);
export const POLE = hex(0x2b2e34);
export const DARK = hex(0x1a1c20);
export const NAVY = hex(0x17244c);
export const RED = hex(0xc0161d);
export const DEEP_RED = new Color(0.42, 0.012, 0.018);
export const GOLD = new Color(1.0, 0.72, 0.33);
export const GREEN = hex(0x1f4d2a);
export const PENNANTS = [hex(0xf5c400), hex(0x1e3ea6)];
export const CONTAINERS = [hex(0xf2b705), hex(0x1d4fa3), hex(0xe8641c), hex(0x2f9a55), hex(0x1f9aa6), hex(0xc8262b)];
export const SIGNS = [hex(0xfff3dc), hex(0xdcefff), hex(0xffe0ec), hex(0xe6ffe0)];
export const LIGHT_BLUE = hex(0x8cc0ec);
/** Goods on the shelves: jam, honey, tins and boxes of sweets, tea, in the held-back colors of real goods. */
export const GOODS = [hex(0x7a2a22), hex(0x9a5b1e), hex(0xb8892f), hex(0x5d3a24), hex(0x3f4a2c), hex(0x2c3a52), hex(0x8c7b62), hex(0xa33a2e), hex(0xcdb98f), hex(0x4b2a35)];
/** Knitwear: wool socks, hats and scarves. */
export const WOOL = [hex(0x8e2a2a), hex(0xd8d2c4), hex(0x3d4653), hex(0x6b4a33), hex(0x2f4f3e), hex(0xb0a48a)];

const v = new Vector3();
const w = new Vector3();

/** Bulbs in a stall's frame. */
export class Lights {
  constructor(
    readonly leds: LedBuilder,
    private readonly rand: () => number,
  ) {}
  frame = new Matrix4();
  at(x: number, y: number, z: number, kind: LedKind): void {
    v.set(x, y, z).applyMatrix4(this.frame);
    this.leds.add(v.x, v.y, v.z, kind, this.rand());
  }
  /** A run of bulbs from a to b (frame coordinates), `step` meters apart. */
  line(ax: number, ay: number, az: number, bx: number, by: number, bz: number, step: number, kind: LedKind): void {
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay, bz - az) / step));
    for (let i = 0; i <= n; i++) this.at(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n, az + ((bz - az) * i) / n, kind);
  }
}

/** A board with its lower edge cut in waves, unit length along +x, its top edge on y = 0 (the snow eaves). */
export function waveBoard(waves: number, drop: number, depth: number): BufferGeometry {
  const s = new Shape();
  s.moveTo(0, 0);
  for (let i = 0; i < waves; i++) {
    for (let k = i === 0 ? 0 : 1; k <= 4; k++) s.lineTo((i + k / 4) / waves, -drop * (0.35 + 0.65 * Math.sin((Math.PI * k) / 4)));
  }
  s.lineTo(1, 0);
  const g = new ExtrudeGeometry(s, { depth, bevelEnabled: false, steps: 1, curveSegments: 1 });
  g.translate(0, 0, -depth / 2);
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute('uv');
  return out;
}
export const WAVES = waveBoard(5, 0.24, 0.08);

const q = new Quaternion();
const Z = new Vector3(0, 0, 1);
/** A board placed from (ax, ay) with its length along the direction `angle` in a stall's xy plane, at depth z. */
export function boardMatrix(ax: number, ay: number, z: number, angle: number, length: number): Matrix4 {
  return new Matrix4().compose(v.set(ax, ay, z), q.setFromAxisAngle(Z, angle), w.set(length, 1, 1));
}

/** A flat four-pointed star in a stall's xy plane at depth z (both faces). */
export function star4(b: DecorBuilder, cx: number, cy: number, z: number, r: number, color: Color, lit: number): void {
  const c = new Vector3(cx, cy, z);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const tip = new Vector3(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z);
    for (const side of [-1, 1]) {
      const ia = a + (side * Math.PI) / 4;
      b.triangle(c, tip, new Vector3(cx + Math.cos(ia) * r * 0.24, cy + Math.sin(ia) * r * 0.24, z), color, 0.3, lit);
    }
  }
}

/** A flat five-pointed star facing +z at the frame's origin (both faces). */
export function star5(b: DecorBuilder, r: number, color: Color, shine: number, lit: number): void {
  const c = new Vector3(0, 0, 0);
  for (let k = 0; k < 5; k++) {
    const a = Math.PI / 2 + (k * 2 * Math.PI) / 5;
    const tip = new Vector3(Math.cos(a) * r, Math.sin(a) * r, 0);
    for (const side of [-1, 1]) {
      const ia = a + (side * Math.PI) / 5;
      b.triangle(c, tip, new Vector3(Math.cos(ia) * r * 0.42, Math.sin(ia) * r * 0.42, 0), color, shine, lit);
    }
  }
}

/** A snowflake: three crossed bars with a tick pair near each end, flat in the frame's xy plane at depth z, facing +z (or -z). */
export function snowflake(b: DecorBuilder, cx: number, cy: number, z: number, r: number, color: Color, lit: number, face: 1 | -1 = 1): void {
  const t = Math.max(0.02, r * 0.09);
  const yaw = face > 0 ? 0 : Math.PI;
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI) / 3;
    b.panel(cx, cy, z, r * 2, t, color, 0.3, lit, yaw, a);
    for (const end of [-1, 1]) {
      const ex = cx + Math.cos(a) * r * 0.62 * end;
      const ey = cy + Math.sin(a) * r * 0.62 * end;
      for (const side of [-1, 1]) b.panel(ex, ey, z + face * 0.002, r * 0.5, t * 0.8, color, 0.3, lit, yaw, (face > 0 ? a : -a) + side * 0.9);
    }
  }
}

export interface RoofStyle {
  roof: Color;
  barge: Color;
  gable: Color;
  stars: boolean;
  led: LedKind | null;
}

/**
 * A gable roof over a box w wide and d deep whose walls stop at height h, centered at (cx, cz) of
 * the frame, its gable to the front (+z): two slabs, the gable ends filled, wave-cut boards under
 * the front edges with a neon line along them, and white stars on the gable.
 */
export function gableRoof(b: DecorBuilder, L: Lights | null, cx: number, cz: number, wd: number, d: number, h: number, pitch: number, style: RoofStyle, low: boolean): void {
  const ov = 0.22;
  const fo = 0.32;
  const tan = Math.tan(pitch);
  const ridge = h + (wd / 2) * tan;
  const half = wd / 2 + ov;
  const slope = half / Math.cos(pitch);
  for (const side of [-1, 1]) {
    const mx = cx + (side * half) / 2 + side * Math.sin(pitch) * 0.05;
    const my = ridge - (half / 2) * tan + Math.cos(pitch) * 0.05;
    b.box(mx, my, cz + (fo - 0.1) / 2, slope + 0.03, 0.1, d + fo + 0.1, style.roof, 0.15, 0, 0, 0, -side * pitch);
  }
  // The gable ends.
  for (const [z, s] of [
    [cz + d / 2 + 0.004, 1],
    [cz - d / 2 - 0.004, -1],
  ] as const) {
    b.triangle(new Vector3(cx - wd / 2, h, z), new Vector3(cx + wd / 2, h, z), new Vector3(cx, ridge, z), style.gable, 0.25, 0);
    if (style.stars && s > 0 && !low) {
      star4(b, cx - wd * 0.12, h + (ridge - h) * 0.4, z + 0.01, (ridge - h) * 0.24, ICING, 0.5);
      star4(b, cx + wd * 0.15, h + (ridge - h) * 0.6, z + 0.01, (ridge - h) * 0.15, ICING, 0.5);
    }
  }
  if (low) return;
  // The wave-cut boards under the front edges, and the neon along their waves.
  const zf = cz + d / 2 + fo - 0.03;
  const eave = ridge - half * tan;
  b.add(WAVES, boardMatrix(cx - half, eave, zf, pitch, slope), style.barge, 0.3, 0.32);
  b.add(WAVES, boardMatrix(cx, ridge, zf, -pitch, slope), style.barge, 0.3, 0.32);
  if (L && style.led !== null) {
    const n = Math.max(6, Math.round(slope / 0.08));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      // Along the waves' lower edge: each wave's dip.
      const wave = Math.sin(Math.PI * ((t * 5) % 1));
      const dip = 0.24 * (0.35 + 0.65 * wave) - 0.02;
      for (const side of [-1, 1]) {
        const ex = cx + side * half * (1 - t);
        const ey = eave + (ridge - eave) * t;
        L.at(ex + side * Math.sin(pitch) * -dip, ey - Math.cos(pitch) * dip, zf + 0.03, style.led);
      }
    }
    // Along both eaves.
    for (const side of [-1, 1]) L.line(cx + side * (half - 0.02), eave - 0.06, cz - d / 2, cx + side * (half - 0.02), eave - 0.06, zf, 0.12, style.led);
  }
}
