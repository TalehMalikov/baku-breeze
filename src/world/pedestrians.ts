import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Frustum,
  Group,
  IcosahedronGeometry,
  LatheGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Sphere,
  SphereGeometry,
  Vector2,
  Vector3,
  type Camera,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CityData } from '../data/cityData';
import { InstanceRing } from '../render/instanceRing';
import { addLampLight } from '../render/lampLight';
import { patchMaterial } from '../render/patches';
import { QUALITY } from '../render/quality';
import { landTest } from './landTest';
import { buildNetwork, sampleLane, type Lane } from './network';
import type { Terrain } from './terrain';

/** Where people walk, and how many of them each kind of path gets per meter. */
const PATHS: Record<string, number> = { pedestrian: 5, footway: 1, living_street: 1.5, path: 0.6, steps: 0.4 };
/** Piers and jetties out over the sea get this share of a path's walkers: the odd stroller, not a procession. */
const OVER_WATER = 0.06;

const COUNT = QUALITY.people;
const LIVE = 340; // meters from the camera beyond which someone is moved somewhere closer
const SPAWN_MIN = 150;
const SPAWN_MAX = 300;
const HIDE_ABOVE = 260; // camera altitude above which nobody is drawn (they'd be specks)
const NEAR = 45; // closer than this people get the detailed mesh

const HIP = 0.92;
const KNEE = 0.5;
const SHOULDER = 1.42;
const STRIDE = 1.45; // meters per full walking cycle for an average person

/** Body regions, colored per person in the shader. */
const SKIN = 0;
const TOP = 1;
const BOTTOM = 2;
const SHOES = 3;
const HAIR = 4;

/** Limbs that swing: 0 none, 1-2 left and right leg, 3-4 left and right arm. */
function tag(g: BufferGeometry, region: number, limb: number): BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(n.attributes)) if (name !== 'position' && name !== 'normal') n.deleteAttribute(name);
  const count = n.getAttribute('position').count;
  n.setAttribute('aRegion', new Float32BufferAttribute(new Float32Array(count).fill(region), 1));
  n.setAttribute('aLimb', new Float32BufferAttribute(new Float32Array(count).fill(limb), 1));
  return n;
}

/** A tapered limb between two points, as a cylinder. */
function segment(a: Vector3, b: Vector3, r0: number, r1: number, sides = 6): BufferGeometry {
  const len = a.distanceTo(b);
  const g = new CylinderGeometry(r1, r0, len, sides, 1);
  g.translate(0, len / 2, 0);
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.applyQuaternion(q);
  g.translate(a.x, a.y, a.z);
  return g;
}

/** A distant walker: blocks for legs, arms, body and head, about 130 triangles. */
function farPersonGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  for (const [sx, leg, arm] of [
    [1, 1, 3],
    [-1, 2, 4],
  ]) {
    parts.push(tag(segment(v(sx * 0.095, HIP, 0), v(sx * 0.09, KNEE, 0.01), 0.1, 0.075, 4), BOTTOM, leg));
    parts.push(tag(segment(v(sx * 0.09, KNEE, 0.01), v(sx * 0.088, 0.1, 0.03), 0.07, 0.06, 4), BOTTOM, leg));
    parts.push(tag(new BoxGeometry(0.1, 0.1, 0.24).translate(sx * 0.088, 0.05, -0.03), SHOES, leg));
    parts.push(tag(segment(v(sx * 0.2, SHOULDER, 0), v(sx * 0.225, 0.88, -0.04), 0.065, 0.05, 4), TOP, arm));
  }
  parts.push(tag(new BoxGeometry(0.3, 0.2, 0.2).translate(0, 0.9, 0), BOTTOM, 0));
  parts.push(tag(segment(v(0, 0.98, 0), v(0, 1.48, 0), 0.2, 0.24, 4).scale(1, 1, 0.62), TOP, 0));
  parts.push(tag(new BoxGeometry(0.17, 0.22, 0.2).translate(0, 1.64, -0.01), SKIN, 0));
  parts.push(tag(new BoxGeometry(0.19, 0.08, 0.22).translate(0, 1.76, 0.01), HAIR, 0));
  const g = mergeVertices(mergeGeometries(parts)!);
  g.computeBoundingSphere();
  return g;
}

