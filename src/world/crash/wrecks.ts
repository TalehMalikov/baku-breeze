import { Color, Euler, Group, Matrix4, Quaternion, Sphere, Vector3, type BufferGeometry, type Camera, type Frustum, type MeshPhysicalMaterial } from 'three';
import type { VehicleModel } from '../../player/models/kit';
import { VEHICLE_UNIT } from '../../player/models/vehicleParts';
import { QUALITY } from '../../render/quality';
import { carSnowColor } from '../carLamps';
import type { Body, Hit, Obstacles } from '../obstacles';
import { trafficBlockers, type TrafficBlocker } from '../trafficBlockers';
import type { CrashCar, HazardCar } from '../trafficCrash';
import type { Terrain } from '../terrain';
import { addDamage, DAMAGE_ROWS, DamageRow } from './damage';
import type { Debris } from './debris';
import type { Marks } from './marks';
import type { Emitter, Smoke } from './smoke';
import { bakeWreck, WreckLayer } from './wreckModel';

/** Wrecks kept before the oldest out of view is towed; a few more fit while they're all in view. */
const KEEP = QUALITY.low ? 8 : 12;
const MAX = Math.min(KEEP + 6, DAMAGE_ROWS - 1);
/** Meters from the camera within which a wreck of the player's car shows every detail (one at a time). */
const CLOSE = 11;
/** Body ids from here on are wrecks (the traffic's cars count from 0). */
export const WRECK_ID = 100000;
/** m/s² a wreck slows by along its heading (a bent wheel, no driver) and across it; its spin, rad/s². */
const ROLL = 5;
const SKID = 7.5;
const SPIN_DRAG = 3.2;
/** Change of speed (m/s) from which an engine smokes, and burns. */
const SMOKES = 5;
const BURNS = 11.5;
/** The player's, whose every fatal knock is harder than that. */
const PLAYER_BURNS = 19;
/** Seconds a fire burns before it has burnt out (it smokes on). */
const FIRE = 100;

/** Where the engine is: along the car (share of its half length, + is the tail) and how high (m). The player's is behind the seats. */
export const ENGINE = { player: { z: 0.5, y: 0.98 }, bus: { z: 0.9, y: 0.85 }, car: { z: -0.72, y: 0.85 } } as const;
const engineOf = (w: { style: number; bus: boolean }) => (w.style < 0 ? ENGINE.player : w.bus ? ENGINE.bus : ENGINE.car);

export interface CarShape {
  halfLength: number;
  halfWidth: number;
  mass: number;
  bus: boolean;
}

/** A wreck: sliding at first, then standing where it came to rest for the rest of the visit. */
export interface Wreck extends HazardCar {
  slot: number;
  /** The traffic vehicle's type, or -1 for the player's car. */
  style: number;
  shape: CarShape;
  color: Color;
  vx: number;
  vz: number;
  spin: number;
  pitch: number;
  roll: number;
  moving: boolean;
  age: number;
  born: number;
  damage: DamageRow;
  /** The hardest knock it took, m/s. */
  worst: number;
  smoke: number;
  /** Seconds since it caught fire, -1 while it hasn't. */
  fire: number;
  blocker: number;
  spot: TrafficBlocker;
  oil: boolean;
}

