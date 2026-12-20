import { Group, Mesh, ShapeUtils, Vector2 } from 'three';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { AK, PANEL, academyMaterials, panelSize } from './academyMaterial';
import { fbox, fullPediment, glass, moulding, pediment, reveal, Wall, wallFace, wallPolygon, type Opening, type Tag } from './academyKit';
import { academyIron, IRON, ironPanel } from './academyIron';
import { createAcademyFlags } from './academyFlags';
import { buildGardens } from './academyGarden';
import { MeshBuilder, offsetRing, pointedArch, ringArea, type V2, type V3 } from './meshBuilder';
import { nearOnly } from './nearOnly';
import { buildShamilStreet } from './shamilStreet';

/**
 * The Academy of Public Administration under the President of Azerbaijan
 * (Dövlət İdarəçilik Akademiyası, Lermontov Street 74), rebuilt after photos.
 *
 * Its long front faces Lermontov Street: three-storey wings of rusticated
 * Absheron limestone (horizontal grooves every course) with triangular
 * pediments over the windows, sills on corbels, a heavy cornice and a parapet,
 * behind low stone garden walls with wrought-iron cresting and small
 * conifers. In the middle the entrance pavilion stands taller, two grand
 * storeys and an attic, with a pishtaq portal: a frame carved with an
 * interlace band round a deep recess, a girih-carved field and a pointed arch
 * niche holding the state emblem, a balcony with an iron railing over the
 * white double doors, and carved plinth blocks. The blocks at either end come
 * forward to the sidewalk. Along Sheikh Shamil Street the north block has
 * pointed (ogee) windows with a carved band at its end; the street falls
 * toward the Old City, so a basement storey shows more and more under it.
 *
 * The footprints are OpenStreetMap's (ways 221060414 and 196291856, the
 * neighbour in the same style along Sheikh Shamil); heights are measured from
 * photos against the 4.3 m doorway (OSM's five levels count the basement and
 * attic).
 */

/** OSM buildings drawn here instead of by the generic building code. */
export const ACADEMY_REPLACED: readonly number[] = [221060414, 196291856];

const RING: V2[] = [
  [-656.1, -28.1], [-619.1, -17.6], [-622.5, -5.6], [-634.1, -8.9], [-641.8, 18.3], [-610.4, 27.2], [-616.2, 47.5],
  [-610.1, 49.3], [-617.2, 74.1], [-619.4, 81.6], [-682.0, 63.8], [-679.2, 54.1], [-666.6, 57.7], [-659.1, 31.5],
  [-665.9, 29.6], [-660.0, 9.2], [-654.4, 10.9], [-647.4, -13.5], [-659.4, -16.9],
];
/** The neighbour along Sheikh Shamil Street (same limestone, same pediments, a storey of basement under it). */
const ANNEX: V2[] = [[-619.1, -17.6], [-601.4, -12.6], [-609.5, 15.8], [-627.2, 10.8], [-622.5, -5.6]];

type Program = 'ped' | 'ogee' | 'plain' | 'surround' | 'blank' | 'skip';
interface EdgePlan {
  program: Program;
  /** Bay pitch (m). */
  pitch?: number;
  /** A garden in front (no basement windows, the soil covers the foot). */
  garden?: boolean;
  /** A carved band down the wall at its far end. */
  band?: boolean;
}
const PLAN: EdgePlan[] = [
  { program: 'ogee', pitch: 3.5, band: true }, // 0 Sheikh Shamil front
  { program: 'blank' }, // 1 party wall with the annex
  { program: 'plain', pitch: 3.3 }, // 2 courtyard
  { program: 'plain', pitch: 3.3 },
  { program: 'plain', pitch: 3.3 },
  { program: 'plain', pitch: 3.3 }, // 5 rear
  { program: 'blank' },
  { program: 'plain', pitch: 3.3 },
  { program: 'blank' },
  { program: 'ped', pitch: 3.4 }, // 9 south front
  { program: 'ped', pitch: 3.4 }, // 10 south block, on Lermontov
  { program: 'ped', pitch: 3.4, garden: true }, // 11 its return over the garden
  { program: 'ped', pitch: 3.4, garden: true }, // 12 the south wing
  { program: 'skip' }, // 13-15: the entrance pavilion
  { program: 'skip' },
  { program: 'skip' },
  { program: 'ped', pitch: 3.4, garden: true }, // 16 the north wing
  { program: 'surround', pitch: 3.6, garden: true }, // 17 the north block's return over the garden
  { program: 'surround', pitch: 3.6 }, // 18 the north block, on Lermontov
];
const ANNEX_PLAN: EdgePlan[] = [
  { program: 'ped', pitch: 3.5 }, // on Sheikh Shamil
  { program: 'plain', pitch: 3.4 },
  { program: 'plain', pitch: 3.4 },
  { program: 'plain', pitch: 3.4 },
  { program: 'skip' }, // the party wall
];

/** Heights above the forecourt in front of the portal (the reference level). */
const H = {
  floor: 1.0, // the raised ground floor
  rows: [
    { sill: 2.2, h: 2.1 },
    { sill: 5.6, h: 2.1 },
    { sill: 9.0, h: 2.0 },
  ],
  ogee: [
    { sill: 2.2, h: 1.6, rise: 0.62 },
    { sill: 5.6, h: 1.6, rise: 0.62 },
    { sill: 9.0, h: 1.45, rise: 0.58 },
  ],
  cornice: 12.0,
  parapet: 13.2,
  roof: 12.75,
  waterTable: 1.85,
  // The pavilion.
  pavRows: [
    { sill: 1.9, h: 2.3 },
    { sill: 5.9, h: 2.8 },
  ],
  pavCornice: 11.2,
  pavAttic: 14.6,
  pavParapet: 15.6,
  pavRoof: 15.25,
  portalTop: 16.6,
  portalCap: 17.05,
} as const;

