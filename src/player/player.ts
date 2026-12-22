import { Group, MathUtils, Vector3, type PerspectiveCamera } from 'three';
import type { CollisionWorld } from '../world/collision';
import type { Obstacles } from '../world/obstacles';
import type { Input } from './input';
import { carBeamUniforms } from '../render/lampLight';
import { cityLightUniforms } from '../render/patches';
import { TireEffects } from './tireEffects';
import { BIKE, CAR, Vehicle, type DriveControls, type Ground } from './vehicle';
import { createBikeModel, createCarModel, emptyModel } from './vehicleModels';

export const MODES = ['walk', 'bike', 'car', 'fly'] as const;
export type Mode = (typeof MODES)[number];

export const LOOK_SPEED = 0.0022; // radians per pixel
const TURN_SPEED = 1.8; // radians per second, arrow keys when on foot or flying
const MAX_PITCH = MathUtils.degToRad(89);
const BASE_FOV = 60;

const FLY = { speed: 40, minSpeed: 5, maxSpeed: 400, boost: 4, minHeight: 1.5, response: 6 };
/** Flying speeds up with height above the ground: x1 near the ground, up to x10 at about 600 m. */
const FLY_ALTITUDE = { start: 20, per: 65, max: 10 };
const WALK = { speed: 4, run: 8, eyeHeight: 1.7, radius: 0.35, gravity: 22, jump: 6, response: 10, stride: 1.5, stepDown: 0.6 };
const FLAT: Ground = { heightAt: () => 0 };

/** Something carrying the player (the boat trip): while set, it places them each frame and the move keys walk them about on it. */
export interface Ride {
  /** Moves the player this frame (f, r: the move keys, -1 to 1); false once the ride is over. */
  carry(dt: number, f: number, r: number, player: Player): boolean;
}

/** Chase camera per vehicle: distance behind, pivot height, default pitch (down is negative). */
const CHASE = {
  car: { distance: 5.9, height: 1.12, pitch: -0.17, eye: new Vector3(-0.35, 1.0, 0.22) },
  bike: { distance: 4.5, height: 1.4, pitch: -0.18, eye: new Vector3(0, 1.68, -0.15) },
};
/** The view over the car's bonnet. */
const BONNET = new Vector3(0, 1.02, -0.98);
/** The car's chase camera: how stiffly it swings round and keeps its distance (1/s), and how far it falls back. */
const SPRING = { swing: 6.5, reach: 5, perAccel: 0.075, perSpeed: 0.016, drift: 0.4 };

/**
 * The player: on foot, on a bike, in a car, or flying. Tab cycles modes and
 * 1-4 pick one; V switches the vehicle camera between chase and first person.
 */
export class Player {
  mode: Mode = 'fly';
  /** Camera/eye position for walk and fly; vehicles keep their own position. */
  readonly position = new Vector3();
  yaw = 0; // look direction, radians, 0 = north (-Z), positive turns left
  pitch = 0;
  flySpeed = FLY.speed;
  /** The camera in a vehicle: behind it, over the bonnet (the car only), or the driver's (or rider's) eyes. */
  vehicleView: 'chase' | 'bonnet' | 'seat' = 'chase';
  /** Vertical field of view at rest, degrees; wider on portrait screens. */
  baseFov = BASE_FOV;
  /** What's carrying the player, if anything (they fly along with it, looking freely). */
  ride: Ride | null = null;
  readonly vehicles = new Group();
  /** Everything solid a car or bike can't pass through (and the traffic's cars, which block walkers too). */
  obstacles: Obstacles | null = null;

  /** While set the controls do nothing (a drive has just ended in a crash). */
  hold = false;
  /** Changes what the driver's controls do to a damaged car (world/crash/playerCrash.ts). */
  handicap: ((c: DriveControls, v: Vehicle) => void) | null = null;
  private readonly controls: DriveControls = { throttle: 0, brake: 0, steer: 0, boost: false, handbrake: false };

