/**
 * How the player's car drives: an engine and a seven-speed automatic gearbox pushing the rear wheels,
 * brakes, and a tire model per axle (grip that rises with the slip angle, peaks and falls off), so
 * the car squats, washes wide, hangs its tail out on the handbrake and can be caught again. Tuned to
 * be easy from a keyboard: steering stops at the grip limit, the engine eases off when the tail slides,
 * and the front wheels point into a slide by themselves.
 *
 * Works in the car's own frame: `speed` forward, `slide` to the right (m/s), `yawRate` clockwise seen
 * from above (rad/s). No three.js here, so it can be run on its own.
 */

/** What the dynamics read and change (the Vehicle). */
export interface CarState {
  speed: number;
  slide: number;
  yawRate: number;
}

export interface CarPedals {
  throttle: number;
  brake: number;
  steer: number; // -1 left .. 1 right
  boost: boolean;
  handbrake: boolean;
}

const G = 9.81;
const FRONT = 1.161; // m from the body's middle to the front axle
const REAR = 1.49;
const WHEELBASE = FRONT + REAR;
export const AXLES = { front: FRONT, rear: REAR, track: 1.66 } as const;
const RADIUS = 0.357;
const MASS = 1560; // kg, with the driver
/** Yaw inertia over mass, m² (a box the size of the body, as the collisions reckon it). */
const SPIN_K = 2.0;
const CG_HEIGHT = 0.46;

/** Gear ratios, first to seventh, and the final drive (as published for the 458 Italia). */
const GEARS = [3.08, 2.19, 1.63, 1.29, 1.03, 0.84, 0.69];
const REVERSE_RATIO = 2.79;
const FINAL = 5.14;
const IDLE = 950;
export const REDLINE = 9000;
const SHIFT_TIME = 0.14; // s without drive between gears
/** Engine torque (N·m) at every 1000 rpm from 0. */
const TORQUE = [250, 330, 390, 435, 480, 520, 540, 525, 505, 465, 0];
const DRIVELINE = 0.88;

const TOP = 45; // m/s (162 km/h) as driven normally
const TOP_BOOST = 72; // m/s with Shift (260 km/h)
const TOP_REVERSE = 9;
/** Share of the engine used without Shift. */
const EASY = 0.72;

const LATERAL = 11.2; // m/s² of cornering grip
const TRACTION = 12; // m/s² per unit of weight on the driven axle
const BRAKES = 11.5; // m/s²
const REAR_BIAS = 1.12; // the wider rear tires' extra grip
/** Slip angles where the tires grip most (radians), front and rear. */
const PEAK_FRONT = 0.14;
const PEAK_REAR = 0.115;
const CURVE = 1.35;
const HANDBRAKE_GRIP = 0.5; // of the rear tires' sideways grip left with the wheels locked
const HANDBRAKE_DRAG = 5.5; // m/s²
const SLOPE = 0.4; // of gravity along a slope
const STEER_MAX = 0.58; // radians at a standstill

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const step = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
/** Share of an axle's grip used at a slip angle, signed: up to 1 at the peak, falling to 0.85. */
const tire = (slip: number, peak: number) => Math.sin(CURVE * Math.atan((2.32 / peak) * slip));

function torqueAt(rpm: number): number {
  const i = clamp(Math.floor(rpm / 1000), 0, TORQUE.length - 2);
  return lerp(TORQUE[i], TORQUE[i + 1], clamp(rpm / 1000 - i, 0, 1));
}

const PER_MPS = (60 / (2 * Math.PI * RADIUS)) * FINAL; // engine rpm per m/s, times the gear ratio

export class CarDynamics {
  /** 1 to 7; 0 neutral (standing), -1 reverse. */
  gear = 0;
  rpm = IDLE;
  /** The pedals as pressed (they ease in and out). */
  throttle = 0;
  brake = 0;
  reverse = false;
  handbrake = false;
  /** The front wheels' angle, radians, right positive. */
  steerAngle = 0;
  /** The acceleration felt (m/s²): forward, and to the right. */
  ax = 0;
  ay = 0;
  /** How hard the tires slide, 0..1, front and rear axle (skid marks, smoke, squeal). */
  slipFront = 0;
  slipRear = 0;
  /** How fast the rear wheels turn against the road: 0 locked, 1 rolling, more spinning. */
  rearSpin = 1;
  /** Seconds left of a gear change. */
  shifting = 0;
  private sinceShift = 1;
  private steer = 0;
  private load = 0; // the throttle of late: keeps a gear for a while after lifting off
  private drift = 0; // seconds the handbrake still counts after letting go

  reset(): void {
    this.gear = 0;
    this.rpm = IDLE;
    this.throttle = this.brake = this.steer = this.steerAngle = this.ax = this.ay = 0;
    this.slipFront = this.slipRear = this.shifting = this.load = this.drift = 0;
    this.reverse = this.handbrake = false;
  }

