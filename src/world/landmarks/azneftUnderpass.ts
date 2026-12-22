import { Color, Group, Mesh, ShapeUtils, Vector2 } from 'three';
import { addLandmarkLamps, addLampLight } from '../../render/lampLight';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { addDrapeCut, DrapeBuilder } from '../drape';
import { dabArea, dabCarriageway, dabKeepOut, DAB_ON } from '../driveAtBaku';
import { addGroundDetail, GROUND_KIND } from '../groundDetail';
import { clearProps } from '../propClearings';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from '../surfaces';
import type { Terrain } from '../terrain';
import { azIronPanel, azneftIron, AZ_IRON } from './azneftIron';
import { AZ, azneftMaterial, azneftShelter, INSIDE } from './azneftMaterial';
import { MeshBuilder, normalize, ringArea, type V2, type V3 } from './meshBuilder';
import { nearOnly } from './nearOnly';
import { stoneMaterial } from './stone';

/**
 * The pedestrian underpass under Azneft Square, after OpenStreetMap and photos
 * (see CREDITS.md and docs/CONTEXT.md). Its passage runs under Neftchilar
 * Avenue from the Boulevard to the Philharmonic garden's side, with a branch
 * to the Azneft building's corner (OSM ways 224648429, 686457580), and a
 * second one crosses the avenue's southern arm (249021133).
 *
 * On the Boulevard side the stairs go down inside a pavilion (OSM's roof, way
 * 224648430, which this replaces): a rotunda of twelve round arches on square
 * piers in warm yellow limestone, its drum of big ashlar blocks under a
 * projecting cornice, a low glass dome on dark ribs over a gilded soffit, a
 * bronze cage chandelier, black lanterns on every pier, wrought-iron double
 * gates in the arches toward the stairs and screens over stone sills in the
 * others. Inside, a polished cream floor round a stairwell under a limestone
 * balustrade: wide marble stairs on the north side, two escalators on the
 * south, down to a white marble hall lit warm and the passage going west.
 *
 * The other entrances are open stairwells in the paving, walled in polished
 * pinkish beige marble under a wide coping, each with its tunnel's mouth under
 * a projecting lintel at its foot (the Philharmonic garden's, by the bus stop,
 * with an escalator beside its stairs).
 *
 * The tunnels themselves aren't walkable (the stairwells keep walkers out);
 * phones get the pavilion's shell only (its piers and stairwell still stop
 * walkers and cars).
 */

/** OSM buildings this replaces (the pavilion's roof, drawn as a floating ring before). */
export const AZNEFT_REPLACED = [224648430];

const FULL = !QUALITY.low;
/** `?azneft=0` leaves it all out (the roof stays out too), for comparing the frame rate without it. */
const ON = new URLSearchParams(location.search).get('azneft') !== '0';
const D2R = Math.PI / 180;

interface Site {
  /** The rotunda's middle (OSM's roof) and the unit direction toward the top of its stairs. */
  c: V2;
  axis: V2;
}

function unit(v: V2): V2 {
  const l = Math.hypot(v[0], v[1]);
  return [v[0] / l, v[1] / l];
}

/**
 * The pavilions. The photos (2012-2026) show this one only, on the Boulevard
 * side; the Philharmonic garden's entrance across the avenue is an open
 * stairwell (STAIRWELLS below). A twin elsewhere would be one more line here.
 */
const SITES: Site[] = [
  // OSM's roof (way 224648430); its stairs (way 686457577) go down westward from (-121.1, 349.8) to (-132.9, 351.9).
  { c: [-127.5, 350.95], axis: unit([11.8, -2.1]) },
];

/** The open stairwells, from OSM's steps: the top and foot of the flight, as OSM draws them. */
interface Stairwell {
  name: string;
  top: V2;
  foot: V2;
  width: number;
  depth: number;
  /** The escalator beside the stairs, on the right or left going down. */
  escalator?: 'left' | 'right';
}
const STAIRWELLS: Stairwell[] = [
  // The Philharmonic garden's (way 249021103), at the "Filarmoniya bağı" bus stop, down toward the east-south-east.
  { name: 'philharmonic', top: [-218.0, 354.9], foot: [-207.3, 360.1], width: 5.6, depth: 5.0, escalator: 'right' },
  // At the Azneft building's corner (way 686457579), down toward the north-north-east.
  { name: 'azneft-corner', top: [-245.3, 399.2], foot: [-241.2, 393.4], width: 3.6, depth: 4.3 },
  // The southern underpass's two ends (ways 249021132, 249021134).
  { name: 'south-west', top: [-175.1, 439.0], foot: [-179.7, 446.7], width: 3.4, depth: 4.0 },
  { name: 'south-east', top: [-141.2, 457.6], foot: [-148.0, 466.2], width: 3.4, depth: 4.0 },
];

// The pavilion, in meters from its middle and over its floor (from photos, scaled by the people in them).
const R_OUT = 6.1; // the piers' outer faces
const R_IN = 5.2; // and inner
const PIER = 0.45; // half a pier's width
const BAYS = 12;
const BASE = 0.36; // the piers' bases
const IMPOST = 2.45; // the capitals' foot
const SPRING = 2.62; // where the arches spring
const TOP = 4.05; // the arcade's top course (a whole number of courses)
const DRUM = 4.77; // the cornice's foot
const COURSE = 0.45;
const BLOCK = 1.05;
const PLINTH = 6.55; // the low step round it
const STEP = 0.12;
const APRON = 7.9; // the pale ring of pavers round the step
const SOFFIT = 4.6; // where the gilded soffit leaves the drum inside
const DOME_R = 6.0; // the glass rises from just inside the cornice's crown
const DOME_Y = 5.19;
const APEX = 6.65;
const GLASS_R = 4.15; // the glass seen from inside, within the soffit
const PIT_S = 4.2; // the stairwell's open half length (along the axis) and half width
const PIT_W = 3.0;
const DEPTH = 5.6;
const RISERS = 36;
const TREAD = 0.3;
/** Where the hall below ends and the passage goes on west (along the axis from the middle). */
const HALL_END = -8.6;
const PASSAGE_END = -20;
const PASSAGE_H = 3.3;

type Tag = [number, number, number, number];
const STONE: Tag = [AZ.stone, COURSE, BLOCK, 0.22];
const STONE_IN: Tag = [AZ.stone, COURSE, BLOCK, INSIDE];
const PLAIN: Tag = [AZ.stone, 0, 0, 0.22];
const PLAIN_IN: Tag = [AZ.stone, 0, 0, INSIDE];
const VOUSSOIR_IN: Tag = [AZ.stone, 0.42, 0, INSIDE];
const FLOOR: Tag = [AZ.marble, 2, 0.8, INSIDE];
const TREADS: Tag = [AZ.marble, 2, 0, INSIDE];
const WHITE: Tag = [AZ.marble, 0, 1.2, INSIDE];
const PINK: Tag = [AZ.marble, 1, 1.2, 0];
/** Inside the open stairwells, lit by their wall lamps after dark. */
const PINK_IN: Tag = [AZ.marble, 1, 1.2, 0.55];
const PINK_TOP: Tag = [AZ.marble, 1, 0, 0];
const CREAM_STEP: Tag = [AZ.marble, 2, 0, 0.55];
const GOLD: Tag = [AZ.gold, 0.62, 0, INSIDE];
const LAMP: Tag = [AZ.lamp, 1, 0, 0];
const DIM_LAMP: Tag = [AZ.lamp, 0.35, 0, 0];
const STEEL: Tag = [AZ.steel, 0, 0, 0];
const RUBBER: Tag = [AZ.rubber, 0, 0, 0];
const STEPS: Tag = [AZ.rubber, 1, 0, 0];
const GLASS: Tag = [AZ.glass, 0, 0, 0];
const DARK: Tag = [AZ.dark, 0, 0, 0];
const passage = (tone: number): Tag => [AZ.passage, tone, 0, 0];
const IRON: Tag = [0, 0, 0, 0];

const UP: V3 = [0, 1, 0];
const DOWN: V3 = [0, -1, 0];

/** The pavilion's frame: s along its axis (toward the top of the stairs), o across (to the left of the axis). */
class Frame {
  readonly n: V2;
  constructor(
    readonly c: V2,
    readonly e: V2,
  ) {
    this.n = [e[1], -e[0]];
  }

  at(s: number, o: number): V2 {
    return [this.c[0] + s * this.e[0] + o * this.n[0], this.c[1] + s * this.e[1] + o * this.n[1]];
  }

  p3(s: number, o: number, y: number): V3 {
    const p = this.at(s, o);
    return [p[0], y, p[1]];
  }

  /** The world direction of (s, o). */
  vec(s: number, o: number): V3 {
    return [s * this.e[0] + o * this.n[0], 0, s * this.e[1] + o * this.n[1]];
  }

  dir(phi: number): V3 {
    return this.vec(Math.cos(phi), Math.sin(phi));
  }

  polar(r: number, phi: number, y: number): V3 {
    return this.p3(r * Math.cos(phi), r * Math.sin(phi), y);
  }
}

const add3 = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len3 = (a: V3) => Math.hypot(a[0], a[1], a[2]);

/**
 * Revolves a profile ([r, y] points) about the frame's middle from phi0 to phi1:
 * facing out where the profile runs up (as MeshBuilder.lathe), uv from `uv`.
 */
function revolve(mb: MeshBuilder, f: Frame, profile: V2[], segs: number, uv: (r: number, y: number, phi: number) => V2, phi0 = 0, phi1 = Math.PI * 2): void {
  const pn: V2[] = profile.map((_, k) => {
    const a = profile[Math.max(k - 1, 0)];
    const b = profile[Math.min(k + 1, profile.length - 1)];
    const dr = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dr, dy) || 1;
    return [dy / l, -dr / l];
  });
  for (let i = 0; i < segs; i++) {
    const t0 = phi0 + ((phi1 - phi0) * i) / segs;
    const t1 = phi0 + ((phi1 - phi0) * (i + 1)) / segs;
    for (let k = 0; k + 1 < profile.length; k++) {
      const [r0, y0] = profile[k];
      const [r1, y1] = profile[k + 1];
      if (r0 < 1e-6 && r1 < 1e-6) continue;
      const nrm = (n: V2, t: number): V3 => {
        const d = f.dir(t);
        return normalize([d[0] * n[0], n[1], d[2] * n[0]]);
      };
      const a = f.polar(r0, t0, y0);
      const b = f.polar(r0, t1, y0);
      const c = f.polar(r1, t1, y1);
      const d = f.polar(r1, t0, y1);
      const na = nrm(pn[k], t0);
      const nb = nrm(pn[k], t1);
      const nc = nrm(pn[k + 1], t1);
      const nd = nrm(pn[k + 1], t0);
      const out = nrm([(pn[k][0] + pn[k + 1][0]) / 2, (pn[k][1] + pn[k + 1][1]) / 2], (t0 + t1) / 2);
      if (r0 > 1e-6) mb.triangle(a, b, c, na, nb, nc, uv(r0, y0, t0), uv(r0, y0, t1), uv(r1, y1, t1), out);
      if (r1 > 1e-6) mb.triangle(a, c, d, na, nc, nd, uv(r0, y0, t0), uv(r1, y1, t1), uv(r1, y1, t0), out);
    }
  }
}

