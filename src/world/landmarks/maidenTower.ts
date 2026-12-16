import { Group, Mesh, type Material } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, offsetRing, pointedArch, ringArea, toV2, type ProfilePoint, type V2, type V3 } from './meshBuilder';

/**
 * The Maiden Tower (Qız Qalası): a 29.5 m stone cylinder 16.5 m across with a
 * long beak-shaped buttress facing east, built in courses of grey limestone
 * with white plaster joints. Sources for the measurements are in CREDITS.md.
 */
const RADIUS = 8.25; // "base diameter 16.5 m"
const SEGMENTS = 96;
const FLOOR = 3.6; // eight floors in 29.5 m
const DOOR_BEARING = 150; // the entrance "faces south-east"

/** World direction (x, z) of a compass bearing in degrees (0 = north = -Z). */
const bearing = (deg: number): V2 => [Math.sin((deg * Math.PI) / 180), -Math.cos((deg * Math.PI) / 180)];

/** Window slits by floor (1 = ground) and bearing, avoiding the buttress. */
const SLITS: [number, number][] = [
  [2, 205], [2, 290],
  [3, 160], [3, 250], [3, 340],
  [4, 190], [4, 25],
  [5, 145], [5, 230], [5, 310],
  [6, 175], [6, 270], [6, 45],
  [7, 205], [7, 330],
  [8, 150], [8, 240], [8, 300], [8, 20],
];

