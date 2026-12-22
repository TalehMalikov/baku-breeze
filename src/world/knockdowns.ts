import { Matrix4, Quaternion, Vector3, type Frustum, type Sphere } from 'three';
import { J, POSE } from './peopleBody';
import { ragUniform, RAG_SLOTS } from './peopleShading';
import { blendPose, newPose, poseMatrix, Ragdoll, STANDING, V, values, type Pose, type Pusher, type RagWorld, type ValueName } from './ragdoll';
import type { Bodies } from './crash/bodies';
import type { Obstacles } from './obstacles';
import type { Crowd, Looks } from './pedestrians';

/** What hits people: the player's car or bike (player/vehicle.ts fits it). */
export interface Striker {
  readonly position: Vector3;
  readonly heading: number;
  readonly speed: number;
  readonly vx: number;
  readonly vz: number;
  readonly forwardX: number;
  readonly forwardZ: number;
  readonly spec: { readonly capsule: readonly [number, number]; readonly mass: number };
  applyImpulse(jx: number, jz: number, px: number, pz: number): void;
}

const NUDGE = 1.0; // m/s: slower than this a person is only moved aside
const STUMBLE = 3.0; // under this they stumble back a step or two
const SIT_DOWN = 5.5; // under this, facing the car, they fall onto their bottom; faster, they're thrown
const PERSON_RADIUS = 0.28;
const PERSON_MASS = 70;
const WALK_BACK = 1.45; // m/s back to where they were going, briskly
const LIE = [2.2, 3.6]; // seconds lying still before getting up
const FLY_MAX = 8; // seconds before a body still moving gets up anyway
/** Meters within which people see it happen, and seconds they mind it: someone knocked over, someone killed. */
const NOTICE = [15, 24];
const MIND = [5, 14];
const UP = new Vector3(0, 1, 0);
/** m/s (about 20 km/h) from which being hit by a car kills. */
export const DEADLY = 5.5;
const LIFT = 2.5; // m/s: the most a body is lifted by the car's hood and windscreen moving under it

/** A key pose of a scripted motion, reached this many seconds after the one before. */
interface Key {
  pose: Pose;
  seconds: number;
}

/** What someone knocked down is doing: nothing (back where they belong), flying (the ragdoll), a scripted motion (stumbling, sitting down, getting up), walking back. */
const Phase = { Off: 0, Fly: 1, Keys: 2, Walk: 3 } as const;
const PHASES = ['off', 'fly', 'keys', 'walk'];