/** Damage from a knock on a car: where it touched and which way it pushed, in the car's own frame (nose to -z). */
export function dentFrom(row: DamageRow, shape: CarShape, x: number, z: number, nx: number, nz: number, dv: number, thin: boolean): void {
  if (dv < 1) return;
  const { halfLength: L, halfWidth: W } = shape;
  const depth = Math.min((dv - 0.6) * 0.045, 0.76);
  const j = () => Math.random() - 0.5;
  // The nearest point of the body's outline (the car collides as a rounder shape).
  const end = Math.abs(nz) > 0.6;
  if (end) z = Math.sign(-nz) * L;
  else x = Math.sign(-nx) * W;
  x = Math.min(Math.max(x, -W), W);
  z = Math.min(Math.max(z, -L), L);
  if (thin) {
    // Round a post: a deep, narrow notch.
    row.dent(x, 0.55, z, 0.62, nx, 0, nz, depth * 1.25);
    row.dent(x, 0.85, z + nz * 0.35, 0.55, nx * 0.6, 0.25, nz * 0.6, depth * 0.7);
    return;
  }
  if (end) {
    // Across the nose or tail, deepest where it touched; the bonnet (or boot) lid buckles up behind it.
    const far = Math.min(Math.abs(x) / W, 1);
    row.dent(x, 0.56 + j() * 0.12, z, 0.85, nx * 0.4, -0.05, nz, depth);
    if (dv > 3) row.dent(x > 0 ? x - W * 1.05 : x + W * 1.05, 0.55 + j() * 0.12, z, 0.75, 0, 0, nz, depth * (0.85 - 0.45 * far));
    if (dv > 5.5 && !shape.bus) row.dent(x * 0.4 + j() * 0.3, 0.92, z + nz * (0.8 + depth), 0.6, 0, 1, 0, Math.min(depth * 0.45, 0.26));
  } else {
    row.dent(x, 0.62 + j() * 0.1, z, 0.8, nx, 0, nz * 0.4, depth);
    if (dv > 3.5) row.dent(x, 0.6, z + (j() > 0 ? 0.85 : -0.85), 0.75, nx, 0, 0, depth * 0.6);
    if (dv > 6) row.dent(x, 1.05, z + j() * 0.6, 0.6, nx, -0.1, 0, depth * 0.45);
  }
}

/** The world's fixtures a hit can be against: whether what's at (x, z), pushing along (nx, nz), is narrow (a post, a trunk). */
export function isThin(o: Obstacles, x: number, z: number, nx: number, nz: number): boolean {
  if (o.walls.raycast(x + nx, z + nz, x - nx * 0.8, z - nz * 0.8) < 1) return false;
  const solid = (s: number) => {
    for (let d = 0; d <= 0.8; d += 0.2) if (o.grid.solidAt(x - nz * s - nx * d, z + nx * s - nz * d)) return true;
    return false;
  };
  return !solid(0.95) && !solid(-0.95);
}

export interface WreckWorld {
  terrain: Terrain;
  obstacles: Obstacles;
  smoke: Smoke;
  marks: Marks;
  debris: Debris;
  /** The traffic's cars, which a sliding wreck runs into. */
  cars(): readonly CrashCar[];
  /** Shoves traffic car `id` (it may become a wreck itself). */
  shoveCar(id: number, dx: number, dz: number, jx: number, jz: number, px: number, pz: number): void;
  shapeOf(car: CrashCar): CarShape;
  /** Told of every knock a wreck takes (for the sound). */
  onCrunch?(dv: number, x: number, z: number): void;
}

/** Every car wrecked in this visit: where it slid, what it hit, its damage, its hazards blinking, its engine smoking or burning. */
export class Wrecks {
  readonly group = new Group();
  readonly list: Wreck[] = [];
  private readonly slots: (Wreck | null)[] = Array<Wreck | null>(MAX).fill(null);
  private readonly rows = Array.from({ length: MAX }, (_, i) => new DamageRow(i + 1));
  private fleet: WreckLayer[] = [];
  private player: WreckLayer | null = null;
  /** The player's wrecks with fewer triangles: all but one right by the camera. */
  private light: WreckLayer | null = null;
  private readonly hit: Hit = { nx: 0, nz: 0, depth: 0, px: 0, pz: 0, body: -1 };
  private readonly matrix = new Matrix4();
  private readonly quat = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly pos = new Vector3();
  private readonly unit = new Vector3(VEHICLE_UNIT, VEHICLE_UNIT, VEHICLE_UNIT);
  private readonly one = new Vector3(1, 1, 1);
  private readonly tmp = new Vector3();
  private readonly sphere = new Sphere();
  private readonly emitter: Emitter = { x: 0, y: 0, z: 0, smoke: 0, fire: 0, black: 0, vx: 0, vz: 0 };
  private frustum: Frustum | null = null;
  private time = 0;

  constructor(private readonly world: WreckWorld) {
    this.group.name = 'wrecks';
  }

