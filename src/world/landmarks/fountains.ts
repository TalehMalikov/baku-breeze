import { Color } from 'three';
import { landmarkFountains } from '../streetFurniture';
import type { Terrain } from '../terrain';
import { BALLS_POOL, CHANNEL, HIPPO_FOUNTAIN, MAIN_FOUNTAIN, ROUND_POOLS, SMALL_POOL } from './fountainSquareData';
import { offsetRing, toV2, type MeshBuilder, type V2, type V3 } from './meshBuilder';
import { arcBlock, ccw, circle, ellipsoid, groundRange, prof, sharp } from './squareKit';
import { paint, SURF } from './squareMaterial';
import type { FxBuilder } from './waterFx';

/**
 * Fountain Square's fountains, after photos:
 * - the big one in the middle of its west half: a round pool 14 m across with a
 *   gray granite saucer on a flaring pedestal, water spilling off the saucer's
 *   rim, a dome of jets over it and a ring of jets arching in from the pool's
 *   edge, with a curved white colonnade (Tuscan columns, urns) round its west side;
 * - "the balls": five mirror-steel spheres in a bronze dish on a lattice stem,
 *   in a square granite basin;
 * - a stepped cone of warm ochre stone with stone hippopotamuses round it;
 * - a small diamond pool, two round pools clad in glass mosaic, and a long
 *   channel of water (mapped in 2026) with jets leaping over it.
 * Solid parts go into `solid` (or `detail`, drawn near the camera only), water
 * effects into `fx`. Each pool is handed to the street furniture so the map's
 * generic basin there is left out.
 */
export interface FountainBuilders {
  solid: MeshBuilder;
  detail: MeshBuilder;
  fx: FxBuilder;
}

const GRANITE = 0x8e8f8c;
const DARK_GRANITE = 0x5d5f60;
const WHITE = 0xe6e0d2;
const OCHRE = 0xc49a58;
const BRONZE = 0x6b4b2a;
const CHROME = 0xf2f2f2;
const WATER = 0x10303a;

const TAU = Math.PI * 2;

/** Average ground over a ring, and the lowest point (where a basin's wall must reach down to). */
function seat(terrain: Terrain, ring: V2[]): { g: number; low: number } {
  const [lo, hi] = groundRange(terrain, ring);
  return { g: (lo + hi) / 2, low: lo - 0.3 };
}

function tint(hex: number): Color {
  return new Color(hex);
}

export function buildFountains(terrain: Terrain, b: FountainBuilders, low: boolean): void {
  mainFountain(terrain, b, low);
  ballsFountain(terrain, b, low);
  hippoFountain(terrain, b, low);
  smallPool(terrain, b);
  roundPools(terrain, b);
  channel(terrain, b, low);
}