interface Slot {
  phase: number;
  /** 0 a walker (key = their index), 1 someone staying at a spot (key = the seat), 2 someone killed. */
  kind: number;
  key: number;
  rag: Ragdoll;
  t: number;
  lie: number;
  keys: Key[];
  nkeys: number;
  ki: number;
  /** After the keys: lie this long first (the sit-down fall), then get up. */
  getUp: boolean;
  pose: Pose;
  scale: number;
  heading: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  walk: number;
  clock: number;
  matrix: Matrix4;
  /** Killed: once they lie still they stay there (crash/bodies.ts). */
  dies: boolean;
  /** How fast they were hit (m/s), which way (x, z), and where (then where they came down). */
  hit: number;
  hx: number;
  hz: number;
  x0: number;
  z0: number;
  /** Whether they've come down to the ground yet. */
  landed: boolean;
  /** Drawn this frame: the pose's values go to the shader. */
  posed: boolean;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const tmp = new Vector3();
const q1 = new Quaternion();
const q2 = new Quaternion();
const AXIS_X = new Vector3(1, 0, 0);

/** Key poses (joint angles; the pelvis set where used). */
const SIT: Partial<Record<ValueName, number>> = { thR: 1.45, thL: 1.4, knR: -0.35, knL: -0.5, ftR: 0.6, ftL: 0.5, lean: -0.35, upR: -0.55, upL: -0.5, foR: 0.15, foL: 0.15, adR: 0.25, adL: 0.25, pitch: 0.15 };
const ALL_FOURS: Partial<Record<ValueName, number>> = { thR: 1.5, thL: 1.62, knR: -1.55, knL: -1.6, ftR: -1.2, ftL: -1.2, lean: -0.3, upR: 1.27, upL: 1.27, foR: 0.1, foL: 0.1, adR: 0.1, adL: 0.1, pitch: -0.5 };
const CROUCH: Partial<Record<ValueName, number>> = { thR: 1.35, thL: 1.2, knR: -1.95, knL: -1.75, ftR: 0, ftL: 0, lean: 0.6, upR: 0.5, upL: 0.35, foR: 0.6, foL: 0.5, adR: 0.15, adL: 0.15, pitch: -0.25 };
const HALF_UP: Partial<Record<ValueName, number>> = { thR: 0.55, thL: 0.4, knR: -0.8, knL: -0.6, ftR: 0, ftL: 0, lean: 0.35, upR: 0.25, upL: 0.2, foR: 0.4, foL: 0.35, adR: 0.1, adL: 0.1 };

/**
 * People knocked down by the player's car or bike, GTA-style: thrown with the
 * car's speed, tumbling, landing and sliding to rest on the ground (a ragdoll,
 * ragdoll.ts), lying a few seconds, then getting up, from their back by sitting
 * up and from their front onto all fours, and walking back to where they were
 * going. Slower knocks make them stumble back a step, or sit down hard on the
 * pavement. Hit by a car at more than about 20 km/h they die: the same throw, but
 * they stay where they come to rest (crash/bodies.ts). A few at a time (RAG_SLOTS): they're drawn in
 * the crowd with the ragdoll pose, their joint angles in a small texture, so
 * nothing is built or compiled when it happens, and nothing runs when nobody's
 * down.
 */
export class Knockdowns {
  private readonly slots: Slot[] = [];
  /** A copy of each knocked person's looks (in their slot). */
  readonly looks: Looks;
  /** For each walker, their slot, or -1. */
  readonly mover: Int8Array;
  private striker: Striker | null = null;
  /** The striker's capsule this frame: its axis a-b, radius, and the tops of its hood and roof. */
  private ax = 0;
  private az = 0;
  private bx = 0;
  private bz = 0;
  private reach = 0;
  private hood = 0.95;
  private roof = 1.45;
  /** The body as a box: its middle, forward, half length and half width. */
  private cx = 0;
  private cz = 0;
  private fx = 0;
  private fz = 0;
  private len = 0;
  private wide = 0;
  private svx = 0;
  private svz = 0;
  active = 0;
  /** The last time someone was hit: where, a running count, and seconds since. */
  alarmX = 0;
  alarmZ = 0;
  alarmId = 0;
  alarmAge = Infinity;
  /** How far people mind the last one, and for how many seconds. */
  alarmReach = NOTICE[0];
  alarmFor = MIND[0];
  /** Walkers killed (until their party starts over somewhere else), seats whose people were, and how many there have been. */
  readonly dead: Uint8Array;
  readonly deadSeats = new Set<number>();
  deaths = 0;
  /** Someone fatally hit: where and how fast (m/s), the way they're thrown; the same as they land; where they come to rest, and where they landed. */
  onKill: ((x: number, z: number, speed: number, dx: number, dz: number) => void) | null = null;
  onLand: ((x: number, z: number, speed: number, dx: number, dz: number) => void) | null = null;
  onRest: ((x: number, z: number, fromX: number, fromZ: number) => void) | null = null;
  /** Called on a hit (for the sound): how hard (m/s) and where. */
  onHit: ((speed: number, x: number, z: number) => void) | null = null;
  private readonly pusher: Pusher;
  /** What the bodies land on and bump into: the ground, and the walls and solid things (set once collisions are up). */
  obstacles: Obstacles | null = null;
  private readonly world: RagWorld;

