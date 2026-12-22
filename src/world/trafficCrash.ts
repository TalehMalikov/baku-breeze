import { BoxGeometry, Color, Frustum, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Sphere, Vector3, type Camera } from 'three';
import { BUS_WIDTH } from '../player/models/bus';
import { FLEET } from '../player/models/fleet';
import { InstanceRing } from '../render/instanceRing';
import type { Body, Hit, Obstacles } from './obstacles';

/** The few things about a traffic car a crash needs (traffic.ts's cars have them all). */
export interface CrashCar {
  id: number;
  x: number;
  z: number;
  y: number;
  heading: number;
  pitch: number;
  v: number;
  len: number;
  bus: boolean;
  style: number;
  color: Color;
}

/** A car whose hazard lights blink: one knocked loose, or a wreck. */
export interface HazardCar {
  id: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  len: number;
  /** Half its width. */
  half: number;
  bus: boolean;
  /** Corner lamps that are smashed (bit 0: right, bit 1: rear, so bit k is corner k). */
  dead: number;
  /** The player's car, whose corners are round: its lamps sit further in. */
  round?: boolean;
}

/** A knock that changes a car's speed by this much (m/s) wrecks it; a softer touch only shoves it (it stops, then drives on). */
const WRECKED = 1.3;
/** Wrecks' hazards drawn besides those of the cars knocked loose. */
const WRECK_HAZARDS = 20;

/** kg by vehicle type (FLEET's names), and a bus. */
const MASS: Record<string, number> = {
  compact: 1250, midsize: 1450, executive: 1800, saloon: 1150, suv: 2300, crossover: 1600, hatch: 1200, minivan: 1900, pickup: 2100, van: 2500, truck: 4200, cab: 1900,
};
const BUS_MASS = 12000;

/** Decelerations of a car knocked loose (m/s²): rolling on along its heading (its driver brakes), skidding sideways. */
const ROLL = 4.5;
const SKID = 8;
const SPIN_DRAG = 3.5; // rad/s² a spin slows by
/** Seconds it stands with its hazard lights on once it has stopped, then it drives back into its lane at this pace (m/s). */
const HAZARD = 5;
const REJOIN = 2.2;
/** At most this many knocked-loose cars at once (more and the oldest is let go). */
const MAX = 8;
/** The hazard lights blink this many times a second. */
const BLINK = 1.4;

/** The knock that wrecked a car: where, which way it pushed, and the change of speed (m/s). */
export interface Knocked {
  px: number;
  pz: number;
  nx: number;
  nz: number;
  dv: number;
}

interface Crash {
  car: CrashCar;
  vx: number;
  vz: number;
  spin: number;
  /** 0 sliding, 1 standing with the hazards on, 2 driving back into the lane. */
  phase: number;
  /** Seconds in this phase. */
  t: number;
  age: number;
}

/**
 * Traffic cars touched by the player (or by one another). A real knock (WRECKED)
 * makes a wreck of the car: it leaves the traffic for good (crash/wrecks.ts, through
 * `onWreck`). A softer touch only shoves it: it slides to a stop, stands a few
 * seconds with its hazard lights blinking, then steers back into its lane and
 * drives on, the cars behind waiting meanwhile (traffic.ts treats it as in the way).
 */
export class TrafficCrashes {
  readonly mesh: InstancedMesh;
  private readonly crashes: Crash[] = [];
  private readonly byId = new Map<number, Crash>();
  private obstacles: Obstacles | null = null;
  private readonly hit: Hit = { nx: 0, nz: 0, depth: 0, px: 0, pz: 0, body: -1 };
  private readonly ring: InstanceRing;
  private time = 0;
  private readonly matrix = new Matrix4();
  private readonly lamp = new Matrix4();
  private readonly quat = new Quaternion();
  private readonly pos = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private readonly sphere = new Sphere();
  /** A car knocked hard enough to be a wreck, moving as given: takes it out of the traffic (returns false if it can't). */
  onWreck: ((car: CrashCar, vx: number, vz: number, spin: number, knocks: Knocked) => boolean) | null = null;
  /** The wrecks, whose hazards blink with the others'. */
  hazards: readonly HazardCar[] = [];
  private readonly knocked: Knocked = { px: 0, pz: 0, nx: 0, nz: 0, dv: 0 };
  /** Told when a knocked car's driver leans on the horn (where), for the sound. */
  onHorn: ((x: number, z: number) => void) | null = null;

