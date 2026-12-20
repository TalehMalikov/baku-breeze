import { Group, Mesh } from 'three';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { academyIron, IRON, ironPanel } from './academyIron';
import { fbox, glass, moulding, pediment, reveal, segmentalArch, Wall, wallFace, wallPolygon, type Opening, type Tag } from './academyKit';
import { AK, CREAM, PANEL, academyMaterials, panelSize } from './academyMaterial';
import { MeshBuilder, offsetRing, pointedArch, ringArea, type V2, type V3 } from './meshBuilder';
import { nearOnly } from './nearOnly';
import { buildShamilFive } from './shamil5';
import { buildUnderpass, UNDERPASS_ON } from './underpass';

/**
 * Schools 132 and 134 (İstiqlaliyyət 33a), the former St. Nina girls'
 * gymnasium, on the north-east corner of Sheikh Shamil Street and
 * İstiqlaliyyət Street, opposite Icherisheher metro. Rebuilt after photos: a
 * long neoclassical block of cream limestone, three tall storeys under a
 * pale blue-grey mansard. The ground floor is channelled (rusticated), its
 * windows under flat arches with keystones; over a heavy string course a
 * balustrade runs the length of every street front; above it giant
 * pilasters frame round-arched windows and square windows over them, up to
 * a frieze with consoles and a deep cornice. Round-headed dormers line the
 * mansard. The corners stand forward as pavilions with tall roofs and big
 * arched gables; the middle of the İstiqlaliyyət front is a portico of four
 * engaged columns under a pediment with a carved cartouche, with three doors
 * under it and a small dome behind. A black iron fence runs along both curbs.
 *
 * The DriveAtBaku district draws no building here (its map leaves a bare
 * plaza), so this one stands on its pavement; with the district off, it
 * replaces OSM's box (way 217364414, whose outline it follows). Desktops
 * only: phones keep OSM's box, which costs them nothing new. Its meshes
 * also carry Şeyx Şamil 5 up the street (shamil5.ts), which shares its stone.
 */

/** OSM buildings drawn here instead of by the generic building code (desktops): the school and Şeyx Şamil 5. */
export const SCHOOL_REPLACED: readonly number[] = QUALITY.low ? [] : [217364414, 221060411];

/** OSM's outline (way 217364414), counterclockwise: a comb round a courtyard open to the west. */
const RING: V2[] = [
  [-582.3, -45.6], [-560.6, -39.4], [-542.0, -103.7], [-571.6, -112.2], [-585.8, -63.2], [-591.4, -64.8],
  [-577.2, -114.1], [-587.5, -117.0], [-583.0, -132.6], [-514.1, -112.8], [-541.3, -18.4], [-586.4, -31.4],
];

type EdgeKind = 'front' | 'end' | 'court';
/** What each edge (from ring[i] to ring[i + 1]) is: the three street fronts, plainer ends, the courtyard. */
const EDGES: EdgeKind[] = ['court', 'court', 'court', 'court', 'court', 'end', 'end', 'end', 'front', 'front', 'front', 'end'];
/** Ring corners that are pavilions: the north-west, north-east and south-east corners (on the streets). */
const PAVILION_CORNERS = new Set([8, 9, 10]);
/** The İstiqlaliyyət front, with the portico at its middle. */
const PORTICO_EDGE = 9;

/** Heights above the ground floor's level (Y0). */
const H = {
  plinth: 0.55,
  gfSill: 1.05,
  gfHead: 3.95,
  doorSpring: 3.35,
  gfTop: 5.0, // the string course's foot
  bal0: 5.42, // the balustrade's foot (on the string course)
  bal1: 6.45, // its handrail's top
  f1Spring: 8.8,
  band: 10.12,
  f2Sill: 10.9,
  f2Head: 13.15,
  cap0: 13.75, // pilaster capitals
  arch0: 14.35, // architrave
  frieze: 14.85,
  cornice: 15.55,
  roof0: 16.4, // the mansard's foot, on the cornice
  roof1: 19.9, // its top
  pavRoof: 21.5,
} as const;
/** The mansard's slope: rise over inset. */
const MANSARD_INSET = 1.4;
const PAV_INSET = 1.45;
/** Pavilions: their width along each face (three bays) and how far they stand forward. */
const PAV_W = 10.2;
const PAV_OUT = 0.35;
/** The portico: half its width, how far it stands forward, the column spacing. */
const PORT_HALF = 10.9;
const PORT_OUT = 0.4;
const COL_STEP = 3.4;

const WIN_W = 1.4;
const GF_W = 1.5;
const BAY = 3.3;

const T = (kind: number, a = 0, b = 0, c = 0): Tag => [kind, a, b, c];
/** Floodlight boost on the stone: the school is lit brighter than the Academy's default. */
const LIT = 0.6;
/** The ground floor is lit a little less than the floors over it, as in the night photos. */
const WALL = T(AK.wall, 0, CREAM, 0.2);
const TRIM = T(AK.trim, 0, CREAM, LIT);
const TIN = T(AK.tin);
const ROOF = T(AK.roof);

const STRING: V2[] = [[0, 0], [0.06, 0], [0.06, 0.08], [0.16, 0.14], [0.18, 0.24], [0.3, 0.3], [0.32, 0.36], [0.32, 0.42], [0, 0.44]];
const BAND: V2[] = [[0, 0], [0.07, 0.02], [0.09, 0.08], [0.09, 0.15], [0, 0.2]];
const CORNICE: V2[] = [
  [0, 0], [0.08, 0], [0.08, 0.1], [0.2, 0.18], [0.2, 0.3], [0.62, 0.42], [0.66, 0.48], [0.66, 0.62], [0.74, 0.7], [0.74, 0.8], [0, 0.85],
];
const SMALL_CORNICE: V2[] = [[0, 0], [0.1, 0.04], [0.14, 0.16], [0.36, 0.28], [0.4, 0.4], [0, 0.44]];
const PLINTH: V2[] = [[0, 0], [0.1, 0], [0.1, 0.42], [0.04, 0.5], [0, 0.55]];

interface Zone {
  u0: number;
  u1: number;
  kind: 'pav' | 'wing' | 'portico' | 'plain';
  /** How far the zone's wall stands forward of the edge. */
  out: number;
}

