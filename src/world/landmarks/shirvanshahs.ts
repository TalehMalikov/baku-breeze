import { Group, Mesh, type Material } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, offsetRing, toV2, type Arch, type V2, type V3 } from './meshBuilder';
import {
  SINK,
  arcade,
  block,
  ccw,
  centroid,
  column,
  domeProfile,
  edgeToward,
  edgesOf,
  finial,
  Frame,
  frameBox,
  hash,
  inside,
  latticeWindow,
  pishtaq,
  rect,
  revolve,
  sanitizeNormals,
  slit,
  strip,
  type Edge,
  type Ring,
} from './shirvanshahsKit';
import { buildGrounds, type PalaceBuilders } from './shirvanshahsGrounds';
import { doorMaterial, ironMaterial, lampGlassMaterial, latticeMaterial, turbeDomeMaterial } from './shirvanshahsMaterials';
import { stoneMaterial } from './stone';

/**
 * The Palace of the Shirvanshahs (15th century), on the high point of the Old
 * City, modeled after photos of the complex and its published plan (see
 * CREDITS.md). Each building follows its OSM footprint:
 *
 * - the palace: a two-storey block of plain ashlar whose masses step in and
 *   out, with latticed windows, a tall west portal into an octagonal hall
 *   under a big dome;
 * - the Divankhana: an octagonal rotunda ringed by a pointed arcade, under a
 *   faceted stone dome, with a carved west portal, in a court framed on three
 *   sides by a pointed arcade;
 * - the Shah Mosque with its minaret (a round shaft, an inscription band, a
 *   muqarnas corbel carrying a railed balcony, and a ribbed cap), its two
 *   smooth domes and its north portal;
 * - the family burial vault with its ribbed dome carved in a net of stars,
 *   and its east portal with a muqarnas hood;
 * - the octagonal mausoleum of Seyyid Yahya Bakuvi under a stone tent;
 * - the grounds (see shirvanshahsGrounds.ts): the stepped compound walls with
 *   their lanterns and gates (Murad's Gate among them), the Bayil stones'
 *   arcade, the bathhouse ruins, the Keygubad mosque's remains, gardens and
 *   cypresses.
 */

/** Latticed windows along a ring's walls: `levels` of [height above g, width, height], spaced about `spacing`. */
function ringWindows(
  pb: PalaceBuilders,
  ring: Ring,
  g: number,
  levels: [number, number, number][],
  spacing: number,
  skip: (p: V2, e: Edge) => boolean,
  seed: number,
): void {
  edgesOf(ring).forEach((e, k) => {
    if (e.len < 2.4) return;
    const count = Math.max(1, Math.floor(e.len / spacing));
    for (let i = 0; i < count; i++) {
      const u = (e.len / count) * (i + 0.5);
      const at: V2 = [e.a[0] + e.t[0] * u, e.a[1] + e.t[1] * u];
      if (skip(at, e)) continue;
      const f = new Frame(at, e.n);
      levels.forEach(([y, w, h], l) => {
        const lit = hash(seed + k * 13.1 + i * 3.7 + l) > 0.55;
        latticeWindow(pb.stone, pb.lattice, f, 0, g + y, w, h, lit);
      });
    }
  });
}

/** Stone rain spouts along the top of a ring's walls. */
function spouts(b: MeshBuilder, ring: Ring, top: number, spacing: number): void {
  for (const e of edgesOf(ring)) {
    if (e.len < 3) continue;
    const count = Math.max(1, Math.floor(e.len / spacing));
    for (let i = 0; i < count; i++) {
      const f = new Frame([e.a[0] + e.t[0] * (e.len / count) * (i + 0.5), e.a[1] + e.t[1] * (e.len / count) * (i + 0.5)], e.n);
      frameBox(b, f, -0.09, 0.09, 0, 0.55, top - 0.55, top - 0.38);
    }
  }
}

/**
 * The palace. Its west, north and part of the east facades make a rectangle;
 * the rest steps out in projections. Masses rise to different heights, tall
 * blocks standing a little proud of the walls between them.
 */
