import { MathUtils, Vector3, type PerspectiveCamera } from 'three';
import type { CollisionWorld } from '../world/collision';
import type { Input } from './input';

export type Mode = 'fly' | 'walk';

const LOOK_SPEED = 0.0022; // radians per pixel
const TURN_SPEED = 1.8; // radians per second, arrow keys
const MAX_PITCH = MathUtils.degToRad(89);

const FLY = { speed: 30, minSpeed: 5, maxSpeed: 400, boost: 4, minHeight: 1.5, response: 6 };
const WALK = { speed: 4, run: 9, eyeHeight: 1.7, radius: 0.35, gravity: 22, jump: 6, response: 10 };
const MAX_STEP = 0.1; // meters per collision substep

/**
 * First-person player with two modes: free flight (no collision) and walking
 * on the ground with gravity and building collision.
 */
export class Player {
  mode: Mode = 'fly';
  /** Camera position. In walk mode this is the eyes, WALK.eyeHeight above the feet. */
  readonly position = new Vector3();
  yaw = 0; // radians, 0 = looking north (-Z), positive turns left
  pitch = 0;
  flySpeed = FLY.speed;

  private readonly velocity = new Vector3();
  private readonly wish = new Vector3();
  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private grounded = false;

  constructor(private readonly collision: CollisionWorld | null) {}

  setMode(mode: Mode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.velocity.set(0, 0, 0);
    if (mode === 'walk') {
      const feet = { x: this.position.x, z: this.position.z };
      this.collision?.moveOutside(feet, WALK.radius);
      this.position.set(feet.x, WALK.eyeHeight, feet.z);
      this.grounded = true;
    } else {
      this.position.y += 2;
    }
  }

  update(dt: number, input: Input): void {
    if (input.wasPressed('KeyF')) this.setMode(this.mode === 'fly' ? 'walk' : 'fly');

    const look = input.consumeLook();
    let turn = 0;
    if (input.isDown('ArrowLeft')) turn += 1;
    if (input.isDown('ArrowRight')) turn -= 1;
    this.yaw += turn * TURN_SPEED * dt - look.x * LOOK_SPEED;
    this.pitch = MathUtils.clamp(this.pitch - look.y * LOOK_SPEED, -MAX_PITCH, MAX_PITCH);

    const wheel = input.consumeWheel();
    if (wheel) this.flySpeed = MathUtils.clamp(this.flySpeed * 1.25 ** -wheel, FLY.minSpeed, FLY.maxSpeed);

    // Movement intent in local axes: x = right, y = up, z = forward.
    const f = (input.isDown('KeyW', 'ArrowUp') ? 1 : 0) - (input.isDown('KeyS', 'ArrowDown') ? 1 : 0);
    const r = (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0);
    const u = (input.isDown('KeyE', 'Space') ? 1 : 0) - (input.isDown('KeyQ', 'KeyC') ? 1 : 0);
    const fast = input.isDown('ShiftLeft', 'ShiftRight');

    if (this.mode === 'fly') this.fly(dt, f, r, u, fast);
    else this.walk(dt, f, r, input.wasPressed('Space'), fast);
  }

  private fly(dt: number, f: number, r: number, u: number, fast: boolean): void {
    const cp = Math.cos(this.pitch);
    this.forward.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.wish.set(0, 0, 0).addScaledVector(this.forward, f).addScaledVector(this.right, r);
    this.wish.y += u;
    if (this.wish.lengthSq() > 1) this.wish.normalize();
    this.wish.multiplyScalar(this.flySpeed * (fast ? FLY.boost : 1));

    // Ease toward the wished velocity for smooth starts and stops.
    this.velocity.lerp(this.wish, 1 - Math.exp(-FLY.response * dt));
    this.position.addScaledVector(this.velocity, dt);
    if (this.position.y < FLY.minHeight) {
      this.position.y = FLY.minHeight;
      this.velocity.y = Math.max(this.velocity.y, 0);
    }
  }

  private walk(dt: number, f: number, r: number, jump: boolean, fast: boolean): void {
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
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / MAX_STEP));
    const feet = { x: this.position.x, z: this.position.z };
    for (let i = 0; i < steps; i++) {
      feet.x += dx / steps;
      feet.z += dz / steps;
      this.collision?.resolveCircle(feet, WALK.radius);
    }
    this.position.x = feet.x;
    this.position.z = feet.z;

    // Flat ground at y = 0 until real terrain arrives.
    this.position.y += this.velocity.y * dt;
    if (this.position.y <= WALK.eyeHeight) {
      this.position.y = WALK.eyeHeight;
      this.velocity.y = 0;
      this.grounded = true;
    }
  }

  applyTo(camera: PerspectiveCamera): void {
    camera.position.copy(this.position);
    camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }
}