const WIN_W = 1.3;
const REVEAL = 0.24;

const T = (kind: number, a = 0, b = 0, c = 0): Tag => [kind, a, b, c];
const WALL = T(AK.wall);
const TRIM = T(AK.trim);

/** The main cornice: fascia, bed mouldings, the corona with its drip, a cyma on top, then back to the parapet. */
const CORNICE: V2[] = [
  [0, 0], [0.06, 0], [0.06, 0.1], [0.12, 0.15], [0.12, 0.24], [0.2, 0.27], [0.44, 0.33], [0.47, 0.36], [0.47, 0.48],
  [0.53, 0.53], [0.53, 0.6], [0.0, 0.64],
];
const PAV_CORNICE: V2[] = [[0, 0], [0.05, 0], [0.05, 0.12], [0.14, 0.2], [0.34, 0.26], [0.36, 0.4], [0.4, 0.45], [0.4, 0.52], [0, 0.56]];
const STRING: V2[] = [[0, 0], [0.08, 0.02], [0.1, 0.1], [0.1, 0.16], [0, 0.2]];

export interface AcademyBuilt {
  group: Group;
  footprints: Footprint[];
}

export function createAcademy(terrain: Terrain): AcademyBuilt {
  const group = new Group();
  group.name = 'academy';
  const { stone } = academyMaterials();
  const main = new MeshBuilder();
  const detail = new MeshBuilder();
  const iron = new MeshBuilder();
  iron.floodlit = false;
  const low = QUALITY.low;
  // On phones the small trim goes into the main mesh only where it shapes the building; the rest is left out.
  const fine = low ? null : detail;

  const ring = RING.map((p) => [...p] as V2);
  if (ringArea(ring) < 0) throw new Error('academy ring must be counterclockwise');
  const g = (p: V2) => terrain.heightAt(p[0], p[1]);

  // The reference level: the forecourt in front of the portal.
  const pav = new Wall(ring[14], ring[15]);
  const portalC = pav.len / 2;
  const Y0 = g(pav.at(portalC, 3));
  main.ground = Y0;
  detail.ground = Y0;

  const ctx: Ctx = { main, detail: fine, iron, terrain, Y0, low };

  // The body: every wall of the comb, its cornice and parapet.
  buildBody(ctx, ring, PLAN, 0);
  roof(main, ring, Y0 + H.parapet, Y0 + H.roof);
  // The annex down the street has its own floor levels, a storey of basement showing under them.
  const annex = ANNEX.map((p) => [...p] as V2);
  const annexFront = new Wall(annex[0], annex[1]);
  const annexY0 = g(annexFront.at(annexFront.len / 2, 2)) + 1.5;
  const actx: Ctx = { ...ctx, Y0: annexY0 };
  buildBody(actx, annex, ANNEX_PLAN, 60);
  roof(main, annex, annexY0 + H.parapet, annexY0 + H.roof);

  // The entrance pavilion and its portal.
  buildPavilion(ctx, ring);

  // Garden walls along Lermontov, the forecourt, and the curb's bollards.
  const gardens = buildGardens({ main, detail: fine, iron, terrain, low }, ring);

  // The flags in the south garden.
  if (!low) group.add(createAcademyFlags(gardens.flagPoles));

  // Sheikh Shamil Street's dressing (railings, the vent kiosk by the Old City wall) shares the meshes.
  buildShamilStreet(main, iron, terrain, low);

  const mainMesh = new Mesh(main.build(), stone);
  mainMesh.name = 'academy';
  mainMesh.castShadow = mainMesh.receiveShadow = true;
  group.add(mainMesh);
  if (fine && detail.vertexCount) {
    const d = new Mesh(detail.build(), stone);
    d.name = 'academy-detail';
    d.castShadow = d.receiveShadow = true;
    group.add(nearOnly(d, 260, 0));
  }
  if (!low && iron.vertexCount) {
    const m = new Mesh(iron.build(), academyIron());
    m.name = 'academy-iron';
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(nearOnly(m, 220, 0));
  }

  const footprints = [footprintFromRing(ring), footprintFromRing(ANNEX.map((p) => [...p] as V2)), ...gardens.footprints];
  return { group, footprints };
}

interface Ctx {
  main: MeshBuilder;
  /** Near-only trim (null on phones, where it's left out). */
  detail: MeshBuilder | null;
  iron: MeshBuilder;
  terrain: Terrain;
  Y0: number;
  low: boolean;
}

/** Miter shifts at the ring's corners for mouldings: [at the start of edge i, at its end]. */
function miters(ring: V2[], on: boolean[]): [number, number][] {
  const n = ring.length;
  const walls = ring.map((p, i) => new Wall(p, ring[(i + 1) % n]));
  return walls.map((w, i) => {
    const prev = walls[(i - 1 + n) % n];
    const next = walls[(i + 1) % n];
    const m = (a: Wall, b: Wall, d: V2) => {
      const cos = a.out[0] * b.out[0] + a.out[1] * b.out[1];
      return (b.out[0] * d[0] + b.out[1] * d[1]) / (1 + cos);
    };
    const m0 = on[(i - 1 + n) % n] ? m(w, prev, w.dir) : 0;
    const m1 = on[(i + 1) % n] ? m(w, next, w.dir) : 0;
    return [m0, m1];
  });
}

/** Window centers along a wall of length len, `pitch` apart, centered, keeping `margin` from the ends. */
function bays(len: number, pitch: number, margin: number): number[] {
  const n = Math.max(0, Math.floor((len - 2 * margin) / pitch) + 1);
  if (n === 0) return [];
  const start = (len - (n - 1) * pitch) / 2;
  return Array.from({ length: n }, (_, k) => start + k * pitch);
}

