/**
 * The grounds of the Palace of the Shirvanshahs: the compound walls stepping
 * with the ground (lanterns along them, slits low down), the lower court's
 * gate off the lane, Murad's Gate on the east, the arcade of the Bayil stones
 * in the middle court with ram-shaped tombstones in front of it, the ruins of
 * the bathhouse and of the Keygubad mosque, the palace garden's round pool,
 * lawn beds, and cypresses.
 */
import { Color, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3, type Object3D } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import { TREE_SPECIES, type TreeSpecies } from '../../data/propsData';
import { addLampLight } from '../../render/lampLight';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { DrapeBuilder } from '../drape';
import { addGroundDetail, GROUND_KIND } from '../groundDetail';
import { surfaceMaterial, surfaceMesh, DRAPE_LIFT, LAYER } from '../surfaces';
import type { Terrain } from '../terrain';
import { CROWNS, leafGeometry, leafMaterial, woodGeometry, woodMaterial } from '../treeCrowns';
import { MeshBuilder, offsetRing, ringArea, toV2, type Arch, type V2, type V3 } from './meshBuilder';
import {
  SINK,
  arcade,
  ccw,
  centroid,
  door,
  edgeToward,
  edgesOf,
  Frame,
  frameBox,
  hash,
  inside,
  lantern,
  pishtaq,
  slit,
  wallLantern,
  type Edge,
  type Ring,
} from './shirvanshahsKit';

/** One builder per material of the palace. */
export interface PalaceBuilders {
  stone: MeshBuilder;
  /** The 19th-century compound walls, in a rougher, warmer stone. */
  wall: MeshBuilder;
  holes: MeshBuilder;
  lattice: MeshBuilder;
  wood: MeshBuilder;
  metal: MeshBuilder;
  glass: MeshBuilder;
  turbeDome: MeshBuilder;
}

const WALL_T = 0.9; // compound wall thickness
const WALL_H = 4.6;

/**
 * The lower court's gate off the lane along its north wall (it faces the
 * burial vault's portal across the court), where the court's north-south
 * path meets the wall. Placed from photos; world meters.
 */
const NORTH_GATE: V2 = [-358.6, -23.6];

/** Drops vertices where a ring hardly turns (OSM splits straight walls at every junction). */
function simplify(r: Ring, degrees = 4): Ring {
  const out = r.slice();
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length];
      const p = out[i];
      const c = out[(i + 1) % out.length];
      const a1 = Math.atan2(p[1] - a[1], p[0] - a[0]);
      const a2 = Math.atan2(c[1] - p[1], c[0] - p[0]);
      let d = Math.abs(a2 - a1);
      if (d > Math.PI) d = Math.PI * 2 - d;
      if (d < (degrees * Math.PI) / 180 || Math.hypot(c[0] - p[0], c[1] - p[1]) < 0.15) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}

/** The point at distance s along a closed ring. */
function pointAt(r: Ring, s: number): V2 {
  let acc = 0;
  for (const e of edgesOf(r)) {
    if (s <= acc + e.len) return [e.a[0] + e.t[0] * (s - acc), e.a[1] + e.t[1] * (s - acc)];
    acc += e.len;
  }
  return r[0];
}

interface Opening {
  at: V2;
  width: number;
  /** An arch cut through the wall, or a gap filled by a gate built separately. */
  kind: 'arch' | 'gap';
}

/** Projection of a point on an edge: distance along it and off it. */
function project(e: Edge, p: V2): { u: number; d: number } {
  const dx = p[0] - e.a[0];
  const dz = p[1] - e.a[1];
  return { u: dx * e.t[0] + dz * e.t[1], d: dx * e.n[0] + dz * e.n[1] };
}

/**
 * The compound wall: straight runs whose tops step with the ground (each
 * stretch level, a step where the ground climbs), a coping, slits, arched
 * openings or gaps for gates, and collision for every solid stretch.
 */
