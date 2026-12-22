import { MathUtils, Vector3 } from 'three';
import type { Hit, Obstacles } from '../world/obstacles';
import { CarDynamics } from './carDynamics';
import { Suspension } from './suspension';
import type { VehicleModel } from './vehicleModels';

/** Anything that knows how high the ground is. */
export interface Ground {
  heightAt(x: number, z: number): number;
}

export interface VehicleSpec {
  maxSpeed: number; // m/s forward
  boostSpeed: number; // m/s with Shift
  reverseSpeed: number; // m/s
  accel: number; // m/s² at low speed
  brake: number; // m/s²
  coast: number; // m/s² rolling slowdown with no input
  wheelbase: number; // m
  track: number; // m between left and right wheels
  slopeEffect: number; // fraction of gravity along a slope that speeds up or slows down the vehicle
  steerLow: number; // max steering angle at a standstill, radians
  steerHigh: number; // max steering angle at top speed, radians
  grip: number; // max sideways acceleration in a turn, m/s² (caps turn rate at speed)
  wheelRadius: number;
  /** The body as a capsule along the heading: half its straight part and its radius (m). */
  capsule: [number, number];
  /** kg, with the driver (or rider). */
  mass: number;
  /** Body roll per unit of lateral acceleration (car), or lean like a bike. */
  lean: 'roll' | 'bike';
}

/** The Ferrari 458's size and weight; how it drives is in carDynamics.ts (its speeds here are only for reference). */
export const CAR: VehicleSpec = {
  maxSpeed: 45, boostSpeed: 72, reverseSpeed: 9, accel: 8.5, brake: 11.5, coast: 1.5,
  wheelbase: 2.65, track: 1.66, slopeEffect: 0.4, steerLow: 0.58, steerHigh: 0.12, grip: 11.2, wheelRadius: 0.357,
  capsule: [1.29, 0.97], mass: 1560, lean: 'roll',
};

export const BIKE: VehicleSpec = {
  maxSpeed: 7.5, boostSpeed: 11, reverseSpeed: 1.5, accel: 3, brake: 7, coast: 0.6,
  wheelbase: 1.04, track: 0.3, slopeEffect: 0.8, steerLow: 0.7, steerHigh: 0.2, grip: 6, wheelRadius: 0.34,
  capsule: [0.55, 0.3], mass: 95, lean: 'bike',
};

export interface DriveControls {
  throttle: number; // 0..1
  brake: number; // 0..1, reverses when stopped
  steer: number; // -1 (left) .. 1 (right)
  boost: boolean;
  handbrake: boolean;
}

const GRAVITY = 9.81;
/** Share of the speed into something that bounces back, and the friction along it while they touch. */
const RESTITUTION = 0.18;
const BOUNCE = 4; // m/s of closing speed above which the bounce stops growing
const SCRAPE = 0.35;
/** Per second: how fast a sideways slide is caught by the tires, and a spin from a knock dies away. */
const GRIP_BACK = 4;
const SPIN_BACK = 2.2;
const MAX_SPIN = 2.5;
/** Meters per collision step (well under the capsule's radius, so nothing is skipped). */
const STEP = 0.15;

/** A knock: the vehicle's change of speed (m/s), where and which way, and whether it was against something that moves. */
export interface Knock {
  dv: number;
  x: number;
  z: number;
  nx: number;
  nz: number;
  body: number;
}