interface Ctx {
  main: MeshBuilder;
  detail: MeshBuilder;
  iron: MeshBuilder;
  terrain: Terrain;
  Y0: number;
}

export function createStNinaSchool(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'st-nina-school';
  if (QUALITY.low) return { group, footprints: [] };
  const { stone } = academyMaterials();
  const main = new MeshBuilder();
  const detail = new MeshBuilder();
  const iron = new MeshBuilder();
  iron.floodlit = false;
  const ring = RING.map((p) => [...p] as V2);
  if (ringArea(ring) < 0) throw new Error('school ring must be counterclockwise');

  // The ground floor's level: a little over the sidewalk at the portico's doors.
  const port = new Wall(ring[PORTICO_EDGE], ring[(PORTICO_EDGE + 1) % ring.length]);
  const Y0 = terrain.heightAt(...port.at(port.len / 2, 3)) + 0.45;
  const ctx: Ctx = { main, detail, iron, terrain, Y0 };

  const n = ring.length;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const w = new Wall(ring[i], ring[(i + 1) % n], s);
    s += w.len;
    buildEdge(ctx, w, i, zonesOf(i, w.len));
  }
  roofs(ctx, ring);
  fences(ctx);
  const houseFootprints = buildShamilFive(main, detail, iron, terrain);
  const pitFootprints = buildUnderpass(main, iron, terrain);

  const mainMesh = new Mesh(main.build(), stone);
  mainMesh.name = 'st-nina-school';
  mainMesh.castShadow = mainMesh.receiveShadow = true;
  group.add(mainMesh);
  if (detail.vertexCount) {
    const d = new Mesh(detail.build(), stone);
    d.name = 'st-nina-school-detail';
    d.castShadow = d.receiveShadow = true;
    group.add(nearOnly(d, 240, 0));
  }
  if (iron.vertexCount) {
    const m = new Mesh(iron.build(), academyIron());
    m.name = 'st-nina-school-iron';
    m.castShadow = true;
    group.add(nearOnly(m, 200, 0));
  }
  return { group, footprints: [footprintFromRing(ring), ...yardWallFootprints(), ...houseFootprints, ...pitFootprints] };
}

/** The zones along edge i: pavilions at its street corners, the portico, wings or plain wall between. */
function zonesOf(i: number, len: number): Zone[] {
  const kind = EDGES[i];
  const atStart = PAVILION_CORNERS.has(i);
  const atEnd = PAVILION_CORNERS.has((i + 1) % RING.length);
  const zones: Zone[] = [];
  const mid = kind === 'front' ? 'wing' : 'plain';
  let u = 0;
  if (atStart) {
    zones.push({ u0: -PAV_OUT, u1: PAV_W, kind: 'pav', out: PAV_OUT });
    u = PAV_W;
  }
  const end = atEnd ? len - PAV_W : len;
  if (i === PORTICO_EDGE) {
    const c = len / 2;
    zones.push({ u0: u, u1: c - PORT_HALF, kind: mid, out: 0 });
    zones.push({ u0: c - PORT_HALF, u1: c + PORT_HALF, kind: 'portico', out: PORT_OUT });
    zones.push({ u0: c + PORT_HALF, u1: end, kind: mid, out: 0 });
  } else {
    zones.push({ u0: u, u1: end, kind: mid, out: 0 });
  }
  if (atEnd) zones.push({ u0: end, u1: len + PAV_OUT, kind: 'pav', out: PAV_OUT });
  return zones;
}

/** A wall parallel to w, `o` meters out, with the same u. */
function shifted(w: Wall, o: number): Wall {
  return new Wall(w.at(0, o), w.at(w.len, o), w.s0);
}

/** Bay centres and pier lines of a zone. */
interface Layout {
  windows: number[];
  piers: number[];
  doors: number[];
  columns: number[];
}

function bayLayout(z: Zone): Layout {
  const len = z.u1 - z.u0;
  if (z.kind === 'pav') {
    // Three windows: coupled pilasters at the pavilion's edges, single ones between the windows.
    const a = z.u0 + (z.u0 < 0 ? PAV_OUT : 0);
    const b = z.u1 - (z.u0 < 0 ? 0 : PAV_OUT);
    const m = (a + b) / 2;
    return { windows: [m - 3, m, m + 3], piers: [a + 0.32, a + 0.86, m - 1.5, m + 1.5, b - 0.86, b - 0.32], doors: [], columns: [] };
  }
  if (z.kind === 'portico') {
    const c = (z.u0 + z.u1) / 2;
    const columns = [c - 1.5 * COL_STEP, c - 0.5 * COL_STEP, c + 0.5 * COL_STEP, c + 1.5 * COL_STEP];
    const inner = 1.5 * COL_STEP;
    const outer = PORT_HALF - 0.55;
    const pair = [inner + 1.45, outer - 1.45];
    return {
      windows: [c - pair[1], c - pair[0], c - COL_STEP, c, c + COL_STEP, c + pair[0], c + pair[1]],
      piers: [c - outer, c + outer],
      doors: [c - COL_STEP, c, c + COL_STEP],
      columns,
    };
  }
  const count = Math.max(1, Math.round(len / BAY));
  const pitch = len / count;
  const windows = Array.from({ length: count }, (_, k) => z.u0 + (k + 0.5) * pitch);
  // Coupled giant pilasters between the wing's bays (a single one at the building's plain corners).
  const piers = z.kind === 'wing' ? Array.from({ length: count + 1 }, (_, k) => z.u0 + k * pitch) : [];
  return { windows, piers, doors: [], columns: [] };
}

