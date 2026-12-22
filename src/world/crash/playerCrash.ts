import { Vector3, type Camera, type PerspectiveCamera } from 'three';
import type { DriveControls, Knock, Vehicle } from '../../player/vehicle';
import type { Player } from '../../player/player';
import { WINTER } from '../../render/lighting';
import { TONE_LOOK, type PostProcessing } from '../../render/post';
import { seasonUniforms } from '../../render/season';
import type { CollisionWorld } from '../collision';
import type { Terrain } from '../terrain';
import type { Wreck } from './wrecks';

/** The change of speed (m/s) that kills: head-on into something solid at just under 50 km/h. */
const FATAL = 14;
/** Wear from a knock: none below the first (m/s); one knock of the second's more takes a whole car. */
const WEAR = [2, 13];
/** Wear from which it drives worse. */
const LIMPS = 0.4;

/** Seconds (of real time) into the end of a drive: when time runs normally again, the line shows, it can be cut short, the screen darkens, the next car is there. */
const SLOW = 1.7;
const LINE = 1.2;
const CUT = 2.4;
const DARK = 5.4;
const NEXT = DARK + 0.55;
/** Seconds the dark takes to lift over the new car. */
const LIFT = 0.8;

type State = 'driving' | 'ending';

export interface Endings {
  /** Leaves the player's car where it is as a wreck, moving as it did. */
  leave(vehicle: Vehicle, fatal: boolean): Wreck;
  /** Another car for them: a place on the road near (x, z), or null. */
  road(x: number, z: number): { x: number; z: number; heading: number } | null;
  /** The player's car is as new again. */
  renew(): void;
}

const smooth = (t: number) => {
  const k = Math.min(Math.max(t, 0), 1);
  return k * k * (3 - 2 * k);
};

/**
 * What the knocks do to the player: each wears the car down, until it limps and
 * at last won't go; one hard enough is the end of the drive. Then time slows, the
 * color drains, the camera rises over the wreck, a line of text, and the player is
 * back in another car a little way down the road. The wreck stays.
 */
export class PlayerCrash {
  /** 0 as new, 1 a car that won't go any more. */
  wear = 0;
  /** How fast the city's time runs (1: normally). */
  timeScale = 1;
  private pull = 0;
  private state: State = 'driving';
  private fatal = false;
  private t = 0;
  private stopped = 0;
  private wreck: Wreck | null = null;
  private swing = 0;
  private readonly eye = new Vector3();
  private readonly look = new Vector3();
  private readonly from = new Vector3();
  private readonly fromLook = new Vector3();
  private readonly veil: HTMLElement;
  private readonly line: HTMLElement;

  constructor(
    private readonly player: Player,
    private readonly post: PostProcessing,
    private readonly walls: CollisionWorld,
    private readonly terrain: Terrain,
    private readonly endings: Endings,
  ) {
    this.veil = document.createElement('div');
    this.veil.className = 'crash-veil';
    this.line = document.createElement('div');
    this.line.className = 'crash-line';
    this.line.setAttribute('role', 'status');
    document.body.append(this.veil, this.line);
    player.handicap = (c, v) => this.handicap(c, v);
    // Once they've seen it, any key or a tap moves on.
    const cut = () => {
      if (this.state === 'ending' && this.t > CUT && this.t < DARK) this.t = DARK;
    };
    window.addEventListener('keydown', (e) => {
      if (!e.repeat) cut();
    });
    window.addEventListener('pointerdown', cut);
  }

  get ending(): boolean {
    return this.state === 'ending';
  }

  /** A knock on the player's car. Returns whether it was the last. */
  knocked(k: Knock): boolean {
    if (this.ending) return false;
    this.wear += Math.max(k.dv - WEAR[0], 0) / WEAR[1];
    if (k.dv > 5) this.pull = Math.min(Math.max(this.pull + (Math.random() - 0.5) * k.dv * 0.02, -0.12), 0.12);
    if (k.dv < FATAL) return false;
    this.end(true);
    return true;
  }

  /** A battered car: less pull from the engine, no more boost, the steering drawn to one side; at last, nothing. */
  private handicap(c: DriveControls, v: Vehicle): void {
    if (v !== this.player.car || this.wear < LIMPS) return;
    const bad = Math.min((this.wear - LIMPS) / (1 - LIMPS), 1);
    c.throttle *= bad >= 1 ? 0 : 1 - 0.6 * bad;
    c.boost = false;
    if (bad >= 1 && Math.abs(v.speed) < 2) {
      c.brake = 0;
      c.handbrake = true;
    }
    c.steer = Math.min(Math.max(c.steer + this.pull * bad * Math.min(Math.abs(v.speed) / 8, 1), -1), 1);
  }

