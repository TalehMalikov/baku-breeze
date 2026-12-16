import { Group, Mesh, type Material } from 'three';
import type { LandmarkData, WallOpening } from '../../data/landmarkData';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, normalize, offsetRing, ringArea, toV2, type V2, type V3 } from './meshBuilder';

/**
 * The Old City (Icherisheher) fortress wall: 8-12 m of limestone, 3.5 m thick,
 * with semicircular towers, a crenellated parapet walk, and gates. It is
 * built along the stretch of the Old City outline that has towers (the north
 * and west sides); the seaward wall was demolished in the 19th century.
 */
const WALL_HEIGHT = 7.6; // outer ground to the walkway
const PARAPET = 1.0; // walkway to the top of the parapet
const PARAPET_DEPTH = 0.75;
const MERLON_HEIGHT = 1.15;
const MERLON_WIDTH = 1.05;
const MERLON_STEP = 1.9;
const TOWER_RISE = 1.4; // tower platform above the wall walk
const MIN_TOWER_RADIUS = 3.0;
const SAMPLE = 2.5; // meters between terrain samples along the wall
const SINK = 1.2; // foundations below the ground

interface Station {
  s: number;
  o: V2; // outer face
  p: V2; // parapet's inner face
  i: V2; // inner face
  dir: V2; // along the wall
  gOut: number;
  gIn: number;
  walk: number;
}