/** A square bar from a to b, `w` across, its faces turned to the horizontal and up (no ends). */
function bar(mb: MeshBuilder, a: V3, b: V3, w: number): void {
  const d = sub3(b, a);
  const L = len3(d);
  if (L < 1e-5) return;
  const dn: V3 = [d[0] / L, d[1] / L, d[2] / L];
  let side = cross3(dn, UP);
  if (len3(side) < 1e-3) side = [1, 0, 0];
  side = normalize(side);
  const up = normalize(cross3(side, dn));
  const h = w / 2;
  const q = (p: V3, s: number, u: number): V3 => [p[0] + side[0] * s + up[0] * u, p[1] + side[1] * s + up[1] * u, p[2] + side[2] * s + up[2] * u];
  const uvs: V2[] = [[0, 0], [L, 0], [L, w], [0, w]];
  mb.face([q(a, -h, h), q(b, -h, h), q(b, h, h), q(a, h, h)], up, uvs);
  mb.face([q(a, -h, -h), q(b, -h, -h), q(b, h, -h), q(a, h, -h)], [-up[0], -up[1], -up[2]], uvs);
  mb.face([q(a, h, -h), q(b, h, -h), q(b, h, h), q(a, h, h)], side, uvs);
  mb.face([q(a, -h, -h), q(b, -h, -h), q(b, -h, h), q(a, -h, h)], [-side[0], -side[1], -side[2]], uvs);
}

/** A box in the frame: s0..s1 along, o0..o1 across, y0..y1 (its foot left out unless `foot`). */
function fbox(mb: MeshBuilder, f: Frame, s0: number, s1: number, o0: number, o1: number, y0: number, y1: number, tag: Tag, foot = false): void {
  mb.tag = tag;
  const P = (s: number, o: number, y: number) => f.p3(s, o, y);
  const es = f.vec(1, 0);
  const eo = f.vec(0, 1);
  const ds = s1 - s0;
  const dd = o1 - o0;
  mb.face([P(s1, o0, y0), P(s1, o1, y0), P(s1, o1, y1), P(s1, o0, y1)], es, [[o0, y0], [o1, y0], [o1, y1], [o0, y1]]);
  mb.face([P(s0, o0, y0), P(s0, o1, y0), P(s0, o1, y1), P(s0, o0, y1)], [-es[0], 0, -es[2]], [[o0, y0], [o1, y0], [o1, y1], [o0, y1]]);
  mb.face([P(s0, o1, y0), P(s1, o1, y0), P(s1, o1, y1), P(s0, o1, y1)], eo, [[s0, y0], [s1, y0], [s1, y1], [s0, y1]]);
  mb.face([P(s0, o0, y0), P(s1, o0, y0), P(s1, o0, y1), P(s0, o0, y1)], [-eo[0], 0, -eo[2]], [[s0, y0], [s1, y0], [s1, y1], [s0, y1]]);
  mb.face([P(s0, o0, y1), P(s1, o0, y1), P(s1, o1, y1), P(s0, o1, y1)], UP, [[0, 0], [ds, 0], [ds, dd], [0, dd]]);
  if (foot) mb.face([P(s0, o0, y0), P(s1, o0, y0), P(s1, o1, y0), P(s0, o1, y0)], DOWN, [[0, 0], [ds, 0], [ds, dd], [0, dd]]);
}

/** A frame turned to face `phi` (s radial, o tangential), for the piers and bays. */
function turned(f: Frame, phi: number): Frame {
  const d = f.dir(phi);
  return new Frame(f.c, [d[0], d[2]]);
}

/** The +side jamb of a bay at radius r (pier sides parallel to the piers' middles), in the bay's frame. */
function jamb(r: number): V2 {
  const half = Math.PI / BAYS;
  const l = Math.sqrt(r * r - PIER * PIER);
  return [l * Math.cos(half) + PIER * Math.sin(half), l * Math.sin(half) - PIER * Math.cos(half)];
}

export function createAzneftUnderpass(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'azneft-underpass';
  const footprints: Footprint[] = [];
  if (!ON) return { group, footprints };
  if (!FULL) {
    for (const site of SITES) group.add(...pavilionShell(site, terrain, footprints));
    return { group, footprints };
  }
  const main = new MeshBuilder();
  const glass = new MeshBuilder();
  const iron = new MeshBuilder();
  iron.floodlit = false;
  const lamps: { x: number; z: number; kind: number; heading: number }[] = [];
  SITES.forEach((site, i) => {
    const F = pavilion(main, glass, iron, site, terrain, footprints, lamps);
    azneftShelter.value[i].set(site.c[0], site.c[1], R_OUT + 0.05, F + 5.0);
  });
  for (const w of STAIRWELLS) stairwell(main, iron, w, terrain, footprints);
  addLandmarkLamps(lamps);

  const material = azneftMaterial();
  const mesh = new Mesh(main.build(), material);
  mesh.name = 'azneft-pavilion';
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  // The dome's glass lets the sun through: no shadow from it.
  const dome = new Mesh(glass.build(), material);
  dome.name = 'azneft-dome';
  dome.receiveShadow = true;
  group.add(dome);
  const ironMesh = new Mesh(iron.build(), azneftIron());
  ironMesh.name = 'azneft-iron';
  ironMesh.castShadow = true;
  group.add(nearOnly(ironMesh, 260, 0));
  for (const site of SITES) group.add(plaza(site, terrain));
  return { group, footprints };
}

/** A pier's footprint (walkers and cars stop at it). */
function pierFootprint(pf: Frame): Footprint {
  const pr: V2[] = [pf.at(R_IN - 0.05, -PIER - 0.05), pf.at(R_OUT + 0.05, -PIER - 0.05), pf.at(R_OUT + 0.05, PIER + 0.05), pf.at(R_IN - 0.05, PIER + 0.05)];
  return footprintFromRing(ringArea(pr) < 0 ? pr.reverse() : pr);
}

/** The pavilion's stairwell, kept out of (nobody walks or drives down it). */
function pitFootprint(f: Frame): Footprint {
  const pit: V2[] = [f.at(-PIT_S - 0.3, -PIT_W - 0.3), f.at(PIT_S, -PIT_W - 0.3), f.at(PIT_S, PIT_W + 0.3), f.at(-PIT_S - 0.3, PIT_W + 0.3)];
  return footprintFromRing(ringArea(pit) < 0 ? pit.reverse() : pit);
}

