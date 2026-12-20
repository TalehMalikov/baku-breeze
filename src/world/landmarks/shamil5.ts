import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { fbox, fullPediment, glass, moulding, reveal, Wall, wallFace, wallPolygon, type Opening, type Tag } from './academyKit';
import { IRON, ironPanel } from './academyIron';
import { AK, PANEL, panelSize } from './academyMaterial';
import { MeshBuilder, offsetRing, pointedArch, ringArea, type V2 } from './meshBuilder';

/**
 * Şeyx Şamil 5 (OSM way 221060411), the listed house on the north-east corner
 * of Sheikh Shamil and Lermontov streets, across from the Academy, after
 * photos (Wikimedia Commons, 2011-2024): a long cream limestone block of two
 * tall storeys over a ground floor that grows taller as the street falls
 * toward the metro, the whole wall channelled in horizontal courses. Its
 * street fronts have windows under triangular pediments on dentils, sills on
 * consoles, barred windows below; the corners stand forward a little as
 * pavilions, the east one with a raised attic. In the middle of the Sheikh
 * Shamil front two pairs of pointed (ogee) windows flank a tall carved
 * strip that runs from the string course up through the cornice, with
 * pointed doors under them and a carriage gate further up the street.
 *
 * Desktops only, drawn into the school's meshes (stNinaSchool.ts), which
 * share its stone; phones keep OSM's box.
 */

/** OSM's outline, counterclockwise: an L, its long wing on Sheikh Shamil, its short one up Lermontov. */
const RING: V2[] = [[-640.8, -76], [-628.2, -72.4], [-632.5, -56.7], [-603.9, -48.8], [-607.7, -34.9], [-649.4, -46.3]];

type EdgeKind = 'party' | 'court' | 'side' | 'front';
/** Each edge (ring[i] to ring[i + 1]): the wall shared with the house behind, the courtyard, the east end, the two street fronts. */
const EDGES: EdgeKind[] = ['party', 'court', 'court', 'side', 'front', 'front'];

/** Heights above the house's floor datum (Y0). */
const H = {
  gfHead: 2.75, // the ground floor's windows are 1.65 m tall, low over the sidewalk, never above this
  doorSpring: 2.2,
  doorRise: 0.85,
  gateHead: 3.1,
  string: 3.25, // the string course's foot
  f1Sill: 4.15,
  f1Head: 6.6,
  lancetSpring: 6.05,
  band: 8.0,
  f2Sill: 8.45,
  f2Head: 10.45,
  frieze: 11.05,
  cornice: 11.55,
  top: 13.0, // the parapet's coping
  roof: 12.55,
  attic: 14.0,
  stripTop: 13.7,
} as const;

/** A bay: its middle along the wall, its upper windows and what stands under them. */
interface Bay {
  u: number;
  up: 'ped' | 'lancet' | 'plain';
  low: 'win' | 'door' | 'gate';
}
interface Zone {
  u0: number;
  u1: number;
  /** How far the zone's wall stands forward of the edge (the corner pavilions). */
  out: number;
  bays: Bay[];
  attic?: boolean;
}

const PAV_OUT = 0.18;
const ped = (u: number, low: Bay['low'] = 'win'): Bay => ({ u, up: 'ped', low });
const lancet = (u: number, low: Bay['low'] = 'win'): Bay => ({ u, up: 'lancet', low });
const plain = (u: number): Bay => ({ u, up: 'plain', low: 'win' });
const pitch = (u0: number, step: number, n: number, f: (u: number, k: number) => Bay): Bay[] => Array.from({ length: n }, (_, k) => f(u0 + k * step, k));