  constructor() {
    // Small amber lamps at the four corners, bright enough to bloom.
    const material = new MeshBasicMaterial({ color: new Color(1, 0.42, 0.04).multiplyScalar(7) });
    this.ring = new InstanceRing((MAX + WRECK_HAZARDS) * 4, 16);
    this.mesh = new InstancedMesh(new BoxGeometry(0.17, 0.09, 0.06), material, (MAX + WRECK_HAZARDS) * 4);
    this.mesh.instanceMatrix = this.ring.current;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.name = 'traffic-hazard-lights';
  }

  /** The solid world a sliding car bumps against. */
  setObstacles(o: Obstacles): void {
    this.obstacles = o;
  }

  /** Whether car `id` is knocked loose (it doesn't follow its lane meanwhile). */
  active(id: number): boolean {
    return this.byId.has(id);
  }

  /** Forgets car `id` (it was moved elsewhere). */
  clear(id: number): void {
    const c = this.byId.get(id);
    if (!c) return;
    this.byId.delete(id);
    this.crashes.splice(this.crashes.indexOf(c), 1);
  }

  /** The cars knocked loose. */
  *ids(): IterableIterator<number> {
    for (const c of this.crashes) yield c.car.id;
  }

  /** Moves a knocked car out of another it reaches into, as far as the walls let it. */
  nudge(car: CrashCar, dx: number, dz: number): void {
    car.x += dx;
    car.z += dz;
    const w = TrafficCrashes.halfWidth(car);
    const half = Math.max(car.len / 2 - w, 0.1);
    const fx = -Math.sin(car.heading) * half;
    const fz = -Math.cos(car.heading) * half;
    if (!this.obstacles?.deepest(car.x + fx, car.z + fz, car.x - fx, car.z - fz, w, this.hit, false)) return;
    car.x += this.hit.nx * this.hit.depth;
    car.z += this.hit.nz * this.hit.depth;
  }

  get count(): number {
    return this.crashes.length;
  }

  static mass(car: CrashCar): number {
    return car.bus ? BUS_MASS : (MASS[FLEET[car.style]?.name] ?? 1500);
  }

  /** Half the car's width. */
  static halfWidth(car: CrashCar): number {
    return car.bus ? BUS_WIDTH / 2 : (FLEET[car.style]?.body.w ?? 0.9);
  }

  /** Fills a body (for the player's collisions) with the car as a capsule. */
  fillBody(car: CrashCar, b: Body): void {
    const c = this.byId.get(car.id);
    const w = TrafficCrashes.halfWidth(car);
    const len = car.len;
    b.x = car.x;
    b.z = car.z;
    b.heading = car.heading;
    b.r = w;
    b.half = Math.max(len / 2 - w, 0.1);
    b.mass = TrafficCrashes.mass(car);
    b.inertia = (b.mass * (len * len + 4 * w * w)) / 12;
    if (c) {
      b.vx = c.vx;
      b.vz = c.vz;
      b.spin = c.spin;
    } else {
      b.vx = -Math.sin(car.heading) * car.v;
      b.vz = -Math.cos(car.heading) * car.v;
      b.spin = 0;
    }
    b.id = car.id;
  }

