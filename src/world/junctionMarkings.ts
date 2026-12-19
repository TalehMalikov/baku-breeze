import type { DrapeBuilder } from './drape';
import { GROUND_KIND } from './groundDetail';
import { ARROW, JUNCTION_KIND } from './junctionPaint';
import { along, KERB_WIDTH, type Arm, type Corner, type Crossing, type JNode, type JunctionLayout } from './junctions';

/**
 * Paints the junctions onto the roads (drawn after them, in the same mesh):
 * plain asphalt over the junction boxes, so the lane markings end where the
 * junction begins; the kerbs rounded off at the corners; zebras with their
 * kerbs lowered and tactile paving at the ends; and at the lights, stop lines
 * and lane arrows.
 */

const ARC_STEP = (12 * Math.PI) / 180;
/** Meters into a through road its side roads' mouths reach: past its kerb and edge line. */
const MOUTH_INSET = 0.62;

type P = [number, number];

const point = (node: JNode, arm: Arm, t: number, offset: number): P => [node.x + arm.dx * t + arm.nx * offset, node.z + arm.dz * t + arm.nz * offset];

function arc(c: Corner, radius: number): P[] {
  const n = Math.max(2, Math.ceil(Math.abs(c.a1 - c.a0) / ARC_STEP));
  const out: P[] = [];
  for (let k = 0; k <= n; k++) {
    const a = c.a0 + ((c.a1 - c.a0) * k) / n;
    out.push([c.cx + Math.cos(a) * radius, c.cz + Math.sin(a) * radius]);
  }
  return out;
}

/** A fan of plain asphalt triangles round `hub`. */
function fan(builder: DrapeBuilder, hub: P, ring: P[]): void {
  builder.setSurface(JUNCTION_KIND.box);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (Math.abs((a[0] - hub[0]) * (b[1] - hub[1]) - (a[1] - hub[1]) * (b[0] - hub[0])) < 1e-4) continue;
    builder.triangle(hub[0], hub[1], a[0], a[1], b[0], b[1]);
  }
}

/** A quad in a marking's frame: middle (x, z), unit along-direction (dx, dz), u across (right of it) and v along. */
function quad(builder: DrapeBuilder, x: number, z: number, dx: number, dz: number, u0: number, u1: number, v0: number, v1: number): void {
  const nx = -dz;
  const nz = dx;
  const c = (u: number, v: number): P => [x + nx * u + dx * v, z + nz * u + dz * v];
  const [a, b, cc, d] = [c(u0, v0), c(u1, v0), c(u1, v1), c(u0, v1)];
  builder.roadTriangle(a[0], a[1], b[0], b[1], cc[0], cc[1], [u0, v0, u1, v0, u1, v1]);
  builder.roadTriangle(a[0], a[1], cc[0], cc[1], d[0], d[1], [u0, v0, u1, v1, u0, v1]);
}

/** The whole junction box: every arm out to its edge, the corners rounded. */
function fullBox(builder: DrapeBuilder, node: JNode): void {
  const ring: P[] = [];
  const m = node.arms.length;
  for (let i = 0; i < m; i++) {
    const a = node.arms[i];
    ring.push(point(node, a, a.edge, a.center - a.half + KERB_WIDTH), point(node, a, a.edge, a.center + a.half - KERB_WIDTH));
    const corner = node.corners.find((c) => c.armA === a);
    if (!corner) continue;
    if (corner.tA < a.edge - 0.05) ring.push(point(node, a, corner.tA, a.center + a.half - KERB_WIDTH));
    ring.push(...arc(corner, corner.r + KERB_WIDTH));
    const b = node.arms[(i + 1) % m];
    if (corner.tB < b.edge - 0.05) ring.push(point(node, b, corner.tB, b.center - b.half + KERB_WIDTH));
  }
  fan(builder, [node.x, node.z], ring);
}