/** Builds a pavilion; returns its floor's height. */
function pavilion(
  main: MeshBuilder,
  glass: MeshBuilder,
  iron: MeshBuilder,
  site: Site,
  terrain: Terrain,
  footprints: Footprint[],
  lamps: { x: number; z: number; kind: number; heading: number }[],
): number {
  const f = new Frame(site.c, site.axis);
  // The ground round it: the step stands on its highest point, its riser goes below its lowest.
  let gHi = -Infinity;
  let gLo = Infinity;
  for (let k = 0; k < 16; k++) {
    const p = f.polar(PLINTH, (k / 16) * Math.PI * 2, 0);
    const h = terrain.heightAt(p[0], p[2]);
    gHi = Math.max(gHi, h);
    gLo = Math.min(gLo, h);
  }
  // A low step over the paving (on average; the paving falls a little toward the sea).
  const F = (gHi + gLo) / 2 + 0.13;
  const rel = (r: number, y: number, phi: number): V2 => [r * phi, y - F];
  const ring = (r: number, n: number): V2[] => Array.from({ length: n }, (_, k) => {
    const p = f.polar(r, (k / n) * Math.PI * 2, 0);
    return [p[0], p[2]] as V2;
  });
  // The ground's drapes leave the rotunda and its apron to them.
  addDrapeCut(ring(APRON + 0.03, 40).flat());
  const clear = ring(12.5, 24);
  clearProps(clear.flat(), { trees: true, lamps: true, promenade: true });

  main.ground = gLo;
  main.floodlit = true;
  main.sunk = null;

  // The step round it and its riser.
  main.tag = PLAIN;
  revolve(main, f, [[PLINTH, F - STEP - 0.1], [PLINTH, F]], 64, rel);
  revolve(main, f, [[PLINTH, F], [R_OUT - 0.02, F]], 64, (r, _y, phi) => [r * phi, r]);
  // A ring of pale pavers round it, graded from the step's foot to the paving (the ground here falls toward the sea).
  main.tag = [AZ.stone, 0.45, 0.6, 0];
  {
    const n = 64;
    const at = (r: number, k: number, y: number | null): V3 => {
      const p = f.polar(r, (k / n) * Math.PI * 2, 0);
      return [p[0], y ?? terrain.heightAt(p[0], p[2]) + DRAPE_LIFT + 0.01, p[2]];
    };
    for (let k = 0; k < n; k++) {
      const a = at(PLINTH, k, F - STEP);
      const b = at(PLINTH, k + 1, F - STEP);
      const c = at(APRON, k + 1, null);
      const d = at(APRON, k, null);
      const u0 = (k / n) * Math.PI * 2 * APRON;
      const u1 = ((k + 1) / n) * Math.PI * 2 * APRON;
      const nrm = normalize(cross3(sub3(c, a), sub3(d, b)));
      main.face([a, b, c, d], nrm[1] > 0 ? nrm : [-nrm[0], -nrm[1], -nrm[2]], [[u0, PLINTH], [u1, PLINTH], [u1, APRON], [u0, APRON]]);
    }
  }

  // The arcade, bay by bay: bay b's middle at b * 30 degrees from the axis, the piers between.
  const step = (Math.PI * 2) / BAYS;
  const [xo, ao] = jamb(R_OUT);
  const [xi, ai] = jamb(R_IN);
  const N = 16;
  for (let b = 0; b < BAYS; b++) {
    const phi = b * step;
    const bf = turned(f, phi);
    // A point on the cylinder of radius r, y across the bay's middle, at height h.
    const cyl = (r: number, y: number, h: number): V3 => bf.p3(Math.sqrt(r * r - y * y), y, h);
    const radial = (y: number, r: number): V3 => {
      const x = Math.sqrt(r * r - y * y);
      return normalize(bf.vec(x, y));
    };
    const faces: [number, number, number, Tag][] = [[R_OUT, ao, 1, STONE], [R_IN, ai, -1, STONE_IN]];
    for (const [r, a, sign, tag] of faces) {
      main.floodlit = sign > 0;
      main.tag = tag;
      const uvAt = (p: V3): V2 => {
        const lx = (p[0] - f.c[0]) * f.e[0] + (p[2] - f.c[1]) * f.e[1];
        const ly = (p[0] - f.c[0]) * f.n[0] + (p[2] - f.c[1]) * f.n[1];
        return [r * Math.atan2(ly, lx), p[1] - F];
      };
      // The arch's edge (the rise is the outer arch's, so both faces' crowns meet one course).
      const edge = (t: number): [number, number] => [a * Math.cos(t), F + SPRING + ao * Math.sin(t)];
      for (let i = 0; i < N; i++) {
        const [y0, h0] = edge((Math.PI * i) / N);
        const [y1, h1] = edge((Math.PI * (i + 1)) / N);
        const pts = [cyl(r, y0, h0), cyl(r, y1, h1), cyl(r, y1, F + TOP), cyl(r, y0, F + TOP)];
        const n = radial((y0 + y1) / 2, r);
        main.face(pts, sign > 0 ? n : [-n[0], 0, -n[2]], pts.map(uvAt));
      }
      // The halves of the piers either side.
      for (const side of [-1, 1]) {
        const segs = 2;
        for (let k = 0; k < segs; k++) {
          const ta = Math.atan2(a, Math.sqrt(r * r - a * a)) + ((step / 2 - Math.atan2(a, Math.sqrt(r * r - a * a))) * k) / segs;
          const tb = Math.atan2(a, Math.sqrt(r * r - a * a)) + ((step / 2 - Math.atan2(a, Math.sqrt(r * r - a * a))) * (k + 1)) / segs;
          const A = bf.polar(r, side * ta, F + BASE);
          const B = bf.polar(r, side * tb, F + BASE);
          const pts: V3[] = [A, B, [B[0], F + TOP, B[2]], [A[0], F + TOP, A[2]]];
          const n = bf.dir((side * (ta + tb)) / 2);
          main.face(pts, sign > 0 ? n : [-n[0], 0, -n[2]], pts.map(uvAt));
        }
      }
    }
    main.floodlit = false;
    // The arch's soffit, its joints the voussoirs'.
    main.tag = VOUSSOIR_IN;
    for (let i = 0; i < N; i++) {
      const t0 = (Math.PI * i) / N;
      const t1 = (Math.PI * (i + 1)) / N;
      const o0 = cyl(R_OUT, ao * Math.cos(t0), F + SPRING + ao * Math.sin(t0));
      const o1 = cyl(R_OUT, ao * Math.cos(t1), F + SPRING + ao * Math.sin(t1));
      const i0 = cyl(R_IN, ai * Math.cos(t0), F + SPRING + ao * Math.sin(t0));
      const i1 = cyl(R_IN, ai * Math.cos(t1), F + SPRING + ao * Math.sin(t1));
      const tm = (t0 + t1) / 2;
      const nrm = normalize(add3(bf.vec(0, -Math.cos(tm)), [0, -Math.sin(tm), 0]));
      main.face([o0, o1, i1, i0], nrm, [[0, ao * t0], [0, ao * t1], [0.9, ao * t1], [0.9, ao * t0]]);
    }
    // The jambs under it.
    main.tag = STONE_IN;
    for (const side of [-1, 1]) {
      const A = bf.p3(xi, side * ai, F + BASE);
      const B = bf.p3(xo, side * ao, F + BASE);
      const s = Math.sin(step / 2);
      const c = Math.cos(step / 2);
      const nrm = bf.vec(s, -side * c);
      main.face([A, B, [B[0], F + SPRING, B[2]], [A[0], F + SPRING, A[2]]], nrm, [[0, BASE], [0.9, BASE], [0.9, SPRING], [0, SPRING]]);
    }
    // The archivolt: a band round the arch standing a little proud, a keystone at its crown.
    main.floodlit = true;
    main.tag = [AZ.stone, 0.4, 0, 0.22];
    const band = 0.3;
    const proud = 0.025;
    for (let i = 0; i < N; i++) {
      const t0 = (Math.PI * i) / N;
      const t1 = (Math.PI * (i + 1)) / N;
      const at = (rr: number, t: number, out: number) => cyl(R_OUT + out, rr * Math.cos(t), F + SPRING + rr * Math.sin(t));
      const tm = (t0 + t1) / 2;
      const n = radial(ao * Math.cos(tm), R_OUT);
      const L0 = ao * t0;
      const L1 = ao * t1;
      main.face([at(ao, t0, proud), at(ao, t1, proud), at(ao + band, t1, proud), at(ao + band, t0, proud)], n, [[0, L0], [0, L1], [band, L1], [band, L0]]);
      // Its returns, under and over.
      const under = normalize(add3(bf.vec(0, -Math.cos(tm)), [0, -Math.sin(tm), 0]));
      main.face([at(ao, t0, 0), at(ao, t1, 0), at(ao, t1, proud), at(ao, t0, proud)], under, [[0, L0], [0, L1], [proud, L1], [proud, L0]]);
      main.face([at(ao + band, t0, 0), at(ao + band, t1, 0), at(ao + band, t1, proud), at(ao + band, t0, proud)], [-under[0], -under[1], -under[2]], [[0, L0], [0, L1], [proud, L1], [proud, L0]]);
    }
    // The keystone.
    const kc = R_OUT + 0.06;
    const ky0 = F + SPRING + ao - 0.04;
    const ky1 = F + SPRING + ao + band + 0.12;
    fbox(main, bf, R_OUT - 0.2, kc, -0.17, 0.17, ky0, ky1, PLAIN, true);
    main.floodlit = true;
  }

  // The piers' bases and capitals.
  for (let k = 0; k < BAYS; k++) {
    const pf = turned(f, (k + 0.5) * step);
    main.floodlit = true;
    fbox(main, pf, R_IN - 0.05, R_OUT + 0.05, -PIER - 0.05, PIER + 0.05, F, F + BASE, PLAIN);
    fbox(main, pf, R_IN - 0.07, R_OUT + 0.07, -PIER - 0.07, PIER + 0.07, F + IMPOST, F + SPRING, PLAIN, true);
    fbox(main, pf, R_IN - 0.03, R_OUT + 0.03, -PIER - 0.03, PIER + 0.03, F + IMPOST - 0.06, F + IMPOST, PLAIN);
    footprints.push(pierFootprint(pf));
  }

  // The drum over the arcade, the cornice, the roof's ring up to the dome.
  main.floodlit = true;
  main.tag = STONE;
  revolve(main, f, [[R_OUT, F + TOP], [R_OUT, F + DRUM]], 96, rel);
  main.tag = PLAIN;
  const cornice: V2[] = [
    [R_OUT, F + DRUM], [R_OUT + 0.06, F + DRUM], [R_OUT + 0.06, F + DRUM + 0.06], [R_OUT + 0.13, F + DRUM + 0.12], [R_OUT + 0.2, F + DRUM + 0.2],
    [R_OUT + 0.3, F + DRUM + 0.22], [R_OUT + 0.3, F + DRUM + 0.36], [R_OUT + 0.26, F + DRUM + 0.4], [DOME_R, F + DOME_Y],
  ];
  revolve(main, f, cornice, 96, (r, y, phi) => [r * phi, y - F]);
  // Inside: the drum up to the soffit, a gilded lip, the soffit up to the glass.
  main.floodlit = false;
  main.tag = STONE_IN;
  revolve(main, f, [[R_IN, F + SOFFIT], [R_IN, F + TOP]], 96, (_r, y, phi) => [R_IN * phi, y - F]);
  // The glass: a low spherical cap, silvery outside, milky inside.
  const sphere = (DOME_R * DOME_R + (APEX - DOME_Y) ** 2) / (2 * (APEX - DOME_Y));
  const yOn = (r: number) => F + APEX - (sphere - Math.sqrt(sphere * sphere - r * r));
  const ribs = 48;
  const ribUv = (r: number, _y: number, phi: number): V2 => [(phi / (Math.PI * 2)) * ribs, r];
  const outer: V2[] = [];
  for (let k = 0; k <= 10; k++) {
    const r = DOME_R * (1 - k / 10);
    outer.push([r, yOn(r)]);
  }
  // High over the lamps: the street's light doesn't reach it.
  glass.floodlit = true;
  glass.ground = F - 20;
  glass.tag = [AZ.dome, 0, 0, 0];
  revolve(glass, f, outer, 96, ribUv);
  const inner: V2[] = [];
  for (let k = 0; k <= 8; k++) {
    const r = GLASS_R * (k / 8);
    inner.push([r, yOn(r) - 0.05]);
  }
  glass.tag = [AZ.dome, 1, 0, 0];
  revolve(glass, f, inner, 96, ribUv);
  main.tag = GOLD;
  revolve(main, f, [[GLASS_R, yOn(GLASS_R) - 0.05], [R_IN - 0.1, F + SOFFIT + 0.08], [R_IN, F + SOFFIT + 0.02], [R_IN, F + SOFFIT]], 96, (_r, y, phi) => [R_IN * phi, y]);
  // The cap over the top of the glass, outside.
  main.floodlit = false;
  main.tag = [AZ.steel, 0, 0, 0];
  revolve(main, f, [[0.46, yOn(0.46) + 0.01], [0.4, yOn(0) + 0.1], [0.12, yOn(0) + 0.14], [0, yOn(0) + 0.16]], 16, (r, y, phi) => [r * phi, y]);

  // The floor: polished cream marble round the stairwell.
  main.floodlit = false;
  main.tag = FLOOR;
  {
    const contour: Vector2[] = [];
    for (let k = 0; k < 48; k++) {
      const t = (k / 48) * Math.PI * 2;
      contour.push(new Vector2((R_OUT - 0.02) * Math.cos(t), (R_OUT - 0.02) * Math.sin(t)));
    }
    const hole = [new Vector2(PIT_S, PIT_W), new Vector2(-PIT_S, PIT_W), new Vector2(-PIT_S, -PIT_W), new Vector2(PIT_S, -PIT_W)];
    const all = contour.concat(hole);
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [hole])) {
      const v = [all[i], all[j], all[k]];
      const p = v.map((q) => f.p3(q.x, q.y, F));
      const w = p.map((q) => [q[0], q[2]] as V2);
      main.triangle(p[0], p[1], p[2], UP, UP, UP, w[0], w[1], w[2], UP);
    }
  }

  lanternsAndIron(main, iron, f, F, footprints, lamps);
  balustrade(main, f, F);
  stairwellInside(main, iron, f, F);
  chandelier(main, f, F, yOn(0));

  footprints.push(pitFootprint(f));
  lamps.push({ x: site.c[0], z: site.c[1], kind: 0, heading: 0 });
  main.floodlit = true;
  main.sunk = null;
  return F;
}

