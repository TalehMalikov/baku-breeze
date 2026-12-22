import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { HEAD, J } from './peopleBody';

/*
 * A person knocked down by a car: a skeleton of 14 particles (verlet) held
 * together by distance constraints, with the hips and shoulders as rigid
 * triangles round a spine point, limits on how far the spine, hips, knees and
 * elbows fold, ground contact with friction, and walls; pushes from the ground
 * and walls add no speed, so the body comes to rest. Each frame its joint
 * angles are read off the particles in the form the people's vertex shader
 * poses a body with (peopleShading.ts, the ragdoll pose): the pelvis as the
 * instance's transform, the chest's lean, twist and side bend over it, each
 * leg's flex, spread and twist with the knee's bend, each arm's three shoulder
 * angles with the elbow's, and the head's nod. The same angles, interpolated
 * between hand-made key poses, carry the scripted motions: a stumble, a fall
 * onto the bottom, and getting up.
 */

// Particles.
const HR = 0;
const HL = 1;
const SP = 2; // the spine at the waist
const SR = 3;
const SL = 4;
const HD = 5; // the head's middle
const KR = 6;
const AR = 7; // ankle
const KL = 8;
const AL = 9;
const ER = 10;
const WR = 11; // wrist
const EL = 12;
const WL = 13;
const FP = 14; // a point in front of the pelvis, low, holding the thighs to how far a hip turns
const CP = 15; // and one in front of the chest, holding the chest to how far the spine twists and bends back
const N = 16;

/** Floats per pose in the shader's array (six vec4s). */
export const RAG_FLOATS = 24;
/** What each float is (see peopleShading.ts). */
export const V = {
  thR: 0, thL: 1, knR: 2, knL: 3, abR: 4, abL: 5, twR: 6, twL: 7, ftR: 8, ftL: 9, upR: 10, upL: 11,
  foR: 12, foL: 13, adR: 14, adL: 15, axR: 16, axL: 17, lean: 18, twist: 19, roll: 20, yaw: 21, pitch: 22,
} as const;
export type ValueName = keyof typeof V;

/** Inverse masses: the trunk heavy, hands and feet light. */
const W = Float32Array.from([4, 4, 5, 5, 5, 9, 12, 18, 12, 18, 22, 30, 22, 30, 6, 7]);
/** Contact radii (m at scale 1). */
const RADIUS = Float32Array.from([0.1, 0.1, 0.11, 0.09, 0.09, 0.1, 0.06, 0.06, 0.06, 0.06, 0.05, 0.04, 0.05, 0.04, 0.05, 0.08]);
const GRAVITY = 11;
const FRICTION = 14; // m/s² of sliding and tumbling on the ground
const SUBSTEP = 1 / 120;
const ITERATIONS = 6;
const MAX_STEP = 45 * SUBSTEP; // m per substep

/** A pose: where the pelvis is and how it's turned, and the joint angles. */
export interface Pose {
  pos: Vector3;
  quat: Quaternion;
  v: Float32Array;
}

export function newPose(): Pose {
  return { pos: new Vector3(), quat: new Quaternion(), v: new Float32Array(RAG_FLOATS) };
}

/** Standing as the crowd stands (the shader's standing defaults), for blending to and from. */
export const STANDING: Partial<Record<ValueName, number>> = { upR: 0.04, upL: 0.04, foR: 0.2, foL: 0.2, adR: 0.07, adL: 0.07 };

/** Fills v with the named angles (the rest 0). */
export function values(v: Float32Array, named: Partial<Record<ValueName, number>>): Float32Array {
  v.fill(0);
  for (const [k, x] of Object.entries(named) as [ValueName, number][]) v[V[k]] = x;
  return v;
}

/** Blends a toward b by t into out (angles straight, the pelvis's turn by slerp). */
export function blendPose(a: Pose, b: Pose, t: number, out: Pose): void {
  out.pos.lerpVectors(a.pos, b.pos, t);
  out.quat.slerpQuaternions(a.quat, b.quat, t);
  for (let i = 0; i < RAG_FLOATS; i++) out.v[i] = a.v[i] + (b.v[i] - a.v[i]) * t;
}