  /** The traffic's vehicle types (each its near geometry) and their material, made to show damage. */
  setFleet(geometries: BufferGeometry[], material: MeshPhysicalMaterial): void {
    addDamage(material, { mode: 'fleet', unit: VEHICLE_UNIT });
    this.fleet = geometries.map((geometry, i) => new WreckLayer([{ geometry, material, shadow: true }], { mode: 'fleet', unit: VEHICLE_UNIT }, MAX, true, `wreck-${i}`));
    this.group.add(...this.fleet.map((l) => l.group));
  }

  /** The player's car's model (call again when it's replaced: wrecks already standing change with it). Returns what to warm up. */
  setPlayerModel(model: VehicleModel): Group {
    if (this.player) this.group.remove(this.player.group);
    this.player = bakeWreck(model, MAX);
    this.group.add(this.player.group);
    return this.player.group;
  }

  /** A lighter model of the same car, for its wrecks some way off. Returns what to warm up. */
  setLightModel(model: VehicleModel): Group {
    if (this.light) this.group.remove(this.light.group);
    this.light = bakeWreck(model, MAX, 'wreck-player-light');
    this.group.add(this.light.group);
    return this.light.group;
  }

  /** A place for one more: past the budget the oldest out of view goes; only with no room left at all, the farthest. */
  private room(x: number, z: number): number {
    if (this.list.length >= KEEP) {
      let worst: Wreck | null = null;
      for (const w of this.list) {
        if (w.moving || this.seen(w)) continue;
        if (!worst || w.born < worst.born) worst = w;
      }
      const d = (w: Wreck) => Math.hypot(w.x - x, w.z - z);
      if (!worst && this.list.length >= MAX) worst = this.list.reduce((a, b) => (d(a) > d(b) ? a : b));
      if (worst) this.remove(worst);
    }
    return this.slots.indexOf(null);
  }

  private seen(w: Wreck): boolean {
    this.sphere.center.set(w.x, w.y + 1, w.z);
    this.sphere.radius = w.len;
    return this.frustum?.intersectsSphere(this.sphere) ?? false;
  }

  private remove(w: Wreck): void {
    trafficBlockers.remove(w.blocker);
    this.slots[w.slot] = null;
    this.list.splice(this.list.indexOf(w), 1);
  }

  /** A car becomes a wreck here, moving as it does. */
  add(from: { x: number; z: number; heading: number; vx: number; vz: number; spin: number }, style: number, shape: CarShape, color: Color, damage: DamageRow | null = null): Wreck {
    const slot = this.room(from.x, from.z);
    const row = this.rows[slot];
    if (damage) row.copy(damage);
    else row.reset();
    const spot: TrafficBlocker = { x: from.x, z: from.z, heading: from.heading, halfLength: shape.halfLength, halfWidth: shape.halfWidth };
    const w: Wreck = {
      id: WRECK_ID + slot, slot, style, shape, color, x: from.x, z: from.z, y: 0, heading: from.heading, vx: from.vx, vz: from.vz, spin: from.spin,
      len: shape.halfLength * 2, half: shape.halfWidth, bus: shape.bus, round: style < 0, dead: 0, pitch: 0, roll: 0, moving: true, age: 0, born: this.time, damage: row,
      worst: 0, smoke: 0, fire: -1, blocker: trafficBlockers.add(spot), spot, oil: false,
    };
    spot.push = (dx, dz) => this.nudge(w, dx, dz);
    this.slots[slot] = w;
    this.list.push(w);
    this.settle(w);
    return w;
  }