  constructor(
    looks: Looks,
    /** Those who didn't get up again. */
    readonly bodies: Bodies,
    movers: number, heightAt: (x: number, z: number) => number) {
    this.looks = looks;
    this.world = {
      heightAt,
      resolveCircle: (p, r) => this.obstacles?.walls.resolveCircle(p, r),
      solidAt: (x, z) => this.obstacles?.grid.solidAt(x, z) ?? false,
    };
    this.mover = new Int8Array(movers).fill(-1);
    this.dead = new Uint8Array(movers);
    for (let s = 0; s < RAG_SLOTS; s++) {
      this.slots.push({
        phase: Phase.Off, kind: 0, key: -1, rag: new Ragdoll(), t: 0, lie: 0, keys: Array.from({ length: 6 }, () => ({ pose: newPose(), seconds: 0 })), nkeys: 0, ki: 0, getUp: false,
        pose: newPose(), scale: 1, heading: 0, x: 0, z: 0, tx: 0, tz: 0, walk: 0, clock: 0, matrix: new Matrix4(), posed: false,
        dies: false, hit: 0, hx: 0, hz: 0, x0: 0, z0: 0, landed: false,
      });
    }
    this.pusher = { push: (p, q, i, r, ground, h) => this.push(p, q, i, r, ground, h) };
  }

  /** The vehicle the player drives, or null on foot or flying. */
  setStriker(v: Striker | null): void {
    this.striker = v;
  }

  /** Each frame, once the player has moved: where the striker is, and everyone down moves on. */
  begin(dt: number): void {
    this.alarmAge += dt;
    const v = this.striker;
    if (v) this.capsule(v);
    this.update(dt);
  }

  private capsule(v: Striker): void {
    const [half, r] = v.spec.capsule;
    this.ax = v.position.x + v.forwardX * half;
    this.az = v.position.z + v.forwardZ * half;
    this.bx = v.position.x - v.forwardX * half;
    this.bz = v.position.z - v.forwardZ * half;
    this.reach = r;
    const bike = v.spec.mass < 400;
    this.hood = bike ? 0.9 : 0.95;
    this.roof = bike ? 1.3 : 1.45;
    this.cx = v.position.x;
    this.cz = v.position.z;
    this.fx = v.forwardX;
    this.fz = v.forwardZ;
    this.len = half + r * (bike ? 0.6 : 0.95);
    this.wide = bike ? 0.35 : r;
    this.svx = v.vx;
    this.svz = v.vz;
  }

  /** Whether the striker is near enough to (x, z) to test (a cheap first check). */
  near(x: number, z: number): boolean {
    const v = this.striker;
    if (!v) return false;
    const dx = x - v.position.x;
    const dz = z - v.position.z;
    return dx * dx + dz * dz < 16;
  }

  /** The slot holding someone staying at seat `key`, or -1. */
  stayer(key: number): number {
    if (!this.active) return -1;
    for (let s = 0; s < RAG_SLOTS; s++) if (this.slots[s].phase !== Phase.Off && this.slots[s].kind === 1 && this.slots[s].key === key) return s;
    return -1;
  }