function buildBody(ctx: Ctx, ring: V2[], plan: EdgePlan[], s0: number): void {
  const { main, terrain, Y0 } = ctx;
  const n = ring.length;
  const on = plan.map((p) => p.program !== 'skip');
  const mit = miters(ring, on);
  let s = s0;
  for (let i = 0; i < n; i++) {
    const w = new Wall(ring[i], ring[(i + 1) % n], s);
    s += w.len;
    const p = plan[i];
    if (p.program === 'skip') continue;
    const ground = (u: number) => terrain.heightAt(...w.at(u, 0.6));
    let gLow = Infinity;
    for (let k = 0; k <= 10; k++) gLow = Math.min(gLow, ground((w.len * k) / 10));
    const bottom = gLow - 0.6;
    const holes: Opening[] = [];
    const [m0, m1] = mit[i];
    if (p.program !== 'blank') {
      const pitch = p.pitch ?? 3.4;
      for (const uc of bays(w.len, pitch, p.band ? 2.0 : 1.4)) {
        if (p.band && uc > w.len - 1.6) continue;
        const add = (op: Opening | null) => op && holes.push(op);
        if (p.program === 'ogee') {
          for (const r of H.ogee) add(ogeeWindow(ctx, w, uc, Y0 + r.sill, r.h, r.rise));
        } else {
          for (const [k, r] of H.rows.entries()) add(window(ctx, w, uc, Y0 + r.sill, r.h, p.program, k));
        }
        // Basement windows where the street falls away (none behind the gardens).
        if (!p.garden) {
          const gy = ground(uc);
          const top = Y0 + H.waterTable - 0.35;
          const y0 = gy + 0.22;
          if (top - y0 > 0.45) add(basementWindow(ctx, w, uc, Math.max(y0, top - 1.5), top));
        }
      }
    }
    wallFace(main, w, 0, w.len, bottom, Y0 + H.cornice, holes, WALL);
    // The water table under the ground-floor windows, where the wall meets the street.
    if (!p.garden && p.program !== 'blank') moulding(main, w, 0, w.len, Y0 + H.waterTable - 0.2, STRING, TRIM, m0, m1);
    // Air conditioners under a few windows and a downpipe now and then, as the photos show.
    if (!ctx.low && p.program !== 'blank' && p.program !== 'plain') services(ctx.iron, w, i + s0, p.pitch ?? 3.4, p.band ? 2.0 : 1.4, gLow, Y0);
    // The cornice and the parapet over it.
    moulding(main, w, 0, w.len, Y0 + H.cornice, CORNICE, TRIM, m0, m1);
    wallFace(main, w, 0, w.len, Y0 + H.cornice + 0.64, Y0 + H.parapet, [], TRIM);
    // A carved band down the wall at its far end (the Sheikh Shamil front), and quoin strips at its corners.
    if (p.band) {
      const u0 = w.len - 1.25;
      fbox(main, w, u0, u0 + 0.62, gLow - 0.3, Y0 + H.cornice, 0, 0.1, TRIM);
      overlayStrip(main, w, u0 + 0.06, u0 + 0.56, Y0 + H.waterTable, Y0 + H.cornice - 0.1, 0.105, PANEL.narrow);
    }
  }
}

