import { MathUtils, Vector3 } from 'three';
import type { CollisionWorld } from '../world/collision';
import type { VehicleModel } from './vehicleModels';

export interface VehicleSpec {
  maxSpeed: number; // m/s forward
  boostSpeed: number; // m/s with Shift
  reverseSpeed: number; // m/s
  accel: number; // m/s² at low speed
  brake: number; // m/s²
  coast: number; // m/s² rolling slowdown with no input
  wheelbase: number; // m
  steerLow: number; // max steering angle at a standstill, radians
  steerHigh: number; // max steering angle at top speed, radians
  grip: number; // max sideways acceleration in a turn, m/s² (caps turn rate at speed)
  wheelRadius: number;
  /** Collision circles along the vehicle's length: [offset forward (m), radius]. */
  colliders: [number, number][];
  /** Body roll per unit of lateral acceleration (car), or lean like a bike. */
  lean: 'roll' | 'bike';
}

export const CAR: VehicleSpec = {
  maxSpeed: 26, boostSpeed: 38, reverseSpeed: 7, accel: 7, brake: 14, coast: 1.5,
  wheelbase: 2.7, steerLow: 0.6, steerHigh: 0.12, grip: 12, wheelRadius: 0.34,
  colliders: [[1.3, 0.92], [-1.3, 0.92]], lean: 'roll',
};

export const BIKE: VehicleSpec = {
  maxSpeed: 7.5, boostSpeed: 11, reverseSpeed: 1.5, accel: 3, brake: 7, coast: 0.6,
  wheelbase: 1.04, steerLow: 0.7, steerHigh: 0.2, grip: 6, wheelRadius: 0.34,
  colliders: [[0, 0.45]], lean: 'bike',
};

export interface DriveControls {
  throttle: number; // 0..1
  brake: number; // 0..1, reverses when stopped
  steer: number; // -1 (left) .. 1 (right)
  boost: boolean;
  handbrake: boolean;
}

const GRAVITY = 9.81;
const BOUNCE = 0.25; // fraction of speed into a wall that bounces back

/** Arcade vehicle: kinematic bicycle model with speed-sensitive steering. */
export class Vehicle {
  readonly position = new Vector3(); // on the ground
  heading = 0; // yaw, 0 = facing north (-Z)
  speed = 0; // m/s along heading, negative when reversing
  private steer = 0; // smoothed -1..1
  private yawRate = 0;
  private roll = 0;
  private pitch = 0;
  private lastSpeed = 0;
  private readonly probe = { x: 0, z: 0 };

  constructor(
    readonly spec: VehicleSpec,
    readonly model: VehicleModel,
  ) {}

  /** Places the vehicle, nudging it out of buildings and the sea. */
  place(x: number, z: number, heading: number, collision: CollisionWorld | null): void {
    this.position.set(x, 0, z);
    this.heading = heading;
    this.speed = 0;
    this.steer = 0;
    if (collision) {
      // Find open ground with room for the whole vehicle.
      this.probe.x = x;
      this.probe.z = z;
      const [offset, radius] = this.spec.colliders[0];
      collision.findFreeSpot(this.probe, Math.abs(offset) + radius + 0.3);
      this.position.x = this.probe.x;
      this.position.z = this.probe.z;
    }
    this.syncModel(0);
  }

  get forwardX(): number {
    return -Math.sin(this.heading);
  }

  get forwardZ(): number {
    return -Math.cos(this.heading);
  }

  update(dt: number, c: DriveControls, collision: CollisionWorld | null): void {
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

    // Steering eases in and out, and tightens as speed rises.
    this.steer += (c.steer - this.steer) * (1 - Math.exp(-8 * dt));
    const t = Math.min(Math.abs(this.speed) / s.maxSpeed, 1);
    const angle = this.steer * MathUtils.lerp(s.steerLow, s.steerHigh, t);
    // Turn rate from the steering geometry, capped by grip; the handbrake lets the tail slide out.
    const maxYaw = (s.grip * (c.handbrake ? 1.8 : 1)) / Math.max(Math.abs(this.speed), 0.1);
    this.yawRate = MathUtils.clamp((this.speed / s.wheelbase) * Math.tan(angle) * (c.handbrake ? 1.5 : 1), -maxYaw, maxYaw);
    this.heading -= this.yawRate * dt; // steering right turns clockwise (yaw decreases)

    // Move in small steps, resolving collisions as we go.
    const dist = this.speed * dt;
    const steps = Math.max(1, Math.ceil(Math.abs(dist) / 0.2));
    for (let i = 0; i < steps; i++) {
      this.position.x += (this.forwardX * dist) / steps;
      this.position.z += (this.forwardZ * dist) / steps;
      if (collision) this.collide(collision);
    }

    this.syncModel(dt, angle);
  }

  /** Pushes each collision circle out of walls; hitting a wall soaks up speed. */
  private collide(collision: CollisionWorld): void {
    for (const [offset, radius] of this.spec.colliders) {
      this.probe.x = this.position.x + this.forwardX * offset;
      this.probe.z = this.position.z + this.forwardZ * offset;
      const bx = this.probe.x;
      const bz = this.probe.z;
      collision.resolveCircle(this.probe, radius);
      const dx = this.probe.x - bx;
      const dz = this.probe.z - bz;
      const push = Math.hypot(dx, dz);
      if (push < 1e-6) continue;
      this.position.x += dx;
      this.position.z += dz;
      // How directly we drove into the wall: 1 head-on, 0 sliding along it.
      const into = -(this.forwardX * dx + this.forwardZ * dz) / push * Math.sign(this.speed || 1);
      if (into > 0) this.speed *= 1 - into * (1 + BOUNCE) * 0.5;
    }
  }

  private syncModel(dt: number, steerAngle = 0): void {
    const m = this.model;
    m.root.position.copy(this.position);
    m.root.rotation.set(0, this.heading, 0);
    for (const w of m.wheels) w.rotation.x -= (this.speed * dt) / this.spec.wheelRadius;
    for (const s of m.steering) s.rotation.y = -steerAngle;

    if (dt > 0) {
      const lateral = this.speed * this.yawRate; // centripetal acceleration
      const longitudinal = (this.speed - this.lastSpeed) / dt;
      this.lastSpeed = this.speed;
      const k = 1 - Math.exp(-6 * dt);
      if (this.spec.lean === 'bike') {
        // Bikes lean into the turn.
        const lean = MathUtils.clamp(Math.atan(lateral / GRAVITY), -0.6, 0.6);
        this.roll += (-lean - this.roll) * k;
        this.pitch = 0;
      } else {
        // Cars roll out of the turn and squat or dive a little.
        this.roll += (MathUtils.clamp(lateral * 0.008, -0.06, 0.06) - this.roll) * k;
        this.pitch += (MathUtils.clamp(longitudinal * 0.004, -0.04, 0.04) - this.pitch) * k;
      }
    }
    m.body.rotation.set(this.pitch, 0, this.roll);
  }

  /** Lean angle for the camera (bikes tilt the horizon a little). */
  get leanAngle(): number {
    return this.roll;
  }
}
