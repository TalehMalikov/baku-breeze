import { BoxGeometry, Color, CylinderGeometry, Group, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, Vector3, type BufferGeometry, type Material, type MeshStandardMaterial } from 'three';
import { addLampLight, addLandmarkLamps } from '../../render/lampLight';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import { addDrapeCut } from '../drape';
import { at, merge, part } from '../propKit';
import type { Terrain } from '../terrain';
import { balusterGeometry, Balustrades } from './balustrade';
import { litPartsMaterial } from './highlandMaterials';
import { nearOnly } from './nearOnly';
import { MeshBuilder, ringArea, type V2, type V3 } from './meshBuilder';
import { stoneMaterial } from './stone';

/**
 * Highland Park's grand staircase and the terrace above it. Pale limestone
 * flights climb the hill from Gulustan Street to the park between stepped
 * parapets, a light under the nosing of every step after dark; tall lamp posts
 * with five white globes stand on pedestals at the landings. Beside the top, a
 * curved balcony on corbels projects from a retaining wall carved with a
 * cartouche, twin curved stairs with balustrades climbing either side of it
 * from a paved court to the terrace above.
 *
 * The staircase follows OpenStreetMap's steps (way 220886585) from bottom to
 * top; the balcony and its stairs stand where the mapped curved steps are
 * (ways 626033791 and 626033792). Flights and landings are fitted to the
 * terrain so the stairs sit on the hillside along their whole length.
 */

const BOTTOM: V2 = [-627.4, 841.9];
const TOP: V2 = [-599.6, 943.8];
const WIDTH = 12; // between the parapets
const PARAPET = 0.6; // thickness
const RISER = 0.15;
const TREAD = 0.4;
const MIN_STEPS = 10;
const MAX_STEPS = 18;
const MIN_LANDING = 3.2;
const MAX_LANDING = 12;
const PARAPET_H = 0.9;

/** The retaining wall's middle, under the balcony; the wall faces the path to the east. */
const BASTION: V2 = [-611.5, 961];
const BASTION_RISE = 3.8;

/** Somewhere to stand: the height there (given the ground's), or null outside. */
export interface Surface {
  box: { x0: number; z0: number; x1: number; z1: number };
  at(x: number, z: number, ground: number): number | null;
}

interface Segment {
  kind: 'flight' | 'landing';
  u0: number;
  u1: number;
  h0: number;
  h1: number;
  steps: number;
}

export interface Lamp {
  x: number;
  y: number;
  z: number;
}

export interface HighlandStairs {
  group: Group;
  surfaces: Surface[];
  /** Where trees, benches and lamps from the map must not stand (convex rings). */
  clear: V2[][];
}

/** How a pad's edge is walled: not at all, only where the ground outside is higher, or all along. */
export type EdgeMode = 'skip' | 'retain' | 'full';