  /** Damage to a wreck from a knock at (px, pz) pushing along the world direction (nx, nz) with a change of speed `dv`. */
  knock(w: Wreck, px: number, pz: number, nx: number, nz: number, dv: number, thin = false): void {
    if (dv < 1) return;
    const c = Math.cos(w.heading);
    const s = Math.sin(w.heading);
    const rx = px - w.x;
    const rz = pz - w.z;
    const lx = rx * c - rz * s;
    const lz = rx * s + rz * c;
    const lnx = nx * c - nz * s;
    const lnz = nx * s + nz * c;
    dentFrom(w.damage, w.shape, lx, lz, lnx, lnz, dv, thin);
    this.lamps(w);
    w.worst = Math.max(w.worst, dv);
    // The engine is in the nose: a hit there smokes sooner (not a bus's, at the back).
    const nose = w.bus ? lz > 0 : lz < 0;
    const hard = dv * (nose ? 1 : 0.72);
    if (hard > SMOKES) w.smoke = Math.max(w.smoke, Math.min(0.25 + (hard - SMOKES) * 0.09, 0.9));
    if (hard > BURNS && w.fire < 0 && !w.bus) w.fire = 0;
    // What flies off.
    const y = w.y + 0.45;
    if (dv > 2.2) {
      this.world.debris.burst(px, y, pz, w.vx, w.vz, Math.min(Math.round(dv * 1.8), 22), w.color);
      if (dv > 3) this.world.marks.add('glass', px + w.vx * 0.12, pz + w.vz * 0.12, 0.7 + Math.min(dv * 0.09, 1.1), undefined, nx, nz);
    }
  }

  /** The player's car as it was wrecked, its dents already on it: how hard it was hit, for the smoke and the fire. */
  struck(w: Wreck, dv: number): void {
    w.worst = dv;
    w.smoke = Math.min(0.35 + Math.max(dv - SMOKES, 0) * 0.07, 0.9);
    if (dv > PLAYER_BURNS) w.fire = 0;
    this.lamps(w);
  }

  /** Which of its corner lamps are smashed (bits: right, rear). */
  private lamps(w: Wreck): void {
    for (let k = 0; k < 4; k++) {
      const x = (k & 1 ? 1 : -1) * (w.half - 0.14);
      const z = (k & 2 ? 1 : -1) * w.shape.halfLength;
      if (w.damage.depthAt(x, 0.75, z) > 0.07) w.dead |= 1 << k;
    }
  }

  get(id: number): Wreck | null {
    return this.slots[id - WRECK_ID] ?? null;
  }

  /** Pushed by the player's car (as traffic.ts's cars are): moved by (dx, dz), then an impulse at (px, pz). */
  shove(id: number, dx: number, dz: number, jx: number, jz: number, px: number, pz: number): void {
    const w = this.get(id);
    if (!w) return;
    w.x += dx;
    w.z += dz;
    const j = Math.hypot(jx, jz);
    if (j > 0) {
      this.push(w, jx, jz, px, pz);
      this.knock(w, px, pz, jx / j, jz / j, j / w.shape.mass);
    }
    if (j > 0 || dx * dx + dz * dz > 1e-8) w.moving = true;
  }

  /** Moves a wreck out of another car it reaches into, as far as the walls let it. */
  private nudge(w: Wreck, dx: number, dz: number): void {
    w.x += dx;
    w.z += dz;
    const half = Math.max(w.shape.halfLength - w.half, 0.1);
    const fx = -Math.sin(w.heading) * half;
    const fz = -Math.cos(w.heading) * half;
    const h = this.hit;
    if (this.world.obstacles.deepest(w.x + fx, w.z + fz, w.x - fx, w.z - fz, w.half, h, false)) {
      w.x += h.nx * h.depth;
      w.z += h.nz * h.depth;
    }
    this.settle(w);
  }

  private inertia(w: Wreck): number {
    const { mass, halfLength, halfWidth } = w.shape;
    return (mass * (halfLength * halfLength + halfWidth * halfWidth)) / 3;
  }

  push(w: Wreck, jx: number, jz: number, px: number, pz: number): void {
    w.vx += jx / w.shape.mass;
    w.vz += jz / w.shape.mass;
    w.spin = Math.min(Math.max(w.spin + ((pz - w.z) * jx - (px - w.x) * jz) / this.inertia(w), -4), 4);
  }

  /** The wrecks near (x, z), as bodies to bump into. */
  fillBodies(o: Obstacles, x: number, z: number, r: number): void {
    for (const w of this.list) {
      if ((w.x - x) ** 2 + (w.z - z) ** 2 > r * r) continue;
      this.fill(w, o.nextBody());
    }
  }