function compoundWall(
  pb: PalaceBuilders,
  terrain: Terrain,
  ring: Ring,
  openings: Opening[],
  heightOf: (e: Edge) => number,
  footprints: Footprint[],
  /** A fixed top for some edges (where the wall is the back of a gallery). */
  topOf: (e: Edge) => number | undefined = () => undefined,
): void {
  const b = pb.wall;
  const inner = offsetRing(ring, -WALL_T);
  edgesOf(ring).forEach((e, k) => {
    const ia = inner[k];
    const ib = inner[(k + 1) % ring.length];
    const h = heightOf(e);
    const here = openings.map((o) => ({ o, ...project(e, o.at) })).filter((x) => Math.abs(x.d) < 2 && x.u > -0.5 && x.u < e.len + 0.5);
    // Solid pieces between gaps.
    const gaps = here.filter((x) => x.o.kind === 'gap').map((x) => [x.u - x.o.width / 2, x.u + x.o.width / 2]).sort((p, q) => p[0] - q[0]);
    const pieces: [number, number][] = [];
    let u = 0;
    for (const [g0, g1] of gaps) {
      if (g0 - u > 0.3) pieces.push([u, Math.max(u, g0)]);
      u = Math.max(u, g1);
    }
    if (e.len - u > 0.3) pieces.push([u, e.len]);
    const archs = here
      .filter((x) => x.o.kind === 'arch')
      .map((x) => {
        const half = Math.min(x.o.width / 2, x.u - 0.4, e.len - x.u - 0.4);
        return { u0: x.u - half, u1: x.u + half };
      })
      .filter((a) => a.u1 - a.u0 > 1.6);
    const P = (s: number): V2 => [e.a[0] + e.t[0] * s, e.a[1] + e.t[1] * s];
    const I = (s: number): V2 => [ia[0] + (ib[0] - ia[0]) * (s / e.len), ia[1] + (ib[1] - ia[1]) * (s / e.len)];
    for (const [p0, p1] of pieces) {
      // Stretches of at most ~7 m, never splitting an arch.
      const cuts = [p0];
      let s = p0;
      while (p1 - s > 8) {
        let next = s + 6.5;
        for (const a of archs) if (next > a.u0 - 0.3 && next < a.u1 + 0.3) next = a.u1 + 0.3;
        if (p1 - next < 1.5) break;
        cuts.push(next);
        s = next;
      }
      cuts.push(p1);
      for (let i = 0; i + 1 < cuts.length; i++) {
        const s0 = cuts[i];
        const s1 = cuts[i + 1];
        const o0 = P(s0);
        const o1 = P(s1);
        const i0 = I(s0);
        const i1 = I(s1);
        const ga = terrain.heightAt(o0[0], o0[1]);
        const gb = terrain.heightAt(o1[0], o1[1]);
        const gm = (terrain.heightAt((i0[0] + o0[0]) / 2, (i0[1] + o0[1]) / 2) + terrain.heightAt((i1[0] + o1[0]) / 2, (i1[1] + o1[1]) / 2)) / 2;
        const top = topOf(e) ?? Math.ceil((Math.max(ga, gb, gm) + h) / 0.35) * 0.35;
        const bottom = Math.min(ga, gb, terrain.heightAt(i0[0], i0[1]), terrain.heightAt(i1[0], i1[1])) - SINK;
        b.ground = Math.min(ga, gb);
        const len = s1 - s0;
        const local: Arch[] = archs
          .filter((a) => a.u0 >= s0 && a.u1 <= s1)
          .map((a) => ({ u0: a.u0 - s0, u1: a.u1 - s0, spring: 2.6 + (Math.min(ga, gb) - bottom), rise: (a.u1 - a.u0) * 0.55 }));
        const ilen = Math.hypot(i1[0] - i0[0], i1[1] - i0[1]);
        const k2 = ilen / len;
        b.archedWall(o0, o1, bottom, top, top, local, [e.n[0], 0, e.n[1]], s0);
        b.archedWall(i0, i1, bottom, top, top, local.map((a) => ({ ...a, u0: a.u0 * k2, u1: a.u1 * k2 })), [-e.n[0], 0, -e.n[1]], s0);
        for (const a of local) b.archPassage(o0, o1, i0, i1, bottom, a);
        b.face([[o0[0], top, o0[1]], [o1[0], top, o1[1]], [i1[0], top, i1[1]], [i0[0], top, i0[1]]], [0, 1, 0], [o0, o1, i1, i0]);
        // Ends of the stretch (a step in the coping, or the side of a gate).
        for (const [o, ii, sgn] of [[o0, i0, -1], [o1, i1, 1]] as [V2, V2, number][]) {
          b.face([[o[0], bottom, o[1]], [ii[0], bottom, ii[1]], [ii[0], top, ii[1]], [o[0], top, o[1]]], [e.t[0] * sgn, 0, e.t[1] * sgn], [[0, bottom], [WALL_T, bottom], [WALL_T, top], [0, top]]);
        }
        // Coping: a slab a little proud of both faces.
        const cp = 0.07;
        const c0: V2 = [o0[0] + e.n[0] * cp, o0[1] + e.n[1] * cp];
        const c1: V2 = [o1[0] + e.n[0] * cp, o1[1] + e.n[1] * cp];
        const d0: V2 = [i0[0] - e.n[0] * cp, i0[1] - e.n[1] * cp];
        const d1: V2 = [i1[0] - e.n[0] * cp, i1[1] - e.n[1] * cp];
        const slab = ccw([c0, c1, d1, d0]);
        b.prism(slab, top - 0.2, top + 0.05);
        b.cap(slab, top + 0.05);
        b.cap(slab, top - 0.2, false);
        // Slits along the outer face.
        for (let sx = 1.6; sx < len - 1; sx += 3.3) {
          if (local.some((a) => sx > a.u0 - 0.8 && sx < a.u1 + 0.8)) continue;
          slit(pb.holes, new Frame(P(s0 + sx), e.n), 0, Math.min(ga, gb) + 1.5, 0.16, 0.6);
        }
        // Collision: the stretch minus its arches.
        let cu = 0;
        for (const a of [...local, { u0: len, u1: len }]) {
          if (a.u0 - cu > 0.3) {
            const q: V2[] = [P(s0 + cu), P(s0 + a.u0), I(s0 + a.u0), I(s0 + cu)];
            footprints.push(footprintFromRing(ringArea(q) < 0 ? q.reverse() : q));
          }
          cu = a.u1;
        }
      }
    }
  });
}

/**
 * A gate block filling a gap in the wall behind a pishtaq: solid masonry
 * `depth` deep with a doorway through it; its top slopes from the portal's
 * height at the front down to `backTop` (a wedge like Murad's Gate's), or
 * stays level.
 */
function gateBlock(b: MeshBuilder, f: Frame, w: number, base: number, frontTop: number, backTop: number, depth: number, door: { w: number; spring: number; rise: number }, footprints: Footprint[]): void {
  const bottom = base - SINK;
  const arch: Arch = { u0: w / 2 - door.w / 2, u1: w / 2 + door.w / 2, spring: door.spring + SINK, rise: door.rise };
  b.ground = base;
  b.archedWall(f.p(-w / 2, 0), f.p(w / 2, 0), bottom, frontTop, frontTop, [arch], f.N);
  b.archedWall(f.p(-w / 2, -depth), f.p(w / 2, -depth), bottom, backTop, backTop, [arch], [-f.n[0], 0, -f.n[1]]);
  b.archPassage(f.p(-w / 2, 0), f.p(w / 2, 0), f.p(-w / 2, -depth), f.p(w / 2, -depth), bottom, arch);
  for (const s of [-1, 1]) {
    b.face([f.q((s * w) / 2, bottom, 0), f.q((s * w) / 2, bottom, -depth), f.q((s * w) / 2, backTop, -depth), f.q((s * w) / 2, frontTop, 0)], [f.t[0] * s, 0, f.t[1] * s], [[0, bottom], [depth, bottom], [depth, backTop], [0, frontTop]]);
  }
  // The top falls toward the back, so its normal leans back (away from n).
  const slope: V3 = [-f.n[0] * (frontTop - backTop), depth, -f.n[1] * (frontTop - backTop)];
  const sl = Math.hypot(...slope);
  b.face([f.q(-w / 2, frontTop, 0), f.q(w / 2, frontTop, 0), f.q(w / 2, backTop, -depth), f.q(-w / 2, backTop, -depth)], [slope[0] / sl, slope[1] / sl, slope[2] / sl], [[-w / 2, 0], [w / 2, 0], [w / 2, depth], [-w / 2, depth]]);
  for (const [u0, u1] of [[-w / 2, -door.w / 2], [door.w / 2, w / 2]]) {
    const q: V2[] = [f.p(u0, 0), f.p(u1, 0), f.p(u1, -depth), f.p(u0, -depth)];
    footprints.push(footprintFromRing(ringArea(q) < 0 ? q.reverse() : q));
  }
}