function buildPalace(pb: PalaceBuilders, ring: Ring, terrain: Terrain): { portal: V2; ring: Ring } {
  const { stone: b } = pb;
  const g = terrain.minHeightUnder(ring.flat()) + 0.1;
  const xs = ring.map((p) => p[0]);
  const minX = Math.min(...xs);
  // The lower west wing (the OSM ring's westernmost vertices) and the main block east of it.
  const westX = minX + 5;
  const wing = ring.filter((p) => p[0] < westX);
  const mainLine = Math.min(...ring.filter((p) => p[0] >= westX).map((p) => p[0]));
  const main = ccw(ring.filter((p) => p[0] >= westX));
  const H = 12.2;
  block(b, main, g, H);
  let wingRing: Ring | null = null;
  if (wing.length >= 2) {
    const zs = wing.map((p) => p[1]);
    wingRing = ccw(rect(Math.min(...wing.map((p) => p[0])), Math.min(...zs), mainLine + 0.3, Math.max(...zs)));
    block(b, wingRing, g, 8.6);
    spouts(b, wingRing, g + 8.6, 6);
  }
  const maxX = Math.max(...xs);
  const zs = main.map((p) => p[1]);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  // Tall masses, a little proud of the walls: the north-west and north-east corners, the south corners.
  const masses: { r: Ring; h: number }[] = [
    { r: rect(mainLine - 0.25, minZ - 0.25, mainLine + 7.5, minZ + 6.2), h: 14.0 },
    { r: rect(maxX - 9.8, minZ - 0.25, maxX - 3.05, minZ + 7.0), h: 14.4 },
    { r: rect(mainLine - 0.25, maxZ - 6.6, mainLine + 6.4, maxZ + 0.25), h: 13.8 },
    { r: rect(mainLine - 0.25, maxZ - 15.0, mainLine + 5.5, maxZ - 9.0), h: 13.2 },
  ];
  // The south-east projection.
  const se = main.filter((p) => p[1] > maxZ - 5 && p[0] > mainLine + 8);
  if (se.length) {
    const x0 = Math.min(...se.map((p) => p[0]));
    masses.push({ r: rect(x0 - 0.25, maxZ - 9.0, x0 + 5.6, maxZ + 0.25), h: 14.2 });
  }
  // The east bay: a three-sided projection standing out of the east front.
  const eastPts = main.filter((p) => p[0] > maxX - 1.0);
  if (eastPts.length >= 2) {
    const z0 = Math.min(...eastPts.map((p) => p[1]));
    const z1 = Math.max(...eastPts.map((p) => p[1]));
    const back = maxX - 3.6;
    const bay: Ring = [[back, z0], [maxX - 2.1, z0], [maxX + 0.2, z0 + 2.2], [maxX + 0.2, z1 - 2.2], [maxX - 2.1, z1], [back, z1]];
    masses.push({ r: ccw(bay), h: 14.8 });
  }
  for (const m of masses) {
    const r = ccw(m.r);
    block(b, r, g, m.h);
    spouts(b, r, g + m.h, 3.2);
  }
  spouts(b, main, g + H, 7);

  // The west portal into the domed hall, in the middle of the west front.
  const westEdge = edgeToward(main, [-1, 0]);
  const portalAt: V2 = [westEdge.mid[0], westEdge.mid[1]];
  const portalW = 6.4;
  pishtaq(b, pb.holes, pb.wood, portalAt, westEdge.n, g, { width: portalW, height: 14.4, depth: 0.7, nicheDepth: 1.8, tiers: 5, door: 3.2, rosettes: true });
  // Steps up to the doorway.
  for (let s = 0; s < 3; s++) {
    const f = new Frame(portalAt, westEdge.n);
    frameBox(b, f, -1.6 + s * 0.15, 1.6 - s * 0.15, -1.0, 1.6 - s * 0.45, g - 0.2, g + 0.17 * (s + 1));
  }

  // The octagonal hall behind the portal under the palace's big dome, and a smaller dome over the vestibule beyond.
  const hall: V2 = [portalAt[0] - westEdge.n[0] * 6.2, portalAt[1] - westEdge.n[1] * 6.2];
  b.ground = g;
  const drumTop = g + H + 2.4;
  const rc = 4.5 / Math.cos(Math.PI / 8);
  b.lathe(hall[0], hall[1], [{ r: rc, y: g + H - 0.2 }, { r: rc, y: drumTop }], 8, { faceted: true, phase: Math.PI / 8 });
  b.lathe(hall[0], hall[1], [{ r: rc, y: drumTop }, { r: rc + 0.16, y: drumTop + 0.06 }, { r: rc + 0.16, y: drumTop + 0.3 }, { r: 4.3, y: drumTop + 0.32 }], 8, { faceted: true, phase: Math.PI / 8 });
  const domeTop = drumTop + 0.32 + 4.3;
  revolve(b, hall[0], hall[1], domeProfile(4.3, 4.3, drumTop + 0.32, 16), 40);
  finial(b, hall[0], hall[1], domeTop, 1.1);
  // Windows round the drum.
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 8 + (k + 0.5) * (Math.PI / 4);
    const n: V2 = [Math.cos(a), Math.sin(a)];
    const f = new Frame([hall[0] + n[0] * 4.5, hall[1] + n[1] * 4.5], n);
    latticeWindow(b, pb.lattice, f, 0, g + H + 0.6, 0.7, 1.2, k % 3 === 0);
  }
  const vest: V2 = [hall[0] - westEdge.n[0] * 8.5, hall[1] - westEdge.n[1] * 8.5];
  if (inside(vest, main)) {
    const r2 = 2.4 / Math.cos(Math.PI / 8);
    b.lathe(vest[0], vest[1], [{ r: r2, y: g + H - 0.2 }, { r: r2, y: g + H + 1.0 }, { r: r2 + 0.12, y: g + H + 1.05 }, { r: r2 + 0.12, y: g + H + 1.25 }, { r: 2.3, y: g + H + 1.27 }], 8, { faceted: true, phase: Math.PI / 8 });
    revolve(b, vest[0], vest[1], domeProfile(2.3, 2.2, g + H + 1.27, 12), 28);
    finial(b, vest[0], vest[1], g + H + 1.27 + 2.2, 0.8);
  }

  // Latticed windows in pairs, one above the other, on every mass; slits low down.
  const portalSkip = (p: V2) => Math.hypot(p[0] - portalAt[0], p[1] - portalAt[1]) < portalW / 2 + 0.9;
  const inMass = (p: V2, e: Edge) => masses.some((m) => inside([p[0] + e.n[0] * 0.4, p[1] + e.n[1] * 0.4], ccw(m.r)));
  ringWindows(pb, main, g, [[2.6, 0.85, 1.25], [7.0, 1.15, 1.75]], 5.2, (p, e) => portalSkip(p) || inMass(p, e), 11);
  masses.forEach((m, i) => ringWindows(pb, ccw(m.r), g, [[2.8, 0.85, 1.25], [7.4, 1.15, 1.8]], 4.0, (p, e) => portalSkip(p) || e.n[0] * (p[0] - centroid(main)[0]) + e.n[1] * (p[1] - centroid(main)[1]) < 0, 40 + i * 7));
  if (wingRing) ringWindows(pb, wingRing, g, [[2.4, 0.8, 1.2], [5.6, 1.0, 1.5]], 4.2, (p) => p[0] > mainLine - 0.5, 90);
  return { portal: portalAt, ring: main };
}