/** The bays of each edge, u along it from ring[i]. */
const PLAN: Record<number, Zone[]> = {
  // The east end, over the yard: plain bays, then the pavilion's return at the street corner.
  3: [
    { u0: 0, u1: 11.0, out: 0, bays: [plain(1.9), plain(5.5), plain(9.1)] },
    { u0: 11.0, u1: 14.4 + PAV_OUT, out: PAV_OUT, bays: [ped(12.75)], attic: true },
  ],
  // Sheikh Shamil Street, from the east corner up to Lermontov.
  4: [
    { u0: -PAV_OUT, u1: 12.6, out: PAV_OUT, bays: pitch(1.65, 3.1, 4, (u) => ped(u)), attic: true },
    { u0: 12.6, u1: 26.8, out: 0, bays: [lancet(14.75, 'door'), lancet(17.55), lancet(21.85), lancet(24.65, 'door')] },
    { u0: 26.8, u1: 39.2, out: 0, bays: pitch(28.35, 3.1, 4, (u, k) => ped(u, k === 0 ? 'gate' : 'win')) },
    { u0: 39.2, u1: 43.2 + PAV_OUT, out: PAV_OUT, bays: [ped(41.2)] },
  ],
  // Lermontov Street, from the corner north to the next house.
  5: [
    { u0: -PAV_OUT, u1: 4.0, out: PAV_OUT, bays: [ped(2.0)] },
    { u0: 4.0, u1: 30.9, out: 0, bays: pitch(5.68, 3.36, 8, (u) => ped(u)) },
  ],
};
/** The carved strip in the middle of the Sheikh Shamil front: its middle and width. */
const STRIP = { edge: 4, u: 19.7, w: 1.7 };
/** Flat pilasters at the pavilions' and the middle section's edges: edge, u. */
const PILASTERS: [number, number][] = [
  [4, 0.28], [4, 12.3], [4, 12.95], [4, 26.45], [4, 39.5], [4, 42.92],
  [5, 0.28], [5, 3.72], [3, 11.3], [3, 14.12],
];
/** Downpipes: edge, u. */
const PIPES: [number, number][] = [[4, 13.35], [4, 26.05], [4, 39.85], [5, 4.35], [5, 17.44], [3, 10.7]];

const T = (kind: number, a = 0, b = 0, c = 0): Tag => [kind, a, b, c];
/** A little yellower than the Academy's stone (the school next door is yellower still). */
const CREAM_K = 0.45;
const WALL = T(AK.wall, 0, CREAM_K, 0);
const TRIM = T(AK.trim, 0, CREAM_K, 0);

const STRING: V2[] = [[0, 0], [0.05, 0], [0.05, 0.12], [0.14, 0.18], [0.16, 0.27], [0.04, 0.33], [0, 0.35]];
const BAND: V2[] = [[0, 0], [0.06, 0.02], [0.08, 0.07], [0.08, 0.15], [0, 0.2]];
const CORNICE: V2[] = [
  [0, 0], [0.06, 0], [0.06, 0.1], [0.16, 0.16], [0.16, 0.26], [0.5, 0.36], [0.54, 0.42], [0.54, 0.56], [0.6, 0.62], [0.6, 0.72], [0, 0.76],
];
const COPING: V2[] = [[0, 0], [0.08, 0], [0.1, 0.06], [0.1, 0.14], [0, 0.16]];
const PLINTH: V2[] = [[0, 0], [0.09, 0], [0.09, 0.92], [0.04, 0.97], [0, 1]];

interface Ctx {
  main: MeshBuilder;
  detail: MeshBuilder;
  iron: MeshBuilder;
  terrain: Terrain;
  Y0: number;
}

