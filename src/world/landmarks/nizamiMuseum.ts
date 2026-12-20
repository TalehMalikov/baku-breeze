import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MUSEUM, MUSEUM_COURT, MUSEUM_ID } from './fountainSquareData';
import { pointedArch, toV2, type MeshBuilder, type V2, type V3 } from './meshBuilder';
import { ccw, ellipsoid, groundRange, prof } from './squareKit';
import { paint, SURF } from './squareMaterial';

/** OSM's outline of the museum, drawn here instead of as a plain building. */
export const FOUNTAIN_SQUARE_REPLACED: readonly number[] = [MUSEUM_ID];

/**
 * The Nizami Museum of Azerbaijani Literature (1915, rebuilt for the museum in
 * the 1940s), after photos: a two-storey block 45 m square round a small court.
 * The ground floor is white, its windows set in pale ogee-arched panels between
 * pilasters; the main floor is warm beige with tall arched windows in white
 * frames under a frieze of blue glazed tile. The front, toward the Old City's
 * Double Gates, opens in six tall ogee loggias, each with a white statue of a
 * poet on a plinth and blue tile in the spandrels. A white cornice and
 * balustrade run round the top, and over the middle of the front stands a
 * gallery of small pointed arches with pinnacles. Floodlit warm after dark,
 * the shop windows of the ground floor lit.
 */
const WHITE = 0xebe6da;
const BEIGE = 0xd8c995;
const SHADE = 0xa99a70;
const PANEL = 0xe0d4a8;
const FLOOR1 = 4.8; // the main floor's sill band
const CORNICE = 13.4;
const ROOF = 14.0;

interface Facade {
  a: V2;
  len: number;
  dir: V2;
  out: V2;
  angle: number;
}

function facade(a: V2, b: V2): Facade {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const dir: V2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  return { a, len, dir, out: [dir[1], -dir[0]], angle: Math.atan2(dir[1], dir[0]) };
}

/** A point on a facade: u along it, t out from it (meters). */
function at(f: Facade, u: number, t: number): V2 {
  return [f.a[0] + f.dir[0] * u + f.out[0] * t, f.a[1] + f.dir[1] * u + f.out[1] * t];
}

/** A box on a facade from u0 to u1, y0 to y1, t0 to t1 out from it. */
function fbox(mb: MeshBuilder, f: Facade, u0: number, u1: number, y0: number, y1: number, t0: number, t1: number): void {
  const [x, z] = at(f, (u0 + u1) / 2, (t0 + t1) / 2);
  mb.box(x, z, y0, y1, u1 - u0, t1 - t0, f.angle, true);
}

/** A flat (convex) shape on a facade, t out from it, facing out; points as [u, y]. */
function fface(mb: MeshBuilder, f: Facade, pts: V2[], t: number): void {
  const n: V3 = [f.out[0], 0, f.out[1]];
  mb.face(
    pts.map(([u, y]) => {
      const [x, z] = at(f, u, t);
      return [x, y, z];
    }),
    n,
    pts.map(([u, y]) => [u, y]),
  );
}

/** A window or panel outline: jambs from y0 to the springing ys, then a head (round when rise = half width). */
function archShape(uc: number, hw: number, y0: number, ys: number, rise: number): V2[] {
  const head = pointedArch(hw * 2, rise, 12).map(([u, y]): V2 => [uc + u, ys + y]);
  return [[uc + hw, y0], ...head.reverse(), [uc - hw, y0]];
}

/** A plain wall on a facade from u0 to u1 between heights (visible from outside). */
function fwall(mb: MeshBuilder, f: Facade, u0: number, u1: number, y0: number, y1: number, t = 0): void {
  const [ax, az] = at(f, u0, t);
  const [bx, bz] = at(f, u1, t);
  mb.wall(ax, az, bx, bz, y0, y1, y0, y1, u0);
}

