import {
  CanvasTexture,
  CylinderGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Camera,
  type Group,
} from 'three';
import type { JunctionsData } from '../data/junctionsData';
import { patchMaterial } from '../render/patches';
import { carriageway } from './carriageway';
import { along, type Excluded, type JunctionLayout } from './junctions';
import { posts } from './posts';
import type { Terrain } from './terrain';

/**
 * Road signs at the junctions, and the street name plates on the corner
 * buildings. Signs on gray poles: the blue pedestrian crossing signs (5.19.1
 * and 5.19.2) at zebras without lights, no entry (3.1) where a one-way street
 * leaves a junction against its flow, one-way road (5.5) where it leaves with
 * it. Plates in Baku's style: slate blue with a white border, the name in
 * white serif capitals and "küçəsi" below it, a few meters up the wall.
 *
 * Every face is an instance of one quad textured from one atlas, the poles
 * another instanced mesh: two draw calls, only what is near the camera.
 */

const REACH = 260; // meters from the camera within which signs are drawn
const RENEW = 30;

const ATLAS_W = 2048;
const ATLAS_H = 1024;
/** Plates: 8 across, 13 down, from the top. */
const PLATE_W = 256;
const PLATE_H = 64;
const PLATE_COLS = 8;
const PLATE_ROWS = 13;
/** Signs: 128 px cells along the bottom. */
const SIGN = 128;
const SIGN_TOP = ATLAS_H - SIGN;
const Face = { CrossingRight: 0, CrossingLeft: 1, NoEntry: 2, OneWay: 3, SquareBack: 4, RoundBack: 5 } as const;
type Face = (typeof Face)[keyof typeof Face];

const SIGN_SIZE = 0.6; // meters
const SIGN_Y = 2.3; // a sign's middle above the pavement
const PLATE_SIZE = [0.72, 0.18] as const;
const PLATE_Y = 3.1;
const SETBACK = 0.5; // meters behind the kerb a sign pole stands