export function createHighlandStairs(terrain: Terrain, limestone: Material): HighlandStairs {
  const group = new Group();
  group.name = 'highland-stairs';
  const len = Math.hypot(TOP[0] - BOTTOM[0], TOP[1] - BOTTOM[1]);
  const f: V2 = [(TOP[0] - BOTTOM[0]) / len, (TOP[1] - BOTTOM[1]) / len];
  const g: V2 = [f[1], -f[0]];
  const P = (u: number, v: number): V2 => [BOTTOM[0] + f[0] * u + g[0] * v, BOTTOM[1] + f[1] * u + g[1] * v];
  const half = WIDTH / 2 + PARAPET;
  const ground = (u: number, v: number) => terrain.heightAt(...P(u, v));
  // The ground across the stairs at u, on average: the hill falls away to the
  // east across them too, so they are dug in on the west side and stand proud
  // of it on the east, the parapets retaining and rising to match.
  const across = (u: number) => {
    let h = 0;
    let n = 0;
    for (let v = -half; v <= half + 1e-6; v += half / 4, n++) h += ground(u, v);
    return h / n;
  };
  const maxOver = (u0: number, u1: number) => {
    let h = -Infinity;
    for (let u = u0; u <= u1 + 1e-6; u += 0.5) h = Math.max(h, across(u));
    return h;
  };

  // Fit flights and landings to the hillside: a flight climbs until the next
  // landing's length of ground lies below it; the landing runs on until the
  // ground catches up with it.
  const segs: Segment[] = [];
  {
    let u = 0;
    let h = across(0);
    for (let guard = 0; guard < 40 && u < len - 0.5; guard++) {
      let k = 0;
      do k++;
      while (k < MAX_STEPS && (k < MIN_STEPS || maxOver(u + k * TREAD, u + k * TREAD + MIN_LANDING) > h + k * RISER - 0.02));
      segs.push({ kind: 'flight', u0: u, u1: u + k * TREAD, h0: h, h1: h + k * RISER, steps: k });
      u += k * TREAD;
      h += k * RISER;
      let l = MIN_LANDING;
      while (u + l < len && l < MAX_LANDING && across(u + l + 0.5) <= h - 0.02) l += 0.5;
      const last = u + l >= len - 0.5;
      if (last) l = Math.max(l, len - u + 0.8);
      segs.push({ kind: 'landing', u0: u, u1: u + l, h0: h, h1: h, steps: 0 });
      u += l;
      if (last) break;
    }
  }
  const uEnd = segs[segs.length - 1].u1;
  const hTop = segs[segs.length - 1].h1;
  /** Stair surface height at u (null past either end). */
  const surfaceAt = (u: number): number | null => {
    if (u < 0 || u > uEnd) return null;
    for (const s of segs) {
      if (u > s.u1) continue;
      if (s.kind === 'landing') return s.h0;
      return s.h0 + Math.min(s.steps, Math.floor((u - s.u0) / TREAD) + 1) * RISER;
    }
    return hTop;
  };

  const steps = new MeshBuilder();
  const walls = new MeshBuilder();
  const rails = new Balustrades(walls);
  const lamps: Lamp[] = [];
  const n3 = (v: V2): V3 => [v[0], 0, v[1]];
  const back = n3([-f[0], -f[1]]);
  const up: V3 = [0, 1, 0];
  let lowest = Infinity;
  for (let u = 0; u <= uEnd; u += 2) for (const v of [-half, 0, half]) lowest = Math.min(lowest, ground(u, v));
  steps.ground = lowest;
  walls.ground = lowest;
  // The ground's drapes leave the stairs bare; they draw their own sides.
  addDrapeCut([P(0, -half), P(uEnd, -half), P(uEnd, half), P(0, half)].flat());

  /**
   * The stairs' end at u, where the ground outside is higher or lower than
   * the step there (y): a face up to the ground, or down to it under the step.
   * `dir` is 1 at the foot (the stairs beyond, +u) and -1 at the top.
   */
  const endFace = (u: number, y: number, dir: number) => {
    const pieces = 8;
    for (let i = 0; i < pieces; i++) {
      const va = -WIDTH / 2 + (WIDTH * i) / pieces;
      const vb = va + WIDTH / pieces;
      const a = P(u, va);
      const b = P(u, vb);
      const ga = ground(u - dir * 0.3, va) + 0.02;
      const gb = ground(u - dir * 0.3, vb) + 0.02;
      if (Math.max(ga, gb) > y) {
        walls.face([[a[0], y, a[1]], [b[0], y, b[1]], [b[0], Math.max(gb, y), b[1]], [a[0], Math.max(ga, y), a[1]]], n3([f[0] * dir, f[1] * dir]), [[va, y], [vb, y], [vb, gb], [va, ga]]);
      }
      if (dir < 0 && Math.min(ga, gb) < y) {
        walls.face([[a[0], Math.min(ga, y) - 0.4, a[1]], [b[0], Math.min(gb, y) - 0.4, b[1]], [b[0], y, b[1]], [a[0], y, a[1]]], n3(f), [[va, ga], [vb, gb], [vb, y], [va, y]]);
      }
    }
  };
  // Treads (uv.y: meters to the riser at their far edge) and risers (uv.y: meters above the step below).
  const tread = (u0: number, u1: number, y: number) => {
    const a = P(u0, -WIDTH / 2);
    const b = P(u0, WIDTH / 2);
    const c = P(u1, WIDTH / 2);
    const d = P(u1, -WIDTH / 2);
    steps.tag = [0, 2, 0, 0];
    steps.face([[a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]], [d[0], y, d[1]]], up, [[0, u1 - u0], [WIDTH, u1 - u0], [WIDTH, 0], [0, 0]]);
  };
  const riser = (u: number, y0: number, y1: number) => {
    const a = P(u, -WIDTH / 2);
    const b = P(u, WIDTH / 2);
    const yb = y1 - RISER;
    steps.tag = [0, 1, 0, 0];
    steps.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], back, [[0, y0 - yb], [WIDTH, y0 - yb], [WIDTH, RISER], [0, RISER]]);
  };
  segs.forEach((s, k) => {
    if (s.kind === 'landing') {
      // A flight's last step is the front of the landing above it.
      tread(k > 0 ? s.u0 - TREAD : s.u0, s.u1, s.h0);
      return;
    }
    for (let i = 0; i < s.steps; i++) {
      const y0 = i === 0 && k === 0 ? lowest - 0.3 : s.h0 + i * RISER;
      const y1 = s.h0 + (i + 1) * RISER;
      const u = s.u0 + i * TREAD;
      riser(u, y0, y1);
      if (i + 1 < s.steps) tread(u, u + TREAD, y1);
    }
    // At the foot, where the street beside is higher than the first step, a face down to it.
    if (k === 0) endFace(0, s.h0 + RISER, 1);
  });
  steps.tag = null;

  // Parapets: a stone wall each side, its top following the flights, level
  // along the landings, pedestals where flights begin and end.
  const parapetTop = (u: number): number => {
    for (const s of segs) {
      if (u > s.u1 + 1e-6) continue;
      if (s.kind === 'landing') return s.h0 + PARAPET_H;
      // Along a flight, a straight line from its first step's nosing to its last.
      const t = Math.min(Math.max((u - s.u0 - TREAD) / Math.max(s.u1 - s.u0 - TREAD, 0.1), 0), 1);
      return s.h0 + RISER + (s.h1 - s.h0 - RISER) * t + PARAPET_H;
    }
    return hTop + PARAPET_H;
  };
  const angle = Math.atan2(f[1], f[0]);
  for (const side of [-1, 1]) {
    const vi = side * (WIDTH / 2);
    const vo = side * half;
    const vm = side * (WIDTH / 2 + PARAPET / 2);
    const inward = n3([-g[0] * side, -g[1] * side]);
    const outward: V3 = [-inward[0], 0, -inward[2]];
    // Breakpoints along u: every step edge on flights, every 2 m on landings.
    const us: number[] = [0];
    for (const s of segs) {
      if (s.kind === 'flight') for (let i = 1; i <= s.steps; i++) us.push(s.u0 + i * TREAD);
      else for (let u = s.u0 + 2; u < s.u1 - 0.3; u += 2) us.push(u);
      us.push(s.u1);
    }
    const uniq = [...new Set(us.map((u) => Math.round(u * 1000) / 1000))].sort((a, b) => a - b);
    for (let i = 0; i + 1 < uniq.length; i++) {
      const u0 = uniq[i];
      const u1 = uniq[i + 1];
      if (u1 - u0 < 1e-3) continue;
      const g0 = ground(u0, vo);
      const g1 = ground(u1, vo);
      // Where the hill beside is higher, the parapet retains it.
      const t0 = Math.max(parapetTop(u0 + 1e-4), g0 + 0.15);
      const t1 = Math.max(parapetTop(u1 - 1e-4), g1 + 0.15);
      const s0 = surfaceAt((u0 + u1) / 2) ?? hTop;
      const a = P(u0, vi);
      const b = P(u1, vi);
      walls.face([[a[0], s0 - 0.02, a[1]], [b[0], s0 - 0.02, b[1]], [b[0], t1, b[1]], [a[0], t0, a[1]]], inward, [[u0, s0], [u1, s0], [u1, t1], [u0, t0]]);
      const c = P(u0, vo);
      const d = P(u1, vo);
      walls.face([[c[0], g0 - 0.4, c[1]], [d[0], g1 - 0.4, d[1]], [d[0], t1, d[1]], [c[0], t0, c[1]]], outward, [[u0, g0], [u1, g1], [u1, t1], [u0, t0]]);
      // Coping: a slab a little proud of both faces.
      const ci = P(u0, vi - side * 0.05);
      const cj = P(u1, vi - side * 0.05);
      const co = P(u0, vo + side * 0.05);
      const cp = P(u1, vo + side * 0.05);
      walls.face([[ci[0], t0 + 0.09, ci[1]], [cj[0], t1 + 0.09, cj[1]], [cp[0], t1 + 0.09, cp[1]], [co[0], t0 + 0.09, co[1]]], up, [[u0, 0], [u1, 0], [u1, 0.7], [u0, 0.7]]);
      walls.face([[ci[0], t0, ci[1]], [cj[0], t1, cj[1]], [cj[0], t1 + 0.09, cj[1]], [ci[0], t0 + 0.09, ci[1]]], inward, [[u0, t0], [u1, t1], [u1, t1 + 0.09], [u0, t0 + 0.09]]);
      walls.face([[co[0], t0, co[1]], [cp[0], t1, cp[1]], [cp[0], t1 + 0.09, cp[1]], [co[0], t0 + 0.09, co[1]]], outward, [[u0, t0], [u1, t1], [u1, t1 + 0.09], [u0, t0 + 0.09]]);
    }
    // Pedestals at each flight's foot and head; lamps on the first, on every other head and at the top.
    let flight = 0;
    segs.forEach((s, k) => {
      if (s.kind !== 'flight') return;
      const top = k + 2 >= segs.length;
      for (const [u, lamp] of [
        [s.u0 + 0.45, flight === 0],
        [s.u1 + 0.45, flight % 2 === 1 || top],
      ] as [number, boolean][]) {
        const p = P(u, vm + side * 0.15);
        const y0 = ground(u, vo) - 0.4;
        const ped = Math.max(parapetTop(u - 0.5), parapetTop(u + 0.5), ground(u - 0.5, vo) + 0.15, ground(u + 0.5, vo) + 0.15) + 0.35;
        walls.box(p[0], p[1], y0, ped, 1.0, 1.0, angle);
        walls.box(p[0], p[1], ped, ped + 0.12, 1.14, 1.14, angle);
        if (lamp) lamps.push({ x: p[0], y: ped + 0.12, z: p[1] });
      }
      flight++;
    });
    // A pier closes each parapet at the top.
    const e = P(uEnd - 0.5, vm + side * 0.15);
    const et = Math.max(hTop + PARAPET_H, ground(uEnd, vo) + 0.15) + 0.35;
    walls.box(e[0], e[1], ground(uEnd, vo) - 0.4, et, 1.0, 1.0, angle);
    walls.box(e[0], e[1], et, et + 0.12, 1.14, 1.14, angle);
  }
  // The top edge: a face up or down to the ground beyond.
  endFace(uEnd, hTop, -1);

  const terrace = createBastion(terrain, walls, steps, rails, lamps);

  const lampMesh = new InstancedMesh(lampPost(), litPartsMaterial('highland-lamps', { roughness: 0.45, metalness: 0.1 }), lamps.length);
  const m = new Matrix4();
  lamps.forEach((l, i) => lampMesh.setMatrixAt(i, m.makeTranslation(l.x, l.y, l.z)));
  lampMesh.computeBoundingSphere();
  lampMesh.castShadow = true;
  lampMesh.name = 'highland-lamps';
  addLandmarkLamps(lamps.map((l) => ({ x: l.x, z: l.z, kind: 3, heading: 0 })));

  const stepsMesh = new Mesh(steps.build(), stepStone());
  stepsMesh.name = 'highland-steps';
  stepsMesh.receiveShadow = true;
  stepsMesh.castShadow = !QUALITY.low;
  const wallMesh = new Mesh(walls.build(), limestone);
  wallMesh.name = 'highland-walls';
  wallMesh.receiveShadow = true;
  wallMesh.castShadow = true;
  const balusters = rails.build(balusterGeometry(QUALITY.low ? 5 : 8), balusterStone());
  balusters.name = 'highland-balusters';
  group.add(stepsMesh, wallMesh, nearOnly(balusters, 450, 200), nearOnly(lampMesh, 900, 350));

  const surfaces: Surface[] = [
    {
      box: boxOf([P(0, -half), P(0, half), P(uEnd, half), P(uEnd, -half)]),
      at(x, z) {
        const dx = x - BOTTOM[0];
        const dz = z - BOTTOM[1];
        const v = dx * g[0] + dz * g[1];
        if (Math.abs(v) > WIDTH / 2) return null;
        return surfaceAt(dx * f[0] + dz * f[1]);
      },
    },
    ...terrace.surfaces,
  ];
  const clear: V2[][] = [[P(-1.5, -half - 1.5), P(-1.5, half + 1.5), P(uEnd + 1, half + 1.5), P(uEnd + 1, -half - 1.5)], ...terrace.clear];
  return { group, surfaces, clear };
}

