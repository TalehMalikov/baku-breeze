import type { Terrain } from '../terrain';
import { IRON, ironPanel } from './academyIron';
import { fbox, moulding, reveal, Wall, wallFace, wallPolygon, type Opening, type Tag } from './academyKit';
import { AK, PANEL, panelSize } from './academyMaterial';
import { MeshBuilder, pointedArch, type V2, type V3 } from './meshBuilder';

/**
 * Sheikh Shamil Street's dressing, drawn with the Academy's stone and iron:
 * the octagonal ventilation kiosk of Icheri Sheher metro station by the Old
 * City wall (carved relief panels round its base, paired pointed-arch girih
 * screens round its upper stage, a low stone roof with a finial), and the
 * black railings along the curbs on the lower part of the street.
 */

const T = (kind: number, a = 0, b = 0, c = 0): Tag => [kind, a, b, c];
const TRIM = T(AK.trim);

/** The kiosk: its middle, the distance from it to each face, and the turn of its faces (radians). */
const KIOSK = { at: [-435.8, 38.1] as V2, apothem: 2.45 };
/** The Old City wall's outer face beside it (the kiosk's faces line up with it). */
const CITY_WALL: [V2, V2] = [[-442.8, 0.3], [-425.1, 65.3]];

export function buildShamilStreet(main: MeshBuilder, iron: MeshBuilder, terrain: Terrain, low: boolean): void {
  kiosk(main, terrain, low);
  mirzabekovDome(main, terrain, low);
  if (!low) railings(iron, terrain);
}

const LEDGE: V2[] = [[0, 0], [0.06, 0.02], [0.09, 0.08], [0.09, 0.14], [0.0, 0.18]];
const CORNICE: V2[] = [[0, 0], [0.05, 0], [0.05, 0.08], [0.12, 0.13], [0.2, 0.16], [0.22, 0.26], [0.22, 0.3], [0.0, 0.3]];
const PLINTH: V2[] = [[0, 0], [0.07, 0], [0.07, 0.22], [0.0, 0.28]];