export function createNizamiMuseum(terrain: Terrain, solid: MeshBuilder, detail: MeshBuilder, low: boolean): Footprint {
  const ring = ccw(toV2(MUSEUM)); // back (north), east side, front, west side
  const [lo] = groundRange(terrain, ring);
  // The floor is the forecourt's level, at the front; the ground falls away behind.
  const front = facade(ring[2], ring[3]);
  let y0 = -Infinity;
  for (let u = 0; u <= front.len; u += 2) {
    const [x, z] = at(front, u, 0.5);
    y0 = Math.max(y0, terrain.heightAt(x, z));
  }
  const base = lo - 0.4;
  solid.ground = y0;
  detail.ground = y0;
  const Y = (h: number) => y0 + h;

  for (let k = 0; k < 4; k++) {
    const f = facade(ring[k], ring[(k + 1) % 4]);
    const isFront = k === 2;
    const bays = 14;
    const bw = f.len / bays;
    // Loggias across the middle six bays of the front.
    const l0 = 4 * bw;
    const l1 = 10 * bw;

    // The walls: white ground floor (down to the lowest ground), beige main floor.
    paint(solid, WHITE, SURF.stone);
    fwall(solid, f, 0, f.len, base, Y(FLOOR1 + 0.5));
    paint(solid, BEIGE, SURF.stone);
    if (isFront) {
      fwall(solid, f, 0, l0, Y(FLOOR1 + 0.5), Y(CORNICE));
      fwall(solid, f, l1, f.len, Y(FLOOR1 + 0.5), Y(CORNICE));
      loggias(solid, f, l0, l1, bw, Y, low);
    } else {
      fwall(solid, f, 0, f.len, Y(FLOOR1 + 0.5), Y(CORNICE));
    }

    for (let i = 0; i < bays; i++) {
      const uc = (i + 0.5) * bw;
      // Ground floor: a pale ogee panel round each window (a door near the west side's back end).
      paint(solid, PANEL, SURF.stone);
      fface(solid, f, archShape(uc, 1.05, Y(0.35), Y(3.3), 1.3), 0.03);
      const door = k === 3 && i === 12;
      paint(solid, 0x1d2220, door ? SURF.glass : SURF.litGlass, false);
      fface(solid, f, door ? archShape(uc, 0.8, Y(0), Y(2.7), 1.0) : [[uc - 0.72, Y(0.55)], [uc + 0.72, Y(0.55)], [uc + 0.72, Y(3.0)], [uc - 0.72, Y(3.0)]], 0.06);
      paint(solid, WHITE, SURF.stone);
      if (!door) {
        fbox(solid, f, uc - 0.82, uc + 0.82, Y(0.42), Y(0.55), 0, 0.12);
        fbox(solid, f, uc - 0.82, uc + 0.82, Y(3.0), Y(3.1), 0, 0.1);
      }
      // Main floor windows, outside the loggias.
      if (!isFront || uc < l0 || uc > l1) {
        paint(solid, WHITE, SURF.stone);
        fface(solid, f, archShape(uc, 0.92, Y(6.0), Y(9.5), 1.25), 0.03);
        paint(solid, 0x23282a, SURF.glass, false);
        fface(solid, f, archShape(uc, 0.62, Y(6.25), Y(9.5), 0.62), 0.06);
        paint(solid, WHITE, SURF.stone);
        fbox(solid, f, uc - 0.85, uc + 0.85, Y(5.85), Y(6.0), 0, 0.16);
        // The frieze of blue tile under the cornice.
        paint(solid, 0xffffff, SURF.tile);
        fface(solid, f, [[uc - bw / 2 + 0.3, Y(11.35)], [uc + bw / 2 - 0.3, Y(11.35)], [uc + bw / 2 - 0.3, Y(12.15)], [uc - bw / 2 + 0.3, Y(12.15)]], 0.03);
      }
    }
    // Pilasters between the bays, and doubled at the corners.
    paint(solid, WHITE, SURF.stone);
    for (let i = 0; i <= bays; i++) {
      const u = i * bw;
      const w = i === 0 || i === bays ? 0.75 : 0.32;
      const u0 = Math.max(u - w, 0);
      const u1 = Math.min(u + w, f.len);
      if (isFront && u > l0 + 0.1 && u < l1 - 0.1) continue;
      fbox(solid, f, u0, u1, Y(0), Y(CORNICE), 0, 0.22);
    }
    // String course over the ground floor, sill band, cornice.
    fbox(solid, f, -0.3, f.len + 0.3, Y(FLOOR1), Y(FLOOR1 + 0.5), 0, 0.32);
    fbox(solid, f, -0.45, f.len + 0.45, Y(CORNICE), Y(ROOF), 0, 0.45);
    fbox(solid, f, -0.3, f.len + 0.3, Y(12.25), Y(12.4), 0, 0.12);
    // The balustrade round the roof: rails here, balusters near the camera only.
    fbox(solid, f, 0, f.len, Y(ROOF), Y(ROOF + 0.14), -0.05, 0.3);
    fbox(solid, f, 0, f.len, Y(ROOF + 0.78), Y(ROOF + 0.92), -0.07, 0.32);
    paint(detail, WHITE, SURF.stone);
    const step = low ? 0.6 : 0.3;
    for (let u = step / 2; u < f.len; u += step) {
      const [x, z] = at(f, u, 0.12);
      detail.lathe(x, z, prof(Y(ROOF + 0.14), [[0.07, 0], [0.1, 0.12], [0.06, 0.3], [0.09, 0.48], [0.06, 0.64]]), low ? 4 : 6);
    }
    // Pinnacles over the front's pilasters.
    if (isFront) {
      for (let i = 0; i <= bays; i += 2) {
        const [x, z] = at(f, Math.min(Math.max(i * bw, 0.4), f.len - 0.4), 0.12);
        pinnacle(detail, x, z, Y(ROOF + 0.92), 1.0);
      }
    }
  }
  // The roof, open over the court.
  paint(solid, 0x9a958a, SURF.stone);
  solid.cap(ring, Y(ROOF), true, [ccw(toV2(MUSEUM_COURT))]);
  courtWalls(solid, Y);
  gallery(solid, detail, facade(ring[2], ring[3]), Y, low);

  return footprintFromRing(ring);
}