/** The instance matrix that poses the body's model with the pelvis at pose.pos (scale s). */
export function poseMatrix(p: Pose, s: number, out: Matrix4): Matrix4 {
  out.makeRotationFromQuaternion(p.quat);
  const e = out.elements;
  // The model's hip joint (0, J.hip, 0) goes to the pelvis point.
  const tx = p.pos.x - e[4] * J.hip * s;
  const ty = p.pos.y - e[5] * J.hip * s;
  const tz = p.pos.z - e[6] * J.hip * s;
  for (let k = 0; k < 3; k++) {
    e[k] *= s;
    e[4 + k] *= s;
    e[8 + k] *= s;
  }
  e[12] = tx;
  e[13] = ty;
  e[14] = tz;
  return out;
}

/** Something the particles bump against (the car that hit them): pushes a point out, in place, and its velocity with it. */
export interface Pusher {
  push(p: Float32Array, prev: Float32Array, i: number, r: number, ground: number, dt: number): void;
}

/** What the ground and walls are. */
export interface RagWorld {
  heightAt(x: number, z: number): number;
  /** Pushes a circle out of walls, in place. */
  resolveCircle(p: { x: number; z: number }, r: number): void;
  /** Whether a point at a car's height is inside something solid. */
  solidAt(x: number, z: number): boolean;
}

const tmpA = new Vector3();
const tmpB = new Vector3();
const tmpC = new Vector3();
const X = new Vector3();
const Y = new Vector3();
const Z = new Vector3();
const Xc = new Vector3();
const Yc = new Vector3();
const Zc = new Vector3();
const m4 = new Matrix4();
const rp = new Matrix4();
const rc = new Matrix4();
const euler = new Euler();
const circle = { x: 0, z: 0 };

export class Ragdoll {
  readonly p = new Float32Array(N * 3);
  readonly prev = new Float32Array(N * 3);
  private readonly rest = new Float32Array(N * 3);
  private cons: number[] = []; // i, j, min, max
  private scale = 1;
  private shoulderX: number = J.shoulderX;
  /** Seconds the body has lain still. */
  still = 0;
  /** The last hinge of each knee and elbow (continuity when the limb is straight). */
  private readonly hinge = new Float32Array(12);
  private accum = 0;