/** The Divankhana: the rotunda on its stylobate, its arcade, drum and faceted dome, and the carved west portal. */
function buildDivankhana(pb: PalaceBuilders, ring: Ring, terrain: Terrain): V2 {
  const b = pb.stone;
  // The rotunda is a regular octagon; the footprint's square south-west corner holds the portal block.
  const xs = ring.map((p) => p[0]);
  const zs = ring.map((p) => p[1]);
  const c: V2 = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
  const flat = (Math.max(...xs) - Math.min(...xs)) / 2;
  const g = terrain.minHeightUnder(ring.flat()) + 0.05;
  b.ground = g;
  const ph = Math.PI / 8;
  const vr = (fl: number) => fl / Math.cos(ph);
  const oct = (fl: number): Ring => Array.from({ length: 8 }, (_, k): V2 => [c[0] + vr(fl) * Math.cos(ph + (k * Math.PI) / 4), c[1] + vr(fl) * Math.sin(ph + (k * Math.PI) / 4)]);
  // Stylobate with a step all round.
  const st = 1.05;
  const stOut = oct(flat + 0.6);
  b.prism(stOut, g - SINK, g + st * 0.5);
  b.cap(stOut, g + st * 0.5);
  const stIn = oct(flat + 0.15);
  b.prism(stIn, g + st * 0.5 - 0.05, g + st);
  b.cap(stIn, g + st);
  const floor = g + st;
  // The gallery: an arch on each side between columns at the corners (the west and south-west sides are the portal block).
  const outer = oct(flat);
  const top = floor + 5.6;
  const spring = 3.3;
  const rise = 1.75;
  edgesOf(ccw(outer)).forEach((e) => {
    if (e.n[0] < -0.6 && e.n[1] > -0.5) return;
    arcade(b, e.a, e.b, e.n, floor, { bays: 1, spring, rise, top, depth: flat - 3.75, pier: 0.62, back: false, frames: true, colR: 0.3, roof: false });
  });
  const innerOct = oct(3.75);
  b.cap(ccw(outer), top, true, [innerOct]);
  b.cap(ccw(outer), floor + spring + rise + 0.25, false, [innerOct]);
  for (const p of outer) if (!(p[0] < c[0] - 1 && p[1] > c[1] - 1)) column(b, p[0] - (p[0] - c[0]) * 0.05, p[1] - (p[1] - c[1]) * 0.05, floor, floor + spring, 0.34);
  // The inner drum: blind arches below, rising above the gallery roof, then the faceted dome.
  const inner = 3.75;
  const drumTop = floor + 8.4;
  b.lathe(c[0], c[1], [{ r: vr(inner), y: floor }, { r: vr(inner), y: drumTop }], 8, { faceted: true, phase: ph });
  b.lathe(c[0], c[1], [{ r: vr(inner), y: drumTop }, { r: vr(inner) + 0.18, y: drumTop + 0.06 }, { r: vr(inner) + 0.18, y: drumTop + 0.34 }, { r: vr(inner) - 0.1, y: drumTop + 0.36 }], 8, { faceted: true, phase: ph });
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const n: V2 = [Math.cos(a), Math.sin(a)];
    const f = new Frame([c[0] + n[0] * inner, c[1] + n[1] * inner], n);
    // Blind pointed niches above the gallery roof, a doorway or window below.
    archPanelDark(pb, f, top + 0.4, 1.2, 1.9);
    if (k === 4) continue;
    latticeWindow(b, pb.lattice, f, 0, floor + 1.2, 0.8, 1.4, k % 2 === 0);
  }
  // Faceted dome, slightly pointed, its ridges sharp.
  const domeBase = drumTop + 0.36;
  b.lathe(c[0], c[1], domeProfile(vr(inner) - 0.1, 3.1, domeBase, 10), 8, { faceted: true, phase: ph });
  finial(b, c[0], c[1], domeBase + 3.1, 0.9);

  // The west portal, and the solid block in the footprint's square south-west corner beside it.
  const westX = c[0] - flat;
  const maxZ = Math.max(...zs);
  const solidBlock = ccw(rect(westX, c[1] - 0.6, c[0] - 2.2, maxZ));
  block(b, solidBlock, g, top - g + 0.5);
  const at: V2 = [westX, c[1] - 0.2];
  pishtaq(b, pb.holes, pb.wood, at, [-1, 0], g, { width: 5.7, height: 11.2, depth: 0.75, nicheDepth: 1.6, tiers: 4, conch: true, door: 2.8, rosettes: true, backDepth: 1.2 });
  // Steps up to the portal.
  const f = new Frame(at, [-1, 0]);
  for (let s = 0; s < 4; s++) frameBox(b, f, -1.5, 1.5, 0.6, 1.9 - s * 0.32, g - 0.2, g + 0.26 * (s + 1));
  return c;
}