  /**
   * Whether the striker touches the person at (x, z) (`pos`, written back if they're only moved aside):
   * 0 not, 1 moved aside, 2 knocked down (they're in a slot now, drawn from here until they've walked back).
   */
  test(kind: number, key: number, looks: Looks, i: number, pos: { x: number; z: number }, heading: number, y: number, movable = true): number {
    const v = this.striker;
    if (!v) return 0;
    const ex = this.bx - this.ax;
    const ez = this.bz - this.az;
    let t = ((pos.x - this.ax) * ex + (pos.z - this.az) * ez) / (ex * ex + ez * ez);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = this.ax + ex * t;
    const cz = this.az + ez * t;
    let nx = pos.x - cx;
    let nz = pos.z - cz;
    const d = Math.hypot(nx, nz);
    const R = this.reach + PERSON_RADIUS;
    if (d >= R) return 0;
    if (d > 1e-4) {
      nx /= d;
      nz /= d;
    } else {
      nx = v.forwardX;
      nz = v.forwardZ;
    }
    // How fast the car comes at them where it touches (its spin left out).
    let closing = this.svx * nx + this.svz * nz;
    // Someone who can't be moved aside (standing at their spot) steps back out of the way.
    if (!movable && closing < NUDGE) closing = NUDGE + 0.2;
    if (closing < NUDGE) {
      pos.x = cx + nx * R;
      pos.z = cz + nz * R;
      return 1;
    }
    const s = this.free();
    if (s < 0) {
      pos.x = cx + nx * R;
      pos.z = cz + nz * R;
      return 1;
    }
    const slot = this.slots[s];
    const scale = looks.scale[i];
    this.looks.copy(looks, i, s);
    slot.kind = kind;
    slot.key = key;
    slot.scale = scale;
    slot.heading = heading;
    slot.x = pos.x;
    slot.z = pos.z;
    slot.clock = 0;
    slot.t = 0;
    slot.walk = 0;
    if (kind === 0) this.mover[key] = s;
    this.active++;
    // The car feels it a little (much more on a bike).
    const m = PERSON_MASS * scale * scale;
    const mc = v.spec.mass;
    const share = mc / (mc + m);
    const speed = Math.hypot(this.svx, this.svz);
    const fx = -Math.sin(heading);
    const fz = -Math.cos(heading);
    if (closing < STUMBLE) this.stumble(slot, pos.x, pos.z, y, nx, nz, closing, fx * nx + fz * nz);
    else if (closing < SIT_DOWN && fx * nx + fz * nz < -0.3) this.sitDown(slot, pos.x, pos.z, y, nx, nz);
    else this.throw(slot, pos.x, pos.z, y, heading, nx, nz, speed * share);
    const j = m * closing * share * (closing < SIT_DOWN ? 0.6 : 1.05);
    v.applyImpulse(-nx * j, -nz * j, pos.x, pos.z);
    this.alarmX = pos.x;
    this.alarmZ = pos.z;
    slot.dies = slot.phase === Phase.Fly && closing >= DEADLY && v.spec.mass > 400;
    this.alarmReach = NOTICE[slot.dies ? 1 : 0];
    this.alarmFor = MIND[slot.dies ? 1 : 0];
    if (slot.dies) {
      slot.hit = closing;
      slot.hx = this.svx / (speed || 1);
      slot.hz = this.svz / (speed || 1);
      slot.x0 = pos.x;
      slot.z0 = pos.z;
      slot.landed = false;
      slot.lie = 0.5;
      this.deaths++;
      if (kind === 0) {
        this.dead[key] = 1;
        this.mover[key] = -1;
      } else this.deadSeats.add(key);
      slot.kind = 2; // nobody's to hand back
      this.onKill?.(pos.x, pos.z, closing, slot.hx, slot.hz);
    }
    this.alarmId++;
    this.alarmAge = 0;
    this.onHit?.(closing, pos.x, pos.z);
    return 2;
  }

  /** Thrown by the car: every particle given the car's velocity, the legs swept faster than the head, and a lift. */
  private throw(slot: Slot, x: number, z: number, y: number, heading: number, nx: number, nz: number, speed: number): void {
    const s = slot.scale;
    q1.setFromAxisAngle(UP, heading);
    slot.matrix.compose(tmp.set(x, y, z), q1, tmp2.setScalar(s));
    const len = Math.hypot(this.svx, this.svz) || 1;
    const dx = this.svx / len;
    const dz = this.svz / len;
    // Across the car's path, the way it was knocked (a sideways part, so a glancing blow sends them off to the side).
    const side = dx * -nz + dz * nx;
    const lx = -dz * Math.sign(side || 1);
    const lz = dx * Math.sign(side || 1);
    const spin = (Math.random() - 0.5) * 0.25 * speed;
    const lift = 0.9 + 0.13 * speed;
    slot.rag.init(slot.matrix, s, J.shoulderX * s, (i, h, out) => {
      const k = h / 1.7;
      const along = speed * (1.0 - 0.3 * k);
      const across = Math.abs(side) * speed * 0.35 + (i === 3 || i === 10 || i === 11 ? spin : i === 4 || i === 12 || i === 13 ? -spin : 0);
      out.set(dx * along + lx * across, lift * (0.45 + 0.55 * k), dz * along + lz * across);
    });
    slot.phase = Phase.Fly;
    slot.lie = LIE[0] + Math.random() * (LIE[1] - LIE[0]);
  }