/** A lamp post: a fluted iron post on a base with a lantern on top. */
function lampPost(pb: PalaceBuilders, x: number, z: number, g: number): void {
  const m = pb.metal;
  m.lathe(x, z, [{ r: 0.16, y: g - 0.1 }, { r: 0.16, y: g + 0.35 }, { r: 0.07, y: g + 0.5 }, { r: 0.055, y: g + 2.3 }, { r: 0.1, y: g + 2.38 }, { r: 0.1, y: g + 2.45 }], 8);
  lantern(m, pb.glass, x, z, g + 2.45);
}

/** An ellipsoid turned by `angle` about the vertical (the ram's rounded body and head). */
function ellipsoid(b: MeshBuilder, c: V3, rx: number, ry: number, rz: number, angle: number, seg = 10): void {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const P = (th: number, ph: number): [V3, V3] => {
    const x = Math.cos(ph) * Math.cos(th);
    const y = Math.sin(ph);
    const z = Math.cos(ph) * Math.sin(th);
    const nl: V3 = [x / rx, y / ry, z / rz];
    const l = Math.hypot(...nl) || 1;
    return [
      [c[0] + x * rx * ca - z * rz * sa, c[1] + y * ry, c[2] + x * rx * sa + z * rz * ca],
      [(nl[0] * ca - nl[2] * sa) / l, nl[1] / l, (nl[0] * sa + nl[2] * ca) / l],
    ];
  };
  const rings = Math.max(4, Math.round(seg / 2));
  const uv = (t: number, ph: number): V2 => [t * 0.3, ph * 0.3];
  for (let j = 0; j < rings; j++) {
    const p0 = -Math.PI / 2 + (j / rings) * Math.PI;
    const p1 = -Math.PI / 2 + ((j + 1) / rings) * Math.PI;
    for (let i = 0; i < seg; i++) {
      const t0 = (i / seg) * Math.PI * 2;
      const t1 = ((i + 1) / seg) * Math.PI * 2;
      const [a, na] = P(t0, p0);
      const [bb, nb] = P(t1, p0);
      const [cc, nc] = P(t1, p1);
      const [d, nd] = P(t0, p1);
      // Outward at the quad's middle (the poles collapse one triangle each).
      const [, nm] = P((t0 + t1) / 2, (p0 + p1) / 2);
      if (j > 0) b.triangle(a, bb, cc, na, nb, nc, uv(t0, p0), uv(t1, p0), uv(t1, p1), nm);
      if (j < rings - 1) b.triangle(a, cc, d, na, nc, nd, uv(t0, p0), uv(t1, p1), uv(t0, p1), nm);
    }
  }
}

/** A ram-shaped tombstone (as displayed in the palace's courts) on a low round plinth. */
function ram(b: MeshBuilder, x: number, z: number, g: number, angle: number, s: number): void {
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  const at = (u: number, v: number): V2 => [x + u * c - v * sn, z + u * sn + v * c];
  const at3 = (u: number, y: number, v: number): V3 => {
    const [px, pz] = at(u, v);
    return [px, y, pz];
  };
  b.ground = g;
  b.lathe(x, z, [{ r: 0.8 * s, y: g - 0.2 }, { r: 0.8 * s, y: g + 0.16 }, { r: 0.72 * s, y: g + 0.2 }, { r: 0.0, y: g + 0.2 }], 16);
  const y0 = g + 0.2;
  // A slab under the hooves, each pair of legs carved as one block, the body, the raised head and curled horns.
  b.box(...at(0, 0), y0, y0 + 0.08, 1.05 * s, 0.38 * s, angle);
  for (const u of [-0.34, 0.34]) b.box(...at(u * s, 0), y0 + 0.08, y0 + 0.42 * s, 0.2 * s, 0.3 * s, angle);
  ellipsoid(b, at3(0, y0 + 0.58 * s, 0), 0.55 * s, 0.25 * s, 0.24 * s, angle);
  ellipsoid(b, at3(0.5 * s, y0 + 0.82 * s, 0), 0.2 * s, 0.16 * s, 0.14 * s, angle + 0.5, 8);
  for (const side of [-1, 1]) ellipsoid(b, at3(0.44 * s, y0 + 0.86 * s, side * 0.13 * s), 0.09 * s, 0.11 * s, 0.06 * s, angle, 8);
}

/** Clips a ring to the half-plane a*x + b*z + c >= 0. */
function clipRing(r: Ring, a: number, bz: number, c: number): Ring {
  const out: Ring = [];
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    const dp = a * p[0] + bz * p[1] + c;
    const dq = a * q[0] + bz * q[1] + c;
    if (dp >= 0) out.push(p);
    if (dp >= 0 !== dq >= 0) {
      const s = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s]);
    }
  }
  return out;
}

/**
 * The bathhouse: sunk into the ground, so its rooms show as ruins below a
 * walkway that runs round them, partly under a roof deck with low domes and
 * vent lanterns, arched rooms opening off the pit beneath it.
 */