function archPanelDark(pb: PalaceBuilders, f: Frame, y: number, w: number, h: number): void {
  const b = pb.stone;
  strip(b, f, -w / 2 - 0.16, -w / 2, y - 0.1, y + h + 0.15, 0, 0.06);
  strip(b, f, w / 2, w / 2 + 0.16, y - 0.1, y + h + 0.15, 0, 0.06);
  strip(b, f, -w / 2 - 0.16, w / 2 + 0.16, y + h + 0.15, y + h + 0.3, 0, 0.06);
  // The niche itself: a shallow shadowed panel.
  const pts: V3[] = [];
  const rise = w * 0.6;
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI - (i / 10) * Math.PI;
    pts.push(f.q(Math.cos(a) * (w / 2), y + h - rise + Math.sin(a) * rise, 0.015));
  }
  pb.holes.face([f.q(0, y, 0.015), f.q(-w / 2, y, 0.015), ...pts, f.q(w / 2, y, 0.015)], f.N, Array.from({ length: pts.length + 3 }, (): V2 => [0, 0]));
}

/** The arcade round three sides of the Divankhana's court (the footprint is a U open to the south), and the court's south wall. */
function buildCourtArcade(pb: PalaceBuilders, ring: Ring, div: V2 | undefined, terrain: Terrain): void {
  const b = pb.stone;
  const g = terrain.minHeightUnder(ring.flat()) + 0.05;
  b.ground = g;
  const c = div ?? centroid(ring);
  const floor = g + 0.45;
  const top = g + 4.9;
  const spring = 2.25;
  const rise = 1.45;
  for (const e of edgesOf(ring)) {
    const toC: V2 = [c[0] - e.mid[0], c[1] - e.mid[1]];
    const facesCourt = e.n[0] * toC[0] + e.n[1] * toC[1] > 0 && e.len > 8;
    if (!facesCourt) {
      // The open ends of the U's arms get an end wall.
      if (e.len < 4.5) {
        b.wall(e.a[0], e.a[1], e.b[0], e.b[1], g - SINK, top, g - SINK, top);
      }
      continue;
    }
    const bays = Math.max(2, Math.round(e.len / 2.75));
    // The gallery's raised floor, then the arches.
    const f = new Frame(e.mid, e.n);
    frameBox(b, f, -e.len / 2, e.len / 2, -3.1, 0.2, g - SINK, floor);
    arcade(b, e.a, e.b, e.n, floor, { bays, spring, rise, top, depth: 3.0, pier: 0.5, back: false, colR: 0.26, roof: false });
    // Carved stones laid along the gallery's back wall.
    for (let i = 0; i < bays; i++) {
      if (hash(i * 3.1 + e.len) < 0.4) continue;
      const u = -e.len / 2 + ((i + 0.5) / bays) * e.len;
      frameBox(b, f, u - 0.5 + hash(i) * 0.3, u + 0.2 + hash(i + 1) * 0.3, -2.95, -2.6, floor, floor + 0.5 + hash(i + 2) * 0.6, true);
    }
  }
  // One roof over the whole U, and its ceiling.
  b.cap(ring, top);
  b.cap(ring, floor + spring + rise + 0.25, false);
  const coping = offsetRing(ring, 0.08);
  b.prism(coping, top - 0.2, top + 0.06);
  b.cap(coping, top + 0.06, true, [ring]);
  // The back of the east gallery (the others lean on the compound wall).
  const east = edgeToward(ring, [1, 0]);
  b.wall(east.a[0], east.a[1], east.b[0], east.b[1], g - SINK, g + 5.4, g - SINK, g + 5.4);
  const fe = new Frame(east.mid, east.n);
  frameBox(b, fe, -east.len / 2, east.len / 2, -0.5, 0.08, g + 5.2, g + 5.45);
  b.cap([east.a, east.b, [east.b[0] - east.n[0] * 0.5, east.b[1] - east.n[1] * 0.5], [east.a[0] - east.n[0] * 0.5, east.a[1] - east.n[1] * 0.5]], g + 5.4);
  // The court's south wall, between the arms' ends, with a small doorway from the palace garden.
  const ends = ring.filter((p) => Math.abs(p[1] - Math.max(...ring.map((q) => q[1]))) < 0.6);
  if (ends.length >= 4) {
    const sorted = ends.slice().sort((p, q) => p[0] - q[0]);
    const a = sorted[1];
    const d = sorted[2];
    const len = Math.hypot(d[0] - a[0], d[1] - a[1]);
    const n: V2 = [0, 1];
    const th = 0.6;
    const doorU = Math.min(Math.max(c[0] - a[0] - 0.2, 1.5), len - 1.5);
    const arch: Arch = { u0: doorU - 0.8, u1: doorU + 0.8, spring: 2.1 + SINK, rise: 1.0 };
    const bk = (p: V2): V2 => [p[0] - n[0] * th, p[1] - n[1] * th];
    b.archedWall(a, d, g - SINK, g + 4.2, g + 4.2, [arch], [0, 0, 1]);
    b.archedWall(bk(a), bk(d), g - SINK, g + 4.2, g + 4.2, [arch], [0, 0, -1]);
    b.archPassage(a, d, bk(a), bk(d), g - SINK, arch);
    const fw = new Frame([(a[0] + d[0]) / 2, (a[1] + d[1]) / 2], n);
    frameBox(b, fw, -len / 2, len / 2, -th - 0.08, 0.08, g + 4.2, g + 4.42);
  }
}