/** Arcade vehicle: kinematic bicycle model with speed-sensitive steering. */
export class Vehicle {
  readonly position = new Vector3(); // on the ground
  heading = 0; // yaw, 0 = facing north (-Z)
  speed = 0; // m/s along heading, negative when reversing
  /** m/s to the right of the heading: a slide after a knock, caught again by the tires. */
  slide = 0;
  /** rad/s of yaw from a knock, on top of the steering's. */
  spin = 0;
  /** The camera's shake: a kick that springs back (meters, world x/y/z). */
  readonly jolt = new Vector3();
  private readonly joltV = new Vector3();
  /** Called on every knock hard enough to feel (for the sound). */
  onKnock: ((k: Knock) => void) | null = null;
  private readonly knock: Knock = { dv: 0, x: 0, z: 0, nx: 0, nz: 0, body: -1 };
  private readonly hit: Hit = { nx: 0, nz: 0, depth: 0, px: 0, pz: 0, body: -1 };
  private readonly inertia: number;
  private steer = 0; // smoothed -1..1
  /** rad/s, clockwise seen from above. */
  yawRate = 0;
  /** The car's engine, gearbox and tires, and its springs (a bike has neither). */
  readonly car: CarDynamics | null;
  readonly springs: Suspension | null;
  private roll = 0;
  private slopePitch = 0; // the ground's tilt under the vehicle, nose up positive
  private slopeRoll = 0; // right side up positive
  private readonly probe = { x: 0, z: 0 };
  /** The knock felt this frame (largest change of speed), for the camera and the sound. */
  private hardest = 0;

  constructor(
    readonly spec: VehicleSpec,
    public model: VehicleModel,
    private readonly ground: Ground | null = null,
  ) {
    const length = (spec.capsule[0] + spec.capsule[1]) * 2;
    const width = spec.capsule[1] * 2;
    this.inertia = (spec.mass * (length * length + width * width)) / 12;
    this.car = spec.lean === 'roll' ? new CarDynamics() : null;
    this.springs = this.car && ground ? new Suspension(ground) : null;
  }

  /** Called with a model that takes the place of the one before (the car's, when its file arrives). */
  readonly onModel: ((model: VehicleModel) => void)[] = [];

  /** Swaps the model, keeping its place in the scene and whether it shows. */
  setModel(model: VehicleModel): void {
    const old = this.model.root;
    model.root.visible = old.visible;
    old.parent?.add(model.root);
    old.removeFromParent();
    this.model = model;
    for (const fn of this.onModel) fn(model);
    this.syncModel(0);
  }

  get rightX(): number {
    return Math.cos(this.heading);
  }

  get rightZ(): number {
    return -Math.sin(this.heading);
  }

  /** Velocity over the ground (m/s), slide included. */
  get vx(): number {
    return this.forwardX * this.speed + this.rightX * this.slide;
  }

  get vz(): number {
    return this.forwardZ * this.speed + this.rightZ * this.slide;
  }

  /** The ground's pitch under the vehicle, radians (nose up positive). */
  get groundPitch(): number {
    return this.slopePitch;
  }

  /** Places the vehicle, nudging it out of buildings, the sea and anything else solid. */
  place(x: number, z: number, heading: number, world: Obstacles | null): void {
    this.position.set(x, 0, z);
    this.heading = heading;
    this.speed = 0;
    this.slide = 0;
    this.spin = 0;
    this.steer = 0;
    this.yawRate = 0;
    this.car?.reset();
    this.jolt.set(0, 0, 0);
    this.joltV.set(0, 0, 0);
    if (world) {
      // Find open ground with room for the whole vehicle.
      this.probe.x = x;
      this.probe.z = z;
      const [half, radius] = this.spec.capsule;
      world.findFreeSpot(this.probe, heading, half, radius + 0.15);
      this.position.x = this.probe.x;
      this.position.z = this.probe.z;
    }
    this.springs?.reset(this.position.x, this.position.z, heading);
    this.followGround(0);
    this.syncModel(0);
  }

  /** If it stands inside something (it was moved there, or something new appeared), moves it out to the nearest free spot. */
  unstick(world: Obstacles): void {
    const [half, radius] = this.spec.capsule;
    if (world.capsuleFree(this.position.x, this.position.z, this.heading, half, radius * 0.6)) return;
    this.probe.x = this.position.x;
    this.probe.z = this.position.z;
    if (world.findFreeSpot(this.probe, this.heading, half, radius)) {
      this.position.x = this.probe.x;
      this.position.z = this.probe.z;
    }
  }

  get forwardX(): number {
    return -Math.sin(this.heading);
  }

