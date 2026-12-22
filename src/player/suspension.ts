import { MathUtils } from 'three';
import { AXLES } from './carDynamics';
import type { VehicleModel } from './models/kit';
import type { Ground } from './vehicle';

/*
 * How the car sits on its wheels: each wheel follows the ground under it, up kerbs and all, and the
 * body rides on springs over them, squatting under throttle, diving under the brakes and leaning out
 * of corners.
 */

/** Springs of the body: stiffness (1/s²) and damping (1/s), up and down, and in pitch and roll. */
const HEAVE = { k: 170, c: 11 };
const TILT = { k: 130, c: 9.5 };
/** Radians of pitch and roll per m/s² of acceleration. */
const SQUAT = 0.0034;
const ROLL = 0.0044;
/** How fast a wheel climbs what it runs onto (1/s): a kerb isn't a jump but isn't a ramp either. */
const CLIMB = 34;
/** Travel either way, m. */
const TRAVEL = 0.055;

export class Suspension {
  /** The ground plane under the wheels: height in the middle, pitch (nose up) and roll (right side up). */
  y = 0;
  pitch = 0;
  roll = 0;
  /** The body against that plane. */
  private heave = 0;
  private heaveV = 0;
  private bodyPitch = 0;
  private bodyPitchV = 0;
  private bodyRoll = 0;
  private bodyRollV = 0;
  private readonly wheel = new Float64Array(4); // height of the ground under each
  private rideV = 0;

  constructor(private readonly ground: Ground) {}

  reset(x: number, z: number, heading: number): void {
    this.sample(x, z, heading, 1);
    this.plane();
    this.heave = this.heaveV = this.bodyPitch = this.bodyPitchV = this.bodyRoll = this.bodyRollV = this.rideV = 0;
  }

  private sample(x: number, z: number, heading: number, k: number): void {
    const [fx, fz] = [-Math.sin(heading), -Math.cos(heading)];
    const half = AXLES.track / 2;
    for (let i = 0; i < 4; i++) {
      const along = i < 2 ? AXLES.front : -AXLES.rear;
      const side = i % 2 ? half : -half;
      // Right of the heading is (-fz, fx).
      const h = this.ground.heightAt(x + fx * along - fz * side, z + fz * along + fx * side);
      this.wheel[i] += (h - this.wheel[i]) * k;
    }
  }

  private plane(): void {
    const [fl, fr, rl, rr] = this.wheel;
    const front = (fl + fr) / 2;
    const rear = (rl + rr) / 2;
    this.pitch = Math.atan2(front - rear, AXLES.front + AXLES.rear);
    this.roll = Math.atan2((fr + rr - fl - rl) / 2, AXLES.track);
    this.y = rear + ((front - rear) * AXLES.rear) / (AXLES.front + AXLES.rear);
  }

  /** `ax`, `ay`: the acceleration forward and to the right, m/s². */
  update(dt: number, x: number, z: number, heading: number, ax: number, ay: number): void {
    if (dt <= 0) return;
    const [y0, pitch0, roll0] = [this.y, this.pitch, this.roll];
    this.sample(x, z, heading, 1 - Math.exp(-CLIMB * dt));
    this.plane();
    // The body stays where it was in the world for a moment as the wheels rise under it.
    const lift = MathUtils.clamp((this.y - y0) / dt, -2, 2);
    this.heaveV -= lift - this.rideV;
    this.rideV = lift;
    this.bodyPitch -= MathUtils.clamp(this.pitch - pitch0, -0.03, 0.03) * 0.6;
    this.bodyRoll -= MathUtils.clamp(this.roll - roll0, -0.03, 0.03) * 0.6;
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    // Nose up under throttle; leaning left (left side down) turning right.
    const pitchTo = MathUtils.clamp(ax * SQUAT, -0.045, 0.04);
    const rollTo = MathUtils.clamp(ay * ROLL, -0.055, 0.055);
    for (let i = 0; i < n; i++) {
      this.heaveV += (-HEAVE.k * this.heave - HEAVE.c * this.heaveV) * h;
      this.heave = MathUtils.clamp(this.heave + this.heaveV * h, -TRAVEL, TRAVEL);
      this.bodyPitchV += (TILT.k * (pitchTo - this.bodyPitch) - TILT.c * this.bodyPitchV) * h;
      this.bodyPitch = MathUtils.clamp(this.bodyPitch + this.bodyPitchV * h, -0.07, 0.07);
      this.bodyRollV += (TILT.k * (rollTo - this.bodyRoll) - TILT.c * this.bodyRollV) * h;
      this.bodyRoll = MathUtils.clamp(this.bodyRoll + this.bodyRollV * h, -0.07, 0.07);
    }
  }

  get lean(): number {
    return this.bodyRoll;
  }

  /** Poses the body and the hubs (in the root's frame, which lies on the ground plane). */
  apply(m: VehicleModel): void {
    m.body.position.y = this.heave;
    m.body.rotation.set(this.bodyPitch, 0, this.bodyRoll);
    if (!m.suspension) return;
    for (let i = 0; i < 4; i++) {
      const hub = m.suspension[i];
      const rest = (hub.userData.restY ??= hub.position.y) as number;
      const along = i < 2 ? AXLES.front : -AXLES.rear;
      const side = i % 2 ? AXLES.track / 2 : -AXLES.track / 2;
      const plane = this.y + Math.tan(this.pitch) * along + Math.tan(this.roll) * side;
      hub.position.y = rest + MathUtils.clamp(this.wheel[i] - plane, -TRAVEL, TRAVEL);
    }
  }
}