  /** A slow knock: a step or two back (or forward), arms out, and on. */
  private stumble(slot: Slot, x: number, z: number, y: number, nx: number, nz: number, closing: number, facing: number): void {
    const sg = facing < 0 ? -1 : 1;
    const go = 0.35 + closing * 0.25;
    this.keyStart(slot, x, z, y);
    this.key(slot, 0.28, x + nx * go * 0.4, z + nz * go * 0.4, 0.88, slot.heading, { thR: 0.4 * sg, thL: -0.15 * sg, knR: -0.55, knL: -0.1, ftR: 0, ftL: 0, lean: 0.22 * -sg, upR: 0.5, upL: 0.45, adR: 0.9, adL: 0.85, foR: 0.8, foL: 0.7, pitch: 0.1 });
    this.key(slot, 0.32, x + nx * go * 0.85, z + nz * go * 0.85, 0.89, slot.heading, { thR: -0.1 * sg, thL: 0.35 * sg, knR: -0.1, knL: -0.45, ftR: 0, ftL: 0, lean: 0.1 * -sg, upR: 0.3, upL: 0.3, adR: 0.5, adL: 0.55, foR: 0.5, foL: 0.5 });
    this.key(slot, 0.4, x + nx * go, z + nz * go, J.hip, slot.heading, STANDING);
    slot.getUp = false;
  }

  /** Knocked back onto their bottom: a stagger, sitting down hard, a moment there, then up. */
  private sitDown(slot: Slot, x: number, z: number, y: number, nx: number, nz: number): void {
    this.keyStart(slot, x, z, y);
    this.key(slot, 0.22, x + nx * 0.5, z + nz * 0.5, 0.72, slot.heading, { thR: 0.8, thL: 0.7, knR: -1.0, knL: -0.9, ftR: 0, ftL: 0, lean: 0.25, upR: 0.9, upL: 0.85, adR: 0.7, adL: 0.7, foR: 0.6, foL: 0.6 });
    this.key(slot, 0.26, x + nx * 1.05, z + nz * 1.05, 0.1, slot.heading, SIT);
    slot.getUp = true;
    slot.lie = 1.2 + Math.random() * 0.8;
  }

  /** The scripted motion starts from how they stand now. */
  private keyStart(slot: Slot, x: number, z: number, y: number): void {
    const k = slot.keys[0];
    k.pose.pos.set(x, y + J.hip * slot.scale, z);
    k.pose.quat.setFromAxisAngle(UP, slot.heading);
    values(k.pose.v, STANDING);
    k.seconds = 0;
    slot.nkeys = 1;
    slot.ki = 0;
    slot.t = 0;
    slot.phase = Phase.Keys;
  }

  /** Adds a key pose reached `seconds` after the last: the pelvis `h` model meters over the ground at (x, z), turned to `heading` (and pitched by `pitch`). */
  private key(slot: Slot, seconds: number, x: number, z: number, h: number, heading: number, named: Partial<Record<ValueName, number>>, pitch = 0): void {
    const k = slot.keys[slot.nkeys++];
    k.seconds = seconds;
    k.pose.pos.set(x, this.world.heightAt(x, z) + h * slot.scale, z);
    k.pose.quat.setFromAxisAngle(UP, heading);
    if (pitch) k.pose.quat.multiply(q2.setFromAxisAngle(AXIS_X, pitch));
    values(k.pose.v, named);
  }

  /** Off the ground: from how they lie, up (from the back by sitting up, from the front onto all fours). */
  private getUp(slot: Slot): void {
    const rag = slot.rag;
    const k0 = slot.keys[0];
    rag.read(k0.pose);
    k0.seconds = 0;
    slot.nkeys = 1;
    slot.ki = 0;
    slot.t = 0;
    const down = rag.faceDown;
    const p = k0.pose.pos;
    const h = rag.heading(down);
    const fx = -Math.sin(h);
    const fz = -Math.cos(h);
    if (down) {
      this.key(slot, 0.85, p.x, p.z, 0.47, h, ALL_FOURS, -Math.PI / 2);
      this.key(slot, 0.6, p.x - fx * 0.35, p.z - fz * 0.35, 0.52, h, CROUCH);
    } else {
      this.key(slot, 0.9, p.x, p.z, 0.1, h, SIT);
      this.key(slot, 0.7, p.x + fx * 0.35, p.z + fz * 0.35, 0.52, h, CROUCH);
    }
    const c = slot.keys[slot.nkeys - 1].pose.pos;
    this.key(slot, 0.35, c.x, c.z, 0.75, h, HALF_UP);
    this.key(slot, 0.35, c.x, c.z, J.hip, h, STANDING);
    slot.heading = h;
    slot.phase = Phase.Keys;
    slot.getUp = false;
  }