/** The gates and screens in the arches, their posts, the lanterns on the piers. */
function lanternsAndIron(main: MeshBuilder, iron: MeshBuilder, f: Frame, F: number, footprints: Footprint[], lamps: { x: number; z: number; kind: number; heading: number }[]): void {
  const step = (Math.PI * 2) / BAYS;
  const xg = 5.84;
  // The jamb's half width at the gates' line.
  const half = Math.PI / BAYS;
  const lam = (xg - PIER * Math.sin(half)) / Math.cos(half);
  const yg = lam * Math.sin(half) - PIER * Math.cos(half);
  const GATE_H = 2.15;
  for (let b = 0; b < BAYS; b++) {
    const bf = turned(f, b * step);
    const kind = b === 0 || b === 1 || b === 11 ? 'open' : b === 2 || b === 10 || b === 3 || b === 9 ? 'gate' : b === 4 || b === 8 ? 'tall' : 'sill';
    const P = (x: number, y: number, h: number) => bf.p3(x, y, h);
    if (kind === 'sill') {
      main.floodlit = true;
      fbox(main, bf, 5.72, 6.02, -yg - 0.04, yg + 0.04, F, F + 0.72, STONE);
      fbox(main, bf, 5.68, 6.06, -yg - 0.04, yg + 0.04, F + 0.72, F + 0.8, PLAIN);
      azIronPanel(iron, P(xg, -yg, 0), P(xg, yg, 0), F + 0.8, F + 1.72, AZ_IRON.screen);
    } else if (kind === 'tall') {
      azIronPanel(iron, P(xg, -yg, 0), P(xg, yg, 0), F + 0.03, F + GATE_H, AZ_IRON.tall);
    } else {
      for (const side of [-1, 1]) {
        const hinge: V2 = [xg, side * yg];
        const open = kind === 'open' ? 78 * D2R : 0;
        const end: V2 = [hinge[0] + yg * Math.sin(open), hinge[1] - side * yg * Math.cos(open)];
        const a = P(hinge[0], hinge[1], 0);
        const e = P(end[0], end[1], 0);
        azIronPanel(iron, side > 0 ? e : a, side > 0 ? a : e, F + 0.03, F + GATE_H, AZ_IRON.gate);
      }
    }
    if (kind !== 'sill') {
      // Posts at the jambs, crooks curling over the opening.
      iron.tag = IRON;
      for (const side of [-1, 1]) {
        const base = P(xg, side * (yg - 0.03), F);
        const top = P(xg, side * (yg - 0.03), F + GATE_H + 0.18);
        bar(iron, base, top, 0.05);
        const along = normalize(bf.vec(0, -side));
        const r = 0.085;
        const c = add3(top, along, r);
        let prev = top;
        for (let k = 1; k <= 12; k++) {
          const t = (k / 12) * Math.PI * 1.6;
          const rr = r * (1 - 0.25 * (k / 12));
          const p = add3(add3(c, along, -rr * Math.cos(t)), UP, rr * Math.sin(t));
          bar(iron, prev, p, 0.034);
          prev = p;
        }
      }
    }
    if (kind !== 'open') {
      const ring: V2[] = [bf.at(xg - 0.12, -yg), bf.at(xg + 0.12, -yg), bf.at(xg + 0.12, yg), bf.at(xg - 0.12, yg)];
      footprints.push(footprintFromRing(ringArea(ring) < 0 ? ring.reverse() : ring));
    }
  }
  // A lantern on each pier, outside and in, just under the capitals.
  for (let k = 0; k < BAYS; k++) {
    const phi = (k + 0.5) * step;
    const d = f.dir(phi);
    for (const [r, s] of [[R_OUT, 1], [R_IN, -1]] as const) {
      const p = f.polar(r, phi, 0);
      lantern(main, iron, [p[0], p[2]], [d[0] * s, d[2] * s], F + 1.92);
    }
    if (k % 2 === 0) {
      const p = f.polar(R_OUT + 0.5, phi, 0);
      lamps.push({ x: p[0], z: p[2], kind: 0, heading: 0 });
    }
  }
}

/** A black lantern on a bracket from a wall at p (out: unit away from it), its foot at y. */
function lantern(main: MeshBuilder, iron: MeshBuilder, p: V2, out: V2, y: number): void {
  const o = 0.3;
  const c: V2 = [p[0] + out[0] * o, p[1] + out[1] * o];
  const angle = Math.atan2(out[1], out[0]);
  iron.tag = IRON;
  // The bracket: an arm and a brace.
  bar(iron, [p[0], y + 0.5, p[1]], [c[0], y + 0.5, c[1]], 0.035);
  bar(iron, [p[0], y + 0.18, p[1]], [p[0] + out[0] * 0.22, y + 0.48, p[1] + out[1] * 0.22], 0.025);
  // The body: plates top and bottom, corner posts, a pyramid cap and a finial.
  const w = 0.2;
  iron.box(c[0], c[1], y + 0.02, y + 0.06, w + 0.05, w + 0.05, angle, true);
  iron.box(c[0], c[1], y + 0.36, y + 0.4, w + 0.06, w + 0.06, angle, true);
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const corner = (u: number, v: number): V2 => [c[0] + u * ca - v * sa, c[1] + u * sa + v * ca];
  for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const q = corner((u * w) / 2, (v * w) / 2);
    bar(iron, [q[0], y + 0.06, q[1]], [q[0], y + 0.36, q[1]], 0.018);
  }
  const apex: V3 = [c[0], y + 0.52, c[1]];
  const cs = [corner(-0.14, -0.14), corner(0.14, -0.14), corner(0.14, 0.14), corner(-0.14, 0.14)].map(([x, z]) => [x, y + 0.4, z] as V3);
  for (let i = 0; i < 4; i++) {
    const a = cs[i];
    const b = cs[(i + 1) % 4];
    let n = normalize(cross3(sub3(b, a), sub3(apex, a)));
    if (n[0] * ((a[0] + b[0]) / 2 - c[0]) + n[2] * ((a[2] + b[2]) / 2 - c[1]) < 0) n = [-n[0], -n[1], -n[2]];
    iron.triangle(a, b, apex, n, n, n, [0, 0], [0.28, 0], [0.14, 0.15], n);
  }
  bar(iron, [c[0], y + 0.52, c[1]], [c[0], y + 0.58, c[1]], 0.03);
  bar(iron, [c[0], y + 0.5, c[1]], [c[0], y + 0.4, c[1]], 0.02);
  bar(iron, [c[0], y - 0.06, c[1]], [c[0], y + 0.02, c[1]], 0.03);
  // The glass, lit.
  main.tag = LAMP;
  const sv = main.floodlit;
  main.floodlit = false;
  const g = w / 2 - 0.012;
  for (const [u0, v0, u1, v1] of [[-g, -g, g, -g], [g, -g, g, g], [g, g, -g, g], [-g, g, -g, -g]]) {
    const a = corner(u0, v0);
    const b = corner(u1, v1);
    const n = normalize([(a[0] + b[0]) / 2 - c[0], 0, (a[1] + b[1]) / 2 - c[1]]);
    main.face([[a[0], y + 0.06, a[1]], [b[0], y + 0.06, b[1]], [b[0], y + 0.36, b[1]], [a[0], y + 0.36, a[1]]], n, [[0, 0], [0.2, 0], [0.2, 0.3], [0, 0.3]]);
  }
  main.floodlit = sv;
}