/** Builds the house into the given meshes (stone, near-only stone trim, iron); returns its footprint. */
export function buildShamilFive(main: MeshBuilder, detail: MeshBuilder, iron: MeshBuilder, terrain: Terrain): Footprint[] {
  const ring = RING.map((p) => [...p] as V2);
  if (ringArea(ring) < 0) throw new Error('Şeyx Şamil 5 ring must be counterclockwise');
  // The floor datum: one level for the whole house, taken from the street a little below its middle,
  // so the ground floor is a full storey at the east corner and a half-sunk one up at Lermontov.
  const front = new Wall(ring[4], ring[5]);
  const Y0 = terrain.heightAt(...front.at(front.len * 0.42, 1.5)) + 0.05;
  const ctx: Ctx = { main, detail, iron, terrain, Y0 };
  const saved = [main.ground, detail.ground, main.tag];
  const n = ring.length;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const w = new Wall(ring[i], ring[(i + 1) % n], s);
    s += w.len;
    const kind = EDGES[i];
    if (kind === 'party' || kind === 'court') plainEdge(ctx, w, kind);
    else for (const z of PLAN[i]) zone(ctx, w, z);
  }
  for (const [i, u] of PILASTERS) pilaster(ctx, new Wall(ring[i], ring[(i + 1) % n]), u, PLAN[i]);
  for (const [i, u] of PIPES) pipe(ctx, new Wall(ring[i], ring[(i + 1) % n]), u, PLAN[i]);
  strip(ctx, new Wall(ring[STRIP.edge], ring[STRIP.edge + 1]));
  roof(ctx, ring);
  [main.ground, detail.ground] = saved as [number, number];
  return [footprintFromRing(ring)];
}

/** A wall parallel to w, `o` meters out, with the same u. */
function shifted(w: Wall, o: number): Wall {
  return new Wall(w.at(0, o), w.at(w.len, o), w.s0);
}

function outAt(zones: Zone[] | undefined, u: number): number {
  return zones?.find((z) => u >= z.u0 && u <= z.u1)?.out ?? 0;
}

function lowest(ctx: Ctx, w: Wall, u0: number, u1: number): number {
  let g = Infinity;
  for (let k = 0; k <= 8; k++) g = Math.min(g, ctx.terrain.heightAt(...w.at(Math.min(Math.max(u0 + ((u1 - u0) * k) / 8, 0), w.len), 0.8)));
  return g;
}