/**
 * The palace mosque's minaret, after photos: a round, slightly tapering
 * shaft rising from the mosque's corner, an inscription band, a muqarnas
 * corbel of hanging teeth carrying the balcony with its iron railing, a
 * slimmer upper shaft and a ribbed melon cap.
 */
function minaret(pb: PalaceBuilders, cx: number, cz: number, ground: number, roof: number): number {
  const b = pb.stone;
  b.ground = ground;
  const R = 1.32;
  // Square base up to the roof, merging into the mosque's corner.
  b.box(cx, cz, ground - SINK, roof + 0.3, R * 2 + 0.1, R * 2 + 0.1);
  b.lathe(cx, cz, [{ r: R + 0.08, y: roof + 0.3 }, { r: R + 0.08, y: roof + 0.5 }, { r: R, y: roof + 0.56 }], 32);
  // Floodlights reach up the shaft at night: keep its glow height modest.
  const shaftTop = roof + 7.8;
  b.ground = roof - 2;
  b.lathe(cx, cz, [{ r: R, y: roof + 0.56 }, { r: R * 0.93, y: shaftTop }], 32);
  // Inscription band, slightly proud, with raised script.
  const r1 = R * 0.93;
  b.lathe(cx, cz, [{ r: r1, y: shaftTop }, { r: r1 + 0.06, y: shaftTop + 0.02 }, { r: r1 + 0.06, y: shaftTop + 0.62 }, { r: r1, y: shaftTop + 0.64 }], 32);
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * Math.PI * 2;
    const n: V2 = [Math.cos(a), Math.sin(a)];
    const f = new Frame([cx + n[0] * (r1 + 0.06), cz + n[1] * (r1 + 0.06)], n);
    const h = 0.18 + 0.3 * hash(k * 5.7);
    frameBox(b, f, -0.05, 0.05, 0, 0.035, shaftTop + 0.12, shaftTop + 0.12 + h);
  }
  // A plain stretch, then the corbel: stepped rings with hanging teeth (the muqarnas).
  const c0 = shaftTop + 0.64;
  b.lathe(cx, cz, [{ r: r1, y: c0 }, { r: r1, y: c0 + 0.45 }], 32);
  let r = r1;
  let y = c0 + 0.45;
  const tiers = 3;
  for (let i = 0; i < tiers; i++) {
    const r2 = r + 0.17;
    const h = 0.42;
    const teeth = 24;
    const phase = (i % 2) * (Math.PI / teeth);
    // Teeth: small pyramids hanging from the next ring, pointing down.
    for (let k = 0; k < teeth; k++) {
      const a0 = phase + (k / teeth) * Math.PI * 2;
      const a1 = phase + ((k + 1) / teeth) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const P = (a: number, rr: number, yy: number): V3 => [cx + Math.cos(a) * rr, yy, cz + Math.sin(a) * rr];
      const tip = P(am, r + 0.02, y + 0.02);
      const A = P(a0, r2, y + h * 0.55);
      const B = P(a1, r2, y + h * 0.55);
      const Ai = P(a0, r, y + h * 0.55);
      const Bi = P(a1, r, y + h * 0.55);
      const out: V3 = [Math.cos(am), -0.35, Math.sin(am)];
      const on = Math.hypot(...out);
      const N: V3 = [out[0] / on, out[1] / on, out[2] / on];
      b.triangle(A, B, tip, N, N, N, [0, 0], [0.3, 0], [0.15, 0.3], N);
      const sideA: V3 = [-Math.sin(a0), -0.2, Math.cos(a0)];
      const sideB: V3 = [Math.sin(a1), -0.2, -Math.cos(a1)];
      b.triangle(Ai, A, tip, sideA, sideA, sideA, [0, 0], [0.2, 0], [0.1, 0.3], [-sideA[0], -sideA[1], -sideA[2]]);
      b.triangle(B, Bi, tip, sideB, sideB, sideB, [0, 0], [0.2, 0], [0.1, 0.3], [-sideB[0], -sideB[1], -sideB[2]]);
    }
    b.lathe(cx, cz, [{ r, y: y + h * 0.55 }, { r: r2, y: y + h * 0.55 + 0.01 }, { r: r2, y: y + h }], 48);
    r = r2;
    y += h;
  }
  // Balcony slab, its edge and the iron railing.
  b.lathe(cx, cz, [{ r, y }, { r: r + 0.1, y: y + 0.02 }, { r: r + 0.1, y: y + 0.22 }, { r: r - 0.05, y: y + 0.24 }], 48);
  const floor = y + 0.24;
  const rail = r + 0.02;
  const m = pb.metal;
  m.lathe(cx, cz, [{ r: rail - 0.03, y: floor + 1.05 }, { r: rail + 0.03, y: floor + 1.05 }, { r: rail + 0.03, y: floor + 1.1 }, { r: rail - 0.03, y: floor + 1.1 }, { r: rail - 0.03, y: floor + 1.05 }], 40);
  m.lathe(cx, cz, [{ r: rail - 0.02, y: floor + 0.12 }, { r: rail + 0.02, y: floor + 0.12 }, { r: rail + 0.02, y: floor + 0.16 }, { r: rail - 0.02, y: floor + 0.16 }, { r: rail - 0.02, y: floor + 0.12 }], 40);
  const bars = 56;
  for (let k = 0; k < bars; k++) {
    const a = (k / bars) * Math.PI * 2;
    m.box(cx + Math.cos(a) * rail, cz + Math.sin(a) * rail, floor, floor + 1.06, 0.025, 0.025, a);
  }
  // Upper shaft, a cornice, and the ribbed cap.
  const upperR = 1.0;
  const capBase = floor + 3.3;
  b.lathe(cx, cz, [{ r: upperR, y: floor - 0.02 }, { r: upperR * 0.97, y: capBase }], 32);
  slit(pb.holes, new Frame([cx + upperR * 0.97 * Math.SQRT1_2, cz - upperR * 0.97 * Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2]), 0, floor, 0.55, 1.75);
  b.lathe(cx, cz, [{ r: upperR * 0.97, y: capBase }, { r: upperR + 0.1, y: capBase + 0.05 }, { r: upperR + 0.1, y: capBase + 0.22 }, { r: upperR * 0.98, y: capBase + 0.24 }], 32);
  const ribs = 12;
  revolve(b, cx, cz, domeProfile(upperR * 0.98, 1.05, capBase + 0.24, 10), 72, {
    radial: (a) => 1 + 0.07 * Math.abs(Math.cos((a * ribs) / 2)) - 0.035,
  });
  finial(b, cx, cz, capBase + 0.24 + 1.05, 0.7);
  b.ground = ground;
  return capBase + 1.3;
}