/** One walker, about 1.72 m tall, facing -Z with feet at the origin: about 650 triangles. */
function personGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  for (const [sx, leg, arm] of [
    [1, 1, 3],
    [-1, 2, 4],
  ]) {
    // Legs: thigh and shin in trousers, then a shoe.
    parts.push(tag(segment(v(sx * 0.095, HIP, 0), v(sx * 0.09, KNEE, 0.01), 0.088, 0.062), BOTTOM, leg));
    parts.push(tag(segment(v(sx * 0.09, KNEE, 0.01), v(sx * 0.088, 0.08, 0.03), 0.06, 0.045), BOTTOM, leg));
    parts.push(tag(new BoxGeometry(0.1, 0.085, 0.26).translate(sx * 0.088, 0.043, -0.03), SHOES, leg));
    // Arms: sleeves to the wrist with the elbow a little bent, then a hand.
    parts.push(tag(segment(v(sx * 0.2, SHOULDER, 0), v(sx * 0.225, 1.14, 0.025), 0.058, 0.046), TOP, arm));
    parts.push(tag(segment(v(sx * 0.225, 1.14, 0.025), v(sx * 0.225, 0.9, -0.07), 0.045, 0.036), TOP, arm));
    parts.push(tag(new SphereGeometry(0.046, 6, 4).scale(0.75, 1.25, 1).translate(sx * 0.222, 0.855, -0.085), SKIN, arm));
  }
  // Hips, then a coat or jacket with rounded shoulders, neck, head and hair.
  const body = (profile: [number, number][], region: number) =>
    tag(new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), 10).scale(1, 1, 0.62), region, 0);
  parts.push(body([[0.001, 0.8], [0.15, 0.81], [0.162, 0.9], [0.158, 1.0]], BOTTOM));
  parts.push(body([[0.156, 0.97], [0.152, 1.06], [0.178, 1.24], [0.2, 1.38], [0.19, 1.45], [0.13, 1.49], [0.06, 1.505], [0.001, 1.51]], TOP));
  parts.push(tag(new CylinderGeometry(0.05, 0.056, 0.1, 6).translate(0, 1.54, 0), SKIN, 0));
  parts.push(tag(new IcosahedronGeometry(0.106, 1).scale(0.9, 1.13, 1).translate(0, 1.655, -0.01), SKIN, 0));
  parts.push(tag(new SphereGeometry(0.112, 8, 4, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(0.93, 1.08, 1.04).rotateX(-0.35).translate(0, 1.67, 0.012), HAIR, 0));
  const g = mergeVertices(mergeGeometries(parts)!);
  g.computeBoundingSphere();
  return g;
}

/** Winter in Baku: dark coats and jackets, some colorful ones; jeans and dark trousers. */
const TOPS = ['#1b1c1f', '#2a2d33', '#3b3f46', '#1f2a3d', '#4b3a2c', '#7a6a55', '#a89a83', '#6b1f22', '#2e4030', '#8a8d91', '#c9c2b6', '#3d2b45'];
const BOTTOMS = ['#1c2433', '#2b3650', '#1a1a1c', '#33302c', '#4a4f57', '#5c5245', '#202836'];

interface Walker {
  lane: number;
  s: number;
  seg: number;
  side: number;
  speed: number;
  scale: number;
  phase: number;
  x: number;
  z: number;
  heading: number;
}