/** One zone of a street front: ground floor with its doors and barred windows, two floors over it, cornice and parapet. */
function zone(ctx: Ctx, edge: Wall, z: Zone): void {
  const { main, detail, terrain, Y0 } = ctx;
  const w = z.out ? shifted(edge, z.out) : edge;
  const ground = (u: number) => terrain.heightAt(...w.at(Math.min(Math.max(u, 0), w.len), 0.8));
  const gLow = lowest(ctx, w, z.u0, z.u1);
  const bottom = Math.min(gLow, Y0) - 0.7;
  main.ground = Math.min(gLow, Y0);
  detail.ground = main.ground;

  // The returns where the pavilion stands forward of its neighbours.
  if (z.out > 0) {
    for (const [u, sign] of [[z.u0, -1], [z.u1, 1]] as const) {
      if (u <= 0.01 || u >= edge.len - 0.01) continue;
      const side = new Wall(edge.at(u, sign < 0 ? 0 : z.out), edge.at(u, sign < 0 ? z.out : 0));
      wallFace(main, side, 0, side.len, bottom, Y0 + H.cornice, [], WALL);
    }
    // The parapet's top over the step forward, and the east pavilion's attic.
    fbox(main, edge, z.u0, z.u1, Y0 + H.cornice, Y0 + (z.attic ? H.attic : H.top), z.attic ? -0.35 : 0, z.out, TRIM, z.attic);
    if (z.attic) moulding(main, w, z.u0, z.u1, Y0 + H.attic - 0.16, COPING, TRIM);
  }

  // The ground floor.
  const gf: Opening[] = [];
  for (const b of z.bays) {
    const g = ground(b.u);
    if (b.low === 'win') {
      const sill = g + 0.42;
      const op: Opening = { u0: b.u - 0.5, u1: b.u + 0.5, y0: sill, y1: Math.min(sill + 1.65, Y0 + H.gfHead) };
      if (op.y1 - op.y0 < 0.45) continue;
      gf.push(op);
      reveal(main, w, op, 0.22, TRIM);
      glass(main, w, op, 0.2);
      // Black bars in front, with a band of rings near the top.
      const pa = w.at(op.u0 + 0.02, 0.03);
      const pb = w.at(op.u1 - 0.02, 0.03);
      ironPanel(ctx.iron, [pa[0], op.y0, pa[1]], [pb[0], op.y0, pb[1]], op.y0 + 0.02, op.y1 - 0.02, IRON.street);
      frame(detail, w, op, 0.13, 0.06);
      fbox(main, w, op.u0 - 0.13, op.u1 + 0.13, op.y0 - 0.1, op.y0, 0, 0.1, TRIM);
      // A little cornice over it.
      fbox(detail, w, op.u0 - 0.2, op.u1 + 0.2, op.y1 + 0.13, op.y1 + 0.24, 0, 0.12, TRIM);
    } else if (b.low === 'door') {
      const hw = 0.62;
      const op: Opening = { u0: b.u - hw, u1: b.u + hw, y0: g + 0.12, y1: Y0 + H.doorSpring, rise: H.doorRise };
      gf.push(op);
      reveal(main, w, op, 0.32, TRIM, false);
      glass(main, w, op, 0.3, AK.door);
      pointedHood(detail, w, op, 0.16, 0.08);
      // A step up to it.
      fbox(main, w, op.u0 - 0.25, op.u1 + 0.25, g - 0.3, g + 0.12, 0, 0.42, TRIM);
    } else {
      const hw = 1.25;
      const op: Opening = { u0: b.u - hw, u1: b.u + hw, y0: g + 0.02, y1: Y0 + H.gateHead };
      gf.push(op);
      reveal(main, w, op, 0.3, TRIM, false);
      glass(main, w, op, 0.28, AK.door);
      // A flat lintel with a strip of carving over it.
      fbox(main, w, op.u0 - 0.18, op.u1 + 0.18, op.y1, op.y1 + 0.32, 0, 0.06, TRIM);
      wallPolygon(detail, w, [[op.u0, op.y1 + 0.06], [op.u1, op.y1 + 0.06], [op.u1, op.y1 + 0.26], [op.u0, op.y1 + 0.26]], T(AK.carve, PANEL.narrow, 0, 0), 0.065, (u, y) => [(op.y1 + 0.26 - y) * 2.5, u * 2.5]);
    }
  }
  wallFace(main, w, z.u0, z.u1, bottom, Y0 + H.string, gf, WALL);
  // A plinth course under the windows: level along the zone, showing at its downhill end.
  const plinthTop = gLow + 0.32;
  moulding(main, w, z.u0, z.u1, bottom + 0.3, PLINTH.map(([o, y]) => [o, y * (plinthTop - bottom - 0.3)] as V2), TRIM);
  moulding(main, w, z.u0, z.u1, Y0 + H.string, STRING, TRIM);

  // The two floors over it.
  main.ground = Y0 + H.string - 0.5;
  detail.ground = main.ground;
  const up: Opening[] = [];
  for (const b of z.bays) {
    if (b.up === 'lancet') {
      up.push(lancetWindow(ctx, w, b.u, Y0 + H.f1Sill, Y0 + H.lancetSpring));
      up.push(window2(ctx, w, b.u, 'plain'));
    } else {
      up.push(window1(ctx, w, b.u, b.up));
      up.push(window2(ctx, w, b.u, b.up));
    }
  }
  wallFace(main, w, z.u0, z.u1, Y0 + H.string + 0.35, Y0 + H.frieze, up, WALL);
  moulding(main, w, z.u0, z.u1, Y0 + H.band, BAND, TRIM);
  // The entablature: a plain frieze, the cornice, the parapet over it.
  fbox(main, w, z.u0, z.u1, Y0 + H.frieze, Y0 + H.cornice, 0, 0.05, TRIM);
  moulding(main, w, z.u0, z.u1, Y0 + H.cornice, CORNICE, TRIM);
  if (!z.out) {
    wallFace(main, w, z.u0, z.u1, Y0 + H.cornice, Y0 + H.top, [], TRIM);
    moulding(main, w, z.u0, z.u1, Y0 + H.top - 0.16, COPING, TRIM);
  }
  // Consoles under the cornice, a pair at each bay.
  for (const b of z.bays) for (const du of [-0.9, 0.9]) fbox(detail, w, b.u + du - 0.07, b.u + du + 0.07, Y0 + H.frieze + 0.08, Y0 + H.cornice, 0.05, 0.28, TRIM);
}