/**
 * Walls round a level pad (a counterclockwise ring): retaining walls where the
 * ground outside is higher, a podium wall down to it where it is lower, a low
 * curb between.
 */
export function padWalls(mb: MeshBuilder, ring: V2[], y: number, ground: (p: V2) => number, mode: (a: V2, b: V2) => EdgeMode, thick = 0.5): void {
  const LIP = 0.12;
  const n = ring.length;
  const outOf = (a: V2, b: V2): V2 => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
  };
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const out = outOf(a, b);
    const how = mode(a, b);
    if (how !== 'skip') {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const pieces = Math.max(1, Math.ceil(len / 1.2));
      const inward: V3 = [-out[0], 0, -out[1]];
      const outward: V3 = [out[0], 0, out[1]];
      for (let k = 0; k < pieces; k++) {
        const p0 = lerp(a, b, k / pieces);
        const p1 = lerp(a, b, (k + 1) / pieces);
        const o0: V2 = [p0[0] + out[0] * thick, p0[1] + out[1] * thick];
        const o1: V2 = [p1[0] + out[0] * thick, p1[1] + out[1] * thick];
        const g0 = ground(o0);
        const g1 = ground(o1);
        const hi0 = Math.max(g0, ground(p0));
        const hi1 = Math.max(g1, ground(p1));
        if (how === 'retain' && Math.max(hi0, hi1) < y + 0.02) continue;
        const t0 = Math.max(hi0, y) + LIP;
        const t1 = Math.max(hi1, y) + LIP;
        const s0 = (len * k) / pieces;
        const s1 = (len * (k + 1)) / pieces;
        mb.face([[p0[0], y - 0.02, p0[1]], [p1[0], y - 0.02, p1[1]], [p1[0], t1, p1[1]], [p0[0], t0, p0[1]]], inward, [[s0, y], [s1, y], [s1, t1], [s0, t0]]);
        mb.face([[o0[0], Math.min(g0, y) - 0.4, o0[1]], [o1[0], Math.min(g1, y) - 0.4, o1[1]], [o1[0], t1, o1[1]], [o0[0], t0, o0[1]]], outward, [[s0, g0], [s1, g1], [s1, t1], [s0, t0]]);
        mb.face([[p0[0], t0, p0[1]], [p1[0], t1, p1[1]], [o1[0], t1, o1[1]], [o0[0], t0, o0[1]]], [0, 1, 0], [[s0, 0], [s1, 0], [s1, thick], [s0, thick]]);
      }
    }
    // A pier fills the outside of every corner.
    const c = ring[(i + 1) % n];
    const outNext = outOf(c, ring[(i + 2) % n]);
    const p: V2 = [c[0] + ((out[0] + outNext[0]) * thick) / 2, c[1] + ((out[1] + outNext[1]) * thick) / 2];
    const gp = ground(p);
    mb.box(p[0], p[1], Math.min(gp, y) - 0.4, Math.max(gp, ground(c), y) + LIP + 0.02, thick, thick, Math.atan2(b[1] - a[1], b[0] - a[0]));
  }
}