function mainFountain(terrain: Terrain, { solid, detail, fx }: FountainBuilders, low: boolean): void {
  const [cx, cz] = MAIN_FOUNTAIN;
  const R = 7;
  const ring = circle(cx, cz, R, 32);
  landmarkFountains.push(ring);
  const { g, low: y0 } = seat(terrain, ring);
  const seg = low ? 36 : 56;
  solid.ground = g;
  // The pool's rim: a polished coping with a rounded lip.
  paint(solid, GRANITE, SURF.polished);
  solid.lathe(cx, cz, sharp(prof(g, [[R, y0 - g], [R, 0.4], [R - 0.03, 0.5], [R - 0.5, 0.5], [R - 0.52, 0.44], [R - 0.52, 0.05]])), seg);
  paint(solid, WATER, SURF.water);
  solid.lathe(cx, cz, prof(g, [[R - 0.5, 0.36], [0, 0.36]]), seg);
  // The pedestal flares from a round plinth up into the saucer; faceted like the cut stone.
  paint(solid, GRANITE, SURF.polished);
  solid.lathe(
    cx,
    cz,
    sharp(prof(g, [[1.9, 0.1], [1.9, 0.55], [1.62, 0.62], [1.5, 0.84], [1.12, 1.0]])).concat(
      prof(g, [[0.8, 1.35], [0.64, 1.85], [0.68, 2.1], [0.92, 2.36], [1.5, 2.62], [2.4, 2.84], [3.2, 2.98], [3.45, 3.04]]),
      sharp(prof(g, [[3.45, 3.04], [3.47, 3.16], [3.32, 3.18], [3.3, 3.08], [0.5, 3.0], [0, 3.0]])),
    ),
    low ? 16 : 24,
    { faceted: true },
  );
  paint(solid, WATER, SURF.water);
  solid.lathe(cx, cz, prof(g, [[3.31, 3.12], [0, 3.12]]), low ? 24 : 40);
  // The nozzle at the top.
  paint(solid, BRONZE, SURF.bronze);
  solid.lathe(cx, cz, prof(g, [[0.45, 3.05], [0.42, 3.22], [0.26, 3.33], [0.1, 3.37], [0, 3.38]]), 12);

  // Water: the sheet off the saucer, the dome of jets, a tall middle jet, the ring of jets from the rim.
  fx.setTint(tint(0xffe2b0), 0.35);
  fx.veil(cx, cz, [[3.47, g + 3.14], [3.62, g + 3.0], [3.8, g + 2.4], [3.96, g + 1.4], [4.06, g + 0.37]], seg);
  fx.setTint(tint(0xffe2b0));
  const dome = low ? 16 : 28;
  for (let i = 0; i < dome; i++) {
    const a = (i / dome) * TAU;
    fx.arc([cx, g + 3.37, cz], [cx + Math.cos(a) * 2.75, g + 3.13, cz + Math.sin(a) * 2.75], 1.5, 0.035, low ? 6 : 10, 3);
  }
  fx.tube([[cx, g + 3.37, cz], [cx, g + 4.6, cz], [cx, g + 5.5, cz]], 0.1, 5);
  fx.setTint(tint(0xcfe6ff));
  const jets = low ? 20 : 32;
  for (let i = 0; i < jets; i++) {
    const a = ((i + 0.5) / jets) * TAU;
    fx.arc([cx + Math.cos(a) * (R - 0.6), g + 0.42, cz + Math.sin(a) * (R - 0.6)], [cx + Math.cos(a) * 4.5, g + 0.36, cz + Math.sin(a) * 4.5], 1.4, 0.03, low ? 6 : 9, 3);
  }

  colonnade(terrain, solid, detail, low);
}

/**
 * The colonnade: two curved rows of white Tuscan columns under a curved
 * entablature, round the path that loops past the fountain's west side, with
 * stone urns on top over each column.
 */