function material(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 });
  patchMaterial(m, 'walker', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute float aRegion;
attribute float aLimb;
attribute vec3 iTop;
attribute vec3 iBottom;
attribute vec4 iLook;
attribute float iPhase;
varying vec3 vWalker;
vec2 wRot( vec2 p, float a ) {
	float c = cos( a );
	float s = sin( a );
	return vec2( p.x * c - p.y * s, p.x * s + p.y * c );
}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `#include <beginnormal_vertex>
float wSide = ( aLimb == 1.0 || aLimb == 3.0 ) ? 1.0 : -1.0;
float wAngle = 0.0;
float wPivot = 0.0;
float wKnee = 0.0;
bool wShin = false;
if ( aLimb > 0.5 && aLimb < 2.5 ) {
	// Legs swing from the hip; the knee folds while the leg comes forward.
	wAngle = sin( iPhase ) * 0.42 * wSide;
	wPivot = ${HIP.toFixed(2)};
	wKnee = -max( cos( iPhase + ( wSide < 0.0 ? PI : 0.0 ) + 0.5 ), 0.0 ) * 0.95;
	wShin = position.y < ${KNEE.toFixed(2)};
} else if ( aLimb > 2.5 ) {
	wAngle = -sin( iPhase ) * 0.3 * wSide;
	wPivot = ${SHOULDER.toFixed(2)};
}
if ( wShin ) objectNormal.yz = wRot( objectNormal.yz, wKnee );
objectNormal.yz = wRot( objectNormal.yz, wAngle );`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
if ( wShin ) transformed.yz = vec2( ${KNEE.toFixed(2)}, 0.01 ) + wRot( transformed.yz - vec2( ${KNEE.toFixed(2)}, 0.01 ), wKnee );
if ( aLimb > 0.5 ) transformed.yz = vec2( wPivot, 0.0 ) + wRot( transformed.yz - vec2( wPivot, 0.0 ), wAngle );
transformed.y += abs( cos( iPhase ) ) * 0.03;
vec3 wSkin = mix( vec3( 0.80, 0.52, 0.38 ), vec3( 0.32, 0.17, 0.10 ), iLook.x );
vec3 wHair = mix( vec3( 0.012, 0.010, 0.009 ), vec3( 0.22, 0.13, 0.07 ), iLook.y );
vec3 wShoes = mix( vec3( 0.015 ), vec3( 0.75 ), step( 0.7, iLook.z ) );
vWalker = aRegion < 0.5 ? wSkin : aRegion < 1.5 ? iTop : aRegion < 2.5 ? iBottom : aRegion < 3.5 ? wShoes : wHair;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWalker;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vWalker;');
  });
  // Lit by the street lamps they walk under (sampled a step to each side, so the lamp side is brighter).
  addLampLight(m, { perVertex: true, strength: 0.9 });
  return m;
}

/** One level of detail: an instanced mesh plus the per-person data its shader reads. */
class Crowd {
  readonly mesh: InstancedMesh;
  private readonly matrices = new InstanceRing(COUNT, 16);
  private readonly rings: Record<'iTop' | 'iBottom' | 'iLook' | 'iPhase', InstanceRing> = {
    iTop: new InstanceRing(COUNT, 3),
    iBottom: new InstanceRing(COUNT, 3),
    iLook: new InstanceRing(COUNT, 4),
    iPhase: new InstanceRing(COUNT, 1),
  };
  count = 0;

  constructor(geometry: BufferGeometry, material: MeshStandardMaterial, name: string, shadows: boolean) {
    for (const [key, ring] of Object.entries(this.rings)) geometry.setAttribute(key, ring.current);
    this.mesh = new InstancedMesh(geometry, material, COUNT);
    this.mesh.instanceMatrix = this.matrices.current;
    this.mesh.frustumCulled = false; // people are culled one by one
    this.mesh.castShadow = shadows;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.mesh.name = name;
  }