/**
 * The retaining wall with the curved balcony and the carved cartouche, the
 * twin curved stairs either side up to the terrace, the paved court in front
 * with broad steps down to the path, and the terrace above.
 */
function createBastion(terrain: Terrain, walls: MeshBuilder, steps: MeshBuilder, rails: Balustrades, lamps: Lamp[]): { surfaces: Surface[]; clear: V2[][] } {
  // Local frame: a out from the wall toward the path (east), b along it (south).
  const len = Math.hypot(TOP[0] - BOTTOM[0], TOP[1] - BOTTOM[1]);
  const S: V2 = [(TOP[0] - BOTTOM[0]) / len, (TOP[1] - BOTTOM[1]) / len];
  const F: V2 = [S[1], -S[0]];
  const Q = (a: number, b: number): V2 => [BASTION[0] + F[0] * a + S[0] * b, BASTION[1] + F[1] * a + S[1] * b];
  const local = (p: V2): V2 => {
    const dx = p[0] - BASTION[0];
    const dz = p[1] - BASTION[1];
    return [dx * F[0] + dz * F[1], dx * S[0] + dz * S[1]];
  };
  const gr = (a: number, b: number) => terrain.heightAt(...Q(a, b));
  const groundAt = (p: V2) => terrain.heightAt(p[0], p[1]);
  const angle = Math.atan2(S[1], S[0]);
  const COURT = 9; // the court's depth in front of the wall
  const W = 12; // half the wall's length
  const DEEP = 12; // the terrace's depth behind it
  const yL = gr(COURT, 0) + 0.1;
  const yU = yL + BASTION_RISE;
  let lowest = Infinity;
  for (let a = -DEEP; a <= COURT + 5; a += 2) for (let b = -W; b <= W; b += 2) lowest = Math.min(lowest, gr(a, b));
  walls.ground = lowest;
  steps.ground = lowest;
  const up: V3 = [0, 1, 0];
  const dirOf = (a: number, b: number): V3 => [F[0] * a + S[0] * b, 0, F[1] * a + S[1] * b];
  const fa = dirOf(1, 0);
  const P3 = (a: number, b: number, y: number): V3 => {
    const q = Q(a, b);
    return [q[0], y, q[1]];
  };
  /** A face given in the local frame, with its uvs. */
  const faceAt = (mb: MeshBuilder, pts: [number, number, number][], n: V3, uvs: V2[]) => mb.face(pts.map(([a, b, y]) => P3(a, b, y)), n, uvs);
  /** A vertical quad in the local frame (bottom two points first), uvs along it and up. */
  const wallAt = (mb: MeshBuilder, pts: [number, number, number][], n: V3) => {
    const l = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
    faceAt(mb, pts, n, [[0, pts[0][2]], [l, pts[1][2]], [l, pts[2][2]], [0, pts[3][2]]]);
  };
  const boxAt = (mb: MeshBuilder, a0: number, a1: number, b0: number, b1: number, y0: number, y1: number) => {
    const c = Q((a0 + a1) / 2, (b0 + b1) / 2);
    mb.box(c[0], c[1], y0, y1, b1 - b0, a1 - a0, angle);
  };
  const ccw = (pts: V2[]) => (ringArea(pts) < 0 ? pts.reverse() : pts);
  const edgeAt = (a: V2, b: V2) => local(lerp(a, b, 0.5))[0];

  // The court: a paved pad at yL, dug into the hill where it rises.
  const courtRing = ccw([Q(0, -W), Q(COURT, -W), Q(COURT, W), Q(0, W)]);
  addDrapeCut(courtRing.flat());
  faceAt(steps, [[0, -W, yL], [COURT, -W, yL], [COURT, W, yL], [0, W, yL]], up, [[0, 0], [COURT, 0], [COURT, 2 * W], [0, 2 * W]]);
  // Broad steps down its front where the path is lower.
  let drop = 0;
  for (let b = -W; b <= W; b += 2) drop = Math.max(drop, yL - gr(COURT + 1.5, b));
  const nBroad = Math.min(12, Math.max(0, Math.round(drop / 0.15)));
  const STEP = 0.38;
  for (let i = 0; i < nBroad; i++) {
    const a0 = COURT + i * STEP;
    const y1 = yL - i * 0.15;
    const y0 = y1 - 0.15;
    steps.tag = [0, 1, 0, 0];
    faceAt(steps, [[a0, -W, y0], [a0, W, y0], [a0, W, y1], [a0, -W, y1]], fa, [[0, 0], [2 * W, 0], [2 * W, 0.15], [0, 0.15]]);
    steps.tag = [0, 2, 0, 0];
    faceAt(steps, [[a0, -W, y0], [a0 + STEP, -W, y0], [a0 + STEP, W, y0], [a0, W, y0]], up, [[0, 0], [0, STEP], [2 * W, STEP], [2 * W, 0]]);
    steps.tag = null;
    for (const side of [-1, 1]) {
      const g0 = Math.min(gr(a0, side * W), gr(a0 + STEP, side * W)) - 0.4;
      if (g0 < y0) wallAt(walls, [[a0, side * W, g0], [a0 + STEP, side * W, g0], [a0 + STEP, side * W, y0], [a0, side * W, y0]], dirOf(0, side));
    }
  }
  if (nBroad > 0) {
    const a1 = COURT + nBroad * STEP;
    const y = yL - nBroad * 0.15;
    wallAt(walls, [[a1, -W, y - 0.6], [a1, W, y - 0.6], [a1, W, y], [a1, -W, y]], fa);
  }
  // The back is the retaining wall; the front is walled only where the hill outside is higher.
  padWalls(walls, courtRing, yL, groundAt, (a, b) => {
    const la = edgeAt(a, b);
    return Math.abs(la) < 0.01 ? 'skip' : Math.abs(la - COURT) < 0.01 ? 'retain' : 'full';
  });

  // The retaining wall, with a cornice under the terrace's balustrade.
  const bal = 4.1; // the balcony's half chord
  const sag = 1.7; // how far it projects
  wallAt(walls, [[0, -W, yL - 0.2], [0, W, yL - 0.2], [0, W, yU - 0.35], [0, -W, yU - 0.35]], fa);
  for (const [b0, b1] of [
    [-W - 0.25, -bal],
    [bal, W + 0.25],
  ]) {
    boxAt(walls, -0.2, 0.18, b0, b1, yU - 0.35, yU - 0.12);
    boxAt(walls, -0.2, 0.1, b0, b1, yU - 0.12, yU);
  }
  // A plinth along the wall's foot, and pilasters framing the carving.
  boxAt(walls, 0, 0.25, -W, W, yL - 0.05, yL + 0.45);
  for (const b of [-W + 0.4, -1.75, 1.75, W - 0.4]) boxAt(walls, 0, 0.16, b - 0.32, b + 0.32, yL + 0.45, yU - 0.35);
  // The carved panel and the cartouche: a raised frame, an oval dish with a ring and a boss.
  boxAt(walls, 0, 0.1, -1.3, 1.3, yL + 0.65, yU - 0.75);
  boxAt(walls, 0.1, 0.16, -1.08, 1.08, yL + 0.85, yU - 0.95);
  {
    const c = Q(0.16, 0);
    const cy = (yL + yU) / 2 - 0.1;
    const oval = new MeshBuilder();
    oval.lathe(0, 0, [{ r: 0.62, y: 0 }, { r: 0.6, y: 0.06 }, { r: 0.5, y: 0.1 }, { r: 0.46, y: 0.08 }, { r: 0.3, y: 0.14 }, { r: 0.12, y: 0.22 }, { r: 0, y: 0.24 }], 16);
    const geo = oval.build();
    geo.rotateX(Math.PI / 2); // dish axis to +Z
    geo.scale(1, 1.3, 1); // an upright oval
    geo.rotateY(Math.atan2(F[0], F[1])); // facing out from the wall
    geo.translate(c[0], cy, c[1]);
    appendGeometry(walls, geo);
  }

  // The balcony: a segmental slab on corbels, balustraded round its curve.
  const R = (bal * bal + sag * sag) / (2 * sag);
  const ac = sag - R;
  const th0 = Math.asin(bal / R);
  const N = 12;
  const arc: V2[] = [];
  for (let i = 0; i <= N; i++) {
    const th = -th0 + (2 * th0 * i) / N;
    arc.push([ac + R * Math.cos(th), R * Math.sin(th)]);
  }
  for (let i = 0; i < N; i++) {
    const [a0, b0] = arc[i];
    const [a1, b1] = arc[i + 1];
    const n = dirOf((a0 + a1) / 2 - ac, (b0 + b1) / 2);
    wallAt(walls, [[a0, b0, yU - 0.42], [a1, b1, yU - 0.42], [a1, b1, yU], [a0, b0, yU]], n);
    faceAt(walls, [[0, b0, yU], [a0, b0, yU], [a1, b1, yU], [0, b1, yU]], up, [[0, b0], [a0, b0], [a1, b1], [0, b1]]);
    faceAt(walls, [[0, b0, yU - 0.42], [0, b1, yU - 0.42], [a1, b1, yU - 0.42], [a0, b0, yU - 0.42]], [0, -1, 0], [[0, b0], [0, b1], [a1, b1], [a0, b0]]);
  }
  for (const t of [1, 3, 6, 9, 11]) {
    const [a, b] = arc[t];
    // A corbel: blocks stepping back toward the wall.
    for (let k = 0; k < 3; k++) boxAt(walls, 0, (a - 0.12) * (1 - k * 0.3), b - 0.17, b + 0.17, yU - 0.42 - (k + 1) * 0.26, yU - 0.42 - k * 0.26);
  }
  const arcPts = arc.map(([a, b]) => Q(a - 0.2, b));
  rails.path(arcPts, arcPts.map(() => yU), false);

  // The terrace behind: a paved pad at yU.
  const terraceRing = ccw([Q(-DEEP, -W), Q(0, -W), Q(0, W), Q(-DEEP, W)]);
  addDrapeCut(terraceRing.flat());
  faceAt(steps, [[-DEEP, -W, yU], [0, -W, yU], [0, W, yU], [-DEEP, W, yU]], up, [[0, 0], [DEEP, 0], [DEEP, 2 * W], [0, 2 * W]]);
  padWalls(walls, terraceRing, yU, groundAt, (a, b) => (Math.abs(edgeAt(a, b)) < 0.01 ? 'skip' : 'full'));
  const RS = 8; // the curved stairs' middle radius
  const SW = 2.4; // their width
  const r0 = RS - SW / 2;
  const r1 = RS + SW / 2;
  const E = W - 0.3;
  for (const side of [-1, 1]) {
    rails.run(Q(-0.2, side * bal), Q(-0.2, side * (r0 - 0.1)), yU, yU);
    rails.run(Q(-0.2, side * (r1 + 0.1)), Q(-0.2, side * E), yU, yU);
    rails.run(Q(-0.2, side * E), Q(-DEEP + 0.3, side * E), yU, yU);
    // The back, open in the middle to the park.
    rails.run(Q(-DEEP + 0.3, side * E), Q(-DEEP + 0.3, side * 1.8), yU, yU);
    // Lamps on the terrace's front corners.
    boxAt(walls, -1.6, -0.6, side * (E - 1.3) - 0.5, side * (E - 1.3) + 0.5, yU, yU + 0.9);
    const lp = Q(-1.1, side * (E - 1.3));
    lamps.push({ x: lp[0], y: yU + 0.9, z: lp[1] });
    // And on the court's front corners.
    boxAt(walls, COURT - 1.3, COURT - 0.3, side * (W - 0.8) - 0.5, side * (W - 0.8) + 0.5, yL, yL + 0.9);
    const lc = Q(COURT - 0.8, side * (W - 0.8));
    lamps.push({ x: lc[0], y: yL + 0.9, z: lc[1] });
  }

  // The twin curved stairs: from the court in front of the balcony round to the terrace either side.
  const TH0 = (35 * Math.PI) / 180;
  const TH1 = Math.PI / 2;
  const nSteps = Math.round(BASTION_RISE / 0.15);
  const rise = BASTION_RISE / nSteps;
  const polar = (r: number, th: number, side: number): V2 => [r * Math.cos(th), side * r * Math.sin(th)];
  for (const side of [-1, 1]) {
    for (let i = 0; i < nSteps; i++) {
      const ta = TH0 + ((TH1 - TH0) * i) / nSteps;
      const tb = TH0 + ((TH1 - TH0) * (i + 1)) / nSteps;
      const y0 = yL + i * rise;
      const y1 = y0 + rise;
      const ia = polar(r0, ta, side);
      const ib = polar(r1, ta, side);
      const ja = polar(r0, tb, side);
      const jb = polar(r1, tb, side);
      // The riser faces back down the arc.
      const rn = dirOf(Math.sin(ta), -side * Math.cos(ta));
      steps.tag = [0, 1, 0, 0];
      faceAt(steps, [[ia[0], ia[1], y0], [ib[0], ib[1], y0], [ib[0], ib[1], y1], [ia[0], ia[1], y1]], rn, [[0, 0], [SW, 0], [SW, rise], [0, rise]]);
      steps.tag = [0, 2, 0, 0];
      faceAt(steps, [[ia[0], ia[1], y1], [ib[0], ib[1], y1], [jb[0], jb[1], y1], [ja[0], ja[1], y1]], up, [[0, r0 * (tb - ta)], [SW, r1 * (tb - ta)], [SW, 0], [0, 0]]);
      steps.tag = null;
      // Its sides, down to the court.
      for (const [r, s] of [
        [r0, -1],
        [r1, 1],
      ]) {
        const p = polar(r, ta, side);
        const q = polar(r, tb, side);
        const n = dirOf(((p[0] + q[0]) / 2) * s, ((p[1] + q[1]) / 2) * s);
        wallAt(walls, [[p[0], p[1], yL - 0.05], [q[0], q[1], yL - 0.05], [q[0], q[1], y1], [p[0], p[1], y1]], n);
      }
    }
    // Balustrades along both edges, rising with the steps, and a pedestal at the foot of each.
    for (const r of [r0 + 0.2, r1 - 0.2]) {
      const pts: V2[] = [];
      const ys: number[] = [];
      for (let k = 0; k <= 5; k++) {
        const th = TH0 + ((TH1 - TH0) * k) / 5;
        const [a, b] = polar(r, th, side);
        pts.push(Q(a, b));
        ys.push(yL + (BASTION_RISE * k) / 5 + 0.08);
      }
      rails.path(pts, ys, false);
      const [a, b] = polar(r, TH0 - 0.05, side);
      boxAt(walls, a - 0.45, a + 0.45, b - 0.45, b + 0.45, yL, yL + 1.15);
      boxAt(walls, a - 0.52, a + 0.52, b - 0.52, b + 0.52, yL + 1.15, yL + 1.27);
      if (r > RS) {
        const lp = Q(a, b);
        lamps.push({ x: lp[0], y: yL + 1.27, z: lp[1] });
      }
    }
  }

  const stepsEnd = COURT + nBroad * STEP;
  const surfaces: Surface[] = [
    {
      box: boxOf([Q(-DEEP, -W), Q(-DEEP, W), Q(stepsEnd, W), Q(stepsEnd, -W)]),
      at(x, z, ground) {
        const [a, b] = local([x, z]);
        if (Math.abs(b) > W || a < -DEEP || a > stepsEnd) return null;
        if (a <= 0) return yU;
        if (a <= sag && Math.abs(b) <= bal && Math.hypot(a - ac, b) <= R) return yU;
        const r = Math.hypot(a, b);
        if (r >= r0 && r <= r1) {
          const th = Math.atan2(Math.abs(b), a);
          if (th >= TH0) return yL + Math.min(nSteps, Math.floor(((th - TH0) / (TH1 - TH0)) * nSteps) + 1) * rise;
        }
        if (a <= COURT) return yL;
        return Math.max(ground, yL - Math.ceil((a - COURT) / STEP) * 0.15);
      },
    },
  ];
  const clear: V2[][] = [[Q(-DEEP - 1, -W - 1.5), Q(-DEEP - 1, W + 1.5), Q(stepsEnd + 1, W + 1.5), Q(stepsEnd + 1, -W - 1.5)]];
  return { surfaces, clear };
}

