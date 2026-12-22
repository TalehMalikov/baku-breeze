import { BufferAttribute, CapsuleGeometry, Color, Group, LatheGeometry, Mesh, Object3D, SphereGeometry, Vector2, Vector3, type BufferGeometry, type Material } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { aim, limbGeometry, solveTwoBone } from './kit';

/**
 * The car's driver, built in code like the bike's rider: seated, in a dark blazer over a white shirt and
 * sunglasses, hands on the wheel. One mesh for what stays still, and arms that follow the wheel.
 */
const SKIN = '#c69c7b';
const HAIR = '#211a17';
const JACKET = '#22262e';
const SHIRT = '#d9d9d6';
const TROUSERS = '#1f2126';
const LENSES = '#08090a';

const HIP = new Vector3(0, 0.36, 0.13); // in the middle of the seat (x is the seat's)
const RECLINE = 0.33; // radians
const THIGH = 0.44;
const SHIN = 0.44;
const UPPER_ARM = 0.29;
const FOREARM = 0.27;
const HAND = 0.175; // m from the wheel's middle to where it's held
/** The hands go round with the wheel this far, then let it slip through (radians). */
const HOLD = 1.0;

/** Gives a geometry one color, and drops what the merge has no use for. */
function dye(g: BufferGeometry, color: string): BufferGeometry {
  const c = new Color(color);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g;
}

export interface Driver {
  root: Group;
  /** What would be in the way of the driver's own eyes. */
  head: Object3D[];
  /** Turns the hands with the wheel (radians, as the wheel turns). */
  steer(angle: number): void;
}

/** `seat`: x of the seat; `wheel`: the steering wheel, whose rim lies across its own Y. */
export function createDriver(material: Material, seat: number, wheel: Object3D): Driver {
  const root = new Group();
  const up = new Vector3(0, Math.cos(RECLINE), Math.sin(RECLINE));
  const hip = HIP.clone().setX(seat);
  const shoulders = hip.clone().addScaledVector(up, 0.46);
  const headAt = shoulders.clone().add(new Vector3(0, 0.215, -0.035));
  const still: BufferGeometry[] = [];
  const placed = (g: BufferGeometry, color: string, p: Vector3, scale = new Vector3(1, 1, 1), tilt = 0): void => {
    still.push(dye(g.scale(scale.x, scale.y, scale.z).rotateX(tilt).translate(p.x, p.y, p.z), color));
  };
  const torso = [[0.13, -0.05], [0.135, 0.06], [0.145, 0.18], [0.158, 0.29], [0.165, 0.38], [0.15, 0.44], [0.1, 0.485], [0.06, 0.505]].map(([r, y]) => new Vector2(r, y));
  placed(new LatheGeometry(torso, 18), JACKET, hip, new Vector3(1.16, 1, 0.78), RECLINE);
  // The shirt in the blazer's opening.
  placed(new SphereGeometry(1, 10, 8), SHIRT, hip.clone().addScaledVector(up, 0.4).add(new Vector3(0, 0, -0.075)), new Vector3(0.05, 0.1, 0.05), RECLINE);
  placed(new CapsuleGeometry(0.05, 0.1, 3, 10), SKIN, shoulders.clone().add(new Vector3(0, 0.08, -0.01)), undefined, -0.15);
  placed(new SphereGeometry(0.104, 18, 14), SKIN, headAt, new Vector3(0.9, 1.1, 1));
  placed(new SphereGeometry(0.111, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.53), HAIR, headAt.clone().add(new Vector3(0, 0.014, 0.014)), new Vector3(0.92, 1.06, 1.02), 0.35);
  placed(new SphereGeometry(0.018, 8, 6), SKIN, headAt.clone().add(new Vector3(0, -0.012, -0.102)), new Vector3(0.8, 1.1, 1.2));
  for (const sx of [-1, 1]) {
    placed(new SphereGeometry(0.022, 8, 6), SKIN, headAt.clone().add(new Vector3(sx * 0.094, -0.005, 0.01)), new Vector3(0.5, 1, 0.8));
    placed(new SphereGeometry(0.03, 10, 8), LENSES, headAt.clone().add(new Vector3(sx * 0.036, 0.018, -0.086)), new Vector3(1.1, 0.78, 0.5));
    placed(new CapsuleGeometry(0.005, 0.09, 2, 6).rotateX(Math.PI / 2), LENSES, headAt.clone().add(new Vector3(sx * 0.092, 0.022, -0.045)));
    placed(new SphereGeometry(0.066, 12, 10), JACKET, shoulders.clone().add(new Vector3(sx * 0.17, -0.02, 0)));
  }
  const body = new Mesh(mergeGeometries(still)!, material);
  body.castShadow = true;

  // Legs down to the pedals.
  const legs: BufferGeometry[] = [];
  const o = new Object3D();
  const joint = new Vector3();
  const end = new Vector3();
  const bone = (g: BufferGeometry, color: string, a: Vector3, b: Vector3): void => {
    aim(o, a, b);
    o.updateMatrix();
    legs.push(dye(g.applyMatrix4(o.matrix), color));
  };
  for (const sx of [-1, 1]) {
    const top = hip.clone().add(new Vector3(sx * 0.1, 0, -0.02));
    solveTwoBone(top, new Vector3(seat + sx * 0.09, 0.24, -0.62), THIGH, SHIN, new Vector3(sx * 0.15, 1, -0.2).normalize(), joint, end);
    bone(limbGeometry(THIGH, 0.08, 0.055, 0.01, 0.3), TROUSERS, top, joint);
    bone(limbGeometry(SHIN, 0.055, 0.04, 0.008, 0.25), TROUSERS, joint, end);
  }
  const lap = new Mesh(mergeGeometries(legs)!, material);
  root.add(body, lap);

  const upperGeometry = dye(limbGeometry(UPPER_ARM, 0.055, 0.046, 0.005, 0.3), JACKET);
  const foreGeometry = mergeGeometries([
    dye(limbGeometry(FOREARM * 0.86, 0.045, 0.036, 0.005, 0.25), JACKET),
    dye(new SphereGeometry(1, 12, 8).scale(0.034, 0.05, 0.044).translate(0, FOREARM + 0.01, 0), SKIN),
  ])!;
  const arms = [-1, 1].map((sx) => {
    const upper = new Mesh(upperGeometry, material);
    const fore = new Mesh(foreGeometry, material);
    root.add(upper, fore);
    return { sx, upper, fore, shoulder: shoulders.clone().add(new Vector3(sx * 0.175, -0.025, -0.01)), pole: new Vector3(sx * 0.75, -0.75, 0.2).normalize() };
  });
  const grip = new Vector3();
  let last = NaN;
  const steer = (angle: number): void => {
    const a = Math.max(-HOLD, Math.min(HOLD, angle));
    if (Math.abs(a - last) < 1e-3) return;
    last = a;
    for (const arm of arms) {
      // Quarter to three, turned with the wheel, in the wheel's frame (its axis is Y).
      grip.set(arm.sx * HAND * Math.cos(a), 0.02, -arm.sx * HAND * Math.sin(a)).applyQuaternion(wheel.quaternion).add(wheel.position);
      solveTwoBone(arm.shoulder, grip, UPPER_ARM, FOREARM, arm.pole, joint, end);
      aim(arm.upper, arm.shoulder, joint);
      aim(arm.fore, joint, end);
    }
  };
  steer(0);
  return { root, head: [body], steer };
}