function buildEdge(ctx: Ctx, edge: Wall, i: number, zones: Zone[]): void {
  const { main, detail, terrain, Y0 } = ctx;
  const kind = EDGES[i];
  for (const z of zones) {
    const w = z.out ? shifted(edge, z.out) : edge;
    const lay = bayLayout(z);
    const ground = (u: number) => terrain.heightAt(...w.at(Math.min(Math.max(u, 0), w.len), 0.8));
    let gLow = Infinity;
    for (let k = 0; k <= 8; k++) gLow = Math.min(gLow, ground(z.u0 + ((z.u1 - z.u0) * k) / 8));
    const bottom = Math.min(gLow, Y0) - 0.7;
    const front = z.kind !== 'plain';
    const court = kind === 'court';

    // The returns where a pavilion or the portico stands forward of the wall either side.
    if (z.out > 0) {
      for (const [u, sign] of [[z.u0, -1], [z.u1, 1]] as const) {
        if (u <= 0.01 || u >= edge.len - 0.01) continue;
        const side = new Wall(edge.at(u, sign < 0 ? 0 : z.out), edge.at(u, sign < 0 ? z.out : 0));
        wallFace(main, side, 0, side.len, bottom, Y0 + H.cornice, [], WALL);
      }
      // Its top, between the cornice and the mansard's foot.
      fbox(main, edge, z.u0, z.u1, Y0 + H.cornice, Y0 + H.roof0, 0, z.out, TRIM);
    }
    // Wing pilasters where a forward neighbour has its own.
    const forwardAt = (u: number) => zones.some((o) => o !== z && o.out > 0 && (Math.abs(o.u0 - u) < 0.01 || Math.abs(o.u1 - u) < 0.01));
    if (z.kind === 'wing') {
      lay.piers = lay.piers
        .filter((u) => !forwardAt(u))
        .flatMap((u) => (u < 0.01 ? [u + 0.3] : u > edge.len - 0.01 ? [u - 0.3] : [u - 0.37, u + 0.37]));
    }

    // The ground floor: channelled stone, tall windows under flat arches, the portico's doors.
    main.ground = Y0 - 0.4;
    const gf: Opening[] = [];
    for (const uc of lay.windows) {
      if (lay.doors.some((d) => Math.abs(d - uc) < 0.1)) continue;
      const sill = Math.max(Y0 + H.gfSill, ground(uc) + 0.45);
      const op: Opening = { u0: uc - GF_W / 2, u1: uc + GF_W / 2, y0: sill, y1: Y0 + H.gfHead };
      gf.push(op);
      reveal(main, w, op, 0.34, TRIM);
      glass(main, w, op, 0.3, AK.glass, false, true);
      // The flat arch: a band of voussoirs over the head, its keystone standing proud.
      fbox(main, w, op.u0 - 0.22, op.u1 + 0.22, op.y1, op.y1 + 0.52, 0, 0.04, TRIM);
      keystone(detail, w, uc, op.y1, 0.44, 0.68, 0.13);
      fbox(detail, w, op.u0 - 0.12, op.u1 + 0.12, op.y0 - 0.12, op.y0, 0, 0.1, TRIM);
    }
    for (const uc of lay.doors) {
      const dw = 1.6;
      const op: Opening = { u0: uc - dw / 2, u1: uc + dw / 2, y0: Math.max(ground(uc), Y0 - 0.3), y1: Y0 + H.doorSpring, rise: dw / 2 };
      gf.push(op);
      reveal(main, w, op, 0.5, TRIM, false);
      glass(main, w, op, 0.46, AK.door, false, true);
      keystone(detail, w, uc, op.y1 + dw / 2, 0.42, 0.72, 0.1);
      // Steps up to the door.
      fbox(main, w, op.u0 - 0.4, op.u1 + 0.4, op.y0 - 0.3, Y0 - 0.1, 0, 0.9, TRIM);
    }
    wallFace(main, w, z.u0, z.u1, bottom, Y0 + H.gfTop, gf, WALL);
    moulding(main, w, z.u0, z.u1, Math.min(gLow, Y0) - 0.1 + 0.0, PLINTH.map(([o, y]) => [o, y * ((Y0 + H.plinth - Math.min(gLow, Y0) + 0.1) / 0.55)] as V2), TRIM);
    moulding(main, w, z.u0, z.u1, Y0 + H.gfTop, court ? BAND : STRING, TRIM);

    // The upper floors: smooth stone, arched windows on the first floor, square ones over them.
    main.ground = Y0 + H.bal0 - 0.3;
    detail.ground = main.ground;
    const up: Opening[] = [];
    const yTop = Y0 + H.cornice;
    for (const uc of lay.windows) {
      const archTop = front && !court;
      const f1: Opening = archTop
        ? { u0: uc - WIN_W / 2, u1: uc + WIN_W / 2, y0: Y0 + H.bal1, y1: Y0 + H.f1Spring, rise: WIN_W / 2 }
        : { u0: uc - WIN_W / 2, u1: uc + WIN_W / 2, y0: Y0 + 6.6, y1: Y0 + 9.3 };
      const f2: Opening = { u0: uc - WIN_W / 2, u1: uc + WIN_W / 2, y0: Y0 + H.f2Sill, y1: Y0 + H.f2Head };
      for (const op of [f1, f2]) {
        up.push(op);
        reveal(main, w, op, 0.24, TRIM);
        glass(main, w, op, 0.2, AK.glass, false, true);
      }
      if (archTop) {
        // An architrave round the arch and a keystone; a frame, sill and hood on the square window.
        archFrame(detail, w, f1, 0.13, 0.06);
        keystone(detail, w, uc, f1.y1 + WIN_W / 2, 0.26, 0.42, 0.1);
        frame(detail, w, f2, 0.12, 0.06);
        fbox(detail, w, f2.u0 - 0.3, f2.u1 + 0.3, f2.y1 + 0.12, f2.y1 + 0.28, 0, 0.17, TRIM);
        fbox(detail, w, f2.u0 - 0.12, f2.u1 + 0.12, f2.y0 - 0.1, f2.y0, 0, 0.1, TRIM);
        // A sunk panel under the square window.
        fbox(detail, w, f2.u0, f2.u1, f2.y0 - 0.62, f2.y0 - 0.16, 0, 0.025, TRIM);
      } else {
        for (const op of [f1, f2]) fbox(detail, w, op.u0 - 0.08, op.u1 + 0.08, op.y0 - 0.09, op.y0, 0, 0.08, TRIM);
      }
    }
    wallFace(main, w, z.u0, z.u1, Y0 + H.gfTop, yTop, up, TRIM);
    moulding(main, w, z.u0, z.u1, Y0 + H.band, BAND, TRIM);

    if (front) {
      balustrade(ctx, w, z, lay);
      for (const u of lay.piers) pilaster(ctx, w, u, z.kind === 'portico' ? 0.36 : 0.22);
      for (const u of lay.columns) column(ctx, w, u);
    }

    // The entablature: architrave, a frieze with consoles, the cornice.
    main.ground = Y0 + 13.2;
    detail.ground = main.ground;
    if (!court) {
      fbox(main, w, z.u0, z.u1, Y0 + H.arch0, Y0 + H.frieze, 0, 0.2, TRIM);
      fbox(main, w, z.u0, z.u1, Y0 + H.arch0 + 0.18, Y0 + H.arch0 + 0.24, 0.2, 0.24, TRIM);
      for (let u = z.u0 + 0.45; u < z.u1 - 0.3; u += 0.9) fbox(detail, w, u - 0.09, u + 0.09, Y0 + H.frieze + 0.12, Y0 + H.cornice, 0, 0.32, TRIM);
      moulding(main, w, z.u0, z.u1, Y0 + H.cornice, CORNICE, TRIM);
    } else {
      moulding(main, w, z.u0, z.u1, Y0 + H.cornice + 0.3, SMALL_CORNICE, TRIM);
      wallFace(main, w, z.u0, z.u1, yTop, Y0 + H.roof0, [], TRIM);
    }
    if (!court) wallFace(main, w, z.u0, z.u1, yTop, Y0 + H.roof0, [], TRIM, -0.02);

    // Dormers in the mansard over the wing and plain bays (the pavilions have their gables, the portico its pediment).
    if (z.kind === 'wing' || (z.kind === 'plain' && kind === 'end')) {
      for (const uc of lay.windows) dormer(ctx, edge, uc, false);
    } else if (z.kind === 'portico') {
      const c = (z.u0 + z.u1) / 2;
      for (const uc of lay.windows) if (Math.abs(uc - c) > 6.5) dormer(ctx, edge, uc, false);
      portico(ctx, w, c);
    } else if (z.kind === 'pav') {
      const a = z.u0 + (z.u0 < 0 ? PAV_OUT : 0);
      const b = z.u1 - (z.u0 < 0 ? 0 : PAV_OUT);
      gable(ctx, w, (a + b) / 2);
    }
    main.ground = Y0 - 0.4;
    detail.ground = main.ground;
  }
}

