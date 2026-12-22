import { BoxGeometry, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { addLampLight } from '../../render/lampLight';
import { QUALITY } from '../../render/quality';
import type { Terrain } from '../terrain';

const CAPACITY = QUALITY.low ? 40 : 170;
const GRAVITY = 9.81;

/**
 * Bits knocked off a car: slivers of bumper, trim, lamp and paint. They fly,
 * tumble and bounce for a second or two, then lie where they fell for the rest
 * of the visit (past the budget, the oldest are picked up again). One draw; no
 * work once they lie still.
 */
export class Debris {
  readonly mesh: InstancedMesh;
  private readonly p = new Float32Array(CAPACITY * 3);
  private readonly v = new Float32Array(CAPACITY * 3);
  private readonly spin = new Float32Array(CAPACITY * 4); // axis, rad/s
  private readonly q = Array.from({ length: CAPACITY }, () => new Quaternion());
  private readonly size = new Float32Array(CAPACITY * 3);
  private readonly alive = new Uint8Array(CAPACITY);
  private next = 0;
  private count = 0;
  private flying = 0;
  private readonly m = new Matrix4();
  private readonly tp = new Vector3();
  private readonly ts = new Vector3();
  private readonly tq = new Quaternion();
  private readonly up = new Vector3();

  constructor(private readonly terrain: Terrain) {
    // A bent, torn sliver.
    const g = new BoxGeometry(1, 0.12, 0.6, 2, 1, 1);
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setXYZ(i, x + (z > 0 ? 0.13 * Math.sign(x) : 0), pos.getY(i) + (Math.abs(x) < 0.1 ? 0.16 : z * 0.12 * Math.sign(x)), z * (x > 0.1 ? 0.45 : 1));
    }
    g.computeVertexNormals();
    const m = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.45, metalness: 0.1 });
    m.name = 'crash-debris';
    addLampLight(m, { perVertex: true, strength: 0.8 });
    this.mesh = new InstancedMesh(g, m, CAPACITY);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(CAPACITY * 3).fill(1), 3).setUsage(DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = !QUALITY.low;
    this.mesh.name = 'crash-debris';
  }

  /** Throws `n` bits from (x, y, z), carried along at (vx, vz), in the car's paint and its black and chrome. */
  burst(x: number, y: number, z: number, vx: number, vz: number, n: number, paint: Color): void {
    const bits = QUALITY.low ? Math.ceil(n / 3) : n;
    for (let i = 0; i < bits; i++) {
      const k = this.next;
      this.next = (this.next + 1) % CAPACITY;
      this.count = Math.max(this.count, k + 1);
      const r = Math.random();
      const big = i === 0 && n > 6;
      const s = big ? 0.42 + r * 0.3 : 0.05 + r * r * 0.2;
      this.size.set([s, big ? 0.16 : s * 0.7, big ? 0.22 : s], k * 3);
      this.p.set([x + (Math.random() - 0.5) * 0.8, y + Math.random() * 0.4, z + (Math.random() - 0.5) * 0.8], k * 3);
      const a = Math.random() * Math.PI * 2;
      const out = 0.8 + Math.random() * 3.2;
      const keep = 0.25 + Math.random() * 0.65;
      this.v.set([vx * keep + Math.cos(a) * out, 0.8 + Math.random() * 3, vz * keep + Math.sin(a) * out], k * 3);
      this.up.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      this.spin.set([this.up.x, this.up.y, this.up.z, (Math.random() - 0.5) * 24], k * 4);
      this.q[k].setFromAxisAngle(this.up, a);
      if (!this.alive[k]) this.flying++;
      this.alive[k] = 1;
      const c = Math.random();
      if (c < 0.45) this.mesh.instanceColor!.setXYZ(k, Math.min(paint.r % 2, 1), Math.min(paint.g % 2, 1), Math.min(paint.b % 2, 1));
      else if (c < 0.88) this.mesh.instanceColor!.setXYZ(k, 0.014, 0.014, 0.015);
      else if (c < 0.95) this.mesh.instanceColor!.setXYZ(k, 0.55, 0.57, 0.6);
      else this.mesh.instanceColor!.setXYZ(k, 0.35, 0.02, 0.02);
    }
    this.mesh.instanceColor!.needsUpdate = true;
  }

  update(dt: number): void {
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    if (!this.flying || dt <= 0) return;
    const { p, v } = this;
    for (let k = 0; k < this.count; k++) {
      if (!this.alive[k]) continue;
      const o = k * 3;
      v[o + 1] -= GRAVITY * dt;
      p[o] += v[o] * dt;
      p[o + 1] += v[o + 1] * dt;
      p[o + 2] += v[o + 2] * dt;
      const q = this.q[k];
      this.tp.set(this.spin[k * 4], this.spin[k * 4 + 1], this.spin[k * 4 + 2]);
      q.premultiply(this.tq.setFromAxisAngle(this.tp, this.spin[k * 4 + 3] * dt));
      const ground = this.terrain.heightAt(p[o], p[o + 2]) + 0.015;
      if (p[o + 1] < ground) {
        p[o + 1] = ground;
        v[o + 1] = Math.abs(v[o + 1]) * 0.3;
        const slow = Math.exp(-7 * dt) * 0.8;
        v[o] *= slow;
        v[o + 2] *= slow;
        this.spin[k * 4 + 3] *= 0.55;
        // Down to lying flat.
        this.up.set(0, 1, 0).applyQuaternion(q);
        this.tp.set(0, Math.sign(this.up.y || 1), 0);
        q.premultiply(this.tq.setFromUnitVectors(this.up, this.tp).slerp(IDENTITY, 0.6));
        if (Math.abs(v[o]) + Math.abs(v[o + 1]) + Math.abs(v[o + 2]) < 0.45) {
          this.alive[k] = 0;
          this.flying--;
          this.up.set(0, 1, 0).applyQuaternion(q);
          q.premultiply(this.tq.setFromUnitVectors(this.up, this.tp));
        }
      }
      this.m.compose(this.tp.fromArray(p, o), q, this.ts.fromArray(this.size, o));
      this.mesh.setMatrixAt(k, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const IDENTITY = new Quaternion();