/** The Shah Mosque: walls, two domes, the north portal, a side door on the east, and the minaret on the north-east corner. */
function buildMosque(pb: PalaceBuilders, ring: Ring, terrain: Terrain): void {
  const b = pb.stone;
  const g = terrain.minHeightUnder(ring.flat()) + 0.05;
  const H = 7.2;
  block(b, ring, g, H);
  spouts(b, ring, g + H, 6);
  const xs = ring.map((p) => p[0]);
  const zs = ring.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const z0 = Math.min(...zs);
  const z1 = Math.max(...zs);
  b.ground = g;
  // The prayer hall's dome (toward the mihrab in the south) and the women's room's smaller one.
  const big: V2 = [(x0 + x1) / 2 + 0.2, z1 - 4.4];
  const small: V2 = [x0 + 2.6, z0 + 2.9];
  for (const [p, R, rise, drum] of [[big, 3.45, 3.3, 0.7], [small, 2.35, 2.25, 0.5]] as [V2, number, number, number][]) {
    const rc = (R + 0.12) / Math.cos(Math.PI / 8);
    b.lathe(p[0], p[1], [{ r: rc, y: g + H - 0.1 }, { r: rc, y: g + H + drum }, { r: R + 0.05, y: g + H + drum + 0.02 }], 8, { faceted: true, phase: Math.PI / 8 });
    revolve(b, p[0], p[1], domeProfile(R, rise, g + H + drum + 0.02, 14), 40);
    finial(b, p[0], p[1], g + H + drum + 0.02 + rise, 0.7);
  }
  // The north portal faces the burial vault.
  const north = edgeToward(ring, [0, -1]);
  const minaretAt: V2 = [x1 - 1.55, z0 + 1.55];
  // Keep the portal clear of the minaret's base.
  const nu = Math.min(north.len / 2, Math.max(2.3, north.len - 4.9));
  const nAt: V2 = [north.a[0] + north.t[0] * nu, north.a[1] + north.t[1] * nu];
  pishtaq(b, pb.holes, pb.wood, nAt, north.n, g, { width: 4.3, height: 8.9, depth: 0.55, nicheDepth: 1.2, tiers: 3, door: 2.6 });
  const east = edgeToward(ring, [1, 0]);
  const eAt: V2 = [east.a[0] + east.t[0] * east.len * 0.6, east.a[1] + east.t[1] * east.len * 0.6];
  pishtaq(b, pb.holes, pb.wood, eAt, east.n, g, { width: 3.2, height: 7.7, depth: 0.4, nicheDepth: 0.9, tiers: 2, door: 2.3 });
  ringWindows(pb, ring, g, [[3.4, 0.75, 1.15]], 4.4, (p, e) => e.a === north.a || e.a === east.a || Math.hypot(p[0] - minaretAt[0], p[1] - minaretAt[1]) < 2.5, 140);
  minaret(pb, minaretAt[0], minaretAt[1], g, g + H);
}