/** A side road's mouth onto a through road: the side road out to its edge, the corners, and the through road's kerb and edge line across it. */
function mouth(builder: DrapeBuilder, node: JNode, i: number): void {
  const m = node.arms.length;
  const b = node.arms[i];
  const prev = node.arms[(i + m - 1) % m];
  const next = node.arms[(i + 1) % m];
  const before = node.corners.find((c) => c.armB === b);
  const after = node.corners.find((c) => c.armA === b);
  const ring: P[] = [];
  if (before) {
    ring.push(point(node, prev, before.tA, prev.center + prev.half - MOUTH_INSET));
    ring.push(...arc(before, before.r + KERB_WIDTH));
  } else ring.push(point(node, b, Math.min(b.edge, prev.half), b.center - b.half + KERB_WIDTH));
  ring.push(point(node, b, b.edge, b.center - b.half + KERB_WIDTH), point(node, b, b.edge, b.center + b.half - KERB_WIDTH));
  if (after) {
    ring.push(...arc(after, after.r + KERB_WIDTH));
    ring.push(point(node, next, after.tB, next.center - next.half + MOUTH_INSET));
  } else ring.push(point(node, b, Math.min(b.edge, next.half), b.center + b.half - KERB_WIDTH));
  let hx = 0;
  let hz = 0;
  for (const p of ring) {
    hx += p[0];
    hz += p[1];
  }
  fan(builder, [hx / ring.length, hz / ring.length], ring);
}

/**
 * The road running straight through, drawn again across the junction with its
 * own lanes and lines, over the side road that crosses it (whichever of the two
 * was drawn last): its markings carry on past the mouths, which then open its
 * kerb and edge line.
 */
function throughRoad(builder: DrapeBuilder, node: JNode): void {
  for (const arm of node.through!) {
    const sign = arm.forward ? 1 : -1;
    // Out past the side roads' far kerbs.
    let reach = arm.edge;
    for (const b of node.arms) {
      if (node.through!.includes(b)) continue;
      const sin = Math.abs(arm.dx * b.dz - arm.dz * b.dx);
      reach = Math.max(reach, (b.half + Math.abs(b.center)) / Math.max(sin, 0.3) + 0.5);
    }
    reach = Math.min(reach, arm.length);
    // roads.ts: along the stored order, across -1..1 with +1 on its right.
    builder.setSurface(GROUND_KIND.asphalt + (arm.flow !== 0 ? 0.25 : 0), arm.half);
    const stops = [0];
    for (let i = 1; i < arm.cum.length && arm.cum[i] < reach; i++) stops.push(arm.cum[i]);
    stops.push(reach);
    let prev: P[] | null = null;
    let prevT = 0;
    for (const t of stops) {
      const [x, z, dx, dz] = along(arm.pts, arm.cum, t);
      const nx = -dz;
      const nz = dx;
      const l: P = [x + nx * (arm.center - arm.half), z + nz * (arm.center - arm.half)];
      const r: P = [x + nx * (arm.center + arm.half), z + nz * (arm.center + arm.half)];
      if (prev) {
        const a0 = arm.along0 + sign * prevT;
        const a1 = arm.along0 + sign * t;
        builder.roadTriangle(prev[0][0], prev[0][1], prev[1][0], prev[1][1], r[0], r[1], [a0, -sign, a0, sign, a1, sign]);
        builder.roadTriangle(prev[0][0], prev[0][1], r[0], r[1], l[0], l[1], [a0, -sign, a1, sign, a1, -sign]);
      }
      prev = [l, r];
      prevT = t;
    }
  }
}

/** The road drawn again over the footpath's paving where it crosses: zebras are painted, the rest is plain road. */
function patch(builder: DrapeBuilder, c: Crossing): void {
  const p = c.patch!;
  const x = p.x + -p.dz * c.center;
  const z = p.z + p.dx * c.center;
  builder.setSurface(GROUND_KIND.asphalt + (c.oneway ? 0.25 : 0), c.half);
  // roads.ts: along the stored order, across -1..1 with +1 on its right.
  const a0 = p.along - p.reach;
  const a1 = p.along + p.reach;
  const nx = -p.dz;
  const nz = p.dx;
  const pt = (u: number, v: number): P => [x + nx * u * c.half + p.dx * v, z + nz * u * c.half + p.dz * v];
  const [a, b, cc, d] = [pt(-1, -p.reach), pt(1, -p.reach), pt(1, p.reach), pt(-1, p.reach)];
  builder.roadTriangle(a[0], a[1], b[0], b[1], cc[0], cc[1], [a0, -1, a0, 1, a1, 1]);
  builder.roadTriangle(a[0], a[1], cc[0], cc[1], d[0], d[1], [a0, -1, a1, 1, a1, -1]);
}