  private fill(w: Wreck, b: Body): void {
    b.x = w.x;
    b.z = w.z;
    b.heading = w.heading;
    b.r = w.half;
    b.half = Math.max(w.shape.halfLength - w.half, 0.1);
    b.mass = w.shape.mass;
    b.inertia = this.inertia(w);
    b.vx = w.vx;
    b.vz = w.vz;
    b.spin = w.spin;
    b.id = w.id;
  }

  /** Slides the moving wrecks on, and lets the burning ones burn. */
  update(dt: number): void {
    this.time += dt;
    for (const w of this.list) {
      w.age += dt;
      if (w.moving) this.slide(w, dt);
      if (w.fire >= 0) {
        w.fire += dt;
        w.damage.soot = Math.min(Math.max((w.fire - 4) / 45, 0), 1);
        w.smoke = Math.max(w.smoke, w.fire < FIRE ? 0.95 : 0.5);
      }
    }
  }

  private slide(w: Wreck, dt: number): void {
    const n = Math.max(1, Math.ceil((Math.hypot(w.vx, w.vz) * dt) / 0.25));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const fx = -Math.sin(w.heading);
      const fz = -Math.cos(w.heading);
      let vf = w.vx * fx + w.vz * fz;
      let vs = w.vx * -fz + w.vz * fx;
      // The tires' grip is shared between slowing it along and across.
      const v = Math.hypot(vf, vs) || 1;
      vf -= Math.sign(vf) * Math.min(Math.abs(vf), ROLL * (0.45 + (0.55 * Math.abs(vf)) / v) * h);
      vs -= Math.sign(vs) * Math.min(Math.abs(vs), SKID * (0.35 + (0.65 * Math.abs(vs)) / v) * h);
      w.vx = fx * vf - fz * vs;
      w.vz = fz * vf + fx * vs;
      w.spin -= Math.sign(w.spin) * Math.min(Math.abs(w.spin), SPIN_DRAG * h);
      w.x += w.vx * h;
      w.z += w.vz * h;
      w.heading += w.spin * h;
      this.bump(w);
    }
    this.settle(w);
    if (Math.hypot(w.vx, w.vz) < 0.12 && Math.abs(w.spin) < 0.06) {
      w.vx = w.vz = w.spin = 0;
      w.moving = false;
      // What it leaks, once, under the engine.
      if (!w.oil && w.worst > SMOKES) {
        w.oil = true;
        const at = -engineOf(w).z * w.shape.halfLength;
        this.world.marks.add('oil', w.x - Math.sin(w.heading) * at, w.z - Math.cos(w.heading) * at, 0.8 + Math.random() * 0.5, undefined, 0, -1, 25);
        if (w.fire >= 0) this.world.marks.add('scorch', w.x - Math.sin(w.heading) * at * 0.7, w.z - Math.cos(w.heading) * at * 0.7, 2.1, 2.5, -Math.sin(w.heading), -Math.cos(w.heading), 40);
      }
    }
  }

  /** Sits it on the ground, tilted to the slope. */
  private settle(w: Wreck): void {
    const t = this.world.terrain;
    const fx = -Math.sin(w.heading);
    const fz = -Math.cos(w.heading);
    const l = w.shape.halfLength * 0.6;
    const s = w.half * 0.8;
    const front = t.heightAt(w.x + fx * l, w.z + fz * l);
    const back = t.heightAt(w.x - fx * l, w.z - fz * l);
    const right = t.heightAt(w.x - fz * s, w.z + fx * s);
    const left = t.heightAt(w.x + fz * s, w.z - fx * s);
    w.y = (front + back + left + right) / 4;
    w.pitch = Math.atan2(front - back, l * 2);
    w.roll = Math.atan2(right - left, s * 2) * 0.6;
    w.spot.x = w.x;
    w.spot.z = w.z;
    w.spot.heading = w.heading;
  }

  /** A sliding wreck against what's fixed, the traffic and the other wrecks. */
  private bump(w: Wreck): void {
    const o = this.world.obstacles;
    const r = w.half;
    const half = Math.max(w.shape.halfLength - r, 0.1);
    const m = w.shape.mass;
    const I = this.inertia(w);
    const h = this.hit;
    for (let iter = 0; iter < 3; iter++) {
      const fx = -Math.sin(w.heading) * half;
      const fz = -Math.cos(w.heading) * half;
      if (!o.deepest(w.x + fx, w.z + fz, w.x - fx, w.z - fz, r, h, false)) break;
      w.x += h.nx * (h.depth + 0.002);
      w.z += h.nz * (h.depth + 0.002);
      const rx = h.px - w.x;
      const rz = h.pz - w.z;
      const vn = (w.vx + w.spin * rz) * h.nx + (w.vz - w.spin * rx) * h.nz;
      if (vn >= 0) continue;
      const cr = rz * h.nx - rx * h.nz;
      const j = (-1.12 * vn) / (1 / m + (cr * cr) / I);
      this.push(w, h.nx * j, h.nz * j, h.px, h.pz);
      const dv = j / m;
      if (dv > 1) {
        this.knock(w, h.px, h.pz, h.nx, h.nz, dv, isThin(o, h.px, h.pz, h.nx, h.nz));
        this.world.onCrunch?.(dv, h.px, h.pz);
      }
    }
    const against = (b: { x: number; z: number; heading: number }, bh: number, br: number, bm: number, bI: number, bvx: number, bvz: number, bs: number, shove: (dx: number, dz: number, jx: number, jz: number, px: number, pz: number) => void): void => {
      const dx = b.x - w.x;
      const dz = b.z - w.z;
      if (dx * dx + dz * dz > (half + r + bh + br) ** 2) return;
      const fx = -Math.sin(w.heading) * half;
      const fz = -Math.cos(w.heading) * half;
      const gx = -Math.sin(b.heading) * bh;
      const gz = -Math.cos(b.heading) * bh;
      const d = nearest(w.x + fx, w.z + fz, w.x - fx, w.z - fz, b.x + gx, b.z + gz, b.x - gx, b.z - gz);
      if (d >= r + br) return;
      // Away from the other, through the closest points.
      let nx = near.ax - near.bx;
      let nz = near.az - near.bz;
      let l = Math.hypot(nx, nz);
      if (l < 1e-4) {
        nx = -dx;
        nz = -dz;
        l = Math.hypot(nx, nz) || 1;
      }
      nx /= l;
      nz /= l;
      const depth = r + br - d;
      const share = bm / (bm + m);
      const px = near.bx + nx * br;
      const pz = near.bz + nz * br;
      w.x += nx * depth * share;
      w.z += nz * depth * share;
      const vn = (w.vx + w.spin * (pz - w.z) - bvx - bs * (pz - b.z)) * nx + (w.vz - w.spin * (px - w.x) - bvz + bs * (px - b.x)) * nz;
      let j = 0;
      if (vn < 0) {
        const c1 = (pz - w.z) * nx - (px - w.x) * nz;
        const c2 = (pz - b.z) * nx - (px - b.x) * nz;
        j = (-1.12 * vn) / (1 / m + 1 / bm + (c1 * c1) / I + (c2 * c2) / bI);
        this.push(w, nx * j, nz * j, px, pz);
        this.knock(w, px, pz, nx, nz, j / m);
        if (j / m > 1) this.world.onCrunch?.(j / m, px, pz);
      }
      shove(-nx * depth * (1 - share), -nz * depth * (1 - share), -nx * j, -nz * j, px, pz);
    };
    for (const b of this.list) {
      if (b === w) continue;
      against(b, Math.max(b.shape.halfLength - b.half, 0.1), b.half, b.shape.mass, this.inertia(b), b.vx, b.vz, b.spin, (dx, dz, jx, jz, px, pz) => this.shove(b.id, dx, dz, jx, jz, px, pz));
    }
    for (const c of this.world.cars()) {
      if ((c.x - w.x) ** 2 + (c.z - w.z) ** 2 > 200) continue;
      const s = this.world.shapeOf(c);
      const vx = -Math.sin(c.heading) * c.v;
      const vz = -Math.cos(c.heading) * c.v;
      against(c, Math.max(s.halfLength - s.halfWidth, 0.1), s.halfWidth, s.mass, (s.mass * (s.halfLength ** 2 + s.halfWidth ** 2)) / 3, vx, vz, 0, (dx, dz, jx, jz, px, pz) => this.world.shoveCar(c.id, dx, dz, jx, jz, px, pz));
    }
  }

  /** Draws the wrecks in view, and their smoke. */
  draw(camera: Camera, frustum: Frustum): void {
    this.frustum = frustum;
    for (const l of this.fleet) l.begin();
    this.player?.begin();
    this.light?.begin();
    let close = 0;
    for (const w of this.list) {
      this.quat.setFromEuler(this.euler.set(w.pitch, w.heading, w.roll));
      this.pos.set(w.x, w.y, w.z);
      if (w.smoke > 0) {
        const e = this.emitter;
        this.tmp.set(0, engineOf(w).y, engineOf(w).z * w.shape.halfLength).applyQuaternion(this.quat).add(this.pos);
        e.x = this.tmp.x;
        e.y = this.tmp.y;
        e.z = this.tmp.z;
        e.vx = w.moving ? w.vx : 0;
        e.vz = w.moving ? w.vz : 0;
        e.smoke = w.smoke;
        e.fire = w.fire < 0 ? 0 : Math.min(w.fire / 6 + 0.15, 1, Math.max((FIRE - w.fire) / 25, 0));
        e.black = w.fire < 0 ? 0.12 : Math.min(0.35 + w.fire / 8, 0.92);
        this.world.smoke.add(e, camera);
      }
      const d = Math.hypot(w.x - camera.position.x, w.z - camera.position.z);
      if (d > 900 || !this.seen(w)) continue;
      if (w.style < 0) (this.light && (d > CLOSE || close++ > 0) ? this.light : this.player)?.add(this.matrix.compose(this.pos, this.quat, this.one), w.damage.row, null);
      else this.fleet[w.style].add(this.matrix.compose(this.pos, this.quat, this.unit), w.damage.row, carSnowColor(w.color, SNOW_ID + w.slot, w.age < 1 || w.fire >= 0, this.time));
    }
    for (const l of this.fleet) l.finish();
    this.player?.finish();
    this.light?.finish();
  }

  /** Whether (x, z) is within `r` of a wreck. */
  near(x: number, z: number, r: number): boolean {
    return this.list.some((w) => (w.x - x) ** 2 + (w.z - z) ** 2 < (r + w.shape.halfLength) ** 2);
  }
}