/** The six loggias: tall ogee arches into a recess, white statues of poets on plinths inside. */
function loggias(solid: MeshBuilder, f: Facade, l0: number, l1: number, bw: number, Y: (h: number) => number, low: boolean): void {
  const bottom = Y(FLOOR1 + 0.5);
  const top = Y(CORNICE);
  const hw = 1.05;
  const spring = 4.4;
  const rise = 2.1;
  const depth = 1.3;
  const arches = [];
  for (let i = 0; i < 6; i++) {
    const uc = l0 + (i + 0.5) * bw - l0;
    arches.push({ u0: uc - hw, u1: uc + hw, spring, rise });
  }
  const a = at(f, l0, 0);
  const b = at(f, l1, 0);
  // Blue tile shows in the spandrels; white piers and bands go over the rest.
  paint(solid, 0xffffff, SURF.tile);
  solid.archedWall(a, b, bottom, top, top, arches, [f.out[0], 0, f.out[1]], l0);
  const ia = at(f, l0, -depth);
  const ib = at(f, l1, -depth);
  paint(solid, WHITE, SURF.stone);
  for (const arch of arches) solid.archPassage(a, b, ia, ib, bottom, arch);
  paint(solid, SHADE, SURF.stone);
  fwall(solid, f, l0, l1, bottom, bottom + spring + rise, -depth);
  paint(solid, WHITE, SURF.stone);
  for (let i = 0; i <= 6; i++) {
    const u = l0 + i * bw;
    // Piers with slender colonettes, and the band over the arches.
    fbox(solid, f, u - (bw / 2 - hw) - 0.02, u + (bw / 2 - hw) + 0.02, bottom, bottom + spring + 0.35, 0, 0.18);
    fbox(solid, f, u - 0.1, u + 0.1, bottom, bottom + spring, 0.18, 0.36);
  }
  fbox(solid, f, l0, l1, bottom + spring + rise + 0.25, top, 0, 0.1);
  // The loggias' floors and the statues.
  for (const arch of arches) {
    const uc = (arch.u0 + arch.u1) / 2 + l0;
    fbox(solid, f, uc - hw, uc + hw, bottom - 0.1, bottom, -depth, 0.05);
    const [x, z] = at(f, uc, -depth / 2);
    // The statues stay on phones too: they are what the front is known for.
    paint(solid, WHITE, SURF.stone);
    solid.box(x, z, bottom, bottom + 0.95, 0.85, 0.85, f.angle);
    poet(solid, x, bottom + 0.95, z, low);
  }
}

/** A standing figure in a long robe, about 2.3 m. */
function poet(mb: MeshBuilder, x: number, y: number, z: number, low: boolean): void {
  paint(mb, 0xf0ece2, SURF.stone);
  mb.lathe(x, z, prof(y, [[0.34, 0], [0.36, 0.15], [0.3, 0.9], [0.25, 1.35], [0.3, 1.62], [0.26, 1.78], [0.1, 1.86], [0.08, 1.92]]), low ? 6 : 10);
  ellipsoid(mb, [x, y + 2.06, z], [0.13, 0.16, 0.13], 0, low ? 6 : 8);
}