/** The kerb stones round a corner. */
function kerb(builder: DrapeBuilder, c: Corner): void {
  const inner = arc(c, c.r);
  const outer = arc(c, c.r + KERB_WIDTH);
  builder.setSurface(JUNCTION_KIND.kerb);
  for (let k = 0; k + 1 < inner.length; k++) {
    builder.triangle(inner[k][0], inner[k][1], outer[k][0], outer[k][1], outer[k + 1][0], outer[k + 1][1]);
    builder.triangle(inner[k][0], inner[k][1], outer[k + 1][0], outer[k + 1][1], inner[k + 1][0], inner[k + 1][1]);
  }
}

function zebra(builder: DrapeBuilder, c: Crossing): void {
  const x = c.x + c.nx * c.center;
  const z = c.z + c.nz * c.center;
  builder.setSurface(c.width > 1.75 ? JUNCTION_KIND.zebra : JUNCTION_KIND.zebraNarrow, c.half);
  quad(builder, x, z, c.dx, c.dz, -c.half, c.half, -c.width - 0.15, c.width + 0.15);
  if (!c.tactile) return;
  builder.setSurface(JUNCTION_KIND.tactile);
  quad(builder, x, z, c.dx, c.dz, c.half, c.half + 0.9, -c.width + 0.35, c.width - 0.35);
  quad(builder, x, z, c.dx, c.dz, -c.half - 0.9, -c.half, -c.width + 0.35, c.width - 0.35);
}

/** The point, direction and right on an arm `t` meters out. */
function on(arm: Arm, t: number): { x: number; z: number; dx: number; dz: number } {
  const [x, z, dx, dz] = along(arm.pts, arm.cum, t);
  return { x, z, dx, dz };
}

/** Where a lane coming in on an arm can go from the junction: straight on, left, right. */
function turns(arm: Arm): { straight: boolean; left: boolean; right: boolean } {
  const fx = -arm.dx;
  const fz = -arm.dz;
  const out = { straight: false, left: false, right: false };
  const look = (from: Arm, node: JNode, hops: number) => {
    for (const b of node.arms) {
      if (b === from || b.lanesOut === 0) continue;
      // An arm into the same cluster's next junction: see where that one goes.
      if (hops > 0 && b.far && b.far.cluster === node.cluster && b.far !== arm.node) {
        const back = b.far.arms.find((x) => x.far === node && x.road === b.road);
        const dot = fx * b.dx + fz * b.dz;
        if (dot > 0.8 && back) {
          look(back, b.far, hops - 1);
          continue;
        }
      }
      const dot = fx * b.dx + fz * b.dz;
      const cross = fx * b.dz - fz * b.dx;
      if (dot > Math.cos((35 * Math.PI) / 180)) out.straight = true;
      else if (dot > -0.85) {
        if (cross < 0) out.left = true;
        else out.right = true;
      }
    }
  };
  look(arm, arm.node, 1);
  return out;
}

/** Stop line and lane arrows on an arm coming in to the lights. */
function approach(builder: DrapeBuilder, arm: Arm): void {
  const s = on(arm, arm.stop);
  // The lanes coming in: the right half of a two-way road (seen coming in), all of a one-way one.
  const lo = arm.flow === -1 ? arm.center - arm.half : arm.center - arm.half;
  const hi = arm.flow === -1 ? arm.center + arm.half : arm.center;
  builder.setSurface(JUNCTION_KIND.stop);
  // Seen in the arm's own direction (away from the junction): u right of it.
  quad(builder, s.x, s.z, s.dx, s.dz, lo + 0.35, hi - (arm.flow === -1 ? 0.35 : 0.12), -0.45, 0.45);
  const n = arm.lanesIn;
  if (n < 2 || arm.stop + 10 > arm.length) return;
  const t = turns(arm);
  const laneW = (hi - lo) / n;
  const p = on(arm, arm.stop + 2);
  for (let k = 0; k < n; k++) {
    // k = 0 is the driver's leftmost lane: nearest the middle (u = hi).
    const u = hi - (k + 0.5) * laneW;
    let shape: number = ARROW.straight;
    if (k === 0 && t.left) shape = t.straight && n === 2 ? ARROW.straightLeft : t.straight ? ARROW.straightLeft : ARROW.left;
    else if (k === n - 1 && t.right) shape = t.straight ? ARROW.straightRight : ARROW.right;
    else if (!t.straight) shape = k < n / 2 && t.left ? ARROW.left : t.right ? ARROW.right : ARROW.left;
    if (k > 0 && k < n - 1 && t.straight) shape = ARROW.straight;
    builder.setSurface(JUNCTION_KIND.arrow + shape);
    // The arrow points at the junction: its head (v = 0) nearest it, so v runs out along the arm.
    // Its frame turned round (u to the left of the arm = right of the driver).
    quadArrow(builder, p.x + -p.dz * u, p.z + p.dx * u, p.dx, p.dz);
  }
}

