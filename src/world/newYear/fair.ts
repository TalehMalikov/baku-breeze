import { BufferGeometry, CanvasTexture, Color, ConeGeometry, ExtrudeGeometry, Float32BufferAttribute, Group, Matrix4, Mesh, MeshBasicMaterial, Quaternion, Shape, SRGBColorSpace, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { QUALITY } from '../../render/quality';
import { nearOnly } from '../landmarks/nearOnly';
import { rng } from '../treeCrowns';
import type { Terrain } from '../terrain';
import { DecorBuilder, frameAt } from './decorBuilder';
import { fairLayout, type FairLayout, type Stall } from './fairLayout';
import { buildFir, type FirSpec } from './firTree';
import { LedBuilder, ledMaterial, type LedKind } from './leds';
import { decorMaterial, firMaterial } from './materials';
import { nearAround } from './near';

/**
 * The "Soyuq Əllər, İsti Ürək" fair on Fountain Square (laid out in
 * fairLayout.ts), built after the Nargis Fund's and the press's photos of its
 * 2026-27 edition: blue wooden houses with white snow eaves cut in waves,
 * white stars on their gables, iced counters and a white neon outline;
 * colored containers with their flaps raised; three two-storey restaurants
 * with terraces; yellow and blue pennants and festoon bulbs strung across the
 * walks; the 18 m tree hung with warm lights, red bows, gold stars and white
 * snowflakes, light strings fanning from its star to the poles round it, and
 * a red house with steps at its foot to step into; the navy arch of the main
 * gate with the fair's name along it, the white gate with its round sign,
 * and the bear and penguin mascots. Everything solid is one mesh in the
 * trees' decor material, every bulb one mesh of LEDs. Phones get the houses,
 * containers, restaurants and the tree, plain and unlit.
 */

const hex = (h: number) => new Color(h);
const BOARDS = [hex(0x2b4580), hex(0x31497f), hex(0x263f78), hex(0x34518a)];
const SNOW = hex(0xeef2f6);
const ICING = hex(0xffffff);
const WARM = hex(0xf3d2a0);
const WOOD = hex(0xa87a4c);
const POLE = hex(0x2b2e34);
const DARK = hex(0x1a1c20);
const NAVY = hex(0x17244c);
const RED = hex(0xc0161d);
const DEEP_RED = new Color(0.42, 0.012, 0.018);
const GOLD = new Color(1.0, 0.72, 0.33);
const GREEN = hex(0x1f4d2a);
const PENNANTS = [hex(0xf5c400), hex(0x1e3ea6)];
const CONTAINERS = [hex(0xf2b705), hex(0x1d4fa3), hex(0xe8641c), hex(0x2f9a55), hex(0x1f9aa6), hex(0xc8262b)];
const SIGNS = [hex(0xfff3dc), hex(0xdcefff), hex(0xffe0ec), hex(0xe6ffe0)];
const LIGHT_BLUE = hex(0x8cc0ec);

/** The fair's tree: a dense fir about 18 m to its star, as on the square every winter. */
const FAIR_FIR: FirSpec = {
  height: 17,
  radius: 4.7,
  skirt: 1.0,
  tiers: 15,
  bough: 1.5,
  seed: 2627,
  strings: 96,
  ledSpacing: 0.18,
  baubles: 0.5,
  baubleSize: [0.2, 0.34],
  swagEvery: 0,
  star: 1.8,
};

const v = new Vector3();
const w = new Vector3();

/** Bulbs in a stall's frame. */
class Lights {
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
function waveBoard(waves: number, drop: number, depth: number): BufferGeometry {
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
const WAVES = waveBoard(5, 0.2, 0.05);

const q = new Quaternion();
const Z = new Vector3(0, 0, 1);
/** A board placed from (ax, ay) with its length along the direction `angle` in a stall's xy plane, at depth z. */
function boardMatrix(ax: number, ay: number, z: number, angle: number, length: number): Matrix4 {
  return new Matrix4().compose(v.set(ax, ay, z), q.setFromAxisAngle(Z, angle), w.set(length, 1, 1));
}

/** A flat four-pointed star in a stall's xy plane at depth z (both faces). */
function star4(b: DecorBuilder, cx: number, cy: number, z: number, r: number, color: Color, lit: number): void {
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
function star5(b: DecorBuilder, r: number, color: Color, shine: number, lit: number): void {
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

/** A snowflake: three crossed bars with a tick pair near each end, in the frame's xy plane at depth z. */
function snowflake(b: DecorBuilder, cx: number, cy: number, z: number, r: number, color: Color, lit: number, ticks = true): void {
  const t = Math.max(0.02, r * 0.09);
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI) / 3;
    b.box(cx, cy, z, r * 2, t, t * 0.6, color, 0.3, lit, 0, 0, a);
    if (!ticks) continue;
    for (const end of [-1, 1]) {
      const ex = cx + Math.cos(a) * r * 0.62 * end;
      const ey = cy + Math.sin(a) * r * 0.62 * end;
      for (const side of [-1, 1]) b.box(ex, ey, z, r * 0.5, t * 0.8, t * 0.6, color, 0.3, lit, 0, 0, a + side * 0.9);
    }
  }
}

interface RoofStyle {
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
function gableRoof(b: DecorBuilder, L: Lights | null, cx: number, cz: number, wd: number, d: number, h: number, pitch: number, style: RoofStyle, low: boolean): void {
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
  b.add(WAVES, boardMatrix(cx - half, eave, zf, pitch, slope), style.barge, 0.3, 0.25);
  b.add(WAVES, boardMatrix(cx, ridge, zf, -pitch, slope), style.barge, 0.3, 0.25);
  if (L && style.led !== null) {
    const n = Math.max(6, Math.round(slope / 0.08));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      // Along the waves' lower edge: each wave's dip.
      const wave = Math.sin(Math.PI * ((t * 5) % 1));
      const dip = 0.2 * (0.35 + 0.65 * wave) - 0.02;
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

/** A house, kiosk or the balloon house: boards, a counter under an opening to a lit inside, a snowy gable roof. */
function chalet(b: DecorBuilder, L: Lights | null, s: Stall, rand: () => number, low: boolean): void {
  const balloon = s.kind === 'balloon';
  const kiosk = s.kind === 'kiosk';
  const { w: W, d: D } = s;
  const H = kiosk ? 2.15 : 2.4;
  const R = 0.45; // the serving recess
  const ox = W / 2 - 0.24;
  const y0 = 0.98;
  const y1 = kiosk ? 1.85 : 2.0;
  const body = balloon ? RED : BOARDS[Math.floor(s.seed * BOARDS.length)];
  const trim = balloon ? GOLD : ICING;
  if (low) {
    // Phones: the house, its lit opening and its roof.
    b.box(0, H / 2, 0, W, H, D, body, 0.25);
    b.box(0, (y0 + y1) / 2, D / 2 + 0.01, ox * 2, y1 - y0, 0.02, WARM, 0.2, 0.4);
    gableRoof(b, null, 0, 0, W, D, H, kiosk ? 0.7 : 0.66, { roof: balloon ? RED : SNOW, barge: trim, gable: body, stars: false, led: null }, true);
    return;
  }
  b.box(0, 0.06, 0, W + 0.04, 0.12, D + 0.04, DARK, 0.2);
  b.box(0, H / 2, -R / 2, W, H, D - R, body, 0.25);
  b.box(0, y0 / 2, D / 2 - R / 2, W, y0, R, body, 0.25);
  b.box(0, (y1 + H) / 2, D / 2 - R / 2, W, H - y1, R, body, 0.25);
  for (const side of [-1, 1]) b.box(side * (ox + (W / 2 - ox) / 2), (y0 + y1) / 2, D / 2 - R / 2, W / 2 - ox, y1 - y0, R, body, 0.25);
  // The lit inside.
  b.box(0, (y0 + y1) / 2, D / 2 - R + 0.01, ox * 2, y1 - y0, 0.02, WARM, 0.2, 0.4);
  b.box(0, y1 - 0.01, D / 2 - R / 2, ox * 2, 0.02, R, WARM, 0.2, 0.35);
  if (!low) {
    // The boards' seams along the sides and the back, and white corner boards.
    const seam = body.clone().multiplyScalar(0.7);
    for (let y = 0.34; y < H - 0.1; y += 0.3) {
      for (const sx of [-1, 1]) b.box(sx * (W / 2 + 0.006), y, -R / 2, 0.012, 0.025, D - R - 0.04, seam, 0.2);
      b.box(0, y, -D / 2 - 0.006, W - 0.04, 0.025, 0.012, seam, 0.2);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(sx * (W / 2 - 0.03), H / 2, sz * (D / 2 - 0.03), 0.08, H, 0.08, trim, 0.3, 0.05);
  }
  // The counter, iced.
  b.box(0, y0 + 0.03, D / 2 - R / 2 + 0.07, W + 0.08, 0.06, R + 0.16, ICING, 0.35, 0.15);
  if (!low) {
    // Shelves of goods.
    for (const sy of [y0 + 0.34, y0 + 0.66]) {
      b.box(0, sy, D / 2 - R + 0.13, ox * 2 - 0.08, 0.03, 0.22, WOOD, 0.2, 0.25);
      for (let x = -ox + 0.1; x < ox - 0.15; ) {
        const gw = 0.1 + rand() * 0.16;
        const gh = 0.08 + rand() * 0.16;
        b.box(x + gw / 2, sy + 0.015 + gh / 2, D / 2 - R + 0.12, gw, gh, 0.14, new Color().setHSL(rand(), 0.55, 0.55, SRGBColorSpace), 0.4, 0.3);
        x += gw + 0.04 + rand() * 0.08;
      }
    }
    // Goods on the counter, and the icing dripping off its edge.
    for (let x = -ox + 0.2; x < ox - 0.2; x += 0.35 + rand() * 0.4) {
      if (rand() < 0.4) continue;
      const gw = 0.12 + rand() * 0.14;
      b.box(x, y0 + 0.06 + gw * 0.4, D / 2 - R + 0.2, gw, gw * 0.8, gw, new Color().setHSL(rand(), 0.5, 0.6, SRGBColorSpace), 0.4, 0.25);
    }
    b.box(0, y0 - 0.03, D / 2 + 0.07, W + 0.08, 0.07, 0.05, trim, 0.35, 0.15);
    for (let x = -W / 2 + 0.06; x < W / 2 - 0.04; x += 0.17 + rand() * 0.06) {
      const len = 0.06 + rand() * (balloon ? 0.08 : 0.2);
      b.box(x, y0 - 0.06 - len / 2, D / 2 + 0.07, 0.1, len, 0.04, trim, 0.35, 0.15);
    }
    // Snowflakes on the counter's front, a sign over the opening.
    const flakes = kiosk ? [0] : [-W * 0.26, W * 0.26];
    for (const fx of flakes) snowflake(b, fx, y0 * 0.45, D / 2 + 0.012, 0.22, balloon ? GOLD : ICING, 0.3);
    b.box(0, (y1 + H) / 2, D / 2 + 0.02, ox * 1.5, (H - y1) * 0.62, 0.03, SIGNS[Math.floor(rand() * SIGNS.length)], 0.3, 0.42);
    if (balloon) {
      // Green garlands with red and gold baubles round the opening.
      for (const [ax, ay, bx, by] of [
        [-ox, y1 + 0.05, ox, y1 + 0.05],
        [-ox - 0.06, y0, -ox - 0.06, y1 + 0.05],
        [ox + 0.06, y0, ox + 0.06, y1 + 0.05],
      ]) {
        b.rod(ax, ay, D / 2 + 0.06, bx, by, D / 2 + 0.06, 0.07, GREEN, 0.1);
        const n = Math.round(Math.hypot(bx - ax, by - ay) / 0.3);
        for (let i = 0; i <= n; i++) b.sphere(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n - 0.05, D / 2 + 0.12, 0.05, 0.05, 0.05, i % 2 ? GOLD : DEEP_RED, 0.95, 0.2, 0, 0, 0, true);
      }
    }
  }
  if (L) {
    // The neon round the opening.
    L.line(-ox, y0 + 0.08, D / 2 + 0.01, -ox, y1, D / 2 + 0.01, 0.1, balloon ? 2 : 5);
    L.line(-ox, y1, D / 2 + 0.01, ox, y1, D / 2 + 0.01, 0.1, balloon ? 2 : 5);
    L.line(ox, y1, D / 2 + 0.01, ox, y0 + 0.08, D / 2 + 0.01, 0.1, balloon ? 2 : 5);
  }
  gableRoof(b, L, 0, 0, W, D, H, kiosk ? 0.7 : 0.66, { roof: balloon ? RED : SNOW, barge: trim, gable: body, stars: !balloon, led: balloon ? 2 : 5 }, low);
  if (balloon && !low) {
    // The hot-air balloon on the ridge: red with a white band, a basket on ropes, gold bulbs down its gores.
    const ridge = H + (W / 2) * Math.tan(0.66);
    const by = ridge + 1.75;
    b.sphere(0, by, 0, 0.78, 0.9, 0.78, RED, 0.45, 0.35);
    b.cylinder(0, by - 0.1, 0, 0.8, 0.22, ICING, 0.4, 0.3, 10);
    b.cylinder(0, by - 0.85, 0, 0.36, 0.2, RED, 0.4, 0.3, 10);
    b.box(0, ridge + 0.2, 0, 0.42, 0.3, 0.42, WOOD, 0.15, 0.1);
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) b.rod(sx * 0.2, ridge + 0.35, sz * 0.2, sx * 0.3, by - 0.85, sz * 0.3, 0.012, DARK, 0.2);
    if (L) {
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        for (let i = 1; i < 12; i++) {
          const t = (i / 12) * Math.PI;
          L.at(Math.cos(a) * Math.sin(t) * 0.8, by - Math.cos(t) * 0.92, Math.sin(a) * Math.sin(t) * 0.8, 2);
        }
      }
    }
  }
}

/** A colored shipping container, its long side opened under a raised flap. */
function container(b: DecorBuilder, L: Lights | null, s: Stall, rand: () => number, low: boolean): void {
  const { w: W, d: D } = s;
  const H = 2.59;
  const R = 0.35;
  const ox = W / 2 - 0.4;
  const y0 = 1.0;
  const y1 = 2.15;
  const color = CONTAINERS[Math.floor(s.seed * CONTAINERS.length)];
  const rail = color.clone().multiplyScalar(0.62);
  if (low) {
    b.box(0, H / 2, 0, W, H, D, color, 0.35);
    b.box(0, (y0 + y1) / 2, D / 2 + 0.01, ox * 2, y1 - y0, 0.02, WARM, 0.2, 0.45);
    b.box(0, H + 0.08, D / 2 + 0.45, ox * 2 + 0.2, 0.05, 1.0, color, 0.35, 0.05, 0, -0.28);
    return;
  }
  b.box(0, H / 2, -R / 2, W, H, D - R, color, 0.35);
  b.box(0, y0 / 2, D / 2 - R / 2, W, y0, R, color, 0.35);
  b.box(0, (y1 + H) / 2, D / 2 - R / 2, W, H - y1, R, color, 0.35);
  for (const side of [-1, 1]) b.box(side * (ox + (W / 2 - ox) / 2), (y0 + y1) / 2, D / 2 - R / 2, W / 2 - ox, y1 - y0, R, color, 0.35);
  b.box(0, (y0 + y1) / 2, D / 2 - R + 0.01, ox * 2, y1 - y0, 0.02, WARM, 0.2, 0.6);
  b.box(0, y0 + 0.03, D / 2 - R / 2 + 0.08, W - 0.3, 0.06, R + 0.2, ICING, 0.35, 0.15);
  // The flap, swung up over the counter on two struts.
  const flap = 1.05;
  const tilt = 0.28;
  b.box(0, H - 0.05 + Math.sin(tilt) * flap * 0.5, D / 2 + Math.cos(tilt) * flap * 0.5, ox * 2 + 0.2, 0.05, flap, color, 0.35, 0.05, 0, -tilt);
  if (low) return;
  for (const side of [-1, 1]) b.rod(side * (ox - 0.1), y1 + 0.05, D / 2 + 0.02, side * (ox - 0.1), H - 0.05 + Math.sin(tilt) * flap * 0.8, D / 2 + Math.cos(tilt) * flap * 0.8, 0.02, DARK, 0.5);
  // The frame: corner posts and rails, and the corrugations on the back and the ends.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(sx * (W / 2 - 0.06), H / 2, sz * (D / 2 - 0.06), 0.14, H + 0.02, 0.14, rail, 0.4);
  for (const y of [0.07, H - 0.07]) {
    b.box(0, y, -D / 2 + 0.06, W + 0.02, 0.14, 0.14, rail, 0.4);
    b.box(0, y, D / 2 - 0.06, W + 0.02, 0.14, 0.14, rail, 0.4);
  }
  for (let x = -W / 2 + 0.3; x < W / 2 - 0.2; x += 0.28) b.box(x, H / 2, -D / 2 - 0.015, 0.11, H - 0.3, 0.03, color, 0.35);
  for (const sx of [-1, 1]) {
    for (let z = -D / 2 + 0.3; z < D / 2 - 0.2; z += 0.28) b.box(sx * (W / 2 + 0.015), H / 2, z, 0.03, H - 0.3, 0.11, color, 0.35);
    // The door bars on the ends.
    for (const z of [-0.35, 0.35]) b.box(sx * (W / 2 + 0.04), H / 2, z, 0.03, H - 0.4, 0.04, DARK, 0.6);
  }
  // Goods on shelves, a sign under the flap.
  for (const sy of [y0 + 0.4, y0 + 0.75]) {
    b.box(0, sy, D / 2 - R + 0.12, ox * 2 - 0.1, 0.03, 0.2, WOOD, 0.2, 0.25);
    for (let x = -ox + 0.15; x < ox - 0.2; ) {
      const gw = 0.12 + rand() * 0.2;
      const gh = 0.08 + rand() * 0.18;
      b.box(x + gw / 2, sy + 0.015 + gh / 2, D / 2 - R + 0.11, gw, gh, 0.14, new Color().setHSL(rand(), 0.5, 0.55, SRGBColorSpace), 0.4, 0.3);
      x += gw + 0.05 + rand() * 0.1;
    }
  }
  b.box(0, (y1 + H) / 2, D / 2 + 0.02, ox * 1.2, (H - y1) * 0.6, 0.03, SIGNS[Math.floor(rand() * SIGNS.length)], 0.3, 0.6);
  snowflake(b, -W * 0.3, y0 * 0.5, D / 2 + 0.012, 0.25, ICING, 0.3);
  snowflake(b, W * 0.3, y0 * 0.5, D / 2 + 0.012, 0.25, ICING, 0.3);
  if (L) {
    // Festoon bulbs along the flap's edge.
    const ey = H - 0.05 + Math.sin(tilt) * flap - 0.08;
    const ez = D / 2 + Math.cos(tilt) * flap;
    L.line(-ox, ey, ez, ox, ey, ez, 0.42, 6);
    L.line(-ox, y1 - 0.02, D / 2 + 0.01, ox, y1 - 0.02, D / 2 + 0.01, 0.1, 3);
  }
}

/** A two-storey restaurant: lit windows, a terrace on the front under the upper room's gable, a stair up the side. */
function restaurant(b: DecorBuilder, L: Lights | null, s: Stall, rand: () => number, low: boolean): void {
  const { w: W, d: D } = s;
  const stair = 1.2;
  const bw = W - stair;
  const bx = -stair / 2;
  const H1 = 3.0;
  const H2 = 2.6;
  const D2 = D - 1.7;
  const body = BOARDS[Math.floor(s.seed * BOARDS.length)];
  b.box(bx, H1 / 2, 0, bw, H1, D, body, 0.25);
  // Ground floor windows and door, lit, in white frames.
  const panes = 3;
  const pw = (bw - 1.6) / panes;
  for (let i = 0; i < panes; i++) {
    const x = bx - bw / 2 + 0.4 + pw / 2 + i * (pw + 0.13);
    b.box(x, 1.55, D / 2 + 0.01, pw, 1.7, 0.02, WARM, 0.5, 0.7);
    if (!low) {
      b.box(x, 1.55, D / 2 + 0.03, 0.06, 1.7, 0.03, ICING, 0.3, 0.1);
      b.box(x, 1.55, D / 2 + 0.03, pw, 0.06, 0.03, ICING, 0.3, 0.1);
      for (const e of [-1, 1]) b.box(x + (e * pw) / 2, 1.55, D / 2 + 0.03, 0.08, 1.8, 0.04, ICING, 0.3, 0.1);
      b.box(x, 0.68, D / 2 + 0.03, pw + 0.1, 0.06, 0.06, ICING, 0.3, 0.1);
    }
  }
  b.box(bx + bw / 2 - 0.65, 1.1, D / 2 + 0.01, 0.95, 2.2, 0.02, WARM, 0.4, 0.75);
  // Windows down the sides, both floors.
  for (const sx of low ? [] : [-1, 1]) {
    const x = bx + sx * (bw / 2 + 0.01);
    for (const z of [-D / 4, D / 4]) b.box(x, 1.6, z, 0.02, 1.3, 1.2, WARM, 0.5, 0.65);
    b.box(bx + sx * ((bw - 0.2) / 2 + 0.01), H1 + 0.2 + 1.35, -D / 2 + (D - 1.7) / 2, 0.02, 1.2, 1.1, WARM, 0.5, 0.65);
    if (!low) for (const sz of [-1, 1]) b.box(bx + sx * (bw / 2 - 0.04), H1 / 2, sz * (D / 2 - 0.04), 0.1, H1, 0.1, ICING, 0.3, 0.05);
  }
  // The floor between, and the sign band on its edge.
  b.box(bx, H1 + 0.1, 0, bw + 0.3, 0.2, D + 0.3, ICING, 0.3, 0.05);
  if (!low) b.box(bx, H1 - 0.22, D / 2 + 0.03, bw * 0.55, 0.34, 0.04, SIGNS[Math.floor(rand() * SIGNS.length)], 0.3, 0.65);
  // The upper room.
  const zc = -D / 2 + D2 / 2;
  const up = H1 + 0.2;
  b.box(bx, up + H2 / 2, zc, bw - 0.2, H2, D2, body, 0.25);
  for (let i = 0; i < 3; i++) {
    const x = bx - (bw - 0.2) / 2 + 0.55 + i * ((bw - 1.3) / 2);
    b.box(x, up + 1.3, zc + D2 / 2 + 0.01, 1.0, 1.4, 0.02, WARM, 0.5, 0.7);
    if (!low) for (const e of [-1, 1]) b.box(x + e * 0.5, up + 1.3, zc + D2 / 2 + 0.03, 0.07, 1.5, 0.04, ICING, 0.3, 0.1);
  }
  gableRoof(b, L, bx, zc, bw - 0.2, D2, up + H2, 0.5, { roof: SNOW, barge: ICING, gable: body, stars: true, led: 5 }, low);
  if (low) return;
  // The terrace railing.
  const tz0 = zc + D2 / 2;
  const tz1 = D / 2 + 0.12;
  const x0 = bx - bw / 2 - 0.12;
  const x1 = bx + bw / 2 + 0.12;
  for (let x = x0; x <= x1 + 1e-3; x += (x1 - x0) / 14) b.box(x, up + 0.5, tz1, 0.05, 1.0, 0.05, ICING, 0.3, 0.05);
  b.box((x0 + x1) / 2, up + 1.0, tz1, x1 - x0, 0.07, 0.09, ICING, 0.3, 0.05);
  b.box(x0, up + 1.0, (tz0 + tz1) / 2, 0.09, 0.07, tz1 - tz0, ICING, 0.3, 0.05);
  // Tables on the terrace.
  for (let i = 0; i < 3; i++) {
    const x = bx - bw / 2 + 1.0 + i * ((bw - 2) / 2);
    b.cylinder(x, up + 0.72, (tz0 + tz1) / 2, 0.36, 0.04, ICING, 0.3, 0.1, 10);
    b.cylinder(x, up + 0.36, (tz0 + tz1) / 2, 0.04, 0.72, DARK, 0.5, 0, 6);
  }
  // The stair up the side to the terrace: steps rising toward the front, a landing, rails.
  const sx = bx + bw / 2 + stair / 2;
  const steps = 13;
  const rise = up / (steps + 1);
  const run = 0.26;
  const zTop = tz0 - 0.1;
  for (let i = 0; i < steps; i++) {
    const z = zTop - (steps - i) * run + run / 2;
    b.box(sx, rise * (i + 1) - 0.03, z, stair - 0.1, 0.06, run + 0.02, WOOD, 0.2, 0.05);
  }
  b.box(sx, up - 0.05, (zTop + tz1) / 2, stair - 0.1, 0.1, tz1 - zTop, WOOD, 0.2, 0.05);
  const zBottom = zTop - steps * run;
  b.rod(sx + stair / 2 - 0.05, 0.9, zBottom, sx + stair / 2 - 0.05, up + 0.9, zTop, 0.025, ICING, 0.3);
  b.rod(sx + stair / 2 - 0.05, up + 0.95, zTop, sx + stair / 2 - 0.05, up + 0.95, tz1, 0.025, ICING, 0.3);
  b.rod(sx + stair / 2 - 0.05, 0, zBottom, sx + stair / 2 - 0.05, 0.9, zBottom, 0.03, ICING, 0.3);
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    b.rod(sx + stair / 2 - 0.05, rise * steps * t, zBottom + (zTop - zBottom) * t, sx + stair / 2 - 0.05, rise * steps * t + 0.9, zBottom + (zTop - zBottom) * t, 0.02, ICING, 0.3);
  }
  b.rod(sx + stair / 2 - 0.05, 0, (zTop + tz1) / 2, sx + stair / 2 - 0.05, up, (zTop + tz1) / 2, 0.06, DARK, 0.4);
  if (L) {
    // Festoons along the terrace rail and under the floor's edge.
    L.line(x0, up + 1.12, tz1 + 0.02, x1, up + 1.12, tz1 + 0.02, 0.4, 6);
    L.line(bx - bw / 2, H1 - 0.04, D / 2 + 0.16, bx + bw / 2, H1 - 0.04, D / 2 + 0.16, 0.36, 6);
  }
}

/** A photo kiosk: a white cabinet with a lit screen, a navy cap and a gold star. */
function booth(b: DecorBuilder, L: Lights | null, s: Stall, low: boolean): void {
  const { w: W, d: D } = s;
  b.box(0, 0.45, 0, W, 0.9, D, NAVY, 0.3);
  b.box(0, 1.55, 0, W, 1.3, D, ICING, 0.35, 0.1);
  b.box(0, 1.5, D / 2 + 0.01, W - 0.4, 0.95, 0.02, LIGHT_BLUE, 0.6, 0.9);
  b.box(0, 2.27, 0, W + 0.16, 0.14, D + 0.16, NAVY, 0.3);
  if (low) return;
  b.frame = b.frame!.clone().multiply(new Matrix4().makeTranslation(0, 2.75, 0));
  star5(b, 0.38, GOLD, 0.85, 0.6);
  if (L) {
    L.line(-(W - 0.4) / 2 - 0.05, 1.0, D / 2 + 0.02, (W - 0.4) / 2 + 0.05, 1.0, D / 2 + 0.02, 0.09, 5);
    L.line(-(W - 0.4) / 2 - 0.05, 2.0, D / 2 + 0.02, (W - 0.4) / 2 + 0.05, 2.0, D / 2 + 0.02, 0.09, 5);
  }
}

/** The mascots, about 2 m tall, facing +z: a polar bear in a red scarf and blue cap, and a penguin in a red scarf and hat. */
function mascot(b: DecorBuilder, kind: 'bear' | 'penguin'): void {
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

/** A cord between two pole tops, sagging: the point a share t along it. */
function sagAt(a: Vector3, bb: Vector3, sag: number, t: number, out: Vector3): Vector3 {
  out.lerpVectors(a, bb, t);
  out.y -= sag * 4 * t * (1 - t);
  return out;
}

/** The arc's text and the gate's round sign, painted once. */
function paintSigns(): CanvasTexture {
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
class SignQuads {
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
function mainGate(b: DecorBuilder, L: Lights | null, signs: SignQuads | null, f: Matrix4, width: number, low: boolean): void {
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
      snowflake(b, s * R, 1.5, -0.46, 0.3, ICING, 0.4);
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
function whiteGate(b: DecorBuilder, L: Lights | null, signs: SignQuads | null, f: Matrix4, width: number, low: boolean): void {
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
  for (const zz of [-0.31, 0.31]) for (const s of [-1, 1]) snowflake(b, s * (hw - 0.55), 4.35, zz, 0.3, LIGHT_BLUE, 0.4);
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
function phoneFir(b: DecorBuilder, spec: FirSpec, envelope: (y: number) => number): void {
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
function stepHouse(b: DecorBuilder, L: Lights | null, low: boolean): void {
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

export interface Fair {
  group: Group;
  /** The tree's foot, for its music. */
  tree: { x: number; z: number };
}

/** Builds the fair (null when Fountain Square isn't laid out). */
export function createFair(terrain: Terrain): Fair | null {
  const layout: FairLayout = fairLayout();
  if (!layout.stalls.length) return null;
  const low = QUALITY.low;
  const rand = rng(2026);
  const group = new Group();
  group.name = 'new-year-fair';
  const b = new DecorBuilder();
  const leds = new LedBuilder();
  const L = low ? null : new Lights(leds, rand);
  const signs = low ? null : new SignQuads();
  const ground = (x: number, z: number) => terrain.heightAt(x, z);

  for (const s of layout.stalls) {
    const f = frameAt(s.x, ground(s.x, s.z) - 0.02, s.z, s.fx, s.fz);
    b.frame = f;
    if (L) L.frame = f;
    if (s.kind === 'container') container(b, L, s, rand, low);
    else if (s.kind === 'restaurant') restaurant(b, L, s, rand, low);
    else if (s.kind === 'booth') booth(b, L, s, low);
    else chalet(b, L, s, rand, low);
  }

  // The tree, its trimmings, and the house at its foot.
  const t = layout.tree;
  const foot = new Vector3(t.x, ground(t.x, t.z), t.z);
  const extra: BufferGeometry[] = [];
  const fir = low ? null : buildFir(FAIR_FIR, leds, foot);
  if (!fir) {
    // Phones: a tree of cones in the decor mesh (one draw for the whole fair), not the fir's needled boughs.
    const { height, radius, skirt } = FAIR_FIR;
    b.frame = frameAt(foot.x, foot.y, foot.z, 1, 0);
    phoneFir(b, FAIR_FIR, (y) => Math.max(0.4, radius * Math.max(0, 1 - (y - skirt) / (height - skirt)) ** 0.9));
  } else {
    const foliage = new Mesh(fir.foliage, firMaterial());
    foliage.name = 'fair-tree-foliage';
    foliage.position.copy(foot);
    foliage.castShadow = true;
    foliage.receiveShadow = true;
    group.add(nearAround(foliage, 1500, 450));
  }
  if (fir?.decor) extra.push(fir.decor.translate(foot.x, foot.y, foot.z));
  if (fir?.star) extra.push(fir.star.translate(foot.x, foot.y, foot.z));
  if (fir) {
    // Red bows, gold stars and white snowflakes over the boughs.
    for (let k = 0; k < 110; k++) {
      const y = 1.4 + rand() * (FAIR_FIR.height - 3);
      const a = rand() * Math.PI * 2;
      const r = fir.envelope(y) * 0.9 + 0.08;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      b.frame = frameAt(foot.x + ca * r, foot.y + y, foot.z + sa * r, ca, sa);
      const pick = k % 3;
      const size = 0.75 + (1 - y / FAIR_FIR.height) * 0.6;
      if (pick === 0) {
        for (const sd of [-1, 1]) {
          b.sphere(sd * 0.14 * size, 0.02, 0, 0.16 * size, 0.1 * size, 0.06, DEEP_RED, 0.35, 0.06, 0, 0, sd * 0.4);
          b.box(sd * 0.06 * size, -0.2 * size, 0, 0.07 * size, 0.3 * size, 0.02, DEEP_RED, 0.35, 0.06, 0, 0, sd * 0.25);
        }
        b.sphere(0, 0.02, 0.02, 0.06 * size, 0.06 * size, 0.05, DEEP_RED, 0.35, 0.06);
      } else if (pick === 1) {
        star5(b, 0.3 * size, GOLD, 0.85, 0.45);
      } else {
        snowflake(b, 0, 0, 0, 0.3 * size, ICING, 0.6);
      }
    }
  }
  b.frame = frameAt(foot.x + t.fx * 3.95, foot.y, foot.z + t.fz * 3.95, t.fx, t.fz);
  if (L) L.frame = b.frame;
  stepHouse(b, L, low);

  // The gates and the fence by the main one.
  layout.arches.forEach((a, i) => {
    const f = frameAt(a.x, ground(a.x, a.z) - 0.02, a.z, a.fx, a.fz);
    b.frame = f;
    if (L) L.frame = f;
    if (i === 0) mainGate(b, L, signs, f, a.width, low);
    else whiteGate(b, L, signs, f, a.width, low);
  });
  b.frame = null;
  if (!low) {
    const FENCE = hex(0x2a4fa0);
    for (const [ax, az, bx, bz] of layout.fences) {
      const len = Math.hypot(bx - ax, bz - az);
      const yaw = Math.atan2(-(bz - az), bx - ax);
      const n = Math.round(len / 0.16);
      for (let i = 0; i <= n; i++) {
        const x = ax + ((bx - ax) * i) / n;
        const z = az + ((bz - az) * i) / n;
        const y = ground(x, z);
        b.box(x, y + 0.5, z, 0.08, 1.0, 0.025, FENCE, 0.3, 0.05, yaw);
        b.box(x, y + 1.02, z, 0.057, 0.057, 0.025, FENCE, 0.3, 0.05, yaw, 0, Math.PI / 4);
      }
      const y = ground((ax + bx) / 2, (az + bz) / 2);
      for (const h of [0.3, 0.8]) b.box((ax + bx) / 2, y + h, (az + bz) / 2, len, 0.07, 0.03, FENCE, 0.3, 0.05, yaw);
    }

    // The mascots.
    for (const m of layout.mascots) {
      b.frame = frameAt(m.x, ground(m.x, m.z), m.z, m.fx, m.fz);
      mascot(b, m.kind);
    }
    b.frame = null;

    // Poles, and the cords between them: pennants or festoon bulbs.
    const tops = layout.poles.map(([x, z, h]) => new Vector3(x, ground(x, z) + h, z));
    layout.poles.forEach(([x, z, h], i) => {
      const y = ground(x, z);
      b.cylinder(x, y + h / 2, z, 0.055, h, POLE, 0.55, 0, 6);
      b.cylinder(x, y + 0.1, z, 0.13, 0.2, POLE, 0.55, 0, 6);
      b.sphere(x, tops[i].y + 0.06, z, 0.07, 0.07, 0.07, POLE, 0.6, 0, 0, 0, 0, true);
    });
    const p = new Vector3();
    const p2 = new Vector3();
    for (const [ia, ib, pennants] of layout.spans) {
      const A = tops[ia].clone().setY(tops[ia].y - 0.1);
      const B = tops[ib].clone().setY(tops[ib].y - 0.1);
      const len = A.distanceTo(B);
      const sag = 0.25 + 0.045 * len;
      const cuts = Math.max(3, Math.round(len / 1.5));
      for (let i = 0; i < cuts; i++) {
        sagAt(A, B, sag, i / cuts, p);
        sagAt(A, B, sag, (i + 1) / cuts, p2);
        b.rod(p.x, p.y, p.z, p2.x, p2.y, p2.z, 0.007, DARK, 0.3);
      }
      const side = new Vector3(B.z - A.z, 0, A.x - B.x).normalize();
      if (pennants) {
        const n = Math.floor(len / 0.33);
        for (let i = 0; i < n; i++) {
          const t0 = (i + 0.1) / n;
          const t1 = (i + 0.9) / n;
          const a = sagAt(A, B, sag, t0, new Vector3());
          const c = sagAt(A, B, sag, t1, new Vector3());
          const tip = sagAt(A, B, sag, (t0 + t1) / 2, new Vector3()).add(side.clone().multiplyScalar((rand() - 0.5) * 0.12));
          tip.y -= 0.36;
          b.triangle(a, c, tip, PENNANTS[i % 2], 0.08, 0.04);
        }
      }
      // Festoon bulbs on every cord, hanging between the pennants where there are some.
      const n = Math.floor(len / (pennants ? 0.66 : 0.5));
      for (let i = 1; i < n; i++) {
        sagAt(A, B, sag, i / n, p);
        leds.add(p.x, p.y - 0.09, p.z, 6, rand());
      }
    }

    // The light strings fanning from the star to the poles round the tree, and the cords between those poles.
    const crown = new Vector3(foot.x, foot.y + FAIR_FIR.height - 0.4, foot.z);
    const ring = layout.canopy.map((i) => ({ i, a: Math.atan2(layout.poles[i][1] - t.z, layout.poles[i][0] - t.x) })).sort((u, w2) => u.a - w2.a);
    const fans = 84;
    for (let k = 0; k < ring.length; k++) {
      const P = ring[k];
      const Q = ring[(k + 1) % ring.length];
      let gap = Q.a - P.a;
      if (gap <= 0) gap += Math.PI * 2;
      if (gap > 1.3 || ring.length < 3) continue;
      const A = tops[P.i];
      const B = tops[Q.i];
      const len = A.distanceTo(B);
      const sag = 0.3 + 0.03 * len;
      const nb = Math.floor(len / 0.28);
      for (let i = 0; i <= nb; i++) {
        sagAt(A, B, sag, i / nb, p);
        leds.add(p.x, p.y - 0.05, p.z, 0, rand());
      }
      // The radial strings landing on this cord: where each direction from the tree crosses it.
      const first = Math.ceil((P.a / (Math.PI * 2)) * fans);
      for (let j = first; ; j++) {
        let ang = (j / fans) * Math.PI * 2;
        let d = ang - P.a;
        if (d < 0) d += Math.PI * 2;
        if (d >= gap) break;
        ang = P.a + d;
        const dx = Math.cos(ang);
        const dz = Math.sin(ang);
        // Ray from the tree against the segment A-B (in plan).
        const ex = B.x - A.x;
        const ez = B.z - A.z;
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-6) continue;
        const u = ((A.x - t.x) * dz - (A.z - t.z) * dx) / den;
        if (u < 0 || u > 1) continue;
        const E = sagAt(A, B, sag, u, new Vector3());
        const sl = crown.distanceTo(E);
        const ssag = 0.5 + 0.02 * sl;
        const n = Math.floor(sl / 0.22);
        for (let i = 3; i <= n; i++) {
          sagAt(crown, E, ssag, i / n, p);
          leds.add(p.x, p.y, p.z, rand() < 0.1 ? 1 : 0, rand());
        }
      }
    }
  }

  const decor = b.build();
  const merged = decor ? mergeGeometries(extra.length ? [decor, ...extra] : [decor]) : null;
  if (merged) {
    const mesh = new Mesh(merged, decorMaterial());
    mesh.name = 'fair-decor';
    mesh.castShadow = !low;
    mesh.receiveShadow = true;
    group.add(nearOnly(mesh, 700, 320));
  }
  const bulbs = leds.build();
  if (bulbs) {
    const mesh = new Mesh(bulbs, ledMaterial());
    mesh.name = 'fair-leds';
    mesh.renderOrder = 2;
    group.add(nearOnly(mesh, 1500, 0));
  }
  const signGeo = signs?.build();
  if (signGeo) {
    const mesh = new Mesh(signGeo, new MeshBasicMaterial({ map: paintSigns(), alphaTest: 0.45, toneMapped: true }));
    mesh.name = 'fair-signs';
    group.add(nearOnly(mesh, 400, 0));
  }
  return { group, tree: { x: t.x, z: t.z } };
}