  /** Sitting after the fall: up from there. */
  private upFromSitting(slot: Slot): void {
    const last = slot.keys[slot.nkeys - 1].pose;
    const k0 = slot.keys[0];
    k0.pose.pos.copy(last.pos);
    k0.pose.quat.copy(last.quat);
    k0.pose.v.set(last.v);
    k0.seconds = 0;
    slot.nkeys = 1;
    slot.ki = 0;
    slot.t = 0;
    const h = slot.heading;
    const p = last.pos;
    this.key(slot, 0.7, p.x - Math.sin(h) * 0.35, p.z - Math.cos(h) * 0.35, 0.52, h, CROUCH);
    const c = slot.keys[1].pose.pos;
    this.key(slot, 0.35, c.x, c.z, 0.75, h, HALF_UP);
    this.key(slot, 0.35, c.x, c.z, J.hip, h, STANDING);
    slot.getUp = false;
  }

  /** Where a walker in a slot is headed once up (their place in their party), each frame. */
  follow(s: number, x: number, z: number): void {
    const slot = this.slots[s];
    slot.tx = x;
    slot.tz = z;
  }

  /** Whether the person in slot s is back where they belong (then free it with `release`). */
  back(s: number): boolean {
    return this.slots[s].phase === Phase.Off;
  }

  /** Slot s's person: where they stand and which way they face (for handing them back). */
  spot(s: number): Slot {
    return this.slots[s];
  }

  /** Lets go of whoever is in slot s (they're gone, or handed back). */
  release(s: number): void {
    const slot = this.slots[s];
    if (slot.key < 0) return;
    if (slot.kind === 0 && this.mover[slot.key] === s) this.mover[slot.key] = -1;
    slot.key = -1;
    slot.phase = Phase.Off;
    this.active--;
  }

  /** Lets go of everyone (the crowd started afresh); the dead stay. */
  releaseAll(): void {
    for (let s = 0; s < RAG_SLOTS; s++) if (!(this.slots[s].key >= 0 && this.slots[s].dies)) this.release(s);
  }

  /** Advances everyone down or getting up. */
  private update(dt: number): void {
    if (!this.active) return;
    for (let s = 0; s < RAG_SLOTS; s++) {
      const slot = this.slots[s];
      if (slot.key < 0) continue;
      // Back where they belong last frame, but whoever they belong to wasn't there to take them (gone out of range).
      if (slot.phase === Phase.Off) {
        this.release(s);
        continue;
      }
      slot.clock += dt;
      slot.t += dt;
      if (slot.phase === Phase.Fly) this.fly(slot, dt);
      else if (slot.phase === Phase.Keys) this.keys(slot);
      else if (slot.phase === Phase.Walk) this.walkBack(slot, dt);
    }
  }