  private end(fatal: boolean): void {
    this.state = 'ending';
    this.fatal = fatal;
    this.t = 0;
    this.stopped = 0;
    this.swing = this.player.car.heading + (Math.random() < 0.5 ? 1 : -1) * 0.7;
    this.wreck = null; // left next update, once the knock has played out
    this.line.innerHTML = '';
    const first = document.createElement('strong');
    first.textContent = fatal ? 'You didn’t survive that one' : 'This car has had enough';
    const second = document.createElement('span');
    second.textContent = 'Another one is waiting down the road';
    this.line.append(first, second);
  }

  /** Every frame, in real seconds, before the player moves. */
  update(dt: number): void {
    const p = this.player;
    if (this.lifting >= 0) this.lift(dt);
    if (this.state === 'driving') {
      if (p.mode !== 'car') return;
      // It won't go any more: once it has rolled to a stop, that's it for this car.
      this.stopped = this.wear >= 1 && Math.abs(p.car.speed) < 0.6 ? this.stopped + dt : 0;
      if (this.stopped > 2.2) this.end(false);
      return;
    }
    if (!this.wreck) {
      if (p.mode !== 'car') return this.finish();
      this.wreck = this.endings.leave(p.car, this.fatal);
      p.hold = true;
      p.car.speed = p.car.slide = p.car.spin = 0;
      p.car.model.root.visible = false;
    }
    // They went off on foot or flying (from the menu): the wreck stays, the rest is called off.
    if (p.mode !== 'car') {
      this.endings.renew();
      this.wear = 0;
      return this.finish();
    }
    this.t += dt;
    const t = this.t;
    this.timeScale = this.fatal ? 0.16 + 0.84 * smooth((t - SLOW * 0.55) / SLOW) : 1;
    this.line.classList.toggle('visible', t > LINE && t < DARK);
    const drain = this.fatal ? smooth(t / 1.3) : 0;
    this.color(drain);
    this.veil.style.opacity = String(t < DARK ? drain * 0.55 : 1);
    this.veil.classList.toggle('dark', t >= DARK && t < NEXT);
    if (t >= NEXT) this.next();
  }

  private color(drain: number): void {
    const w = seasonUniforms.winter.value;
    this.post.toneLook.value.y = (TONE_LOOK.saturation + (WINTER.saturation - TONE_LOOK.saturation) * w) * (1 - 0.86 * drain);
  }

  /** Another car, a little way back along the road. */
  private next(): void {
    const w = this.wreck!;
    const spot = this.endings.road(w.x, w.z);
    this.endings.renew();
    this.wear = 0;
    this.pull = 0;
    this.player.newCar(spot?.x ?? w.x, spot?.z ?? w.z, spot?.heading ?? w.heading);
    this.player.hold = false;
    this.finish();
    this.veil.classList.add('dark');
    this.veil.style.opacity = '1';
    this.lifting = 0;
  }

  /** Seconds the dark has been lifting over the new car, or -1. */
  private lifting = -1;

  private lift(dt: number): void {
    this.lifting += dt;
    this.veil.style.transition = 'none';
    this.veil.style.opacity = String(1 - smooth(this.lifting / LIFT));
    if (this.lifting < LIFT) return;
    this.lifting = -1;
    this.veil.classList.remove('dark');
    this.veil.style.transition = '';
  }

  private finish(): void {
    this.state = 'driving';
    this.lifting = -1;
    this.wreck = null;
    this.timeScale = 1;
    this.stopped = 0;
    this.player.hold = false;
    this.line.classList.remove('visible');
    this.veil.classList.remove('dark');
    this.veil.style.opacity = '0';
    this.color(0);
  }

  /** While a drive ends: the camera rises from where it was and circles the wreck slowly. */
  camera(camera: Camera, dt: number): void {
    const w = this.wreck;
    if (!w || !this.ending) {
      this.from.copy(camera.position);
      camera.getWorldDirection(this.fromLook).multiplyScalar(7).add(camera.position);
      return;
    }
    const k = smooth(this.t / 3.2);
    this.swing += dt * 0.07;
    const out = 7.2 + 1.6 * k;
    const px = w.x;
    const pz = w.z;
    const py = w.y + 0.6;
    let ex = px + Math.sin(this.swing) * out;
    let ez = pz + Math.cos(this.swing) * out;
    // On this side of any wall.
    const wall = this.walls.raycast(px, pz, ex, ez);
    if (wall < 1) {
      const s = Math.max(wall - 0.12, 0.12);
      ex = px + (ex - px) * s;
      ez = pz + (ez - pz) * s;
    }
    this.eye.set(ex, Math.max(py + 3.1 + 2.6 * k + (wall < 1 ? 3 * (1 - wall) : 0), this.terrain.heightAt(ex, ez) + 1.2), ez);
    this.look.set(px, py, pz);
    camera.position.lerpVectors(this.from, this.eye, k);
    this.look.lerpVectors(this.fromLook, this.look, smooth(this.t / 0.9));
    camera.lookAt(this.look);
    (camera as PerspectiveCamera).updateMatrixWorld();
  }
}
