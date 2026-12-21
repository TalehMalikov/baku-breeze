import { MathUtils, Vector3, type PerspectiveCamera } from 'three';
import type { Terrain } from '../world/terrain';
import type { Player } from './player';

/*
 * Touch gestures, the way map apps work, for phones and tablets:
 *
 * - one finger drags the city (the spot under the finger stays under it);
 *   dragging the sky turns the view instead
 * - two fingers pinch to zoom toward them, twist to turn around the spot
 *   between them, and slide up or down together to tilt
 * - a double tap zooms in on the spot tapped
 *
 * Gestures move the flying camera directly. They are read from pointer
 * events, and applied once per frame, before the player update.
 */
const MIN_ABOVE = 2; // m: the camera stops this far above the ground
const MAX_ALTITUDE = 3000; // m
const MIN_DISTANCE = 4; // m: zooming in stops this close to the spot
const MIN_PITCH = MathUtils.degToRad(-89);
const MAX_PITCH = MathUtils.degToRad(6);
const TILT_PER_PX = 0.004; // radians of tilt per pixel slid
const LOCK_PX = 12; // pixels two fingers move before the gesture is read as a pinch or a tilt
const ROTATE_START = MathUtils.degToRad(8); // a twist this large starts turning
const TAP = { ms: 260, px: 10 };
const DOUBLE_TAP = { ms: 320, px: 35, zoom: 2.5 };
const FAR_PICK = 15000; // m: the furthest ground point a finger can grab
const GLIDE = 3.5; // 1/s: how fast a flung drag slows down

interface Finger {
  x: number;
  y: number;
  x0: number;
  y0: number;
  t0: number;
}

type Gesture = 'none' | 'pan' | 'look' | 'two' | 'pinch' | 'tilt';