/** The burial vault: a low block, a ribbed dome carved with a net of stars, and the east portal with its muqarnas. */
function buildTurbe(pb: PalaceBuilders, ring: Ring, terrain: Terrain): void {
  const b = pb.stone;
  const g = terrain.minHeightUnder(ring.flat()) + 0.05;
  const H = 6.1;
  // The footprint's east side has a vertex at the portal; drop collinear points for the walls.
  const corners = ring.filter((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length];
    const c = ring[(i + 1) % ring.length];
    const cross = (p[0] - a[0]) * (c[1] - p[1]) - (p[1] - a[1]) * (c[0] - p[0]);
    return Math.abs(cross) > 0.5;
  });
  const body = ccw(corners);
  block(b, body, g, H);
  spouts(b, body, g + H, 5);
  const c = centroid(body);
  b.ground = g;
  // The drum: round, with a cornice, then the pointed dome with twelve ribs.
  const R = 3.35;
  const drum = 1.35;
  b.lathe(c[0], c[1], [{ r: R + 0.12, y: g + H - 0.1 }, { r: R + 0.12, y: g + H + drum }], 36);
  b.lathe(c[0], c[1], [{ r: R + 0.12, y: g + H + drum }, { r: R + 0.24, y: g + H + drum + 0.05 }, { r: R + 0.24, y: g + H + drum + 0.22 }, { r: R, y: g + H + drum + 0.25 }], 36);
  const base = g + H + drum + 0.25;
  const rise = 3.8;
  const prof = domeProfile(R, rise, base, 16);
  // UVs: one rib bay per texture repeat across, 0..1 up the dome.
  const ribs = 12;
  const arc = prof.reduce((s, p, i) => (i ? s + Math.hypot(p.r - prof[i - 1].r, p.y - prof[i - 1].y) : 0), 0);
  revolve(pb.turbeDome, c[0], c[1], prof, ribs * 6, { uvScale: [ribs / (Math.PI * 2 * R), 1 / arc] });
  // The ribs: narrow raised bands up the meridians.
  for (let k = 0; k < ribs; k++) {
    const a = (k / ribs) * Math.PI * 2;
    revolve(b, c[0], c[1], prof.map((p) => ({ r: p.r + 0.06 * (p.r / R), y: p.y + 0.01 })), 1, { a0: a - 0.035, a1: a + 0.035 });
  }
  finial(b, c[0], c[1], base + rise, 0.8);
  // A small window in the drum facing the portal, and the little roof hut.
  const portalEdge = edgeToward(body, [1, 0]);
  const pd: V2 = [portalEdge.n[0], portalEdge.n[1]];
  slit(pb.holes, new Frame([c[0] + pd[0] * (R + 0.12), c[1] + pd[1] * (R + 0.12)], pd), 0, g + H + 0.3, 0.22, 0.6);
  const north = edgeToward(body, [0, -1]);
  const hut = new Frame([north.mid[0] - north.n[0] * 1.2 + north.t[0] * 3.2, north.mid[1] - north.n[1] * 1.2 + north.t[1] * 3.2], north.n);
  frameBox(b, hut, -0.8, 0.8, -1.0, 0.0, g + H, g + H + 1.6, true);
  pishtaq(b, pb.holes, pb.wood, portalEdge.mid, portalEdge.n, g, { width: 5.0, height: 9.3, depth: 0.7, nicheDepth: 1.5, tiers: 4, door: 2.7, rosettes: true });
  // Slits and a grille window on the long sides.
  ringWindows(pb, body, g, [[2.6, 0.75, 0.95]], 6, (_, e) => e.a === portalEdge.a, 160);
}