function colonnade(terrain: Terrain, solid: MeshBuilder, detail: MeshBuilder, low: boolean): void {
  const cx = -68.6;
  const cz = -520.8;
  const R = 13.6;
  const deg = Math.PI / 180;
  for (const [a0, a1] of [
    [138 * deg, 171 * deg],
    [189 * deg, 222 * deg],
  ]) {
    const n = 5;
    const angles = Array.from({ length: n }, (_, i) => a0 + ((a1 - a0) * i) / (n - 1));
    const grounds = angles.map((a) => terrain.heightAt(cx + Math.cos(a) * R, cz + Math.sin(a) * R));
    const base = Math.max(...grounds) + 0.3;
    const lowest = Math.min(...grounds) - 0.25;
    const pad = 1.4 / R;
    paint(solid, WHITE, SURF.stone);
    solid.ground = lowest;
    // The stylobate, a curved step, level on the slope.
    arcBlock(solid, cx, cz, R - 0.75, R + 0.75, a0 - pad, a1 + pad, lowest, base, 16);
    const shaft = 3.2;
    const top = base + 0.32 + shaft + 0.36;
    for (const a of angles) {
      const x = cx + Math.cos(a) * R;
      const z = cz + Math.sin(a) * R;
      solid.box(x, z, base, base + 0.18, 0.66, 0.66, a);
      solid.lathe(x, z, sharp(prof(base, [[0.32, 0.18], [0.32, 0.26], [0.27, 0.32], [0.25, 0.32]])).concat(prof(base + 0.32, [[0.25, 0], [0.235, shaft * 0.5], [0.205, shaft]])), low ? 8 : 12);
      solid.lathe(x, z, sharp(prof(base + 0.32 + shaft, [[0.205, 0], [0.24, 0.06], [0.24, 0.1], [0.3, 0.18]])), low ? 8 : 12);
      solid.box(x, z, top - 0.18, top, 0.66, 0.66, a);
    }
    // The entablature: architrave, frieze, and a cornice that juts out.
    arcBlock(solid, cx, cz, R - 0.3, R + 0.3, a0 - pad * 0.3, a1 + pad * 0.3, top, top + 0.42, 16, true);
    arcBlock(solid, cx, cz, R - 0.38, R + 0.38, a0 - pad * 0.36, a1 + pad * 0.36, top + 0.42, top + 0.56, 16, true);
    // Flower bowls on fluted pedestals at the colonnade's ends.
    for (const a of [a0 - pad * 1.6, a1 + pad * 1.6]) {
      const x = cx + Math.cos(a) * (R - 0.4);
      const z = cz + Math.sin(a) * (R - 0.4);
      const y = terrain.heightAt(x, z);
      solid.ground = y;
      paint(solid, WHITE, SURF.stone);
      solid.lathe(x, z, sharp(prof(y, [[0.42, -0.1], [0.42, 0.22], [0.3, 0.3]])).concat(prof(y, [[0.22, 0.45], [0.17, 0.9], [0.2, 1.05], [0.45, 1.2], [0.75, 1.42], [0.8, 1.5], [0.7, 1.5]])), 14, { faceted: true });
      paint(solid, 0xffffff, SURF.flowers, false);
      solid.lathe(x, z, prof(y, [[0.7, 1.48], [0.4, 1.62], [0, 1.66]]), 12);
    }
    // Urns over the columns.
    paint(detail, WHITE, SURF.stone);
    detail.ground = lowest;
    for (const a of angles) {
      const x = cx + Math.cos(a) * R;
      const z = cz + Math.sin(a) * R;
      detail.box(x, z, top + 0.56, top + 0.72, 0.42, 0.42, a);
      detail.lathe(x, z, prof(top + 0.72, [[0.12, 0], [0.1, 0.08], [0.2, 0.2], [0.27, 0.38], [0.25, 0.5], [0.17, 0.58], [0.21, 0.64], [0.12, 0.7], [0, 0.74]]), 10);
    }
  }
}

function basin(solid: MeshBuilder, ring: V2[], g: number, y0: number, rim = 0.45, water = 0.3, top = 0.5, color = GRANITE): V2[] {
  const inner = ccw(ring);
  const outer = offsetRing(inner, rim);
  paint(solid, color, SURF.polished);
  solid.ground = g;
  solid.prism(outer, y0, g + top);
  solid.cap(outer, g + top, true, [inner]);
  solid.prism([...inner].reverse(), g + 0.05, g + top);
  paint(solid, WATER, SURF.water);
  solid.cap(inner, g + water, true);
  return outer;
}

/**
 * The balls: five mirror-steel spheres in a wide square tray of stainless steel
 * whose sloping sides water runs down, with small jets bubbling round its foot,
 * in a low square basin of pale granite.
 */