/** A keystone: a tapered block centred at u, standing on the arch's crown at `apex`. */
function keystone(mb: MeshBuilder, w: Wall, u: number, apex: number, wTop: number, h: number, o: number): void {
  mb.tag = TRIM;
  const wb = wTop * 0.72;
  const top = apex - 0.03 + h;
  const q = (uu: number, y: number, oo: number) => w.p3(uu, y, oo);
  const pts: V2[] = [[u - wb / 2, top - h], [u + wb / 2, top - h], [u + wTop / 2, top], [u - wTop / 2, top]];
  wallPolygon(mb, w, pts, TRIM, o);
  // Its sides and top.
  for (let k = 0; k < 4; k++) {
    const [ua, ya] = pts[k];
    const [ub, yb] = pts[(k + 1) % 4];
    const du = ub - ua;
    const dy = yb - ya;
    const l = Math.hypot(du, dy);
    const nrm: V3 = [w.dir[0] * (dy / l) + 0, -du / l, w.dir[1] * (dy / l)];
    mb.face([q(ua, ya, 0), q(ub, yb, 0), q(ub, yb, o), q(ua, ya, o)], nrm, [[0, 0], [l, 0], [l, o], [0, o]]);
  }
}

/** A flat architrave round a square opening, `bw` wide and `o` proud. */
function frame(mb: MeshBuilder, w: Wall, op: Opening, bw: number, o: number): void {
  fbox(mb, w, op.u0 - bw, op.u0, op.y0, op.y1 + bw, 0, o, TRIM);
  fbox(mb, w, op.u1, op.u1 + bw, op.y0, op.y1 + bw, 0, o, TRIM);
  fbox(mb, w, op.u0, op.u1, op.y1, op.y1 + bw, 0, o, TRIM);
}

/** An architrave round a round-arched opening: jambs and a band following the arch. */
function archFrame(mb: MeshBuilder, w: Wall, op: Opening, bw: number, o: number): void {
  fbox(mb, w, op.u0 - bw, op.u0, op.y0, op.y1, 0, o, TRIM);
  fbox(mb, w, op.u1, op.u1 + bw, op.y0, op.y1, 0, o, TRIM);
  const r0 = (op.u1 - op.u0) / 2;
  const r1 = r0 + bw;
  const c = (op.u0 + op.u1) / 2;
  const steps = 10;
  mb.tag = TRIM;
  for (let k = 0; k < steps; k++) {
    const a0 = Math.PI - (Math.PI * k) / steps;
    const a1 = Math.PI - (Math.PI * (k + 1)) / steps;
    const p = (r: number, a: number): V2 => [c + Math.cos(a) * r, op.y1 + Math.sin(a) * r];
    wallPolygon(mb, w, [p(r0, a0), p(r0, a1), p(r1, a1), p(r1, a0)], TRIM, o);
    // The band's outer edge.
    const [ua, ya] = p(r1, a0);
    const [ub, yb] = p(r1, a1);
    const am = (a0 + a1) / 2;
    mb.face([w.p3(ua, ya, 0), w.p3(ub, yb, 0), w.p3(ub, yb, o), w.p3(ua, ya, o)], [w.dir[0] * Math.cos(am), Math.sin(am), w.dir[1] * Math.cos(am)], [[0, 0], [1, 0], [1, o], [0, o]]);
  }
}