  readonly car: Vehicle;
  readonly bike: Vehicle;
  private unstickAge = 0;
  private readonly velocity = new Vector3();
  private readonly wish = new Vector3();
  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private grounded = false;
  private bobPhase = 0;
  private bobAmount = 0;
  private running = false;

  // Vehicle camera state: look offset from the heading, eased back when idle.
  private orbitYaw = 0;
  private orbitPitch = 0;
  private lookIdle = 0;
  private chaseYaw = 0; // smoothed camera azimuth
  private readonly chasePos = new Vector3();
  private chaseReady = false;
  // The car's chase camera rides on springs.
  private swingV = 0;
  private reach = 0;
  private reachV = 0;
  private pivotY = 0;
  /** Skid marks and smoke. */
  readonly tires: TireEffects;
  /** The horn is held down. */
  horn = false;
  private readonly tmp = new Vector3();
  private readonly feet = { x: 0, z: 0 };
  private travel: {
    from: Vector3;
    to: Vector3;
    fromYaw: number;
    dyaw: number;
    fromPitch: number;
    toPitch: number;
    lift: number;
    t: number;
    duration: number;
  } | null = null;

  constructor(
    private readonly collision: CollisionWorld | null,
    private readonly ground: Ground = FLAT,
  ) {
    this.car = new Vehicle(CAR, emptyModel(), ground);
    this.bike = new Vehicle(BIKE, createBikeModel(), ground);
    this.car.model.root.visible = false;
    this.bike.model.root.visible = false;
    this.tires = new TireEffects(ground);
    this.vehicles.add(this.car.model.root, this.bike.model.root, this.tires.group);
  }

  get firstPersonInVehicles(): boolean {
    return this.vehicleView !== 'chase';
  }

  set firstPersonInVehicles(on: boolean) {
    this.vehicleView = on ? 'seat' : 'chase';
  }

  /** The car or bike the player is on, if any. */
  get vehicle(): Vehicle | null {
    return this.mode === 'car' ? this.car : this.mode === 'bike' ? this.bike : null;
  }

  /** Flying speed after the boost for height above the ground, m/s. */
  get effectiveFlySpeed(): number {
    const above = this.position.y - Math.max(this.ground.heightAt(this.position.x, this.position.z), 0);
    return this.flySpeed * MathUtils.clamp(1 + (above - FLY_ALTITUDE.start) / FLY_ALTITUDE.per, 1, FLY_ALTITUDE.max);
  }

  /**
   * Hands the camera to direct manipulation (touch gestures): stops a menu
   * flight and any drift, and takes off if on the ground.
   */
  takeControl(): void {
    this.travel = null;
    this.ride = null;
    if (this.mode !== 'fly') this.setMode('fly');
    this.velocity.set(0, 0, 0);
  }

  /** True while flying to a place picked from the menu. */
  get travelling(): boolean {
    return this.travel !== null;
  }

  /**
   * Flies smoothly to a view: (x, z), `eye` meters above the ground there,
   * looking along yaw and pitch (radians). The path arcs up for long trips.
   */
  flyTo(x: number, z: number, eye: number, yaw: number, pitch: number): void {
    this.setMode('fly');
    const to = new Vector3(x, Math.max(this.ground.heightAt(x, z), 0) + eye, z);
    const dist = to.distanceTo(this.position);
    let dyaw = (yaw - this.yaw) % (Math.PI * 2);
    if (dyaw > Math.PI) dyaw -= Math.PI * 2;
    if (dyaw < -Math.PI) dyaw += Math.PI * 2;
    this.travel = {
      from: this.position.clone(),
      to,
      fromYaw: this.yaw,
      dyaw,
      fromPitch: this.pitch,
      toPitch: pitch,
      lift: Math.min(dist * 0.22, 450),
      t: 0,
      duration: MathUtils.clamp(1.6 + dist / 1400, 1.6, 6),
    };
    this.velocity.set(0, 0, 0);
  }