function ballsFountain(terrain: Terrain, { solid, fx }: FountainBuilders, low: boolean): void {
  const ring = toV2(BALLS_POOL);
  const outer = offsetRing(ccw(ring), 0.45);
  landmarkFountains.push(outer);
  const { g, low: y0 } = seat(terrain, outer);
  basin(solid, ring, g, y0, 0.45, 0.22, 0.32, 0xb9b3a6);
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  // The tray's axes follow the basin's sides.
  const ux = (ring[1][0] - ring[0][0]) / Math.hypot(ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]);
  const uz = (ring[1][1] - ring[0][1]) / Math.hypot(ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]);
  const sq = (h: number, y: number): V3[] =>
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([a, b]): V3 => [cx + (ux * a - uz * b) * h, y, cz + (uz * a + ux * b) * h]);
  const bottom = sq(1.45, g + 0.22);
  const top = sq(2.3, g + 1.05);
  const lip = sq(2.36, g + 1.1);
  const inner = sq(2.2, g + 1.1);
  paint(solid, 0xd8dcdf, SURF.chrome, false);
  const centroid = (p: V3[]): V3 => [p.reduce((s, v) => s + v[0], 0) / p.length, 0, p.reduce((s, v) => s + v[2], 0) / p.length];
  const c0 = centroid(top);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const face = (a: V3, b: V3, c: V3, d: V3) => {
      const m: V3 = [(a[0] + b[0]) / 2 - c0[0], 0, (a[2] + b[2]) / 2 - c0[2]];
      solid.face([a, b, c, d], [m[0], 0.6 * Math.hypot(m[0], m[2]), m[2]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    };
    face(bottom[i], bottom[j], top[j], top[i]);
    face(top[i], top[j], lip[j], lip[i]);
    // The lip's top and inner side.
    solid.face([lip[i], lip[j], inner[j], inner[i]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  paint(solid, WATER, SURF.water);
  solid.face([...inner].map((p): V3 => [p[0], g + 1.07, p[2]]), [0, 1, 0], inner.map((p): V2 => [p[0], p[2]]));
  // The spheres: four round one in the middle.
  paint(solid, CHROME, SURF.chrome, false);
  const spots: [number, number][] = [
    [0, 0],
    [0.95, 0.95],
    [-0.95, 0.95],
    [0.95, -0.95],
    [-0.95, -0.95],
  ];
  for (const [a, b] of spots) {
    ellipsoid(solid, [cx + (ux * a - uz * b), g + 1.07 + 0.52, cz + (uz * a + ux * b)], [0.58, 0.58, 0.58], 0, low ? 12 : 20);
  }
  // Sheets of water down the tray's sides, and jets bubbling at its foot.
  fx.setTint(tint(0x9cc8ff), 0.55);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const out = (p: V3, k: number): V3 => {
      const dx = p[0] - c0[0];
      const dz = p[2] - c0[2];
      const l = Math.hypot(dx, dz);
      return [p[0] + (dx / l) * k, p[1], p[2] + (dz / l) * k];
    };
    const w = Math.hypot(top[j][0] - top[i][0], top[j][2] - top[i][2]);
    const slope = Math.hypot(1.2, 0.85);
    fx.quad(out(lip[i], 0.03), out(lip[j], 0.03), out(bottom[j], 0.04), out(bottom[i], 0.04), [0, 0, 0], [w, 0, 0], [w, slope, 1], [0, slope, 1]);
  }
  fx.setTint(tint(0xbfe0ff));
  const jets = low ? 8 : 16;
  for (let i = 0; i < jets; i++) {
    const t = (i / jets) * 4;
    const k = Math.floor(t);
    const f = t - k;
    const a = bottom[k % 4];
    const b2 = bottom[(k + 1) % 4];
    const px = a[0] + (b2[0] - a[0]) * f;
    const pz = a[2] + (b2[2] - a[2]) * f;
    const dx = px - c0[0];
    const dz = pz - c0[2];
    const l = Math.hypot(dx, dz);
    const x = px + (dx / l) * 0.9;
    const z = pz + (dz / l) * 0.9;
    fx.tube([[x, g + 0.22, z], [x, g + 0.55, z], [x + (dx / l) * 0.05, g + 0.7, z + (dz / l) * 0.05]], 0.035, 4);
  }
}

function hippoFountain(terrain: Terrain, { solid, detail, fx }: FountainBuilders, low: boolean): void {
  const [cx, cz] = HIPPO_FOUNTAIN;
  const R = 4.2;
  const ring = circle(cx, cz, R, 32);
  landmarkFountains.push(ring);
  const { g, low: y0 } = seat(terrain, ring);
  const seg = low ? 28 : 44;
  solid.ground = g;
  paint(solid, OCHRE, SURF.stone);
  solid.lathe(cx, cz, sharp(prof(g, [[R, y0 - g], [R, 0.42], [R - 0.35, 0.42], [R - 0.35, 0.05]])), seg);
  paint(solid, WATER, SURF.water);
  solid.lathe(cx, cz, prof(g, [[R - 0.35, 0.24], [0, 0.24]]), seg);
  // Six round steps rising to a short drum, water running down every step.
  const steps: [number, number][] = [[3.1, 0.1]];
  const tops: [number, number][] = [];
  for (let k = 0; k < 6; k++) {
    const r = 3.1 - k * 0.5;
    const y = 0.38 + k * 0.26;
    steps.push([r, y], [r - 0.5 > 0.55 ? r - 0.5 : 0.6, y]);
    tops.push([r, y]);
  }
  steps.push([0.6, 0.38 + 5 * 0.26 + 0.3], [0.45, 0.38 + 5 * 0.26 + 0.34], [0, 0.38 + 5 * 0.26 + 0.34]);
  paint(solid, OCHRE, SURF.stone);
  solid.lathe(cx, cz, sharp(prof(g, steps)), seg);
  fx.setTint(tint(0x9fffe0), 0.7);
  tops.forEach(([r, y], k) => {
    const below = k === 0 ? 0.24 : tops[k - 1][1];
    fx.veil(cx, cz, [[r + 0.02, g + y + 0.02], [r + 0.1, g + (y + below) / 2], [r + 0.12, g + below + 0.01]], seg, 1);
  });
  const topY = g + 0.38 + 5 * 0.26 + 0.34;
  fx.setTint(tint(0x9fffe0));
  fx.tube([[cx, topY, cz], [cx, topY + 1.4, cz]], 0.07, 5);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    fx.arc([cx, topY + 0.05, cz], [cx + Math.cos(a) * 0.95, topY - 0.3, cz + Math.sin(a) * 0.95], 0.6, 0.03, 7, 3);
  }
  // Seven hippopotamuses round the rim, facing the fountain.
  paint(detail, 0x8f877b, SURF.stone);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.2;
    const x = cx + Math.cos(a) * (R + 0.9);
    const z = cz + Math.sin(a) * (R + 0.9);
    hippo(detail, x, terrain.heightAt(x, z), z, a + Math.PI, low);
  }
}