/** An arrow 2 m wide and 5 m long whose head is at (x, z), pointing back along (dx, dz). */
function quadArrow(builder: DrapeBuilder, x: number, z: number, dx: number, dz: number): void {
  // Driver's frame: forward f = -d, right = right of f.
  const fx = -dx;
  const fz = -dz;
  const rx = -fz;
  const rz = fx;
  const c = (u: number, v: number): P => [x + rx * u - fx * v, z + rz * u - fz * v];
  const [a, b, cc, d] = [c(-1, 0), c(1, 0), c(1, 5), c(-1, 5)];
  builder.roadTriangle(a[0], a[1], b[0], b[1], cc[0], cc[1], [-1, 0, 1, 0, 1, 5]);
  builder.roadTriangle(a[0], a[1], cc[0], cc[1], d[0], d[1], [-1, 0, 1, 5, -1, 5]);
}

/** Stop lines both ways before a crossing with lights of its own. */
function midBlockStops(builder: DrapeBuilder, c: Crossing): void {
  builder.setSurface(JUNCTION_KIND.stop);
  const x = c.x + c.nx * c.center;
  const z = c.z + c.nz * c.center;
  const back = c.width + 1.6;
  // Traffic along the stored order keeps to the right half (u > 0); against it, the left.
  if (c.oneway >= 0) quad(builder, x - c.dx * back, z - c.dz * back, c.dx, c.dz, c.oneway ? -c.half + 0.35 : 0.12, c.half - 0.35, -0.45, 0.45);
  if (c.oneway <= 0) quad(builder, x + c.dx * back, z + c.dz * back, c.dx, c.dz, -c.half + 0.35, c.oneway ? c.half - 0.35 : -0.12, -0.45, 0.45);
}

export interface PaintOptions {
  /** Phones: the zebras and the lights' stop lines only. */
  light: boolean;
}

export function paintJunctions(builder: DrapeBuilder, layout: JunctionLayout, options: PaintOptions): void {
  if (!options.light) {
    for (const c of layout.crossings) if (c.patch) patch(builder, c);
    for (const node of layout.nodes) {
      // Plain residential crossroads have no markings to end; still round their corners.
      const marked = node.arms.some((a) => a.half >= 3);
      if (node.cluster.signalled || !node.through) {
        if (marked || node.corners.length) fullBox(builder, node);
      } else {
        if (marked) throughRoad(builder, node);
        node.arms.forEach((arm, i) => {
          if (!node.through!.includes(arm)) mouth(builder, node, i);
        });
      }
    }
    for (const node of layout.nodes) for (const c of node.corners) kerb(builder, c);
  }
  for (const c of layout.crossings) if (c.kind) zebra(builder, c);
  for (const c of layout.crossings) if (c.midBlock) midBlockStops(builder, c);
  for (const node of layout.nodes) {
    if (!node.cluster.signalled) continue;
    for (const arm of node.arms) if (arm.entry && arm.stop >= 0 && arm.lanesIn > 0) (options.light ? stopOnly : approach)(builder, arm);
  }
}

function stopOnly(builder: DrapeBuilder, arm: Arm): void {
  const s = on(arm, arm.stop);
  const lo = arm.center - arm.half;
  const hi = arm.flow === -1 ? arm.center + arm.half : arm.center;
  builder.setSurface(JUNCTION_KIND.stop);
  quad(builder, s.x, s.z, s.dx, s.dz, lo + 0.35, hi - 0.12, -0.45, 0.45);
}
