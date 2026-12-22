import { MathUtils, Vector3, type PerspectiveCamera } from 'three';
import type { Terrain } from '../world/terrain';
import type { Input } from './input';
import { LOOK_SPEED, type Player } from './player';

/*
 * Touch gestures, the way map apps work, for phones and tablets:
 *
 * - one finger drags the city (the spot under the finger stays under it) and
 *   flings it; dragging the sky, or anything at street level, looks around
 * - two fingers pinch to zoom toward them, twist to turn around the spot
 *   between them, and slide up or down together to tilt, all at once if need be
 * - a double tap zooms in on the spot tapped
 * - on foot or in a vehicle one finger looks around, two twist to turn, and
 *   pinching in or sliding two fingers down goes back up over the city
 *
 * Fingers come from touch events, whose list of touches is complete every time:
 * a lift the browser never reported can't leave a finger behind (that made the
 * next one-finger drag read as two fingers). Gestures are applied once per
 * frame, before the player update.
 */
const MIN_ABOVE = 2; // m: the camera stops this far above the ground
const MAX_ALTITUDE = 3000; // m
const MIN_DISTANCE = 4; // m: zooming in stops this close to the spot
const MIN_PITCH = MathUtils.degToRad(-89);
const MAX_PITCH = MathUtils.degToRad(6);
const MAX_PITCH_STREET = MathUtils.degToRad(60); // at street level you can look up at the towers
const STREET = { height: 8, pitch: MathUtils.degToRad(-20) }; // lower and more level than this is street level
const TILT_PER_PX = 0.004; // radians of tilt per pixel slid
const SINK = 6; // per radian: how fast tilting on past level brings the camera down to the street
const DECIDE_PX = 8; // pixels two fingers move before the gesture is read as a pinch or a tilt
const EASE = 18; // 1/s: how fast movement held back while deciding is made up for
const TAP = { ms: 260, px: 10 };
const DOUBLE_TAP = { ms: 320, px: 35, zoom: 2.5 };
const LIFT_PX = 6; // the finger left after a two-finger gesture moves this far before it drags
const FAR_PICK = 15000; // m: the furthest ground point a finger can grab
const GLIDE = 4; // 1/s: how fast a flung drag slows down
const FLING = { window: 0.09, idle: 0.05 }; // s: the drag's last moments that count, and a pause that cancels it

/**
 * A finger this far below the horizon (radians) moves the ground exactly with it. Closer, a pixel is worth hundreds of
 * meters and then infinity, so from there on the pace stays what it was: the city keeps moving steadily, even
 * with the finger up in the sky, and comes back the same way.
 */
const STEADY = MathUtils.degToRad(7);
const STEADY_REACH = 1 / Math.tan(STEADY);
const STEADY_PACE = 1 / Math.sin(STEADY) ** 2;
const CATCH_UP = 90; // px: drawn down from near the horizon, the spot comes back under the finger over about this far

interface Finger {
  x: number;
  y: number;
  x0: number;
  y0: number;
  t0: number;
}

type Gesture = 'none' | 'settle' | 'pan' | 'look' | 'two' | 'pinch' | 'tilt' | 'foot';

export class TouchControls {
  private readonly fingers = new Map<number, Finger>();
  private readonly prev = new Map<number, { x: number; y: number }>();
  private prevKey = '';
  private gesture: Gesture = 'none';
  /** Fingers still down when something else took over (the menu, a flight): nothing until they're all lifted. */
  private muted = false;
  /** More than one finger has been down since the first landed: no tap. */
  private multi = false;

  private readonly anchor = new Vector3();
  /** Whether the anchor is a spot on the ground (else a stand-in along the fingers' ray, out in the sky or far off). */
  private grounded = false;
  /** Whether the anchor is close enough to turn round; else turns are made where the camera stands. */
  private near = false;
  // A drag that starts close to the horizon, or on a hillside above, moves as if the ground were this much lower (m)...
  private sink = 0;
  // ...and its spot stays this much further away than the finger says.
  private slack = 0;

  // Two fingers: where they started, and the movement not yet applied.
  private dist0 = 0;
  private mid0 = { x: 0, y: 0 };
  private readonly start = { ay: 0, by: 0 };
  private twist = 0;
  private turning = false;
  private zooming = false;
  private readonly left = { x: 0, y: 0, turn: 0, zoom: 0, tilt: 0 };
  private readonly pivot = new Vector3(); // what a tilt swings round
  private swing = false; // whether it does, or only tilts the head
  private settle = { x: 0, y: 0 };