/** The park's lamp: a white square column on a base, a dark capital, four arms and a crown of white globes. */
function lampPost(): BufferGeometry {
  const white = new Color(0.86, 0.84, 0.79);
  const dark = new Color(0.07, 0.068, 0.065);
  const glass = new Color(1.0, 0.95, 0.86);
  const parts: BufferGeometry[] = [];
  parts.push(part(at(new BoxGeometry(0.56, 0.5, 0.56), 0, 0.25, 0), white));
  parts.push(part(at(new BoxGeometry(0.46, 0.12, 0.46), 0, 0.56, 0), white));
  parts.push(part(at(new BoxGeometry(0.3, 3.0, 0.3), 0, 2.12, 0), white));
  parts.push(part(at(new BoxGeometry(0.42, 0.22, 0.42), 0, 3.73, 0), dark));
  parts.push(part(at(new CylinderGeometry(0.07, 0.1, 1.05, 6), 0, 4.36, 0), dark));
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // An arm swept out and up, a cup and a globe on its end.
    const arm = new BoxGeometry(0.62, 0.06, 0.06);
    arm.rotateZ(0.3);
    arm.rotateY(-a);
    arm.translate(ca * 0.3, 4.3, sa * 0.3);
    parts.push(part(arm, dark));
    parts.push(part(at(new CylinderGeometry(0.09, 0.05, 0.1, 6), ca * 0.58, 4.45, sa * 0.58), dark));
    parts.push(part(at(roundGlobe(0.19), ca * 0.58, 4.68, sa * 0.58), glass, 1.6));
  }
  parts.push(part(at(new CylinderGeometry(0.1, 0.06, 0.12, 6), 0, 4.94, 0), dark));
  parts.push(part(at(roundGlobe(0.22), 0, 5.2, 0), glass, 1.7));
  return merge(parts);
}