  /**
   * Knocks a car loose (or knocks a loose one again): moved by (dx, dz), and the impulse (jx, jz)
   * at (px, pz) changes its velocity and spin as a rigid body's would.
   */
  shove(car: CrashCar, dx: number, dz: number, jx: number, jz: number, px: number, pz: number): void {
    let c = this.byId.get(car.id);
    if (!c) {
      if (jx === 0 && jz === 0 && dx * dx + dz * dz < 1e-6) return;
      if (this.crashes.length >= MAX) {
        const oldest = this.crashes.reduce((a, b) => (a.age > b.age ? a : b));
        this.clear(oldest.car.id);
      }
      c = { car, vx: -Math.sin(car.heading) * car.v, vz: -Math.cos(car.heading) * car.v, spin: 0, phase: 0, t: 0, age: 0 };
      this.crashes.push(c);
      this.byId.set(car.id, c);
      if (car.v > 0 || jx * jx + jz * jz > 0) window.setTimeout(() => this.onHorn?.(car.x, car.z), 350);
    }
    car.x += dx;
    car.z += dz;
    if (jx !== 0 || jz !== 0) {
      const m = TrafficCrashes.mass(car);
      const len = car.len;
      const w = TrafficCrashes.halfWidth(car);
      const inertia = (m * (len * len + 4 * w * w)) / 12;
      c.vx += jx / m;
      c.vz += jz / m;
      c.spin = Math.min(Math.max(c.spin + ((pz - car.z) * jx - (px - car.x) * jz) / inertia, -4), 4);
      const j = Math.hypot(jx, jz);
      if (j / m > WRECKED && this.onWreck) {
        const k = this.knocked;
        k.px = px;
        k.pz = pz;
        k.nx = jx / j;
        k.nz = jz / j;
        k.dv = j / m;
        this.clear(car.id);
        if (this.onWreck(car, c.vx, c.vz, c.spin, k)) return;
        this.crashes.push(c);
        this.byId.set(car.id, c);
      }
      // Knocked again: start over from the slide.
      if (Math.hypot(jx, jz) / m > 0.15) {
        c.phase = 0;
        c.t = 0;
      }
    }
  }

  /**
   * Moves a knocked car on (`lx`, `lz`, `lh`: where its lane would have it). Returns false once it
   * is back in its lane and should follow it again.
   */
  step(car: CrashCar, dt: number, lx: number, lz: number, lh: number, others: readonly CrashCar[]): boolean {
    const c = this.byId.get(car.id);
    if (!c) return false;
    c.t += dt;
    c.age += dt;
    if (c.phase === 0) {
      // Sliding: rolling friction along its heading, skidding friction across it, the spin dying away.
      const fx = -Math.sin(car.heading);
      const fz = -Math.cos(car.heading);
      let vf = c.vx * fx + c.vz * fz;
      let vs = c.vx * -fz + c.vz * fx;
      vf -= Math.sign(vf) * Math.min(Math.abs(vf), ROLL * dt);
      vs -= Math.sign(vs) * Math.min(Math.abs(vs), SKID * dt);
      c.vx = fx * vf - fz * vs;
      c.vz = fz * vf + fx * vs;
      c.spin -= Math.sign(c.spin) * Math.min(Math.abs(c.spin), SPIN_DRAG * dt);
      car.x += c.vx * dt;
      car.z += c.vz * dt;
      car.heading += c.spin * dt;
      this.bump(car, c, others);
      if (Math.hypot(c.vx, c.vz) < 0.15 && Math.abs(c.spin) < 0.08) {
        c.phase = 1;
        c.t = 0;
        c.vx = c.vz = c.spin = 0;
      }
    } else if (c.phase === 1) {
      if (c.t > HAZARD) {
        c.phase = 2;
        c.t = 0;
      }
    } else {
      // Steering back into the lane at a crawl.
      const dx = lx - car.x;
      const dz = lz - car.z;
      const d = Math.hypot(dx, dz);
      let dh = lh - car.heading;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      if (d < 0.2 && Math.abs(dh) < 0.06) {
        this.clear(car.id);
        return false;
      }
      const stepLen = Math.min(d, REJOIN * dt * Math.min(1, 0.3 + c.t));
      if (d > 1e-6) {
        car.x += (dx / d) * stepLen;
        car.z += (dz / d) * stepLen;
      }
      car.heading += Math.sign(dh) * Math.min(Math.abs(dh), 0.8 * dt);
      // Given up on (somewhere it can't get back from): back in the lane after a while anyway.
      if (c.t > 12) {
        car.x = lx;
        car.z = lz;
        car.heading = lh;
      }
    }
    return true;
  }