function bathhouse(pb: PalaceBuilders, ring: Ring, terrain: Terrain, footprints: Footprint[]): void {
  const b = pb.stone;
  const pts = ring.flat();
  const gmin = terrain.minHeightUnder(pts);
  let gmax = -Infinity;
  for (let i = 0; i < pts.length; i += 2) gmax = Math.max(gmax, terrain.heightAt(pts[i], pts[i + 1]));
  const deck = gmax + 1.55;
  b.ground = gmin;
  const outer = ccw(offsetRing(ring, -0.6));
  const pit = ccw(offsetRing(ring, -3.0));
  b.prism(outer, gmin - SINK, deck);
  b.prism(pit.slice().reverse(), gmin - SINK, deck);
  b.cap(outer, deck, true, [pit]);
  // Coping and an iron railing round the pit.
  const m = pb.metal;
  for (const e of edgesOf(pit)) {
    const f = new Frame(e.mid, [-e.n[0], -e.n[1]]);
    frameBox(b, f, -e.len / 2 - 0.1, e.len / 2 + 0.1, -0.1, 0.14, deck - 0.1, deck + 0.12);
    const posts = Math.max(2, Math.round(e.len / 1.8));
    for (let i = 0; i <= posts; i++) {
      const [x, z] = [e.a[0] + e.t[0] * (e.len * i) / posts - e.n[0] * 0.25, e.a[1] + e.t[1] * (e.len * i) / posts - e.n[1] * 0.25];
      m.box(x, z, deck, deck + 1.0, 0.05, 0.05);
    }
    const rf = new Frame([e.mid[0] - e.n[0] * 0.25, e.mid[1] - e.n[1] * 0.25], e.n);
    frameBox(m, rf, -e.len / 2, e.len / 2, -0.03, 0.03, deck + 0.95, deck + 1.02);
    frameBox(m, rf, -e.len / 2, e.len / 2, -0.02, 0.02, deck + 0.45, deck + 0.5);
  }
  // Steps up from the lower court on the open (east) side.
  const east = edgeToward(ring, [1, 0.15]);
  const sf = new Frame(east.mid, east.n);
  const gs = terrain.heightAt(...sf.p(0, 1.5));
  const steps = Math.max(3, Math.ceil((deck - gs) / 0.25));
  for (let s = 0; s < steps; s++) {
    frameBox(b, sf, -1.2, 1.2, -0.6, 2.6 - (s * 3.0) / steps, gs - 0.3, gs + ((deck - gs) * (s + 1)) / steps);
  }
  footprints.push(footprintFromRing(outer));
  // The roof deck over the pit's south part, with domes and lanterns.
  const zs = pit.map((p) => p[1]);
  const zSplit = Math.min(...zs) + (Math.max(...zs) - Math.min(...zs)) * 0.55;
  const covered = clipRing(pit, 0, 1, -zSplit);
  if (covered.length >= 3) {
    const cr = ccw(covered);
    b.cap(cr, deck);
    b.cap(cr, deck - 0.35, false);
    // The deck's edge over the open pit: arched rooms beneath.
    const xs = cr.filter((p) => Math.abs(p[1] - zSplit) < 0.01).map((p) => p[0]);
    if (xs.length >= 2) {
      const x0 = Math.min(...xs);
      const x1 = Math.max(...xs);
      const from: V2 = [x1, zSplit];
      const to: V2 = [x0, zSplit];
      const len = x1 - x0;
      const count = Math.max(2, Math.floor(len / 3.4));
      const arches: Arch[] = [];
      for (let i = 0; i < count; i++) {
        const u0 = (len / count) * i + 0.55;
        const u1 = (len / count) * (i + 1) - 0.55;
        arches.push({ u0, u1, spring: deck - gmin + SINK - 1.9 - (u1 - u0) * 0.45, rise: (u1 - u0) * 0.5 });
      }
      b.archedWall(from, to, gmin - SINK, deck, deck, arches, [0, 0, -1]);
      for (const a of arches) {
        // Dark rooms behind each arch.
        const mid = x1 - (a.u0 + a.u1) / 2;
        const w = a.u1 - a.u0;
        const f = new Frame([mid, zSplit + 0.6], [0, -1]);
        pb.holes.face([f.q(-w / 2, gmin - 0.2, 0), f.q(w / 2, gmin - 0.2, 0), f.q(w / 2, gmin - SINK + a.spring + a.rise, 0), f.q(-w / 2, gmin - SINK + a.spring + a.rise, 0)], [0, 0, -1], [[0, 0], [1, 0], [1, 1], [0, 1]]);
        b.archPassage(from, to, [x1, zSplit + 0.6], [x0, zSplit + 0.6], gmin - SINK, a);
      }
    }
    const c = centroid(cr);
    const domes: V2[] = [[c[0] - 3.2, c[1] - 0.8], [c[0] + 2.6, c[1] - 1.4], [c[0] - 0.2, c[1] + 2.4]];
    for (const [x, z] of domes) {
      if (!inside([x, z], cr)) continue;
      const R = 1.45;
      b.lathe(x, z, [{ r: R, y: deck }, { r: R * 0.93, y: deck + 0.4 }, { r: R * 0.7, y: deck + 0.75 }, { r: R * 0.35, y: deck + 0.95 }, { r: 0.3, y: deck + 0.98 }], 20);
      // The vent lantern: a short drum with holes and a cone.
      b.lathe(x, z, [{ r: 0.3, y: deck + 0.98 }, { r: 0.3, y: deck + 1.3 }, { r: 0.4, y: deck + 1.33 }, { r: 0.05, y: deck + 1.62 }, { r: 0.0, y: deck + 1.66 }], 8);
    }
  }
  // Ruined walls of the open rooms, down in the pit.
  const open = clipRing(pit, 0, -1, zSplit);
  if (open.length >= 3) {
    const oc = centroid(open);
    const xs2 = open.map((p) => p[0]);
    const zs2 = open.map((p) => p[1]);
    const w = Math.max(...xs2) - Math.min(...xs2);
    const d = Math.max(...zs2) - Math.min(...zs2);
    const walls: [number, number, number, number][] = [
      [-0.45, -0.1, 0.1, -0.1],
      [0.05, 0.25, 0.45, 0.25],
      [-0.15, -0.45, -0.15, 0.05],
      [0.25, -0.35, 0.25, 0.1],
      [-0.4, 0.3, -0.05, 0.3],
    ];
    walls.forEach(([u0, v0, u1, v1], i) => {
      const a: V2 = [oc[0] + u0 * w, oc[1] + v0 * d];
      const c2: V2 = [oc[0] + u1 * w, oc[1] + v1 * d];
      if (!inside(a, open) || !inside(c2, open)) return;
      const len = Math.hypot(c2[0] - a[0], c2[1] - a[1]);
      const f = new Frame([(a[0] + c2[0]) / 2, (a[1] + c2[1]) / 2], [-(c2[1] - a[1]) / len, (c2[0] - a[0]) / len]);
      const gw = terrain.heightAt(...f.at);
      const h = 0.8 + hash(i * 3.3) * 1.1;
      frameBox(b, f, -len / 2, len / 2, -0.3, 0.3, gw - 0.3, gw + h, true);
      if (i % 2 === 0) b.lathe(f.at[0] + 1.2, f.at[1], [{ r: 0.75, y: gw - 0.1 }, { r: 0.75, y: gw + 0.45 }, { r: 0.55, y: gw + 0.45 }, { r: 0.55, y: gw + 0.1 }], 14);
    });
  }
}