export function createMaidenTower(
  d: LandmarkData['maidenTower'],
  terrain: Terrain,
  stone: Material,
  dark: Material,
): { group: Group; footprints: Footprint[] } {
  const [cx, cz] = d.center;
  const R = RADIUS;
  const outline = toV2(d.outline);
  const g = terrain.minHeightUnder(d.outline); // ground at the tower's foot
  const H = g + d.height; // top of the parapet
  const b = new MeshBuilder();
  const holes = new MeshBuilder(); // dark openings: window slits, the door
  holes.floodlit = false;
  b.ground = g;

  const ring = (r0: number, y0: number, r1: number, y1: number) => [{ r: r0, y: y0 }, { r: r1, y: y1 }];
  const lathe = (profile: ProfilePoint[], segments = SEGMENTS) => b.lathe(cx, cz, profile, segments);

  // Two-step plinth.
  lathe(ring(R + 0.6, g - 1, R + 0.6, g + 0.3));
  lathe(ring(R + 0.6, g + 0.3, R + 0.32, g + 0.3));
  lathe(ring(R + 0.32, g + 0.3, R + 0.32, g + 0.8));
  lathe(ring(R + 0.32, g + 0.8, R, g + 0.8));

  // Plain lower shaft, up to the lower belt.
  const belt1 = g + 14;
  const belt2 = g + 25.4;
  lathe(ring(R, g + 0.8, R, belt1));
  // Stone belts: a projecting band.
  const belt = (y: number) => {
    lathe(ring(R, y, R + 0.15, y + 0.03));
    lathe(ring(R + 0.15, y + 0.03, R + 0.15, y + 0.3));
    lathe(ring(R + 0.15, y + 0.3, R, y + 0.33));
  };
  belt(belt1);
  // Upper shaft: softly projecting courses give the banded look of the upper section.
  const ribs: ProfilePoint[] = [];
  const top1 = belt2;
  const n = Math.round((top1 - (belt1 + 0.33)) / 0.62);
  const step = (top1 - (belt1 + 0.33)) / n;
  for (let k = 0; k < n; k++) {
    const y = belt1 + 0.33 + k * step;
    ribs.push({ r: R, y }, { r: R + 0.045, y: y + 0.035 }, { r: R + 0.045, y: y + step * 0.42 }, { r: R, y: y + step * 0.5 });
  }
  ribs.push({ r: R, y: top1 });
  lathe(ribs);
  belt(belt2);
  // Plain top section, cornice, parapet and roof deck.
  const cornice = H - 1.45;
  lathe(ring(R, belt2 + 0.33, R, cornice));
  lathe(ring(R, cornice, R + 0.2, cornice + 0.06));
  lathe(ring(R + 0.2, cornice + 0.06, R + 0.2, cornice + 0.28));
  lathe(ring(R + 0.2, cornice + 0.28, R, cornice + 0.3));
  lathe(ring(R, cornice + 0.3, R, H));
  lathe(ring(R, H, R - 0.6, H));
  lathe(ring(R - 0.6, H, R - 0.6, H - 1.1));
  lathe(ring(R - 0.6, H - 1.1, 0, H - 1.1), 48);

  // The protruding stones: 30 below the lower belt and 31 below the upper one.
  const [bx, bz] = [d.buttressEnd[0] - cx, d.buttressEnd[1] - cz];
  const buttressAngle = Math.atan2(bz, bx);
  const nearButtress = (a: number, margin: number) => Math.abs(Math.atan2(Math.sin(a - buttressAngle), Math.cos(a - buttressAngle))) < margin;
  const studs = (count: number, y: number) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + 0.05;
      if (nearButtress(a, 0.42)) continue;
      const r = R + 0.1;
      b.box(cx + Math.cos(a) * r, cz + Math.sin(a) * r, y - 0.48, y, 0.3, 0.3, a);
    }
  };
  studs(30, belt1);
  studs(31, belt2);

  // The buttress: a long solid projection to the east, tapering to a rounded beak.
  const len = Math.hypot(bx, bz);
  const ax: V2 = [bx / len, bz / len]; // along the buttress
  const px: V2 = [-ax[1], ax[0]]; // across it
  const w0 = 5.8; // width where it meets the tower
  const re = Math.max(d.buttressEndWidth / 2, 1.2); // radius of the beak
  const local = (a: number, p: number): V2 => [cx + ax[0] * a + px[0] * p, cz + ax[1] * a + px[1] * p];
  const plan: V2[] = [];
  const sideSteps = 10;
  const a0 = R * 0.55;
  const a1 = len - re;
  // One side (slightly convex), around the beak, and back along the other side.
  for (let i = 0; i <= sideSteps; i++) {
    const t = i / sideSteps;
    const half = w0 / 2 + (re - w0 / 2) * t + Math.sin(t * Math.PI) * 0.15;
    plan.push(local(a0 + (a1 - a0) * t, -half));
  }
  for (let i = 1; i < 12; i++) {
    const t = -Math.PI / 2 + (i / 12) * Math.PI;
    plan.push(local(a1 + Math.cos(t) * re, Math.sin(t) * re));
  }
  for (let i = sideSteps; i >= 0; i--) {
    const t = i / sideSteps;
    const half = w0 / 2 + (re - w0 / 2) * t + Math.sin(t * Math.PI) * 0.15;
    plan.push(local(a0 + (a1 - a0) * t, half));
  }
  if (ringArea(plan) < 0) plan.reverse();
  const buttressTop = H - 1.7;
  b.prism(plan, g - 1, buttressTop);
  b.cap(plan, buttressTop);
  const plinth = offsetRing(plan, 0.45);
  b.prism(plinth, g - 1, g + 0.3);
  b.cap(plinth, g + 0.3, true, [plan]);
  // Belts continue across the buttress.
  for (const y of [belt1, belt2]) {
    const band = offsetRing(plan, 0.15);
    b.prism(band, y + 0.03, y + 0.3);
    b.cap(band, y + 0.3, true, [plan]);
  }

  // Window slits: dark openings with a lintel and a sill stone.
  for (const [floor, deg] of SLITS) {
    const dir = bearing(deg);
    const a = Math.atan2(dir[1], dir[0]);
    if (nearButtress(a, 0.55)) continue;
    const y = g + (floor - 1) * FLOOR + 1.3;
    const w = floor >= 7 ? 0.3 : 0.24;
    const h = floor >= 7 ? 1.2 : 1.0;
    slit(holes, b, cx, cz, R, a, y, w, h);
  }

  // The door, facing south-east, up three steps.
  door(holes, b, cx, cz, R, bearing(DOOR_BEARING), g + 0.8);

  const group = new Group();
  group.name = 'maiden-tower';
  const mesh = new Mesh(b.build(), stone);
  const openings = new Mesh(holes.build(), dark);
  for (const m of [mesh, openings]) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  return { group, footprints: [footprintFromRing(outline.length ? outline : plan)] };
}

