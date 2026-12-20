import { BufferGeometry, Color, Float32BufferAttribute, IcosahedronGeometry, Vector3 } from 'three';

const UP = new Vector3(0, 1, 0);

/** Builds wood: tapered tubes along polylines and lumpy blobs, vertex colored, with a bark strength per vertex. */
export class Wood {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly col: number[] = [];
  private readonly bark: number[] = [];
  private readonly idx: number[] = [];

  /** A tube through pts with the given radii; `fissure` is the bark's furrow depth (negative: plane-tree patches). */
  tube(pts: Vector3[], radii: number[], sides: number, color: (p: Vector3) => Color, fissure: number): void {
    const n = new Vector3();
    const b = new Vector3();
    const t = new Vector3();
    const q = new Vector3();
    const d = new Vector3();
    for (let i = 0; i < pts.length; i++) {
      t.copy(pts[Math.min(i + 1, pts.length - 1)]).sub(pts[Math.max(i - 1, 0)]);
      if (t.lengthSq() < 1e-10) t.copy(UP);
      t.normalize();
      if (i === 0) {
        n.set(1, 0, 0);
        if (Math.abs(t.x) > 0.9) n.set(0, 0, 1);
      }
      // Parallel transport: keep the ring's frame from twisting along the tube.
      n.addScaledVector(t, -n.dot(t));
      if (n.lengthSq() < 1e-10) n.set(t.y, -t.x, 0);
      n.normalize();
      b.crossVectors(t, n);
      const first = this.pos.length / 3;
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        d.copy(n).multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a));
        q.copy(pts[i]).addScaledVector(d, radii[i]);
        this.pos.push(q.x, q.y, q.z);
        this.nrm.push(d.x, d.y, d.z);
        const c = color(q);
        this.col.push(c.r, c.g, c.b);
        this.bark.push(fissure);
      }
      if (i > 0) {
        const prev = first - sides;
        for (let k = 0; k < sides; k++) {
          const k1 = (k + 1) % sides;
          // Wound counter-clockwise seen from outside, so the outside is the front.
          this.idx.push(prev + k, first + k1, first + k, prev + k, prev + k1, first + k1);
        }
      }
    }
  }

  /** A lumpy ellipsoid (a crown's dark core, a pollarded knuckle). */
  blob(c: Vector3, rx: number, ry: number, rz: number, color: (p: Vector3) => Color, detail: number, seed: number, fissure = 0): void {
    const g = new IcosahedronGeometry(1, detail);
    const pos = g.getAttribute('position');
    const p = new Vector3();
    const first = this.pos.length / 3;
    // IcosahedronGeometry is non-indexed: weld its corners so the lumps stay closed.
    const welded = new Map<string, number>();
    const remap: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      const key = `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`;
      let k = welded.get(key);
      if (k === undefined) {
        k = welded.size;
        welded.set(key, k);
        const bump = 0.84 + 0.32 * Math.abs(Math.sin(p.x * 5.1 + seed) * Math.cos(p.y * 4.3 - p.z * 3.7 + seed * 0.7));
        const n = p.clone().normalize();
        p.set(c.x + p.x * rx * bump, c.y + p.y * ry * bump, c.z + p.z * rz * bump);
        this.pos.push(p.x, p.y, p.z);
        this.nrm.push(n.x, n.y, n.z);
        const col = color(p);
        this.col.push(col.r, col.g, col.b);
        this.bark.push(fissure);
      }
      remap.push(first + k);
    }
    this.idx.push(...remap);
    g.dispose();
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('aBark', new Float32BufferAttribute(this.bark, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}