  /**
   * Stands the skeleton where the person stands (model placed by `m`, scale s, shoulders
   * `shoulderX` m out), every particle moving with `vel(i, y)` (y: its height on the body, m).
   */
  init(m: Matrix4, s: number, shoulderX: number, vel: (i: number, h: number, out: Vector3) => void): void {
    this.scale = s;
    this.shoulderX = shoulderX;
    const r = this.rest;
    const set = (i: number, x: number, y: number, z: number) => r.set([x, y, z], i * 3);
    set(HR, J.hipX, J.hip, 0);
    set(HL, -J.hipX, J.hip, 0);
    set(SP, 0, 1.12, 0.01);
    set(SR, shoulderX, J.shoulder, 0);
    set(SL, -shoulderX, J.shoulder, 0);
    set(HD, 0, HEAD.y, -0.01);
    set(KR, J.hipX, J.knee, 0.01);
    set(AR, J.hipX, J.ankle, 0.025);
    set(KL, -J.hipX, J.knee, 0.01);
    set(AL, -J.hipX, J.ankle, 0.025);
    set(ER, shoulderX, J.elbow, 0.02);
    set(WR, shoulderX, J.wrist, 0);
    set(EL, -shoulderX, J.elbow, 0.02);
    set(WL, -shoulderX, J.wrist, 0);
    set(FP, 0, 0.7, -0.35);
    set(CP, 0, 1.25, -0.35);
    for (let i = 0; i < N; i++) {
      tmpA.fromArray(r, i * 3).applyMatrix4(m);
      tmpA.toArray(this.p, i * 3);
      vel(i, r[i * 3 + 1], tmpB);
      // Verlet: the previous position is a step back along the velocity.
      this.prev[i * 3] = tmpA.x - tmpB.x * SUBSTEP;
      this.prev[i * 3 + 1] = tmpA.y - tmpB.y * SUBSTEP;
      this.prev[i * 3 + 2] = tmpA.z - tmpB.z * SUBSTEP;
    }
    // Constraints from the rest lengths (in world meters).
    const c: number[] = [];
    const d = (i: number, j: number) => Math.hypot(this.p[i * 3] - this.p[j * 3], this.p[i * 3 + 1] - this.p[j * 3 + 1], this.p[i * 3 + 2] - this.p[j * 3 + 2]);
    const rigid = (i: number, j: number) => c.push(i, j, d(i, j), d(i, j));
    const range = (i: number, j: number, lo: number, hi: number) => c.push(i, j, d(i, j) * lo, d(i, j) * hi);
    const atLeast = (i: number, j: number, lo: number) => c.push(i, j, lo * s, Infinity);
    const atMost = (i: number, j: number, hi: number) => c.push(i, j, 0, hi * s);
    rigid(HR, HL); rigid(HR, SP); rigid(HL, SP);
    rigid(FP, HR); rigid(FP, HL); rigid(FP, SP);
    rigid(CP, SR); rigid(CP, SL); rigid(CP, SP);
    // The chest bends forward a long way, back and round only a little.
    range(CP, FP, 0.4, 1.12);
    // A thigh swings forward freely, but back only some 20 degrees and out to the side some 65.
    atMost(KR, FP, 0.55); atMost(KL, FP, 0.55);
    rigid(SR, SL); rigid(SR, SP); rigid(SL, SP);
    // The spine bends, but only so far.
    range(HR, SR, 0.78, 1.04); range(HL, SL, 0.78, 1.04); range(HR, SL, 0.84, 1.04); range(HL, SR, 0.84, 1.04);
    range(HD, SR, 0.96, 1.03); range(HD, SL, 0.96, 1.03); range(HD, SP, 0.88, 1.02);
    rigid(HR, KR); rigid(KR, AR); rigid(HL, KL); rigid(KL, AL);
    rigid(SR, ER); rigid(ER, WR); rigid(SL, EL); rigid(EL, WL);
    // Thighs fold only so far toward the belly, knees and elbows fold only so far, limbs don't pass through each other.
    atLeast(SP, KR, 0.4); atLeast(SP, KL, 0.4);
    atLeast(HR, AR, 0.2); atLeast(HL, AL, 0.2);
    atLeast(SR, WR, 0.12); atLeast(SL, WL, 0.12);
    atLeast(KR, KL, 0.13); atLeast(AR, AL, 0.12);
    atLeast(HD, WR, 0.12); atLeast(HD, WL, 0.12);
    this.cons = c;
    this.still = 0;
    this.accum = 0;
    this.hinge.fill(0);
  }