  /** Moves the car's velocity on by dt; returns how far it turned (radians, clockwise). `pitch`: the ground's, nose up. */
  update(s: CarState, dt: number, c: CarPedals, pitch: number): number {
    const forward = c.throttle > 0 && s.speed > -0.3;
    const wantReverse = c.brake > 0 && c.throttle === 0 && s.speed < 0.3;
    if (wantReverse) this.reverse = true;
    else if (c.throttle > 0 || s.speed > 0.3) this.reverse = false;
    const gas = forward ? c.throttle : this.reverse ? c.brake : 0;
    const stop = this.reverse ? 0 : c.throttle > 0 && !forward ? c.throttle : c.brake;
    this.throttle += clamp(gas - this.throttle, -9 * dt, 5 * dt);
    this.brake += clamp(stop - this.brake, -12 * dt, 7 * dt);
    this.load = Math.max(this.throttle, this.load - 0.5 * dt);
    this.handbrake = c.handbrake;
    this.drift = c.handbrake ? 0.7 : Math.max(0, this.drift - dt);
    this.gears(s.speed, dt, c.boost);

    // Small steps: the tires are stiff.
    const n = Math.max(1, Math.ceil(dt / 0.006));
    const h = dt / n;
    let turned = 0;
    const speed0 = s.speed;
    let side = 0;
    for (let i = 0; i < n; i++) {
      side += this.step(s, h, c, pitch) / n;
      turned += s.yawRate * h;
    }
    if (dt > 0) {
      const k = ease(14, dt);
      this.ax += (clamp((s.speed - speed0) / dt, -16, 16) - this.ax) * k;
      this.ay += (clamp(side, -16, 16) - this.ay) * k;
    }
    return turned;
  }

  private gears(speed: number, dt: number, boost: boolean): void {
    const v = Math.abs(speed);
    this.sinceShift += dt;
    this.shifting = Math.max(0, this.shifting - dt);
    if (this.reverse) this.gear = -1;
    else if (this.gear < 1) this.gear = this.throttle > 0.02 || v > 1 ? 1 : 0;
    else if (v < 0.3 && this.throttle === 0) this.gear = 0;
    else if (this.sinceShift > 0.32) {
      const now = v * PER_MPS;
      const push = this.load * this.load;
      const up = lerp(3600, boost ? 8800 : 7600, push);
      const down = lerp(2300, boost ? 6000 : 5000, push);
      let to = this.gear;
      if (to < GEARS.length && now * GEARS[to - 1] > (this.throttle > 0 ? up : 8800)) to++;
      else if (to > 1 && now * GEARS[to - 2] < down) to--;
      if (to !== this.gear) {
        this.gear = to;
        this.shifting = SHIFT_TIME;
        this.sinceShift = 0;
      }
    }
    const ratio = this.gear > 0 ? GEARS[this.gear - 1] : this.gear < 0 ? REVERSE_RATIO : 0;
    let target = Math.max(IDLE, v * PER_MPS * ratio);
    // Pulling away, the clutch lets the engine rev ahead of the wheels.
    if (Math.abs(this.gear) === 1) target = Math.max(target, lerp(IDLE, 4300, this.throttle));
    this.rpm += (Math.min(target, REDLINE) - this.rpm) * ease(this.shifting > 0 ? 16 : 22, dt);
  }

