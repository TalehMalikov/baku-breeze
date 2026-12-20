import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import type { FlagPole } from './academyFlags';
import { IRON, ironPanel } from './academyIron';
import { fbox, moulding, sagLine, Wall, wallFace, wallPolygon, type Tag } from './academyKit';
import { AK, PANEL, panelSize } from './academyMaterial';
import { MeshBuilder, type V2, type V3 } from './meshBuilder';

/**
 * The Academy's front gardens on Lermontov Street: low walls of upright
 * limestone slabs with a coping and black wrought-iron cresting, square
 * piers with carved panels at the forecourt, raised beds of dark soil (the
 * conifers in them are street props), steel bollards along the curb with
 * chains across the forecourt, and the two flagpoles by the entrance.
 */

const T = (kind: number, a = 0, b = 0, c = 0): Tag => [kind, a, b, c];
const TRIM = T(AK.trim);
const SLABS = T(AK.panels);

/** Lermontov Street's centerline past the Academy (south to north) and its half width. */
const LERMONTOV: [V2, V2] = [[-692.1, 72.3], [-664.0, -34.8]];
const BOLLARD_OFFSET = 4.35;
/** Street lamps on the Academy's side of Lermontov Street (from the props). */
const LAMPS: V2[] = [[-673.4, 18.7]];

const WALL_H = 1.0;
const WALL_T = 0.4;
const CREST_H = 0.4;
const COPING: V2[] = [[0, 0], [0.05, 0], [0.05, 0.07], [0.03, 0.1], [-WALL_T - 0.05, 0.1], [-WALL_T - 0.05, 0.0], [-WALL_T, 0]];

export interface GardenParts {
  main: MeshBuilder;
  detail: MeshBuilder | null;
  iron: MeshBuilder;
  terrain: Terrain;
  low: boolean;
}

export interface GardensBuilt {
  flagPoles: FlagPole[];
  footprints: Footprint[];
}

/**
 * `ring` is the Academy's outline: the garden line runs along the fronts of the
 * end blocks, from ring[11] (the south block's corner) to ring[18] (the north
 * block's); the pavilion's front is ring[14] to ring[15].
 */
export function buildGardens(p: GardenParts, ring: V2[]): GardensBuilt {
  const { main, detail, iron, terrain } = p;
  const g = (x: number, z: number) => terrain.heightAt(x, z);
  const line = new Wall(ring[11], ring[18], 500);
  // The forecourt: in line with the portal (the middle of the pavilion), 10.6 m wide.
  const pc: V2 = [(ring[14][0] + ring[15][0]) / 2, (ring[14][1] + ring[15][1]) / 2];
  const uc = (pc[0] - line.a[0]) * line.dir[0] + (pc[1] - line.a[1]) * line.dir[1];
  const half = 5.3;
  const o0 = uc - half;
  const o1 = uc + half;
  // Distance back from the garden line to the pavilion's front at u.
  const pav = new Wall(ring[14], ring[15]);
  const pavDepth = (u: number) => {
    const q = line.at(u, 0);
    return (q[0] - pav.a[0]) * pav.out[0] + (q[1] - pav.a[1]) * pav.out[1];
  };

  // Runs of wall along the garden line, stepping with the sidewalk at the piers.
  const piers: { u: number; size: number; h: number; gate: boolean }[] = [];
  const runs: [number, number][] = [
    [0, o0],
    [o1, line.len],
  ];
  for (const [a, b] of runs) {
    const n = Math.max(1, Math.round((b - a) / 11));
    const step = (b - a) / n;
    for (let k = 0; k < n; k++) {
      const u0 = a + k * step;
      const u1 = u0 + step;
      const pierAt0 = k > 0 || a > 0;
      const pierAt1 = k < n - 1 || b < line.len;
      const w0 = u0 + (pierAt0 ? 0.42 : 0);
      const w1 = u1 - (pierAt1 ? 0.42 : 0);
      slabWall(p, line, w0, w1);
      if (k > 0) piers.push({ u: u0, size: 0.6, h: 1.5, gate: false });
    }
  }
  piers.push({ u: o0, size: 0.84, h: 1.75, gate: true }, { u: o1, size: 0.84, h: 1.75, gate: true });

  // The forecourt's side walls, from the gate piers back to the pavilion.
  for (const [u, sign] of [[o0, 1], [o1, -1]] as const) {
    const back = pavDepth(u) - 0.05;
    // A wall facing into the forecourt: from the garden line to the pavilion.
    const a = line.at(u, -0.42);
    const b = line.at(u, -back);
    // Its face turned toward the forecourt.
    const side = sign > 0 ? new Wall(a, b, 520) : new Wall(b, a, 520);
    slabWallOn(p, side, 0, side.len);
  }

  for (const pr of piers) pier(main, detail, line, pr.u, pr.size, pr.h, g, pr.gate);

  // Raised beds: soil a little below the wall's top, filling each garden.
  const inner = (u: number) => line.at(u, -WALL_T);
  const back = (u: number) => line.at(u, -pavDepth(u));
  const north: V2[] = [inner(o1 + 0.42), back(o1 + 0.42), ring[15], ring[16], ring[17], inner(line.len)];
  const south: V2[] = [inner(0), ring[12], ring[13], ring[14], back(o0 - 0.42), inner(o0 - 0.42)];
  const footprints: Footprint[] = [];
  main.tag = T(AK.soil);
  main.floodlit = false;
  for (const [bed, u0, u1] of [[north, o1, line.len], [south, 0, o0]] as const) {
    // Level with the sidewalk outside, a little below the wall's top.
    main.cap(bed, lowAlong(terrain, line, u0, u1) + WALL_H - 0.45, true);
    const ccw = ringSign(bed) > 0 ? bed : [...bed].reverse();
    footprints.push(footprintFromRing(ccw.map((q) => [...q] as [number, number])));
  }
  main.floodlit = true;

  // Bollards along the curb, chains between those across the forecourt.
  if (!p.low) bollards(iron, terrain, line, o0, o1);

  // The flagpoles in the south garden by the entrance.
  const fy = (u: number) => g(...line.at(u, -1.8)) + WALL_H - 0.35;
  const heading = Math.atan2(-line.dir[1], -line.dir[0]);
  const flagPoles: FlagPole[] = [
    { ...xyz(line.at(o0 - 2.0, -1.8), fy(o0 - 2.0)), height: 8.6, heading, kind: 0 },
    { ...xyz(line.at(o0 - 4.6, -1.8), fy(o0 - 4.6)), height: 8.6, heading, kind: 1 },
  ];
  return { flagPoles, footprints };
}