/** The Keygubad mosque's remains: broken walls, a stepped fragment of masonry, two columns. */
function keygubad(pb: PalaceBuilders, ring: Ring, terrain: Terrain, footprints: Footprint[]): void {
  const b = pb.stone;
  const g = terrain.minHeightUnder(ring.flat());
  b.ground = g;
  const inner = offsetRing(ring, -0.7);
  edgesOf(ring).forEach((e, k) => {
    const ia = inner[k];
    const ib = inner[(k + 1) % inner.length];
    const pieces = Math.max(2, Math.round(e.len / 2.2));
    for (let i = 0; i < pieces; i++) {
      if (hash(k * 5 + i * 1.7) < 0.22) continue; // where the wall has fallen
      const f0 = i / pieces;
      const f1 = (i + 1) / pieces;
      const h = 0.4 + hash(k * 11 + i * 3) * 0.9;
      const lerp = (p: V2, q: V2, f: number): V2 => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
      const piece = ccw([lerp(e.a, e.b, f0), lerp(e.a, e.b, f1), lerp(ia, ib, f1), lerp(ia, ib, f0)]);
      b.prism(piece, g - SINK, g + h);
      b.cap(piece, g + h);
    }
  });
  // The stepped fragment at the short west end.
  const edges = edgesOf(ring);
  const short = edges.filter((e) => e.len < 8).sort((p, q) => p.mid[0] - q.mid[0])[0] ?? edges[0];
  const f = new Frame(short.mid, short.n);
  for (let s = 0; s < 5; s++) {
    const w = 3.4 - s * 0.62;
    frameBox(b, f, -w / 2, w / 2, -1.6, 0, g - SINK, g + 0.7 * (s + 1), true);
  }
  footprints.push(footprintFromRing(ccw([f.p(-1.7, 0), f.p(1.7, 0), f.p(1.7, -1.6), f.p(-1.7, -1.6)])));
  // Two columns where the dome stood.
  const c = centroid(ring);
  const long = edges.reduce((x, y) => (y.len > x.len ? y : x));
  for (const s of [-0.18, 0.18]) {
    const x = c[0] + long.t[0] * long.len * s;
    const z = c[1] + long.t[1] * long.len * s;
    const a = Math.atan2(long.t[1], long.t[0]);
    b.box(x, z, g - 0.2, g + 0.4, 0.95, 0.95, a);
    b.lathe(x, z, [{ r: 0.33, y: g + 0.4 }, { r: 0.29, y: g + 3.4 }], 16);
    b.box(x, z, g + 3.4, g + 3.85, 0.9, 0.9, a);
  }
}

/** The city's crowns came out about 15% larger after the tree rework; this keeps the palace's trees at their earlier size. */
const CROWN_REWORK = 0.87;

/** Instanced trees from the city's crowns (cypresses, olives, a plane tree) standing at the palace. */
function palaceTrees(trees: [number, number, TreeSpecies, number][], terrain: Terrain): Object3D[] {
  const out: Object3D[] = [];
  const m = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const pos = new Vector3();
  const scale = new Vector3();
  const color = new Color();
  for (const sp of TREE_SPECIES) {
    const list = trees.filter((t) => t[2] === sp);
    if (!list.length) continue;
    const k = TREE_SPECIES.indexOf(sp);
    const leaves = new InstancedMesh(leafGeometry(CROWNS[sp], 211 + k), leafMaterial(), list.length);
    const wood = new InstancedMesh(woodGeometry(CROWNS[sp], 231 + k), woodMaterial(), list.length);
    list.forEach(([x, z, , s], i) => {
      const r = hash(x * 1.3 + z * 7.1);
      q.setFromAxisAngle(up, r * Math.PI * 2);
      // Tall cypresses grow up, not out.
      const w = (sp === 'cypress' ? Math.min(s, 1 + (s - 1) * 0.3) : s) * CROWN_REWORK;
      m.compose(pos.set(x, terrain.heightAt(x, z) - 0.15, z), q, scale.set(w, s * CROWN_REWORK * (0.95 + 0.1 * r), w));
      leaves.setMatrixAt(i, m);
      wood.setMatrixAt(i, m);
      color.setRGB(0.9 + 0.2 * r, 0.92 + 0.16 * ((r * 3.7) % 1), 0.88 + 0.16 * ((r * 5.3) % 1));
      leaves.setColorAt(i, color);
      wood.setColorAt(i, color);
    });
    for (const mesh of [leaves, wood]) {
      mesh.computeBoundingSphere();
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = `palace-trees-${sp}${mesh === leaves ? '-leaves' : ''}`;
      out.push(mesh);
    }
  }
  return out;
}