  /** Advances the body by dt (fixed substeps): gravity, constraints, the ground, walls and whatever pushes (the car). */
  step(dt: number, world: RagWorld, pusher: Pusher | null): void {
    this.accum = Math.min(this.accum + dt, 0.05);
    const p = this.p;
    const q = this.prev;
    while (this.accum >= SUBSTEP) {
      this.accum -= SUBSTEP;
      const h = SUBSTEP;
      let moving = 0;
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        let vx = (p[o] - q[o]) * 0.9995;
        let vy = (p[o + 1] - q[o + 1]) * 0.9995;
        let vz = (p[o + 2] - q[o + 2]) * 0.9995;
        // Never faster than anything a car throws (a guard against the solver ever running away).
        const v2 = vx * vx + vy * vy + vz * vz;
        if (v2 > MAX_STEP * MAX_STEP) {
          const k = MAX_STEP / Math.sqrt(v2);
          vx *= k;
          vy *= k;
          vz *= k;
        }
        q[o] = p[o];
        q[o + 1] = p[o + 1];
        q[o + 2] = p[o + 2];
        p[o] += vx;
        p[o + 1] += vy - GRAVITY * h * h;
        p[o + 2] += vz;
        // (The trunk's motion: a limb settling doesn't keep the body from lying still.)
        if (i < 5) moving = Math.max(moving, Math.abs(vx) + Math.abs(vy) + Math.abs(vz));
      }
      // (Knees and elbows aren't held to bending one way here: corrections for that pumped energy into
      // the body, which then never came to rest. Read back as a pose, a limb bent the wrong way shows bent the right way.)
      for (let it = 0; it < ITERATIONS; it++) this.solve();
      for (let i = 0; i < N; i++) this.collide(i, world, pusher, h);
      this.still = moving / h < 0.35 ? this.still + h : 0;
    }
  }

  private solve(): void {
    const c = this.cons;
    const p = this.p;
    for (let k = 0; k < c.length; k += 4) {
      const i = c[k] * 3;
      const j = c[k + 1] * 3;
      const dx = p[j] - p[i];
      const dy = p[j + 1] - p[i + 1];
      const dz = p[j + 2] - p[i + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
      const target = d < c[k + 2] ? c[k + 2] : d > c[k + 3] ? c[k + 3] : d;
      if (target === d) continue;
      const wi = W[c[k]];
      const wj = W[c[k + 1]];
      const f = (d - target) / d / (wi + wj);
      p[i] += dx * f * wi;
      p[i + 1] += dy * f * wi;
      p[i + 2] += dz * f * wi;
      p[j] -= dx * f * wj;
      p[j + 1] -= dy * f * wj;
      p[j + 2] -= dz * f * wj;
    }
  }

  private collide(i: number, world: RagWorld, pusher: Pusher | null, h: number): void {
    const p = this.p;
    const q = this.prev;
    const o = i * 3;
    const r = RADIUS[i] * this.scale;
    const ground = world.heightAt(p[o], p[o + 2]);
    if (pusher) pusher.push(p, q, i, r, ground, h);
    // Walls: pushed out, without gaining speed from it (verlet would turn the push into a velocity).
    circle.x = p[o];
    circle.z = p[o + 2];
    world.resolveCircle(circle, r);
    if (circle.x !== p[o] || circle.z !== p[o + 2]) {
      q[o] += circle.x - p[o];
      q[o + 2] += circle.z - p[o + 2];
      p[o] = circle.x;
      p[o + 2] = circle.z;
    }
    // Low down, solid things in the way stop it (a bench, a post).
    if (p[o + 1] - ground < 1.3 && world.solidAt(p[o], p[o + 2]) && !world.solidAt(q[o], q[o + 2])) {
      p[o] = q[o];
      p[o + 2] = q[o + 2];
    }
    // The ground: it lands, bounces a little and slides to a stop.
    if (p[o + 1] < ground + r) {
      // Its speed before the ground stopped it: falling, it bounces a little; a kerb it slid onto doesn't launch it.
      const vy = p[o + 1] - q[o + 1];
      p[o + 1] = ground + r;
      q[o + 1] = p[o + 1] - (vy < 0 ? -vy * 0.2 : vy);
      const vx = p[o] - q[o];
      const vz = p[o + 2] - q[o + 2];
      const v = Math.hypot(vx, vz);
      if (v > 1e-9) {
        const k = Math.max(0, v - FRICTION * h * h) / v;
        q[o] = p[o] - vx * k;
        q[o + 2] = p[o + 2] - vz * k;
      }
    }
  }

  /** The frame of a body part from its right point a, left point b and a point above c: right, up, back. */
  private frame(a: number, b: number, c: number, x: Vector3, y: Vector3, z: Vector3): void {
    const p = this.p;
    x.set(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]).normalize();
    y.set(p[c * 3] - (p[a * 3] + p[b * 3]) / 2, p[c * 3 + 1] - (p[a * 3 + 1] + p[b * 3 + 1]) / 2, p[c * 3 + 2] - (p[a * 3 + 2] + p[b * 3 + 2]) / 2);
    y.addScaledVector(x, -y.dot(x)).normalize();
    z.crossVectors(x, y);
  }

  /** Reads the pose off the particles (the pelvis and the joint angles). */
  read(out: Pose): void {
    const p = this.p;
    this.frame(HR, HL, SP, X, Y, Z);
    // The chest's up runs from the spine point to between the shoulders.
    Xc.set(p[SR * 3] - p[SL * 3], p[SR * 3 + 1] - p[SL * 3 + 1], p[SR * 3 + 2] - p[SL * 3 + 2]).normalize();
    Yc.set((p[SR * 3] + p[SL * 3]) / 2 - p[SP * 3], (p[SR * 3 + 1] + p[SL * 3 + 1]) / 2 - p[SP * 3 + 1], (p[SR * 3 + 2] + p[SL * 3 + 2]) / 2 - p[SP * 3 + 2]);
    Yc.addScaledVector(Xc, -Yc.dot(Xc)).normalize();
    Zc.crossVectors(Xc, Yc);
    rp.makeBasis(X, Y, Z);
    rc.makeBasis(Xc, Yc, Zc);
    out.quat.setFromRotationMatrix(rp);
    out.pos.set((p[HR * 3] + p[HL * 3]) / 2, (p[HR * 3 + 1] + p[HL * 3 + 1]) / 2, (p[HR * 3 + 2] + p[HL * 3 + 2]) / 2);
    const v = out.v;
    // The chest over the pelvis: Ry(twist) Rz(roll) Rx(-lean).
    m4.copy(rp).transpose().multiply(rc);
    euler.setFromRotationMatrix(m4, 'YZX');
    // (Shown within what a spine does; the skeleton's limits are looser.)
    v[V.twist] = Math.min(Math.max(euler.y, -1), 1);
    v[V.roll] = Math.min(Math.max(euler.z, -0.8), 0.8);
    v[V.lean] = -euler.x;
    rp.transpose(); // world to pelvis
    rc.transpose(); // world to chest
    this.leg(HR, KR, AR, rp, 0, v, V.thR, V.knR, V.abR, V.twR, V.ftR);
    this.leg(HL, KL, AL, rp, 1, v, V.thL, V.knL, V.abL, V.twL, V.ftL);
    this.arm(SR, ER, WR, rc, 2, 1, v, V.upR, V.foR, V.adR, V.axR);
    this.arm(SL, EL, WL, rc, 3, -1, v, V.upL, V.foL, V.adL, V.axL);
    // The head's nod over the chest.
    tmpA.set(p[HD * 3] - (p[SR * 3] + p[SL * 3]) / 2, p[HD * 3 + 1] - (p[SR * 3 + 1] + p[SL * 3 + 1]) / 2, p[HD * 3 + 2] - (p[SR * 3 + 2] + p[SL * 3 + 2]) / 2).applyMatrix4(rc);
    v[V.pitch] = Math.min(Math.max(Math.atan2(-tmpA.z, tmpA.y), -0.8), 1.0);
    v[V.yaw] = Math.min(Math.max(Math.atan2(tmpA.x, tmpA.y) * -0.5, -0.6), 0.6);
  }

  /** A limb's frame (hinge h, along its upper bone u, forward h x u), from the joint points, into m (columns h, -u, -fwd). */
  private limbFrame(a: number, b: number, c: number, to: Matrix4, slot: number, legSign: number): number {
    const p = this.p;
    // Upper and lower bones in the part's own frame.
    tmpA.set(p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]).transformDirection(to);
    tmpB.set(p[c * 3] - p[b * 3], p[c * 3 + 1] - p[b * 3 + 1], p[c * 3 + 2] - p[b * 3 + 2]).transformDirection(to);
    // The hinge: legs fold back (lower x upper), arms forward (upper x lower).
    if (legSign > 0) tmpC.crossVectors(tmpB, tmpA);
    else tmpC.crossVectors(tmpA, tmpB);
    const h = this.hinge;
    const bend = Math.acos(Math.min(Math.max(tmpA.dot(tmpB), -1), 1));
    if (tmpC.lengthSq() > 0.02) {
      tmpC.normalize();
      // A flip against the last hinge is a limb bent the wrong way: keep the hinge (and call it straight).
      if (tmpC.x * h[slot * 3] + tmpC.y * h[slot * 3 + 1] + tmpC.z * h[slot * 3 + 2] < -0.3) tmpC.negate();
    } else {
      tmpC.set(h[slot * 3], h[slot * 3 + 1], h[slot * 3 + 2]);
      if (tmpC.lengthSq() < 0.5) tmpC.set(1, 0, 0);
    }
    // Perpendicular to the upper bone.
    tmpC.addScaledVector(tmpA, -tmpC.dot(tmpA)).normalize();
    h[slot * 3] = tmpC.x;
    h[slot * 3 + 1] = tmpC.y;
    h[slot * 3 + 2] = tmpC.z;
    // fwd = h x u; columns (h, -u, -fwd).
    const fx = tmpC.y * tmpA.z - tmpC.z * tmpA.y;
    const fy = tmpC.z * tmpA.x - tmpC.x * tmpA.z;
    const fz = tmpC.x * tmpA.y - tmpC.y * tmpA.x;
    m4.set(tmpC.x, -tmpA.x, -fx, 0, tmpC.y, -tmpA.y, -fy, 0, tmpC.z, -tmpA.z, -fz, 0, 0, 0, 0, 1);
    return bend;
  }

  private leg(a: number, b: number, c: number, to: Matrix4, slot: number, v: Float32Array, th: number, kn: number, ab: number, tw: number, ft: number): void {
    const bend = this.limbFrame(a, b, c, to, slot, 1);
    // Rx(flex) Rz(spread) Ry(twist).
    euler.setFromRotationMatrix(m4, 'XZY');
    v[th] = euler.x;
    v[ab] = euler.z;
    v[tw] = euler.y;
    v[kn] = -Math.min(bend, 2.6);
    // The foot hangs a little pointed from the shin.
    v[ft] = v[th] + v[kn] - 0.35;
  }

  private arm(a: number, b: number, c: number, to: Matrix4, slot: number, side: number, v: Float32Array, up: number, fo: number, ad: number, ax: number): void {
    const bend = this.limbFrame(a, b, c, to, slot, -1);
    // Ry(add) Rz(abduction) Rx(flex), the shader's order; it mirrors the two for the left arm.
    euler.setFromRotationMatrix(m4, 'YZX');
    v[up] = euler.x;
    v[ad] = euler.z * side;
    v[ax] = euler.y * side;
    v[fo] = Math.min(bend, 2.5);
  }

  /** The pelvis's middle (x, y, z) and how fast the body still moves (m/s, the fastest particle). */
  get pelvis(): Vector3 {
    const p = this.p;
    return tmpA.set((p[HR * 3] + p[HL * 3]) / 2, (p[HR * 3 + 1] + p[HL * 3 + 1]) / 2, (p[HR * 3 + 2] + p[HL * 3 + 2]) / 2);
  }

  /** Whether the body lies face down (its chest's front toward the ground). */
  get faceDown(): boolean {
    this.frame(SR, SL, SP, Xc, Yc, Zc);
    return Zc.y > 0;
  }

  /** The horizontal direction from the pelvis toward the head (face down) or the feet (face up), as a heading. */
  heading(towardHead: boolean): number {
    const p = this.p;
    const px = (p[HR * 3] + p[HL * 3]) / 2;
    const pz = (p[HR * 3 + 2] + p[HL * 3 + 2]) / 2;
    const tx = towardHead ? p[HD * 3] : (p[AR * 3] + p[AL * 3]) / 2;
    const tz = towardHead ? p[HD * 3 + 2] : (p[AR * 3 + 2] + p[AL * 3 + 2]) / 2;
    return Math.atan2(-(tx - px), -(tz - pz));
  }

  /** Whether every particle is a sane number (a guard against a blow-up). */
  get finite(): boolean {
    for (let i = 0; i < this.p.length; i++) if (!Number.isFinite(this.p[i])) return false;
    return true;
  }

  get bodyScale(): number {
    return this.scale;
  }

  get shoulders(): number {
    return this.shoulderX;
  }
}