/** The wrecks' ids in the record of how snowed-over each car is (after the traffic's). */
const SNOW_ID = 1000;

/** Closest points of two segments (2D), into `near`; returns how far apart they are. */
const near = { ax: 0, az: 0, bx: 0, bz: 0 };
function nearest(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number {
  const ux = bx - ax;
  const uz = bz - az;
  const vx = dx - cx;
  const vz = dz - cz;
  const den = ux * vz - uz * vx;
  if (Math.abs(den) > 1e-9) {
    const s = ((cx - ax) * vz - (cz - az) * vx) / den;
    const t = ((cx - ax) * uz - (cz - az) * ux) / den;
    if (s >= 0 && s <= 1 && t >= 0 && t <= 1) {
      near.ax = near.bx = ax + ux * s;
      near.az = near.bz = az + uz * s;
      return 0;
    }
  }
  let best = Infinity;
  const test = (px: number, pz: number, x0: number, z0: number, ex: number, ez: number, first: boolean): void => {
    const l2 = ex * ex + ez * ez;
    const t = l2 > 0 ? Math.min(Math.max(((px - x0) * ex + (pz - z0) * ez) / l2, 0), 1) : 0;
    const qx = x0 + ex * t;
    const qz = z0 + ez * t;
    const d = Math.hypot(px - qx, pz - qz);
    if (d >= best) return;
    best = d;
    near.ax = first ? px : qx;
    near.az = first ? pz : qz;
    near.bx = first ? qx : px;
    near.bz = first ? qz : pz;
  };
  test(ax, az, cx, cz, vx, vz, true);
  test(bx, bz, cx, cz, vx, vz, true);
  test(cx, cz, ax, az, ux, uz, false);
  test(dx, dz, ax, az, ux, uz, false);
  return best;
}