function pinnacle(mb: MeshBuilder, x: number, z: number, y: number, h: number): void {
  paint(mb, WHITE, SURF.stone);
  mb.lathe(x, z, prof(y, [[0.16, 0], [0.16, 0.25 * h], [0.12, 0.3 * h], [0.14, 0.45 * h], [0.08, 0.7 * h], [0.03, 0.92 * h], [0, h]]), 6);
}

/** The court's walls, plain beige. */
function courtWalls(solid: MeshBuilder, Y: (h: number) => number): void {
  const court = ccw(toV2(MUSEUM_COURT));
  paint(solid, BEIGE, SURF.stone);
  // Clockwise, so they face into the court.
  solid.prism([...court].reverse(), Y(0), Y(ROOF));
  paint(solid, 0x8d8a80, SURF.stone);
  solid.cap(court, Y(0.05), true);
}

/** The gallery over the middle of the front: an arcade of small pointed arches, a balustrade and pinnacles. */
function gallery(solid: MeshBuilder, detail: MeshBuilder, front: Facade, Y: (h: number) => number, low: boolean): void {
  const bw = front.len / 14;
  const u0 = 4 * bw;
  const u1 = 10 * bw;
  const t0 = -0.5;
  const t1 = -4.0;
  const bottom = Y(ROOF);
  const top = Y(18.4);
  const g: Facade = { ...front, a: at(front, 0, t0) };
  // The arcade face.
  const n = 12;
  const w = (u1 - u0) / n;
  const arches = [];
  for (let i = 0; i < n; i++) arches.push({ u0: i * w + 0.22, u1: (i + 1) * w - 0.22, spring: 2.2, rise: 0.9 });
  paint(solid, WHITE, SURF.stone);
  const a = at(g, u0, 0);
  const b = at(g, u1, 0);
  solid.archedWall(a, b, bottom, top, top, arches, [front.out[0], 0, front.out[1]], u0);
  const ia = at(g, u0, -0.5);
  const ib = at(g, u1, -0.5);
  for (const arch of arches) solid.archPassage(a, b, ia, ib, bottom, arch);
  // The wall behind, glazed in blue.
  paint(solid, 0xffffff, SURF.tile);
  fwall(solid, g, u0, u1, bottom, bottom + 3.2, -0.5);
  // Ends and back.
  paint(solid, WHITE, SURF.stone);
  const c0 = at(front, u0, t0);
  const c1 = at(front, u0, t1);
  const c2 = at(front, u1, t1);
  const c3 = at(front, u1, t0);
  const mid = at(front, (u0 + u1) / 2, (t0 + t1) / 2);
  for (const [p, q] of [
    [c0, c1],
    [c1, c2],
    [c2, c3],
  ]) {
    // Facing away from the gallery's middle.
    const out = (q[1] - p[1]) * ((p[0] + q[0]) / 2 - mid[0]) - (q[0] - p[0]) * ((p[1] + q[1]) / 2 - mid[1]);
    const [s, e] = out > 0 ? [p, q] : [q, p];
    solid.wall(s[0], s[1], e[0], e[1], bottom, top, bottom, top);
  }
  // Its cornice, roof and balustrade.
  const ring = ccw([at(front, u0 - 0.3, t0 + 0.3), at(front, u1 + 0.3, t0 + 0.3), at(front, u1 + 0.3, t1 - 0.3), at(front, u0 - 0.3, t1 - 0.3)]);
  solid.prism(ring, top, top + 0.3);
  solid.cap(ring, top + 0.3, true);
  solid.cap(ring, top, false);
  fbox(solid, g, u0 - 0.2, u1 + 0.2, top + 0.3, top + 0.42, -0.1, 0.2);
  fbox(solid, g, u0 - 0.2, u1 + 0.2, top + 0.95, top + 1.05, -0.1, 0.2);
  paint(detail, WHITE, SURF.stone);
  const step = low ? 0.6 : 0.3;
  for (let u = u0 + step / 2; u < u1; u += step) {
    const [x, z] = at(g, u, 0.05);
    detail.lathe(x, z, prof(top + 0.42, [[0.06, 0], [0.08, 0.1], [0.05, 0.27], [0.07, 0.4], [0.05, 0.53]]), low ? 4 : 6);
  }
  for (let i = 0; i <= n; i += 2) {
    const [x, z] = at(g, u0 + i * w, 0.05);
    pinnacle(detail, x, z, top + 1.05, 1.3);
  }
}
