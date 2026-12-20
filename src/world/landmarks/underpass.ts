import type { Material } from 'three';
import { QUALITY } from '../../render/quality';
import { patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { clearProps } from '../propClearings';
import type { Terrain } from '../terrain';
import { fbox, Wall, wallFace, wallPolygon, type Tag } from './academyKit';
import { AK } from './academyMaterial';
import { MeshBuilder, ringArea, type V2, type V3 } from './meshBuilder';

/**
 * The pedestrian underpass under İstiqlaliyyət Street at the foot of Sheikh
 * Shamil Street, after OpenStreetMap (its steps and the tunnel, ways
 * 626012953-626012958) and photos: open stairwells sunk in the sidewalk, each
 * walled round by a low parapet of beige limestone, lined with stone slabs,
 * gray granite steps with handrails down to a landing and the tunnel's mouth
 * (framed in red granite). One on the
 * school's corner, going down toward Sheikh Shamil Street; a longer one on
 * the metro's side with a flight down from each end and the tunnel west from
 * the landing between them. (OSM's third, south-west of the junction, falls
 * in DriveAtBaku's carriageway and is left out.)
 *
 * The district's paving can't be cut, so its ground shader leaves the
 * stairwells out (addUnderpassHoles, called on the district's ground
 * materials). Desktops with the district only; phones draw neither.
 */

export const UNDERPASS_ON = !QUALITY.low && new URLSearchParams(location.search).get('dab') !== '0';

interface Pit {
  /** The middle of its top (open) end and the unit direction down its length. */
  at: V2;
  dir: V2;
  /** Clear width between the parapets, and length. */
  width: number;
  len: number;
  /** Flights: from u0 going down toward u1 (u1 < u0 for a flight down from the far end). */
  flights: [number, number][];
  /** The tunnel's mouth: in the far end wall (end) or the west side wall at u (side). */
  mouth: { side: 'end' } | { side: 'left' | 'right'; u: number };
  /** Ends left open (no parapet) at the top of each flight. */
  open: ('start' | 'end')[];
}

const DEPTH = 4.5;
const TREAD = 0.3;
const PARAPET = { t: 0.3, h: 0.95 };

/** The school's İstiqlaliyyət front (ring[9] to ring[10] in stNinaSchool.ts), the frame for the corner pit. */
const SCHOOL_FRONT: [V2, V2] = [[-514.1, -112.8], [-541.3, -18.4]];

function pits(): Pit[] {
  const sf = new Wall(SCHOOL_FRONT[0], SCHOOL_FRONT[1]);
  const run = Math.round(DEPTH / 0.155) * TREAD;
  return [
    // On the school's corner: down southward along its front, toward Sheikh Shamil Street.
    { at: sf.at(84.6, 3.45), dir: sf.dir, width: 2.8, len: run + 2.2, flights: [[0, run]], mouth: { side: 'end' }, open: ['start'] },
    // On the metro's side: a flight down from each end, the tunnel west from the landing.
    {
      at: [-514.4, -18.0],
      dir: norm([-521.4 - -514.4, 6.4 - -18.0]),
      width: 3.0,
      len: Math.hypot(-521.4 - -514.4, 6.4 - -18.0),
      flights: [[0, run], [Math.hypot(-521.4 - -514.4, 6.4 - -18.0), Math.hypot(-521.4 - -514.4, 6.4 - -18.0) - run]],
      mouth: { side: 'right', u: Math.hypot(-521.4 - -514.4, 6.4 - -18.0) / 2 },
      open: ['start', 'end'],
    },
  ];
}

function norm(v: V2): V2 {
  const l = Math.hypot(v[0], v[1]);
  return [v[0] / l, v[1] / l];
}

/** The pit's inner rectangle: middle, direction, half length and half width. */
function rect(p: Pit): { c: V2; d: V2; hl: number; hw: number } {
  return { c: [p.at[0] + (p.dir[0] * p.len) / 2, p.at[1] + (p.dir[1] * p.len) / 2], d: p.dir, hl: p.len / 2, hw: p.width / 2 };
}

/** Leaves the stairwells out of a ground material (the district's paving). */
export function addUnderpassHoles(material: Material): void {
  if (!UNDERPASS_ON) return;
  const f = (v: number) => v.toFixed(3);
  const tests = pits()
    .map(rect)
    .map(({ c, d, hl, hw }) => `{ vec2 q = vUpW - vec2( ${f(c[0])}, ${f(c[1])} ); if ( abs( dot( q, vec2( ${f(d[0])}, ${f(d[1])} ) ) ) < ${f(hl)} && abs( dot( q, vec2( ${f(-d[1])}, ${f(d[0])} ) ) ) < ${f(hw)} ) discard; }`)
    .join('\n\t');
  patchMaterial(material, 'underpass-holes', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vUpW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvUpW = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vUpW;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n\t${tests}`);
  });
}

const T = (kind: number, a = 0, b = 0, c = 0): Tag => [kind, a, b, c];
/** Beige limestone parapets (as on the junction's entrances in photos), slabs of it lining the pits, gray granite steps. */
const STONE = T(AK.trim, 0, 0.3, 0);
const SLABS = T(AK.panels, 0, 0.3, 0);
const RED = T(AK.granite, 0);
const GRAY = T(AK.granite, 1);
const DARK = T(AK.dark);
const TUNNEL = T(AK.granite, 1, 1);
const LAMP = T(AK.granite, 1, 2);

/** Builds the stairwells into the given meshes (stone, iron); returns footprints that keep walkers out of them. */
export function buildUnderpass(main: MeshBuilder, iron: MeshBuilder, terrain: Terrain): Footprint[] {
  if (!UNDERPASS_ON) return [];
  const saved = main.ground;
  // Not floodlit amber like the facades, and out of the street lamps' reach below the street: their own lamps light them.
  const savedSunk = main.sunk;
  const out: Footprint[] = [];
  for (const p of pits()) {
    // The paving's level at the pit (flat here to a few centimeters).
    const g = terrain.heightAt(...rect(p).c) + 0.03;
    const floor = g - DEPTH;
    main.ground = floor;
    main.sunk = g;
    const hw = p.width / 2;
    // To the left looking down the pit (the side MeshBuilder walls face).
    const left: V2 = [p.dir[1], -p.dir[0]];
    const P = (u: number, o: number): V2 => [p.at[0] + p.dir[0] * u + left[0] * o, p.at[1] + p.dir[1] * u + left[1] * o];
    // Walls in the pit's frame, each facing inward: u along the pit, o across (+ to the left).
    const leftWall = new Wall(P(p.len, hw), P(0, hw));
    const rightWall = new Wall(P(0, -hw), P(p.len, -hw));
    const endWall = new Wall(P(p.len, -hw), P(p.len, hw));
    const startWall = new Wall(P(0, hw), P(0, -hw));
    const mouthH = 2.7;
    // The side walls, granite from the floor up through the parapet.
    for (const [w, side] of [[leftWall, 'left'], [rightWall, 'right']] as const) {
      const m = p.mouth;
      if (m.side === side) {
        // A tunnel mouth: the wall stops round it; its opening is a dark recess.
        const uu = side === 'left' ? p.len - m.u : m.u;
        const mw = 3.2;
        lining(main, w, 0, uu - mw / 2, floor - 0.3, g);
        lining(main, w, uu + mw / 2, w.len, floor - 0.3, g);
        lining(main, w, uu - mw / 2, uu + mw / 2, floor + mouthH, g);
        tunnelMouth(main, w, uu, mw, floor, mouthH);
      } else {
        lining(main, w, 0, w.len, floor - 0.3, g);
      }
    }
    // The ends: a parapet over each closed end; the tunnel's mouth in the far end when it runs on.
    for (const [w, which] of [[startWall, 'start'], [endWall, 'end']] as const) {
      const open = p.open.includes(which);
      const top = open ? g - 0.02 : g;
      if (which === 'end' && p.mouth.side === 'end') {
        lining(main, w, 0, w.len, floor + mouthH, top, !open);
        tunnelMouth(main, w, w.len / 2, w.len, floor, mouthH);
      } else if (!open) {
        lining(main, w, 0, w.len, floor - 0.3, top, true);
      }
    }
    // The parapets' outer faces, tops and the iron rail along them.
    const ring: V2[] = [P(p.open.includes('start') ? 0 : -PARAPET.t, -hw - PARAPET.t), P(p.len + (p.open.includes('end') ? 0 : PARAPET.t), -hw - PARAPET.t), P(p.len + (p.open.includes('end') ? 0 : PARAPET.t), hw + PARAPET.t), P(p.open.includes('start') ? 0 : -PARAPET.t, hw + PARAPET.t)];
    const outer = ringArea(ring) < 0 ? [...ring].reverse() : ring;
    parapets(main, p, P, g);
    handrails(iron, p, P, g);
    lamps(main, p, P, g, floor);
    // Steps and landings.
    steps(main, p, P, g, floor);
    // Lights in the soffit over the tunnel mouth are left to the tunnel; the pit is lit by the street.
    out.push(footprintFromRing(outer));
    const flat: number[] = [];
    for (const [x, z] of [P(-1.2, -hw - 1.4), P(p.len + 1.2, -hw - 1.4), P(p.len + 1.2, hw + 1.4), P(-1.2, hw + 1.4)]) flat.push(x, z);
    clearProps(flat, { trees: true, lamps: true });
  }
  main.ground = saved;
  main.sunk = savedSunk;
  return out;
}

/**
 * A pit wall facing inward: stone slabs from y0 up to the paving (y1), the
 * parapet's limestone above it (and on closed ends) with its coping.
 */
function lining(mb: MeshBuilder, w: Wall, u0: number, u1: number, y0: number, y1: number, parapet = true): void {
  wallFace(mb, w, u0, u1, y0, y1, [], SLABS);
  if (!parapet) return;
  wallFace(mb, w, u0, u1, y1, y1 + PARAPET.h, [], STONE);
  fbox(mb, w, u0, u1, y1 + PARAPET.h - 0.08, y1 + PARAPET.h, 0, 0.03, STONE);
}

/** The dark mouth of the tunnel in a wall: a recess of black with granite jambs and a lintel. */
function tunnelMouth(mb: MeshBuilder, w: Wall, uc: number, width: number, floor: number, h: number): void {
  const u0 = uc - width / 2;
  const u1 = uc + width / 2;
  wallPolygon(mb, w, [[u0, floor - 0.1], [u1, floor - 0.1], [u1, floor + h], [u0, floor + h]], TUNNEL, -1.6);
  // The recess's sides and ceiling, in granite going dark.
  const jambL = new Wall(w.at(u0, 0), w.at(u0, -1.6));
  const jambR = new Wall(w.at(u1, -1.6), w.at(u1, 0));
  wallFace(mb, jambL, 0, jambL.len, floor - 0.1, floor + h, [], GRAY);
  wallFace(mb, jambR, 0, jambR.len, floor - 0.1, floor + h, [], GRAY);
  mb.tag = DARK;
  const a = w.p3(u0, floor + h, 0);
  const b = w.p3(u1, floor + h, 0);
  const c = w.p3(u1, floor + h, -1.6);
  const d = w.p3(u0, floor + h, -1.6);
  mb.face([a, b, c, d], [0, -1, 0], [[0, 0], [width, 0], [width, 1.6], [0, 1.6]]);
  // The floor running in.
  mb.tag = GRAY;
  mb.face([w.p3(u0, floor, -1.6), w.p3(u1, floor, -1.6), w.p3(u1, floor, 0), w.p3(u0, floor, 0)], [0, 1, 0], [[0, 0], [width, 0], [width, 1.6], [0, 1.6]]);
  // A granite lintel band over it.
  fbox(mb, w, u0 - 0.2, u1 + 0.2, floor + h, floor + h + 0.35, 0, 0.06, RED);
  fbox(mb, w, u0 - 0.2, u0, floor - 0.02, floor + h, 0, 0.06, RED);
  fbox(mb, w, u1, u1 + 0.2, floor - 0.02, floor + h, 0, 0.06, RED);
}

/** Parapets along both sides and across the closed ends: outer faces, a coping over them. */
function parapets(main: MeshBuilder, p: Pit, P: (u: number, o: number) => V2, g: number): void {
  const hw = p.width / 2;
  const t = PARAPET.t;
  const top = g + PARAPET.h;
  const startOpen = p.open.includes('start');
  const endOpen = p.open.includes('end');
  const e0 = startOpen ? 0 : -t;
  const e1 = p.len + (endOpen ? 0 : t);
  // Outer faces (facing out, from under the paving up) with the coping's overhang.
  const runs: [V2, V2][] = [
    [P(e1, -hw - t), P(e0, -hw - t)],
    [P(e0, hw + t), P(e1, hw + t)],
  ];
  if (!endOpen) runs.push([P(e1, hw + t), P(e1, -hw - t)]);
  if (!startOpen) runs.push([P(e0, -hw - t), P(e0, hw + t)]);
  for (const [a, b] of runs) {
    const w = new Wall(a, b);
    wallFace(main, w, 0, w.len, g - 0.3, top, [], STONE);
    fbox(main, w, -0.03, w.len + 0.03, top - 0.08, top, 0, 0.03, STONE);
  }
  // Tops: one slab per side (and per closed end).
  main.tag = STONE;
  const quad = (u0: number, u1: number, o0: number, o1: number) => {
    const pts: V3[] = [P(u0, o0), P(u1, o0), P(u1, o1), P(u0, o1)].map(([x, z]) => [x, top, z]);
    main.face(pts, [0, 1, 0], [[u0, o0], [u1, o0], [u1, o1], [u0, o1]]);
  };
  quad(e0, e1, -hw - t - 0.03, -hw + 0.03);
  quad(e0, e1, hw - 0.03, hw + t + 0.03);
  if (!endOpen) quad(p.len, e1, -hw, hw);
  if (!startOpen) quad(e0, 0, -hw, hw);
  // The open ends' faces where the parapets stop.
  for (const [u, sign] of [[e0, -1], ...(endOpen ? [[e1, 1]] : [])] as [number, number][]) {
    if (sign < 0 && !startOpen) continue;
    for (const [o0, o1] of [[-hw - t - 0.03, -hw + 0.03], [hw - 0.03, hw + t + 0.03]]) {
      const a = P(u, sign < 0 ? o0 : o1);
      const b = P(u, sign < 0 ? o1 : o0);
      wallFace(main, new Wall(a, b), 0, t + 0.06, g - 0.3, top, [], STONE);
    }
  }
}

/** Flat lamps on the side walls, over the middle of each flight and the landing, alternating sides. */
function lamps(main: MeshBuilder, p: Pit, P: (u: number, o: number) => V2, g: number, floor: number): void {
  const hw = p.width / 2;
  const n = Math.round(DEPTH / 0.155);
  const r = DEPTH / n;
  const at: [number, number][] = [];
  for (const [u0, u1] of p.flights) {
    const sign = u1 > u0 ? 1 : -1;
    for (const f of [0.3, 0.7]) {
      const u = u0 + sign * f * n * TREAD;
      at.push([u, g - (r * f * n) + 2.3]);
    }
  }
  const covered = p.flights.map(([u0, u1]) => [Math.min(u0, u1), Math.max(u0, u1)]);
  const lo = Math.max(...covered.map(([a, b]) => (a < 0.1 ? b : -Infinity)), 0);
  const hi = Math.min(...covered.map(([a, b]) => (b > p.len - 0.1 ? a : Infinity)), p.len);
  if (hi - lo > 2) at.push([(lo + hi) / 2 + (p.mouth.side === 'end' ? -0.6 : 2.6), floor + 2.3]);
  at.forEach(([u, y], k) => {
    const side = k % 2 ? 1 : -1;
    const w = side > 0 ? new Wall(P(u + 0.3, hw), P(u - 0.3, hw)) : new Wall(P(u - 0.3, -hw), P(u + 0.3, -hw));
    fbox(main, w, 0, 0.6, y, y + 0.14, 0, 0.05, GRAY);
    fbox(main, w, 0.03, 0.57, y + 0.02, y + 0.12, 0.05, 0.06, LAMP);
  });
}

/** Handrails down both walls of each flight, on brackets. */
function handrails(iron: MeshBuilder, p: Pit, P: (u: number, o: number) => V2, g: number): void {
  const hw = p.width / 2;
  const n = Math.round(DEPTH / 0.155);
  const r = DEPTH / n;
  iron.tag = [0, 0, 0, 0];
  for (const [u0, u1] of p.flights) {
    const sign = u1 > u0 ? 1 : -1;
    // The nosing line: g at u0, falling r a tread; the rail 0.9 m over it.
    const y = (u: number) => g - (r * Math.abs(u - u0)) / TREAD + 0.9;
    const a0 = u0 + sign * 0.35;
    const a1 = u0 + sign * (n * TREAD + 0.25);
    for (const o of [-hw + 0.07, hw - 0.07]) {
      const pa = P(a0, o);
      const pb = P(a1, o);
      rail(iron, [pa[0], y(a0), pa[1]], [pb[0], Math.max(y(a1), g - DEPTH + 0.9), pb[1]], 0.022);
      const k = Math.max(2, Math.round((n * TREAD) / 1.5));
      for (let i = 0; i <= k; i++) {
        const u = a0 + ((a1 - a0) * i) / k;
        const q = P(u, o + (o > 0 ? 0.04 : -0.04));
        iron.box(q[0], q[1], Math.max(y(u), g - DEPTH + 0.9) - 0.09, Math.max(y(u), g - DEPTH + 0.9) - 0.02, 0.025, 0.025);
      }
    }
  }
}

/** A round-ish iron bar from a to b (a square tube, which reads the same at this size). */
function rail(mb: MeshBuilder, a: V3, b: V3, r: number): void {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dz);
  if (len < 1e-3) return;
  const s: V2 = [-dz / len, dx / len];
  const q = (p: V3, o: number, y: number): V3 => [p[0] + s[0] * o, p[1] + y, p[2] + s[1] * o];
  const dy = b[1] - a[1];
  const L = Math.hypot(len, dy);
  mb.face([q(a, -r, r), q(b, -r, r), q(b, r, r), q(a, r, r)], [0, 1, 0], [[0, 0], [L, 0], [L, 0.1], [0, 0.1]]);
  mb.face([q(a, r, -r), q(b, r, -r), q(b, -r, -r), q(a, -r, -r)], [0, -1, 0], [[0, 0], [L, 0], [L, 0.1], [0, 0.1]]);
  mb.face([q(a, r, r), q(b, r, r), q(b, r, -r), q(a, r, -r)], [s[0], 0, s[1]], [[0, 0], [L, 0], [L, 0.1], [0, 0.1]]);
  mb.face([q(a, -r, -r), q(b, -r, -r), q(b, -r, r), q(a, -r, r)], [-s[0], 0, -s[1]], [[0, 0], [L, 0], [L, 0.1], [0, 0.1]]);
}

/** The flights of gray granite steps and the landing floor between and below them. */
function steps(main: MeshBuilder, p: Pit, P: (u: number, o: number) => V2, g: number, floor: number): void {
  const hw = p.width / 2;
  const rise = 0.155;
  const n = Math.round(DEPTH / rise);
  const r = DEPTH / n;
  main.tag = GRAY;
  const quad = (pts: V3[], nrm: V3, w: number, h: number) => main.face(pts, nrm, [[0, 0], [w, 0], [w, h], [0, h]]);
  const at = (u: number, o: number, y: number): V3 => {
    const [x, z] = P(u, o);
    return [x, y, z];
  };
  const covered: [number, number][] = [];
  for (const [u0, u1] of p.flights) {
    const sign = u1 > u0 ? 1 : -1;
    const fwd: V3 = [p.dir[0] * sign, 0, p.dir[1] * sign];
    for (let k = 0; k < n; k++) {
      const a = u0 + sign * k * TREAD;
      const b = u0 + sign * (k + 1) * TREAD;
      const yTop = g - (k + 1) * r;
      // The riser (facing back up the flight) and the tread.
      const riser = sign > 0 ? [at(a, -hw, yTop + r), at(a, hw, yTop + r), at(a, hw, yTop), at(a, -hw, yTop)] : [at(a, hw, yTop + r), at(a, -hw, yTop + r), at(a, -hw, yTop), at(a, hw, yTop)];
      quad(riser, fwd, p.width, r);
      const tread = sign > 0 ? [at(a, -hw, yTop), at(a, hw, yTop), at(b, hw, yTop), at(b, -hw, yTop)] : [at(a, hw, yTop), at(a, -hw, yTop), at(b, -hw, yTop), at(b, hw, yTop)];
      quad(tread, [0, 1, 0], p.width, TREAD);
    }
    covered.push(sign > 0 ? [u0, u0 + n * TREAD] : [u0 - n * TREAD, u0]);
  }
  // The floor wherever no flight stands.
  covered.sort((x, y) => x[0] - y[0]);
  let u = 0;
  const gaps: [number, number][] = [];
  for (const [a, b] of covered) {
    if (a > u + 0.01) gaps.push([u, a]);
    u = Math.max(u, b);
  }
  if (p.len > u + 0.01) gaps.push([u, p.len]);
  for (const [a, b] of gaps) {
    const pts = [at(a, -hw, floor), at(a, hw, floor), at(b, hw, floor), at(b, -hw, floor)];
    const ring2: V2[] = pts.map((q) => [q[0], q[2]]);
    if (ringArea(ring2) < 0) pts.reverse();
    quad(pts, [0, 1, 0], p.width, b - a);
  }
}