  /** One small step; returns the sideways acceleration. */
  private step(s: CarState, h: number, c: CarPedals, pitch: number): number {
    const v = Math.abs(s.speed);
    const dir = s.speed < 0 ? -1 : 1;

    // Drive.
    let drive = 0;
    const ratio = this.gear > 0 ? GEARS[this.gear - 1] : this.gear < 0 ? -REVERSE_RATIO : 0;
    const weightRear = clamp(0.58 + (this.ax * CG_HEIGHT) / (G * WHEELBASE), 0.35, 0.85);
    const traction = TRACTION * weightRear;
    const beta = v > 2 ? Math.atan2(s.slide, v) : 0; // where it's going, off its nose
    const slipR = Math.atan2(s.slide - s.yawRate * REAR, Math.max(v, 3));
    if (ratio !== 0 && this.shifting <= 0) {
      const top = this.gear < 0 ? TOP_REVERSE : c.boost ? TOP_BOOST : TOP;
      const share = this.gear < 0 ? 0.35 : c.boost ? 1 : EASY;
      // Traction control: eases off as the tail slides (less so in a drift).
      const slack = 1 - step(PEAK_REAR, 0.45, Math.abs(slipR)) * (this.drift > 0 ? 0.3 : 0.65);
      const force = (torqueAt(this.rpm) * ratio * FINAL * DRIVELINE) / RADIUS / MASS;
      drive = clamp(force * this.throttle * share * slack * clamp((top - v) / (top * 0.06), 0, 1), -traction, traction);
      // Going faster than allowed now (Shift let go): the engine holds it back.
      if (v > top + 0.5) drive = -dir * 2.5;
    }
    // What slows it: brakes, the handbrake, the engine, rolling and the air.
    let drag = 0.18 + 0.00027 * v * v + (this.throttle < 0.05 && !this.reverse ? 0.5 + (this.rpm / REDLINE) * 1.4 : 0);
    drag += this.brake * BRAKES + (c.handbrake ? HANDBRAKE_DRAG : 0);

    // Steering: a full lock at walking pace, and at speed as much as the front tires can use.
    this.steer += (c.steer - this.steer) * ease(Math.abs(c.steer) < Math.abs(this.steer) || c.steer * this.steer < 0 ? 11 : 6.5, h);
    const limit = Math.min(STEER_MAX, (WHEELBASE * LATERAL) / Math.max(v * v, 1) + PEAK_FRONT * 0.95);
    let angle = this.steer * limit;
    // In a slide the front wheels point where the car is going.
    if (s.speed > 4) angle += clamp(beta - clamp(beta, -0.05, 0.05), -0.5, 0.5) * 0.85;
    angle = clamp(angle, -STEER_MAX, STEER_MAX);
    this.steerAngle = angle;

    // The tires.
    const slipF = Math.atan2(s.slide + s.yawRate * FRONT, Math.max(v, 3)) - angle * dir;
    const shift = (this.ax * CG_HEIGHT) / (G * WHEELBASE);
    const used = Math.min(1, Math.abs(drive) / traction);
    const capF = LATERAL * (REAR / WHEELBASE - shift * 0.6) * (1 - 0.22 * this.brake);
    const capR = LATERAL * (FRONT / WHEELBASE + shift * 0.6) * REAR_BIAS * (1 - 0.18 * this.brake) * Math.sqrt(1 - 0.5 * used * used) * (c.handbrake ? HANDBRAKE_GRIP : 1);
    const fF = -capF * tire(slipF, PEAK_FRONT);
    const fR = -capR * tire(slipR, PEAK_REAR);

    // Rolling slowly the tires don't slip: the car just follows its front wheels.
    const free = c.handbrake ? step(1, 3, v) : step(1.5, 5, v + Math.abs(s.slide) * 0.5);
    const rollYaw = (s.speed * Math.tan(angle)) / WHEELBASE;
    const cosA = Math.cos(angle);
    const side = (fF * cosA + fR) * free;
    let yawAcc = ((fF * cosA * FRONT - fR * REAR) / SPIN_K) * free;
    // Stability: past what the steering asks for, a spin is damped.
    yawAcc -= s.yawRate * (this.drift > 0 ? 0.6 : 1.1 + 2.2 * step(0.15, 0.5, Math.abs(slipR))) * free;
    // Nor does a drift wind up into a spin: the farther out the tail, the more it takes.
    yawAcc -= s.yawRate * 3.2 * step(0.35, 0.95, Math.abs(beta)) * free;
    const slide0 = s.slide;
    s.slide += (side - s.speed * s.yawRate * free) * h;
    s.speed += (slide0 * s.yawRate * free + drive - G * Math.sin(pitch) * SLOPE * (v > 0.2 || this.throttle > 0 ? 1 : 0)) * h;
    // Steered front tires drag as they turn it.
    s.speed -= Math.abs(fF * Math.sin(angle)) * dir * 0.6 * free * h;
    s.speed -= Math.sign(s.speed) * Math.min(Math.abs(s.speed), drag * h);
    s.yawRate += yawAcc * h;
    const k = (1 - free) * ease(14, h);
    s.yawRate += (rollYaw - s.yawRate) * k;
    s.slide += (rollYaw * REAR * 0.5 - s.slide) * k;

    // How the tires slide, for the marks, the smoke and the squeal.
    const pace = clamp((v + Math.abs(s.slide)) / 6, 0, 1);
    const e = ease(18, h);
    const locked = c.handbrake && v > 1.5 ? 0.85 : 0;
    const spinning = used > 0.93 && v < 14 && c.boost && this.gear === 1 ? 0.6 : 0;
    const skidF = Math.max(step(0.17, 0.36, Math.abs(slipF)), this.brake > 0.9 && v > 9 ? 0.35 : 0);
    this.slipFront += (skidF * pace * free - this.slipFront) * e;
    this.slipRear += (Math.max(step(0.15, 0.34, Math.abs(slipR)) * pace * free, locked * pace, spinning) - this.slipRear) * e;
    this.rearSpin = locked ? 0 : spinning ? 1.8 : 1;
    return side;
  }
}