  private updateTravel(dt: number): void {
    const tr = this.travel!;
    tr.t = Math.min(tr.t + dt / tr.duration, 1);
    const k = tr.t * tr.t * tr.t * (tr.t * (tr.t * 6 - 15) + 10); // smootherstep
    this.position.lerpVectors(tr.from, tr.to, k);
    this.position.y += Math.sin(Math.PI * k) * tr.lift;
    this.yaw = tr.fromYaw + tr.dyaw * k;
    this.pitch = tr.fromPitch + (tr.toPitch - tr.fromPitch) * k;
    if (tr.t >= 1) this.travel = null;
  }

  /** Speed for the HUD, m/s. */
  get speed(): number {
    const v = this.vehicle;
    return v ? Math.abs(v.speed) : Math.hypot(this.velocity.x, this.velocity.z);
  }

  get isRunning(): boolean {
    return this.mode === 'walk' && this.running && this.speed > 1;
  }

  /** Where the player is on the ground, for traffic to give way to; false while flying. */
  groundPosition(out: Vector3): boolean {
    if (this.mode === 'fly') return false;
    const v = this.vehicle;
    out.copy(v ? v.position : this.position);
    return true;
  }

  /** Where the player is on the ground (x, z) and which way they face, in any mode. */
  private groundSpot(): { x: number; z: number; heading: number } {
    const v = this.vehicle;
    if (v) return { x: v.position.x, z: v.position.z, heading: v.heading };
    return { x: this.position.x, z: this.position.z, heading: this.yaw };
  }

  /** Multiplies the fly speed setting (the menu's - and + buttons), within its limits. */
  scaleFlySpeed(factor: number): void {
    this.flySpeed = MathUtils.clamp(this.flySpeed * factor, FLY.minSpeed, FLY.maxSpeed);
  }

  /** Gets on a ride on foot (out of any vehicle), carried by it until it lets go or the mode changes. */
  board(ride: Ride): void {
    this.setMode('walk');
    this.travel = null;
    this.velocity.set(0, 0, 0);
    this.bobAmount = 0;
    this.ride = ride;
  }

  setMode(mode: Mode): void {
    this.ride = null;
    if (mode === this.mode) return;
    this.travel = null;
    const from = this.groundSpot();
    const previousVehicle = this.vehicle;
    const lookYaw = previousVehicle ? previousVehicle.heading + this.orbitYaw : this.yaw;
    const wasFlying = this.mode === 'fly';
    if (previousVehicle) previousVehicle.model.root.visible = false;

    this.mode = mode;
    this.velocity.set(0, 0, 0);
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.chaseReady = false;

    if (mode === 'walk') {
      this.feet.x = from.x;
      this.feet.z = from.z;
      this.collision?.findFreeSpot(this.feet, WALK.radius + 0.1);
      this.position.set(this.feet.x, this.ground.heightAt(this.feet.x, this.feet.z) + WALK.eyeHeight, this.feet.z);
      this.yaw = lookYaw;
      this.pitch = 0;
      this.grounded = true;
    } else if (mode === 'fly') {
      // Take off from where the camera is, so the switch feels continuous.
      if (previousVehicle) {
        this.position.copy(this.chasePos);
        this.yaw = this.chaseYaw;
        this.pitch = CHASE[previousVehicle === this.car ? 'car' : 'bike'].pitch;
      } else {
        this.position.y += 2;
      }
    } else {
      const v = this.vehicle!;
      // Driving before the car's own model has arrived: a plain one until it does.
      if (v === this.car && !v.model.wheels.length) v.setModel(createCarModel());
      // Coming down from the sky, land facing where we were looking.
      v.place(from.x, from.z, wasFlying ? this.yaw : lookYaw, this.obstacles);
      v.model.root.visible = true;
      this.chaseYaw = v.heading;
    }
  }