  add(matrix: Matrix4, tops: Float32Array, bottoms: Float32Array, looks: Float32Array, i: number, phase: number): void {
    const k = this.count++;
    matrix.toArray(this.matrices.array, k * 16);
    const r = this.rings;
    for (let c = 0; c < 3; c++) {
      r.iTop.array[k * 3 + c] = tops[i * 3 + c];
      r.iBottom.array[k * 3 + c] = bottoms[i * 3 + c];
    }
    for (let c = 0; c < 4; c++) r.iLook.array[k * 4 + c] = looks[i * 4 + c];
    r.iPhase.array[k] = phase;
  }

  finish(): void {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix = this.matrices.advance(this.count);
    for (const [key, ring] of Object.entries(this.rings)) this.mesh.geometry.setAttribute(key, ring.advance(this.count));
    this.count = 0;
  }
}

/** The share of a lane's length that runs over water. */
function wetShare(lane: Lane, onLand: (x: number, z: number) => boolean): number {
  const p = lane.pts;
  let wet = 0;
  for (let i = 0; i + 3 < p.length; i += 2) {
    if (!onLand((p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2)) wet += lane.cum[i / 2 + 1] - lane.cum[i / 2];
  }
  return lane.length > 0 ? wet / lane.length : 0;
}

/**
 * People out walking on the city's footways, squares and pedestrian streets,
 * in winter coats, with swinging arms and legs. They live around the camera;
 * anyone left too far behind reappears on a path ahead.
 */
export class Pedestrians {
  readonly group = new Group();
  private readonly lanes: Lane[];
  private readonly weights: Float32Array;
  private readonly walkers: Walker[] = [];
  private readonly near: Crowd;
  private readonly far: Crowd;
  // Each person's clothes and looks, copied into whichever crowd draws them.
  private readonly tops = new Float32Array(COUNT * 3);
  private readonly bottoms = new Float32Array(COUNT * 3);
  private readonly looks = new Float32Array(COUNT * 4);
  private readonly spawnLanes: number[] = [];
  private readonly spawnCum: number[] = [];
  private spawnAge = Infinity;

  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere();
  private readonly projScreen = new Matrix4();
  private readonly matrix = new Matrix4();
  private readonly quat = new Quaternion();
  private readonly pos = new Vector3();
  private readonly size = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly color = new Color();
  private readonly sample = { x: 0, z: 0, dx: 0, dz: 0 };

  constructor(
    data: CityData,
    private readonly terrain: Terrain,
  ) {
    const network = buildNetwork(data, new Set(Object.keys(PATHS)), false);
    this.lanes = network.lanes;
    const onLand = landTest(data);
    this.weights = Float32Array.from(this.lanes, (l) => PATHS[data.roadClasses[l.cls]] * (1 - (1 - OVER_WATER) * wetShare(l, onLand)));
    const m = material();
    this.near = new Crowd(personGeometry(), m, 'pedestrians-near', true);
    this.far = new Crowd(farPersonGeometry(), m, 'pedestrians-far', false);
    this.group.add(this.near.mesh, this.far.mesh);
    this.group.name = 'pedestrians';
  }

  private refreshSpawnLanes(cx: number, cz: number, min: number, max: number): void {
    this.spawnLanes.length = 0;
    this.spawnCum.length = 0;
    let total = 0;
    this.lanes.forEach((lane, i) => {
      const d = Math.hypot(lane.mx - cx, lane.mz - cz);
      if (d < min || d > max) return;
      total += this.weights[i] * lane.length;
      this.spawnLanes.push(i);
      this.spawnCum.push(total);
    });
  }

  private randomLane(): number {
    const cum = this.spawnCum;
    if (!cum.length) return -1;
    const r = Math.random() * cum[cum.length - 1];
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cum[m] < r) lo = m + 1;
      else hi = m;
    }
    return this.spawnLanes[lo];
  }

  /** A new person on a random path: new clothes, new pace. */
  private place(i: number, w: Walker): boolean {
    const lane = this.randomLane();
    if (lane < 0) return false;
    const l = this.lanes[lane];
    w.lane = lane;
    w.s = Math.random() * l.length;
    w.side = (Math.random() * 2 - 1) * 0.7;
    w.seg = sampleLane(l, w.s, w.side * l.half, 0, this.sample);
    w.speed = 1.05 + Math.random() * 0.5;
    w.scale = 0.9 + Math.random() * 0.16;
    w.phase = Math.random() * Math.PI * 2;
    w.x = this.sample.x;
    w.z = this.sample.z;
    w.heading = Math.atan2(-this.sample.dx, -this.sample.dz);
    this.color.set(TOPS[Math.floor(Math.random() * TOPS.length)]).toArray(this.tops, i * 3);
    this.color.set(BOTTOMS[Math.floor(Math.random() * BOTTOMS.length)]).toArray(this.bottoms, i * 3);
    this.looks.set([Math.random() ** 2.2, Math.random() ** 3, Math.random(), 0], i * 4);
    return true;
  }

  update(dt: number, camera: Camera): void {
    const cx = camera.position.x;
    const cz = camera.position.z;
    const altitude = camera.position.y - this.terrain.heightAt(cx, cz);
    this.group.visible = altitude < HIDE_ABOVE;

    if (!this.walkers.length) {
      this.refreshSpawnLanes(cx, cz, 0, SPAWN_MAX);
      for (let i = 0; i < COUNT; i++) {
        const w: Walker = { lane: -1, s: 0, seg: 0, side: 0, speed: 1, scale: 1, phase: 0, x: 0, z: 0, heading: 0 };
        this.walkers.push(w);
        this.place(i, w);
      }
      this.spawnAge = 0;
    }
    if ((this.spawnAge += dt) > 1) {
      this.refreshSpawnLanes(cx, cz, SPAWN_MIN, SPAWN_MAX);
      this.spawnAge = 0;
    }
    if (!this.group.visible) return;

    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const smooth = 1 - Math.exp(-4 * dt);
    const turn = 1 - Math.exp(-8 * dt);
    for (let i = 0; i < COUNT; i++) {
      const w = this.walkers[i];
      if ((w.lane < 0 || Math.hypot(w.x - cx, w.z - cz) > LIVE) && !this.place(i, w)) continue;
      let lane = this.lanes[w.lane];
      w.s += w.speed * dt;
      while (w.s > lane.length) {
        w.s -= lane.length;
        const next = lane.next;
        w.lane = next.length ? next[Math.floor(Math.random() * next.length)] : lane.reverse >= 0 ? lane.reverse : w.lane;
        lane = this.lanes[w.lane];
        w.seg = 0;
      }
      w.seg = sampleLane(lane, w.s, w.side * lane.half, w.seg, this.sample);
      const px = w.x;
      const pz = w.z;
      w.x += (this.sample.x - w.x) * smooth;
      w.z += (this.sample.z - w.z) * smooth;
      const mx = w.x - px;
      const mz = w.z - pz;
      const moved = Math.hypot(mx, mz);
      if (moved > 1e-4) {
        let d = Math.atan2(-mx, -mz) - w.heading;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        w.heading += d * turn;
      }
      w.phase = (w.phase + (moved / (STRIDE * w.scale)) * Math.PI * 2) % (Math.PI * 2);

      const y = this.terrain.heightAt(w.x, w.z);
      this.sphere.center.set(w.x, y + 0.9, w.z);
      this.sphere.radius = 1.1;
      if (!this.frustum.intersectsSphere(this.sphere)) continue;
      const crowd = Math.hypot(w.x - cx, w.z - cz) < NEAR ? this.near : this.far;
      this.quat.setFromAxisAngle(this.up, w.heading);
      this.pos.set(w.x, y, w.z);
      this.size.setScalar(w.scale);
      this.matrix.compose(this.pos, this.quat, this.size);
      crowd.add(this.matrix, this.tops, this.bottoms, this.looks, i, w.phase);
    }
    this.near.finish();
    this.far.finish();
  }
}