/** The balustrade on the string course: pedestals under the pilasters and columns, balusters between, a handrail. */
function balustrade(ctx: Ctx, w: Wall, z: Zone, lay: Layout): void {
  const { main, detail, Y0 } = ctx;
  const y0 = Y0 + H.bal0;
  const y1 = Y0 + H.bal1;
  // One pedestal under each pilaster or coupled pair, a deeper one under each column.
  const peds: { u0: number; u1: number; o: number }[] = [];
  for (const u of [...lay.piers].sort((p, q) => p - q)) {
    const last = peds[peds.length - 1];
    if (last && u - 0.34 - last.u1 < 0.3) last.u1 = u + 0.34;
    else peds.push({ u0: u - 0.34, u1: u + 0.34, o: 0.34 });
  }
  for (const u of lay.columns) peds.push({ u0: u - 0.55, u1: u + 0.55, o: 0.95 });
  peds.sort((p, q) => p.u0 - q.u0);
  // The rails run the zone's length; the pedestals stand over them.
  fbox(main, w, z.u0, z.u1, y0, y0 + 0.13, 0, 0.27, TRIM);
  fbox(main, w, z.u0, z.u1, y1 - 0.16, y1, 0, 0.3, TRIM);
  for (const p of peds) fbox(main, w, p.u0, p.u1, y0, y1 + 0.04, 0, p.o, TRIM);
  // Balusters between the pedestals.
  const gaps: V2[] = [];
  let at = z.u0 + 0.25;
  for (const p of peds) {
    gaps.push([at, p.u0 - 0.12]);
    at = p.u1 + 0.12;
  }
  gaps.push([at, z.u1 - 0.25]);
  for (const [a, b] of gaps) {
    if (b - a < 0.3) continue;
    const count = Math.max(1, Math.round((b - a) / 0.27));
    const step = (b - a) / count;
    for (let j = 0; j <= count; j++) baluster(detail, w, a + j * step, y0 + 0.13, y1 - 0.16, 0.14);
  }
}

const BALUSTER: [number, number][] = [
  [0.07, 0], [0.07, 0.08], [0.038, 0.15], [0.072, 0.38], [0.03, 0.62], [0.058, 0.68], [0.058, 1],
];

/** A turned baluster's front half (the wall hides the back), centred at u, `oc` out from the wall. */
function baluster(mb: MeshBuilder, w: Wall, u: number, y0: number, y1: number, oc: number): void {
  mb.tag = TRIM;
  const h = y1 - y0;
  const seg = 4;
  const c = w.at(u, oc);
  const pts = BALUSTER.map(([r, t]) => [r, y0 + (t < 1 ? t * 0.76 : 1) * h] as [number, number]);
  pts[pts.length - 1][1] = y1;
  for (let k = 0; k < seg; k++) {
    const t0 = -Math.PI / 2 + (Math.PI * k) / seg;
    const t1 = -Math.PI / 2 + (Math.PI * (k + 1)) / seg;
    const dir = (t: number): V2 => [w.out[0] * Math.cos(t) + w.dir[0] * Math.sin(t), w.out[1] * Math.cos(t) + w.dir[1] * Math.sin(t)];
    const d0 = dir(t0);
    const d1 = dir(t1);
    const dm = dir((t0 + t1) / 2);
    for (let j = 0; j + 1 < pts.length; j++) {
      const [ra, ya] = pts[j];
      const [rb, yb] = pts[j + 1];
      const P = (d: V2, r: number, y: number): V3 => [c[0] + d[0] * r, y, c[1] + d[1] * r];
      const slope = (ra - rb) / Math.max(yb - ya, 1e-3);
      mb.face([P(d0, ra, ya), P(d1, ra, ya), P(d1, rb, yb), P(d0, rb, yb)], [dm[0], slope * 0.6, dm[1]], [[0, ya], [0.05, ya], [0.05, yb], [0, yb]]);
    }
  }
}

/** A giant pilaster from the balustrade to the architrave: base, shaft, capital. */
function pilaster(ctx: Ctx, w: Wall, u: number, hw = 0.22): void {
  const { main, detail, Y0 } = ctx;
  fbox(main, w, u - hw, u + hw, Y0 + H.bal1, Y0 + H.cap0, 0, 0.17, TRIM);
  fbox(detail, w, u - hw - 0.07, u + hw + 0.07, Y0 + H.bal1, Y0 + H.bal1 + 0.28, 0, 0.23, TRIM);
  // A simplified Corinthian capital: a carved bell under a square abacus.
  const cw = hw + 0.07;
  wallPolygon(detail, w, [[u - hw, Y0 + H.cap0], [u + hw, Y0 + H.cap0], [u + cw, Y0 + H.arch0 - 0.12], [u - cw, Y0 + H.arch0 - 0.12]], T(AK.carve, PANEL.rosette, 0, LIT), 0.21, (uu, y) => {
    const [pw] = panelSize(PANEL.rosette);
    return [((uu - u + cw) / (2 * cw)) * pw, ((y - Y0 - H.cap0) / (2 * cw)) * pw];
  });
  fbox(main, w, u - cw - 0.03, u + cw + 0.03, Y0 + H.cap0, Y0 + H.arch0 - 0.12, 0, 0.2, TRIM);
  fbox(main, w, u - cw - 0.08, u + cw + 0.08, Y0 + H.arch0 - 0.12, Y0 + H.arch0, 0, 0.26, TRIM);
}

/** An engaged column of the portico, from its pedestal on the balustrade to the architrave. */
function column(ctx: Ctx, w: Wall, u: number): void {
  const { main, Y0 } = ctx;
  const [cx, cz] = w.at(u, 0.3);
  const y0 = Y0 + H.bal1 + 0.04;
  const y1 = Y0 + H.cap0;
  const r = 0.4;
  main.tag = TRIM;
  main.lathe(cx, cz, [
    { r: 0.52, y: y0 },
    { r: 0.52, y: y0 + 0.12 },
    { r: 0.47, y: y0 + 0.2 },
    { r: 0.49, y: y0 + 0.28 },
    { r, y: y0 + 0.36 },
    { r: r * 0.99, y: y0 + (y1 - y0) * 0.35 },
    { r: r * 0.88, y: y1 - 0.15 },
    { r: r * 0.94, y: y1 - 0.08 },
    { r: r * 0.94, y: y1 },
    // The capital's bell, flaring to the abacus.
    { r: r * 0.95, y: y1 + 0.02 },
    { r: r * 1.25, y: Y0 + H.arch0 - 0.14 },
  ], 16);
  fbox(main, w, u - 0.62, u + 0.62, Y0 + H.arch0 - 0.14, Y0 + H.arch0, 0, 0.9, TRIM);
}