  /** A sliding car against the walls, whatever stands by the road, and the other cars nearby (which it knocks loose too). */
  private bump(car: CrashCar, c: Crash, others: readonly CrashCar[]): void {
    const w = TrafficCrashes.halfWidth(car);
    const len = car.len;
    const half = Math.max(len / 2 - w, 0.1);
    const fx = -Math.sin(car.heading) * half;
    const fz = -Math.cos(car.heading) * half;
    const o = this.obstacles;
    if (o) {
      for (let iter = 0; iter < 3; iter++) {
        if (!o.deepest(car.x + fx, car.z + fz, car.x - fx, car.z - fz, w, this.hit, false)) break;
        const h = this.hit;
        car.x += h.nx * h.depth;
        car.z += h.nz * h.depth;
        const vn = c.vx * h.nx + c.vz * h.nz;
        if (vn < 0) {
          c.vx -= 1.2 * vn * h.nx;
          c.vz -= 1.2 * vn * h.nz;
          c.spin *= 0.6;
        }
      }
    }
    // Other cars: pushed apart, and given a share of the knock.
    const m = TrafficCrashes.mass(car);
    for (const b of others) {
      if (b === car) continue;
      const rx = b.x - car.x;
      const rz = b.z - car.z;
      const reach = len / 2 + b.len / 2;
      if (rx * rx + rz * rz > reach * reach) continue;
      const bw = TrafficCrashes.halfWidth(b);
      const bl = b.len;
      const bh = Math.max(bl / 2 - bw, 0.1);
      const gx = -Math.sin(b.heading) * bh;
      const gz = -Math.cos(b.heading) * bh;
      const d = segDistance(car.x + fx, car.z + fz, car.x - fx, car.z - fz, b.x + gx, b.z + gz, b.x - gx, b.z - gz);
      const rr = w + bw;
      if (d >= rr) continue;
      const l = Math.hypot(rx, rz) || 1;
      const nx = rx / l;
      const nz = rz / l;
      const bm = TrafficCrashes.mass(b);
      const depth = rr - d;
      const share = bm / (bm + m);
      car.x -= nx * depth * share;
      car.z -= nz * depth * share;
      const bc = this.byId.get(b.id);
      const bvx = bc ? bc.vx : -Math.sin(b.heading) * b.v;
      const bvz = bc ? bc.vz : -Math.cos(b.heading) * b.v;
      const vn = (c.vx - bvx) * nx + (c.vz - bvz) * nz;
      const j = vn > 0 ? (1.2 * vn) / (1 / m + 1 / bm) : 0;
      c.vx -= (j * nx) / m;
      c.vz -= (j * nz) / m;
      this.shove(b, nx * depth * (1 - share), nz * depth * (1 - share), j * nx, j * nz, car.x + nx * w, car.z + nz * w);
    }
  }