const xyz = (p: V2, y: number) => ({ x: p[0], y, z: p[1] });

function ringSign(r: V2[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a;
}

/** The highest sidewalk along a wall from u0 to u1 (just outside it). */
function topAlong(t: Terrain, w: Wall, u0: number, u1: number): number {
  let hi = -Infinity;
  for (let k = 0; k <= 6; k++) {
    const q = w.at(u0 + ((u1 - u0) * k) / 6, 0.5);
    hi = Math.max(hi, t.heightAt(q[0], q[1]));
  }
  return hi;
}

function lowAlong(t: Terrain, w: Wall, u0: number, u1: number): number {
  let lo = Infinity;
  for (let k = 0; k <= 6; k++) {
    const q = w.at(u0 + ((u1 - u0) * k) / 6, 0.5);
    lo = Math.min(lo, t.heightAt(q[0], q[1]));
  }
  return lo;
}

/** A run of the garden wall on the garden line. */
function slabWall(p: GardenParts, line: Wall, u0: number, u1: number): void {
  slabWallOn(p, line, u0, u1);
}

/** A slab wall along w (its street face on w, WALL_T thick behind it), from u0 to u1. */
function slabWallOn(p: GardenParts, w: Wall, u0: number, u1: number): void {
  if (u1 - u0 < 0.05) return;
  const { main, iron, terrain } = p;
  const top = topAlong(terrain, w, u0, u1) + WALL_H;
  const bottom = lowAlong(terrain, w, u0, u1) - 0.4;
  // A plinth course, then the slabs.
  fbox(main, w, u0, u1, bottom, bottom + 0.55, 0, 0.04, TRIM);
  wallFace(main, w, u0, u1, bottom + 0.55, top, [], SLABS);
  // The garden side and the ends.
  main.tag = SLABS;
  main.face([w.p3(u1, bottom, -WALL_T), w.p3(u0, bottom, -WALL_T), w.p3(u0, top, -WALL_T), w.p3(u1, top, -WALL_T)], [-w.out[0], 0, -w.out[1]], [[u1, bottom], [u0, bottom], [u0, top], [u1, top]]);
  moulding(main, w, u0, u1, top, COPING, TRIM);
  // The cresting along the coping's middle.
  if (!p.low) {
    const a = w.p3(u0 + 0.02, top, -WALL_T / 2);
    const b = w.p3(u1 - 0.02, top, -WALL_T / 2);
    ironPanel(iron, a, b, top + 0.1, top + 0.1 + CREST_H, IRON.cresting);
  }
}

/** A square pier on the garden line, its cap moulded, a carved panel on its street face. */
function pier(main: MeshBuilder, detail: MeshBuilder | null, line: Wall, u: number, size: number, h: number, g: (x: number, z: number) => number, gate: boolean): void {
  const hs = size / 2;
  let top = -Infinity;
  let low = Infinity;
  for (const du of [-hs, hs]) {
    const q = line.at(u + du, 0.5);
    top = Math.max(top, g(q[0], q[1]));
    low = Math.min(low, g(q[0], q[1]));
  }
  const y1 = top + h;
  const o0 = -WALL_T / 2 - hs;
  const o1 = -WALL_T / 2 + hs;
  fbox(main, line, u - hs, u + hs, low - 0.4, y1, o0, o1, TRIM, true);
  // The cap: a projecting slab and a low pyramid.
  fbox(main, line, u - hs - 0.06, u + hs + 0.06, y1, y1 + 0.12, o0 - 0.06, o1 + 0.06, TRIM, true);
  const c = line.p3(u, y1 + 0.12 + (gate ? 0.22 : 0.16), -WALL_T / 2);
  const corners: V3[] = [
    line.p3(u - hs, y1 + 0.12, o1),
    line.p3(u + hs, y1 + 0.12, o1),
    line.p3(u + hs, y1 + 0.12, o0),
    line.p3(u - hs, y1 + 0.12, o0),
  ];
  main.tag = TRIM;
  for (let k = 0; k < 4; k++) {
    const a = corners[k];
    const b = corners[(k + 1) % 4];
    const mx = (a[0] + b[0]) / 2 - c[0];
    const mz = (a[2] + b[2]) / 2 - c[2];
    const l = Math.hypot(mx, mz);
    main.face([a, b, c], [mx / l, 0.6, mz / l], [[0, 0], [size, 0], [size / 2, 0.3]]);
  }
  if (detail) {
    // The street face's carved panel (the forecourt's piers carry a big one).
    const [pw] = panelSize(PANEL.rosette);
    const s = (gate ? 0.6 : 0.42) / pw;
    const yc = top + h * 0.55;
    const r = pw * s * 0.5;
    const face = new Wall(line.at(u - hs, o1), line.at(u + hs, o1));
    wallPolygon(detail, face, [[hs - r, yc - r], [hs + r, yc - r], [hs + r, yc + r], [hs - r, yc + r]], T(AK.carve, PANEL.rosette, 0, gate ? 1 : 0), 0.012, (uu, y) => [(uu - hs + r) / s, (y - yc + r) / s]);
  }
}

function bollards(iron: MeshBuilder, terrain: Terrain, line: Wall, o0: number, o1: number): void {
  const [a, b] = LERMONTOV;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const d: V2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const e: V2 = [-d[1], d[0]];
  // East of the centerline: e points west if negative.
  const east: V2 = e[0] > 0 ? e : [-e[0], -e[1]];
  const at = (t: number): V2 => [a[0] + d[0] * t + east[0] * BOLLARD_OFFSET, a[1] + d[1] * t + east[1] * BOLLARD_OFFSET];
  // From the south block to the north corner, every 2.6 m.
  const t0 = 10;
  const t1 = 104;
  const tops: V3[] = [];
  // The forecourt's stretch of curb, where chains hang between the bollards.
  const proj = (q: V2) => (q[0] - line.a[0]) * line.dir[0] + (q[1] - line.a[1]) * line.dir[1];
  for (let t = t0; t <= t1; t += 2.6) {
    const q = at(t);
    // Not where a street lamp stands at the curb.
    if (LAMPS.some(([x, z]) => Math.hypot(q[0] - x, q[1] - z) < 1.1)) continue;
    const y = terrain.heightAt(q[0], q[1]);
    bollard(iron, q, y);
    const u = proj(q);
    if (u > o0 - 1.5 && u < o1 + 1.5) tops.push([q[0], y + 0.62, q[1]]);
  }
  iron.tag = [0, 0, 0, 0];
  for (let k = 0; k + 1 < tops.length; k++) {
    const pts = sagLine(tops[k], tops[k + 1], 0.16, 6);
    for (let i = 0; i + 1 < pts.length; i++) chainLink(iron, pts[i], pts[i + 1]);
  }
}

/** A stainless bollard: a post with a domed top. */
function bollard(iron: MeshBuilder, q: V2, y: number): void {
  iron.tag = [2, 0, 0, 0];
  iron.lathe(q[0], q[1], [
    { r: 0.055, y: y - 0.05 },
    { r: 0.055, y: y + 0.6 },
    { r: 0.045, y: y + 0.64 },
    { r: 0.02, y: y + 0.67 },
    { r: 0.0, y: y + 0.675 },
  ], 8);
}

/** A short segment of chain: a thin bar between two points. */
function chainLink(iron: MeshBuilder, a: V3, b: V3): void {
  const r = 0.012;
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const l = Math.hypot(dx, dz) || 1;
  // Side vector across the chain (horizontal), and up.
  const sx = (-dz / l) * r;
  const sz = (dx / l) * r;
  const quad = (p: V3, q: V3, n: V3) => iron.face([p, q, [q[0], q[1] + 2 * r, q[2]], [p[0], p[1] + 2 * r, p[2]]], n, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  quad([a[0] + sx, a[1] - r, a[2] + sz], [b[0] + sx, b[1] - r, b[2] + sz], [sx, 0, sz]);
  quad([a[0] - sx, a[1] - r, a[2] - sz], [b[0] - sx, b[1] - r, b[2] - sz], [-sx, 0, -sz]);
}