/** A first-floor window: its architrave, a sill on two consoles, a pediment on dentils (or a plain hood). */
function window1(ctx: Ctx, w: Wall, uc: number, kind: 'ped' | 'plain'): Opening {
  const { main, detail, Y0 } = ctx;
  const hw = 0.65;
  const op: Opening = { u0: uc - hw, u1: uc + hw, y0: Y0 + H.f1Sill, y1: Y0 + H.f1Head };
  reveal(main, w, op, 0.24, TRIM);
  glass(main, w, op, 0.22);
  sill(ctx, w, op);
  frame(detail, w, op, 0.13, 0.07);
  const top = op.y1 + 0.13;
  if (kind === 'ped') {
    dentils(detail, w, uc - hw - 0.1, uc + hw + 0.1, top, top + 0.14);
    fullPediment(main, w, uc, hw + 0.32, top + 0.16, 0.5, 0.07, 0.19, 0.1, TRIM);
  } else {
    fbox(main, w, uc - hw - 0.2, uc + hw + 0.2, top, top + 0.14, 0, 0.14, TRIM);
  }
  return op;
}

/** A second-floor window, a little lower, under a flatter pediment. */
function window2(ctx: Ctx, w: Wall, uc: number, kind: 'ped' | 'plain'): Opening {
  const { main, detail, Y0 } = ctx;
  const hw = 0.65;
  const op: Opening = { u0: uc - hw, u1: uc + hw, y0: Y0 + H.f2Sill, y1: Y0 + H.f2Head };
  reveal(main, w, op, 0.24, TRIM);
  glass(main, w, op, 0.22);
  sill(ctx, w, op);
  frame(detail, w, op, 0.12, 0.06);
  const top = op.y1 + 0.12;
  if (kind === 'ped') {
    dentils(detail, w, uc - hw - 0.08, uc + hw + 0.08, top, top + 0.12);
    fullPediment(main, w, uc, hw + 0.26, top + 0.14, 0.32, 0.06, 0.16, 0.09, TRIM);
  } else {
    fbox(main, w, uc - hw - 0.16, uc + hw + 0.16, top, top + 0.12, 0, 0.12, TRIM);
  }
  return op;
}

/** A pointed (ogee) window of the middle section: the opening, a hood following its head, a sill. */
function lancetWindow(ctx: Ctx, w: Wall, uc: number, sillY: number, spring: number): Opening {
  const { main } = ctx;
  const hw = 0.58;
  const op: Opening = { u0: uc - hw, u1: uc + hw, y0: sillY, y1: spring, rise: 1.12 };
  reveal(main, w, op, 0.24, TRIM);
  glass(main, w, op, 0.22);
  sill(ctx, w, op);
  pointedHood(main, w, op, 0.14, 0.08);
  return op;
}

/** A band standing out round a pointed head and down its jambs. */
function pointedHood(mb: MeshBuilder, w: Wall, op: Opening, bw: number, o: number): void {
  const hw = (op.u1 - op.u0) / 2;
  const uc = (op.u0 + op.u1) / 2;
  const inner = pointedArch(2 * hw, op.rise!, 12);
  const outer = pointedArch(2 * (hw + bw), op.rise! + bw * 1.3, 12);
  for (let k = 0; k + 1 < inner.length; k++) {
    wallPolygon(mb, w, [
      [uc + inner[k][0], op.y1 + inner[k][1]],
      [uc + inner[k + 1][0], op.y1 + inner[k + 1][1]],
      [uc + outer[k + 1][0], op.y1 + outer[k + 1][1]],
      [uc + outer[k][0], op.y1 + outer[k][1]],
    ].map(([u, y]) => [u, y] as V2), TRIM, o);
  }
  fbox(mb, w, op.u0 - bw, op.u0, op.y0, op.y1, 0, o, TRIM);
  fbox(mb, w, op.u1, op.u1 + bw, op.y0, op.y1, 0, o, TRIM);
}