/** A stone hippopotamus about 1.4 m long, its head toward `yaw` (radians from +x). */
function hippo(mb: MeshBuilder, x: number, y: number, z: number, yaw: number, low: boolean): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const at = (f: number, up: number, side: number): V3 => [x + f * c - side * s, y + up, z + f * s + side * c];
  const seg = low ? 8 : 12;
  mb.ground = y;
  ellipsoid(mb, at(0, 0.5, 0), [0.66, 0.36, 0.4], yaw, seg);
  ellipsoid(mb, at(0.62, 0.6, 0), [0.32, 0.26, 0.27], yaw, seg);
  ellipsoid(mb, at(0.86, 0.5, 0), [0.2, 0.19, 0.25], yaw, seg);
  for (const side of [-0.12, 0.12]) ellipsoid(mb, at(0.6, 0.86, side), [0.05, 0.07, 0.05], yaw, 6);
  for (const f of [-0.36, 0.36]) {
    for (const side of [-0.22, 0.22]) {
      const p = at(f, 0, side);
      mb.box(p[0], p[2], y - 0.1, y + 0.32, 0.2, 0.2, yaw);
    }
  }
}

function smallPool(terrain: Terrain, { solid, fx }: FountainBuilders): void {
  const ring = toV2(SMALL_POOL);
  const outer = offsetRing(ccw(ring), 0.35);
  landmarkFountains.push(outer);
  const { g, low: y0 } = seat(terrain, outer);
  basin(solid, ring, g, y0, 0.35, 0.3, 0.45, DARK_GRANITE);
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  fx.setTint(tint(0xbfe0ff));
  fx.tube([[cx, g + 0.3, cz], [cx, g + 2.3, cz]], 0.06, 5);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    fx.arc([cx, g + 0.32, cz], [cx + Math.cos(a) * 1.0, g + 0.3, cz + Math.sin(a) * 1.0], 1.2, 0.025, 8, 3);
  }
}