  private readonly glide = new Vector3(); // m/s, after a fling
  private readonly trail = Array.from({ length: 12 }, () => ({ t: 0, x: 0, z: 0 })); // the drag's last positions
  private trailLength = 0;
  private clock = 0;
  private movedAt = 0;
  private zoomLeft = 0; // log of the zoom still to apply after a double tap
  private readonly zoomAt = new Vector3();
  private spinLeft = 0; // radians still to turn after a tap on the compass
  private spinRound = false; // about `spinAt`, else on the spot
  private readonly spinAt = new Vector3();
  private lastTap = { t: -Infinity, x: 0, y: 0 };
  private readonly ray = new Vector3();
  private readonly tmp = new Vector3();
  private readonly hit = new Vector3();
  /** Counts finished gestures, so hints can fade once they're learned. */
  gestures = 0;

  constructor(
    private readonly element: HTMLElement,
    private readonly player: Player,
    private readonly camera: PerspectiveCamera,
    private readonly terrain: Terrain,
    private readonly input: Input,
  ) {
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) {
      element.addEventListener(
        type,
        (e) => {
          // No scrolling, bouncing or zooming of the page, and no emulated mouse events (they'd ask for pointer lock).
          if (e.cancelable) e.preventDefault();
          this.read(e);
        },
        { passive: false },
      );
    }
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    // Leaving the page mid-gesture: the lifts may never be reported.
    document.addEventListener('visibilitychange', () => this.fingers.clear());
  }

  /** Takes the fingers on the city from a touch event. */
  private read(e: TouchEvent): void {
    const r = this.element.getBoundingClientRect();
    const here = [...e.targetTouches];
    let lifted: Finger | null = null;
    for (const [id, f] of this.fingers) {
      if (here.some((t) => t.identifier === id)) continue;
      this.fingers.delete(id);
      lifted = f;
    }
    if (!this.fingers.size && here.length) this.multi = false;
    for (const t of here) {
      const x = t.clientX - r.left;
      const y = t.clientY - r.top;
      const f = this.fingers.get(t.identifier);
      if (f) {
        f.x = x;
        f.y = y;
      } else {
        this.fingers.set(t.identifier, { x, y, x0: x, y0: y, t0: e.timeStamp });
      }
    }
    if (this.fingers.size > 1) this.multi = true;
    if (lifted && !this.fingers.size) {
      if (e.type === 'touchend' && !this.multi && !this.muted) this.tapped(lifted, e.timeStamp);
      else this.lastTap.t = -Infinity;
    }
  }

  /** Ignores the fingers that are down now until they're lifted (the menu opened under them). */
  release(): void {
    this.muted = this.fingers.size > 0;
    this.gesture = 'none';
    this.stop();
  }

  /** Stops whatever is still gliding, zooming or turning on its own. */
  stop(): void {
    this.glide.set(0, 0, 0);
    this.zoomLeft = 0;
    this.spinLeft = 0;
  }

  private tapped(f: Finger, t: number): void {
    const last = this.lastTap;
    if (t - f.t0 > TAP.ms || Math.hypot(f.x - f.x0, f.y - f.y0) > TAP.px) {
      last.t = -Infinity;
      return;
    }
    if (this.player.mode === 'fly' && t - last.t < DOUBLE_TAP.ms && Math.hypot(f.x - last.x, f.y - last.y) < DOUBLE_TAP.px) {
      this.syncCamera();
      if (!this.pick(f.x, f.y, this.zoomAt)) this.pointAlongRay(f.x, f.y, this.zoomAt);
      this.stop();
      this.zoomLeft = Math.log(DOUBLE_TAP.zoom);
      last.t = -Infinity;
      this.gestures++;
      return;
    }
    last.t = t;
    last.x = f.x;
    last.y = f.y;
  }

  /** Low and level enough that a finger looks around instead of dragging the ground. */
  get atStreetLevel(): boolean {
    return this.player.mode === 'fly' && this.altitude() < STREET.height && this.player.pitch > STREET.pitch;
  }

  /** Turns the view by an angle (radians), eased or at once: the compass. Not in vehicles, which steer themselves. */
  turn(angle: number, eased: boolean): void {
    const p = this.player;
    if (p.vehicle) return;
    if (p.mode === 'fly' && !p.ride) p.takeControl();
    this.glide.set(0, 0, 0);
    this.zoomLeft = 0;
    this.syncCamera();
    // Over the city, round the spot in the middle of the view.
    this.spinRound =
      p.mode === 'fly' &&
      !this.atStreetLevel &&
      this.pick(this.element.clientWidth / 2, this.element.clientHeight / 2, this.spinAt) &&
      this.isNear(this.spinAt);
    if (eased) this.spinLeft = angle;
    else {
      this.spinLeft = 0;
      this.spin(angle);
    }
  }

  private spin(angle: number): void {
    if (this.spinRound) this.orbitYaw(this.spinAt, angle);
    else this.player.yaw += angle;
  }

  /** Applies this frame's gestures to the player. Call before the player's own update. */
  update(dt: number): void {
    this.clock += dt;
    if (!this.fingers.size) this.muted = false;
    const ids = this.muted ? [] : [...this.fingers.keys()].sort((a, b) => a - b);
    const key = ids.join(',');
    if (key !== this.prevKey) {
      // A second finger landed: the first one's last movement still counts.
      const first = this.prev.size === 1 ? [...this.prev.keys()][0] : -1;
      if (ids.length > 1 && this.fingers.has(first)) this.oneFinger(this.fingers.get(first)!, this.prev.get(first)!);
      this.begin(ids);
      this.prevKey = key;
    } else if (ids.length === 1) {
      this.oneFinger(this.fingers.get(ids[0])!, this.prev.get(ids[0])!);
    } else if (ids.length >= 2) {
      this.twoFingers(ids, dt);
    }
    if (!ids.length) this.coast(dt);
    this.prev.clear();
    for (const id of ids) {
      const f = this.fingers.get(id)!;
      this.prev.set(id, { x: f.x, y: f.y });
    }
  }

  /** Fingers were added or lifted: start a new gesture from where they are now, with the view as it is. */
  private begin(ids: number[]): void {
    const was = this.gesture;
    if (was !== 'none' && was !== 'settle') this.gestures++;
    if (!ids.length) {
      if (was === 'pan') this.fling();
      this.gesture = 'none';
      return;
    }
    this.stop();
    this.trailLength = 0;
    if (ids.length === 1) {
      const f = this.fingers.get(ids[0])!;
      if (was === 'two' || was === 'pinch' || was === 'tilt' || was === 'foot') {
        // Two fingers never lift at quite the same moment: the last one waits until it means to drag.
        this.gesture = 'settle';
        this.settle = { x: f.x, y: f.y };
      } else {
        this.beginOne(f);
      }
      return;
    }
    const a = this.fingers.get(ids[0])!;
    const b = this.fingers.get(ids[1])!;
    this.dist0 = Math.hypot(b.x - a.x, b.y - a.y);
    this.mid0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.start.ay = a.y;
    this.start.by = b.y;
    this.twist = 0;
    this.turning = false;
    this.zooming = false;
    this.left.x = this.left.y = this.left.turn = this.left.zoom = this.left.tilt = 0;
    if (this.player.ride || this.player.mode !== 'fly') {
      this.gesture = 'foot';
      return;
    }
    this.player.takeControl();
    this.syncCamera();
    this.gesture = 'two';
    this.grab(this.mid0.x, this.mid0.y);
    const street = this.atStreetLevel;
    if (street) this.near = false;
    this.swing = this.grounded || street;
    // A tilt swings round the same spot, or one nearer along the way if that's far off.
    const reach = this.altitude() * 5 + 50;
    this.pivot.copy(this.anchor);
    if (street) {
      // Up from the street: round a spot well ahead, so the view rises over the roofs.
      this.pivot.set(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw)).multiplyScalar(reach).add(this.player.position);
    } else if (this.pivot.distanceTo(this.player.position) > reach) {
      this.pivot.copy(this.player.position).addScaledVector(this.rayThrough(this.mid0.x, this.mid0.y, this.ray), reach);
    }
  }

  private beginOne(f: Finger): void {
    // On foot, in a vehicle or on the boat a finger looks around, and nothing takes the camera off them.
    if (this.player.ride || this.player.mode !== 'fly') {
      this.gesture = 'look';
      return;
    }
    this.player.takeControl();
    this.syncCamera();
    if (this.atStreetLevel) this.gesture = 'look';
    else {
      this.grab(f.x, f.y);
      this.gesture = this.grounded ? 'pan' : 'look';
    }
    this.track();
  }

  private oneFinger(f: Finger, p: { x: number; y: number }): void {
    if (this.gesture === 'settle' && Math.hypot(f.x - this.settle.x, f.y - this.settle.y) > LIFT_PX) this.beginOne(f);
    else if (this.gesture === 'look') this.look(p, f);
    else if (this.gesture === 'pan') {
      if (f.x !== p.x || f.y !== p.y) this.movedAt = this.clock;
      this.syncCamera();
      if (f.y > p.y && -this.rayThrough(f.x, f.y, this.ray).y > Math.sin(STEADY)) {
        const k = Math.exp((p.y - f.y) / CATCH_UP);
        this.slack *= k;
        this.sink *= k;
      }
      this.holdAt(f.x, f.y);
      this.track();
    }
  }

  /** Turns the view so that what was under the finger (sky or street) stays under it. */
  private look(from: { x: number; y: number }, to: { x: number; y: number }): void {
    if (from.x === to.x && from.y === to.y) return;
    if (this.player.vehicle) {
      const perPx = MathUtils.degToRad(this.camera.fov) / (this.element.clientHeight || 1) / LOOK_SPEED;
      this.input.addLook((from.x - to.x) * perPx, (from.y - to.y) * perPx);
      return;
    }
    this.syncCamera();
    const was = this.rayThrough(from.x, from.y, this.ray);
    const elevation = was.y;
    const azimuth = Math.atan2(-was.x, -was.z);
    // The finger's ray as the camera sees it, then the pitch and yaw that put the old direction there.
    const h = Math.tan(MathUtils.degToRad(this.camera.fov) / 2);
    const y = (1 - (to.y / (this.element.clientHeight || 1)) * 2) * h;
    const x = ((to.x / (this.element.clientWidth || 1)) * 2 - 1) * h * this.camera.aspect;
    const length = Math.hypot(x, y, 1);
    const pitch = Math.asin(MathUtils.clamp((elevation * length) / Math.hypot(y, 1), -1, 1)) - Math.atan(y);
    const top = this.player.mode !== 'fly' || this.atStreetLevel ? MAX_PITCH_STREET : MAX_PITCH;
    this.player.pitch = MathUtils.clamp(pitch, MIN_PITCH, Math.max(top, this.player.pitch));
    const ahead = Math.cos(this.player.pitch) - y * Math.sin(this.player.pitch);
    const turn = azimuth - Math.atan2(-x, ahead) - this.player.yaw;
    this.player.yaw += Math.atan2(Math.sin(turn), Math.cos(turn));
  }

  private twoFingers(ids: number[], dt: number): void {
    const a = this.fingers.get(ids[0])!;
    const b = this.fingers.get(ids[1])!;
    const pa = this.prev.get(ids[0])!;
    const pb = this.prev.get(ids[1])!;
    const dist = Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1);
    const prevDist = Math.max(Math.hypot(pb.x - pa.x, pb.y - pa.y), 1);
    // Fingers turning clockwise on the screen turn the city with them.
    let turn = Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(pb.y - pa.y, pb.x - pa.x);
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    this.twist += turn;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const left = this.left;

    // How far the fingers have gone since they landed, each way, in pixels.
    const dyA = a.y - this.start.ay;
    const dyB = b.y - this.start.by;
    const slid = dyA * dyB > 0 ? Math.min(Math.abs(dyA), Math.abs(dyB)) : 0;
    const spread = Math.abs(dist - this.dist0) / 2;
    const arc = (Math.abs(this.twist) * dist) / 2;

    if (this.gesture === 'foot') {
      this.onFoot(turn, arc, dist, dyA > 0 ? slid : 0);
      return;
    }

    if (this.gesture === 'two') {
      const across = Math.abs(mx - this.mid0.x);
      if (Math.max(slid, across, spread, arc, Math.abs(my - this.mid0.y)) >= DECIDE_PX) {
        // Fingers side by side sliding up or down together tilt; anything else holds the ground between them.
        const sideBySide = Math.abs(b.y - a.y) < Math.abs(b.x - a.x) * 2;
        this.gesture = sideBySide && slid > Math.max(across, spread, arc) ? 'tilt' : 'pinch';
        // What was held back while deciding is made up for over the next frames, without a jump.
        if (this.gesture === 'tilt') left.tilt = -(my - this.mid0.y) * TILT_PER_PX;
        else {
          left.x = this.mid0.x - mx;
          left.y = this.mid0.y - my;
        }
      }
      if (this.gesture === 'two') return;
    } else if (this.gesture === 'tilt') {
      left.tilt -= (my - (pa.y + pb.y) / 2) * TILT_PER_PX;
    }

    // Zooming and turning join in once they're meant: a pinch wobbles a little, and so does a tilt.
    const tilting = this.gesture === 'tilt';
    if (this.zooming) left.zoom += Math.log(dist / prevDist);
    else if (!tilting || spread > Math.max(14, slid * 0.4)) {
      this.zooming = true;
      left.zoom = Math.log(dist / Math.max(this.dist0, 1));
    }
    if (this.turning) left.turn += turn;
    else if (arc > (tilting ? Math.max(14, slid * 0.4) : Math.max(5, Math.min(spread * 0.5, 16)))) {
      this.turning = true;
      left.turn = this.twist;
    }

    const k = 1 - Math.exp(-EASE * dt);
    // Steady movement passes straight through; only the held-back part is eased.
    const zoomNow = this.zooming ? this.take('zoom', Math.log(dist / prevDist), k) : 0;
    const turnNow = this.turning ? this.take('turn', turn, k) : 0;
    if (tilting) {
      const tilt = this.take('tilt', -(my - (pa.y + pb.y) / 2) * TILT_PER_PX, k);
      if (tilt) this.tilt(tilt);
      if (zoomNow) this.zoom(this.anchor, Math.exp(zoomNow));
      if (turnNow) this.turnRound(turnNow);
      return;
    }
    if (zoomNow) this.zoom(this.anchor, Math.exp(zoomNow));
    if (turnNow) this.turnRound(turnNow);
    left.x -= left.x * k;
    left.y -= left.y * k;
    this.syncCamera();
    this.holdAt(mx + left.x, my + left.y);
  }

  /** This frame's share of a movement: all of what's new, and a part of what was held back. */
  private take(what: 'zoom' | 'turn' | 'tilt', fresh: number, k: number): number {
    const held = this.left[what] - fresh;
    this.left[what] = held * (1 - k);
    return fresh + held * k;
  }

  /** Two fingers on foot or in a vehicle: a twist turns, and pinching in or sliding down goes back up over the city. */
  private onFoot(turn: number, arc: number, dist: number, down: number): void {
    const p = this.player;
    if (!p.vehicle) {
      if (this.turning) p.yaw += turn;
      else if (arc > 8) this.turning = true;
    }
    if (p.ride || (dist > this.dist0 * 0.75 && down < 45)) return;
    const yaw = p.vehicle ? p.vehicle.heading : p.yaw;
    const at = p.vehicle ? p.vehicle.position : p.position;
    p.flyTo(at.x + Math.sin(yaw) * 90, at.z + Math.cos(yaw) * 90, 70, yaw, MathUtils.degToRad(-33));
    this.gestures++;
    this.release();
  }

  private turnRound(angle: number): void {
    if (this.near) this.orbitYaw(this.anchor, angle);
    else this.turnInPlace(angle);
  }

  private tilt(delta: number): void {
    // Over ground, or rising from street level, swing round the spot between the fingers; over the sky, tilt the head.
    if (this.swing) this.orbitPitch(delta);
    else this.player.pitch = this.tilted(delta);
  }

  /** After a fling the city glides on and slows; a double tap zooms in and the compass turns, smoothly. */
  private coast(dt: number): void {
    if (this.player.ride && !this.spinLeft) return;
    if (this.player.travelling) {
      this.stop();
      return;
    }
    if (this.glide.lengthSq() > (0.3 + this.altitude() * 0.01) ** 2 && this.player.mode === 'fly') {
      this.player.position.addScaledVector(this.glide, dt);
      this.glide.multiplyScalar(Math.exp(-GLIDE * dt));
      this.keepAboveGround();
    } else {
      this.glide.set(0, 0, 0);
    }
    if (Math.abs(this.zoomLeft) > 1e-3 && this.player.mode === 'fly') {
      const step = this.zoomLeft * (1 - Math.exp(-10 * dt));
      this.zoomLeft -= step;
      this.player.takeControl();
      this.zoom(this.zoomAt, Math.exp(step));
    }
    if (this.spinLeft) {
      const step = Math.abs(this.spinLeft) < 1e-3 ? this.spinLeft : this.spinLeft * (1 - Math.exp(-8 * dt));
      this.spinLeft -= step;
      this.spin(step);
    }
  }

  /** Remembers where the drag has got to. */
  private track(): void {
    const s = this.trail[this.trailLength++ % this.trail.length];
    s.t = this.clock;
    s.x = this.player.position.x;
    s.z = this.player.position.z;
  }

  /** Lets go of a drag: the city keeps the speed of its last moments, unless the finger had stopped. */
  private fling(): void {
    const n = this.trail.length;
    if (this.trailLength < 3 || this.clock - this.movedAt > FLING.idle) return;
    const last = this.trail[(this.trailLength - 1) % n];
    let first = last;
    for (let i = 2; i <= Math.min(this.trailLength, n); i++) {
      const s = this.trail[(this.trailLength - i) % n];
      if (last.t - s.t > FLING.window) break;
      first = s;
    }
    const time = last.t - first.t;
    if (time <= 0) return;
    this.glide.set((last.x - first.x) / time, 0, (last.z - first.z) / time);
    this.glide.clampLength(0, 20 + this.altitude() * 3);
  }

  /** Takes hold of what's under screen point (x, y): the ground, or a stand-in out in the sky. */
  private grab(x: number, y: number): void {
    this.sink = 0;
    this.slack = 0;
    this.grounded = this.pick(x, y, this.anchor) && this.grabbable(this.anchor);
    this.near = this.grounded && this.isNear(this.anchor);
    if (!this.grounded) {
      this.pointAlongRay(x, y, this.anchor);
      return;
    }
    const drop = this.player.position.y - this.anchor.y;
    const far = this.horizontal(this.anchor);
    const ray = this.rayThrough(x, y, this.ray);
    if (drop > 0 && -ray.y >= Math.sin(STEADY)) return;
    this.sink = Math.max(drop, this.altitude() * 0.25, far / 150, 0.5) - drop;
    this.slack = far - this.reach(ray, drop + this.sink);
  }

  /** Horizontal distance to where a ray meets the ground `drop` meters below, at a steady pace near the horizon and above. */
  private reach(ray: Vector3, drop: number): number {
    const below = Math.asin(MathUtils.clamp(-ray.y, -1, 1));
    if (below >= STEADY) return (drop * Math.hypot(ray.x, ray.z)) / -ray.y;
    return drop * (STEADY_REACH + (STEADY - below) * STEADY_PACE);
  }

  /** Moves the camera sideways so the anchor sits under screen point (x, y). */
  private holdAt(x: number, y: number): void {
    const ray = this.rayThrough(x, y, this.ray);
    const cam = this.player.position;
    const p = this.anchor;
    const flat = Math.max(Math.hypot(ray.x, ray.z), 1e-6);
    // Twice, in case the ground lifts the camera on the way.
    for (let i = 0; i < 2; i++) {
      const height = cam.y;
      // A stand-in stays at its distance along the ray, so the camera can't run off.
      const d = this.grounded ? this.reach(ray, Math.max(cam.y - p.y + this.sink, 0.1)) + this.slack : cam.distanceTo(p) * flat;
      cam.x = p.x - (ray.x / flat) * d;
      cam.z = p.z - (ray.z / flat) * d;
      this.keepAboveGround();
      if (cam.y === height) break;
    }
  }

  /** Moves the camera toward (ratio > 1) or away from the world point p. */
  private zoom(p: Vector3, ratio: number): void {
    const cam = this.player.position;
    const offset = this.tmp.subVectors(cam, p);
    const d = Math.max(offset.length(), 1e-6);
    const k = MathUtils.clamp(d / ratio, Math.min(MIN_DISTANCE, d), Math.max(MAX_ALTITUDE * 2, d)) / d;
    cam.copy(p).addScaledVector(offset, k);
    this.sink *= k;
    this.slack *= k;
    this.keepAboveGround();
  }

  /** Turns the view where the camera stands, carrying the anchor round with it so it stays under the fingers. */
  private turnInPlace(angle: number): void {
    const cam = this.player.position;
    const dx = this.anchor.x - cam.x;
    const dz = this.anchor.z - cam.z;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    this.anchor.x = cam.x + dx * c + dz * s;
    this.anchor.z = cam.z - dx * s + dz * c;
    this.player.yaw += angle;
  }

  /** Turns the camera around the vertical line through p. */
  private orbitYaw(p: Vector3, angle: number): void {
    const cam = this.player.position;
    const dx = cam.x - p.x;
    const dz = cam.z - p.z;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    cam.x = p.x + dx * c + dz * s;
    cam.z = p.z - dx * s + dz * c;
    this.player.yaw += angle;
    this.keepAboveGround();
  }

  /** The pitch after tilting by `delta`, within limits (a view already past them isn't pulled back). */
  private tilted(delta: number): number {
    const pitch = this.player.pitch;
    return MathUtils.clamp(pitch + delta, Math.min(MIN_PITCH, pitch), Math.max(MAX_PITCH, pitch));
  }

  /** Tilts the view, swinging the camera around the pivot so it stays in sight. */
  private orbitPitch(delta: number): void {
    const pitch = this.tilted(delta);
    const applied = pitch - this.player.pitch;
    // Level already, and still sliding up: down to the street.
    if (delta > applied) this.player.position.y -= this.altitude() * (1 - Math.exp((applied - delta) * SINK));
    const yaw = this.player.yaw;
    this.tmp.set(Math.cos(yaw), 0, -Math.sin(yaw)); // the camera's right
    const offset = this.hit.subVectors(this.player.position, this.pivot).applyAxisAngle(this.tmp, applied);
    this.player.position.copy(this.pivot).add(offset);
    this.player.pitch = pitch;
    this.keepAboveGround();
  }

  private keepAboveGround(): void {
    const cam = this.player.position;
    const floor = Math.max(this.terrain.heightAt(cam.x, cam.z), 0) + MIN_ABOVE;
    cam.y = MathUtils.clamp(cam.y, floor, MAX_ALTITUDE);
  }

  /** The camera's height above the ground (or the sea). */
  private altitude(): number {
    const p = this.player.position;
    return Math.max(p.y - Math.max(this.terrain.heightAt(p.x, p.z), 0), 0);
  }

  /** Close enough to drag: further away, a finger moves the view too fast to follow. */
  private grabbable(p: Vector3): boolean {
    return this.horizontal(p) < Math.max(this.altitude(), 2) * 30 + 150;
  }

  /** Close enough to turn round without sweeping the camera across town. */
  private isNear(p: Vector3): boolean {
    return this.horizontal(p) < this.altitude() * 8 + 50;
  }

  private horizontal(p: Vector3): number {
    return Math.hypot(p.x - this.player.position.x, p.z - this.player.position.z);
  }

  /** Puts the camera where the player is, so screen rays match what's on screen. */
  private syncCamera(): void {
    this.camera.position.copy(this.player.position);
    this.camera.rotation.set(this.player.pitch, this.player.yaw, 0, 'YXZ');
    this.camera.updateMatrixWorld(true);
  }

  private rayThrough(x: number, y: number, out: Vector3): Vector3 {
    const w = this.element.clientWidth || 1;
    const h = this.element.clientHeight || 1;
    out.set((x / w) * 2 - 1, -(y / h) * 2 + 1, 0.5).unproject(this.camera);
    return out.sub(this.camera.position).normalize();
  }

  /** The ground (terrain or sea) under screen point (x, y), or false if the finger is on the sky. */
  private pick(x: number, y: number, out: Vector3): boolean {
    const dir = this.rayThrough(x, y, this.ray);
    const o = this.camera.position;
    const ground = (t: number) => Math.max(this.terrain.heightAt(o.x + dir.x * t, o.z + dir.z * t), 0);
    let t0 = 0;
    let t = 0;
    while (t < FAR_PICK) {
      t0 = t;
      t += 1 + t * 0.02;
      const y = o.y + dir.y * t;
      if (y <= ground(t)) {
        // Narrow it down between the last point above the ground and this one.
        for (let i = 0; i < 14; i++) {
          const m = (t0 + t) / 2;
          if (o.y + dir.y * m <= ground(m)) t = m;
          else t0 = m;
        }
        out.copy(o).addScaledVector(dir, t);
        return true;
      }
      if (dir.y >= 0 && y > 400) break;
    }
    return false;
  }

  /** A stand-in spot along the ray when there's no ground under it. */
  private pointAlongRay(x: number, y: number, out: Vector3): void {
    const dir = this.rayThrough(x, y, this.ray);
    out.copy(this.camera.position).addScaledVector(dir, Math.max(this.altitude() * 2, 150));
  }
}