function sill(ctx: Ctx, w: Wall, op: Opening): void {
  const { main, detail } = ctx;
  fbox(main, w, op.u0 - 0.2, op.u1 + 0.2, op.y0 - 0.12, op.y0, 0, 0.17, TRIM);
  for (const cu of [op.u0 - 0.16, op.u1 + 0.02]) fbox(detail, w, cu, cu + 0.14, op.y0 - 0.38, op.y0 - 0.12, 0, 0.13, TRIM);
}

/** A flat architrave round a square opening, `bw` wide and `o` proud. */
function frame(mb: MeshBuilder, w: Wall, op: Opening, bw: number, o: number): void {
  fbox(mb, w, op.u0 - bw, op.u0, op.y0, op.y1 + bw, 0, o, TRIM);
  fbox(mb, w, op.u1, op.u1 + bw, op.y0, op.y1 + bw, 0, o, TRIM);
  fbox(mb, w, op.u0, op.u1, op.y1, op.y1 + bw, 0, o, TRIM);
}

/** A row of dentils from u0 to u1 between y0 and y1, under a pediment. */
function dentils(mb: MeshBuilder, w: Wall, u0: number, u1: number, y0: number, y1: number): void {
  fbox(mb, w, u0, u1, y0, y0 + 0.03, 0, 0.07, TRIM);
  const n = Math.round((u1 - u0) / 0.15);
  const step = (u1 - u0) / n;
  for (let k = 0; k < n; k++) fbox(mb, w, u0 + k * step + 0.03, u0 + k * step + step - 0.03, y0 + 0.03, y1, 0, 0.1, TRIM);
}

/** A flat pilaster from the string course to the frieze, on whichever wall plane stands there. */
function pilaster(ctx: Ctx, edge: Wall, u: number, zones: Zone[] | undefined): void {
  const { main, Y0 } = ctx;
  const w = shifted(edge, outAt(zones, u));
  const hw = 0.27;
  fbox(main, w, u - hw, u + hw, Y0 + H.string + 0.35, Y0 + H.frieze, 0, 0.09, TRIM);
  fbox(main, w, u - hw - 0.05, u + hw + 0.05, Y0 + H.frieze - 0.25, Y0 + H.frieze, 0, 0.13, TRIM);
}

/** A downpipe from the cornice to the sidewalk. */
function pipe(ctx: Ctx, edge: Wall, u: number, zones: Zone[] | undefined): void {
  const { detail, terrain, Y0 } = ctx;
  const w = shifted(edge, outAt(zones, u));
  const g = terrain.heightAt(...w.at(u, 0.5));
  fbox(detail, w, u - 0.055, u + 0.055, g, Y0 + H.cornice + 0.2, 0.05, 0.16, TRIM);
}