function roundPools(terrain: Terrain, { solid, fx }: FountainBuilders): void {
  for (const [cx, cz, R] of ROUND_POOLS) {
    const ring = circle(cx, cz, R + 0.3, 28);
    landmarkFountains.push(ring);
    const { g, low: y0 } = seat(terrain, ring);
    solid.ground = g;
    // Clad in glass mosaic under a granite coping.
    paint(solid, 0xffffff, SURF.mosaic);
    solid.lathe(cx, cz, prof(g, [[R + 0.3, y0 - g], [R + 0.3, 0.5]]), 36);
    paint(solid, GRANITE, SURF.polished);
    solid.lathe(cx, cz, sharp(prof(g, [[R + 0.36, 0.5], [R + 0.36, 0.6], [R - 0.05, 0.6], [R - 0.05, 0.1]])), 36);
    paint(solid, WATER, SURF.water);
    solid.lathe(cx, cz, prof(g, [[R - 0.05, 0.42], [0, 0.42]]), 36);
    fx.setTint(tint(0xa8d8ff));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      fx.arc([cx, g + 0.42, cz], [cx + Math.cos(a) * R * 0.45, g + 0.42, cz + Math.sin(a) * R * 0.45], 0.8, 0.025, 7, 3);
    }
    fx.tube([[cx, g + 0.42, cz], [cx, g + 1.6, cz]], 0.05, 5);
  }
}

/**
 * The long channel: a shallow L of water edged in granite, following the slope
 * of the square, its surface running downhill, with jets arching in from both
 * edges every three meters.
 */