/** The mausoleum of Seyyid Yahya Bakuvi: an octagon under a stone tent with banded edges. */
function buildYahya(pb: PalaceBuilders, ring: Ring, terrain: Terrain): void {
  const b = pb.stone;
  const g = terrain.minHeightUnder(ring.flat()) + 0.05;
  const c = centroid(ring);
  const R = ring.reduce((s, p) => s + Math.hypot(p[0] - c[0], p[1] - c[1]), 0) / ring.length;
  const phase = Math.atan2(ring[0][1] - c[1], ring[0][0] - c[0]);
  const H = 5.5;
  b.ground = g;
  b.lathe(c[0], c[1], [{ r: R + 0.2, y: g - SINK }, { r: R + 0.2, y: g + 0.45 }, { r: R, y: g + 0.47 }], 8, { faceted: true, phase });
  b.lathe(c[0], c[1], [{ r: R, y: g + 0.47 }, { r: R, y: g + H }], 8, { faceted: true, phase });
  // Two cornices: one capping the walls, one at the tent's foot.
  b.lathe(c[0], c[1], [{ r: R, y: g + H }, { r: R + 0.22, y: g + H + 0.08 }, { r: R + 0.22, y: g + H + 0.34 }, { r: R + 0.05, y: g + H + 0.36 }, { r: R + 0.05, y: g + H + 0.7 }, { r: R + 0.28, y: g + H + 0.76 }, { r: R + 0.28, y: g + H + 0.98 }], 8, { faceted: true, phase });
  const tentBase = g + H + 0.98;
  b.lathe(c[0], c[1], [{ r: R + 0.28, y: tentBase }, { r: 0.22, y: tentBase + 4.6 }, { r: 0.0, y: tentBase + 4.75 }], 8, { faceted: true, phase });
  // Ridges up the tent's edges.
  for (let k = 0; k < 8; k++) {
    const a = phase + (k * Math.PI) / 4;
    revolve(b, c[0], c[1], [{ r: R + 0.34, y: tentBase }, { r: 0.24, y: tentBase + 4.62 }], 1, { a0: a - 0.03, a1: a + 0.03 });
  }
  finial(b, c[0], c[1], tentBase + 4.75, 0.7);
  // Three small star-latticed windows and the north doorway.
  for (let k = 0; k < 8; k++) {
    const a = phase + ((k + 0.5) * Math.PI) / 4;
    const n: V2 = [Math.cos(a), Math.sin(a)];
    const f = new Frame([c[0] + n[0] * R * Math.cos(Math.PI / 8), c[1] + n[1] * R * Math.cos(Math.PI / 8)], n);
    if (n[1] < -0.85) {
      frameBox(b, f, -0.75, 0.75, 0, 0.08, g, g + 2.6);
      pb.holes.face([f.q(-0.5, g + 0.4, 0.09), f.q(0.5, g + 0.4, 0.09), f.q(0.5, g + 2.3, 0.09), f.q(-0.5, g + 2.3, 0.09)], f.N, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    } else if (k % 3 === 0) {
      latticeWindow(b, pb.lattice, f, 0, g + 2.6, 0.55, 0.75, false);
    }
  }
}

export function createShirvanshahsPalace(
  data: LandmarkData['palace'],
  terrain: Terrain,
  stone: Material,
  dark: Material,
): { group: Group; footprints: Footprint[] } {
  const pb: PalaceBuilders = {
    stone: new MeshBuilder(),
    wall: new MeshBuilder(),
    holes: new MeshBuilder(),
    lattice: new MeshBuilder(),
    wood: new MeshBuilder(),
    metal: new MeshBuilder(),
    glass: new MeshBuilder(),
    turbeDome: new MeshBuilder(),
  };
  pb.holes.floodlit = false;
  pb.wood.floodlit = false;
  pb.metal.floodlit = false;
  pb.glass.floodlit = false;
  const footprints: Footprint[] = [];
  const rings = new Map<string, Ring>();
  for (const bd of data.buildings) rings.set(bd.role, ccw(toV2(bd.ring)));
  const solid = (r: Ring) => footprints.push(footprintFromRing(r));

  const div = rings.get('divankhana');
  let divCenter: V2 | undefined;
  if (div) {
    divCenter = buildDivankhana(pb, div, terrain);
    solid(div);
  }
  const court = rings.get('arcade');
  if (court) {
    buildCourtArcade(pb, court, divCenter, terrain);
    solid(court);
  }
  const palace = rings.get('palace');
  if (palace) {
    buildPalace(pb, palace, terrain);
    solid(palace);
  }
  const mosque = rings.get('shahMosque');
  if (mosque) {
    buildMosque(pb, mosque, terrain);
    solid(mosque);
  }
  const tomb = rings.get('familyTomb');
  if (tomb) {
    buildTurbe(pb, tomb, terrain);
    solid(tomb);
  }
  const yahya = rings.get('seyidYahya');
  if (yahya) {
    buildYahya(pb, yahya, terrain);
    solid(yahya);
  }
  const trees = buildGrounds(pb, data, rings, terrain, footprints);

  const group = new Group();
  group.name = 'shirvanshahs-palace';
  const wallStone = stoneMaterial('limestone', { tint: 0xe9dcc0, scale: 0.8 });
  const parts: [MeshBuilder, Material, boolean][] = [
    [pb.stone, stone, true],
    [pb.wall, wallStone, true],
    [pb.holes, dark, true],
    [pb.lattice, latticeMaterial(), false],
    [pb.wood, doorMaterial(), true],
    [pb.metal, ironMaterial(), true],
    [pb.glass, lampGlassMaterial(), false],
    [pb.turbeDome, turbeDomeMaterial(), true],
  ];
  for (const [builder, material, shadow] of parts) {
    if (!builder.vertexCount) continue;
    const mesh = new Mesh(sanitizeNormals(builder.build()), material);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  for (const t of trees) group.add(t);
  return { group, footprints };
}