/** A narrow window slit on the tower's curved face at angle `a`. */
function slit(holes: MeshBuilder, b: MeshBuilder, cx: number, cz: number, R: number, a: number, y: number, w: number, h: number): void {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t: V2 = [-s, c]; // tangent
  const at = (r: number, u: number): [number, number] => [cx + c * r + t[0] * u, cz + s * r + t[1] * u];
  const r = R + 0.02;
  const [x0, z0] = at(r, -w / 2);
  const [x1, z1] = at(r, w / 2);
  holes.face(
    [[x0, y, z0], [x1, y, z1], [x1, y + h, z1], [x0, y + h, z0]],
    [c, 0, s],
    [[0, 0], [w, 0], [w, h], [0, h]],
  );
  // Lintel and sill stones, slightly proud of the wall.
  const [lx, lz] = at(R + 0.06, 0);
  b.box(lx, lz, y + h, y + h + 0.22, w + 0.5, 0.22, a + Math.PI / 2);
  b.box(lx, lz, y - 0.16, y, w + 0.34, 0.22, a + Math.PI / 2);
}

/** A pointed-arch doorway with a ring of voussoirs, and steps up to it. */
function door(holes: MeshBuilder, b: MeshBuilder, cx: number, cz: number, R: number, dir: V2, sill: number): void {
  const [dx, dz] = dir;
  const t: V2 = [-dz, dx];
  const width = 1.5;
  const spring = 1.65; // height of the springing line above the sill
  const rise = 1.0;
  const front = R + 0.05;
  const at = (u: number, y: number, r = front): V3 => [cx + dx * r + t[0] * u, y, cz + dz * r + t[1] * u];
  const arch = pointedArch(width, rise, 12);
  const n: V3 = [dx, 0, dz];
  // The opening, as a fan from the bottom center.
  const outline: V3[] = [at(-width / 2, sill), ...arch.map(([u, v]) => at(u, sill + spring + v)), at(width / 2, sill)];
  const uv = outline.map((p, i): [number, number] => [i, p[1]]);
  holes.face([at(0, sill), ...outline], n, [[0, 0], ...uv]);
  // Voussoirs: blocks around the arch, and jamb stones below it.
  const world = (du: number, dv: number): V3 => [t[0] * du, dv, t[1] * du];
  const depth = 0.32;
  for (let i = 0; i < arch.length - 1; i++) {
    const [u0, v0] = arch[i];
    const [u1, v1] = arch[i + 1];
    const tl = Math.hypot(u1 - u0, v1 - v0);
    // Away from the opening: the curve's tangent turned a quarter to the left.
    const ou = -(v1 - v0) / tl;
    const ov = (u1 - u0) / tl;
    const quad: V2[] = [[u0, v0], [u1, v1], [u1 + ou * depth, v1 + ov * depth], [u0 + ou * depth, v0 + ov * depth]];
    const pts = quad.map(([u, v]) => at(u, sill + spring + v, front + 0.12));
    const back = quad.map(([u, v]) => at(u, sill + spring + v, front - 0.3));
    const uvs = quad.map(([u, v]): V2 => [u, v]);
    b.face(pts, n, uvs);
    const box: [V2, V2, V2, V2] = [[0, 0], [tl, 0], [tl, 0.42], [0, 0.42]];
    b.face([back[0], back[1], pts[1], pts[0]], world(-ou, -ov), box); // soffit
    b.face([pts[3], pts[2], back[2], back[3]], world(ou, ov), box); // outer edge
  }
  for (const side of [-1, 1]) {
    const u = side * (width / 2 + 0.16);
    const [jx, , jz] = at(u, 0, front - 0.05);
    b.box(jx, jz, sill, sill + spring, 0.32, 0.4, Math.atan2(dz, dx));
  }
  // Steps.
  for (let k = 0; k < 3; k++) {
    const r = front + 0.45 + k * 0.38;
    const [sx, , sz] = at(0, 0, r);
    b.box(sx, sz, sill - 1.2, sill - k * 0.27, 0.38, 2.4 + k * 0.3, Math.atan2(dz, dx));
  }
}
