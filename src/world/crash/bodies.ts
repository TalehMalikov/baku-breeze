import { Matrix4, type Frustum, type Sphere } from 'three';
import { POSE } from '../peopleBody';
import { BODY_SLOTS, RAG_SLOTS, ragUniform } from '../peopleShading';
import { trafficBlockers } from '../trafficBlockers';
import type { Crowd, Looks } from '../pedestrians';

const RANGE = 280;

interface Lying {
  x: number;
  y: number;
  z: number;
  at: number;
  matrix: Matrix4;
  blocker: number;
}

/**
 * The people killed in this visit, lying where they fell: each one's looks and
 * final pose, kept in the slots of the pose texture after the ragdolls'. They're
 * drawn with the crowd (no draw calls of their own) and never move again. With
 * every slot taken, the oldest out of view makes way.
 */
export class Bodies {
  private readonly list: (Lying | null)[] = Array<Lying | null>(BODY_SLOTS).fill(null);
  private frustum: Frustum | null = null;
  private sphere: Sphere | null = null;
  private clock = 0;
  count = 0;

  constructor(readonly looks: Looks) {}

  private seen(b: Lying): boolean {
    if (!this.frustum || !this.sphere) return false;
    this.sphere.center.set(b.x, b.y, b.z);
    this.sphere.radius = 1.4;
    return this.frustum.intersectsSphere(this.sphere);
  }

  /** Keeps someone who has come to rest: looks `i` of `looks`, pose `values`, drawn by `matrix`, their pelvis at (x, y, z). */
  keep(looks: Looks, i: number, values: Float32Array, matrix: Matrix4, x: number, y: number, z: number, heading: number): void {
    let s = this.list.indexOf(null);
    if (s < 0) {
      let least = Infinity;
      this.list.forEach((b, k) => {
        const at = b!.at + (this.seen(b!) ? 1e9 : 0);
        if (at < least) {
          least = at;
          s = k;
        }
      });
      trafficBlockers.remove(this.list[s]!.blocker);
      this.count--;
    }
    this.looks.copy(looks, i, s);
    ragUniform.set(RAG_SLOTS + s, values);
    this.list[s] = { x, y, z, at: this.clock++, matrix: matrix.clone(), blocker: trafficBlockers.add({ x, z, heading, halfLength: 0.85, halfWidth: 0.3 }) };
    this.count++;
  }

  /** Draws those in view into the crowd at their distance. */
  draw(crowdAt: (d: number) => Crowd, frustum: Frustum, sphere: Sphere, cx: number, cz: number): void {
    this.frustum = frustum;
    this.sphere = sphere;
    if (!this.count) return;
    for (let s = 0; s < BODY_SLOTS; s++) {
      const b = this.list[s];
      if (!b) continue;
      const d = Math.hypot(b.x - cx, b.z - cz);
      if (d > RANGE || !this.seen(b)) continue;
      crowdAt(d).add(b.matrix.elements, 0, this.looks, s, 0, POSE.rag, RAG_SLOTS + s, 0);
    }
  }

  /** Steps a walker's target at p round anyone lying there, in place. */
  avoid(p: { x: number; z: number }): void {
    for (const b of this.list) {
      if (!b) continue;
      const dx = p.x - b.x;
      const dz = p.z - b.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 1.7 || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      p.x = b.x + (dx / d) * 1.3;
      p.z = b.z + (dz / d) * 1.3;
    }
  }
}