/** The limestone balustrade round the stairwell's open sides: a plinth, vase balusters, a rail, pedestals. */
function balustrade(main: MeshBuilder, f: Frame, F: number): void {
  main.floodlit = false;
  const t = 0.24;
  const runs: [number, number, number, number][] = [
    // s0, s1 along; o0, o1 across (one end to the other)
    [-PIT_S - t, 3.95, PIT_W, PIT_W + t],
    [-PIT_S - t, 3.95, -PIT_W - t, -PIT_W],
  ];
  for (const [s0, s1, o0, o1] of runs) {
    fbox(main, f, s0, s1, o0, o1, F, F + 0.14, PLAIN_IN);
    fbox(main, f, s0, s1, o0 - 0.02, o1 + 0.02, F + 0.83, F + 0.95, PLAIN_IN, true);
  }
  // Across the west end.
  fbox(main, f, -PIT_S - t, -PIT_S, -PIT_W, PIT_W, F, F + 0.14, PLAIN_IN);
  fbox(main, f, -PIT_S - t - 0.02, -PIT_S + 0.02, -PIT_W, PIT_W, F + 0.83, F + 0.95, PLAIN_IN, true);
  // Pedestals at the corners, the ends and between.
  const peds: V2[] = [[-PIT_S - t / 2, PIT_W + t / 2], [-PIT_S - t / 2, -PIT_W - t / 2], [3.95 - 0.15, PIT_W + t / 2], [3.95 - 0.15, -PIT_W - t / 2], [-0.2, PIT_W + t / 2], [-0.2, -PIT_W - t / 2], [-PIT_S - t / 2, 0]];
  for (const [s, o] of peds) {
    fbox(main, f, s - 0.17, s + 0.17, o - 0.17, o + 0.17, F, F + 1.0, PLAIN_IN);
    fbox(main, f, s - 0.2, s + 0.2, o - 0.2, o + 0.2, F + 1.0, F + 1.06, PLAIN_IN, true);
  }
  // The balusters.
  const prof: V2[] = [[0.06, 0.14], [0.06, 0.19], [0.045, 0.22], [0.068, 0.36], [0.074, 0.42], [0.058, 0.5], [0.034, 0.6], [0.042, 0.64], [0.032, 0.7], [0.05, 0.76], [0.06, 0.79], [0.06, 0.83]];
  main.tag = PLAIN_IN;
  const place = (s: number, o: number) => {
    const bf = new Frame(f.at(s, o), f.e);
    revolve(main, bf, prof.map(([r, y]) => [r, F + y] as V2), 6, (r, y, phi) => [r * phi, y]);
  };
  const along = (s0: number, s1: number, o: number) => {
    const n = Math.floor((s1 - s0) / 0.27);
    const w = (s1 - s0) / n;
    for (let i = 0; i < n; i++) place(s0 + w * (i + 0.5), o);
  };
  for (const o of [PIT_W + t / 2, -PIT_W - t / 2]) {
    along(-PIT_S + 0.03, -0.37, o);
    along(-0.03, 3.95 - 0.32, o);
  }
  const acrossN = (o0: number, o1: number) => {
    const n = Math.floor((o1 - o0) / 0.27);
    const w = (o1 - o0) / n;
    for (let i = 0; i < n; i++) place(-PIT_S - t / 2, o0 + w * (i + 0.5));
  };
  acrossN(-PIT_W + 0.03, -0.17);
  acrossN(0.17, PIT_W - 0.03);
}