function kiosk(mb: MeshBuilder, terrain: Terrain, low: boolean): void {
  const [cx, cz] = KIOSK.at;
  const [wa, wb] = CITY_WALL;
  const turn = Math.atan2(wb[1] - wa[1], wb[0] - wa[0]);
  const R = KIOSK.apothem / Math.cos(Math.PI / 8);
  // Corners counterclockwise in x/z (positive area), a face parallel to the city wall.
  const ring: V2[] = [];
  for (let k = 0; k < 8; k++) {
    const a = turn - Math.PI / 8 - (k * Math.PI) / 4;
    ring.push([cx + Math.cos(a) * R, cz + Math.sin(a) * R]);
  }
  let area = 0;
  for (let i = 0, j = 7; i < 8; j = i++) area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  if (area < 0) ring.reverse();
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, z] of ring) {
    lo = Math.min(lo, terrain.heightAt(x, z));
    hi = Math.max(hi, terrain.heightAt(x, z));
  }
  const y0 = hi; // the base course's top meets the highest paving
  const ledge = y0 + 1.95;
  const top = ledge + 0.18 + 1.75;
  const roofY = top + 0.3;
  const prev = mb.ground;
  mb.ground = y0;
  const side = 2 * KIOSK.apothem * Math.tan(Math.PI / 8);
  const m = Math.tan(Math.PI / 8);
  const [lw] = panelSize(PANEL.lattice);
  for (let k = 0; k < 8; k++) {
    const w = new Wall(ring[k], ring[(k + 1) % 8], k * side);
    // The base: a plinth course, a framed relief panel of girih.
    wallFace(mb, w, 0, side, lo - 0.3, ledge, [], TRIM);
    moulding(mb, w, 0, side, y0 - 0.02, PLINTH, TRIM, -m, m);
    const pu0 = 0.28;
    const pu1 = side - 0.28;
    const py0 = y0 + 0.45;
    const py1 = ledge - 0.35;
    // The panel's frame stands out; the carving sits in it.
    if (!low) {
      fbox(mb, w, pu0 - 0.06, pu1 + 0.06, py0 - 0.06, py0, 0, 0.035, TRIM);
      fbox(mb, w, pu0 - 0.06, pu1 + 0.06, py1, py1 + 0.06, 0, 0.035, TRIM);
      fbox(mb, w, pu0 - 0.06, pu0, py0, py1, 0, 0.035, TRIM);
      fbox(mb, w, pu1, pu1 + 0.06, py0, py1, 0, 0.035, TRIM);
    }
    wallPolygon(mb, w, [[pu0, py0], [pu1, py0], [pu1, py1], [pu0, py1]], T(AK.carve, PANEL.lattice, 0, 0.5), 0.004, (u, y) => [((u - pu0) * lw) / 0.7, ((y - py0) * lw) / 0.7]);
    moulding(mb, w, 0, side, ledge, LEDGE, TRIM, -m, m);
    // The upper stage: two pointed arches, each filled with a pierced girih screen set back in it.
    const ys = ledge + 0.18;
    const arches: Opening[] = [];
    const aw = (side - 0.2 - 0.12) / 2;
    for (let j = 0; j < 2; j++) {
      const u0 = 0.1 + j * (aw + 0.12);
      arches.push({ u0, u1: u0 + aw, y0: ys + 0.08, y1: top - 0.12 - aw * 0.55, rise: aw * 0.55 });
    }
    // On phones the screens sit flush in an unbroken wall.
    wallFace(mb, w, 0, side, ys, top, low ? [] : arches, TRIM);
    for (const op of arches) {
      if (!low) reveal(mb, w, op, 0.09, TRIM);
      const arc = pointedArch(op.u1 - op.u0, op.rise!, 12);
      const mid = (op.u0 + op.u1) / 2;
      const pts: V2[] = [[op.u0, op.y0], [op.u1, op.y0], [op.u1, op.y1], ...arc.slice(1, -1).reverse().map(([u, y]) => [mid + u, op.y1 + y] as V2), [op.u0, op.y1]];
      const k = lw / 0.57;
      wallPolygon(mb, w, pts, T(AK.carve, PANEL.lattice, 1, 0.5), low ? 0.004 : -0.09, (u, y) => [(u - mid) * k + lw * 2.5, (y - op.y0) * k]);
    }
    moulding(mb, w, 0, side, top, CORNICE, TRIM, -m, m);
  }
  // The roof: a low eight-sided pyramid from the cornice's edge, a stone finial.
  const eaves = ring.map(([x, z]) => {
    const dx = x - cx;
    const dz = z - cz;
    const l = Math.hypot(dx, dz);
    const s = (l + 0.22 / Math.cos(Math.PI / 8)) / l;
    return [cx + dx * s, cz + dz * s] as V2;
  });
  const apex: V3 = [cx, roofY + 0.62, cz];
  mb.tag = TRIM;
  for (let k = 0; k < 8; k++) {
    const a = eaves[k];
    const b = eaves[(k + 1) % 8];
    const mx = (a[0] + b[0]) / 2 - cx;
    const mz = (a[1] + b[1]) / 2 - cz;
    const l = Math.hypot(mx, mz);
    const slope = 0.62 / l;
    mb.face([[a[0], roofY, a[1]], [b[0], roofY, b[1]], apex], [mx / l, 1 / slope / l, mz / l], [[0, 0], [side, 0], [side / 2, l]]);
  }
  if (!low) {
    mb.lathe(cx, cz, [
      { r: 0.0, y: roofY + 0.5 },
      { r: 0.16, y: roofY + 0.56 },
      { r: 0.16, y: roofY + 0.64 },
      { r: 0.09, y: roofY + 0.7 },
      { r: 0.15, y: roofY + 0.8 },
      { r: 0.15, y: roofY + 0.88 },
      { r: 0.08, y: roofY + 0.98 },
      { r: 0.0, y: roofY + 1.06 },
    ], 8, { faceted: true, phase: Math.PI / 8 });
  }
  mb.ground = prev;
}

/**
 * The house of the Mirzabekov brothers (OSM 196291854), at the bottom of the
 * street on Istiqlaliyyat: the generic building code draws its block, but not
 * the ribbed dome on a drum over its rounded corner that marks the street's
 * end. Its outline, as in the city data, gives the roof's height the same way.
 */
const MIRZABEKOV_RING = [
  -601.4, 10.4, -595.2, -12.6, -579.1, -7.8, -557.9, -1.4, -548.3, 1.5, -546.5, 2.2, -545.4, 3.1, -544.8, 4.1, -544.7, 5.2, -544.6, 6.2,
  -544.4, 7.6, -544.4, 9.2, -543.5, 39.8, -564.5, 42.3, -573.7, 42.8, -584.4, 43.5, -584, 50.8, -602.3, 50.8, -610.1, 49.3, -599, 13.5,
  -581.9, 18.5, -585.2, 31.6, -564.5, 31.4, -565.3, 16.3, -567.7, 13.2, -594.4, 5.8, -596.4, 12.2,
];
/** Its height in the city data (eight storeys) and the rounded corner: the arc's middle and radius. */
const MIRZABEKOV = { height: 26.4, corner: [-549.7, 7.05] as V2, radius: 5.72, toward: [0.857, -0.516] as V2 };