  private fly(slot: Slot, dt: number): void {
    const rag = slot.rag;
    rag.step(dt, this.world, this.striker ? this.pusher : null);
    if (!rag.finite) {
      // Never seen; a guard all the same: stand them back up where they were.
      rag.init(slot.matrix, slot.scale, J.shoulderX * slot.scale, (_i, _h, out) => out.set(0, 0, 0));
    }
    rag.read(slot.pose);
    const p = rag.pelvis;
    const ground = this.world.heightAt(p.x, p.z);
    // Come to rest up on the car's hood or roof: roll off it.
    if (rag.still > 0.4 && p.y - ground > 0.6 * slot.scale) {
      const away = Math.atan2(p.x - (this.ax + this.bx) / 2, p.z - (this.az + this.bz) / 2);
      for (let i = 0; i < 14; i++) {
        rag.prev[i * 3] -= Math.sin(away) * 1.6 / 120;
        rag.prev[i * 3 + 2] -= Math.cos(away) * 1.6 / 120;
      }
      rag.still = 0;
    }
    if (slot.dies) {
      if (!slot.landed && slot.t > 0.25 && p.y - ground < 0.32 * slot.scale) {
        slot.landed = true;
        slot.x0 = p.x;
        slot.z0 = p.z;
        this.onLand?.(p.x, p.z, slot.hit, slot.hx, slot.hz);
      }
      if (rag.still > slot.lie || slot.t > FLY_MAX) this.lay(slot);
      return;
    }
    if (rag.still > slot.lie || slot.t > FLY_MAX + slot.lie) this.getUp(slot);
  }

  /** Dead and still: they stay here, and the slot is free for the next. */
  private lay(slot: Slot): void {
    const s = this.slots.indexOf(slot);
    const p = slot.pose.pos;
    poseMatrix(slot.pose, slot.scale, slot.matrix);
    this.bodies.keep(this.looks, s, slot.pose.v, slot.matrix, p.x, p.y, p.z, slot.rag.heading(true));
    this.onRest?.(p.x, p.z, slot.x0, slot.z0);
    this.release(s);
  }

  private keys(slot: Slot): void {
    let k = slot.ki + 1;
    while (k < slot.nkeys && slot.t >= slot.keys[k].seconds) {
      slot.t -= slot.keys[k].seconds;
      slot.ki = k;
      k++;
    }
    if (k >= slot.nkeys) {
      const last = slot.keys[slot.nkeys - 1].pose;
      if (slot.getUp) {
        // Sitting where they fell: a moment, then up.
        slot.pose.pos.copy(last.pos);
        slot.pose.quat.copy(last.quat);
        slot.pose.v.set(last.v);
        if (slot.t > slot.lie) this.upFromSitting(slot);
        return;
      }
      // Up: walk back.
      slot.x = last.pos.x;
      slot.z = last.pos.z;
      slot.phase = Phase.Walk;
      slot.t = 0;
      return;
    }
    const a = slot.keys[slot.ki];
    const b = slot.keys[k];
    blendPose(a.pose, b.pose, smooth(Math.min(slot.t / b.seconds, 1)), slot.pose);
  }

  private walkBack(slot: Slot, dt: number): void {
    const dx = slot.tx - slot.x;
    const dz = slot.tz - slot.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.25 || slot.t > 40) {
      slot.phase = Phase.Off;
      return;
    }
    const step = Math.min(d, WALK_BACK * dt);
    slot.x += (dx / d) * step;
    slot.z += (dz / d) * step;
    let turn = Math.atan2(-dx, -dz) - slot.heading;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    slot.heading += turn * Math.min(1, 8 * dt);
    slot.walk = (slot.walk + (step / (1.45 * slot.scale)) * Math.PI * 2) % (Math.PI * 2);
  }

  /** Draws everyone down or getting up (walking back too) into the crowd at their distance. */
  draw(crowdAt: (d: number) => Crowd, frustum: Frustum, sphere: Sphere, cx: number, cz: number): void {
    if (!this.active) return;
    for (let s = 0; s < RAG_SLOTS; s++) {
      const slot = this.slots[s];
      if (slot.key < 0) continue;
      const walking = slot.phase === Phase.Walk || slot.phase === Phase.Off;
      const x = walking ? slot.x : slot.pose.pos.x;
      const z = walking ? slot.z : slot.pose.pos.z;
      const y = this.world.heightAt(x, z);
      sphere.center.set(x, y + 0.6, z);
      sphere.radius = 1.4;
      if (!frustum.intersectsSphere(sphere)) continue;
      const crowd = crowdAt(Math.hypot(x - cx, z - cz));
      if (walking) {
        q1.setFromAxisAngle(UP, slot.heading);
        slot.matrix.compose(tmp.set(x, y, z), q1, tmp2.setScalar(slot.scale));
        crowd.add(slot.matrix.elements, 0, this.looks, s, slot.walk, POSE.walk, Math.min((0.32 * WALK_BACK) / Math.sqrt(slot.scale), 0.52), slot.clock);
      } else {
        poseMatrix(slot.pose, slot.scale, slot.matrix);
        ragUniform.set(s, slot.pose.v);
        crowd.add(slot.matrix.elements, 0, this.looks, s, 0, POSE.rag, s, slot.clock);
      }
    }
  }