/** The pediment over the portico's columns, with a carved cartouche, and the little roof behind it. */
function portico(ctx: Ctx, w: Wall, c: number): void {
  const { main, detail, Y0 } = ctx;
  // The entablature breaks forward over the columns.
  const e0 = c - 1.5 * COL_STEP - 0.75;
  const e1 = c + 1.5 * COL_STEP + 0.75;
  fbox(main, w, e0, e1, Y0 + H.arch0, Y0 + H.cornice, 0, 0.85, TRIM);
  moulding(main, shifted(w, 0.85), e0, e1, Y0 + H.cornice, CORNICE, TRIM);
  for (let u = e0 + 0.4; u < e1 - 0.3; u += 0.8) fbox(detail, w, u - 0.09, u + 0.09, Y0 + H.frieze + 0.12, Y0 + H.cornice, 0.85, 1.02, TRIM);
  const y = Y0 + H.roof0;
  const hw = (e1 - e0) / 2 + 0.3;
  const rise = 3.1;
  // The tympanum, set back, and its raking cornices.
  pediment(main, w, c, hw, y, rise, 0, 0.95, TRIM);
  const k = Math.hypot(hw, rise);
  for (const side of [-1, 1]) {
    const a: V2 = [c + side * (hw + 0.2), y - 0.05];
    const b: V2 = [c, y + rise + 0.25];
    // A raking cornice: a slab along the slope standing out from the tympanum.
    const q = (p: V2, dy: number, o: number) => w.p3(p[0], p[1] + dy, o);
    main.tag = TRIM;
    main.face([q(a, 0.32, 0), q(b, 0.32, 0), q(b, 0.32, 1.25), q(a, 0.32, 1.25)], [w.dir[0] * -side * 0.55, 0.83, w.dir[1] * -side * 0.55], [[0, 0], [k, 0], [k, 1.25], [0, 1.25]]);
    main.face([q(a, 0, 1.25), q(b, 0, 1.25), q(b, 0.32, 1.25), q(a, 0.32, 1.25)], w.n3, [[w.s0 + a[0], a[1]], [w.s0 + b[0], b[1]], [w.s0 + b[0], b[1] + 0.32], [w.s0 + a[0], a[1] + 0.32]]);
    main.face([q(a, 0, 0.95), q(b, 0, 0.95), q(b, 0, 1.25), q(a, 0, 1.25)], [w.dir[0] * side * 0.55, -0.83, w.dir[1] * side * 0.55], [[0, 0], [k, 0], [k, 0.3], [0, 0.3]]);
    // The pediment's little roof, back into the mansard.
    main.tag = TIN;
    main.face([q(a, 0.32, 0), q(b, 0.32, 0), q(b, 0.32 - 1.6, -4.0), q(a, 0.32 - 1.6, -4.0)], [w.out[0] * 0.3 + w.dir[0] * -side * 0.5, 0.8, w.out[1] * 0.3 + w.dir[1] * -side * 0.5], [[0, 0], [k, 0], [k, 4.3], [0, 4.3]]);
  }
  // The cartouche in the tympanum.
  const [pw, ph] = panelSize(PANEL.relief);
  const cw = 3.2;
  const ch = (cw * ph) / pw;
  wallPolygon(detail, w, [[c - cw / 2, y + 0.35], [c + cw / 2, y + 0.35], [c + cw / 2, y + 0.35 + ch], [c - cw / 2, y + 0.35 + ch]], T(AK.carve, PANEL.relief, 0, LIT), 0.97, (u, yy) => [((u - c + cw / 2) / cw) * pw, ((yy - y - 0.35) / ch) * ph]);
  // The dome behind it, over the middle of the wing.
  dome(ctx, w.at(c, -11.5));
}

/** The small dome on the roof behind the pediment: a drum, a ribbed metal cupola, a lantern and a spire. */
function dome(ctx: Ctx, at: V2): void {
  const { main, detail, Y0 } = ctx;
  const [cx, cz] = at;
  const y = Y0 + H.roof1 - 0.3;
  const r = 2.4;
  main.tag = TRIM;
  main.lathe(cx, cz, [
    { r: r + 0.2, y },
    { r: r + 0.2, y: y + 0.4 },
    { r, y: y + 0.45 },
    { r, y: y + 1.5 },
    { r: r + 0.25, y: y + 1.62 },
    { r: r + 0.25, y: y + 1.78 },
    { r: r - 0.05, y: y + 1.8 },
  ], 16, { faceted: true });
  const prof: { r: number; y: number }[] = [];
  for (let k = 0; k <= 6; k++) {
    const t = (k / 6) * (Math.PI / 2);
    prof.push({ r: (r - 0.05) * Math.cos(t) + (k === 6 ? 0.45 : 0), y: y + 1.8 + 2.4 * Math.sin(t) });
  }
  main.tag = TIN;
  main.lathe(cx, cz, prof, 16, { faceted: true });
  main.tag = TRIM;
  main.lathe(cx, cz, [
    { r: 0.5, y: y + 4.15 },
    { r: 0.5, y: y + 4.9 },
    { r: 0.62, y: y + 5.0 },
    { r: 0.0, y: y + 5.45 },
  ], 8, { faceted: true });
  detail.tag = TIN;
  detail.lathe(cx, cz, [
    { r: 0.07, y: y + 5.35 },
    { r: 0.04, y: y + 6.9 },
    { r: 0.0, y: y + 7.0 },
  ], 6);
}

/** The mansard round the whole building, the pavilions' tall roofs over the corners. */
function roofs(ctx: Ctx, ring: V2[]): void {
  const { main, Y0 } = ctx;
  const y0 = Y0 + H.roof0;
  const y1 = Y0 + H.roof1;
  const inner = offsetRing(ring, -MANSARD_INSET);
  const n = ring.length;
  let s = 0;
  main.tag = TIN;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const c = inner[(i + 1) % n];
    const d = inner[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const out: V2 = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
    const slant = Math.hypot(MANSARD_INSET, y1 - y0);
    const nrm: V3 = [out[0] * (y1 - y0) / slant, MANSARD_INSET / slant, out[1] * (y1 - y0) / slant];
    main.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [c[0], y1, c[1]], [d[0], y1, d[1]]], nrm, [[s, 0], [s + len, 0], [s + len, slant], [s, slant]]);
    s += len;
  }
  main.tag = ROOF;
  main.cap(inner, y1, true);
  // A low cresting rail round the flat top.
  // The pavilions: a square over each corner, its roof steeper and taller.
  for (const i of PAVILION_CORNERS) {
    const v = ring[i];
    const pin = ring[(i - 1 + n) % n];
    const pout = ring[(i + 1) % n];
    const dIn = norm2([v[0] - pin[0], v[1] - pin[1]]);
    const dOut = norm2([pout[0] - v[0], pout[1] - v[1]]);
    const oIn: V2 = [dIn[1], -dIn[0]];
    const oOut: V2 = [dOut[1], -dOut[0]];
    const c0: V2 = [v[0] + (oIn[0] + oOut[0]) * PAV_OUT, v[1] + (oIn[1] + oOut[1]) * PAV_OUT];
    const L = PAV_W + PAV_OUT;
    const sq: V2[] = [c0, [c0[0] + dOut[0] * L, c0[1] + dOut[1] * L], [c0[0] + dOut[0] * L - dIn[0] * L, c0[1] + dOut[1] * L - dIn[1] * L], [c0[0] - dIn[0] * L, c0[1] - dIn[1] * L]];
    const square = ringArea(sq) < 0 ? sq.reverse() : sq;
    pavilionRoof(ctx, square, y0, Y0 + H.pavRoof);
  }
}

