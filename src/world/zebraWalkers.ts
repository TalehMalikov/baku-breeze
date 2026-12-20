/**
 * People at and on the crossings, for the cars to give way to. Pedestrians
 * (pedestrians.ts) post them every frame; on their next update the cars
 * (traffic.ts) stop short of the crossing for anyone on it, and for anyone
 * at a zebra's kerb about to cross if they can stop without braking hard, and
 * mark each walker who has a car coming that won't stop (or can't), so they
 * wait at the kerb for it to pass.
 */

/**
 * How a walker is there: at a zebra's kerb (the cars give way), at an unmarked crossing's (they
 * look for a gap), out on the road, or at a zebra's kerb having waited a while (stepping out, so
 * the cars brake harder for them).
 */
export const AT_ZEBRA = 0;
export const AT_GAP = 1;
export const CROSSING = 2;
export const AT_ZEBRA_BOLD = 3;

const MAX = 64;
const FIELDS = 6;
const COMFORT = 2.2; // m/s²: a driver gives way to someone waiting if this braking will do
const FIRM = 4.2; // or this, for someone who has waited a while
const LOOK = 4.5; // seconds ahead a car counts as coming
const BEHIND = 2.5; // meters past a car's lane a walker on the road still holds it
const AHEAD = 6; // and meters before it

export class ZebraWalkers {
  count = 0;
  /** Per walker: x, z, the way they cross (unit x, z), how they are there, and meters before them where the cars stop. */
  readonly data = new Float32Array(MAX * FIELDS);
  /** Per walker, set by the cars each update: 1 while no car that won't stop for them is coming. */
  readonly clear = new Uint8Array(MAX);
  /** Around them all, with room for the cars that mind them. */
  private x0 = 0;
  private x1 = 0;
  private z0 = 0;
  private z1 = 0;

  /** Posts a walker for the cars' next update; returns their slot, or -1 when full. */
  post(x: number, z: number, ux: number, uz: number, mode: number, back: number): number {
    if (this.count >= MAX) return -1;
    const k = this.count++;
    const d = this.data;
    const o = k * FIELDS;
    d[o] = x;
    d[o + 1] = z;
    d[o + 2] = ux;
    d[o + 3] = uz;
    d[o + 4] = mode;
    d[o + 5] = back;
    this.clear[k] = 0; // not known until the cars have looked
    return k;
  }

  /** Before the cars move: everyone posted is clear until a car says otherwise. */
  begin(): void {
    this.clear.fill(1, 0, this.count);
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let k = 0; k < this.count; k++) {
      const x = this.data[k * FIELDS];
      const z = this.data[k * FIELDS + 1];
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      z0 = Math.min(z0, z);
      z1 = Math.max(z1, z);
    }
    this.x0 = x0 - 60;
    this.x1 = x1 + 60;
    this.z0 = z0 - 60;
    this.z1 = z1 + 60;
  }

  /**
   * For a car at (x, z) heading `heading` (radians about Y, 0 facing -Z) at `v` m/s, `len` long:
   * the gap (meters, front bumper to where it stops) it keeps to the walkers it gives way to, or
   * Infinity; walkers it won't stop for are marked not clear.
   */
  gapFor(x: number, z: number, heading: number, v: number, len: number): number {
    if (x < this.x0 || x > this.x1 || z < this.z0 || z > this.z1) return Infinity;
    const d = this.data;
    const fx = -Math.sin(heading);
    const fz = -Math.cos(heading);
    const need = (v * v) / (2 * COMFORT);
    const firm = (v * v) / (2 * FIRM);
    let gap = Infinity;
    for (let k = 0; k < this.count; k++) {
      const o = k * FIELDS;
      const rx = d[o] - x;
      const rz = d[o + 1] - z;
      if (rx > 60 || rx < -60 || rz > 60 || rz < -60) continue;
      const ux = d[o + 2];
      const uz = d[o + 3];
      // Only cars driving along the road they cross (across their way).
      if (Math.abs(fx * uz - fz * ux) < 0.6) continue;
      const ahead = rx * fx + rz * fz;
      if (ahead < -len / 2 - 1) continue;
      // Where the car's path lies along the walker's way: just behind them, or a few meters ahead.
      const across = -(rx * ux + rz * uz);
      if (across < -BEHIND || across > AHEAD) continue;
      const g = ahead - len / 2 - d[o + 5];
      const mode = d[o + 4];
      if (mode !== CROSSING && g > 45) continue;
      if (mode === CROSSING ? g > -1 : mode === AT_ZEBRA ? g > need : mode === AT_ZEBRA_BOLD && g > firm) {
        if (g < gap) gap = g;
      } else if (g < v * LOOK + 3) this.clear[k] = 0;
    }
    return gap;
  }
}