  private free(): number {
    for (let s = 0; s < RAG_SLOTS; s++) if (this.slots[s].key < 0) return s;
    return -1;
  }

  /** How high the body's top is this far along it from the middle (m): the hood at the front, the windscreen rising to the roof. */
  private top(along: number): number {
    const front = this.len - along;
    if (front < 1.15) return this.hood;
    if (front < 1.95) return this.hood + ((front - 1.15) / 0.8) * (this.roof - this.hood);
    return front > this.len * 2 - 0.9 ? this.hood + 0.05 : this.roof;
  }

  /**
   * The car or bike pushes a body's particle out of itself, a box with a hood and a roof: out of its front
   * or sides with at least its speed that way, or up onto it (whatever's least deep, and always up if the
   * particle came down on it), where it rides along, slipping.
   */
  private push(p: Float32Array, q: Float32Array, i: number, r: number, ground: number, h: number): void {
    const o = i * 3;
    const y = p[o + 1] - ground;
    if (y > this.roof + r) return;
    const dx = p[o] - this.cx;
    const dz = p[o + 2] - this.cz;
    const along = dx * this.fx + dz * this.fz;
    const across = dx * -this.fz + dz * this.fx; // to the right
    const inFront = this.len + r - along;
    const inBack = this.len + r + along;
    const inSide = this.wide + r - Math.abs(across);
    if (inFront <= 0 || inBack <= 0 || inSide <= 0) return;
    const top = this.top(along);
    const inTop = top + r - y;
    if (inTop <= 0) return;
    const vcx = this.svx * h;
    const vcz = this.svz * h;
    if (q[o + 1] - ground >= top + r - 0.03 || inTop < Math.min(inFront, inSide, inBack)) {
      // On top: up out of it (the windscreen lifting it, but not flinging it), riding along with some slip.
      const vy = p[o + 1] - q[o + 1];
      p[o + 1] = ground + top + r;
      q[o + 1] = p[o + 1] - Math.min(Math.max(vy, 0) + inTop * 0.25, LIFT * h);
      q[o] += (p[o] - q[o] - vcx) * 0.08;
      q[o + 2] += (p[o + 2] - q[o + 2] - vcz) * 0.08;
      return;
    }
    let nx: number;
    let nz: number;
    let depth: number;
    if (inFront <= inSide && inFront <= inBack) {
      nx = this.fx;
      nz = this.fz;
      depth = inFront;
    } else if (inBack <= inSide) {
      nx = -this.fx;
      nz = -this.fz;
      depth = inBack;
    } else {
      const sg = across >= 0 ? 1 : -1;
      nx = -this.fz * sg;
      nz = this.fx * sg;
      depth = inSide;
    }
    p[o] += nx * depth;
    p[o + 2] += nz * depth;
    const vn = (p[o] - q[o]) * nx + (p[o + 2] - q[o + 2]) * nz;
    const cn = vcx * nx + vcz * nz;
    if (vn < cn) {
      q[o] -= nx * (cn - vn);
      q[o + 2] -= nz * (cn - vn);
    }
  }

  /** Development: the slots in use, what each is doing. */
  get state(): string {
    return this.slots.filter((s) => s.key >= 0).map((s) => `${PHASES[s.phase]} ${s.kind}:${s.key} t ${s.t.toFixed(1)} at ${s.pose.pos.x.toFixed(1)},${s.pose.pos.y.toFixed(2)},${s.pose.pos.z.toFixed(1)}`).join('; ');
  }

  /** Development: the joint values of slot s. */
  values(s: number): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, i] of Object.entries(V)) out[k] = +this.slots[s].pose.v[i].toFixed(2);
    return out;
  }
}

const tmp2 = new Vector3();
