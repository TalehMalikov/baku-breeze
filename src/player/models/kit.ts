import {
  CylinderGeometry,
  LatheGeometry,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Group,
  type Material,
  type Object3D,
} from 'three';

/**
 * Shared pieces for the hand-built vehicle and rider models (no outside assets).
 * Local frame: forward is -Z, up is +Y, the origin is on the ground between the wheels.
 */
export interface VehicleModel {
  root: Group;
  /** Rolls and pitches with the ride; wheels stay outside it so they keep touching the ground. */
  body: Object3D;
  wheels: Object3D[]; // spin around local X
  steering: Object3D[]; // turn around local Y with the steering angle
  /** The wheels' hubs (front left, front right, rear left, rear right), which ride up and down on the ground. */
  suspension?: Object3D[];
  /** Sets the lamps: how hard it brakes (0..1), and whether it is in reverse. */
  lamps?(state: { brake: number; reverse: boolean }): void;
  /** Whether it's seen from the seat (the windows are clearer then). */
  setInside?(inside: boolean): void;
  /** Parts hidden in first person (the rider's head and torso). */
  hideInFirstPerson: Object3D[];
  /** Per-frame animation beyond wheels and steering (pedalling, the rider's limbs). */
  animate?(dt: number, speed: number, steerAngle: number): void;
  /**
   * The body's meshes that dent, crack and get splashed in a crash (paint, bumpers, glass, lamps), in the
   * model's local frame. Crash damage patches their materials; a model without it takes no visible damage.
   */
  damageMeshes?: Mesh[];
}

export const mat = (color: string, roughness = 0.8, metalness = 0): MeshStandardMaterial =>
  new MeshStandardMaterial({ color, roughness, metalness });

export function part(geometry: BufferGeometry, material: Material, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

const UP = new Vector3(0, 1, 0);
const tmpDir = new Vector3();

/** Points a mesh built along +Y from its origin so it runs from a toward b. */
export function aim(o: Object3D, a: Vector3, b: Vector3): void {
  o.position.copy(a);
  tmpDir.subVectors(b, a).normalize();
  o.quaternion.setFromUnitVectors(UP, tmpDir);
}

/** A tube from a to b. */
export function rod(a: Vector3, b: Vector3, radius: number, material: Material, segments = 10): Mesh {
  const length = a.distanceTo(b);
  const m = part(new CylinderGeometry(radius, radius, length, segments, 1, false).translate(0, length / 2, 0), material);
  aim(m, a, b);
  return m;
}

/**
 * A rounded, tapered limb along +Y from 0 to `length`: radius r0 at the start
 * joint, r1 at the end joint, with an optional bulge (muscle) partway along.
 */
export function limbGeometry(length: number, r0: number, r1: number, bulge = 0, at = 0.35, segments = 12): LatheGeometry {
  const pts: Vector2[] = [];
  const cap = 5;
  for (let i = 0; i <= cap; i++) {
    const a = (i / cap) * (Math.PI / 2);
    pts.push(new Vector2(Math.sin(a) * r0, r0 - Math.cos(a) * r0 - r0 * 0.6));
  }
  const n = 8;
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const r = r0 + (r1 - r0) * t + bulge * Math.exp(-(((t - at) / 0.28) ** 2));
    pts.push(new Vector2(r, t * length));
  }
  for (let i = 0; i <= cap; i++) {
    const a = (i / cap) * (Math.PI / 2);
    pts.push(new Vector2(Math.cos(a) * r1 + 1e-4, length + Math.sin(a) * r1 * 0.6));
  }
  return new LatheGeometry(pts, segments);
}

const ikAxis = new Vector3();
const ikPole = new Vector3();
const ikTarget = new Vector3();

/**
 * Two-bone IK: the middle joint (knee, elbow) for a chain from `root` with
 * bone lengths l1 and l2 reaching toward `target`, bending toward `pole`.
 * Writes the joint into `out` and the reachable end point into `end`.
 */
export function solveTwoBone(root: Vector3, target: Vector3, l1: number, l2: number, pole: Vector3, out: Vector3, end: Vector3): void {
  ikTarget.copy(target);
  ikAxis.subVectors(ikTarget, root);
  const d = MathUtils.clamp(ikAxis.length(), Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.999);
  ikAxis.normalize();
  end.copy(root).addScaledVector(ikAxis, d);
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
  ikPole.copy(pole).addScaledVector(ikAxis, -pole.dot(ikAxis)).normalize();
  out.copy(root).addScaledVector(ikAxis, a).addScaledVector(ikPole, h);
}
