import { Color } from 'three';
import { QUALITY } from '../render/quality';

/**
 * The nearest cars' lamps, for winter's falling snow to glow in (snowfall.ts): flakes inside a
 * car's headlight beams shine warm white, and those just behind it faint red in its tail lights.
 * The traffic offers each car as it draws them; the nearest few are kept here, in arrays the
 * snowfall's shader reads as uniforms, refilled every frame without allocating. Off in summer.
 */
export const CAR_LAMPS = QUALITY.low ? 6 : 12;
/** Cars farther than this from the camera don't light the flakes round it. */
const REACH = 70;

export class CarLamps {
  /** Per car: x, y (lamp height), z of its middle, and half its length. */
  readonly pos = new Float32Array(CAR_LAMPS * 4);
  /** Per car: forward x, z, 1 if it's a car (0: an empty slot, after the cars), 0. */
  readonly dir = new Float32Array(CAR_LAMPS * 4);
  /** Whether the flakes are falling (set by the snowfall); nothing is gathered when not. */
  active = false;
  private readonly dist = new Float32Array(CAR_LAMPS);
  private count = 0;

  /** Starts gathering for a frame. */
  begin(): void {
    this.count = 0;
  }

  /** A car `d` meters from the camera: middle on the ground (x, y, z), heading (fx, fz), length. */
  offer(d: number, x: number, y: number, z: number, fx: number, fz: number, length: number): void {
    if (!this.active || d > REACH) return;
    const n = this.count;
    if (n === CAR_LAMPS && d >= this.dist[n - 1]) return;
    // Kept nearest first: shift the farther ones down one.
    let i = Math.min(n, CAR_LAMPS - 1);
    while (i > 0 && this.dist[i - 1] > d) {
      this.dist[i] = this.dist[i - 1];
      this.pos.copyWithin(i * 4, (i - 1) * 4, i * 4);
      this.dir.copyWithin(i * 4, (i - 1) * 4, i * 4);
      i--;
    }
    this.dist[i] = d;
    this.pos[i * 4] = x;
    this.pos[i * 4 + 1] = y + 0.7;
    this.pos[i * 4 + 2] = z;
    this.pos[i * 4 + 3] = length / 2;
    this.dir[i * 4] = fx;
    this.dir[i * 4 + 1] = fz;
    this.dir[i * 4 + 2] = 1;
    if (n < CAR_LAMPS) this.count++;
  }

  /** Ends the frame: empties the slots no car filled. */
  end(): void {
    for (let i = this.count; i < CAR_LAMPS; i++) this.dir[i * 4 + 2] = 0;
  }
}

/** The one set of lamps the traffic fills and the snowfall reads. */
export const carLamps = new CarLamps();

/** Seconds a car stands still before the falling snow starts to cover its glass and bonnet again, and has. */
const SNOW_OVER: [number, number] = [90, 420];
let movedAt = new Float32Array(0);
const tint = new Color();

/**
 * A car's color as the traffic draws it, carrying in winter how snowed-over it is for its shader
 * (trafficMaterial.ts, render/snowCover.ts): 2 x how clean it's kept (7 being driven, 0 standing
 * for minutes) added to green, and 2 x how much snow it carries on top (0-3, by the car) to blue.
 * In summer, the color as it is.
 */
export function carSnowColor(color: Color, id: number, moving: boolean, time: number): Color {
  if (!carLamps.active) return color;
  if (id >= movedAt.length) {
    const grown = new Float32Array(Math.max(id + 1, movedAt.length * 2, 64)).fill(-1); // -1: not seen yet
    grown.set(movedAt);
    movedAt = grown;
  }
  // A car seen for the first time (one just come into the city, maybe queuing) counts as just driven.
  if (moving || movedAt[id] < 0 || movedAt[id] > time) movedAt[id] = time;
  const t = Math.min(1, Math.max(0, (time - movedAt[id] - SNOW_OVER[0]) / (SNOW_OVER[1] - SNOW_OVER[0])));
  const clean = Math.round((1 - t * t * (3 - 2 * t)) * 7);
  const load = (Math.imul(id + 1, 2654435761) >>> 29) & 3;
  return tint.setRGB(color.r, color.g + 2 * clean, color.b + 2 * load);
}