/** The stairwell inside: its walls, the stairs and escalators, the hall below and the passage west. */
function stairwellInside(main: MeshBuilder, iron: MeshBuilder, f: Frame, F: number): void {
  const Fb = F - DEPTH;
  const r = DEPTH / RISERS;
  const sBottom = PIT_S - RISERS * TREAD; // the stairs' foot
  main.floodlit = false;
  main.sunk = F;
  const es = f.vec(1, 0);
  const eo = f.vec(0, 1);
  const P = (s: number, o: number, y: number) => f.p3(s, o, y);
  // Under the slab, everything is the passage's (lit by its lamps, fading from the opening at -PIT_S).
  const depthAt = (s: number) => Math.max(-PIT_S - s, 0);

  // The walls either side: white marble open to the dome, the passage's under the floor.
  for (const side of [-1, 1]) {
    const o = side * PIT_W;
    const nrm: V3 = [-eo[0] * side, 0, -eo[2] * side];
    main.tag = WHITE;
    main.face([P(-PIT_S, o, Fb - 0.05), P(PIT_S, o, Fb - 0.05), P(PIT_S, o, F), P(-PIT_S, o, F)], nrm, [[-PIT_S, -0.05], [PIT_S, -0.05], [PIT_S, DEPTH], [-PIT_S, DEPTH]]);
    main.tag = passage(0);
    main.face([P(HALL_END, o, Fb), P(-PIT_S, o, Fb), P(-PIT_S, o, F - 0.55), P(HALL_END, o, F - 0.55)], nrm, [[depthAt(HALL_END), 0], [0, 0], [0, 1], [depthAt(HALL_END), 1]]);
    main.face([P(PASSAGE_END, o, Fb), P(HALL_END, o, Fb), P(HALL_END, o, Fb + PASSAGE_H), P(PASSAGE_END, o, Fb + PASSAGE_H)], nrm, [[depthAt(PASSAGE_END), 0], [depthAt(HALL_END), 0], [depthAt(HALL_END), 1], [depthAt(PASSAGE_END), 1]]);
  }
  // The slab's edge over the opening's west end, the hall's ceiling, the bulkhead down to the passage's, its ceiling, floor and end.
  main.tag = WHITE;
  main.face([P(-PIT_S, -PIT_W, F - 0.55), P(-PIT_S, PIT_W, F - 0.55), P(-PIT_S, PIT_W, F), P(-PIT_S, -PIT_W, F)], es, [[-PIT_W, 0], [PIT_W, 0], [PIT_W, 0.55], [-PIT_W, 0.55]]);
  main.tag = passage(1);
  main.face([P(HALL_END, -PIT_W, F - 0.55), P(-PIT_S, -PIT_W, F - 0.55), P(-PIT_S, PIT_W, F - 0.55), P(HALL_END, PIT_W, F - 0.55)], DOWN, [[depthAt(HALL_END), 0], [0, 0], [0, 1], [depthAt(HALL_END), 1]]);
  main.tag = passage(0);
  main.face([P(HALL_END, -PIT_W, Fb + PASSAGE_H), P(HALL_END, PIT_W, Fb + PASSAGE_H), P(HALL_END, PIT_W, F - 0.55), P(HALL_END, -PIT_W, F - 0.55)], es, [[depthAt(HALL_END), 0], [depthAt(HALL_END), 1], [depthAt(HALL_END), 1], [depthAt(HALL_END), 0]]);
  main.tag = passage(1);
  main.face([P(PASSAGE_END, -PIT_W, Fb + PASSAGE_H), P(HALL_END, -PIT_W, Fb + PASSAGE_H), P(HALL_END, PIT_W, Fb + PASSAGE_H), P(PASSAGE_END, PIT_W, Fb + PASSAGE_H)], DOWN, [[depthAt(PASSAGE_END), 0], [depthAt(HALL_END), 0], [depthAt(HALL_END), 1], [depthAt(PASSAGE_END), 1]]);
  main.tag = passage(0.5);
  main.face([P(PASSAGE_END, -PIT_W, Fb), P(sBottom, -PIT_W, Fb), P(sBottom, PIT_W, Fb), P(PASSAGE_END, PIT_W, Fb)], UP, [[depthAt(PASSAGE_END), 0], [depthAt(sBottom), 0], [depthAt(sBottom), 1], [depthAt(PASSAGE_END), 1]]);
  main.tag = DARK;
  main.face([P(PASSAGE_END, -PIT_W, Fb), P(PASSAGE_END, PIT_W, Fb), P(PASSAGE_END, PIT_W, Fb + PASSAGE_H), P(PASSAGE_END, -PIT_W, Fb + PASSAGE_H)], es, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  // Lights in the ceilings: square panels in the hall's, a row down the passage.
  main.tag = DIM_LAMP;
  for (const s of [-5.4, -7.4]) for (const o of [-1.6, 1.6]) main.face([P(s - 0.3, o - 0.3, F - 0.56), P(s + 0.3, o - 0.3, F - 0.56), P(s + 0.3, o + 0.3, F - 0.56), P(s - 0.3, o + 0.3, F - 0.56)], DOWN, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  for (let s = HALL_END - 1.2; s > PASSAGE_END + 1; s -= 2.4) main.face([P(s - 0.6, -0.12, Fb + PASSAGE_H - 0.01), P(s + 0.6, -0.12, Fb + PASSAGE_H - 0.01), P(s + 0.6, 0.12, Fb + PASSAGE_H - 0.01), P(s - 0.6, 0.12, Fb + PASSAGE_H - 0.01)], DOWN, [[0, 0], [1, 0], [1, 1], [0, 1]]);

  // The stairs on the north side: cream marble, small lights in every other riser.
  const s0 = 0.25;
  const s1 = PIT_W;
  for (let k = 0; k < RISERS; k++) {
    const a = PIT_S - k * TREAD;
    const b = a - TREAD;
    const y = F - (k + 1) * r;
    const covered = b < -PIT_S;
    main.tag = covered ? passage(0.5) : TREADS;
    const d = depthAt(a);
    main.face([P(a, s0, y + r), P(a, s1, y + r), P(a, s1, y), P(a, s0, y)], es, covered ? [[d, 0], [d, 1], [d, 1], [d, 0]] : [[s0, r], [s1, r], [s1, 0], [s0, 0]]);
    main.face([P(a, s0, y), P(a, s1, y), P(b, s1, y), P(b, s0, y)], UP, covered ? [[d, 0], [d, 1], [d, 1], [d, 0]] : [[0, s0], [0, s1], [TREAD, s1], [TREAD, s0]]);
    if (k % 2 === 1) {
      main.tag = DIM_LAMP;
      for (const o of [0.8, 1.6, 2.4]) main.face([P(a + 0.002, o - 0.07, y + r * 0.35), P(a + 0.002, o + 0.07, y + r * 0.35), P(a + 0.002, o + 0.07, y + r * 0.65), P(a + 0.002, o - 0.07, y + r * 0.65)], es, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  }
  // Handrails: by the wall, down the middle, by the divider.
  main.tag = STEEL;
  const nose = (s: number) => F - ((PIT_S - s) / TREAD) * r;
  for (const o of [PIT_W - 0.08, 1.6, s0 + 0.08]) {
    const a = PIT_S - 0.3;
    const b = sBottom + 0.3;
    bar(main, P(a, o, nose(a) + 0.9), P(b, o, nose(b) + 0.9), 0.045);
    bar(main, P(PIT_S + 0.25, o, F + 0.9), P(a, o, nose(a) + 0.9), 0.045);
    if (o > 1 && o < 2) {
      for (let k = 0; k <= 8; k++) {
        const s = a + ((b - a) * k) / 8;
        bar(main, P(s, o, nose(s)), P(s, o, nose(s) + 0.9), 0.035);
      }
    }
  }

  // The divider between the stairs and the escalators: a sloping marble wall.
  main.tag = WHITE;
  const escTop = PIT_S - 1.2;
  const run = DEPTH / Math.tan(30 * D2R);
  const escFoot = escTop - run;
  const top = (s: number) => (s >= escTop ? F : s <= escFoot ? Fb : F - ((escTop - s) / run) * DEPTH) + 0.45;
  {
    const o0 = -0.25;
    const o1 = s0;
    const pts: number[] = [PIT_S, escTop, escFoot, sBottom - 0.6];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      // Its top, and its face toward the stairs (down below their nosings).
      main.face([P(a, o0, top(a)), P(b, o0, top(b)), P(b, o1, top(b)), P(a, o1, top(a))], UP, [[a, o0], [b, o0], [b, o1], [a, o1]]);
      const lo = (s: number) => Math.max(nose(s), Fb) - 0.2;
      main.face([P(a, o1, lo(a)), P(b, o1, lo(b)), P(b, o1, top(b)), P(a, o1, top(a))], eo, [[a, lo(a) - F], [b, lo(b) - F], [b, top(b) - F], [a, top(a) - F]]);
    }
    // Its face toward the escalators, over their deck.
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const lo = (s: number) => top(s) - 0.33;
      main.face([P(a, o0, lo(a)), P(b, o0, lo(b)), P(b, o0, top(b)), P(a, o0, top(a))], [-eo[0], 0, -eo[2]], [[a, 0], [b, 0], [b, 0.33], [a, 0.33]]);
    }
    // Its end at the foot.
    const e = sBottom - 0.6;
    main.face([P(e, o0, Fb), P(e, o1, Fb), P(e, o1, top(e)), P(e, o0, top(e))], [-es[0], 0, -es[2]], [[0, 0], [0.5, 0], [0.5, 0.45], [0, 0.45]]);
  }

  // Two escalators on the south side.
  const line = (s: number) => (s >= escTop ? F : s <= escFoot ? Fb : F - ((escTop - s) / run) * DEPTH);
  const ends = [PIT_S, escTop, escFoot, escFoot - 1.2];
  for (const oc of [-0.94, -2.31]) {
    // The steps, flat at the comb plates, a staircase up the incline.
    main.tag = STEPS;
    const n = 24;
    const tr = run / n;
    const ri = DEPTH / n;
    const w0 = oc - 0.4;
    const w1 = oc + 0.4;
    main.face([P(escTop, w0, F), P(PIT_S, w0, F), P(PIT_S, w1, F), P(escTop, w1, F)], UP, [[0, 0], [1.2, 0], [1.2, 0.8], [0, 0.8]]);
    main.face([P(escFoot - 1.2, w0, Fb + 0.02), P(escFoot, w0, Fb + 0.02), P(escFoot, w1, Fb + 0.02), P(escFoot - 1.2, w1, Fb + 0.02)], UP, [[0, 0], [1.2, 0], [1.2, 0.8], [0, 0.8]]);
    for (let k = 0; k < n; k++) {
      const a = escTop - k * tr;
      const b = a - tr;
      const y = F - (k + 1) * ri;
      main.face([P(a, w0, y + ri), P(a, w1, y + ri), P(a, w1, y), P(a, w0, y)], es, [[0, 0], [0.8, 0], [0.8, ri], [0, ri]]);
      main.face([P(a, w0, y), P(a, w1, y), P(b, w1, y), P(b, w0, y)], UP, [[0, 0], [0.8, 0], [0.8, tr], [0, tr]]);
    }
    // Skirts, glass balustrades, rubber handrails, the decks either side.
    for (const side of [-1, 1]) {
      const o = oc + side * 0.4;
      const og = oc + side * 0.6;
      for (let i = 0; i + 1 < ends.length; i++) {
        const a = ends[i];
        const b = ends[i + 1];
        const nrm: V3 = [-eo[0] * side, 0, -eo[2] * side];
        main.tag = STEEL;
        main.face([P(a, o, line(a) - 0.25), P(b, o, line(b) - 0.25), P(b, o, line(b) + 0.12), P(a, o, line(a) + 0.12)], nrm, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        main.face([P(a, o, line(a) + 0.12), P(b, o, line(b) + 0.12), P(b, og, line(b) + 0.12), P(a, og, line(a) + 0.12)], UP, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        main.tag = GLASS;
        main.face([P(a, og, line(a) + 0.12), P(b, og, line(b) + 0.12), P(b, og, line(b) + 0.95), P(a, og, line(a) + 0.95)], nrm, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        main.face([P(a, og + side * 0.02, line(a) + 0.12), P(b, og + side * 0.02, line(b) + 0.12), P(b, og + side * 0.02, line(b) + 0.95), P(a, og + side * 0.02, line(a) + 0.95)], [-nrm[0], 0, -nrm[2]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
        main.tag = RUBBER;
        bar(main, P(a, og + side * 0.01, line(a) + 0.99), P(b, og + side * 0.01, line(b) + 0.99), 0.08);
        main.tag = STEEL;
        // The outer deck, out to the next escalator, the divider or the wall.
        const oOut = side > 0 ? (oc > -1.5 ? -0.25 : -1.625) : oc > -1.5 ? -1.625 : -PIT_W;
        main.face([P(a, og, line(a) + 0.12), P(b, og, line(b) + 0.12), P(b, oOut, line(b) + 0.12), P(a, oOut, line(a) + 0.12)], UP, [[0, 0], [1, 0], [1, 1], [0, 1]]);
      }
      // The newel ends at the comb plates.
      main.tag = RUBBER;
      bar(main, P(PIT_S + 0.25, og + side * 0.01, F + 0.99), P(PIT_S, og + side * 0.01, F + 0.99), 0.08);
    }
  }
  // Round cage lamps on the hall's walls.
  for (const s of [-6.0, -8.0]) {
    for (const side of [-1, 1]) {
      const p = f.at(s, side * (PIT_W - 0.02));
      cageLamp(main, iron, p, [-eo[0] * side, -eo[2] * side], Fb + 2.4, true);
    }
  }
  main.sunk = null;
}

/** A round black cage lamp on a wall at p (out: unit away from it), its middle at y. */
function cageLamp(main: MeshBuilder, iron: MeshBuilder, p: V2, out: V2, y: number, underground = false): void {
  const c: V2 = [p[0] + out[0] * 0.09, p[1] + out[1] * 0.09];
  const side: V2 = [out[1], -out[0]];
  iron.tag = IRON;
  const r = 0.2;
  // Rings round it and across it.
  let prev: V3 | null = null;
  for (let k = 0; k <= 16; k++) {
    const t = (k / 16) * Math.PI * 2;
    const q: V3 = [c[0] + side[0] * r * Math.cos(t), y + r * Math.sin(t), c[1] + side[1] * r * Math.cos(t)];
    if (prev) bar(iron, prev, q, 0.02);
    prev = q;
  }
  for (const t of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
    const a: V3 = [c[0] + side[0] * r * Math.cos(t), y + r * Math.sin(t), c[1] + side[1] * r * Math.cos(t)];
    const b: V3 = [c[0] - side[0] * r * Math.cos(t), y - r * Math.sin(t), c[1] - side[1] * r * Math.cos(t)];
    const m: V3 = [c[0] + out[0] * 0.07, y, c[1] + out[1] * 0.07];
    bar(iron, a, m, 0.016);
    bar(iron, m, b, 0.016);
  }
  // The glowing glass inside.
  main.tag = underground ? LAMP : DIM_LAMP;
  const n: V3 = [out[0], 0, out[1]];
  const g = 0.14;
  const pts: V3[] = [];
  for (let k = 0; k < 8; k++) {
    const t = (k / 8) * Math.PI * 2;
    pts.push([c[0] - out[0] * 0.03 + side[0] * g * Math.cos(t), y + g * Math.sin(t), c[1] - out[1] * 0.03 + side[1] * g * Math.cos(t)]);
  }
  main.face(pts, n, pts.map((_, k) => [Math.cos((k / 8) * Math.PI * 2), Math.sin((k / 8) * Math.PI * 2)] as V2));
}

/** The bronze cage chandelier hanging from the dome's middle, lit within. */
function chandelier(main: MeshBuilder, f: Frame, F: number, apexY: number): void {
  main.floodlit = false;
  const yc = F + 4.05;
  const H = 1.05;
  const R = 0.42;
  const pt = (v: number, t: number): V3 => {
    const r = R * Math.pow(Math.sin(Math.PI * v), 0.8) * (1 + 0.12 * (0.5 - v));
    return f.polar(r, t, yc - H / 2 + H * v);
  };
  main.tag = [AZ.gold, 0.3, 0, INSIDE];
  const m = 12;
  for (let i = 0; i < m; i++) {
    const t = (i / m) * Math.PI * 2;
    for (let k = 0; k < 10; k++) bar(main, pt(k / 10, t), pt((k + 1) / 10, t), 0.022);
  }
  for (const v of [0.28, 0.5, 0.72]) {
    for (let i = 0; i < m; i++) bar(main, pt(v, (i / m) * Math.PI * 2), pt(v, ((i + 1) / m) * Math.PI * 2), 0.02);
  }
  bar(main, f.p3(0, 0, yc + H / 2), f.p3(0, 0, apexY - 0.02), 0.03);
  bar(main, f.p3(0, 0, yc - H / 2 - 0.15), f.p3(0, 0, yc - H / 2), 0.05);
  // Lights within: a frosted globe and a ring of candles.
  main.tag = LAMP;
  const globe: V2[] = [];
  for (let k = 0; k <= 6; k++) {
    const a = -Math.PI / 2 + (Math.PI * k) / 6;
    globe.push([0.15 * Math.cos(a), yc - 0.05 + 0.15 * Math.sin(a)]);
  }
  revolve(main, f, globe, 8, (r, y, phi) => [r * phi, y]);
  for (let i = 0; i < 8; i++) {
    const p = f.polar(0.3, (i / 8) * Math.PI * 2, 0);
    main.box(p[0], p[2], yc - 0.28, yc - 0.12, 0.035, 0.035);
  }
}

/**
 * An open stairwell in the paving: polished pinkish beige marble walls under a
 * wide coping, stairs down to a landing, the tunnel's mouth under a projecting
 * lintel at its foot, the passage lit behind it.
 */
function stairwell(main: MeshBuilder, iron: MeshBuilder, w: Stairwell, terrain: Terrain, footprints: Footprint[]): void {
  const dir = unit([w.foot[0] - w.top[0], w.foot[1] - w.top[1]]);
  // u down the stairwell from its top end, o to the left going down.
  const f = new Frame(w.top, dir);
  const hw = w.width / 2;
  const n = Math.round(w.depth / 0.155);
  const r = w.depth / n;
  const run = n * TREAD;
  const L = Math.max(run + 2.2, Math.hypot(w.foot[0] - w.top[0], w.foot[1] - w.top[1]) + 0.6);
  let g = -Infinity;
  for (const [u, o] of [[0, -hw], [0, hw], [L, -hw], [L, hw], [L / 2, 0]]) {
    const p = f.at(u, o);
    g = Math.max(g, terrain.heightAt(p[0], p[1]));
  }
  g += 0.03;
  const floor = g - w.depth;
  const P = (u: number, o: number, y: number) => f.p3(u, o, y);
  const eu = f.vec(1, 0);
  const eo = f.vec(0, 1);
  const T = 0.32; // the parapets' thickness
  // Where OSM's steps fall in DriveAtBaku's carriageway (his kerbs aren't OSM's), they're left out.
  const road = dabCarriageway();
  if (road) {
    for (let u = 0; u <= L + T; u += 1) for (const o of [-hw - T, 0, hw + T]) {
      const [x, z] = f.at(u, o);
      if (road(x, z)) {
        if (import.meta.env.DEV) console.info(`Azneft underpass: the ${w.name} stairwell falls in the carriageway, left out`);
        return;
      }
    }
  }
  const H = 1.0; // their height over the paving
  // The ground and the district's paving leave the stairwell bare.
  const inner: V2[] = [f.at(0, -hw), f.at(L, -hw), f.at(L, hw), f.at(0, hw)];
  addDrapeCut(inner.flat());
  if (DAB_ON) {
    const a = dabArea();
    if (inner.some(([x, z]) => a.inside(x, z))) dabKeepOut(inner.flat());
  }
  const outer: V2[] = [f.at(0, -hw - T), f.at(L + T, -hw - T), f.at(L + T, hw + T), f.at(0, hw + T)];
  footprints.push(footprintFromRing(ringArea(outer) < 0 ? outer.reverse() : outer));
  const cl: V2[] = [f.at(-1.5, -hw - 1.6), f.at(L + 1.6, -hw - 1.6), f.at(L + 1.6, hw + 1.6), f.at(-1.5, hw + 1.6)];
  clearProps(cl.flat(), { trees: true, lamps: true });

  main.ground = g;
  main.sunk = g;
  main.floodlit = false;
  // The side walls and the end wall round the tunnel's mouth.
  const mouthW = w.width - 0.8;
  const mouthH = 2.7;
  for (const side of [-1, 1]) {
    const o = side * hw;
    const nrm: V3 = [-eo[0] * side, 0, -eo[2] * side];
    main.tag = PINK_IN;
    main.face([P(0, o, floor - 0.1), P(L, o, floor - 0.1), P(L, o, g), P(0, o, g)], nrm, [[0, floor - 0.1 - g], [L, floor - 0.1 - g], [L, 0], [0, 0]]);
  }
  main.tag = PINK_IN;
  const endN: V3 = [-eu[0], 0, -eu[2]];
  const m0 = -mouthW / 2;
  const m1 = mouthW / 2;
  main.face([P(L, -hw, floor - 0.1), P(L, m0, floor - 0.1), P(L, m0, floor + mouthH), P(L, -hw, floor + mouthH)], endN, [[-hw, 0], [m0, 0], [m0, mouthH], [-hw, mouthH]]);
  main.face([P(L, m1, floor - 0.1), P(L, hw, floor - 0.1), P(L, hw, floor + mouthH), P(L, m1, floor + mouthH)], endN, [[m1, 0], [hw, 0], [hw, mouthH], [m1, mouthH]]);
  main.face([P(L, -hw, floor + mouthH), P(L, hw, floor + mouthH), P(L, hw, g), P(L, -hw, g)], endN, [[-hw, mouthH], [hw, mouthH], [hw, g - floor], [-hw, g - floor]]);
  // The lintel over the mouth.
  fbox(main, f, L - 0.4, L, -hw, hw, floor + mouthH, floor + mouthH + 0.22, PINK_TOP, true);
  // The passage beyond: its walls, floor and ceiling fading into the dark.
  const D = 9;
  for (const side of [-1, 1]) {
    const o = side * mouthW / 2;
    main.tag = passage(0);
    main.face([P(L, o, floor), P(L + D, o, floor), P(L + D, o, floor + mouthH), P(L, o, floor + mouthH)], [-eo[0] * side, 0, -eo[2] * side], [[0, 0], [D, 0], [D, 1], [0, 1]]);
  }
  main.tag = passage(0.5);
  main.face([P(L, m0, floor), P(L + D, m0, floor), P(L + D, m1, floor), P(L, m1, floor)], UP, [[0, 0], [D, 0], [D, 1], [0, 1]]);
  main.tag = passage(1);
  main.face([P(L, m0, floor + mouthH), P(L + D, m0, floor + mouthH), P(L + D, m1, floor + mouthH), P(L, m1, floor + mouthH)], DOWN, [[0, 0], [D, 0], [D, 1], [0, 1]]);
  main.tag = DARK;
  main.face([P(L + D, m0, floor), P(L + D, m1, floor), P(L + D, m1, floor + mouthH), P(L + D, m0, floor + mouthH)], endN, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  main.tag = DIM_LAMP;
  for (const u of [L + 1.5, L + 4.5, L + 7.5]) main.face([P(u - 0.5, -0.12, floor + mouthH - 0.01), P(u + 0.5, -0.12, floor + mouthH - 0.01), P(u + 0.5, 0.12, floor + mouthH - 0.01), P(u - 0.5, 0.12, floor + mouthH - 0.01)], DOWN, [[0, 0], [1, 0], [1, 1], [0, 1]]);

  // The parapets: outer faces, a wide coping over them; the top end open.
  main.sunk = null;
  main.floodlit = true;
  for (const side of [-1, 1]) {
    const o = side * (hw + T);
    const nrm: V3 = [eo[0] * side, 0, eo[2] * side];
    main.tag = PINK;
    const e1 = L + T;
    main.face([P(0, o, g - 0.3), P(e1, o, g - 0.3), P(e1, o, g + H), P(0, o, g + H)], nrm, [[0, -0.3], [e1, -0.3], [e1, H], [0, H]]);
    // Inner face over the paving.
    main.face([P(0, side * hw, g), P(L, side * hw, g), P(L, side * hw, g + H), P(0, side * hw, g + H)], [-nrm[0], 0, -nrm[2]], [[0, 0], [L, 0], [L, H], [0, H]]);
    // The coping.
    fbox(main, f, -0.02, L + T + 0.04, side > 0 ? hw - 0.04 : -hw - T - 0.04, side > 0 ? hw + T + 0.04 : -hw + 0.04, g + H, g + H + 0.08, PINK_TOP, true);
    // The open end's face.
    main.tag = PINK;
    const a = side > 0 ? hw : -hw - T;
    const b = side > 0 ? hw + T : -hw;
    main.face([P(0, a, g - 0.3), P(0, b, g - 0.3), P(0, b, g + H), P(0, a, g + H)], [-eu[0], 0, -eu[2]], [[a, -0.3], [b, -0.3], [b, H], [a, H]]);
  }
  main.tag = PINK;
  main.face([P(L + T, -hw - T, g - 0.3), P(L + T, hw + T, g - 0.3), P(L + T, hw + T, g + H), P(L + T, -hw - T, g + H)], eu, [[-hw, -0.3], [hw, -0.3], [hw, H], [-hw, H]]);
  main.face([P(L, -hw, g), P(L, hw, g), P(L, hw, g + H), P(L, -hw, g + H)], endN, [[-hw, 0], [hw, 0], [hw, H], [-hw, H]]);
  fbox(main, f, L - 0.04, L + T + 0.04, -hw - 0.04, hw + 0.04, g + H, g + H + 0.08, PINK_TOP, true);

  // The stairs, and the escalator beside them.
  main.sunk = g;
  main.floodlit = false;
  const esc = w.escalator;
  const ew = 1.4;
  // o runs to the left going down: an escalator on the right is at -o.
  const escO0 = esc === 'right' ? -hw : hw - ew;
  const escO1 = esc === 'right' ? -hw + ew : hw;
  const st0 = esc === 'right' ? -hw + ew + 0.3 : -hw;
  const st1 = esc === 'left' ? hw - ew - 0.3 : hw;
  main.tag = CREAM_STEP;
  for (let k = 0; k < n; k++) {
    const a = k * TREAD;
    const b = a + TREAD;
    const y = g - (k + 1) * r;
    main.face([P(a, st0, y + r), P(a, st1, y + r), P(a, st1, y), P(a, st0, y)], [-eu[0], 0, -eu[2]], [[st0, r], [st1, r], [st1, 0], [st0, 0]]);
    main.face([P(a, st0, y), P(a, st1, y), P(b, st0 + (st1 - st0), y), P(b, st0, y)], UP, [[0, st0], [0, st1], [TREAD, st1], [TREAD, st0]]);
  }
  main.face([P(run, -hw, floor), P(L, -hw, floor), P(L, hw, floor), P(run, hw, floor)], UP, [[run, -hw], [L, -hw], [L, hw], [run, hw]]);
  const nose = (u: number) => g - (u / TREAD) * r;
  main.tag = STEEL;
  const rails = esc ? [st0 + 0.08, st1 - 0.08] : [-hw + 0.08, 0, hw - 0.08];
  for (const o of rails) {
    bar(main, P(0.3, o, nose(0.3) + 0.9), P(run - 0.3, o, nose(run - 0.3) + 0.9), 0.045);
    if (Math.abs(o) < 0.01) for (let k = 0; k <= 5; k++) {
      const u = 0.3 + ((run - 0.6) * k) / 5;
      bar(main, P(u, o, nose(u)), P(u, o, nose(u) + 0.9), 0.035);
    }
  }
  if (esc) {
    const er = w.depth / Math.tan(30 * D2R);
    const e0 = 1.2;
    const e1 = e0 + er;
    const lineY = (u: number) => (u <= e0 ? g : u >= e1 ? floor : g - ((u - e0) / er) * w.depth);
    const oc = (escO0 + escO1) / 2;
    const steps = Math.round(er / 0.4);
    const tr = er / steps;
    const ri = w.depth / steps;
    main.tag = STEPS;
    main.face([P(0, oc - 0.4, g), P(e0, oc - 0.4, g), P(e0, oc + 0.4, g), P(0, oc + 0.4, g)], UP, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    main.face([P(e1, oc - 0.4, floor + 0.02), P(e1 + 1.2, oc - 0.4, floor + 0.02), P(e1 + 1.2, oc + 0.4, floor + 0.02), P(e1, oc + 0.4, floor + 0.02)], UP, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    for (let k = 0; k < steps; k++) {
      const a = e0 + k * tr;
      const b = a + tr;
      const y = g - (k + 1) * ri;
      main.face([P(a, oc - 0.4, y + ri), P(a, oc + 0.4, y + ri), P(a, oc + 0.4, y), P(a, oc - 0.4, y)], [-eu[0], 0, -eu[2]], [[0, 0], [0.8, 0], [0.8, ri], [0, ri]]);
      main.face([P(a, oc - 0.4, y), P(a, oc + 0.4, y), P(b, oc + 0.4, y), P(b, oc - 0.4, y)], UP, [[0, 0], [0.8, 0], [0.8, tr], [0, tr]]);
    }
    const ends = [0, e0, e1, e1 + 1.2];
    for (const side of [-1, 1]) {
      const og = oc + side * 0.6;
      for (let i = 0; i + 1 < ends.length; i++) {
        const a = ends[i];
        const b = ends[i + 1];
        const nrm: V3 = [eo[0] * side, 0, eo[2] * side];
        main.tag = STEEL;
        main.face([P(a, oc + side * 0.4, lineY(a) - 0.25), P(b, oc + side * 0.4, lineY(b) - 0.25), P(b, oc + side * 0.4, lineY(b) + 0.12), P(a, oc + side * 0.4, lineY(a) + 0.12)], [-nrm[0], 0, -nrm[2]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
        main.face([P(a, oc + side * 0.4, lineY(a) + 0.12), P(b, oc + side * 0.4, lineY(b) + 0.12), P(b, oc + side * 0.7, lineY(b) + 0.12), P(a, oc + side * 0.7, lineY(a) + 0.12)], UP, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        main.tag = GLASS;
        main.face([P(a, og, lineY(a) + 0.12), P(b, og, lineY(b) + 0.12), P(b, og, lineY(b) + 0.95), P(a, og, lineY(a) + 0.95)], nrm, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        main.face([P(a, og, lineY(a) + 0.12), P(b, og, lineY(b) + 0.12), P(b, og, lineY(b) + 0.95), P(a, og, lineY(a) + 0.95)], [-nrm[0], 0, -nrm[2]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
        main.tag = RUBBER;
        bar(main, P(a, og, lineY(a) + 0.99), P(b, og, lineY(b) + 0.99), 0.08);
      }
    }
    // The divider between the escalator and the stairs: a sloping marble wall.
    const od0 = esc === 'right' ? escO1 : st1;
    const od1 = esc === 'right' ? st0 : escO0;
    main.tag = PINK;
    const dTop = (u: number) => Math.max(lineY(u), nose(Math.min(u, run))) + 0.35;
    const us = [0, e0, e1, L];
    for (let i = 0; i + 1 < us.length; i++) {
      const a = us[i];
      const b = us[i + 1];
      main.face([P(a, od0, dTop(a)), P(b, od0, dTop(b)), P(b, od1, dTop(b)), P(a, od1, dTop(a))], UP, [[a, od0], [b, od0], [b, od1], [a, od1]]);
      // Its face toward the stairs (at higher o for an escalator on the right).
      const sideO = esc === 'right' ? od1 : od0;
      const sn: V3 = esc === 'right' ? [eo[0], 0, eo[2]] : [-eo[0], 0, -eo[2]];
      const lo = (u: number) => Math.max(nose(Math.min(u, run)), floor) - 0.2;
      main.face([P(a, sideO, lo(a)), P(b, sideO, lo(b)), P(b, sideO, dTop(b)), P(a, sideO, dTop(a))], sn, [[a, 0], [b, 0], [b, 1], [a, 1]]);
    }
    main.face([P(0, od0, g - 0.2), P(0, od1, g - 0.2), P(0, od1, dTop(0)), P(0, od0, dTop(0))], [-eu[0], 0, -eu[2]], [[0, 0], [0.3, 0], [0.3, 0.35], [0, 0.35]]);
  }
  // Round cage lamps on the walls, over the flight and at the landing.
  for (const [u, side] of [[run * 0.35, -1], [run * 0.75, 1], [L - 1.2, -1]] as const) {
    const o = side * (hw - 0.02);
    const p = f.at(u, o);
    const y = Math.max(nose(Math.min(u, run)), floor) + 2.2;
    cageLamp(main, iron, p, [-eo[0] * side, -eo[2] * side], y);
  }
  main.sunk = null;
  main.floodlit = true;
}

/** The paving round a pavilion: big slabs out to the paths, a paler ring round its step. */
function plaza(site: Site, terrain: Terrain): Mesh {
  const builder = new DrapeBuilder(terrain, DRAPE_LIFT + 0.01, true);
  builder.setSurface(GROUND_KIND.plaza);
  const f = new Frame(site.c, site.axis);
  const ring = (r: number, k: number): V2 => {
    const p = f.polar(r, (k / 40) * Math.PI * 2, 0);
    return [p[0], p[2]];
  };
  const annulus = (r0: number, r1: number, color: Color) => {
    builder.setColor(color);
    for (let k = 0; k < 40; k++) {
      const a = ring(r0, k);
      const b = ring(r0, k + 1);
      const c = ring(r1, k + 1);
      const d = ring(r1, k);
      builder.triangle(a[0], a[1], b[0], b[1], c[0], c[1]);
      builder.triangle(a[0], a[1], c[0], c[1], d[0], d[1]);
    }
  };
  annulus(APRON - 0.05, 13, new Color(0.6, 0.6, 0.59));
  const material = surfaceMaterial();
  addGroundDetail(material);
  addLampLight(material);
  return surfaceMesh(builder.build(), material, LAYER.areas + 0.6, 'azneft-plaza');
}

/**
 * Phones: the pavilion's shell in the city's limestone (piers, arches, drum,
 * cornice) and its dome in a gray of the same material, two draw calls.
 */
function pavilionShell(site: Site, terrain: Terrain, footprints: Footprint[]): Mesh[] {
  const f = new Frame(site.c, site.axis);
  let gHi = -Infinity;
  let gLo = Infinity;
  for (let k = 0; k < 8; k++) {
    const p = f.polar(PLINTH, (k / 8) * Math.PI * 2, 0);
    const h = terrain.heightAt(p[0], p[2]);
    gHi = Math.max(gHi, h);
    gLo = Math.min(gLo, h);
  }
  const F = (gHi + gLo) / 2 + 0.13;
  const ring = (r: number, n: number): V2[] => Array.from({ length: n }, (_, k) => {
    const p = f.polar(r, (k / n) * Math.PI * 2, 0);
    return [p[0], p[2]] as V2;
  });
  addDrapeCut(ring(PLINTH + 0.02, 16).flat());
  clearProps(ring(9, 12).flat(), { trees: true, lamps: true, promenade: true });
  const mb = new MeshBuilder();
  mb.ground = gLo;
  const rel = (r: number, y: number, phi: number): V2 => [r * phi, y - F];
  revolve(mb, f, [[PLINTH, gLo - 0.1], [PLINTH, F], [R_OUT, F]], 24, rel);
  const step = (Math.PI * 2) / BAYS;
  const [, ao] = jamb(R_OUT);
  const [, ai] = jamb(R_IN);
  const N = 5;
  for (let b = 0; b < BAYS; b++) {
    const bf = turned(f, b * step);
    const cyl = (r: number, y: number, h: number): V3 => bf.p3(Math.sqrt(r * r - y * y), y, h);
    for (const [r, a, sign] of [[R_OUT, ao, 1], [R_IN, ai, -1]] as const) {
      for (let i = 0; i < N; i++) {
        const t0 = (Math.PI * i) / N;
        const t1 = (Math.PI * (i + 1)) / N;
        const pts = [cyl(r, a * Math.cos(t0), F + SPRING + ao * Math.sin(t0)), cyl(r, a * Math.cos(t1), F + SPRING + ao * Math.sin(t1)), cyl(r, a * Math.cos(t1), F + TOP), cyl(r, a * Math.cos(t0), F + TOP)];
        const n = normalize(bf.vec(Math.sqrt(r * r - a * a * Math.cos((t0 + t1) / 2) ** 2), a * Math.cos((t0 + t1) / 2)));
        mb.face(pts, sign > 0 ? n : [-n[0], 0, -n[2]], pts.map((p) => [p[0] + p[2], p[1] - F] as V2));
      }
    }
  }
  for (let k = 0; k < BAYS; k++) {
    const pf = turned(f, (k + 0.5) * step);
    fbox(mb, pf, R_IN, R_OUT, -PIER, PIER, F, F + TOP, [0, 0, 0, 0]);
    footprints.push(pierFootprint(pf));
  }
  footprints.push(pitFootprint(f));
  revolve(mb, f, [[R_OUT, F + TOP], [R_OUT, F + DRUM], [R_OUT + 0.3, F + DRUM + 0.22], [R_OUT + 0.3, F + DRUM + 0.38], [DOME_R, F + DOME_Y]], 32, rel);
  revolve(mb, f, [[R_IN, F + DRUM], [R_IN, F + TOP]], 32, rel);
  const shell = new Mesh(mb.build(), stoneMaterial('limestone', { tint: 0xf0dcae }));
  shell.name = 'azneft-pavilion';
  const g2 = new MeshBuilder();
  g2.floodlit = false;
  const sphere = (DOME_R * DOME_R + (APEX - DOME_Y) ** 2) / (2 * (APEX - DOME_Y));
  const yOn = (r: number) => F + APEX - (sphere - Math.sqrt(sphere * sphere - r * r));
  const dome: V2[] = [];
  for (let k = 0; k <= 5; k++) {
    const r = DOME_R * (1 - k / 5);
    dome.push([r, yOn(r)]);
  }
  revolve(g2, f, dome, 32, rel);
  // The floor inside, and the stairwell's opening dark in it.
  g2.cap(ring(R_IN, 24), F + 0.01, true);
  const pit = [f.at(PIT_S, -PIT_W), f.at(PIT_S, PIT_W), f.at(-PIT_S, PIT_W), f.at(-PIT_S, -PIT_W)];
  g2.cap(ringArea(pit) < 0 ? pit.reverse() : pit, F + 0.02, true);
  const roof = new Mesh(g2.build(), stoneMaterial('limestone', { tint: 0x7d8488 }));
  roof.name = 'azneft-dome';
  return [shell, roof];
}