function norm2(v: V2): V2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

function pavilionRoof(ctx: Ctx, sq: V2[], y0: number, y1: number): void {
  const { main, iron } = ctx;
  const inner = offsetRing(sq, -PAV_INSET);
  main.tag = TIN;
  for (let i = 0; i < 4; i++) {
    const a = sq[i];
    const b = sq[(i + 1) % 4];
    const c = inner[(i + 1) % 4];
    const d = inner[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const out: V2 = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
    const slant = Math.hypot(PAV_INSET, y1 - y0);
    const nrm: V3 = [out[0] * (y1 - y0) / slant, PAV_INSET / slant, out[1] * (y1 - y0) / slant];
    main.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [c[0], y1, c[1]], [d[0], y1, d[1]]], nrm, [[0, 0], [len, 0], [len, slant], [0, slant]]);
  }
  main.cap(inner, y1, true);
  // Iron cresting round the top.
  for (let i = 0; i < 4; i++) {
    const a = inner[i];
    const b = inner[(i + 1) % 4];
    ironPanel(iron, [a[0], y1, a[1]], [b[0], y1, b[1]], y1, y1 + 0.5, IRON.cresting);
  }
}

/** A round-headed dormer on the mansard over bay u of edge w. */
function dormer(ctx: Ctx, w: Wall, u: number, big: boolean): void {
  const { Y0 } = ctx;
  const hw = big ? 1.1 : 0.72;
  const y0 = Y0 + H.roof0;
  const spring = y0 + (big ? 2.3 : 1.85);
  roundedDormer(ctx, w, u, hw, y0, spring, hw, MANSARD_INSET / (H.roof1 - H.roof0), 0, { hw: big ? 0.55 : 0.36, y0: y0 + 0.45, spring: spring, rise: big ? 0.55 : 0.36 });
}

/**
 * A dormer standing on the cornice at u: a stone front (its top an arc of `rise` over `spring`)
 * with an arched window, cheeks back to the roof slope (which runs back `k` meters per meter up
 * from the front's foot), and a barrel roof into the slope.
 */
function roundedDormer(
  ctx: Ctx,
  w: Wall,
  u: number,
  hw: number,
  y0: number,
  spring: number,
  rise: number,
  k: number,
  o: number,
  win: { hw: number; y0: number; spring: number; rise: number },
): void {
  const { main, detail } = ctx;
  main.ground = y0 - 3;
  const round = Math.abs(rise - hw) < 1e-3;
  const arc = round ? pointedArch(2 * hw, hw, 10) : segmentalArch(2 * hw, rise, 8);
  const front = shifted(w, o);
  // The front: a panel round the window.
  const wu0 = u - win.hw;
  const wu1 = u + win.hw;
  const ws = win.spring;
  wallPolygon(main, front, [[u - hw, y0], [u + hw, y0], [u + hw, win.y0], [u - hw, win.y0]], TRIM);
  wallPolygon(main, front, [[u - hw, win.y0], [wu0, win.y0], [wu0, ws], [u - hw, spring]], TRIM);
  wallPolygon(main, front, [[wu1, win.y0], [u + hw, win.y0], [u + hw, spring], [wu1, ws]], TRIM);
  // Between the window's arch and the front's: strips from one to the other.
  const warc = Math.abs(win.rise - win.hw) < 1e-3 ? pointedArch(2 * win.hw, win.hw, 10) : segmentalArch(2 * win.hw, win.rise, 8);
  const N = 10;
  const at = (pts: V2[], t: number): V2 => {
    const f = t * (pts.length - 1);
    const i0 = Math.min(Math.floor(f), pts.length - 2);
    const r = f - i0;
    return [pts[i0][0] + (pts[i0 + 1][0] - pts[i0][0]) * r, pts[i0][1] + (pts[i0 + 1][1] - pts[i0][1]) * r];
  };
  for (let j = 0; j < N; j++) {
    const t0 = j / N;
    const t1 = (j + 1) / N;
    const o0 = at(arc, t0);
    const o1 = at(arc, t1);
    const i0 = at(warc, t0);
    const i1 = at(warc, t1);
    wallPolygon(main, front, [[u + i0[0], ws + i0[1]], [u + i1[0], ws + i1[1]], [u + o1[0], spring + o1[1]], [u + o0[0], spring + o0[1]]], TRIM);
  }
  const op: Opening = { u0: wu0, u1: wu1, y0: win.y0, y1: ws, rise: win.rise, segment: Math.abs(win.rise - win.hw) > 1e-3 };
  reveal(main, front, op, 0.14, TRIM);
  glass(main, front, op, 0.12, AK.glass, false, true);
  // A moulded hood along the top and a little keystone.
  if (detail) keystone(detail, front, u, spring + rise, 0.24, 0.36, 0.08);
  // The cheeks, back to the slope.
  const depthAt = (y: number) => (y - y0) * k + 0.02;
  for (const side of [-1, 1]) {
    const uu = u + side * hw;
    const pts: V3[] = [front.p3(uu, y0, 0), front.p3(uu, spring, 0), front.p3(uu, spring, -depthAt(spring))];
    main.tag = TRIM;
    main.face(pts, [front.dir[0] * side, 0, front.dir[1] * side], [[0, y0], [0, spring], [depthAt(spring), spring]]);
  }
  // The barrel roof, back into the slope.
  main.tag = TIN;
  const back = depthAt(spring + rise) + 0.5;
  for (let j = 0; j + 1 < arc.length; j++) {
    const [ua, ya] = arc[j];
    const [ub, yb] = arc[j + 1];
    const nu = yb - ya;
    const ny = -(ub - ua);
    const l = Math.hypot(nu, ny) || 1;
    const nrm: V3 = [front.dir[0] * (-nu / l), -ny / l, front.dir[1] * (-nu / l)];
    main.face([front.p3(u + ua, spring + ya + 0.04, 0.06), front.p3(u + ub, spring + yb + 0.04, 0.06), front.p3(u + ub, spring + yb + 0.04, -back), front.p3(u + ua, spring + ya + 0.04, -back)], nrm, [[j * 0.3, 0], [(j + 1) * 0.3, 0], [(j + 1) * 0.3, back], [j * 0.3, back]]);
  }
}