/** Splits off the kind of street ("küçəsi", "prospekti", ...) to set it smaller under the name. */
function splitName(name: string): [string, string] {
  const m = name.match(/^(.*\S)\s+(küçəsi|küç\.|prospekti|pr\.|döngəsi|dalanı|dalan|meydanı|bulvarı|şossesi|yolu|keçidi)$/i);
  if (!m) return [name.toLocaleUpperCase('az'), ''];
  const kind = m[2].toLocaleLowerCase('az');
  return [m[1].toLocaleUpperCase('az'), kind === 'küç.' ? 'küçəsi' : kind === 'pr.' ? 'prospekti' : kind];
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** The walking figure of the crossing sign, in a 0..1 box (mirrored for 5.19.2). */
function walker(g: CanvasRenderingContext2D, x: number, y: number, s: number, mirror: boolean): void {
  g.save();
  g.translate(x + (mirror ? s : 0), y);
  g.scale(mirror ? -s : s, s);
  g.fillStyle = '#111';
  g.strokeStyle = '#111';
  g.lineCap = 'round';
  g.beginPath();
  g.arc(0.55, 0.3, 0.055, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 0.075;
  const line = (pts: number[]) => {
    g.beginPath();
    g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.stroke();
  };
  line([0.52, 0.4, 0.47, 0.6]); // body
  line([0.47, 0.6, 0.36, 0.78]); // back leg
  line([0.47, 0.6, 0.58, 0.68, 0.6, 0.8]); // front leg
  line([0.51, 0.44, 0.38, 0.52]); // arms
  line([0.51, 0.44, 0.63, 0.54]);
  g.restore();
}

/** The atlas: the street names' plates, then the signs. */
function atlas(names: readonly string[]): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = ATLAS_W;
  c.height = ATLAS_H;
  const g = c.getContext('2d')!;
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  names.slice(0, PLATE_COLS * PLATE_ROWS).forEach((name, i) => {
    const x = (i % PLATE_COLS) * PLATE_W;
    const y = Math.floor(i / PLATE_COLS) * PLATE_H;
    // Slate blue-gray, a thin white border inset.
    g.fillStyle = '#3d4a5c';
    roundRect(g, x + 1, y + 1, PLATE_W - 2, PLATE_H - 2, 6);
    g.fill();
    g.strokeStyle = '#e9ecef';
    g.lineWidth = 2;
    roundRect(g, x + 5, y + 5, PLATE_W - 10, PLATE_H - 10, 4);
    g.stroke();
    const [main, kind] = splitName(name);
    g.fillStyle = '#f2f3f4';
    let size = kind ? 28 : 32;
    g.font = `bold ${size}px "Times New Roman", Georgia, serif`;
    while (g.measureText(main).width > PLATE_W - 20 && size > 12) g.font = `bold ${--size}px "Times New Roman", Georgia, serif`;
    g.fillText(main, x + PLATE_W / 2, y + (kind ? 25 : PLATE_H / 2 + 1));
    if (kind) {
      g.font = 'italic 15px "Times New Roman", Georgia, serif';
      g.fillText(kind, x + PLATE_W / 2, y + 49);
    }
  });

  const cell = (f: Face) => [f * SIGN, SIGN_TOP] as const;
  // 5.19.1 / 5.19.2: blue square, white triangle, the walker on the zebra.
  for (const f of [Face.CrossingRight, Face.CrossingLeft]) {
    const [x, y] = cell(f);
    g.fillStyle = '#f4f4f4';
    roundRect(g, x + 2, y + 2, SIGN - 4, SIGN - 4, 8);
    g.fill();
    g.fillStyle = '#1e5aa8';
    roundRect(g, x + 6, y + 6, SIGN - 12, SIGN - 12, 6);
    g.fill();
    g.fillStyle = '#f4f4f4';
    g.beginPath();
    g.moveTo(x + SIGN / 2, y + 14);
    g.lineTo(x + SIGN - 13, y + SIGN - 16);
    g.lineTo(x + 13, y + SIGN - 16);
    g.closePath();
    g.fill();
    // Zebra stripes under the walker.
    g.fillStyle = '#111';
    for (let k = 0; k < 4; k++) g.fillRect(x + 30 + k * 18, y + SIGN - 30, 9, 8);
    walker(g, x + 24, y + 14, 80, f === Face.CrossingLeft);
  }
  {
    // 3.1: red disc, white bar.
    const [x, y] = cell(Face.NoEntry);
    g.fillStyle = '#f4f4f4';
    g.beginPath();
    g.arc(x + SIGN / 2, y + SIGN / 2, SIGN / 2 - 2, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#c8102e';
    g.beginPath();
    g.arc(x + SIGN / 2, y + SIGN / 2, SIGN / 2 - 5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f4f4f4';
    g.fillRect(x + 22, y + SIGN / 2 - 11, SIGN - 44, 22);
  }
  {
    // 5.5: blue square, white arrow up.
    const [x, y] = cell(Face.OneWay);
    g.fillStyle = '#f4f4f4';
    roundRect(g, x + 2, y + 2, SIGN - 4, SIGN - 4, 8);
    g.fill();
    g.fillStyle = '#1e5aa8';
    roundRect(g, x + 6, y + 6, SIGN - 12, SIGN - 12, 6);
    g.fill();
    g.fillStyle = '#f4f4f4';
    g.fillRect(x + SIGN / 2 - 10, y + 48, 20, 62);
    g.beginPath();
    g.moveTo(x + SIGN / 2, y + 16);
    g.lineTo(x + SIGN / 2 + 30, y + 52);
    g.lineTo(x + SIGN / 2 - 30, y + 52);
    g.closePath();
    g.fill();
  }
  {
    // Backs: galvanized gray, square and round.
    let [x, y] = cell(Face.SquareBack);
    g.fillStyle = '#9a9ea3';
    roundRect(g, x + 2, y + 2, SIGN - 4, SIGN - 4, 8);
    g.fill();
    [x, y] = cell(Face.RoundBack);
    g.beginPath();
    g.arc(x + SIGN / 2, y + SIGN / 2, SIGN / 2 - 2, 0, Math.PI * 2);
    g.fill();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A face: middle, heading (radians about Y; 0 faces +Z), size, and its atlas rectangle (u, v, width, height). */
interface FaceInstance {
  x: number;
  y: number;
  z: number;
  heading: number;
  w: number;
  h: number;
  rect: [number, number, number, number];
}

function signRect(f: Face): [number, number, number, number] {
  return [(f * SIGN) / ATLAS_W, 1 - (SIGN_TOP + SIGN) / ATLAS_H, SIGN / ATLAS_W, SIGN / ATLAS_H];
}

function plateRect(i: number): [number, number, number, number] {
  const x = (i % PLATE_COLS) * PLATE_W;
  const y = Math.floor(i / PLATE_COLS) * PLATE_H;
  return [x / ATLAS_W, 1 - (y + PLATE_H) / ATLAS_H, PLATE_W / ATLAS_W, PLATE_H / ATLAS_H];
}

export class RoadSigns {
  private readonly faces: FaceInstance[] = [];
  private readonly poles: { x: number; y: number; z: number; h: number }[] = [];
  private readonly faceMesh: InstancedMesh;
  private readonly poleMesh: InstancedMesh;
  private readonly rects: InstancedBufferAttribute;
  private readonly last = new Vector3(Infinity, 0, Infinity);
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly p = new Vector3();
  private readonly s = new Vector3();
  private readonly up = new Vector3(0, 1, 0);

  constructor(layout: JunctionLayout, info: JunctionsData | null, terrain: Terrain, excluded: Excluded, group: Group) {
    this.place(layout, info, terrain, excluded);
    const face = new PlaneGeometry(1, 1);
    const n = Math.max(this.faces.length, 1);
    this.rects = new InstancedBufferAttribute(new Float32Array(n * 4), 4);
    face.setAttribute('rect', this.rects);
    const material = new MeshStandardMaterial({ map: atlas(info?.names ?? []), roughness: 0.6, metalness: 0.0, alphaTest: 0.5 });
    patchMaterial(material, 'sign-atlas', (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 rect;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = rect.xy + uv * rect.zw;');
    });
    this.faceMesh = new InstancedMesh(face, material, n);
    this.faceMesh.name = 'road-signs';
    this.faceMesh.frustumCulled = false;
    this.faceMesh.count = 1;
    const pole = new CylinderGeometry(0.032, 0.032, 1, 6, 1, true).translate(0, 0.5, 0);
    this.poleMesh = new InstancedMesh(pole, new MeshStandardMaterial({ color: '#8d9195', roughness: 0.45, metalness: 0.6 }), Math.max(this.poles.length, 1));
    this.poleMesh.name = 'road-sign-poles';
    this.poleMesh.frustumCulled = false;
    this.poleMesh.count = 1;
    group.add(this.faceMesh, this.poleMesh);
  }

  private place(layout: JunctionLayout, info: JunctionsData | null, terrain: Terrain, excluded: Excluded): void {
    const sign = (atX: number, atZ: number, fx: number, fz: number, front: Face, back: Face) => {
      // Another road may run where this one's kerb would have it: beside that one then.
      const spot = carriageway.clear(atX, atZ);
      if (!spot) return;
      const [x, z] = spot;
      const height = SIGN_Y;
      const y = terrain.heightAt(x, z);
      this.poles.push({ x, y, z, h: height + SIGN_SIZE / 2 });
      posts.post(x, z, 0.04);
      const heading = Math.atan2(fx, fz);
      // In front of the pole, back to back.
      this.faces.push({ x: x + fx * 0.045, y: y + height, z: z + fz * 0.045, heading, w: SIGN_SIZE, h: SIGN_SIZE, rect: signRect(front) });
      this.faces.push({ x: x + fx * 0.035, y: y + height, z: z + fz * 0.035, heading: heading + Math.PI, w: SIGN_SIZE, h: SIGN_SIZE, rect: signRect(back) });
    };

    // Zebras without lights: the crossing sign at each end, both ways (5.19.1 on the drivers' right).
    for (const c of layout.crossings) {
      if (c.kind !== 1 || c.cluster) continue;
      const mx = c.x + c.nx * c.center;
      const mz = c.z + c.nz * c.center;
      for (const e of [1, -1]) {
        const u = e * (c.half + SETBACK);
        const x = mx + c.nx * u + c.dx * (c.width + 0.3) * -e;
        const z = mz + c.nz * u + c.dz * (c.width + 0.3) * -e;
        // Facing -d: seen by drivers going along the road's order, for whom +u is on the right.
        const seenAlong = e > 0 ? Face.CrossingRight : Face.CrossingLeft;
        const seenAgainst = e > 0 ? Face.CrossingLeft : Face.CrossingRight;
        const against = c.oneway === 1 ? Face.SquareBack : seenAgainst;
        const alongFace = c.oneway === -1 ? Face.SquareBack : seenAlong;
        sign(x, z, -c.dx, -c.dz, alongFace, against);
      }
    }

    // One-way streets at their junction ends (not a divided avenue's halves, nor inside a cluster).
    for (const node of layout.nodes) {
      for (const arm of node.arms) {
        if (arm.flow === 0 || arm.center !== 0 || arm.length < 15 || (arm.far && arm.far.cluster === node.cluster)) continue;
        const t = Math.min(Math.max(arm.corner, arm.edge) + 1.5, arm.length - 1);
        const [px, pz, dx, dz] = along(arm.pts, arm.cum, t);
        // On the right of a driver turning in (going out along the arm), facing the junction.
        const u = arm.half + SETBACK;
        const x = px - dz * u;
        const z = pz + dx * u;
        if (arm.flow === -1) sign(x, z, -dx, -dz, Face.NoEntry, Face.RoundBack);
        else if (arm.length > 40) sign(x, z, -dx, -dz, Face.OneWay, Face.SquareBack);
      }
    }

    // Street name plates on the corner buildings.
    if (info) {
      const k = 1 / info.precision;
      const P = info.plates;
      for (let i = 0; i < P.length; i += 4) {
        const x = P[i] * k;
        const z = P[i + 1] * k;
        if (excluded(x, z) || P[i + 3] >= PLATE_COLS * PLATE_ROWS) continue;
        const heading = (P[i + 2] * Math.PI) / 180;
        this.faces.push({ x, y: terrain.heightAt(x, z) + PLATE_Y, z, heading, w: PLATE_SIZE[0], h: PLATE_SIZE[1], rect: plateRect(P[i + 3]) });
      }
    }
  }

  /** Renews the drawn set when the camera has moved. */
  update(camera: Camera): void {
    const c = camera.position;
    if (Math.hypot(c.x - this.last.x, c.z - this.last.z) < RENEW) return;
    this.last.copy(c);
    let n = 0;
    for (const f of this.faces) {
      if (Math.abs(f.x - c.x) > REACH || Math.abs(f.z - c.z) > REACH) continue;
      this.p.set(f.x, f.y, f.z);
      this.q.setFromAxisAngle(this.up, f.heading);
      this.s.set(f.w, f.h, 1);
      this.m.compose(this.p, this.q, this.s);
      this.faceMesh.setMatrixAt(n, this.m);
      this.rects.setXYZW(n, ...f.rect);
      n++;
    }
    this.faceMesh.count = n;
    this.faceMesh.instanceMatrix.needsUpdate = true;
    this.rects.needsUpdate = true;
    n = 0;
    this.q.identity();
    for (const p of this.poles) {
      if (Math.abs(p.x - c.x) > REACH || Math.abs(p.z - c.z) > REACH) continue;
      this.p.set(p.x, p.y, p.z);
      this.s.set(1, p.h, 1);
      this.m.compose(this.p, this.q, this.s);
      this.poleMesh.setMatrixAt(n++, this.m);
    }
    this.poleMesh.count = n;
    this.poleMesh.instanceMatrix.needsUpdate = true;
  }
}