/** The carved strip up the middle of the Sheikh Shamil front: fillets either side, an interlace band, a crowning block over the cornice. */
function strip(ctx: Ctx, w: Wall): void {
  const { main, detail, Y0 } = ctx;
  const { u, w: sw } = STRIP;
  const u0 = u - sw / 2;
  const u1 = u + sw / 2;
  const y0 = Y0 + H.string + 0.35;
  main.ground = Y0 + H.string;
  fbox(main, w, u0, u0 + 0.3, y0, Y0 + H.cornice, 0, 0.16, TRIM);
  fbox(main, w, u1 - 0.3, u1, y0, Y0 + H.cornice, 0, 0.16, TRIM);
  fbox(main, w, u0 + 0.3, u1 - 0.3, y0, y0 + 0.4, 0, 0.1, TRIM);
  const [pw] = panelSize(PANEL.band);
  const b0 = u0 + 0.3;
  const b1 = u1 - 0.3;
  const k = pw / (b1 - b0);
  wallPolygon(main, w, [[b0, y0 + 0.4], [b1, y0 + 0.4], [b1, Y0 + H.cornice], [b0, Y0 + H.cornice]], T(AK.carve, PANEL.band, 0, 0), 0.05, (uu, y) => [(uu - b0) * k, (y - y0) * k]);
  // Over the cornice: a block standing up out of the parapet, with a small cornice of its own.
  fbox(main, w, u0 - 0.1, u1 + 0.1, Y0 + H.cornice + 0.7, Y0 + H.stripTop, -0.3, 0.22, TRIM, true);
  moulding(main, shifted(w, 0.22), u0 - 0.1, u1 + 0.1, Y0 + H.stripTop - 0.2, COPING, TRIM);
  wallPolygon(detail, w, [[b0, Y0 + H.cornice + 0.95], [b1, Y0 + H.cornice + 0.95], [b1, Y0 + H.stripTop - 0.35], [b0, Y0 + H.stripTop - 0.35]], T(AK.carve, PANEL.band, 0, 0), 0.225, (uu, y) => [(uu - b0) * k, (y - y0) * k]);
}

/** The courtyard walls and the wall against the house behind: plain stone, simple windows. */
function plainEdge(ctx: Ctx, w: Wall, kind: 'party' | 'court'): void {
  const { main, detail, Y0 } = ctx;
  const gLow = lowest(ctx, w, 0, w.len);
  const bottom = Math.min(gLow, Y0) - 0.7;
  main.ground = Math.min(gLow, Y0);
  detail.ground = main.ground;
  const holes: Opening[] = [];
  if (kind === 'court') {
    const count = Math.max(1, Math.round(w.len / 3.3));
    const step = w.len / count;
    for (let k = 0; k < count; k++) {
      const uc = (k + 0.5) * step;
      for (const [y0, y1] of [[Y0 + 1.0, Y0 + 2.5], [Y0 + 4.3, Y0 + 6.5], [Y0 + 8.5, Y0 + 10.4]]) {
        const op: Opening = { u0: uc - 0.6, u1: uc + 0.6, y0, y1 };
        holes.push(op);
        reveal(main, w, op, 0.2, TRIM);
        glass(main, w, op, 0.18);
        fbox(main, w, op.u0 - 0.1, op.u1 + 0.1, y0 - 0.1, y0, 0, 0.1, TRIM);
      }
    }
  }
  wallFace(main, w, 0, w.len, bottom, Y0 + H.top, holes, WALL);
  moulding(main, w, 0, w.len, Y0 + H.cornice + 0.4, BAND, TRIM);
}

/** The flat roof behind the parapet: coping, the parapet's inner face, the membrane; a flue pipe on the east pavilion. */
function roof(ctx: Ctx, ring: V2[]): void {
  const { main, iron, Y0 } = ctx;
  const top = Y0 + H.top;
  const inner = offsetRing(ring, -0.3);
  main.tag = TRIM;
  main.cap(ring, top, true, [inner]);
  main.prism([...inner].reverse(), Y0 + H.roof, top);
  main.tag = T(AK.roof);
  const floodlit = main.floodlit;
  main.floodlit = false;
  main.cap(inner, Y0 + H.roof);
  main.floodlit = floodlit;
  const front = new Wall(ring[4], ring[5]);
  const [x, z] = front.at(9.5, -3.5);
  iron.tag = [0, 0, 0, 0];
  iron.lathe(x, z, [{ r: 0.13, y: Y0 + H.roof }, { r: 0.13, y: Y0 + H.attic + 1.4 }, { r: 0.2, y: Y0 + H.attic + 1.45 }, { r: 0.2, y: Y0 + H.attic + 1.6 }, { r: 0, y: Y0 + H.attic + 1.62 }], 8);
}