function channel(terrain: Terrain, { solid, fx }: FountainBuilders, low: boolean): void {
  const c = CHANNEL;
  // Its two arms as a center line with widths, from the outline's corners.
  const mid = (i: number, j: number): V2 => [(c[i * 2] + c[j * 2]) / 2, (c[i * 2 + 1] + c[j * 2 + 1]) / 2];
  const width = (i: number, j: number) => Math.hypot(c[i * 2] - c[j * 2], c[i * 2 + 1] - c[j * 2 + 1]);
  const line: V2[] = [mid(0, 5), mid(1, 4), mid(2, 3)];
  const widths = [width(0, 5), width(1, 4), width(2, 3)];
  landmarkFountains.push(ccw(toV2(c)));
  // Samples every meter along the center line.
  const pts: { x: number; z: number; dx: number; dz: number; w: number; s: number }[] = [];
  let s = 0;
  for (let k = 0; k + 1 < line.length; k++) {
    const [ax, az] = line[k];
    const [bx, bz] = line[k + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(len);
    for (let i = k === 0 ? 0 : 1; i <= n; i++) {
      const t = i / n;
      pts.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / len, dz: (bz - az) / len, w: widths[k] + (widths[k + 1] - widths[k]) * t, s: s + len * t });
    }
    s += len;
  }
  // Mitered sides: average the directions at the corner.
  const sides = pts.map((p, i) => {
    const q = pts[Math.min(i + 1, pts.length - 1)];
    const o = pts[Math.max(i - 1, 0)];
    let dx = q.x - o.x;
    let dz = q.z - o.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const h = p.w / 2;
    const ground = terrain.heightAt(p.x, p.z);
    return { lx: p.x + dz * h, lz: p.z - dx * h, rx: p.x - dz * h, rz: p.z + dx * h, nx: dz, nz: -dx, ground };
  });
  const E = 0.3; // coping width
  const T = 0.28; // coping height over the ground
  const W = 0.12; // water level over the ground
  for (let i = 0; i + 1 < sides.length; i++) {
    const a = sides[i];
    const b = sides[i + 1];
    const ga = a.ground;
    const gb = b.ground;
    // Water, running downhill.
    paint(solid, WATER, SURF.water);
    solid.ground = ga;
    solid.quad([a.lx, ga + W, a.lz], [a.rx, ga + W, a.rz], [b.rx, gb + W, b.rz], [b.lx, gb + W, b.lz], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    paint(solid, DARK_GRANITE, SURF.polished);
    for (const side of [1, -1]) {
      const ax = side > 0 ? a.lx : a.rx;
      const az = side > 0 ? a.lz : a.rz;
      const bx = side > 0 ? b.lx : b.rx;
      const bz = side > 0 ? b.lz : b.rz;
      const ox = a.nx * side * E;
      const oz = a.nz * side * E;
      const pxb = b.nx * side * E;
      const pzb = b.nz * side * E;
      // Each face is given for the left side; the right side's run the other way round.
      const q = (p: V3[]) => {
        const v = side > 0 ? p : [p[3], p[2], p[1], p[0]];
        solid.quad(v[0], v[1], v[2], v[3], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      };
      // Inner face, top, outer face.
      q([[ax, ga + W - 0.02, az], [bx, gb + W - 0.02, bz], [bx, gb + T, bz], [ax, ga + T, az]]);
      q([[ax, ga + T, az], [bx, gb + T, bz], [bx + pxb, gb + T, bz + pzb], [ax + ox, ga + T, az + oz]]);
      q([[ax + ox, ga + T, az + oz], [bx + pxb, gb + T, bz + pzb], [bx + pxb, gb - 0.25, bz + pzb], [ax + ox, ga - 0.25, az + oz]]);
    }
  }
  // Ends.
  for (const e of [sides[0], sides[sides.length - 1]]) {
    paint(solid, DARK_GRANITE, SURF.polished);
    const g = e.ground;
    solid.box((e.lx + e.rx) / 2, (e.lz + e.rz) / 2, g - 0.25, g + T, Math.hypot(e.lx - e.rx, e.lz - e.rz) + E * 2, E, Math.atan2(e.lz - e.rz, e.lx - e.rx));
  }
  // The surface moving downhill (v grows from the high end): faint, a shimmer over the water.
  fx.setTint(tint(0x7fb8ff), 0.28);
  const total = pts[pts.length - 1].s;
  const lowFirst = sides[0].ground < sides[sides.length - 1].ground;
  const v = (i: number) => (lowFirst ? total - pts[i].s : pts[i].s);
  for (let i = 0; i + 1 < sides.length; i++) {
    const a = sides[i];
    const b = sides[i + 1];
    const y = W + 0.015;
    fx.quad(
      [a.lx, a.ground + y, a.lz],
      [a.rx, a.ground + y, a.rz],
      [b.rx, b.ground + y, b.rz],
      [b.lx, b.ground + y, b.lz],
      [0, v(i), 0.5],
      [pts[i].w, v(i), 0.5],
      [pts[i + 1].w, v(i + 1), 0.5],
      [0, v(i + 1), 0.5],
      0,
    );
  }
  // Jets from both edges every three meters, meeting over the middle.
  fx.setTint(tint(0xb8dcff));
  const every = low ? 6 : 3;
  for (let i = 1; i + 1 < pts.length; i += every) {
    const p = sides[i];
    const g = p.ground + W;
    const cxp = (p.lx + p.rx) / 2;
    const czp = (p.lz + p.rz) / 2;
    for (const [sx, sz] of [
      [p.lx, p.lz],
      [p.rx, p.rz],
    ]) {
      fx.arc([sx, g + 0.15, sz], [cxp + (cxp - sx) * 0.25, g, czp + (czp - sz) * 0.25], 0.75, 0.025, 8, 3);
    }
  }
}