  /**
   * The gap (meters, front bumper to it) a car driving along `heading` at (x, z) has to the nearest
   * knocked car in its way, or Infinity.
   */
  gapFor(self: number, x: number, z: number, heading: number, len: number): number {
    let gap = Infinity;
    const fx = -Math.sin(heading);
    const fz = -Math.cos(heading);
    for (const c of this.crashes) {
      const o = c.car;
      if (o.id === self) continue;
      const half = o.len / 2;
      const w = TrafficCrashes.halfWidth(o);
      const ox = -Math.sin(o.heading);
      const oz = -Math.cos(o.heading);
      // Its nose, middle and tail: the nearest of them in this car's path.
      for (let k = -1; k <= 1; k++) {
        const px = o.x + ox * half * k * 0.8 - x;
        const pz = o.z + oz * half * k * 0.8 - z;
        const ahead = px * fx + pz * fz;
        const side = Math.abs(px * fz - pz * fx);
        if (ahead <= 0 || ahead > 45 || side > 1.1 + w) continue;
        gap = Math.min(gap, ahead - len / 2 - w);
      }
    }
    return gap;
  }

  /** Draws the hazard lights of the knocked cars in view, blinking. */
  draw(camera: Camera, frustum: Frustum, dt: number): void {
    this.time += dt;
    let n = 0;
    const on = (this.time * BLINK) % 1 < 0.55;
    if (on) {
      const a = this.ring.array;
      const all = this.crashes.length;
      for (let i = 0; i < all + Math.min(this.hazards.length, WRECK_HAZARDS); i++) {
        const wreck = i < all ? null : this.hazards[i - all];
        const car = wreck ?? this.crashes[i].car;
        const cx = car.x - camera.position.x;
        const cz = car.z - camera.position.z;
        if (cx * cx + cz * cz > 300 * 300 || wreck?.dead === 15) continue;
        this.sphere.center.set(car.x, car.y + 1, car.z);
        this.sphere.radius = car.len * 0.6;
        if (!frustum.intersectsSphere(this.sphere)) continue;
        this.quat.setFromAxisAngle(this.up, car.heading);
        this.pos.set(car.x, car.y, car.z);
        this.matrix.compose(this.pos, this.quat, this.one);
        const w = (wreck ? wreck.half : TrafficCrashes.halfWidth(this.crashes[i].car)) - 0.14;
        const half = (car.len) / 2 - 0.06;
        const inset = wreck?.round ? 0.1 : 0;
        for (let k = 0; k < 4; k++) {
          if (wreck && wreck.dead & (1 << k)) continue;
          const sx = k & 1 ? 1 : -1;
          const sz = k & 2 ? 1 : -1;
          const sy = sz < 0 ? 0.72 - inset : car.bus ? 0.9 : 0.86 - inset;
          this.lamp.makeTranslation(sx * (w - inset), sy, sz * (half - (sz < 0 ? 3.5 : 0.8) * inset)).premultiply(this.matrix);
          this.lamp.toArray(a, n * 16);
          n++;
        }
      }
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    this.mesh.instanceMatrix = this.ring.advance(n);
  }

  private readonly up = new Vector3(0, 1, 0);
}

/** Distance between two 2D segments. */
function segDistance(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number {
  const pt = (px: number, pz: number, x0: number, z0: number, x1: number, z1: number) => {
    const ex = x1 - x0;
    const ez = z1 - z0;
    const l2 = ex * ex + ez * ez;
    const t = l2 > 0 ? Math.min(Math.max(((px - x0) * ex + (pz - z0) * ez) / l2, 0), 1) : 0;
    return Math.hypot(px - x0 - ex * t, pz - z0 - ez * t);
  };
  const ux = bx - ax;
  const uz = bz - az;
  const vx = dx - cx;
  const vz = dz - cz;
  const den = ux * vz - uz * vx;
  if (Math.abs(den) > 1e-12) {
    const s = ((cx - ax) * vz - (cz - az) * vx) / den;
    const t = ((cx - ax) * uz - (cz - az) * ux) / den;
    if (s >= 0 && s <= 1 && t >= 0 && t <= 1) return 0;
  }
  return Math.min(pt(ax, az, cx, cz, dx, dz), pt(bx, bz, cx, cz, dx, dz), pt(cx, cz, ax, az, bx, bz), pt(dx, dz, ax, az, bx, bz));
}