  get forwardZ(): number {
    return -Math.cos(this.heading);
  }

  update(dt: number, c: DriveControls, world: Obstacles | null): void {
    const angle = this.car ? this.driveCar(this.car, dt, c) : this.ride(dt, c);

    // Move in small steps, resolving collisions as we go (a knock changes the velocity for the steps after it).
    this.hardest = 0;
    const steps = Math.max(1, Math.ceil((Math.hypot(this.speed, this.slide) * dt) / STEP));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.position.x += this.vx * h;
      this.position.z += this.vz * h;
      if (world) this.collide(world);
    }
    if (world && this.hardest > 0) this.feel(this.hardest);
    this.updateJolt(dt);

    this.followGround(dt);
    this.syncModel(dt, angle);
  }

  /** The car: its engine and tires change its velocity. Returns the front wheels' angle. */
  private driveCar(car: CarDynamics, dt: number, c: DriveControls): number {
    // A knock's spin is the car's own now, for the tires to catch.
    this.yawRate -= this.spin;
    this.spin = 0;
    this.heading -= car.update(this, dt, c, this.slopePitch);
    return car.steerAngle;
  }

  /** The bike: arcade steering on a kinematic bicycle model. Returns the front wheel's angle. */
  private ride(dt: number, c: DriveControls): number {
    const s = this.spec;
    const top = c.boost ? s.boostSpeed : s.maxSpeed;

    // Throttle, brake and reverse.
    if (c.handbrake) {
      this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), s.brake * 1.3 * dt);
    } else if (c.throttle > 0 && this.speed >= -0.1) {
      // Acceleration fades as the vehicle nears its top speed.
      const room = Math.max(0, 1 - this.speed / top);
      this.speed += s.accel * c.throttle * (0.25 + 0.75 * room) * dt;
      if (this.speed > top) this.speed = Math.max(top, this.speed - s.brake * dt);
    } else if (c.throttle > 0) {
      this.speed = Math.min(0, this.speed + s.brake * dt); // braking out of reverse
    } else if (c.brake > 0 && this.speed > 0.1) {
      this.speed = Math.max(0, this.speed - s.brake * c.brake * dt);
    } else if (c.brake > 0) {
      this.speed = Math.max(-s.reverseSpeed, this.speed - s.accel * 0.6 * dt);
    } else {
      this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), s.coast * dt);
    }
    // Hills: rolling down speeds you up, climbing slows you down.
    if (!c.handbrake) this.speed -= GRAVITY * Math.sin(this.slopePitch) * s.slopeEffect * dt;

    // Steering eases in and out, and tightens as speed rises.
    this.steer += (c.steer - this.steer) * (1 - Math.exp(-8 * dt));
    const t = Math.min(Math.abs(this.speed) / s.maxSpeed, 1);
    const angle = this.steer * MathUtils.lerp(s.steerLow, s.steerHigh, t);
    // Turn rate from the steering geometry, capped by grip; the handbrake lets the tail slide out.
    const maxYaw = (s.grip * (c.handbrake ? 1.8 : 1)) / Math.max(Math.abs(this.speed), 0.1);
    this.yawRate = MathUtils.clamp((this.speed / s.wheelbase) * Math.tan(angle) * (c.handbrake ? 1.5 : 1), -maxYaw, maxYaw);
    this.heading -= this.yawRate * dt; // steering right turns clockwise (yaw decreases)
    // A knock's spin and slide die away as the tires bite again.
    this.heading += this.spin * dt;
    this.spin *= Math.exp(-SPIN_BACK * dt);
    this.slide *= Math.exp(-GRIP_BACK * dt);
    return angle;
  }

  /** The camera's kick springs back (a stiff, damped spring). */
  private updateJolt(dt: number): void {
    const k = 260;
    const c = 2 * Math.sqrt(k) * 0.55;
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.joltV.x += (-k * this.jolt.x - c * this.joltV.x) * h;
      this.joltV.y += (-k * this.jolt.y - c * this.joltV.y) * h;
      this.joltV.z += (-k * this.jolt.z - c * this.joltV.z) * h;
      this.jolt.addScaledVector(this.joltV, h);
    }
  }

  /** A knock felt in the seat: the camera kicks back along it and the knock is reported. */
  private feel(dv: number): void {
    const k = this.knock;
    k.dv = dv;
    if (dv > 2.5) {
      const kick = Math.min((dv - 2.5) * 0.022, 0.35);
      this.joltV.x += k.nx * kick * 8;
      this.joltV.z += k.nz * kick * 8;
      this.joltV.y -= kick * 5;
    }
    if (dv > 0.6) this.onKnock?.(k);
  }

  /**
   * Gives the vehicle an impulse (N·s) at (px, pz): its velocity, slide and spin change as a
   * rigid body's would. Used when it hits someone, or by its collisions.
   */
  applyImpulse(jx: number, jz: number, px: number, pz: number): void {
    const m = this.spec.mass;
    const vx = this.vx + jx / m;
    const vz = this.vz + jz / m;
    const rx = px - this.position.x;
    const rz = pz - this.position.z;
    this.spin = MathUtils.clamp(this.spin + (rz * jx - rx * jz) / this.inertia, -MAX_SPIN, MAX_SPIN);
    this.speed = vx * this.forwardX + vz * this.forwardZ;
    this.slide = vx * this.rightX + vz * this.rightZ;
  }

  /** Sits the vehicle on the ground and tilts it to the slope under its wheels. */
  private followGround(dt: number): void {
    const g = this.ground;
    if (!g) return;
    const springs = this.springs;
    if (springs) {
      springs.update(dt, this.position.x, this.position.z, this.heading, this.car!.ax, this.car!.ay);
      this.position.y = springs.y;
      this.slopePitch = springs.pitch;
      this.slopeRoll = springs.roll;
      return;
    }
    const s = this.spec;
    const fx = this.forwardX;
    const fz = this.forwardZ;
    const half = s.wheelbase / 2;
    const side = s.track / 2;
    const front = g.heightAt(this.position.x + fx * half, this.position.z + fz * half);
    const rear = g.heightAt(this.position.x - fx * half, this.position.z - fz * half);
    // Right of the heading is (-forwardZ, forwardX).
    const right = g.heightAt(this.position.x - fz * side, this.position.z + fx * side);
    const left = g.heightAt(this.position.x + fz * side, this.position.z - fx * side);
    const pitch = Math.atan2(front - rear, s.wheelbase);
    // Real roads are cut level across a hillside; the smoothed terrain isn't, so only follow half its side slope.
    const roll = s.lean === 'bike' ? 0 : Math.atan2(right - left, s.track) * 0.5;
    const k = dt > 0 ? 1 - Math.exp(-12 * dt) : 1;
    this.slopePitch += (pitch - this.slopePitch) * k;
    this.slopeRoll += (roll - this.slopeRoll) * k;
    this.position.y = (front + rear + (s.lean === 'bike' ? front + rear : left + right)) / 4;
  }

  /**
   * Pushes the capsule out of whatever it overlaps (the deepest overlap first, a few times over)
   * and answers each contact it is moving into with an impulse: it bounces off a little, scrapes
   * along and spins if hit off its middle. Something that moves (a traffic car) is shoved by the
   * same impulse, shared by mass.
   */
  private collide(world: Obstacles): void {
    const [half, r] = this.spec.capsule;
    const hit = this.hit;
    for (let iter = 0; iter < 4; iter++) {
      const fx = this.forwardX * half;
      const fz = this.forwardZ * half;
      const x = this.position.x;
      const z = this.position.z;
      if (!world.deepest(x + fx, z + fz, x - fx, z - fz, r, hit)) return;
      const body = hit.body >= 0 ? world.bodies[hit.body] : null;
      const m = this.spec.mass;
      // Pushed apart in proportion to the other's mass (all the way out of anything fixed).
      const share = body ? body.mass / (body.mass + m) : 1;
      const depth = hit.depth + 0.002;
      this.position.x += hit.nx * depth * share;
      this.position.z += hit.nz * depth * share;
      // The velocity of each at the contact point.
      const rx = hit.px - x;
      const rz = hit.pz - z;
      const w = -this.yawRate + this.spin;
      let vx = this.vx + w * rz;
      let vz = this.vz - w * rx;
      let brx = 0;
      let brz = 0;
      if (body) {
        brx = hit.px - body.x;
        brz = hit.pz - body.z;
        vx -= body.vx + body.spin * brz;
        vz -= body.vz - body.spin * brx;
      }
      const vn = vx * hit.nx + vz * hit.nz;
      if (body) world.owner?.shove(body.id, -hit.nx * depth * (1 - share), -hit.nz * depth * (1 - share), 0, 0, hit.px, hit.pz);
      if (vn >= 0) continue; // already parting
      // Impulse along the normal (restitution), then friction along the surface, both through the contact point.
      const cr = rz * hit.nx - rx * hit.nz;
      let k = 1 / m + (cr * cr) / this.inertia;
      if (body) {
        const cb = brz * hit.nx - brx * hit.nz;
        k += 1 / body.mass + (cb * cb) / body.inertia;
      }
      // Hard knocks crumple rather than bounce: past BOUNCE m/s of closing speed the rebound grows no more (about 0.7 m/s).
      const j = (-(1 + RESTITUTION * Math.min(1, BOUNCE / Math.max(-vn, 1e-3))) * vn) / k;
      const tnx = -hit.nz;
      const tnz = hit.nx;
      const vt = vx * tnx + vz * tnz;
      const ct = rz * tnx - rx * tnz;
      let kt = 1 / m + (ct * ct) / this.inertia;
      if (body) {
        const cb = brz * tnx - brx * tnz;
        kt += 1 / body.mass + (cb * cb) / body.inertia;
      }
      const jt = MathUtils.clamp(-vt / kt, -SCRAPE * j, SCRAPE * j);
      const jx = hit.nx * j + tnx * jt;
      const jz = hit.nz * j + tnz * jt;
      this.applyImpulse(jx, jz, hit.px, hit.pz);
      if (body) world.owner?.shove(body.id, 0, 0, -jx, -jz, hit.px, hit.pz);
      const dv = Math.hypot(jx, jz) / m;
      if (dv > this.hardest) {
        this.hardest = dv;
        const kn = this.knock;
        kn.x = hit.px;
        kn.z = hit.pz;
        kn.nx = hit.nx;
        kn.nz = hit.nz;
        kn.body = body ? body.id : -1;
      }
    }
  }

  private syncModel(dt: number, steerAngle = 0): void {
    const m = this.model;
    m.root.position.copy(this.position);
    m.root.rotation.set(this.slopePitch, this.heading, this.slopeRoll, 'YXZ');
    const rolled = (this.speed * dt) / this.spec.wheelRadius;
    // The car's rear wheels may be locked by the handbrake, or spinning.
    for (let i = 0; i < m.wheels.length; i++) m.wheels[i].rotation.x -= rolled * (this.car && i > 1 ? this.car.rearSpin : 1);
    for (const s of m.steering) s.rotation.y = -steerAngle;

    const car = this.car;
    if (car) {
      this.springs?.apply(m);
      this.roll = this.springs?.lean ?? 0;
      m.lamps?.(car);
      m.animate?.(dt, this.speed, steerAngle);
      return;
    }
    if (dt > 0) {
      // Bikes lean into the turn.
      const lean = MathUtils.clamp(Math.atan((this.speed * this.yawRate) / GRAVITY), -0.6, 0.6);
      this.roll += (-lean - this.roll) * (1 - Math.exp(-6 * dt));
    }
    m.body.rotation.set(0, 0, this.roll);
    m.animate?.(dt, this.speed, steerAngle);
  }

  /** Lean angle for the camera (bikes tilt the horizon a little). */
  get leanAngle(): number {
    return this.roll;
  }
}