export function createCityWalls(
  wall: LandmarkData['oldCityWall'],
  terrain: Terrain,
  stone: Material,
  dark: Material,
): { group: Group; footprints: Footprint[] } {
  const line = toV2(wall.line);
  const T = wall.thickness;
  const inner = offsetRing(line, -T, false);
  const parapetLine = offsetRing(line, -PARAPET_DEPTH, false);
  const segLen: number[] = [];
  const segStart: number[] = [0];
  for (let k = 0; k + 1 < line.length; k++) {
    segLen.push(Math.hypot(line[k + 1][0] - line[k][0], line[k + 1][1] - line[k][1]));
    segStart.push(segStart[k] + segLen[k]);
  }
  const total = segStart[segStart.length - 1];

  const lerp = (a: V2, b: V2, t: number): V2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const locate = (s: number) => {
    const c = Math.min(Math.max(s, 0), total);
    let k = 0;
    while (k < segLen.length - 1 && segStart[k + 1] < c) k++;
    const t = segLen[k] > 0 ? (c - segStart[k]) / segLen[k] : 0;
    return { k, t };
  };

  // Walkway height along the wall: well above the outer ground, at least head
  // height above the inner ground, smoothed so the top line runs evenly.
  const step = 1;
  const raw: number[] = [];
  for (let s = 0; s <= total + step; s += step) {
    const { k, t } = locate(s);
    const o = lerp(line[k], line[k + 1], t);
    const i = lerp(inner[k], inner[k + 1], t);
    raw.push(Math.max(terrain.heightAt(o[0], o[1]) + WALL_HEIGHT, terrain.heightAt(i[0], i[1]) + 2.4));
  }
  const smooth = raw.map((_, n) => {
    let sum = 0;
    let count = 0;
    for (let m = -8; m <= 8; m++) {
      const v = raw[n + m];
      if (v !== undefined) {
        sum += v;
        count++;
      }
    }
    return sum / count;
  });
  const walkAt = (s: number) => {
    const x = Math.min(Math.max(s / step, 0), smooth.length - 1);
    const n = Math.floor(x);
    const f = x - n;
    return smooth[n] + ((smooth[Math.min(n + 1, smooth.length - 1)] ?? smooth[n]) - smooth[n]) * f;
  };

  const station = (s: number): Station => {
    const { k, t } = locate(s);
    const o = lerp(line[k], line[k + 1], t);
    const i = lerp(inner[k], inner[k + 1], t);
    const p = lerp(parapetLine[k], parapetLine[k + 1], t);
    const dx = line[k + 1][0] - line[k][0];
    const dz = line[k + 1][1] - line[k][1];
    const l = Math.hypot(dx, dz) || 1;
    return {
      s,
      o,
      p,
      i,
      dir: [dx / l, dz / l],
      gOut: terrain.heightAt(o[0], o[1]),
      gIn: terrain.heightAt(i[0], i[1]),
      walk: walkAt(s),
    };
  };

  // Towers: where each sits along the wall.
  const towers = wall.towers.map((tw) => {
    let best = { s: 0, d: Infinity };
    for (let k = 0; k + 1 < line.length; k++) {
      const [ax, az] = line[k];
      const [bx, bz] = line[k + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const t = Math.max(0, Math.min(1, ((tw.x - ax) * dx + (tw.z - az) * dz) / (dx * dx + dz * dz)));
      const d = Math.hypot(ax + dx * t - tw.x, az + dz * t - tw.z);
      if (d < best.d) best = { s: segStart[k] + t * segLen[k], d };
    }
    const r = Math.max(tw.r, MIN_TOWER_RADIUS);
    return { ...tw, s: best.s, r, depth: Math.max(tw.depth, r * 0.95) };
  });
  const nearTower = (s: number, margin: number) => towers.some((t) => Math.abs(s - t.s) < t.r + margin);

  // Openings become intervals; the Double Gates are two arches side by side.
  type Interval = { a: number; b: number; kind: 'solid' | 'arch' | 'gap'; arches: { u0: number; u1: number }[]; double?: boolean };
  const cuts: { a: number; b: number; kind: WallOpening['kind'] }[] = wall.openings
    .map((o) => ({ a: o.s - o.width / 2, b: o.s + o.width / 2, kind: o.kind }))
    .filter((c) => c.b > 0 && c.a < total);
  const intervals: Interval[] = [];
  let cursor = 0;
  for (const c of cuts) {
    if (c.kind === 'double') {
      // Twin arches 3.6 m wide with a 2.4 m pier, centered in the gate section.
      const mid = (c.a + c.b) / 2;
      const a = mid - 4.8;
      const b = mid + 4.8;
      if (a > cursor) intervals.push({ a: cursor, b: a, kind: 'solid', arches: [] });
      intervals.push({ a, b, kind: 'arch', arches: [{ u0: 0, u1: 3.6 }, { u0: 6, u1: 9.6 }], double: true });
      cursor = b;
      continue;
    }
    if (c.a > cursor) intervals.push({ a: cursor, b: c.a, kind: 'solid', arches: [] });
    intervals.push({ a: c.a, b: c.b, kind: c.kind === 'gap' ? 'gap' : 'arch', arches: [{ u0: 0, u1: c.b - c.a }] });
    cursor = c.b;
  }
  if (cursor < total) intervals.push({ a: cursor, b: total, kind: 'solid', arches: [] });

  const b = new MeshBuilder();
  const holes = new MeshBuilder();
  holes.floodlit = false;
  const footprints: Footprint[] = [];

  const up: V3 = [0, 1, 0];
  const out3 = (st: Station): V3 => [st.dir[1], 0, -st.dir[0]];
  const in3 = (st: Station): V3 => [-st.dir[1], 0, st.dir[0]];

  // The wall top, the same over solid stretches and arches: walkway, parapet, string course.
  const topPiece = (s0: Station, s1: Station) => {
    b.ground = Math.min(s0.gOut, s1.gOut);
    const w0 = s0.walk;
    const w1 = s1.walk;
    // Walkway.
    b.face(
      [[s0.p[0], w0, s0.p[1]], [s1.p[0], w1, s1.p[1]], [s1.i[0], w1, s1.i[1]], [s0.i[0], w0, s0.i[1]]],
      up,
      [[s0.p[0], s0.p[1]], [s1.p[0], s1.p[1]], [s1.i[0], s1.i[1]], [s0.i[0], s0.i[1]]],
    );
    // Parapet: inner side and top.
    b.face(
      [[s0.p[0], w0, s0.p[1]], [s1.p[0], w1, s1.p[1]], [s1.p[0], w1 + PARAPET, s1.p[1]], [s0.p[0], w0 + PARAPET, s0.p[1]]],
      in3(s0),
      [[s0.s, w0], [s1.s, w1], [s1.s, w1 + PARAPET], [s0.s, w0 + PARAPET]],
    );
    b.face(
      [[s0.o[0], w0 + PARAPET, s0.o[1]], [s1.o[0], w1 + PARAPET, s1.o[1]], [s1.p[0], w1 + PARAPET, s1.p[1]], [s0.p[0], w0 + PARAPET, s0.p[1]]],
      up,
      [[s0.o[0], s0.o[1]], [s1.o[0], s1.o[1]], [s1.p[0], s1.p[1]], [s0.p[0], s0.p[1]]],
    );
    // String course: a projecting band just below the walkway level.
    const n0 = out3(s0);
    const o = 0.16;
    const lo = -0.35;
    const hi = -0.08;
    const pa: V2 = [s0.o[0] + n0[0] * o, s0.o[1] + n0[2] * o];
    const pb: V2 = [s1.o[0] + n0[0] * o, s1.o[1] + n0[2] * o];
    b.face(
      [[pa[0], w0 + lo, pa[1]], [pb[0], w1 + lo, pb[1]], [pb[0], w1 + hi, pb[1]], [pa[0], w0 + hi, pa[1]]],
      n0,
      [[s0.s, w0 + lo], [s1.s, w1 + lo], [s1.s, w1 + hi], [s0.s, w0 + hi]],
    );
    b.face(
      [[s0.o[0], w0 + hi, s0.o[1]], [s1.o[0], w1 + hi, s1.o[1]], [pb[0], w1 + hi, pb[1]], [pa[0], w0 + hi, pa[1]]],
      up,
      [[s0.s, 0], [s1.s, 0], [s1.s, o], [s0.s, o]],
    );
    b.face(
      [[s0.o[0], w0 + lo, s0.o[1]], [s1.o[0], w1 + lo, s1.o[1]], [pb[0], w1 + lo, pb[1]], [pa[0], w0 + lo, pa[1]]],
      [0, -1, 0],
      [[s0.s, 0], [s1.s, 0], [s1.s, o], [s0.s, o]],
    );
  };

  // A plain stretch of wall between two stations: faces, battered plinth.
  const solidPiece = (s0: Station, s1: Station) => {
    b.ground = Math.min(s0.gOut, s1.gOut);
    const top0 = s0.walk + PARAPET;
    const top1 = s1.walk + PARAPET;
    b.face(
      [[s0.o[0], s0.gOut - SINK, s0.o[1]], [s1.o[0], s1.gOut - SINK, s1.o[1]], [s1.o[0], top1, s1.o[1]], [s0.o[0], top0, s0.o[1]]],
      out3(s0),
      [[s0.s, s0.gOut - SINK], [s1.s, s1.gOut - SINK], [s1.s, top1], [s0.s, top0]],
    );
    b.face(
      [[s0.i[0], s0.gIn - SINK, s0.i[1]], [s1.i[0], s1.gIn - SINK, s1.i[1]], [s1.i[0], s1.walk, s1.i[1]], [s0.i[0], s0.walk, s0.i[1]]],
      in3(s0),
      [[s0.s, s0.gIn - SINK], [s1.s, s1.gIn - SINK], [s1.s, s1.walk], [s0.s, s0.walk]],
    );
    // Battered plinth on the outer face.
    const n = out3(s0);
    const d = 0.38;
    const qa: V2 = [s0.o[0] + n[0] * d, s0.o[1] + n[2] * d];
    const qb: V2 = [s1.o[0] + n[0] * d, s1.o[1] + n[2] * d];
    const h = 1.1;
    b.face(
      [[qa[0], s0.gOut - SINK, qa[1]], [qb[0], s1.gOut - SINK, qb[1]], [qb[0], s1.gOut + h, qb[1]], [qa[0], s0.gOut + h, qa[1]]],
      n,
      [[s0.s, s0.gOut - SINK], [s1.s, s1.gOut - SINK], [s1.s, s1.gOut + h], [s0.s, s0.gOut + h]],
    );
    b.face(
      [[qa[0], s0.gOut + h, qa[1]], [qb[0], s1.gOut + h, qb[1]], [s1.o[0], s1.gOut + h + 0.45, s1.o[1]], [s0.o[0], s0.gOut + h + 0.45, s0.o[1]]],
      normalize([n[0], 0.85, n[2]]),
      [[s0.s, 0], [s1.s, 0], [s1.s, 0.6], [s0.s, 0.6]],
    );
  };

  // The wall's cross-section, closing it at a breach or at either end.
  const endCap = (st: Station, facing: 1 | -1) => {
    b.ground = st.gOut;
    const n: V3 = [st.dir[0] * facing, 0, st.dir[1] * facing];
    const pts: V3[] = [
      [st.o[0], st.gOut - SINK, st.o[1]],
      [st.o[0], st.walk + PARAPET, st.o[1]],
      [st.p[0], st.walk + PARAPET, st.p[1]],
      [st.p[0], st.walk, st.p[1]],
      [st.i[0], st.walk, st.i[1]],
      [st.i[0], st.gIn - SINK, st.i[1]],
    ];
    const along = (p: V3) => (p[0] - st.o[0]) * -st.dir[1] + (p[2] - st.o[1]) * st.dir[0];
    b.face(pts, n, pts.map((p): V2 => [along(p), p[1]]));
  };

  const archPiece = (iv: Interval) => {
    const s0 = station(iv.a);
    const s1 = station(iv.b);
    b.ground = Math.min(s0.gOut, s1.gOut);
    const len = iv.b - iv.a;
    const floor = Math.min(s0.gOut, s1.gOut, s0.gIn, s1.gIn);
    const bottom = floor - SINK;
    const arches = iv.arches.map((a) => {
      const w = a.u1 - a.u0;
      // Spring line and rise above the passage floor (at the ground, not the sunk foundation).
      return { ...a, spring: SINK + (iv.double ? 3.4 : Math.min(2.6 + w * 0.2, 3.6)), rise: w * (iv.double ? 0.62 : 0.55) };
    });
    b.archedWall(s0.o, s1.o, bottom, s0.walk + PARAPET, s1.walk + PARAPET, arches, out3(s0), iv.a);
    // The inner face's arches line up with the outer ones (it's slightly shorter or longer on a bend).
    const innerLen = Math.hypot(s1.i[0] - s0.i[0], s1.i[1] - s0.i[1]);
    const k = innerLen / len;
    b.archedWall(s0.i, s1.i, bottom, s0.walk, s1.walk, arches.map((a) => ({ ...a, u0: a.u0 * k, u1: a.u1 * k })), in3(s0), iv.a);
    // Passage through the wall: jambs and the arch's underside.
    for (const a of arches) {
      b.archPassage(s0.o, s1.o, s0.i, s1.i, bottom, a);
      const ptOut = (u: number, y: number): V3 => [s0.o[0] + ((s1.o[0] - s0.o[0]) * u) / len, y, s0.o[1] + ((s1.o[1] - s0.o[1]) * u) / len];
      const along: V3 = [s0.dir[0], 0, s0.dir[1]];
      const ys = bottom + a.spring;
      // A carved frame around the Double Gates' arches.
      if (iv.double) {
        const n = out3(s0);
        const fo = 0.18;
        const frame = (u0: number, u1: number, y0: number, y1: number) => {
          const p = (u: number, y: number): V3 => {
            const q = ptOut(u, y);
            return [q[0] + n[0] * fo, q[1], q[2] + n[2] * fo];
          };
          b.face([p(u0, y0), p(u1, y0), p(u1, y1), p(u0, y1)], n, [[u0, y0], [u1, y0], [u1, y1], [u0, y1]]);
          b.face([ptOut(u0, y1), ptOut(u1, y1), p(u1, y1), p(u0, y1)], up, [[u0, 0], [u1, 0], [u1, fo], [u0, fo]]);
          b.face([ptOut(u0, y0), ptOut(u1, y0), p(u1, y0), p(u0, y0)], [0, -1, 0], [[u0, 0], [u1, 0], [u1, fo], [u0, fo]]);
          b.face([ptOut(u0, y0), p(u0, y0), p(u0, y1), ptOut(u0, y1)], [-along[0], 0, -along[2]], [[0, y0], [fo, y0], [fo, y1], [0, y1]]);
          b.face([ptOut(u1, y0), p(u1, y0), p(u1, y1), ptOut(u1, y1)], along, [[0, y0], [fo, y0], [fo, y1], [0, y1]]);
        };
        const top = ys + a.rise;
        frame(a.u0 - 0.55, a.u0 - 0.2, floor, top + 0.4); // left jamb
        frame(a.u1 + 0.2, a.u1 + 0.55, floor, top + 0.4); // right jamb
        frame(a.u0 - 0.55, a.u1 + 0.55, top + 0.4, top + 0.75); // lintel band
      }
    }
  };

  // Build every interval.
  for (const [n, iv] of intervals.entries()) {
    if (iv.kind === 'gap') continue;
    // Stations: the interval's ends and every SAMPLE meters (and at line vertices) between.
    const ss = new Set<number>([iv.a, iv.b]);
    for (let s = Math.ceil(iv.a / SAMPLE) * SAMPLE; s < iv.b; s += SAMPLE) ss.add(s);
    for (const v of segStart) if (v > iv.a && v < iv.b) ss.add(v);
    const list = [...ss].sort((x, y) => x - y).map(station);
    for (let m = 0; m + 1 < list.length; m++) {
      if (list[m + 1].s - list[m].s < 1e-3) continue;
      topPiece(list[m], list[m + 1]);
      if (iv.kind === 'solid') solidPiece(list[m], list[m + 1]);
    }
    if (iv.kind === 'arch') archPiece(iv);
    if (iv.kind === 'solid') {
      const prev = intervals[n - 1];
      const next = intervals[n + 1];
      if (!prev || prev.kind === 'gap') endCap(list[0], -1);
      if (!next || next.kind === 'gap') endCap(list[list.length - 1], 1);
      // Collision: the solid stretch as one long polygon.
      const ring: V2[] = [...list.map((st) => st.o), ...list.map((st) => st.i).reverse()];
      footprints.push(footprintFromRing(ringArea(ring) < 0 ? ring.reverse() : ring));
    }
    // Merlons along the parapet, with an arrow slit in each.
    for (let s = iv.a + MERLON_STEP / 2; s < iv.b - MERLON_WIDTH / 2; s += MERLON_STEP) {
      if (nearTower(s, 0.4)) continue;
      const st = station(s);
      b.ground = st.gOut;
      const top = st.walk + PARAPET;
      const cx = st.o[0] + (st.p[0] - st.o[0]) / 2;
      const cz = st.o[1] + (st.p[1] - st.o[1]) / 2;
      const angle = Math.atan2(st.dir[1], st.dir[0]);
      b.box(cx, cz, top, top + MERLON_HEIGHT, MERLON_WIDTH, PARAPET_DEPTH, angle);
      const n = out3(st);
      const sx = st.o[0] + n[0] * 0.012;
      const sz = st.o[1] + n[2] * 0.012;
      const hw = 0.06;
      holes.face(
        [
          [sx - st.dir[0] * hw, top + 0.25, sz - st.dir[1] * hw],
          [sx + st.dir[0] * hw, top + 0.25, sz + st.dir[1] * hw],
          [sx + st.dir[0] * hw, top + 0.85, sz + st.dir[1] * hw],
          [sx - st.dir[0] * hw, top + 0.85, sz - st.dir[1] * hw],
        ],
        n,
        [[0, 0], [1, 0], [1, 1], [0, 1]],
      );
    }
  }

  // Towers: a horseshoe in plan standing out from the wall, a little taller, with its own battlements.
  for (const tw of towers) {
    const st = station(tw.s);
    const n: V2 = [tw.nx, tw.nz];
    const t: V2 = [-n[1], n[0]];
    const straight = Math.max(tw.depth - tw.r, 0);
    const c: V2 = [tw.x + n[0] * straight, tw.z + n[1] * straight];
    const back = 1.2; // reaches back into the wall
    const plan: V2[] = [[tw.x - t[0] * tw.r - n[0] * back, tw.z - t[1] * tw.r - n[1] * back]];
    const arcSteps = 18;
    for (let i = 0; i <= arcSteps; i++) {
      const a = Math.PI + (i / arcSteps) * Math.PI; // from -t round through +n to +t
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Direction: -t at a = PI, +n at 3PI/2, +t at 2PI.
      const dx = t[0] * ca - n[0] * sa;
      const dz = t[1] * ca - n[1] * sa;
      plan.push([c[0] + dx * tw.r, c[1] + dz * tw.r]);
    }
    plan.push([tw.x + t[0] * tw.r - n[0] * back, tw.z + t[1] * tw.r - n[1] * back]);
    if (ringArea(plan) < 0) plan.reverse();
    let g = Infinity;
    for (const [x, z] of plan) g = Math.min(g, terrain.heightAt(x, z));
    b.ground = g;
    const platform = st.walk + TOWER_RISE;
    const top = platform + PARAPET;
    b.prism(plan, g - SINK, top);
    // Battered base.
    const base = offsetRing(plan, 0.4);
    b.prism(base, g - SINK, g + 1.3);
    b.cap(base, g + 1.3, true, [plan]);
    // Top: parapet ring, platform inside it.
    const inside = offsetRing(plan, -PARAPET_DEPTH);
    b.cap(plan, top, true, [inside]);
    b.prism(inside.slice().reverse(), platform, top);
    b.cap(inside, platform, true);
    // A band of stone below the battlements.
    const band = offsetRing(plan, 0.14);
    b.prism(band, platform - 0.4, platform - 0.12);
    b.cap(band, platform - 0.12, true, [plan]);
    b.cap(band, platform - 0.4, false, [plan]);
    // Merlons around the curved front.
    const arcLen = Math.PI * tw.r;
    const count = Math.max(Math.round(arcLen / MERLON_STEP), 3);
    for (let i = 0; i <= count; i++) {
      const a = Math.PI + (i / count) * Math.PI;
      const dx = t[0] * Math.cos(a) - n[0] * Math.sin(a);
      const dz = t[1] * Math.cos(a) - n[1] * Math.sin(a);
      const r = tw.r - PARAPET_DEPTH / 2;
      b.box(c[0] + dx * r, c[1] + dz * r, top, top + MERLON_HEIGHT, MERLON_WIDTH * 0.95, PARAPET_DEPTH, Math.atan2(dz, dx) + Math.PI / 2);
    }
    // Two arrow slits facing out.
    for (const side of [-0.5, 0.5]) {
      const a = Math.PI * 1.5 + side;
      const dx = t[0] * Math.cos(a) - n[0] * Math.sin(a);
      const dz = t[1] * Math.cos(a) - n[1] * Math.sin(a);
      const px = c[0] + dx * (tw.r + 0.02);
      const pz = c[1] + dz * (tw.r + 0.02);
      const tx = -dz;
      const tz = dx;
      const y = g + (platform - g) * 0.55;
      holes.face(
        [[px - tx * 0.1, y, pz - tz * 0.1], [px + tx * 0.1, y, pz + tz * 0.1], [px + tx * 0.1, y + 1.1, pz + tz * 0.1], [px - tx * 0.1, y + 1.1, pz - tz * 0.1]],
        [dx, 0, dz],
        [[0, 0], [1, 0], [1, 1], [0, 1]],
      );
    }
    footprints.push(footprintFromRing(plan));
  }

  const group = new Group();
  group.name = 'old-city-wall';
  const mesh = new Mesh(b.build(), stone);
  const slits = new Mesh(holes.build(), dark);
  for (const m of [mesh, slits]) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  return { group, footprints };
}