function mirzabekovDome(mb: MeshBuilder, terrain: Terrain, low: boolean): void {
  const roof = terrain.minHeightUnder(MIRZABEKOV_RING) - 0.1 + MIRZABEKOV.height;
  const r = 3.3;
  const [cx0, cz0] = MIRZABEKOV.corner;
  const k = MIRZABEKOV.radius - r - 0.35;
  const cx = cx0 + MIRZABEKOV.toward[0] * k;
  const cz = cz0 + MIRZABEKOV.toward[1] * k;
  const seg = low ? 12 : 24;
  const prev = mb.ground;
  mb.ground = roof - 26;
  // The drum: a plinth, the wall with small windows painted dark between pilasters, a cornice.
  mb.tag = TRIM;
  mb.lathe(cx, cz, [
    { r: r + 0.25, y: roof - 0.6 },
    { r: r + 0.25, y: roof + 0.5 },
    { r, y: roof + 0.6 },
    { r, y: roof + 2.7 },
    { r: r + 0.22, y: roof + 2.85 },
    { r: r + 0.3, y: roof + 3.1 },
    { r: r + 0.3, y: roof + 3.25 },
    { r: r - 0.05, y: roof + 3.3 },
  ], seg, { faceted: true });
  if (!low) {
    // Windows round the drum: dark panels just proud of it.
    mb.tag = T(AK.dark);
    const floodlit = mb.floodlit;
    mb.floodlit = false;
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * Math.PI * 2;
      const w = new Wall([cx + Math.cos(a - 0.12) * (r + 0.02), cz + Math.sin(a - 0.12) * (r + 0.02)], [cx + Math.cos(a + 0.12) * (r + 0.02), cz + Math.sin(a + 0.12) * (r + 0.02)]);
      wallPolygon(mb, w, [[0, roof + 1.0], [w.len, roof + 1.0], [w.len, roof + 2.2], [w.len / 2, roof + 2.45], [0, roof + 2.2]], T(AK.dark), 0.01);
    }
    mb.floodlit = floodlit;
  }
  // The dome: a ribbed zinc cupola (diamond scales), a lantern and a spire.
  const dome: { r: number; y: number }[] = [];
  const steps = low ? 5 : 9;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * (Math.PI / 2);
    dome.push({ r: (r - 0.05) * Math.cos(t), y: roof + 3.3 + 3.0 * Math.sin(t) });
  }
  dome[dome.length - 1] = { r: 0.55, y: roof + 6.2 };
  mb.tag = T(AK.zinc);
  mb.lathe(cx, cz, dome, seg, { faceted: true });
  mb.tag = TRIM;
  mb.lathe(cx, cz, [
    { r: 0.55, y: roof + 6.15 },
    { r: 0.5, y: roof + 6.9 },
    { r: 0.6, y: roof + 7.0 },
    { r: 0.0, y: roof + 7.5 },
  ], 8, { faceted: true });
  mb.tag = T(AK.zinc);
  mb.lathe(cx, cz, [
    { r: 0.08, y: roof + 7.4 },
    { r: 0.05, y: roof + 8.6 },
    { r: 0.0, y: roof + 8.7 },
  ], 6);
  if (!low) {
    // Ribs down the dome.
    mb.tag = TRIM;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      for (let j = 0; j + 1 < dome.length - 1; j++) {
        const p = dome[j];
        const q = dome[j + 1];
        const o = 0.06;
        const w = 0.07;
        const P = (d: { r: number; y: number }, s: number, out: number): V3 => [cx + ca * (d.r + out) - sa * s, d.y + out * 0.3, cz + sa * (d.r + out) + ca * s];
        mb.face([P(p, -w, o), P(p, w, o), P(q, w, o), P(q, -w, o)], [ca, 0.4, sa], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      }
    }
  }
  mb.ground = prev;
}

/**
 * Black railings along the curbs of Sheikh Shamil Street's lower stretch,
 * where it drops toward the metro (the photos show them on both sides),
 * broken at the crossings and building entrances.
 */
const RAILS: [V2, V2][] = [];

function railings(iron: MeshBuilder, terrain: Terrain): void {
  for (const [a, b] of RAILS) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(len / 2.8));
    for (let k = 0; k < n; k++) {
      const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n] as V2;
      const q = [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n] as V2;
      const yp = terrain.heightAt(p[0], p[1]);
      const yq = terrain.heightAt(q[0], q[1]);
      const y = Math.min(yp, yq);
      ironPanel(iron, [p[0], y, p[1]], [q[0], y, q[1]], y + 0.02, y + Math.max(yp, yq) - y + 0.9, IRON.street);
      iron.tag = [0, 0, 0, 0];
      iron.box(p[0], p[1], yp - 0.05, yp + 0.98, 0.05, 0.05, Math.atan2(q[1] - p[1], q[0] - p[0]));
    }
  }
}