/** A pavilion's arched gable over the cornice, with a big round-arched window. */
function gable(ctx: Ctx, w: Wall, u: number): void {
  const { Y0 } = ctx;
  const hw = 2.6;
  const y0 = Y0 + H.roof0;
  const spring = y0 + 2.6;
  roundedDormer(ctx, w, u, hw, y0, spring, 1.25, PAV_INSET / (H.pavRoof - H.roof0), 0, { hw: 0.75, y0: y0 + 0.5, spring: y0 + 2.4, rise: 0.75 });
  // Scrolls at its feet.
  fbox(ctx.detail, w, u - hw - 0.55, u - hw, y0, y0 + 0.9, 0, 0.3, TRIM);
  fbox(ctx.detail, w, u + hw, u + hw + 0.55, y0, y0 + 0.9, 0, 0.3, TRIM);
}

/**
 * The black iron fence along the curbs in front of the İstiqlaliyyət and
 * Sheikh Shamil fronts (posts with ball finials, panels of bars with a band
 * of rings), with the yard wall and gate across the gap west of the school.
 */
const FENCES: { edge: number; o: number; u0: number; u1: number }[] = [
  { edge: 9, o: 5.15, u0: 3.0, u1: UNDERPASS_ON ? 83.8 : 94.6 },
  { edge: 10, o: 5.9, u0: 4.2, u1: 46.9 },
];
/** The yard: between the school's south-west corner and the next house's south-east corner. */
const YARD: [V2, V2] = [[-586.4, -31.4], [-608.6, -34.8]];

function fences(ctx: Ctx): void {
  const { iron, terrain, main } = ctx;
  for (const f of FENCES) {
    const a = RING[f.edge];
    const b = RING[(f.edge + 1) % RING.length];
    const w = new Wall(a, b);
    const n = Math.max(1, Math.round((f.u1 - f.u0) / 2.3));
    const step = (f.u1 - f.u0) / n;
    for (let k = 0; k <= n; k++) {
      const u = f.u0 + k * step;
      const [x, z] = w.at(u, f.o);
      const y = terrain.heightAt(x, z);
      iron.tag = [0, 0, 0, 0];
      iron.box(x, z, y, y + 1.12, 0.07, 0.07, Math.atan2(w.dir[1], w.dir[0]));
      iron.lathe(x, z, [{ r: 0.0, y: y + 1.1 }, { r: 0.055, y: y + 1.14 }, { r: 0.055, y: y + 1.19 }, { r: 0.0, y: y + 1.24 }], 6);
      if (k === n) break;
      const [x1, z1] = w.at(u + step, f.o);
      const y1 = terrain.heightAt(x1, z1);
      const lo = Math.min(y, y1);
      ironPanel(iron, [x, lo, z], [x1, lo, z1], lo + 0.06, lo + 1.02, IRON.street);
    }
  }
  // The yard wall: a limestone plinth with piers, iron grilles between them, and a gate in the middle.
  const yard = new Wall(YARD[0], YARD[1]);
  const piers = 9;
  const step = yard.len / (piers - 1);
  main.ground = terrain.heightAt(...yard.at(yard.len / 2)) - 0.2;
  for (let k = 0; k < piers; k++) {
    const u = k * step;
    const [x, z] = yard.at(u);
    const y = terrain.heightAt(x, z);
    const gatePost = k === 4 || k === 5;
    main.tag = TRIM;
    main.box(x, z, y - 0.4, y + (gatePost ? 2.6 : 2.1), 0.55, 0.55, Math.atan2(yard.dir[1], yard.dir[0]));
    main.box(x, z, y + (gatePost ? 2.6 : 2.1), y + (gatePost ? 2.78 : 2.24), 0.68, 0.68, Math.atan2(yard.dir[1], yard.dir[0]));
    if (k === piers - 1) break;
    const [x1, z1] = yard.at(u + step);
    const y1 = terrain.heightAt(x1, z1);
    const lo = Math.min(y, y1);
    const gate = k === 4;
    if (!gate) {
      // The plinth wall between piers.
      const pw = new Wall(yard.at(u + 0.27, 0.2), yard.at(u + step - 0.27, 0.2));
      fbox(main, pw, 0, pw.len, lo - 0.4, lo + 0.6, -0.4, 0, TRIM, true);
      fbox(main, pw, -0.04, pw.len + 0.04, lo + 0.6, lo + 0.7, -0.44, 0.04, TRIM);
    }
    const pa = yard.at(u + 0.27, 0);
    const pb = yard.at(u + step - 0.27, 0);
    ironPanel(iron, [pa[0], lo, pa[1]], [pb[0], lo, pb[1]], gate ? lo + 0.05 : lo + 0.7, gate ? lo + 2.3 : lo + 1.95, gate ? IRON.railing : IRON.street);
  }
}

function yardWallFootprints(): Footprint[] {
  const yard = new Wall(YARD[0], YARD[1]);
  // The wall itself, less the gate's span.
  const step = yard.len / 8;
  const box = (u0: number, u1: number): V2[] => [yard.at(u0, 0.3), yard.at(u1, 0.3), yard.at(u1, -0.3), yard.at(u0, -0.3)];
  const parts = [box(-0.3, 4 * step + 0.3), box(5 * step - 0.3, yard.len + 0.3)];
  return parts.map((p) => footprintFromRing(ringArea(p) < 0 ? p.reverse() : p));
}