export class TouchControls {
  private readonly fingers = new Map<number, Finger>();
  private readonly prev = new Map<number, { x: number; y: number }>();
  private prevKey = '';
  private gesture: Gesture = 'none';
  private readonly anchor = new Vector3();
  /** Whether the anchor is a spot on the ground (else a stand-in along the fingers' ray, out in the sky or far off). */
  private grounded = false;
  private lockMove = 0;
  private tiltMove = 0;
  private twist = 0;
  private rotating = false;
  private readonly glide = new Vector3(); // m/s, after a fling
  private readonly panVelocity = new Vector3();
  private zoomLeft = 0; // log of the zoom still to apply after a double tap
  private readonly zoomAt = new Vector3();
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
  ) {
    element.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      e.preventDefault(); // no emulated mouse events (they'd ask for pointer lock)
      element.setPointerCapture?.(e.pointerId);
      const p = this.local(e);
      this.fingers.set(e.pointerId, { ...p, x0: p.x, y0: p.y, t0: e.timeStamp });
    });
    element.addEventListener('pointermove', (e) => {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      const p = this.local(e);
      f.x = p.x;
      f.y = p.y;
    });
    const end = (e: PointerEvent) => {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      this.fingers.delete(e.pointerId);
      if (e.type === 'pointerup' && this.fingers.size === 0) this.tapped(f, e.timeStamp);
    };
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
    // Keep the page itself from scrolling, bouncing or zooming under the fingers.
    for (const type of ['touchstart', 'touchmove']) element.addEventListener(type, (e) => e.preventDefault(), { passive: false });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
  }

  private local(e: PointerEvent): { x: number; y: number } {
    const r = this.element.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private tapped(f: Finger, t: number): void {
    if (t - f.t0 > TAP.ms || Math.hypot(f.x - f.x0, f.y - f.y0) > TAP.px) return;
    const last = this.lastTap;
    if (t - last.t < DOUBLE_TAP.ms && Math.hypot(f.x - last.x, f.y - last.y) < DOUBLE_TAP.px) {
      this.syncCamera();
      if (!this.pick(f.x, f.y, this.zoomAt)) this.pointAlongRay(f.x, f.y, this.zoomAt);
      this.zoomLeft = Math.log(DOUBLE_TAP.zoom);
      this.glide.set(0, 0, 0);
      this.lastTap.t = -Infinity;
      this.gestures++;
      return;
    }
    this.lastTap = { t, x: f.x, y: f.y };
  }

  /** Applies this frame's gestures to the player. Call before the player's own update. */
  update(dt: number): void {
    const ids = [...this.fingers.keys()].sort((a, b) => a - b);
    const key = ids.join(',');
    if (key !== this.prevKey) {
      this.begin(ids);
      this.prevKey = key;
    } else if (ids.length === 1) {
      this.oneFinger(this.fingers.get(ids[0])!, this.prev.get(ids[0])!, dt);
    } else if (ids.length >= 2) {
      this.twoFingers(ids);
    }
    if (!ids.length) this.coast(dt);
    this.prev.clear();
    for (const [id, f] of this.fingers) this.prev.set(id, { x: f.x, y: f.y });
  }

  /** Fingers were added or lifted: start a new gesture from where they are now. */
  private begin(ids: number[]): void {
    if (this.gesture !== 'none') this.gestures++;
    if (!ids.length) {
      if (this.gesture === 'pan' && this.panVelocity.length() > 2) this.glide.copy(this.panVelocity);
      this.gesture = 'none';
      return;
    }
    // Riding the boat: one finger looks around, and nothing takes the camera off her.
    if (this.player.ride) {
      this.gesture = ids.length === 1 ? 'look' : 'none';
      return;
    }
    this.player.takeControl();
    this.glide.set(0, 0, 0);
    this.zoomLeft = 0;
    this.panVelocity.set(0, 0, 0);
    this.syncCamera();
    if (ids.length === 1) {
      const f = this.fingers.get(ids[0])!;
      this.grounded = this.pick(f.x, f.y, this.anchor) && this.grabbable(this.anchor);
      this.gesture = this.grounded ? 'pan' : 'look';
      return;
    }
    const [a, b] = [this.fingers.get(ids[0])!, this.fingers.get(ids[1])!];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    this.grounded = this.pick(mx, my, this.anchor) && this.grabbable(this.anchor);
    if (!this.grounded) this.pointAlongRay(mx, my, this.anchor);
    // Fingers lifted one at a time out of a pinch keep pinching, without deciding again.
    this.gesture = this.gesture === 'pinch' || this.gesture === 'tilt' ? this.gesture : 'two';
    this.lockMove = 0;
    this.tiltMove = 0;
    this.twist = 0;
    this.rotating = false;
  }

  private oneFinger(f: Finger, p: { x: number; y: number }, dt: number): void {
    if (this.gesture === 'look') {
      // Turn the view so the sky moves with the finger.
      const perPx = MathUtils.degToRad(this.camera.fov) / this.element.clientHeight;
      this.player.yaw += (f.x - p.x) * perPx;
      this.player.pitch = MathUtils.clamp(this.player.pitch + (f.y - p.y) * perPx, MIN_PITCH, MAX_PITCH);
      return;
    }
    if (this.gesture !== 'pan') return;
    this.syncCamera();
    const before = this.tmp.copy(this.player.position);
    this.grabTo(this.anchor, f.x, f.y);
    const k = 1 - Math.exp(-12 * dt);
    if (dt > 0) this.panVelocity.lerp(this.hit.subVectors(this.player.position, before).divideScalar(dt), k);
  }

  private twoFingers(ids: number[]): void {
    if (this.player.ride) return;
    const a = this.fingers.get(ids[0])!;
    const b = this.fingers.get(ids[1])!;
    const pa = this.prev.get(ids[0])!;
    const pb = this.prev.get(ids[1])!;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const prevDist = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    let turn = angle - Math.atan2(pb.y - pa.y, pb.x - pa.x);
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dyA = a.y - pa.y;
    const dyB = b.y - pb.y;

    if (this.gesture === 'two') {
      // Decide: fingers sliding up or down together tilt; anything else pinches.
      const spread = Math.abs(dist - prevDist) + Math.abs(turn) * dist * 0.5;
      const together = dyA * dyB > 0 ? Math.min(Math.abs(dyA), Math.abs(dyB)) : 0;
      this.lockMove += spread + Math.abs(mx - (pa.x + pb.x) / 2) + Math.abs(my - (pa.y + pb.y) / 2);
      this.tiltMove += together;
      if (this.lockMove < LOCK_PX) return;
      const sideBySide = Math.abs(b.y - a.y) < Math.abs(b.x - a.x) * 1.2;
      this.gesture = sideBySide && this.tiltMove > this.lockMove * 0.6 ? 'tilt' : 'pinch';
      return;
    }

    if (this.gesture === 'tilt') {
      const delta = -((dyA + dyB) / 2) * TILT_PER_PX;
      // Over ground, swing round the spot between the fingers; over the sky (at street level, say), tilt the head.
      if (this.grounded) this.orbitPitch(delta);
      else this.player.pitch = MathUtils.clamp(this.player.pitch + delta, MIN_PITCH, MAX_PITCH);
      return;
    }

    // Pinch: zoom and turn around the spot between the fingers, and keep it under them.
    if (prevDist > 1) this.zoom(this.anchor, dist / prevDist);
    this.twist += turn;
    if (!this.rotating && Math.abs(this.twist) > ROTATE_START) {
      this.rotating = true;
      turn = this.twist;
    }
    // Over ground, turn round the spot between the fingers; over the sky, turn where you stand (the sky stays under them).
    if (this.rotating) {
      if (this.grounded) this.orbitYaw(this.anchor, turn);
      else this.turnInPlace(turn);
    }
    this.syncCamera();
    this.grabTo(this.anchor, mx, my);
  }

  /** After a fling the city glides on and slows; a double tap zooms in smoothly. */
  private coast(dt: number): void {
    if (this.player.ride) return;
    if (this.glide.lengthSq() > 0.25) {
      this.player.position.addScaledVector(this.glide, dt);
      this.glide.multiplyScalar(Math.exp(-GLIDE * dt));
      this.keepAboveGround();
    } else {
      this.glide.set(0, 0, 0);
    }
    if (this.zoomLeft > 1e-3) {
      const step = this.zoomLeft * (1 - Math.exp(-10 * dt));
      this.zoomLeft -= step;
      this.player.takeControl();
      this.zoom(this.zoomAt, Math.exp(step));
    }
  }

  /** Moves the camera sideways so the world point `p` sits under screen point (x, y). */
  private grabTo(p: Vector3, x: number, y: number): void {
    this.rayThrough(x, y, this.ray);
    const cam = this.player.position;
    // A stand-in (or a grip let go of) stays at its distance along the ray: nothing to slide along, so the camera
    // only follows the fingers' turn and can't run off.
    let t = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
    if (this.grounded) {
      // Where the ray meets the level of p. Toward or above the horizon that's far off or nowhere: let go of the
      // ground there and hold p at its distance instead. (Capping the reach let the camera run off: each frame's
      // cap grew with the last frame's move, kilometers at a time.)
      const drop = cam.y - p.y;
      const reach = Math.max(this.horizontal(p) * 4, drop * 4, 200);
      const flat = Math.hypot(this.ray.x, this.ray.z) || 1e-6;
      const level = this.ray.y < -1e-4 ? drop / -this.ray.y : Infinity;
      if (level > 0 && level * flat <= reach) t = level;
      else this.grounded = false;
    }
    if (!(t > 0) || !Number.isFinite(t)) return;
    cam.x += p.x - (cam.x + this.ray.x * t);
    cam.z += p.z - (cam.z + this.ray.z * t);
    this.keepAboveGround();
  }

  /** Moves the camera toward (ratio > 1) or away from the world point p. */
  private zoom(p: Vector3, ratio: number): void {
    const cam = this.player.position;
    const offset = this.tmp.subVectors(cam, p);
    const d = offset.length();
    const next = MathUtils.clamp(d / ratio, MIN_DISTANCE, MAX_ALTITUDE * 2);
    offset.multiplyScalar(next / Math.max(d, 1e-6));
    cam.copy(p).add(offset);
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
  }

  /** Tilts the view, swinging the camera around the anchor so it stays in sight. */
  private orbitPitch(delta: number): void {
    const pitch = MathUtils.clamp(this.player.pitch + delta, MIN_PITCH, MAX_PITCH);
    const applied = pitch - this.player.pitch;
    if (!applied) return;
    const yaw = this.player.yaw;
    this.tmp.set(Math.cos(yaw), 0, -Math.sin(yaw)); // the camera's right
    const offset = this.hit.subVectors(this.player.position, this.anchor).applyAxisAngle(this.tmp, applied);
    this.player.position.copy(this.anchor).add(offset);
    this.player.pitch = pitch;
    this.keepAboveGround();
  }

  private keepAboveGround(): void {
    const cam = this.player.position;
    const floor = Math.max(this.terrain.heightAt(cam.x, cam.z), 0) + MIN_ABOVE;
    cam.y = MathUtils.clamp(cam.y, floor, MAX_ALTITUDE);
  }

  /** Close enough to drag: further away, a finger moves the view too fast to follow. */
  private grabbable(p: Vector3): boolean {
    const altitude = this.player.position.y - Math.max(this.terrain.heightAt(this.player.position.x, this.player.position.z), 0);
    return this.horizontal(p) < Math.max(altitude, 2) * 30 + 150;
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
      t += 1 + t * 0.03;
      const y = o.y + dir.y * t;
      if (y <= ground(t)) {
        // Narrow it down between the last point above the ground and this one.
        for (let i = 0; i < 8; i++) {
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
    const altitude = this.player.position.y - Math.max(this.terrain.heightAt(this.player.position.x, this.player.position.z), 0);
    out.copy(this.camera.position).addScaledVector(dir, Math.max(altitude * 2, 150));
  }
}