export function buildGrounds(
  pb: PalaceBuilders,
  data: LandmarkData['palace'],
  rings: Map<string, Ring>,
  terrain: Terrain,
  footprints: Footprint[],
): Object3D[] {
  const objects: Object3D[] = [];
  const raw = ccw(toV2(data.enclosure));
  const encl = simplify(raw);
  const court = rings.get('arcade');
  const nearCourt = (e: Edge) => !!court && court.some((p) => Math.abs(project(e, p).d) < 0.6 && project(e, p).u > -0.5 && project(e, p).u < e.len + 0.5);

  // Openings: the mapped crossings; the lower court's north gate; Murad's Gate (the easternmost crossing).
  const mapped = data.enclosureOpenings.map((o) => ({ at: pointAt(raw, o.s), width: Math.max(o.width, 2.6) }));
  const murad = mapped.reduce<{ at: V2; width: number } | undefined>((best, o) => (!best || o.at[0] > best.at[0] ? o : best), undefined);
  const MURAD_W = 5.8;
  const GATE_W = 4.4;
  const openings: Opening[] = mapped.filter((o) => o !== murad).map((o) => ({ at: o.at, width: o.width, kind: 'arch' }));
  if (murad) openings.push({ at: murad.at, width: MURAD_W, kind: 'gap' });
  const northEdge = edgesOf(encl).filter((e) => e.n[1] < -0.8).sort((p, q) => Math.abs(project(p, NORTH_GATE).d) - Math.abs(project(q, NORTH_GATE).d))[0];
  let northGate: { at: V2; e: Edge } | undefined;
  if (northEdge) {
    const { u } = project(northEdge, NORTH_GATE);
    northGate = { at: [northEdge.a[0] + northEdge.t[0] * u, northEdge.a[1] + northEdge.t[1] * u], e: northEdge };
    openings.push({ at: northGate.at, width: GATE_W, kind: 'gap' });
  }
  // Where the Bayil stones' arcade leans on the wall, the wall is only a little taller than the arcade.
  // (Edges are compared by their first vertex: every edgesOf() call makes new edge objects.)
  const southEast = edgeToward(encl, [0.48, 0.88]);
  // The east wall (Murad's Gate) is the edge just before it.
  const E = edgesOf(encl);
  const eastEdge = E[(encl.indexOf(southEast.a) + E.length - 1) % E.length];
  const arcadeEdges = new Set<V2>([southEast.a, eastEdge.a]);
  // The gallery's floor and roof line, from the ground at the corner between them.
  const arcadeG = terrain.minHeightUnder([...southEast.a, ...southEast.b, ...eastEdge.a]);
  const arcadeFloor = arcadeG + 0.35;
  const arcadeTop = arcadeFloor + 3.2;
  compoundWall(pb, terrain, encl, openings, (e) => (nearCourt(e) ? 5.45 : WALL_H), footprints, (e) => (arcadeEdges.has(e.a) ? arcadeTop + 0.05 : undefined));

  // Murad's Gate (1585): a tall portal with a muqarnas half-dome, its back a wedge of masonry.
  if (murad) {
    const e = edgesOf(encl).find((x) => Math.abs(project(x, murad.at).d) < 2 && project(x, murad.at).u > 0 && project(x, murad.at).u < x.len)!;
    const { u } = project(e, murad.at);
    const at: V2 = [e.a[0] + e.t[0] * u, e.a[1] + e.t[1] * u];
    const g = terrain.heightAt(at[0], at[1]);
    const f = new Frame(at, e.n);
    const H = 10.4;
    pishtaq(pb.stone, pb.holes, pb.wood, at, e.n, g, { width: MURAD_W, height: H, depth: 1.5, nicheDepth: 1.5, niche: 0.54, tiers: 4, conch: true, through: true, rosettes: true, backDepth: 0 });
    gateBlock(pb.stone, f, MURAD_W, g, g + H, g + WALL_H - 0.4, WALL_T + 2.6, { w: 2.5, spring: 2.6, rise: 1.45 }, footprints);
    // Two steps at the threshold.
    frameBox(pb.stone, f, -1.6, 1.6, 0, 2.1, g - 0.3, g + 0.16);
    frameBox(pb.stone, f, -1.6, 1.6, 0, 1.6, g - 0.3, g + 0.32);
  }

  // The lower court's gate off the lane: a framed pointed doorway with wooden doors standing open, lamps either side.
  if (northGate) {
    const e = northGate.e;
    const g = terrain.heightAt(northGate.at[0], northGate.at[1]);
    const f = new Frame(northGate.at, e.n);
    const H = 6.9;
    const niche = 0.5;
    pishtaq(pb.stone, pb.holes, pb.wood, northGate.at, e.n, g, { width: GATE_W, height: H, depth: 0.45, nicheDepth: 0.45, niche, tiers: 0, through: true, backDepth: 0 });
    const nw = GATE_W * niche;
    const rise = nw * 0.66;
    const spring = H * 0.8 - rise;
    gateBlock(pb.stone, f, GATE_W, g, g + H, g + H, WALL_T + 0.25, { w: nw, spring, rise }, footprints);
    // The dark wooden doors, shut (the court is entered by the lane's other gate), seen from both sides.
    door(pb.wood, new Frame(f.p(0, -0.3), e.n), nw - 0.04, g, spring + rise * 0.93);
    door(pb.wood, new Frame(f.p(0, -0.36), [-e.n[0], -e.n[1]]), nw - 0.04, g, spring + rise * 0.93);
    footprints.push(footprintFromRing(ccw([f.p(-nw / 2, -0.2), f.p(nw / 2, -0.2), f.p(nw / 2, -0.46), f.p(-nw / 2, -0.46)])));
    for (const s of [-1, 1]) {
      const [x, z] = f.p(s * (GATE_W / 2 + 0.9), 1.1);
      lampPost(pb, x, z, terrain.heightAt(x, z));
    }
  }

  // Lanterns along the walls' outer faces (closer along the lane by the lower court), a few inside.
  for (const e of edgesOf(encl)) {
    if (e.len < 5) continue;
    const spacing = e.a === northEdge?.a ? 5.2 : 8.5;
    const count = Math.floor(e.len / spacing);
    for (let i = 0; i < count; i++) {
      const u = (e.len / count) * (i + 0.5);
      const at: V2 = [e.a[0] + e.t[0] * u, e.a[1] + e.t[1] * u];
      if (openings.some((o) => Math.hypot(o.at[0] - at[0], o.at[1] - at[1]) < o.width / 2 + 1.4)) continue;
      const g = terrain.heightAt(at[0], at[1]);
      wallLantern(pb.metal, pb.glass, new Frame(at, e.n), 0, g + 2.75);
      if (!nearCourt(e) && !arcadeEdges.has(e.a) && i % 2 === 1) {
        const ia: V2 = [at[0] - e.n[0] * WALL_T, at[1] - e.n[1] * WALL_T];
        wallLantern(pb.metal, pb.glass, new Frame(ia, [-e.n[0], -e.n[1]]), 0, terrain.heightAt(ia[0], ia[1]) + 2.75);
      }
    }
  }

  // The Bayil stones' arcade in the middle court: round-headed arches on square piers along the south-east
  // and east walls, carved friezes from the sunken Bayil castle set along its back wall.
  {
    const depth = 1.9;
    const off = ccw(offsetRing(encl, -(WALL_T + depth)));
    const inn = ccw(offsetRing(encl, -WALL_T));
    const idx = (e: Edge) => encl.indexOf(e.a);
    const k1 = idx(southEast);
    const k2 = idx(eastEdge);
    // The corner between them is the vertex they share.
    if (k1 >= 0 && k2 >= 0 && (k2 + 1) % encl.length === k1) {
      const corner = k1; // vertex index shared by the east edge's end and the south-east edge's start
      const g = arcadeG;
      const floor = arcadeFloor;
      const top = arcadeTop;
      // South-east run: from the corner to near the edge's far end.
      const seLen = southEast.len - 1.2;
      const fA = off[corner];
      const tA: V2 = [off[corner][0] + southEast.t[0] * seLen, off[corner][1] + southEast.t[1] * seLen];
      // East run: from past Murad's Gate to the corner.
      const mu = murad ? project(eastEdge, murad.at).u + MURAD_W / 2 + 0.9 : eastEdge.len * 0.5;
      const eStart: V2 = [off[k2][0] + eastEdge.t[0] * mu, off[k2][1] + eastEdge.t[1] * mu];
      const runs: [V2, V2, Edge][] = [[fA, tA, southEast], [eStart, off[corner], eastEdge]];
      const lRing: V2[] = [];
      for (const [from, to, e] of runs) {
        const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
        if (len < 3) continue;
        const n: V2 = [-e.n[0], -e.n[1]];
        const bays = Math.max(2, Math.round(len / 2.45));
        arcade(pb.stone, from, to, n, floor, { bays, spring: 1.75, rise: (len / bays - 0.55) / 2, top, depth, pier: 0.55, back: false, frames: false, roof: false, square: true });
        // Friezes and slabs on the back wall, a few fragments on the floor.
        for (let i = 0; i < bays; i++) {
          const u = (len / bays) * (i + 0.5);
          const t: V2 = [(to[0] - from[0]) / len, (to[1] - from[1]) / len];
          const onWall: V2 = [from[0] + t[0] * u - n[0] * depth, from[1] + t[1] * u - n[1] * depth];
          const f = new Frame(onWall, n);
          const w = 0.7 + hash(i * 2.1 + len) * 0.6;
          const h = 0.6 + hash(i * 4.7 + len) * 0.5;
          frameBox(pb.stone, f, -w / 2, w / 2, 0, 0.13, floor + 0.75, floor + 0.75 + h);
          if (hash(i * 9.1) > 0.5) frameBox(pb.stone, f, -0.5, 0.3, 0.1, 0.55, floor, floor + 0.3, true);
        }
        const fp: V2[] = [from, to, [to[0] - n[0] * depth, to[1] - n[1] * depth], [from[0] - n[0] * depth, from[1] - n[1] * depth]];
        footprints.push(footprintFromRing(ccw(fp)));
      }
      // One roof and ceiling over the L (front line, then back along the wall's inner face).
      lRing.push(eStart, off[corner], tA, [inn[corner][0] + southEast.t[0] * seLen, inn[corner][1] + southEast.t[1] * seLen], inn[corner], [inn[k2][0] + eastEdge.t[0] * mu, inn[k2][1] + eastEdge.t[1] * mu]);
      const L = ccw(lRing);
      const sb = pb.stone;
      sb.ground = g;
      sb.prism(L, g - SINK, floor);
      sb.cap(L, floor);
      sb.cap(L, top);
      sb.cap(L, floor + 1.75 + 1.0 + 0.25, false);
      // Ram-shaped tombstones on the gravel in front.
      for (let i = 0; i < 4; i++) {
        const u = 3 + i * 5.2;
        if (u > seLen - 2) break;
        const p: V2 = [fA[0] + southEast.t[0] * u - southEast.n[0] * 3.2, fA[1] + southEast.t[1] * u - southEast.n[1] * 3.2];
        ram(pb.stone, p[0], p[1], terrain.heightAt(p[0], p[1]), Math.atan2(southEast.t[1], southEast.t[0]) + (i % 2 ? Math.PI : 0) + (hash(i) - 0.5) * 0.6, 0.85 + hash(i * 3) * 0.3);
        footprints.push(footprintFromRing(ccw(Array.from({ length: 6 }, (_, k): V2 => [p[0] + Math.cos((k * Math.PI) / 3) * 0.8, p[1] + Math.sin((k * Math.PI) / 3) * 0.8]))));
      }
    }
  }

  const bath = rings.get('bathhouse');
  if (bath) bathhouse(pb, bath, terrain, footprints);
  const kg = rings.get('keygubad');
  if (kg) keygubad(pb, kg, terrain, footprints);

  // The palace garden's round pool, with a stone rim, in the middle of four lawn beds.
  const palace = rings.get('palace');
  const drape = new DrapeBuilder(terrain, DRAPE_LIFT + 0.02, true);
  const lawn = new Color(0x7d9568);
  const gravel = new Color(0xd6cbb6);
  const bed = (r: Ring, color: Color, kind: number) => {
    drape.setColor(color);
    drape.setSurface(kind);
    const c = ccw(r);
    for (let i = 1; i + 1 < c.length; i++) drape.triangle(c[0][0], c[0][1], c[i][0], c[i][1], c[i + 1][0], c[i + 1][1]);
  };
  if (palace) {
    const xs = palace.map((p) => p[0]);
    const minX = Math.min(...xs);
    const minZ = Math.min(...palace.map((p) => p[1]));
    // The garden is the notch west of the palace's main block, north of its west wing.
    const pool: V2 = [minX + 4.95, minZ + 10.4];
    const g = terrain.heightAt(pool[0], pool[1]);
    pb.stone.ground = g;
    pb.stone.lathe(pool[0], pool[1], [{ r: 2.65, y: g - 0.3 }, { r: 2.65, y: g + 0.4 }, { r: 2.6, y: g + 0.45 }, { r: 2.3, y: g + 0.45 }, { r: 2.25, y: g + 0.4 }, { r: 2.25, y: g + 0.15 }], 36);
    const water = new MeshBuilder();
    water.floodlit = false;
    water.lathe(pool[0], pool[1], [{ r: 2.26, y: g + 0.2 }, { r: 0.0, y: g + 0.2 }], 36);
    const wm = new MeshStandardMaterial({ color: 0x2c4a4f, roughness: 0.06, metalness: 0.1 });
    const wmesh = new Mesh(water.build(), wm);
    wmesh.receiveShadow = true;
    wmesh.name = 'palace-pool';
    objects.push(wmesh);
    footprints.push(footprintFromRing(Array.from({ length: 12 }, (_, k): V2 => [pool[0] + Math.cos((k * Math.PI) / 6) * 2.65, pool[1] + Math.sin((k * Math.PI) / 6) * 2.65])));
    // Four beds round the pool, paths between them.
    const [px, pz] = pool;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const x0 = px + sx * 0.75;
      const x1 = px + sx * 4.1;
      const z0 = pz + sz * 0.75;
      const z1 = pz + sz * 4.2;
      bed([[Math.min(x0, x1), Math.min(z0, z1)], [Math.max(x0, x1), Math.min(z0, z1)], [Math.max(x0, x1), Math.max(z0, z1)], [Math.min(x0, x1), Math.max(z0, z1)]], lawn, GROUND_KIND.grass);
    }
  }
  // Gravel in front of the Bayil stones' arcade.
  {
    const a = southEast;
    const r: Ring = [
      [a.a[0] - a.n[0] * 2.9, a.a[1] - a.n[1] * 2.9],
      [a.b[0] - a.n[0] * 2.9 - a.t[0] * 1.2, a.b[1] - a.n[1] * 2.9 - a.t[1] * 1.2],
      [a.b[0] - a.n[0] * 7.6 - a.t[0] * 1.2, a.b[1] - a.n[1] * 7.6 - a.t[1] * 1.2],
      [a.a[0] - a.n[0] * 7.6 - a.t[0] * 4.5, a.a[1] - a.n[1] * 7.6 - a.t[1] * 4.5],
    ];
    bed(r, gravel, GROUND_KIND.land);
  }
  if (drape.positions.length) {
    const m = surfaceMaterial();
    addGroundDetail(m);
    addLampLight(m);
    objects.push(surfaceMesh(drape.build(), m, LAYER.roads + 1, 'palace-beds'));
  }

  // Cypresses and a few broadleaf trees, after photos of the courts and the garden.
  const trees: [number, number, TreeSpecies, number][] = [];
  const mosque = rings.get('shahMosque');
  if (mosque) {
    // The two tall cypresses north of the mosque, seen beside the minaret from the lane.
    const xs = mosque.map((p) => p[0]);
    const z0 = Math.min(...mosque.map((p) => p[1]));
    const x1 = Math.max(...xs);
    trees.push([x1 - 4.2, z0 - 14.6, 'cypress', 1.95], [x1 - 1.9, z0 - 13.3, 'cypress', 1.8]);
    trees.push([Math.min(...xs) - 5.6, z0 + 4.2, 'olive', 1.1]);
  }
  if (palace) {
    const minX = Math.min(...palace.map((p) => p[0]));
    const minZ = Math.min(...palace.map((p) => p[1]));
    trees.push([minX + 7.6, minZ + 7.6, 'olive', 0.9], [minX + 7.6, minZ + 13.2, 'olive', 0.95]);
    const maxX = Math.max(...palace.map((p) => p[0]));
    const maxZ = Math.max(...palace.map((p) => p[1]));
    trees.push([maxX - 0.2, maxZ + 1.6, 'broadleaf', 1.15]);
  }
  const yahya = rings.get('seyidYahya');
  if (yahya) {
    const c = centroid(yahya);
    trees.push([c[0] - 7.0, c[1] + 1.8, 'cypress', 1.55], [c[0] - 11.4, c[1] + 3.0, 'cypress', 1.4]);
  }
  objects.push(...palaceTrees(trees, terrain));
  return objects;
}