  /** Puts the player in the car afresh, standing at (x, z). */
  newCar(x: number, z: number, heading: number): void {
    if (this.mode !== 'car') this.setMode('car');
    this.car.place(x, z, heading, this.obstacles);
    this.car.model.root.visible = true;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.chaseReady = false;
  }

  update(dt: number, input: Input): void {
    if (this.hold) {
      this.horn = false;
      input.consumeLook();
      input.consumeWheel();
      return;
    }
    if (this.ride && (input.wasPressed('Tab') || MODES.some((_, i) => input.wasPressed(`Digit${i + 1}`)))) this.ride = null;
    if (input.wasPressed('Tab')) this.setMode(MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]);
    MODES.forEach((m, i) => {
      if (input.wasPressed(`Digit${i + 1}`)) this.setMode(m);
    });
    if (input.wasPressed('KeyV')) {
      this.vehicleView = this.vehicleView === 'seat' ? 'chase' : this.vehicleView === 'chase' && this.mode === 'car' ? 'bonnet' : 'seat';
      this.chaseReady = false;
    }

    const look = input.consumeLook();
    const wheel = input.consumeWheel();
    const f = (input.isDown('KeyW', 'ArrowUp') ? 1 : 0) - (input.isDown('KeyS', 'ArrowDown') ? 1 : 0) + input.stick.y;
    const r = (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0) + input.stick.x;
    if (this.travel) {
      // Any move key takes the controls back mid-flight.
      if (f || r || input.isDown('KeyE', 'KeyQ', 'Space', 'KeyC', 'ArrowLeft', 'ArrowRight')) this.travel = null;
      else {
        this.updateTravel(dt);
        return;
      }
    }
    const turn = (input.isDown('ArrowLeft') ? 1 : 0) - (input.isDown('ArrowRight') ? 1 : 0);
    const fast = input.isDown('ShiftLeft', 'ShiftRight');
    if (this.ride) {
      this.yaw += turn * TURN_SPEED * dt - look.x * LOOK_SPEED;
      this.pitch = MathUtils.clamp(this.pitch - look.y * LOOK_SPEED, -MAX_PITCH, MAX_PITCH);
      if (!this.ride.carry(dt, f, r, this)) this.ride = null;
      return;
    }

    const v = this.vehicle;
    this.horn = v === this.car && input.isDown('KeyH');
    if (v) {
      // Something new may have appeared round a standing car (the solid things are found in the background): out of it.
      if (this.obstacles && (this.unstickAge += dt) > 0.5) {
        this.unstickAge = 0;
        v.unstick(this.obstacles);
      }
      const c = this.controls;
      c.throttle = MathUtils.clamp(f, 0, 1);
      c.brake = MathUtils.clamp(-f, 0, 1);
      c.steer = MathUtils.clamp(r - turn, -1, 1);
      c.boost = fast;
      c.handbrake = input.isDown('Space');
      this.handicap?.(c, v);
      v.update(dt, c, this.obstacles);
      this.updateVehicleLook(dt, look);
      return;
    }