/** Deterministic 0..1 from two numbers. */
function hash2(a: number, b: number): number {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Outdoor units of air conditioners under some windows, and downpipes from the cornice between some bays. */
function services(iron: MeshBuilder, w: Wall, seed: number, pitch: number, margin: number, gLow: number, Y0: number): void {
  const centers = bays(w.len, pitch, margin);
  centers.forEach((uc, k) => {
    for (const [row, sill] of [[0, H.rows[0].sill], [1, H.rows[1].sill]] as const) {
      if (hash2(seed + k * 3.1, row) > (row === 0 ? 0.3 : 0.14)) continue;
      // A box 0.8 x 0.55 x 0.28 on brackets, under the window, a little off its middle.
      const off = (hash2(seed, k + row * 7) - 0.5) * 0.5;
      const y1 = Y0 + sill - 0.42;
      const at = w.at(uc + off, 0.16);
      iron.tag = [3, 0, 0, 0];
      iron.box(at[0], at[1], y1 - 0.55, y1, 0.8, 0.28, Math.atan2(w.dir[1], w.dir[0]), true);
    }
  });
  // Downpipes between bays, from the cornice to the ground.
  for (let k = 0; k + 1 < centers.length; k++) {
    if (hash2(seed * 1.7, k) > 0.18) continue;
    const u = (centers[k] + centers[k + 1]) / 2;
    const at = w.at(u, 0.09);
    iron.tag = [2, 0, 0, 0];
    iron.box(at[0], at[1], gLow - 0.1, Y0 + H.cornice, 0.11, 0.11, Math.atan2(w.dir[1], w.dir[0]));
  }
}

/** A carved panel laid on the wall's plane `o` out, from the atlas, its pattern running up the strip. */
function overlayStrip(mb: MeshBuilder, w: Wall, u0: number, u1: number, y0: number, y1: number, o: number, panel: number, boost = 0): void {
  const [pw] = panelSize(panel);
  const k = pw / (u1 - u0);
  wallPolygon(mb, w, [[u0, y0], [u1, y0], [u1, y1], [u0, y1]], T(AK.carve, panel, 0, boost), o, (u, y) => [(u - u0) * k, (y - y0) * k]);
}

/**
 * Phones draw windows as glass laid on the wall (no opening, reveals or sills) and keep only the
 * pediments' shapes, so the building costs about what the plain block it replaces did.
 */
function flatWindow(ctx: Ctx, w: Wall, op: Opening, grille = false): null {
  glass(ctx.main, w, op, -0.012, AK.glass, grille);
  return null;
}

/** A window of the wings: the opening, its glass, and its trim by type (pediment, surround or plain sill). */
function window(ctx: Ctx, w: Wall, uc: number, sill: number, h: number, program: Program, row: number): Opening | null {
  const { main, detail } = ctx;
  const hw = (program === 'plain' ? 1.2 : WIN_W) / 2;
  const op: Opening = { u0: uc - hw, u1: uc + hw, y0: sill, y1: sill + h };
  if (ctx.low) {
    if (program === 'ped') pediment(main, w, uc, hw + 0.3, sill + h + 0.2, row === 2 ? 0.36 : 0.42, 0, 0.14, TRIM);
    return flatWindow(ctx, w, op);
  }
  reveal(main, w, op, REVEAL, TRIM);
  glass(main, w, op, REVEAL);
  // Sill.
  fbox(main, w, uc - hw - 0.16, uc + hw + 0.16, sill - 0.12, sill, 0, 0.17, TRIM);
  if (program === 'plain') return op;
  const t = detail;
  if (t) {
    // Architrave round the opening.
    const a = 0.13;
    fbox(t, w, uc - hw - a, uc - hw, sill, sill + h, 0, 0.07, TRIM);
    fbox(t, w, uc + hw, uc + hw + a, sill, sill + h, 0, 0.07, TRIM);
    fbox(t, w, uc - hw - a, uc + hw + a, sill + h, sill + h + a, 0, 0.07, TRIM);
    // Corbels under the sill.
    for (const cu of [uc - hw - 0.02, uc + hw + 0.02 - 0.16]) fbox(t, w, cu, cu + 0.16, sill - 0.36, sill - 0.12, 0, 0.14, TRIM);
  }
  const top = sill + h + 0.13;
  if (program === 'ped') {
    // A frieze, then the pediment: a horizontal cornice, raking cornices and the tympanum.
    if (t) {
      fbox(t, w, uc - hw - 0.13, uc + hw + 0.13, top, top + 0.16, 0, 0.07, TRIM);
      fullPediment(main, w, uc, hw + 0.3, top + 0.16, row === 2 ? 0.4 : 0.46, 0.08, 0.22, 0.1, TRIM);
    } else {
      fbox(main, w, uc - hw - 0.2, uc + hw + 0.2, top, top + 0.1, 0, 0.12, TRIM);
      pediment(main, w, uc, hw + 0.3, top + 0.1, row === 2 ? 0.36 : 0.42, 0, 0.14, TRIM);
    }
  } else {
    // A flat hood on two small consoles.
    fbox(main, w, uc - hw - 0.22, uc + hw + 0.22, top, top + 0.14, 0, 0.16, TRIM);
    if (t) for (const cu of [uc - hw - 0.2, uc + hw + 0.06]) fbox(t, w, cu, cu + 0.14, top - 0.3, top, 0, 0.12, TRIM);
  }
  return op;
}

/** A pointed (ogee) window: the opening with its arched head, a hood moulding following it, a sill on corbels. */
function ogeeWindow(ctx: Ctx, w: Wall, uc: number, sill: number, h: number, rise: number): Opening | null {
  const { main, detail } = ctx;
  const hw = 0.62;
  const op: Opening = { u0: uc - hw, u1: uc + hw, y0: sill, y1: sill + h, rise };
  if (ctx.low) return flatWindow(ctx, w, op);
  reveal(main, w, op, REVEAL, TRIM);
  glass(main, w, op, REVEAL);
  fbox(main, w, uc - hw - 0.16, uc + hw + 0.16, sill - 0.1, sill, 0, 0.14, TRIM);
  // The hood: a band standing out round the head, down to the springing.
  const hood = (mb: MeshBuilder) => {
    const arc = pointedArch(2 * (hw + 0.1), rise + 0.1, 12);
    for (let k = 0; k + 1 < arc.length; k++) {
      const [ua, ya] = arc[k];
      const [ub, yb] = arc[k + 1];
      const pa = [uc + ua, sill + h + ya] as V2;
      const pb = [uc + ub, sill + h + yb] as V2;
      const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
      // A short band along the arc: its outer and inner edges, 0.12 m wide, 0.07 out.
      const nu = (pb[1] - pa[1]) / len;
      const ny = -(pb[0] - pa[0]) / len;
      const pts: V2[] = [pa, pb, [pb[0] - nu * 0.12, pb[1] - ny * 0.12], [pa[0] - nu * 0.12, pa[1] - ny * 0.12]];
      wallPolygon(mb, w, pts, TRIM, 0.07);
    }
    fbox(mb, w, uc - hw - 0.1, uc - hw + 0.02, sill + 0.2, sill + h, 0, 0.07, TRIM);
    fbox(mb, w, uc + hw - 0.02, uc + hw + 0.1, sill + 0.2, sill + h, 0, 0.07, TRIM);
  };
  hood(main);
  if (detail) for (const cu of [uc - hw - 0.04, uc + hw + 0.04 - 0.15]) fbox(detail, w, cu, cu + 0.15, sill - 0.32, sill - 0.1, 0, 0.12, TRIM);
  return op;
}

/** A small barred basement window low in the wall. */
function basementWindow(ctx: Ctx, w: Wall, uc: number, y0: number, y1: number): Opening | null {
  const op: Opening = { u0: uc - 0.55, u1: uc + 0.55, y0, y1 };
  if (ctx.low) return flatWindow(ctx, w, op, true);
  reveal(ctx.main, w, op, 0.2, TRIM);
  glass(ctx.main, w, op, 0.2, AK.glass, true);
  return op;
}

/** Flat roofs behind a parapet: the coping, the parapet's inner face and the roof membrane. */
function roof(mb: MeshBuilder, ring: V2[], top: number, roofY: number): void {
  const inner = offsetRing(ring, -0.3);
  mb.tag = TRIM;
  mb.cap(ring, top, true, [inner]);
  mb.prism([...inner].reverse(), roofY, top);
  mb.tag = T(AK.roof);
  const floodlit = mb.floodlit;
  mb.floodlit = false;
  mb.cap(inner, roofY);
  mb.floodlit = floodlit;
}

// ---- The entrance pavilion. ----

const PAV_DEPTH = 7.6;
const PORTAL_W = 8.6;
const PORTAL_OUT = 1.0;

function buildPavilion(ctx: Ctx, ring: V2[]): void {
  const { main, detail, iron, terrain, Y0 } = ctx;
  const front = new Wall(ring[14], ring[15], 200);
  const L = front.len;
  const back = (p: V2): V2 => [p[0] - front.out[0] * PAV_DEPTH, p[1] - front.out[1] * PAV_DEPTH];
  const a = ring[14];
  const b = ring[15];
  const box: V2[] = [a, b, back(b), back(a)];
  const sides = box.map((p, i) => new Wall(p, box[(i + 1) % 4], 200 + i * 30));
  const [fw, north, rear, south] = sides;
  const lowG = Math.min(...box.map((p) => terrain.heightAt(p[0], p[1]))) - 0.6;
  const pc = L / 2;
  const p0 = pc - PORTAL_W / 2;
  const p1 = pc + PORTAL_W / 2;

  // The flanks either side of the portal: rusticated walls with paired pedimented windows, a fluted pilaster at the corner.
  const holes: Opening[] = [];
  for (const center of [(0.55 + p0) / 2, (p1 + L - 0.55) / 2]) {
    for (const du of [-0.76, 0.76]) {
      for (const [k, r] of H.pavRows.entries()) {
        const op = pavWindow(ctx, fw, center + du, Y0 + r.sill, r.h, k);
        if (op) holes.push(op);
      }
    }
  }
  wallFace(main, fw, 0, p0, lowG, Y0 + H.pavAttic, holes.filter((h) => h.u1 < p0), WALL);
  wallFace(main, fw, p1, L, lowG, Y0 + H.pavAttic, holes.filter((h) => h.u0 > p1), WALL);
  for (const [u0, u1] of [[0, 0.55], [L - 0.55, L]] as const) {
    fbox(main, fw, u0, u1, lowG, Y0 + H.pavCornice - 0.4, 0, 0.12, TRIM);
    fbox(main, fw, u0 - 0.04, u1 + 0.04, Y0 + H.pavCornice - 0.4, Y0 + H.pavCornice, 0, 0.18, TRIM);
    overlayStrip(main, fw, u0 + 0.04, u1 - 0.04, Y0 + 0.9, Y0 + H.pavCornice - 0.5, 0.125, PANEL.flutes);
  }
  // Sides and back: the sides show one window column each; above the wings' roofs everything shows.
  for (const [w, uc] of [[north, 2.9], [south, PAV_DEPTH - 3.5]] as const) {
    const hs = H.pavRows.map((r, k) => pavWindow(ctx, w, uc, Y0 + r.sill, r.h, k)).filter((h): h is Opening => h !== null);
    wallFace(main, w, 0, w.len, lowG, Y0 + H.pavAttic, hs, WALL);
  }
  wallFace(main, rear, 0, rear.len, Y0 + H.cornice, Y0 + H.pavAttic, [], WALL);
  // Main cornice (on the visible flanks and sides), the attic's top cornice all round, and the parapet.
  moulding(main, fw, 0, p0, Y0 + H.pavCornice, PAV_CORNICE, TRIM, -1, 0);
  moulding(main, fw, p1, L, Y0 + H.pavCornice, PAV_CORNICE, TRIM, 0, 1);
  moulding(main, north, 0, 5.9, Y0 + H.pavCornice, PAV_CORNICE, TRIM, -1, 0);
  moulding(main, south, PAV_DEPTH - 7.05, PAV_DEPTH, Y0 + H.pavCornice, PAV_CORNICE, TRIM, 0, 1);
  moulding(main, fw, 0, p0, Y0 + H.pavAttic, CORNICE, TRIM, -1, 0);
  moulding(main, fw, p1, L, Y0 + H.pavAttic, CORNICE, TRIM, 0, 1);
  moulding(main, north, 0, north.len, Y0 + H.pavAttic, CORNICE, TRIM, -1, -1);
  moulding(main, rear, 0, rear.len, Y0 + H.pavAttic, CORNICE, TRIM, -1, -1);
  moulding(main, south, 0, south.len, Y0 + H.pavAttic, CORNICE, TRIM, -1, -1);
  for (const w of sides) wallFace(main, w, 0, w.len, Y0 + H.pavAttic + 0.64, Y0 + H.pavParapet, [], TRIM);
  roof(main, box, Y0 + H.pavParapet, Y0 + H.pavRoof);

  buildPortal(main, detail, iron, new Wall(front.at(p0, PORTAL_OUT), front.at(p1, PORTAL_OUT), 300), Y0, lowG);
}

/** A flank window of the pavilion: taller, with a pediment over a frieze, the pair sharing its rhythm. */
function pavWindow(ctx: Ctx, w: Wall, uc: number, sill: number, h: number, row: number): Opening | null {
  const { main, detail } = ctx;
  const hw = 0.6;
  const op: Opening = { u0: uc - hw, u1: uc + hw, y0: sill, y1: sill + h };
  if (ctx.low) {
    pediment(main, w, uc, hw + 0.3, sill + h + 0.2, row === 0 ? 0.42 : 0.48, 0, 0.15, TRIM);
    return flatWindow(ctx, w, op);
  }
  reveal(main, w, op, REVEAL + 0.04, TRIM);
  glass(main, w, op, REVEAL + 0.04);
  fbox(main, w, uc - hw - 0.16, uc + hw + 0.16, sill - 0.12, sill, 0, 0.18, TRIM);
  const top = sill + h + 0.14;
  if (detail) {
    fbox(detail, w, uc - hw - 0.14, uc + hw + 0.14, top, top + 0.16, 0, 0.07, TRIM);
    fullPediment(main, w, uc, hw + 0.3, top + 0.16, row === 0 ? 0.46 : 0.52, 0.08, 0.24, 0.11, TRIM);
  } else {
    fbox(main, w, uc - hw - 0.2, uc + hw + 0.2, top, top + 0.12, 0, 0.13, TRIM);
    pediment(main, w, uc, hw + 0.3, top + 0.12, row === 0 ? 0.42 : 0.48, 0, 0.15, TRIM);
  }
  if (detail) {
    const a = 0.14;
    fbox(detail, w, uc - hw - a, uc - hw, sill, sill + h, 0, 0.07, TRIM);
    fbox(detail, w, uc + hw, uc + hw + a, sill, sill + h, 0, 0.07, TRIM);
    fbox(detail, w, uc - hw - a, uc + hw + a, sill + h, top, 0, 0.07, TRIM);
    for (const cu of [uc - hw - 0.05, uc + hw + 0.05 - 0.15]) fbox(detail, w, cu, cu + 0.15, sill - 0.36, sill - 0.11, 0, 0.12, TRIM);
  }
  return op;
}

/**
 * The pishtaq: u 0..8.6 along its front (`wf`, which stands PORTAL_OUT in front of the pavilion),
 * heights above y0. The frame is carved with the interlace band; inside it a recess with splayed
 * plain jambs and a sloping top steps back to the girih field, cut by the pointed-arch niche that
 * holds the emblem, the balcony and window, and the doors.
 */
function buildPortal(main: MeshBuilder, detail: MeshBuilder | null, iron: MeshBuilder, wf: Wall, y0: number, lowG: number): void {
  const W = PORTAL_W;
  const c = W / 2;
  const boost = 1;
  const trim = T(AK.trim, 0, 0, boost);
  const post = 0.7;
  const top = y0 + H.portalTop;
  const open = y0 + 16.0;
  const fieldTop = y0 + 15.1;
  const jamb = 0.95; // the splayed jamb's width across the face
  const fieldO = -0.6;
  const niche = 0.55;
  const fu0 = post + jamb; // the field's edges
  const fu1 = W - post - jamb;
  const spring = y0 + 10.3;
  const nh = 1.98; // the niche's half width
  const rise = 2.65;

  // The frame: posts and the lintel band, carved on their faces.
  fbox(main, wf, 0, post, lowG, top, -PORTAL_OUT, 0, trim);
  fbox(main, wf, W - post, W, lowG, top, -PORTAL_OUT, 0, trim);
  fbox(main, wf, post, W - post, open, top, -PORTAL_OUT, 0, trim);
  const [bw] = panelSize(PANEL.band);
  for (const u0 of [0.075, W - post + 0.075]) overlayStrip(main, wf, u0, u0 + bw, y0 + 1.2, top - 0.075, 0.015, PANEL.band, boost);
  // The lintel's band runs across: its pattern turned on its side.
  wallPolygon(main, wf, [[0.625, open + 0.025], [W - 0.625, open + 0.025], [W - 0.625, top - 0.075], [0.625, top - 0.075]], T(AK.carve, PANEL.band, 0, boost), 0.015, (u, y) => [top - 0.075 - y, u]);
  // The cap: a cornice round the front and sides.
  const left = new Wall(wf.at(0, -PORTAL_OUT), wf.at(0, 0));
  const right = new Wall(wf.at(W, 0), wf.at(W, -PORTAL_OUT));
  moulding(main, wf, 0, W, top, PORTAL_CAP, trim, -1, 1);
  // Its back, seen over the pavilion's roof.
  wallFace(main, new Wall(wf.at(W, -PORTAL_OUT), wf.at(0, -PORTAL_OUT)), 0, W, y0 + H.pavAttic, y0 + H.portalCap, [], trim);
  moulding(main, left, 0, PORTAL_OUT, top, PORTAL_CAP, trim, 0, -1);
  moulding(main, right, 0, PORTAL_OUT, top, PORTAL_CAP, trim, -1, 0);
  main.tag = TRIM;
  main.face([wf.p3(-0.02, y0 + H.portalCap, 0.02), wf.p3(W + 0.02, y0 + H.portalCap, 0.02), wf.p3(W + 0.02, y0 + H.portalCap, -PORTAL_OUT), wf.p3(-0.02, y0 + H.portalCap, -PORTAL_OUT)], [0, 1, 0], [[0, 0], [W, 0], [W, 1], [0, 1]]);

  // The recess: splayed jambs and the sloping top, back to the field.
  const jn = (sign: number): V3 => {
    const k = Math.hypot(-fieldO, jamb);
    const du = (-fieldO / k) * sign;
    const dout = jamb / k;
    return [wf.dir[0] * du + wf.out[0] * dout, 0, wf.dir[1] * du + wf.out[1] * dout];
  };
  main.tag = trim;
  main.face([wf.p3(post, lowG, 0), wf.p3(fu0, lowG, fieldO), wf.p3(fu0, fieldTop, fieldO), wf.p3(post, open, 0)], jn(1), [[0, lowG], [jamb, lowG], [jamb, fieldTop], [0, open]]);
  main.face([wf.p3(W - post, lowG, 0), wf.p3(fu1, lowG, fieldO), wf.p3(fu1, fieldTop, fieldO), wf.p3(W - post, open, 0)], jn(-1), [[0, lowG], [jamb, lowG], [jamb, fieldTop], [0, open]]);
  {
    const dy = open - fieldTop;
    const k = Math.hypot(dy, -fieldO);
    const n: V3 = [wf.out[0] * (dy / k), fieldO / k, wf.out[1] * (dy / k)];
    main.face([wf.p3(post, open, 0), wf.p3(W - post, open, 0), wf.p3(fu1, fieldTop, fieldO), wf.p3(fu0, fieldTop, fieldO)], n, [[0, 0], [W, 0], [W, k], [0, k]]);
  }

  // The field: the girih lattice round the niche, a narrow carved band down each side.
  const field = new Wall(wf.at(0, fieldO), wf.at(W, fieldO), 300);
  const nb = 0.5;
  const arc = pointedArch(2 * nh, rise, 16).map(([u, y]) => [c + u, spring + y] as V2);
  const fieldPts: V2[] = [[fu0 + nb, y0], [c - nh, y0], [c - nh, spring], ...arc.slice(1, -1), [c + nh, spring], [c + nh, y0], [fu1 - nb, y0], [fu1 - nb, fieldTop], [fu0 + nb, fieldTop]];
  const [fpw] = panelSize(PANEL.field);
  // Center the lattice on the arch's axis.
  wallPolygon(main, field, fieldPts, T(AK.carve, PANEL.field, 0, boost), 0, (u, y) => [u - c + fpw * 0.5 + fpw * 3, y - fieldTop + fpw * 8]);
  overlayStrip(main, field, fu0, fu0 + nb, y0 + 1.15, fieldTop, 0, PANEL.narrow, boost);
  overlayStrip(main, field, fu1 - nb, fu1, y0 + 1.15, fieldTop, 0, PANEL.narrow, boost);
  // Behind the bands' foot (hidden by the plinth blocks) plain stone.
  wallPolygon(main, field, [[fu0, y0], [fu0 + nb, y0], [fu0 + nb, y0 + 1.15], [fu0, y0 + 1.15]], trim);
  wallPolygon(main, field, [[fu1 - nb, y0], [fu1, y0], [fu1, y0 + 1.15], [fu1 - nb, y0 + 1.15]], trim);

  // The niche: its jambs and the arch's soffit, then its back wall with the doors and the window.
  const op: Opening = { u0: c - nh, u1: c + nh, y0: y0, y1: spring, rise };
  reveal(main, field, op, niche, trim, false);
  const nback = new Wall(wf.at(0, fieldO - niche), wf.at(W, fieldO - niche), 300);
  const door: Opening = { u0: c - 0.85, u1: c + 0.85, y0: y0 + 0.3, y1: y0 + 3.35 };
  const win: Opening = { u0: c - 0.95, u1: c + 0.95, y0: y0 + 5.7, y1: y0 + 9.2 };
  const backPts: V2[] = [[c - nh, y0], [c + nh, y0], [c + nh, spring], ...arc.slice(1, -1).reverse(), [c - nh, spring]];
  nicheBack(main, nback, backPts, [door, win], trim);
  // Doors: the white leaves, a transom light over them.
  reveal(main, nback, door, 0.25, trim);
  main.floodlit = false;
  main.tag = T(AK.door, 0, 1.7, 2.45);
  const dz = -0.25;
  main.face([nback.p3(door.u0, door.y0, dz), nback.p3(door.u1, door.y0, dz), nback.p3(door.u1, door.y0 + 2.45, dz), nback.p3(door.u0, door.y0 + 2.45, dz)], nback.n3, [[0, 0], [1.7, 0], [1.7, 2.45], [0, 2.45]]);
  main.floodlit = true;
  glass(main, nback, { u0: door.u0, u1: door.u1, y0: door.y0 + 2.53, y1: door.y1 }, 0.25);
  fbox(main, nback, door.u0, door.u1, door.y0 + 2.45, door.y0 + 2.53, -0.25, -0.18, T(AK.door, 0, 1.7, 0.1));
  // Two steps up to the door.
  fbox(main, nback, c - 1.15, c + 1.15, lowG, y0 + 0.15, 0, 0.7, trim);
  fbox(main, nback, c - 1.0, c + 1.0, lowG, y0 + 0.3, 0, 0.36, trim);
  // The window (a French window behind the balcony).
  reveal(main, nback, win, 0.2, trim);
  glass(main, nback, win, 0.2);
  // The balcony: a moulded slab on the niche's back, its railing in iron.
  fbox(main, nback, c - 1.45, c + 1.45, y0 + 5.2, y0 + 5.62, 0, 0.62, trim);
  fbox(main, nback, c - 1.5, c + 1.5, y0 + 5.58, y0 + 5.72, 0, 0.67, trim);
  railing(iron, nback, c - 1.42, c + 1.42, y0 + 5.72, 0.62);
  // The emblem in the arch: a painted disc standing out a little, its rim.
  emblem(main, nback, c, y0 + 10.6, 0.5);

  // The plinth blocks either side of the niche, with carved panels.
  for (const [u0, u1] of [[-0.1, c - nh + 0.05], [c + nh - 0.05, W + 0.1]] as const) {
    fbox(main, wf, u0, u1, lowG, y0 + 1.1, -PORTAL_OUT, 0.12, trim);
    moulding(main, wf, u0, u1, y0 + 1.1, [[0.12, 0], [0.17, 0.04], [0.17, 0.1], [-0.9, 0.12]], trim);
  }
  // The hood's ends at the springing.
  for (const u of [c - nh - 0.22, c + nh - 0.12]) fbox(main, field, u, u + 0.34, spring - 0.5, spring + 0.05, 0, 0.16, trim);

  if (detail) {
    // Carved frames round the door and window.
    const fr = 0.3;
    for (const o of [door, win]) {
      const yTop = o.y1 + 0.38;
      for (const [u0, u1] of [[o.u0 - 0.1 - fr, o.u0 - 0.1], [o.u1 + 0.1, o.u1 + 0.1 + fr]] as const) overlayStrip(detail, nback, u0, u1, o.y0, yTop, 0.03, PANEL.narrow, boost);
      wallPolygon(detail, nback, [[o.u0 - 0.1, yTop - fr], [o.u1 + 0.1, yTop - fr], [o.u1 + 0.1, yTop], [o.u0 - 0.1, yTop]], T(AK.carve, PANEL.narrow, 0, boost), 0.03, (u, y) => [(yTop - y) * (0.5 / fr), u * (0.5 / fr)]);
    }
    // The relief panels on the plinth blocks.
    const [rw, rh] = panelSize(PANEL.relief);
    for (const uc of [(c - nh) / 2 - 0.05, (W + c + nh) / 2 + 0.05]) {
      const s = 1.5 / rw;
      wallPolygon(detail, wf, [[uc - 0.75, y0 + 0.17], [uc + 0.75, y0 + 0.17], [uc + 0.75, y0 + 0.17 + rh * s], [uc - 0.75, y0 + 0.17 + rh * s]], T(AK.carve, PANEL.relief, 0, boost), 0.135, (u, y) => [(u - uc + 0.75) / s, (y - y0 - 0.17) / s]);
    }
    // The plaque on the jamb at the right of the doors as you face them.
    const jw = new Wall(wf.at(W - post, 0), wf.at(fu1, fieldO));
    const [pw, ph] = panelSize(PANEL.plaque);
    const pu = (jw.len - pw) / 2;
    wallPolygon(detail, jw, [[pu, y0 + 2.4], [pu + pw, y0 + 2.4], [pu + pw, y0 + 2.4 + ph], [pu, y0 + 2.4 + ph]], T(AK.decal, PANEL.plaque), -0.02, (u, y) => [u - pu, y - y0 - 2.4], neg3(jw.n3));
  }
}

const neg3 = (v: V3): V3 => [-v[0], -v[1], -v[2]];
const PORTAL_CAP: V2[] = [[0, 0], [0.06, 0], [0.06, 0.1], [0.14, 0.18], [0.16, 0.3], [0.16, 0.4], [0, 0.45]];

/** The niche's back wall: an arched outline with the door and window cut out. */
function nicheBack(mb: MeshBuilder, w: Wall, outline: V2[], holes: Opening[], tag: Tag): void {
  mb.tag = tag;
  const contour = outline.map(([u, y]) => new Vector2(u, y));
  const hs = holes.map((h) => [new Vector2(h.u0, h.y0), new Vector2(h.u1, h.y0), new Vector2(h.u1, h.y1), new Vector2(h.u0, h.y1)]);
  const all = contour.concat(...hs);
  const n = w.n3;
  for (const [i, j, k] of ShapeUtils.triangulateShape(contour, hs)) {
    const A = all[i];
    const B = all[j];
    const C = all[k];
    mb.triangle(w.p3(A.x, A.y), w.p3(B.x, B.y), w.p3(C.x, C.y), n, n, n, [w.s0 + A.x, A.y], [w.s0 + B.x, B.y], [w.s0 + C.x, C.y], n);
  }
}

/** The state emblem: a disc of the painted emblem on a shallow drum. */
function emblem(mb: MeshBuilder, w: Wall, uc: number, yc: number, r: number): void {
  const seg = 20;
  const o = 0.07;
  const [pw] = panelSize(PANEL.emblem);
  const pts: V2[] = [];
  for (let k = 0; k < seg; k++) {
    const t = (k / seg) * Math.PI * 2;
    pts.push([uc + Math.cos(t) * r, yc + Math.sin(t) * r]);
  }
  wallPolygon(mb, w, pts, T(AK.decal, PANEL.emblem), o, (u, y) => [((uc - u) / r) * 0.5 * pw + pw / 2, ((y - yc) / r) * 0.5 * pw + pw / 2]);
  mb.tag = T(AK.trim, 0, 0, 1);
  for (let k = 0; k < seg; k++) {
    const [ua, ya] = pts[k];
    const [ub, yb] = pts[(k + 1) % seg];
    const mu = (ua + ub) / 2 - uc;
    const my = (ya + yb) / 2 - yc;
    const l = Math.hypot(mu, my);
    const n: V3 = [w.dir[0] * (mu / l), my / l, w.dir[1] * (mu / l)];
    mb.face([w.p3(ua, ya, 0), w.p3(ub, yb, 0), w.p3(ub, yb, o), w.p3(ua, ya, o)], n, [[0, 0], [1, 0], [1, o], [0, o]]);
  }
}

/** A wrought-iron balcony railing: rails and posts, the scrollwork as a pierced panel, round three sides. */
function railing(mb: MeshBuilder, w: Wall, u0: number, u1: number, y: number, depth: number): void {
  const h = 1.02;
  const runs: [V3, V3][] = [
    [w.p3(u0, y, depth), w.p3(u1, y, depth)],
    [w.p3(u0, y, 0), w.p3(u0, y, depth)],
    [w.p3(u1, y, depth), w.p3(u1, y, 0)],
  ];
  for (const [a, b] of runs) {
    ironPanel(mb, a, b, y + 0.06, y + h - 0.05, IRON.railing);
    ironBar(mb, a, b, y + h - 0.03, 0.03);
    ironBar(mb, a, b, y + 0.04, 0.02);
  }
  for (const p of [w.p3(u0, y, depth), w.p3(u1, y, depth)]) ironPost(mb, p, h, 0.025);
}

/** A square iron bar along a to b (horizontal) at height y, half-size r. */
function ironBar(mb: MeshBuilder, a: V3, b: V3, y: number, r: number): void {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  mb.tag = [0, 0, 0, 0];
  mb.box((a[0] + b[0]) / 2, (a[2] + b[2]) / 2, y - r, y + r, Math.hypot(dx, dz), 2 * r, Math.atan2(dz, dx));
}

/** A vertical iron post from p up h meters. */
function ironPost(mb: MeshBuilder, p: V3, h: number, r: number): void {
  mb.tag = [0, 0, 0, 0];
  mb.box(p[0], p[2], p[1], p[1] + h, 2 * r, 2 * r, 0);
}
