import { Group, Mesh, type Material } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { dome, minaret, portal } from './islamic';
import { MeshBuilder, offsetRing, ringArea, toV2, type Arch, type V2, type V3 } from './meshBuilder';

/**
 * The Palace of the Shirvanshahs (15th century), on the high point of the
 * Old City. Each building follows its OSM footprint; shapes and features
 * follow published descriptions (see CREDITS.md): the two-storey palace with a
 * big lancet portal and a domed octagonal hall, the octagonal Divankhana with a
 * faceted stone dome in a courtyard framed by a pointed arcade, the Shah
 * Mosque and its minaret, the burial vault, the octagonal mausoleum of Seyyid
 * Yahya Bakuvi, the ruins of the Keygubad mosque, the half-buried bathhouse
 * with its domes, and the compound wall with the eastern portal (Murad's Gate).
 */
const SINK = 0.6;

type Ring = V2[];
interface Edge {
  a: V2;
  b: V2;
  len: number;
  n: V2; // outward
  t: V2; // along
  mid: V2;
}

const centroid = (r: Ring): V2 => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];

function edgesOf(r: Ring): Edge[] {
  return r.map((a, i) => {
    const b = r[(i + 1) % r.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
    const t: V2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    return { a, b, len, t, n: [t[1], -t[0]], mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  });
}

/** The longest edge facing most toward a point (or direction, if `dir`). */
function edgeFacing(r: Ring, target: V2, dir = false): Edge {
  let best = edgesOf(r)[0];
  let score = -Infinity;
  for (const e of edgesOf(r)) {
    let dx = dir ? target[0] : target[0] - e.mid[0];
    let dz = dir ? target[1] : target[1] - e.mid[1];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const s = (e.n[0] * dx + e.n[1] * dz) * Math.sqrt(e.len);
    if (s > score) {
      score = s;
      best = e;
    }
  }
  return best;
}

function inside(p: V2, r: Ring): boolean {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i];
    const [xj, zj] = r[j];
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

function distToEdges(p: V2, r: Ring): number {
  let d = Infinity;
  for (const e of edgesOf(r)) {
    const t = Math.max(0, Math.min(1, ((p[0] - e.a[0]) * e.t[0] + (p[1] - e.a[1]) * e.t[1]) / e.len));
    d = Math.min(d, Math.hypot(e.a[0] + e.t[0] * e.len * t - p[0], e.a[1] + e.t[1] * e.len * t - p[1]));
  }
  return d;
}

function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** A stone block of a building: walls, a plinth, a coping band and a flat roof. */
function body(b: MeshBuilder, ring: Ring, g: number, h: number): void {
  b.ground = g;
  b.prism(ring, g - SINK, g + h);
  b.cap(ring, g + h);
  const plinth = offsetRing(ring, 0.22);
  b.prism(plinth, g - SINK, g + 0.45);
  b.cap(plinth, g + 0.45, true, [ring]);
  const coping = offsetRing(ring, 0.14);
  b.prism(coping, g + h - 0.32, g + h + 0.06);
  b.cap(coping, g + h + 0.06, true, [ring]);
  b.cap(coping, g + h - 0.32, false, [ring]);
}

/** Small windows with stone lintels and sills along a building's longer walls. */
function windows(b: MeshBuilder, holes: MeshBuilder, ring: Ring, y: number, w: number, h: number, spacing: number, skip?: Edge): void {
  for (const e of edgesOf(ring)) {
    if (e.len < spacing * 1.3 || (skip && e.a === skip.a)) continue;
    const count = Math.floor(e.len / spacing);
    for (let i = 0; i < count; i++) {
      const u = (e.len / count) * (i + 0.5);
      const [x, z] = [e.a[0] + e.t[0] * u + e.n[0] * 0.02, e.a[1] + e.t[1] * u + e.n[1] * 0.02];
      holes.face(
        [[x - e.t[0] * w / 2, y, z - e.t[1] * w / 2], [x + e.t[0] * w / 2, y, z + e.t[1] * w / 2], [x + e.t[0] * w / 2, y + h, z + e.t[1] * w / 2], [x - e.t[0] * w / 2, y + h, z - e.t[1] * w / 2]],
        [e.n[0], 0, e.n[1]],
        [[0, 0], [1, 0], [1, 1], [0, 1]],
      );
      const angle = Math.atan2(e.t[1], e.t[0]);
      const [lx, lz] = [e.a[0] + e.t[0] * u + e.n[0] * 0.06, e.a[1] + e.t[1] * u + e.n[1] * 0.06];
      b.box(lx, lz, y + h, y + h + 0.22, w + 0.4, 0.2, angle);
      b.box(lx, lz, y - 0.14, y, w + 0.26, 0.2, angle);
    }
  }
}

/** A wall along a closed ring (counterclockwise), with arched openings at distances along it. */
function enclosureWall(
  b: MeshBuilder,
  terrain: Terrain,
  ring: Ring,
  height: number,
  thickness: number,
  openings: { s: number; width: number }[],
  footprints: Footprint[],
): { at: V2; n: V2; width: number; s: number }[] {
  const inner = offsetRing(ring, -thickness);
  const placed: { at: V2; n: V2; width: number; s: number }[] = [];
  let s0 = 0;
  edgesOf(ring).forEach((e, k) => {
    const ia = inner[k];
    const ib = inner[(k + 1) % ring.length];
    const ga = terrain.heightAt(e.a[0], e.a[1]);
    const gb = terrain.heightAt(e.b[0], e.b[1]);
    b.ground = Math.min(ga, gb);
    const bottom = Math.min(ga, gb) - SINK;
    const arches: Arch[] = [];
    for (const o of openings) {
      const u = o.s - s0;
      if (u < 0 || u > e.len) continue;
      const half = Math.min(o.width / 2, u - 0.4, e.len - u - 0.4);
      if (half < 0.9) continue;
      arches.push({ u0: u - half, u1: u + half, spring: SINK + 2.4, rise: half * 1.15 });
      placed.push({ at: [e.a[0] + e.t[0] * u, e.a[1] + e.t[1] * u], n: e.n, width: half * 2, s: o.s });
    }
    arches.sort((x, y) => x.u0 - y.u0);
    const ta = ga + height;
    const tb = gb + height;
    b.archedWall(e.a, e.b, bottom, ta, tb, arches, [e.n[0], 0, e.n[1]], s0);
    const innerLen = Math.hypot(ib[0] - ia[0], ib[1] - ia[1]);
    const k2 = innerLen / e.len;
    b.archedWall(ia, ib, bottom, ta, tb, arches.map((a) => ({ ...a, u0: a.u0 * k2, u1: a.u1 * k2 })), [-e.n[0], 0, -e.n[1]], s0);
    for (const a of arches) b.archPassage(e.a, e.b, ia, ib, bottom, a);
    // Coping on top.
    b.face(
      [[e.a[0], ta, e.a[1]], [e.b[0], tb, e.b[1]], [ib[0], tb, ib[1]], [ia[0], ta, ia[1]]],
      [0, 1, 0],
      [[e.a[0], e.a[1]], [e.b[0], e.b[1]], [ib[0], ib[1]], [ia[0], ia[1]]],
    );
    // Collision: the edge minus its openings.
    let u = 0;
    for (const a of [...arches, { u0: e.len, u1: e.len, spring: 0, rise: 0 }]) {
      if (a.u0 - u > 0.3) {
        const p = (v: number, r: Ring | V2[], kk: number): V2 => {
          const A = r[kk];
          const B = r[(kk + 1) % r.length];
          const f = v / e.len;
          return [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f];
        };
        const quad: V2[] = [p(u, ring, k), p(a.u0, ring, k), p(a.u0, inner, k), p(u, inner, k)];
        footprints.push(footprintFromRing(ringArea(quad) < 0 ? quad.reverse() : quad));
      }
      u = a.u1;
    }
    s0 += e.len;
  });
  return placed;
}

export function createShirvanshahsPalace(
  data: LandmarkData['palace'],
  terrain: Terrain,
  stone: Material,
  dark: Material,
): { group: Group; footprints: Footprint[] } {
  const b = new MeshBuilder();
  const holes = new MeshBuilder();
  holes.floodlit = false;
  const footprints: Footprint[] = [];
  const rings = new Map<string, Ring>();
  for (const bd of data.buildings) {
    const r = toV2(bd.ring);
    rings.set(bd.role, ringArea(r) < 0 ? r.reverse() : r);
  }
  const groundOf = (r: Ring) => terrain.minHeightUnder(r.flat());
  const solid = (r: Ring) => footprints.push(footprintFromRing(r));

  // The Divankhana: an octagonal rotunda with a faceted stone dome, in a courtyard framed by an arcade.
  const div = rings.get('divankhana');
  const arcade = rings.get('arcade');
  const divCenter = div ? centroid(div) : undefined;
  if (div && divCenter) {
    const g = groundOf(div);
    const h = 7.2;
    body(b, div, g, h);
    const R = div.reduce((s, p) => s + Math.hypot(p[0] - divCenter[0], p[1] - divCenter[1]), 0) / div.length;
    const phase = Math.atan2(div[0][1] - divCenter[1], div[0][0] - divCenter[0]);
    b.ground = g;
    dome(b, divCenter[0], divCenter[1], g + h + 0.06, { radius: R, rise: 4.8, faceted: true, sides: 8, phase });
    // The portal faces the open side of the arcade.
    const open: V2 = arcade ? [divCenter[0] - centroid(arcade)[0], divCenter[1] - centroid(arcade)[1]] : [0, 1];
    const e = edgeFacing(div, open, true);
    portal(b, holes, e.mid, e.n, g, { width: Math.min(e.len + 0.6, 5.2), height: 9.4, depth: 0.8, nicheDepth: 1.2 });
    windows(b, holes, div, g + 4.3, 0.5, 0.9, 3.5, e);
    solid(div);
  }

  if (arcade && divCenter) {
    const g = groundOf(arcade);
    const h = 5.2;
    b.ground = g;
    const bottom = g - SINK;
    const depth = 2.3; // the gallery behind the arches
    for (const e of edgesOf(arcade)) {
      const toDiv: V2 = [divCenter[0] - e.mid[0], divCenter[1] - e.mid[1]];
      const facesCourt = e.n[0] * toDiv[0] + e.n[1] * toDiv[1] > 0 && e.len > 4;
      const N: V3 = [e.n[0], 0, e.n[1]];
      if (!facesCourt) {
        b.wall(e.a[0], e.a[1], e.b[0], e.b[1], bottom, g + h, bottom, g + h);
        continue;
      }
      const count = Math.max(Math.round(e.len / 3.4), 1);
      const span = e.len / count;
      const arches: Arch[] = [];
      for (let i = 0; i < count; i++) {
        const u0 = i * span + 0.38;
        const u1 = (i + 1) * span - 0.38;
        arches.push({ u0, u1, spring: SINK + 2.5, rise: (u1 - u0) * 0.62 });
      }
      b.archedWall(e.a, e.b, bottom, g + h, g + h, arches, N);
      const back = (p: V2, d: number): V2 => [p[0] - e.n[0] * d, p[1] - e.n[1] * d];
      for (const a of arches) b.archPassage(e.a, e.b, back(e.a, 0.65), back(e.b, 0.65), bottom, a);
      // The gallery's back wall, in the shade of its roof.
      const ba = back(e.a, depth);
      const bb = back(e.b, depth);
      b.wall(bb[0], bb[1], ba[0], ba[1], bottom, g + h - 0.5, bottom, g + h - 0.5);
    }
    b.cap(arcade, g + h);
    b.cap(arcade, g + h - 0.5, false);
    const coping = offsetRing(arcade, 0.12);
    b.prism(coping, g + h - 0.25, g + h + 0.05);
    b.cap(coping, g + h + 0.05, true, [arcade]);
    solid(arcade);
  }

  // The palace: two storeys, a big lancet portal into a domed octagonal hall, small domes over the rooms.
  const palace = rings.get('palace');
  if (palace) {
    const g = groundOf(palace);
    const h = 10.6;
    body(b, palace, g, h);
    const c = centroid(palace);
    const target: V2 = divCenter ?? [c[0] - 10, c[1]];
    const e = edgeFacing(palace, target);
    const u = e.len / 2;
    const at: V2 = [e.a[0] + e.t[0] * u, e.a[1] + e.t[1] * u];
    portal(b, holes, at, e.n, g, { width: Math.min(e.len * 0.6, 6.4), height: 12.4, depth: 0.9, nicheDepth: 1.6 });
    windows(b, holes, palace, g + 6.6, 0.7, 1.1, 4.6, e);
    windows(b, holes, palace, g + 2.2, 0.55, 0.8, 7.5, e);
    b.ground = g;
    // The octagonal hall behind the portal, under a cupola on a tall drum.
    const hall: V2 = [at[0] - e.n[0] * 5.5, at[1] - e.n[1] * 5.5];
    dome(b, hall[0], hall[1], g + h + 0.06, { radius: 3.2, rise: 3.6, drumHeight: 2.6, drumSides: 8, phase: Math.PI / 8 });
    // Small domes over the rooms.
    let placedDomes = 0;
    for (let x = c[0] - 20; x <= c[0] + 20 && placedDomes < 7; x += 7) {
      for (let z = c[1] - 20; z <= c[1] + 20 && placedDomes < 7; z += 7) {
        const p: V2 = [x + (hash(x * 3 + z) - 0.5) * 2, z + (hash(z * 7 - x) - 0.5) * 2];
        if (!inside(p, palace) || distToEdges(p, palace) < 3.2 || Math.hypot(p[0] - hall[0], p[1] - hall[1]) < 7) continue;
        const r = 1.5 + hash(x + z * 13) * 0.8;
        dome(b, p[0], p[1], g + h + 0.06, { radius: r, rise: r * 0.85, drumHeight: 0.6, drumSides: 8 });
        placedDomes++;
      }
    }
    solid(palace);
  }

  // The Shah Mosque, with its minaret on the north-east corner.
  const mosque = rings.get('shahMosque');
  if (mosque) {
    const g = groundOf(mosque);
    const h = 7.6;
    body(b, mosque, g, h);
    const c = centroid(mosque);
    const e = edgeFacing(mosque, divCenter ?? [c[0], c[1] - 10]);
    portal(b, holes, e.mid, e.n, g, { width: Math.min(e.len * 0.55, 4.6), height: 9.2, depth: 0.7 });
    b.ground = g;
    // Main dome over the prayer hall, a small one over the side room.
    const mainAt: V2 = [c[0] - e.n[0] * 1.4, c[1] - e.n[1] * 1.4];
    dome(b, mainAt[0], mainAt[1], g + h + 0.06, { radius: 3.3, rise: 3.9, drumHeight: 1.5, drumSides: 8, phase: Math.PI / 8 });
    const smallAt: V2 = [c[0] + e.n[0] * 3.6 + e.t[0] * 2.6, c[1] + e.n[1] * 3.6 + e.t[1] * 2.6];
    if (inside(smallAt, mosque)) dome(b, smallAt[0], smallAt[1], g + h + 0.06, { radius: 1.6, rise: 1.7, drumHeight: 0.5 });
    // Minaret over the north-east corner.
    let ne = mosque[0];
    for (const p of mosque) if (p[0] - p[1] > ne[0] - ne[1]) ne = p;
    const dir: V2 = [c[0] - ne[0], c[1] - ne[1]];
    const dl = Math.hypot(dir[0], dir[1]) || 1;
    minaret(b, holes, ne[0] + (dir[0] / dl) * 1.7, ne[1] + (dir[1] / dl) * 1.7, g, g + h, 22);
    windows(b, holes, mosque, g + 3.6, 0.6, 1.2, 4.2, e);
    solid(mosque);
  }

  // The burial vault of the Shirvanshahs' family: a domed hall with a carved portal.
  const tomb = rings.get('familyTomb');
  if (tomb) {
    const g = groundOf(tomb);
    const h = 6.8;
    body(b, tomb, g, h);
    const c = centroid(tomb);
    const e = edgeFacing(tomb, palace ? centroid(palace) : [c[0] + 10, c[1]]);
    portal(b, holes, e.mid, e.n, g, { width: Math.min(e.len * 0.5, 4.4), height: 8.6, depth: 0.75 });
    b.ground = g;
    dome(b, c[0], c[1], g + h + 0.06, { radius: 3.1, rise: 3.6, drumHeight: 1.6, drumSides: 8, phase: Math.PI / 8 });
    solid(tomb);
  }

  // Mausoleum of Seyyid Yahya Bakuvi: an octagon under a tall eight-sided roof.
  const yahya = rings.get('seyidYahya');
  if (yahya) {
    const g = groundOf(yahya);
    const h = 6.2;
    body(b, yahya, g, h);
    const c = centroid(yahya);
    const R = yahya.reduce((s, p) => s + Math.hypot(p[0] - c[0], p[1] - c[1]), 0) / yahya.length;
    const phase = Math.atan2(yahya[0][1] - c[1], yahya[0][0] - c[0]);
    b.ground = g;
    b.lathe(c[0], c[1], [{ r: R + 0.3, y: g + h + 0.06 }, { r: 0, y: g + h + 4.6 }], 8, { faceted: true, phase });
    b.lathe(c[0], c[1], [{ r: R + 0.3, y: g + h - 0.1 }, { r: R + 0.3, y: g + h + 0.06 }], 8, { faceted: true, phase });
    b.lathe(c[0], c[1], [{ r: 0.08, y: g + h + 4.5 }, { r: 0.08, y: g + h + 5.1 }, { r: 0, y: g + h + 5.25 }], 6);
    const e = edgeFacing(yahya, [0, 1], true);
    const doorW = Math.min(e.len * 0.5, 1.1);
    const pts: V3[] = [];
    const steps = 10;
    for (let i = 0; i <= steps; i++) {
      const a = Math.PI - (i / steps) * Math.PI;
      const u = Math.cos(a) * (doorW / 2);
      const v = 2.0 + Math.sin(a) * doorW * 0.55;
      pts.push([e.mid[0] + e.t[0] * u + e.n[0] * 0.03, g + v, e.mid[1] + e.t[1] * u + e.n[1] * 0.03]);
    }
    const bl: V3 = [e.mid[0] - e.t[0] * doorW / 2 + e.n[0] * 0.03, g, e.mid[1] - e.t[1] * doorW / 2 + e.n[1] * 0.03];
    const br: V3 = [e.mid[0] + e.t[0] * doorW / 2 + e.n[0] * 0.03, g, e.mid[1] + e.t[1] * doorW / 2 + e.n[1] * 0.03];
    const bm: V3 = [e.mid[0] + e.n[0] * 0.03, g, e.mid[1] + e.n[1] * 0.03];
    holes.face([bm, bl, ...pts, br], [e.n[0], 0, e.n[1]], [[0, 0], [0, 0], ...pts.map((): [number, number] => [0, 0]), [0, 0]]);
    solid(yahya);
  }

  // Ruins of the Keygubad mosque: broken walls and two standing columns.
  const keygubad = rings.get('keygubad');
  if (keygubad) {
    const g = groundOf(keygubad);
    b.ground = g;
    const inner = offsetRing(keygubad, -0.8);
    edgesOf(keygubad).forEach((e, k) => {
      const ia = inner[k];
      const ib = inner[(k + 1) % inner.length];
      const pieces = 3;
      for (let i = 0; i < pieces; i++) {
        if (hash(k * 5 + i) < 0.25) continue; // a gap where the wall has fallen
        const f0 = i / pieces;
        const f1 = (i + 1) / pieces;
        const h = 0.7 + hash(k * 11 + i * 3) * 1.8;
        const lerp = (p: V2, q: V2, f: number): V2 => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
        const piece: V2[] = [lerp(e.a, e.b, f0), lerp(e.a, e.b, f1), lerp(ia, ib, f1), lerp(ia, ib, f0)];
        const ordered = ringArea(piece) < 0 ? piece.reverse() : piece;
        b.prism(ordered, g - SINK, g + h);
        b.cap(ordered, g + h);
      }
    });
    const c = centroid(keygubad);
    const e = edgesOf(keygubad).reduce((x, y) => (y.len > x.len ? y : x));
    for (const f of [-0.22, 0.22]) {
      const x = c[0] + e.t[0] * e.len * f;
      const z = c[1] + e.t[1] * e.len * f;
      b.box(x, z, g - 0.2, g + 0.35, 0.9, 0.9, Math.atan2(e.t[1], e.t[0]));
      b.lathe(x, z, [{ r: 0.34, y: g + 0.35 }, { r: 0.3, y: g + 3.7 }], 16);
      b.box(x, z, g + 3.7, g + 4.1, 0.95, 0.95, Math.atan2(e.t[1], e.t[0]));
    }
  }

  // The bathhouse: mostly underground, its domes with lanterns just above the ground.
  const bath = rings.get('bathhouse');
  if (bath) {
    const g = groundOf(bath);
    b.ground = g;
    const inner = offsetRing(bath, -0.6);
    b.prism(bath, g - SINK, g + 0.7);
    b.prism(inner.slice().reverse(), g - SINK, g + 0.7);
    b.cap(bath, g + 0.7, true, [inner]);
    const c = centroid(bath);
    for (let x = c[0] - 16; x <= c[0] + 16; x += 6.2) {
      for (let z = c[1] - 18; z <= c[1] + 18; z += 6.2) {
        const p: V2 = [x, z];
        if (!inside(p, bath) || distToEdges(p, bath) < 2.6) continue;
        const r = 1.6 + hash(x * 7 + z) * 0.6;
        const apex = dome(b, x, z, g + 0.25, { radius: r, rise: r * 0.72, finial: false });
        b.lathe(x, z, [{ r: 0.3, y: apex - 0.1 }, { r: 0.3, y: apex + 0.35 }, { r: 0.4, y: apex + 0.38 }, { r: 0, y: apex + 0.6 }], 8);
      }
    }
  }

  // The compound wall, with the eastern portal (Murad's Gate) framing the entrance farthest east.
  const enclosure = toV2(data.enclosure);
  const encl = ringArea(enclosure) < 0 ? enclosure.reverse() : enclosure;
  const gates = enclosureWall(b, terrain, encl, 4.4, 0.9, data.enclosureOpenings, footprints);
  const east = gates.reduce<(typeof gates)[number] | undefined>((best, gt) => (!best || gt.at[0] > best.at[0] ? gt : best), undefined);
  if (east) {
    const g = terrain.heightAt(east.at[0], east.at[1]);
    portal(b, holes, east.at, east.n, g, { width: east.width + 2.6, height: 7.6, depth: 0.6, nicheDepth: 0.6, through: true });
  }

  const group = new Group();
  group.name = 'shirvanshahs-palace';
  const mesh = new Mesh(b.build(), stone);
  const openings = new Mesh(holes.build(), dark);
  for (const m of [mesh, openings]) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  return { group, footprints };
}
