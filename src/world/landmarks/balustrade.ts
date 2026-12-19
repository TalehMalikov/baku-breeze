import { InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Material } from 'three';
import { MeshBuilder, type ProfilePoint, type V2 } from './meshBuilder';

/**
 * Stone balustrades in the Baku manner: a plinth, turned vase balusters, a
 * broad coping rail, and square piers at the ends and every few meters. The
 * plinth, rail and piers go into a MeshBuilder; the balusters are instances of
 * one turned shape, so long runs cost one draw call.
 */

export const BALUSTER_H = 0.62;
const PLINTH_H = 0.16;
const RAIL_H = 0.14;
const SPACING = 0.27;
const PIER_EVERY = 3.2;

/** The turned baluster, standing on y = 0, `sides` facets round. */
export function balusterGeometry(sides: number): BufferGeometry {
  const profile: ProfilePoint[] = [
    { r: 0.085, y: 0 },
    { r: 0.085, y: 0.05 },
    { r: 0.058, y: 0.085 },
    { r: 0.072, y: 0.15 },
    { r: 0.102, y: 0.26 },
    { r: 0.088, y: 0.35 },
    { r: 0.046, y: 0.44 },
    { r: 0.04, y: 0.49 },
    { r: 0.066, y: 0.53 },
    { r: 0.08, y: BALUSTER_H },
  ];
  const mb = new MeshBuilder();
  mb.ground = 0;
  mb.lathe(0, 0, profile, sides, { phase: Math.PI / sides });
  return mb.build();
}

export class Balustrades {
  private readonly matrices: Matrix4[] = [];
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly p = new Vector3();
  private readonly s = new Vector3(1, 1, 1);
  private readonly up = new Vector3(0, 1, 0);

  constructor(private readonly stone: MeshBuilder) {}

  /**
   * A straight run from a to b, its plinth standing at ya at a and yb at b
   * (sloping between, for a flight of stairs). Piers at both ends unless told
   * otherwise.
   */
  run(a: V2, b: V2, ya: number, yb: number, opts: { pierA?: boolean; pierB?: boolean; ground?: number } = {}): void {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.3) return;
    const dx = (b[0] - a[0]) / len;
    const dz = (b[1] - a[1]) / len;
    const st = this.stone;
    if (opts.ground !== undefined) st.ground = opts.ground;
    // Plinth and rail: boxes with sloping tops, both faces and the top.
    const slab = (y0a: number, y1a: number, y0b: number, y1b: number, half: number) => {
      const ox = dz * half;
      const oz = -dx * half;
      st.wall(a[0] + ox, a[1] + oz, b[0] + ox, b[1] + oz, y0a, y1a, y0b, y1b);
      st.wall(b[0] - ox, b[1] - oz, a[0] - ox, a[1] - oz, y0b, y1b, y0a, y1a);
      st.quad([a[0] + ox, y1a, a[1] + oz], [b[0] + ox, y1b, b[1] + oz], [b[0] - ox, y1b, b[1] - oz], [a[0] - ox, y1a, a[1] - oz], [[0, 0], [len, 0], [len, half * 2], [0, half * 2]]);
      st.quad([a[0] - ox, y0a, a[1] - oz], [b[0] - ox, y0b, b[1] - oz], [b[0] + ox, y0b, b[1] + oz], [a[0] + ox, y0a, a[1] + oz], [[0, 0], [len, 0], [len, half * 2], [0, half * 2]]);
    };
    slab(ya - 0.05, ya + PLINTH_H, yb - 0.05, yb + PLINTH_H, 0.15);
    const r0 = PLINTH_H + BALUSTER_H;
    slab(ya + r0, ya + r0 + RAIL_H, yb + r0, yb + r0 + RAIL_H, 0.17);
    // Piers.
    const pierAt = (t: number) => {
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[1] + (b[1] - a[1]) * t;
      const y = ya + (yb - ya) * t;
      st.box(x, z, y - 0.05, y + r0 + RAIL_H + 0.05, 0.42, 0.42, Math.atan2(dz, dx));
      st.box(x, z, y + r0 + RAIL_H + 0.05, y + r0 + RAIL_H + 0.12, 0.5, 0.5, Math.atan2(dz, dx));
    };
    const piers = Math.max(1, Math.round(len / PIER_EVERY));
    for (let k = 0; k <= piers; k++) {
      if (k === 0 && opts.pierA === false) continue;
      if (k === piers && opts.pierB === false) continue;
      pierAt(k / piers);
    }
    // Balusters between the piers.
    for (let k = 0; k < piers; k++) {
      const t0 = k / piers;
      const t1 = (k + 1) / piers;
      const span = (t1 - t0) * len - 0.42;
      const n = Math.max(1, Math.floor(span / SPACING));
      for (let i = 0; i < n; i++) {
        const t = t0 + ((0.21 + (span * (i + 0.5)) / n) / len);
        const y = ya + (yb - ya) * t + PLINTH_H;
        this.add(a[0] + (b[0] - a[0]) * t, y, a[1] + (b[1] - a[1]) * t, Math.atan2(dz, dx));
      }
    }
  }

  /** A run along a polyline (each segment straight), piers at its ends and, unless `corners` is false, at its corners. */
  path(pts: V2[], ys: number[], corners = true): void {
    const last = pts.length - 2;
    for (let i = 0; i <= last; i++) this.run(pts[i], pts[i + 1], ys[i], ys[i + 1], { pierA: i === 0, pierB: corners || i === last });
  }

  private add(x: number, y: number, z: number, heading: number): void {
    this.q.setFromAxisAngle(this.up, -heading);
    this.p.set(x, y, z);
    this.matrices.push(this.m.compose(this.p, this.q, this.s).clone());
  }

  get count(): number {
    return this.matrices.length;
  }

  /** The balusters as one instanced mesh. */
  build(geometry: BufferGeometry, material: Material): InstancedMesh {
    const mesh = new InstancedMesh(geometry, material, Math.max(1, this.matrices.length));
    this.matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.count = this.matrices.length;
    mesh.computeBoundingSphere();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}
