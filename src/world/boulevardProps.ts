import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CubicBezierCurve3,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { at, globe, GLASS, IRON, merge, part } from './propKit';

/**
 * Street furniture of the Boulevard's promenade, after photos: the newer
 * stretches' tall double-arm LED lamps, the central promenade's black
 * four-globe lamps, the bins in a stone ring and the wooden flower planters.
 * Every model faces +Z (toward the sea when placed).
 */

const LAMP_GRAY = new Color('#767b80');
const STONE = new Color('#d6cfc1');
const RING_STONE = new Color('#b9b1a3');
const BOX_WOOD = new Color('#5e2a20');
const SLAT_WOOD = new Color('#5b3624');
const STEEL = new Color('#55595d');
const THUJA = new Color('#24401c');

/**
 * A tube along points in the plane x = 0, its radius tapering from r0 to r1.
 * The rings are built square to the path, so the bends keep their thickness.
 */
function taperedTube(points: Vector3[], r0: number, r1: number, sides = 6): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const b = new Vector3(1, 0, 0); // the path lies in the y/z plane
  const t = new Vector3();
  const n = new Vector3();
  const d = new Vector3();
  points.forEach((p, k) => {
    const prev = points[Math.max(k - 1, 0)];
    const next = points[Math.min(k + 1, points.length - 1)];
    t.subVectors(next, prev).normalize();
    n.crossVectors(b, t).normalize();
    const r = r0 + (r1 - r0) * (k / (points.length - 1));
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      d.copy(n).multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a));
      positions.push(p.x + d.x * r, p.y + d.y * r, p.z + d.z * r);
      normals.push(d.x, d.y, d.z);
    }
  });
  const row = sides + 1;
  for (let k = 0; k + 1 < points.length; k++) {
    for (let s = 0; s < sides; s++) {
      const a = k * row + s;
      const c = (k + 1) * row + s;
      indices.push(a, a + 1, c, a + 1, c + 1, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  g.setIndex(indices);
  return g;
}

/** A flat ring in the x/y plane (a band of width w and depth d around radius r), with sharp edges. */
function ringBand(r: number, w: number, depth: number, segments: number): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const ro = r + w / 2;
  const ri = r - w / 2;
  const h = depth / 2;
  const quad = (p: number[][], nrm: number[][]) => {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      positions.push(...p[k]);
      normals.push(...nrm[k]);
    }
  };
  for (let s = 0; s < segments; s++) {
    const a0 = (s / segments) * Math.PI * 2;
    const a1 = ((s + 1) / segments) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    // Outer and inner rims (normals smooth around the ring), then the flat faces.
    quad([[c0 * ro, s0 * ro, h], [c0 * ro, s0 * ro, -h], [c1 * ro, s1 * ro, -h], [c1 * ro, s1 * ro, h]], [[c0, s0, 0], [c0, s0, 0], [c1, s1, 0], [c1, s1, 0]]);
    quad([[c0 * ri, s0 * ri, -h], [c0 * ri, s0 * ri, h], [c1 * ri, s1 * ri, h], [c1 * ri, s1 * ri, -h]], [[-c0, -s0, 0], [-c0, -s0, 0], [-c1, -s1, 0], [-c1, -s1, 0]]);
    const f = [0, 0, 1];
    const bk = [0, 0, -1];
    quad([[c0 * ri, s0 * ri, h], [c0 * ro, s0 * ro, h], [c1 * ro, s1 * ro, h], [c1 * ri, s1 * ri, h]], [f, f, f, f]);
    quad([[c0 * ro, s0 * ro, -h], [c0 * ri, s0 * ri, -h], [c1 * ri, s1 * ri, -h], [c1 * ro, s1 * ro, -h]], [bk, bk, bk, bk]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  return g;
}

/** Points along a cubic Bezier in the y/z plane, given as [z, y] pairs. */
function bezier(p: [number, number][], steps: number): Vector3[] {
  const curve = new CubicBezierCurve3(...(p.map(([z, y]) => new Vector3(0, y, z)) as [Vector3, Vector3, Vector3, Vector3]));
  return curve.getPoints(steps);
}

/** An LED head at the end of an arm: a slim pod along the arm's last direction, its glass underneath. */
function ledHead(tip: Vector3, before: Vector3): BufferGeometry[] {
  // The arm's last direction (unit, in the y/z plane), and the side of it facing down.
  const len = Math.hypot(tip.z - before.z, tip.y - before.y) || 1;
  const az = (tip.z - before.z) / len;
  const ay = (tip.y - before.y) / len;
  const sign = az < 0 ? -1 : 1;
  const downY = -Math.abs(az);
  const downZ = ay * sign;
  const place = (g: BufferGeometry, along: number, drop: number) => {
    // Turn the pod's +Z along the arm, then move it out to the tip.
    g.rotateX(Math.atan2(-ay, az));
    g.translate(0, tip.y + ay * along + downY * drop, tip.z + az * along + downZ * drop);
    return g;
  };
  return [
    part(place(new BoxGeometry(0.14, 0.07, 0.42), 0.15, 0), LAMP_GRAY),
    part(place(new BoxGeometry(0.11, 0.012, 0.34), 0.16, 0.04), GLASS, 1),
  ];
}

/**
 * The newer promenade's lamp: a tapered gray pole with a sleeve, and from its
 * top two slender arms that rise and curve apart like a tulip's leaves, the
 * taller one out over the promenade (+Z), each ending in an LED head.
 */
export function tulipLamp(): BufferGeometry {
  const parts: BufferGeometry[] = [
    part(at(new CylinderGeometry(0.2, 0.2, 0.04, 10), 0, 0.02, 0), LAMP_GRAY),
    part(at(new CylinderGeometry(0.078, 0.125, 4.3, 10, 1, true), 0, 2.15, 0), LAMP_GRAY),
    part(at(new CylinderGeometry(0.098, 0.098, 0.62, 10, 1, true), 0, 4.0, 0), LAMP_GRAY),
    part(at(new CylinderGeometry(0.06, 0.098, 0.16, 10, 1, true), 0, 4.39, 0), LAMP_GRAY),
  ];
  const arms: [number, number][][] = [
    [[0.03, 4.4], [0.06, 7.3], [0.55, 9.5], [1.75, 10.0]],
    [[-0.03, 4.4], [-0.05, 6.9], [-0.42, 8.75], [-1.3, 9.2]],
  ];
  for (const ctrl of arms) {
    const pts = bezier(ctrl, 14);
    parts.push(part(taperedTube(pts, 0.055, 0.03), LAMP_GRAY));
    parts.push(...ledHead(pts[pts.length - 1], pts[pts.length - 2]));
  }
  return merge(parts);
}

/** Where the tulip lamp's LED heads are, for the far lights (meters up). */
export const TULIP_HEAD_HEIGHT = 9.6;

/**
 * The central promenade's lamp: a tall black post on a fluted plinth, a
 * collar halfway up, and a scrolled crossbar carrying four frosted globes
 * under dark caps, with a finial in the middle.
 */
export function grandLamp(): BufferGeometry {
  const tube = (top: number, bottom: number, h: number, capped = false, sides = 8) => new CylinderGeometry(top, bottom, h, sides, 1, !capped);
  const parts: BufferGeometry[] = [
    part(at(tube(0.24, 0.3, 0.7, true), 0, 0.35, 0), IRON),
    part(at(tube(0.15, 0.21, 0.32, true), 0, 0.86, 0), IRON),
    part(at(tube(0.065, 0.095, 4.7), 0, 3.37, 0), IRON),
    part(at(tube(0.115, 0.115, 0.12, true), 0, 2.4, 0), IRON),
    part(at(tube(0.1, 0.1, 0.14, true), 0, 5.62, 0), IRON),
    part(at(tube(0.028, 0.028, 2.0, false, 6), 0, 5.8, 0, Math.PI / 2), IRON),
    part(at(tube(0.02, 0.06, 0.55), 0, 6.05, 0), IRON),
    part(at(globe(0.06), 0, 6.38, 0), IRON),
  ];
  // Scrolls under the bar, from the post out toward the outer globes.
  for (const side of [-1, 1]) {
    const scroll = new TorusGeometry(0.4, 0.02, 4, 10, Math.PI);
    scroll.rotateZ(Math.PI);
    parts.push(part(at(scroll, side * 0.42, 5.8, 0), IRON));
  }
  for (const x of [-0.95, -0.47, 0.47, 0.95]) {
    parts.push(part(at(tube(0.045, 0.075, 0.1, true), x, 5.86, 0), IRON));
    parts.push(part(at(globe(0.17), x, 6.06, 0), GLASS, 1));
    parts.push(part(at(tube(0.05, 0.19, 0.11, true), x, 6.24, 0), IRON));
  }
  return merge(parts);
}

/** Where the grand lamp's globes are, for the far lights (meters up). */
export const GRAND_GLOBE_HEIGHT = 6.05;

/**
 * The central promenade's bin: a barrel of dark wooden slats under a steel lid,
 * held inside an upright ring of pale stone on a dark foot.
 */
export function ringBin(): BufferGeometry {
  const slats = new CylinderGeometry(0.22, 0.22, 0.56, 12, 1, true);
  return merge([
    part(at(new BoxGeometry(0.62, 0.05, 0.3), 0, 0.025, 0), IRON),
    part(at(ringBand(0.4, 0.085, 0.15, 18), 0, 0.5, 0), RING_STONE),
    part(at(slats, 0, 0.5, 0), SLAT_WOOD),
    part(at(new CylinderGeometry(0.235, 0.235, 0.03, 12), 0, 0.79, 0), STEEL),
    part(at(new CylinderGeometry(0.1, 0.1, 0.006, 10), 0, 0.808, 0), new Color('#101112')),
    part(at(new BoxGeometry(0.16, 0.04, 0.05), 0.29, 0.5, 0), STEEL),
    part(at(new BoxGeometry(0.16, 0.04, 0.05), -0.29, 0.5, 0), STEEL),
  ]);
}

/**
 * A planter of wooden slats on a stone plinth, with rounded stone ends,
 * heaped with flowers: small blooms of one color among dark leaves.
 */
export function planter(flower: Color): BufferGeometry {
  const half = (r: number, h: number, start: number) => new CylinderGeometry(r, r, h, 8, 1, false, start, Math.PI);
  // Lumpy, with smooth normals: corners pushed in or out.
  const smooth = mergeVertices(new IcosahedronGeometry(0.5, 2).deleteAttribute('normal').deleteAttribute('uv'));
  const sp = smooth.getAttribute('position');
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i);
    const y = sp.getY(i);
    const z = sp.getZ(i);
    const k = 0.86 + 0.24 * fract(Math.sin(x * 41.3 + y * 17.1 + z * 29.7) * 43758.5453);
    sp.setXYZ(i, x * k * 1.2, Math.max(y, -0.1) * k * 0.46, z * k * 0.54);
  }
  smooth.translate(0, 0.64, 0);
  smooth.computeVertexNormals();
  const mound = smooth.toNonIndexed();
  const mp = mound.getAttribute('position');
  const n = mp.count;
  // The blooms' color, a little deeper here and there; the shader scatters
  // them among dark leaves (lit = -2).
  const colors = new Float32Array(n * 3);
  const pale = flower.clone().multiplyScalar(0.7);
  const c = new Color();
  for (let i = 0; i < n; i++) {
    const t = 0.5 + 0.5 * Math.sin(mp.getX(i) * 9.1 + mp.getZ(i) * 13.7) * Math.sin(mp.getY(i) * 11.3 - mp.getX(i) * 5.3);
    c.copy(flower).lerp(pale, t * 0.6);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  mound.setAttribute('color', new Float32BufferAttribute(colors, 3));
  mound.setAttribute('lit', new Float32BufferAttribute(new Float32Array(n).fill(-2), 1)); // blooms among leaves
  mound.deleteAttribute('uv');
  const parts = [
    part(at(new BoxGeometry(1.84, 0.1, 0.72), 0, 0.05, 0), STONE),
    part(at(new BoxGeometry(1.12, 0.5, 0.56), 0, 0.36, 0), new Color('#2a1a12')),
    part(at(new BoxGeometry(1.18, 0.05, 0.62), 0, 0.625, 0), STONE),
    part(at(half(0.3, 0.58, 0), 0.58, 0.39, 0), STONE),
    part(at(half(0.3, 0.58, Math.PI), -0.58, 0.39, 0), STONE),
    mound,
  ];
  // Four slats on each long side, with dark gaps between them.
  for (let k = 0; k < 4; k++) parts.push(part(at(new BoxGeometry(1.16, 0.11, 0.6), 0, 0.17 + k * 0.125, 0), BOX_WOOD));
  return merge(parts);
}

/**
 * A clipped thuja: a narrow, dense dark-green cone with a rounded tip, lumpy
 * where its sprays bulge, a little lighter toward the top. About 2.3 m tall.
 */
export function thuja(): BufferGeometry {
  const g = mergeVertices(new IcosahedronGeometry(1, 2).deleteAttribute('normal').deleteAttribute('uv'));
  const pos = g.getAttribute('position');
  const n = pos.count;
  const colors = new Float32Array(n * 3);
  const top = THUJA.clone().lerp(new Color('#4f7a2c'), 0.5);
  const lump = (x: number, y: number, z: number) => fract(Math.sin(x * 23.1 + y * 51.7 + z * 11.3) * 43758.5453);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // Bulges at two sizes: whole sprays and their tips.
    const big = Math.sin(x * 5.1 + y * 3.3) * Math.sin(z * 4.7 - y * 2.9);
    const k = 0.86 + 0.12 * big + 0.1 * lump(x, y, z);
    // The sphere's own roundness times a taper: widest low down, a rounded tip.
    const h = (y + 1) / 2;
    const width = 0.4 * (1.15 - 0.7 * h) * k;
    pos.setXYZ(i, x * width, h * 2.3, z * width);
    const c = THUJA.clone().lerp(top, h * 0.7 + (k - 0.86) * 0.8);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.computeVertexNormals();
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.setAttribute('lit', new Float32BufferAttribute(new Float32Array(n).fill(-1), 1)); // leafy
  return g;
}

/**
 * A section of clipped box hedge along the lawns, 2 m long, 0.55 m deep and
 * about 0.6 m tall: squared off by the shears but soft at the edges, bulging
 * a little where the sprays push out, lighter on top where the new growth is.
 */
export function hedge(): BufferGeometry {
  const box = new BoxGeometry(1.96, 0.6, 0.55, 4, 2, 1);
  // Its underside is never seen: drop the bottom face (the box's fourth group).
  const bottom = box.groups[3];
  const index = Array.from(box.getIndex()?.array ?? []);
  index.splice(bottom.start, bottom.count);
  box.setIndex(index);
  box.clearGroups();
  const g = mergeVertices(box.deleteAttribute('normal').deleteAttribute('uv'));
  const pos = g.getAttribute('position');
  const n = pos.count;
  const colors = new Float32Array(n * 3);
  const dark = THUJA.clone().lerp(new Color('#2f5a22'), 0.4);
  const top = dark.clone().lerp(new Color('#5f8f34'), 0.55);
  for (let i = 0; i < n; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    // Narrower on top, as the shears leave it, then jostle every point.
    if (y > 0.29) {
      y -= 0.04;
      z *= 0.82;
    }
    if (Math.abs(x) > 0.97 && y > 0.29) x *= 0.97;
    const k = 1 + 0.05 * Math.sin(x * 7.3 + z * 11.1) * Math.sin(y * 9.7 - x * 3.1) + 0.03 * (fract(Math.sin(x * 41.3 + y * 17.1 + z * 29.7) * 43758.5453) - 0.5);
    pos.setXYZ(i, x * (1 + (k - 1) * 0.2), (y + 0.3) * k, z * k);
    const c = dark.clone().lerp(top, Math.min(Math.max((y + 0.3) / 0.6, 0), 1) ** 2);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.computeVertexNormals();
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.setAttribute('lit', new Float32BufferAttribute(new Float32Array(n).fill(-1), 1)); // leafy
  return g;
}

const CONCRETE = new Color('#e4e1da');
const TEAK = new Color('#8a5a36');

/**
 * The newer promenade's bench, after photos: a long white block of cast stone
 * with rounded ends, carrying a seat and a reclined back of teak slats on a
 * slim steel frame. Faces +Z.
 */
export function modernBench(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  // The block: a box between two half-round ends.
  parts.push(part(at(new BoxGeometry(1.5, 0.38, 0.56), 0, 0.19, 0), CONCRETE));
  for (const side of [-1, 1]) {
    const end = new CylinderGeometry(0.28, 0.28, 0.38, 10, 1, false, side < 0 ? Math.PI : 0, Math.PI);
    parts.push(part(at(end, side * 0.75, 0.19, 0), CONCRETE));
  }
  // Seat slats along the bench, a hair proud of the block.
  for (let k = 0; k < 5; k++) parts.push(part(at(new BoxGeometry(1.62, 0.035, 0.085), 0, 0.4, 0.2 - k * 0.1), TEAK));
  // The back: steel uprights leaning back, slats across them.
  const lean = -0.24;
  for (const x of [-0.6, 0.6]) {
    const post = new BoxGeometry(0.04, 0.5, 0.03);
    post.translate(0, 0.25, 0);
    post.rotateX(lean);
    parts.push(part(at(post, x, 0.38, -0.23), STEEL));
  }
  for (let k = 0; k < 3; k++) {
    const h = 0.16 + k * 0.12;
    const slat = new BoxGeometry(1.62, 0.085, 0.025);
    slat.translate(0, h, 0.025);
    slat.rotateX(lean);
    parts.push(part(at(slat, 0, 0.38, -0.23), TEAK));
  }
  return merge(parts);
}

function fract(v: number): number {
  return v - Math.floor(v);
}

export const FLOWERS = [new Color('#e5b81f'), new Color('#c8321f')];
