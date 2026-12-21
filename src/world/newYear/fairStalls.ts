import { Color, Matrix4, SRGBColorSpace } from 'three';
import type { DecorBuilder } from './decorBuilder';
import type { Stall } from './fairLayout';
import { BOARDS, CONTAINERS, DARK, DEEP_RED, GOLD, GOODS, GREEN, ICING, LIGHT_BLUE, NAVY, RED, SIGNS, SNOW, WARM, WOOD, WOOL, gableRoof, snowflake, star5, type Lights } from './fairParts';

/** The fair's stalls (fair.ts), each in its own frame: its foot at the origin, its counter to +z. */

/** A house, kiosk or the balloon house: boards, a counter under an opening to a lit inside, a snowy gable roof. */
export function chalet(b: DecorBuilder, L: Lights | null, s: Stall, rand: () => number, low: boolean): void {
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
    b.box(0, H / 2, 0, W, H, D, body, 2.25);
    b.box(0, (y0 + y1) / 2, D / 2 + 0.01, ox * 2, y1 - y0, 0.02, WARM, 0.2, 0.4);
    gableRoof(b, null, 0, 0, W, D, H, kiosk ? 0.7 : 0.66, { roof: balloon ? RED : SNOW, barge: trim, gable: body, stars: false, led: null }, true);
    return;
  }
  b.box(0, 0.06, 0, W + 0.04, 0.12, D + 0.04, DARK, 0.2);
  // The walls, of boards (shine 2 and up: the decor shader draws planks on them).
  b.box(0, H / 2, -R / 2, W, H, D - R, body, 2.25);
  b.box(0, y0 / 2, D / 2 - R / 2, W, y0, R, body, 2.25);
  b.box(0, (y1 + H) / 2, D / 2 - R / 2, W, H - y1, R, body, 2.25);
  for (const side of [-1, 1]) b.box(side * (ox + (W / 2 - ox) / 2), (y0 + y1) / 2, D / 2 - R / 2, W / 2 - ox, y1 - y0, R, body, 2.25);
  // The lit inside.
  b.box(0, (y0 + y1) / 2, D / 2 - R + 0.01, ox * 2, y1 - y0, 0.02, WARM, 0.2, 0.32);
  b.box(0, y1 - 0.01, D / 2 - R / 2, ox * 2, 0.02, R, WARM, 0.2, 0.55);
  if (!low) {
    // The boards' seams along the sides and the back, and white corner boards.
    const seam = body.clone().multiplyScalar(0.7);
    for (let y = 0.34; y < H - 0.1; y += 0.3) {
      for (const sx of [-1, 1]) b.panel(sx * (W / 2 + 0.004), y, -R / 2, D - R - 0.04, 0.025, seam, 0.2, 0, (sx * Math.PI) / 2);
      b.panel(0, y, -D / 2 - 0.004, W - 0.04, 0.025, seam, 0.2, 0, Math.PI);
      // And across the front, below the counter and above the opening.
      if (y < y0 - 0.1 || y > y1 + 0.05) b.panel(0, y, D / 2 + 0.004, W - 0.04, 0.025, seam, 0.2, 0);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(sx * (W / 2 - 0.03), H / 2, sz * (D / 2 - 0.03), 0.08, H, 0.08, trim, 0.3, 0.05);
  }
  // The counter, iced.
  b.box(0, y0 + 0.03, D / 2 - R / 2 + 0.07, W + 0.08, 0.06, R + 0.16, ICING, 0.35, 0.15);
  if (!low) {
    // Shelves of goods.
    for (const sy of [y0 + 0.3, y0 + 0.6]) {
      b.box(0, sy, D / 2 - R + 0.13, ox * 2 - 0.08, 0.03, 0.22, WOOD, 0.2, 0.25);
      // Goods at their real size, in the colors of real goods: jars of jam and honey, tins and boxes of
      // sweets, folded knitwear, bottles (all boxes, to keep the triangles down).
      const z = D / 2 - R + 0.12;
      for (let x = -ox + 0.07; x < ox - 0.08; ) {
        const pick = rand();
        const tone = GOODS[Math.floor(rand() * GOODS.length)];
        let gw: number;
        if (pick < 0.35) {
          // A row of jars, their lids gold or red.
          const n = 2 + Math.floor(rand() * 3);
          for (let k = 0; k < n; k++) {
            b.box(x + 0.03 + k * 0.065, sy + 0.05, z, 0.055, 0.07, 0.055, tone, 0.7, 0.15);
            b.box(x + 0.03 + k * 0.065, sy + 0.092, z, 0.058, 0.014, 0.058, k % 2 ? GOLD : DEEP_RED, 0.8, 0.1);
          }
          gw = n * 0.065;
        } else if (pick < 0.6) {
          // Boxes of sweets, stacked.
          gw = 0.08 + rand() * 0.08;
          const n = 1 + Math.floor(rand() * 3);
          for (let k = 0; k < n; k++) b.box(x + gw / 2, sy + 0.015 + 0.025 + k * 0.05, z, gw, 0.045, 0.11, k % 2 ? tone : GOODS[Math.floor(rand() * GOODS.length)], 0.35, 0.12);
        } else if (pick < 0.82) {
          // Folded knitwear, in a pile.
          gw = 0.16;
          const n = 2 + Math.floor(rand() * 3);
          for (let k = 0; k < n; k++) b.box(x + gw / 2 + (rand() - 0.5) * 0.01, sy + 0.015 + 0.018 + k * 0.034, z, gw, 0.032, 0.12, WOOL[Math.floor(rand() * WOOL.length)], 0.05, 0.1);
        } else {
          // Bottles.
          const n = 2 + Math.floor(rand() * 3);
          for (let k = 0; k < n; k++) {
            b.box(x + 0.02 + k * 0.045, sy + 0.08, z, 0.036, 0.13, 0.036, tone, 0.8, 0.18);
            b.box(x + 0.02 + k * 0.045, sy + 0.17, z, 0.014, 0.05, 0.014, tone, 0.8, 0.18);
          }
          gw = n * 0.045;
        }
        x += gw + 0.02 + rand() * 0.03;
      }
    }
    // Goods on the counter: baskets of sweets and little boxes, and the icing dripping off its edge.
    for (let x = -ox + 0.15; x < ox - 0.15; x += 0.22 + rand() * 0.25) {
      if (rand() < 0.35) continue;
      const tone = GOODS[Math.floor(rand() * GOODS.length)];
      if (rand() < 0.5) {
        b.box(x, y0 + 0.1, D / 2 - R + 0.22, 0.2, 0.08, 0.15, WOOD, 0.15, 0.12);
        for (let k = 0; k < 4; k++) b.box(x - 0.07 + k * 0.047, y0 + 0.15, D / 2 - R + 0.22, 0.04, 0.03, 0.1, GOODS[Math.floor(rand() * GOODS.length)], 0.4, 0.15);
      } else {
        b.box(x, y0 + 0.09, D / 2 - R + 0.22, 0.1, 0.06, 0.08, tone, 0.4, 0.15);
      }
    }
    b.box(0, y0 - 0.03, D / 2 + 0.07, W + 0.08, 0.07, 0.05, trim, 0.35, 0.15);
    for (let x = -W / 2 + 0.06; x < W / 2 - 0.04; x += 0.17 + rand() * 0.06) {
      const len = 0.06 + rand() * (balloon ? 0.08 : 0.2);
      b.panel(x, y0 - 0.065 - len / 2, D / 2 + 0.096, 0.1, len + 0.01, trim, 0.35, 0.15);
    }
    // Snowflakes on the counter's front, a sign over the opening.
    const flakes = kiosk ? [0] : [-W * 0.26, W * 0.26];
    for (const fx of flakes) snowflake(b, fx, y0 * 0.45, D / 2 + 0.012, 0.22, balloon ? GOLD : ICING, 0.3);
    b.box(0, (y1 + H) / 2, D / 2 + 0.02, ox * 1.5, (H - y1) * 0.62, 0.03, SIGNS[Math.floor(rand() * SIGNS.length)], 0.3, 0.42);
    // Some houses have a striped awning over the opening and knitwear hung inside it, the rest a fir garland.
    const awning = !balloon && !kiosk && s.seed > 0.55;
    if (awning) {
      const stripes = 8;
      const sw = (ox * 2 + 0.2) / stripes;
      const color = s.seed > 0.78 ? DEEP_RED : NAVY;
      for (let i = 0; i < stripes; i++) b.box(-ox - 0.1 + sw * (i + 0.5), y1 + 0.0, D / 2 + 0.22, sw + 0.002, 0.02, 0.44, i % 2 ? ICING : color, 0.1, 0.12, 0, 0.36);
      // Its scalloped front edge.
      for (let i = 0; i < stripes; i++) b.box(-ox - 0.1 + sw * (i + 0.5), y1 - 0.13, D / 2 + 0.425, sw * 0.9, 0.09, 0.012, i % 2 ? ICING : color, 0.1, 0.12);
      for (let i = 0; i < 5; i++) {
        const hx = -ox + 0.25 + ((ox * 2 - 0.5) * i) / 4;
        const len = 0.32 + rand() * 0.25;
        b.box(hx, y1 - 0.06 - len / 2, D / 2 - R + 0.32, 0.13, len, 0.015, WOOL[Math.floor(rand() * WOOL.length)], 0.05, 0.1);
      }
    }
    if (!balloon && !kiosk && !awning) {
      // A fir garland over the opening, dipping between its ends, with red and gold baubles and fairy lights
      // (the Nargis Fund's photos of the 2026 houses).
      const gz = D / 2 + 0.07;
      const n = 10;
      for (let i = 0; i < n; i++) {
        const t0 = i / n;
        const t1 = (i + 1) / n;
        const at = (t: number): [number, number] => [-ox - 0.05 + (2 * ox + 0.1) * t, y1 + 0.02 - 0.13 * Math.sin(Math.PI * ((t * 2) % 1))];
        const [ax, ay] = at(t0);
        const [bx, by] = at(t1);
        b.rod(ax, ay, gz, bx, by, gz, 0.055, GREEN, 0.1);
        b.bead(bx, by - 0.07, gz + 0.04, 0.045, i % 2 ? GOLD : DEEP_RED, 0.95, 0.15);
        if (L) L.at((ax + bx) / 2, (ay + by) / 2 + 0.03, gz + 0.06, 0);
      }
      for (const e of [-1, 1]) {
        b.rod(e * (ox + 0.05), y1 + 0.02, gz, e * (ox + 0.07), y0 + 0.12, gz, 0.05, GREEN, 0.1);
        for (let y = y0 + 0.25; y < y1; y += 0.3) {
          b.bead(e * (ox + 0.1), y, gz + 0.04, 0.04, y % 0.6 > 0.3 ? GOLD : DEEP_RED, 0.95, 0.15);
          if (L) L.at(e * (ox + 0.03), y + 0.15, gz + 0.06, 0);
        }
      }
    }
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
    // A string of warm bulbs along the top of the opening inside, lighting the goods.
    L.line(-ox + 0.08, y1 - 0.05, D / 2 - R / 2, ox - 0.08, y1 - 0.05, D / 2 - R / 2, 0.16, 3);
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
export function container(b: DecorBuilder, L: Lights | null, s: Stall, rand: () => number, low: boolean): void {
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
  const rib = color.clone().multiplyScalar(0.8);
  for (let x = -W / 2 + 0.3; x < W / 2 - 0.2; x += 0.28) b.panel(x, H / 2, -D / 2 - 0.004, 0.11, H - 0.3, rib, 0.35, 0, Math.PI);
  for (const sx of [-1, 1]) {
    for (let z = -D / 2 + 0.3; z < D / 2 - 0.2; z += 0.28) b.panel(sx * (W / 2 + 0.004), H / 2, z, 0.11, H - 0.3, rib, 0.35, 0, (sx * Math.PI) / 2);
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
export function restaurant(b: DecorBuilder, L: Lights | null, s: Stall, rand: () => number, low: boolean): void {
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
export function booth(b: DecorBuilder, L: Lights | null, s: Stall, low: boolean): void {
  const { w: W, d: D } = s;
  b.box(0, 0.45, 0, W, 0.9, D, NAVY, 0.3);
  b.box(0, 1.55, 0, W, 1.3, D, ICING, 0.35, 0.02);
  b.box(0, 1.5, D / 2 + 0.01, W - 0.4, 0.95, 0.02, LIGHT_BLUE, 0.6, 0.5);
  b.box(0, 2.27, 0, W + 0.16, 0.14, D + 0.16, NAVY, 0.3);
  if (low) return;
  b.frame = b.frame!.clone().multiply(new Matrix4().makeTranslation(0, 2.75, 0));
  star5(b, 0.38, GOLD, 0.85, 0.6);
  if (L) {
    L.line(-(W - 0.4) / 2 - 0.05, 1.0, D / 2 + 0.02, (W - 0.4) / 2 + 0.05, 1.0, D / 2 + 0.02, 0.09, 5);
    L.line(-(W - 0.4) / 2 - 0.05, 2.0, D / 2 + 0.02, (W - 0.4) / 2 + 0.05, 2.0, D / 2 + 0.02, 0.09, 5);
  }
}