/** A globe round enough to stand beside at eye level. */
function roundGlobe(r: number): BufferGeometry {
  const g = new IcosahedronGeometry(r, QUALITY.low ? 0 : 1);
  const pos = g.getAttribute('position');
  const nrm = g.getAttribute('normal');
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    nrm.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

/** The steps' pale stone, with a strip of light under every nosing after dark washing down the riser and onto the tread below. */
function stepStone(): MeshStandardMaterial {
  const material = stoneMaterial('paving', { tint: 0xfff1dc, roughness: 0.82 });
  addLampLight(material);
  patchMaterial(material, 'hp-step-leds', (shader) => {
    shader.uniforms.stepLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec4 vStepTag;\nvarying vec2 vStepUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStepTag = tag;\nvStepUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float stepLights;\nvarying vec4 vStepTag;\nvarying vec2 vStepUv;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( stepLights > 0.0 ) {
		vec3 led = vec3( 1.0, 0.86, 0.64 );
		if ( vStepTag.y > 0.5 && vStepTag.y < 1.5 ) {
			float fr = clamp( vStepUv.y / 0.15, 0.0, 1.0 );
			totalEmissiveRadiance += led * ( 0.04 + 0.6 * fr * fr * fr + 1.2 * smoothstep( 0.86, 0.97, fr ) ) * stepLights;
		} else if ( vStepTag.y > 1.5 ) {
			totalEmissiveRadiance += diffuseColor.rgb * led * 0.55 * exp( - max( vStepUv.y, 0.0 ) / 0.14 ) * stepLights;
		}
	}`,
      );
  });
  return material;
}

/** Balusters: the limestone, lit from below by a lamp at each one's foot after dark. */
function balusterStone(): MeshStandardMaterial {
  const material = stoneMaterial('limestone', { tint: 0xfff6ea });
  patchMaterial(material, 'hp-baluster-uplight', (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `#include <emissivemap_fragment>
	if ( cityLights > 0.0 && vGlow >= 0.0 ) totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.76, 0.48 ) * exp( - vGlow / 0.3 ) * 1.3 * cityLights;`,
    );
  });
  return material;
}

/** Copies a non-indexed geometry's triangles into a MeshBuilder, keeping their winding. */
function appendGeometry(mb: MeshBuilder, geo: BufferGeometry): void {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  const p = (k: number): V3 => [pos.getX(k), pos.getY(k), pos.getZ(k)];
  const n = (k: number): V3 => [nor.getX(k), nor.getY(k), nor.getZ(k)];
  const t = (k: number): V2 => [uv.getX(k), uv.getY(k)];
  for (let i = 0; i + 2 < pos.count; i += 3) {
    const a = p(i);
    const b = p(i + 1);
    const c = p(i + 2);
    const e1: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const fn: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    mb.triangle(a, b, c, n(i), n(i + 1), n(i + 2), t(i), t(i + 1), t(i + 2), fn);
  }
}

function lerp(a: V2, b: V2, t: number): V2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function boxOf(pts: V2[]): Surface['box'] {
  return {
    x0: Math.min(...pts.map((p) => p[0])),
    z0: Math.min(...pts.map((p) => p[1])),
    x1: Math.max(...pts.map((p) => p[0])),
    z1: Math.max(...pts.map((p) => p[1])),
  };
}