    this.yaw += turn * TURN_SPEED * dt - look.x * LOOK_SPEED;
    this.pitch = MathUtils.clamp(this.pitch - look.y * LOOK_SPEED, -MAX_PITCH, MAX_PITCH);
    if (this.mode === 'fly') {
      const keys = (input.wasPressed('Equal') || input.wasPressed('NumpadAdd') ? 1 : 0) - (input.wasPressed('Minus') || input.wasPressed('NumpadSubtract') ? 1 : 0);
      if (wheel || keys) this.flySpeed = MathUtils.clamp(this.flySpeed * 1.25 ** -wheel * 1.5 ** keys, FLY.minSpeed, FLY.maxSpeed);
      const u = (input.isDown('KeyE', 'Space') ? 1 : 0) - (input.isDown('KeyQ', 'KeyC') ? 1 : 0);
      this.fly(dt, f, r, u, fast);
    } else {
      this.walk(dt, f, r, input.wasPressed('Space'), fast || input.stick.run);
    }
  }

  /** In vehicles the mouse orbits the camera; it drifts back behind the vehicle when idle. */
  private updateVehicleLook(dt: number, look: { x: number; y: number }): void {
    if (look.x || look.y) {
      this.orbitYaw = MathUtils.clamp(this.orbitYaw - look.x * LOOK_SPEED, -Math.PI, Math.PI);
      this.orbitPitch = MathUtils.clamp(this.orbitPitch - look.y * LOOK_SPEED, -0.6, 1.0);
      this.lookIdle = 0;
    } else {
      this.lookIdle += dt;
    }
    if (this.lookIdle > 1.2 && this.speed > 1) {
      const k = 1 - Math.exp(-2.5 * dt);
      this.orbitYaw -= this.orbitYaw * k;
      this.orbitPitch -= this.orbitPitch * k;
    }
  }

  private fly(dt: number, f: number, r: number, u: number, fast: boolean): void {
    const cp = Math.cos(this.pitch);
    this.forward.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.wish.set(0, 0, 0).addScaledVector(this.forward, f).addScaledVector(this.right, r);
    this.wish.y += u;
    if (this.wish.lengthSq() > 1) this.wish.normalize();
    this.wish.multiplyScalar(this.effectiveFlySpeed * (fast ? FLY.boost : 1));

    // Ease toward the wished velocity for smooth starts and stops.
    this.velocity.lerp(this.wish, 1 - Math.exp(-FLY.response * dt));
    this.position.addScaledVector(this.velocity, dt);
    const floor = Math.max(this.ground.heightAt(this.position.x, this.position.z), 0) + FLY.minHeight;
    if (this.position.y < floor) {
      this.position.y = floor;
      this.velocity.y = Math.max(this.velocity.y, 0);
    }
  }

  private walk(dt: number, f: number, r: number, jump: boolean, fast: boolean): void {
    this.running = fast;
    // Horizontal movement follows yaw only.
    this.forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.wish.set(0, 0, 0).addScaledVector(this.forward, f).addScaledVector(this.right, r);
    if (this.wish.lengthSq() > 1) this.wish.normalize();
    this.wish.multiplyScalar(fast ? WALK.run : WALK.speed);

    const k = 1 - Math.exp(-WALK.response * (this.grounded ? 1 : 0.2) * dt);
    this.velocity.x += (this.wish.x - this.velocity.x) * k;
    this.velocity.z += (this.wish.z - this.velocity.z) * k;

    if (jump && this.grounded) {
      this.velocity.y = WALK.jump;
      this.grounded = false;
    }
    this.velocity.y -= WALK.gravity * dt;

    // Move horizontally in small substeps so fast movement can't tunnel through thin walls.
    const dx = this.velocity.x * dt;
    const dz = this.velocity.z * dt;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.1));
    this.feet.x = this.position.x;
    this.feet.z = this.position.z;
    for (let i = 0; i < steps; i++) {
      this.feet.x += dx / steps;
      this.feet.z += dz / steps;
      this.collision?.resolveCircle(this.feet, WALK.radius);
      // The traffic's cars block the way too.
      this.obstacles?.pushOutOfBodies(this.feet, WALK.radius);
      // And posts, trunks, benches, railings: whatever stands at that height.
      this.obstacles?.pushOutOfSolids(this.feet, WALK.radius);
    }
    this.position.x = this.feet.x;
    this.position.z = this.feet.z;

    // Land on the ground; walking downhill keeps your feet on it instead of hopping.
    const eye = this.ground.heightAt(this.position.x, this.position.z) + WALK.eyeHeight;
    this.position.y += this.velocity.y * dt;
    const stick = this.grounded && this.velocity.y <= 0 && this.position.y - eye < WALK.stepDown;
    if (this.position.y <= eye || stick) {
      this.position.y = eye;
      this.velocity.y = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    // A gentle head bob, one cycle per two strides, only while moving on the ground.
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    this.bobPhase += (speed / WALK.stride) * Math.PI * dt;
    const target = this.grounded ? Math.min(speed / WALK.run, 1) : 0;
    this.bobAmount += (target - this.bobAmount) * (1 - Math.exp(-8 * dt));
  }

  applyTo(camera: PerspectiveCamera, dt: number): void {
    const v = this.vehicle;
    let fov = this.baseFov;
    if (!v) {
      camera.position.copy(this.position);
      if (this.mode === 'walk') camera.position.y += Math.sin(this.bobPhase * 2) * 0.04 * this.bobAmount;
      camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
      if (this.isRunning) fov += 4 * this.bobAmount;
    } else {
      const chase = CHASE[v === this.car ? 'car' : 'bike'];
      const seat = this.vehicleView === 'seat' || (this.vehicleView === 'bonnet' && v !== this.car);
      for (const o of v.model.hideInFirstPerson) o.visible = !seat;
      v.model.setInside?.(seat);
      if (this.firstPersonInVehicles) this.firstPerson(camera, v, seat ? chase.eye : BONNET);
      else if (v.car) this.springChase(camera, v, chase, dt);
      else this.chase(camera, v, chase, dt);
      // A hard knock shakes the camera (it springs back).
      camera.position.add(v.jolt);
      fov += v === this.car ? 15 * Math.min(Math.abs(v.speed) / 60, 1) ** 0.8 : 6 * Math.min(Math.abs(v.speed) / v.spec.maxSpeed, 1.4);
    }
    this.headlights();
    this.tires.update(dt, v === this.car ? v : null, (window.innerHeight * window.devicePixelRatio) / (2 * Math.tan(MathUtils.degToRad(camera.fov) / 2)));
    // A wider view at speed makes motion feel faster.
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov += (fov - camera.fov) * (1 - Math.exp(-4 * dt));
      camera.updateProjectionMatrix();
    }
  }

  /** The car's headlights light what's ahead of it after dark. */
  private headlights(): void {
    const beam = carBeamUniforms.carBeam.value;
    const night = cityLightUniforms.cityLights.value;
    if (this.mode !== 'car' || this.hold || night <= 0) {
      beam.w = 0;
      return;
    }
    const v = this.car;
    beam.set(v.position.x + v.forwardX * 1.95, v.position.y + 0.66, v.position.z + v.forwardZ * 1.95, 8);
    carBeamUniforms.carBeamDir.value.set(v.forwardX, Math.sin(v.groundPitch), v.forwardZ);
  }

  private firstPerson(camera: PerspectiveCamera, v: Vehicle, eye: Vector3): void {
    // The eye point rides with the vehicle body.
    v.model.body.updateWorldMatrix(true, false);
    this.tmp.copy(eye).applyMatrix4(v.model.body.matrixWorld);
    camera.position.copy(this.tmp);
    const pitch = this.orbitPitch + v.groundPitch * Math.cos(this.orbitYaw) - (v.car ? 0.05 : 0);
    camera.rotation.set(pitch, v.heading + this.orbitYaw, v.leanAngle * 0.5, 'YXZ');
    this.chasePos.copy(camera.position);
    this.chaseYaw = v.heading + this.orbitYaw;
  }

  /**
   * Behind the car on springs: it swings after the car's turns and a little past them, looks partly
   * where a drift is going, and falls back as the car pulls away, catching up as it settles.
   */
  private springChase(camera: PerspectiveCamera, v: Vehicle, c: (typeof CHASE)['car'], dt: number): void {
    const going = v.speed > 4 ? Math.atan2(v.slide, v.speed) : 0;
    const targetYaw = v.heading + this.orbitYaw - MathUtils.clamp(going, -0.9, 0.9) * SPRING.drift;
    const wanted = c.distance + MathUtils.clamp(v.car!.ax * SPRING.perAccel, -0.7, 0.9) + Math.abs(v.speed) * SPRING.perSpeed;
    if (!this.chaseReady) {
      this.chaseYaw = targetYaw;
      this.swingV = this.reachV = 0;
      this.reach = wanted;
      this.pivotY = v.position.y;
    }
    const n = Math.max(1, Math.ceil(dt / 0.01));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const off = targetYaw - this.chaseYaw;
      const delta = Math.atan2(Math.sin(off), Math.cos(off));
      const w = SPRING.swing;
      this.swingV += (w * w * delta - 2 * 0.86 * w * this.swingV) * h;
      this.chaseYaw += this.swingV * h;
      const q = SPRING.reach;
      this.reachV += (q * q * (wanted - this.reach) - 2 * 0.8 * q * this.reachV) * h;
      this.reach += this.reachV * h;
    }
    // Kerbs shake the car, not the camera.
    this.pivotY += (v.position.y - this.pivotY) * (1 - Math.exp(-11 * dt));
    this.placeChase(camera, v.position.x, this.pivotY + c.height, v.position.z, this.reach, MathUtils.clamp(c.pitch + this.orbitPitch, -1.2, 0.5));
  }

  private chase(camera: PerspectiveCamera, v: Vehicle, c: (typeof CHASE)['car'], dt: number): void {
    // Swing smoothly around behind the vehicle (shortest way round).
    const targetYaw = v.heading + this.orbitYaw;
    if (!this.chaseReady) this.chaseYaw = targetYaw;
    const delta = Math.atan2(Math.sin(targetYaw - this.chaseYaw), Math.cos(targetYaw - this.chaseYaw));
    this.chaseYaw += delta * (1 - Math.exp(-5 * dt));

    const pitch = MathUtils.clamp(c.pitch + this.orbitPitch, -1.2, 0.5);
    this.placeChase(camera, v.position.x, v.position.y + c.height, v.position.z, c.distance, pitch);
  }

  /** Puts the camera `distance` behind the pivot along chaseYaw, clear of walls and the ground, looking at it. */
  private placeChase(camera: PerspectiveCamera, pivotX: number, pivotY: number, pivotZ: number, distance: number, pitch: number): void {
    const horizontal = Math.cos(pitch) * distance;
    let cx = pivotX + Math.sin(this.chaseYaw) * horizontal;
    let cz = pivotZ + Math.cos(this.chaseYaw) * horizontal;

    // Pull in if a building is between the vehicle and the camera.
    if (this.collision) {
      const t = this.collision.raycast(pivotX, pivotZ, cx, cz);
      if (t < 1) {
        const k = Math.max(t - 0.6 / distance, 0.05);
        cx = pivotX + (cx - pivotX) * k;
        cz = pivotZ + (cz - pivotZ) * k;
      }
    }
    // Stay above the ground (on a downhill the camera behind is higher up the slope).
    const cy = Math.max(pivotY - Math.sin(pitch) * distance, this.ground.heightAt(cx, cz) + 0.4);
    this.chasePos.set(cx, cy, cz);
    this.chaseReady = true;
    camera.position.copy(this.chasePos);
    camera.lookAt(pivotX, pivotY, pivotZ);
  }

  /** Ground position and facing, for the shareable view link. */
  get viewState(): { mode: Mode; x: number; y: number; z: number; yaw: number; pitch: number } {
    const v = this.vehicle;
    if (v) return { mode: this.mode, x: v.position.x, y: 0, z: v.position.z, yaw: v.heading, pitch: 0 };
    return { mode: this.mode, x: this.position.x, y: this.position.y, z: this.position.z, yaw: this.yaw, pitch: this.pitch };
  }

  /** Restores a view from a link. */
  restore(mode: Mode, x: number, y: number, z: number, yaw: number, pitch: number): void {
    this.travel = null;
    this.ride = null;
    this.mode = 'fly';
    this.position.set(x, y, z);
    this.yaw = yaw;
    this.pitch = pitch;
    if (mode !== 'fly') this.setMode(mode);
    if (mode === 'walk') this.pitch = pitch;
  }
}

