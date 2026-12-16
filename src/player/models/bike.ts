import {
  BoxGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  LatheGeometry,
  MathUtils,
  Mesh,
  MeshPhysicalMaterial,
  Object3D,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { aim, limbGeometry, mat, part, rod, solveTwoBone, type VehicleModel } from './kit';

/**
 * A city bike with a rider, both built in code. The cranks turn with the
 * wheels (and stop when coasting), and the rider's legs and arms follow the
 * pedals and the handlebar through two-bone IK, so the pedalling reads from
 * the chase camera.
 */

const R = 0.34; // wheel radius (matches the vehicle spec)
const REAR = new Vector3(0, R, 0.52);
const FRONT = new Vector3(0, R, -0.52);
const BB = new Vector3(0, 0.3, 0.08); // bottom bracket
const CRANK = 0.17;
const GEAR = 2.6; // wheel turns per crank turn
const SEAT_DIR = new Vector3(0, 0.56, 0.16).normalize();
const SEAT_CLUSTER = BB.clone().addScaledVector(SEAT_DIR, 0.56);
const SADDLE = BB.clone().addScaledVector(SEAT_DIR, 0.68);
const HEAD_ANGLE = MathUtils.degToRad(18); // steering axis from vertical, top leaning back
const AXIS_DIR = new Vector3(0, Math.cos(HEAD_ANGLE), Math.sin(HEAD_ANGLE));
const HEAD_BOTTOM = new Vector3(0, 0.7, -0.345);
const HEAD_TOP = HEAD_BOTTOM.clone().addScaledVector(AXIS_DIR, 0.17);
/** Where the steering axis passes the axle height; the steering group turns around it. */
const AXIS_ORIGIN = HEAD_BOTTOM.clone().addScaledVector(AXIS_DIR, -(HEAD_BOTTOM.y - R) / AXIS_DIR.y);

// Rider proportions (about 1.78 m).
const THIGH = 0.44;
const SHIN = 0.44;
const UPPER_ARM = 0.29;
const FOREARM = 0.27;
const HIP = new Vector3(0, SADDLE.y + 0.095, SADDLE.z - 0.015);
const LEAN = MathUtils.degToRad(30); // torso forward from vertical
const TORSO = 0.5;
const SHOULDER_MID = HIP.clone().add(new Vector3(0, Math.cos(LEAN), -Math.sin(LEAN)).multiplyScalar(TORSO - 0.03));
const GRIP_BODY = [new Vector3(-0.29, 1.028, -0.257), new Vector3(0.29, 1.028, -0.257)];

const X_AXIS = new Vector3(1, 0, 0);
/** Body-space point to the steering group's tilted frame. */
const toSteer = (p: Vector3): Vector3 => p.clone().sub(AXIS_ORIGIN).applyAxisAngle(X_AXIS, -HEAD_ANGLE);

function spokesGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const count = 32;
  const rimR = R - 0.045;
  for (let i = 0; i < count; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const a = (i / count) * Math.PI * 2;
    const b = a + side * 0.42 * (i % 4 < 2 ? 1 : -1); // tangential lacing
    const hub = new Vector3(side * 0.032, Math.cos(a) * 0.028, Math.sin(a) * 0.028);
    const rim = new Vector3(side * 0.004, Math.cos(b) * rimR, Math.sin(b) * rimR);
    const len = hub.distanceTo(rim);
    const g = new CylinderGeometry(0.0016, 0.0016, len, 4, 1, true).translate(0, len / 2, 0);
    const o = new Object3D();
    aim(o, hub, rim);
    o.updateMatrix();
    parts.push(g.applyMatrix4(o.matrix));
  }
  return mergeGeometries(parts)!;
}

function createBikeWheel(tire: Material, rim: Material, metal: Material, spokes: BufferGeometry): Group {
  const wheel = new Group();
  wheel.add(part(new TorusGeometry(R - 0.019, 0.019, 10, 48).rotateY(Math.PI / 2), tire));
  wheel.add(part(new TorusGeometry(R - 0.043, 0.011, 6, 48).rotateY(Math.PI / 2), rim));
  wheel.add(part(new CylinderGeometry(0.022, 0.022, 0.1, 12).rotateZ(Math.PI / 2), metal));
  const s = new Mesh(spokes, metal);
  wheel.add(s);
  return wheel;
}

/**
 * A mudguard: a curved band around the wheel from angle `start` over `length`
 * (radians; 0 points backward, pi/2 up, pi forward).
 */
function fender(material: Material, start: number, length: number): Mesh {
  return part(new CylinderGeometry(R + 0.028, R + 0.028, 0.055, 28, 1, true, start, length).rotateZ(Math.PI / 2), material);
}

export function createBikeModel(): VehicleModel {
  const frameMat = new MeshPhysicalMaterial({ color: '#1f5566', roughness: 0.35, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 });
  const tire = mat('#1a1a1b', 0.9);
  const rimMat = mat('#aeb2b6', 0.3, 0.85);
  const metal = mat('#c4c7ca', 0.25, 0.9);
  const black = mat('#18191b', 0.6);
  const saddleMat = mat('#3a2a20', 0.55);
  // Rider: olive jacket, dark jeans, white trainers.
  const skin = mat('#c69c7b', 0.65);
  const hair = mat('#2a221e', 0.85);
  const jacket = mat('#56603f', 0.85);
  const jeans = mat('#2b3850', 0.9);
  const shoe = mat('#e7e5df', 0.6);
  const sole = mat('#2d2d2f', 0.8);

  const root = new Group();
  const body = new Group(); // leans into turns, with the rider
  root.add(body);

  // Frame: diamond with seat and chain stays.
  const tubes: [Vector3, Vector3, number][] = [
    [BB, SEAT_CLUSTER, 0.016],
    [SEAT_CLUSTER, HEAD_TOP.clone().addScaledVector(AXIS_DIR, -0.02), 0.015],
    [BB, HEAD_BOTTOM.clone().addScaledVector(AXIS_DIR, 0.025), 0.019],
    [HEAD_BOTTOM, HEAD_TOP, 0.02],
  ];
  for (const sx of [-1, 1]) {
    tubes.push([REAR.clone().setX(sx * 0.055), SEAT_CLUSTER.clone().setX(sx * 0.014), 0.009]);
    tubes.push([REAR.clone().setX(sx * 0.06), BB.clone().setX(sx * 0.03), 0.01]);
  }
  for (const [a, b, r] of tubes) body.add(rod(a, b, r, frameMat));
  body.add(rod(SEAT_CLUSTER, SADDLE, 0.0135, metal)); // seatpost
  body.add(part(new CylinderGeometry(0.032, 0.032, 0.08, 16).rotateZ(Math.PI / 2), black, BB.x, BB.y, BB.z)); // bottom bracket shell
  // Saddle: a broad back and a narrow nose.
  const saddleBack = part(new SphereGeometry(1, 16, 10), saddleMat, 0, SADDLE.y + 0.02, SADDLE.z + 0.04);
  saddleBack.scale.set(0.085, 0.032, 0.085);
  const saddleNose = part(new SphereGeometry(1, 12, 8), saddleMat, 0, SADDLE.y + 0.018, SADDLE.z - 0.07);
  saddleNose.scale.set(0.035, 0.026, 0.1);
  body.add(saddleBack, saddleNose);
  const fenderMat = frameMat.clone();
  fenderMat.side = DoubleSide;
  const rearFender = fender(fenderMat, -0.35, Math.PI / 2 + 0.6);
  rearFender.position.copy(REAR);
  body.add(rearFender);

  // Cranks, chainring, pedals; the shoes ride on the pedals.
  const crank = new Group();
  crank.position.copy(BB);
  body.add(crank);
  crank.add(part(new CylinderGeometry(0.1, 0.1, 0.006, 32).rotateZ(Math.PI / 2), black, 0.055));
  crank.add(part(new TorusGeometry(0.1, 0.005, 4, 40).rotateY(Math.PI / 2), metal, 0.055));
  const pedals: Group[] = [];
  for (const sx of [1, -1]) {
    const arm = part(new BoxGeometry(0.014, CRANK, 0.024), metal, sx * 0.075, -sx * CRANK * 0.5, 0);
    crank.add(arm);
    const pedal = new Group();
    pedal.position.set(sx * 0.12, -sx * CRANK, 0);
    pedal.add(part(new BoxGeometry(0.095, 0.018, 0.065), black));
    // Trainer: rounded upper and a darker sole, ball of the foot over the spindle.
    const upper = part(new CapsuleGeometry(0.045, 0.17, 4, 10).rotateX(Math.PI / 2), shoe, 0, 0.045, -0.02);
    upper.scale.set(0.95, 0.75, 1);
    const soleMesh = part(new BoxGeometry(0.085, 0.02, 0.27), sole, 0, 0.018, -0.02);
    pedal.add(upper, soleMesh);
    crank.add(pedal);
    pedals.push(pedal);
  }
  // Chain runs (static) and the rear sprocket (turns with the wheel).
  for (const dy of [0.1, -0.1]) {
    body.add(rod(new Vector3(0.055, BB.y + dy, BB.z), new Vector3(0.055, REAR.y + dy * 0.36, REAR.z), 0.0035, black, 4));
  }

  const wheels: Object3D[] = [];
  const steering: Object3D[] = [];
  const spokes = spokesGeometry();

  const rearWheel = createBikeWheel(tire, rimMat, metal, spokes);
  rearWheel.position.copy(REAR);
  rearWheel.add(part(new CylinderGeometry(0.036, 0.036, 0.006, 16).rotateZ(Math.PI / 2), metal, 0.055));
  body.add(rearWheel);
  wheels.push(rearWheel);

  // Steering: a group tilted along the head tube, turned by the vehicle around its own Y.
  const tilt = new Group();
  tilt.position.copy(AXIS_ORIGIN);
  tilt.rotation.x = HEAD_ANGLE;
  body.add(tilt);
  const steer = new Group();
  tilt.add(steer);
  steering.push(steer);

  const frontWheel = createBikeWheel(tire, rimMat, metal, spokes);
  frontWheel.position.copy(toSteer(FRONT));
  steer.add(frontWheel);
  wheels.push(frontWheel);
  // The steering frame is tilted by HEAD_ANGLE, which shifts angles around X.
  const frontFender = fender(fenderMat, 0.55 + HEAD_ANGLE, Math.PI - 0.95);
  frontFender.position.copy(toSteer(FRONT));
  steer.add(frontFender);

  // Fork, steerer, stem and a swept-back city handlebar with grips.
  const crown = HEAD_BOTTOM.clone().addScaledVector(AXIS_DIR, -0.03);
  for (const sx of [-1, 1]) {
    const bend = new Vector3(sx * 0.048, 0.5, -0.47);
    steer.add(rod(toSteer(crown.clone().setX(sx * 0.03)), toSteer(bend), 0.011, frameMat));
    steer.add(rod(toSteer(bend), toSteer(FRONT.clone().setX(sx * 0.048)), 0.009, frameMat));
  }
  const steererTop = HEAD_TOP.clone().addScaledVector(AXIS_DIR, 0.06);
  const clamp = new Vector3(0, 0.99, -0.33);
  steer.add(rod(toSteer(HEAD_TOP), toSteer(steererTop), 0.014, metal));
  steer.add(rod(toSteer(steererTop), toSteer(clamp), 0.016, metal));
  const hands: Object3D[] = [];
  const gripMarkers: Object3D[] = [];
  for (const [i, sx] of [-1, 1].entries()) {
    const p1 = new Vector3(sx * 0.12, 1.0, -0.33);
    const p2 = new Vector3(sx * 0.2, 1.024, -0.295);
    const end = new Vector3(sx * 0.34, 1.03, -0.235);
    for (const [a, b] of [[clamp, p1], [p1, p2], [p2, end]] as const) steer.add(rod(toSteer(a), toSteer(b), 0.011, metal));
    const gripStart = p2.clone().lerp(end, 0.25);
    steer.add(rod(toSteer(gripStart), toSteer(end), 0.017, black));
    // Brake lever under each grip.
    steer.add(rod(toSteer(gripStart.clone().add(new Vector3(0, -0.01, -0.01))), toSteer(end.clone().add(new Vector3(-sx * 0.05, -0.03, -0.06))), 0.005, metal, 6));
    const marker = new Object3D();
    marker.position.copy(toSteer(GRIP_BODY[i]));
    steer.add(marker);
    gripMarkers.push(marker);
    const hand = part(new SphereGeometry(1, 12, 8), skin);
    hand.scale.set(0.045, 0.042, 0.055);
    hand.position.copy(toSteer(GRIP_BODY[i].clone().add(new Vector3(0, 0.012, 0))));
    steer.add(hand);
    hands.push(hand);
  }

  // Rider: pelvis, torso, shoulders, neck and head are fixed; limbs follow IK.
  const pelvis = part(new CapsuleGeometry(0.12, 0.13, 4, 12).rotateZ(Math.PI / 2), jeans, HIP.x, HIP.y - 0.02, HIP.z + 0.01);
  pelvis.scale.set(1, 0.85, 1.05);
  const torsoProfile = [
    [0.12, -0.04], [0.128, 0.06], [0.138, 0.16], [0.152, 0.27], [0.162, 0.37], [0.16, 0.43], [0.13, 0.48], [0.075, 0.51], [0.001, 0.52],
  ].map(([r, y]) => new Vector2(r, y));
  const torso = part(new LatheGeometry(torsoProfile, 16), jacket, HIP.x, HIP.y, HIP.z);
  torso.scale.set(1.18, 1, 0.74);
  torso.rotation.x = -LEAN;
  const shoulders = [-1, 1].map((sx) => {
    const p = SHOULDER_MID.clone().add(new Vector3(sx * 0.17, -0.025, 0));
    const m = part(new SphereGeometry(0.062, 12, 10), jacket, p.x, p.y, p.z);
    return { mesh: m, joint: p };
  });
  const headCenter = SHOULDER_MID.clone().add(new Vector3(0, 0.2, -0.07));
  const neck = rod(SHOULDER_MID.clone().add(new Vector3(0, -0.02, 0.01)), headCenter, 0.048, skin, 10);
  const head = part(new SphereGeometry(0.104, 18, 14), skin, headCenter.x, headCenter.y, headCenter.z);
  head.scale.set(0.9, 1.08, 1.0);
  const hairCap = part(new SphereGeometry(0.11, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), hair, headCenter.x, headCenter.y + 0.012, headCenter.z + 0.012);
  hairCap.scale.set(0.92, 1.05, 1.02);
  hairCap.rotation.x = 0.35; // hairline higher at the front
  const nose = part(new SphereGeometry(0.018, 8, 6), skin, headCenter.x, headCenter.y - 0.01, headCenter.z - 0.1);
  nose.scale.set(0.8, 1, 1.2);
  const ears = [-1, 1].map((sx) => {
    const e = part(new SphereGeometry(0.022, 8, 6), skin, headCenter.x + sx * 0.093, headCenter.y, headCenter.z + 0.01);
    e.scale.set(0.5, 1, 0.8);
    return e;
  });
  body.add(pelvis, torso, neck, head, hairCap, nose, ...ears, ...shoulders.map((s) => s.mesh));

  const thighGeo = limbGeometry(THIGH, 0.074, 0.05, 0.012, 0.3);
  const shinGeo = limbGeometry(SHIN, 0.05, 0.035, 0.009, 0.25);
  const upperArmGeo = limbGeometry(UPPER_ARM, 0.05, 0.041, 0.006, 0.3);
  const forearmGeo = limbGeometry(FOREARM, 0.04, 0.03, 0.006, 0.25);
  const legs = [1, -1].map((sx) => ({
    sx,
    hip: HIP.clone().setX(sx * 0.095),
    thigh: part(thighGeo, jeans),
    shin: part(shinGeo, jeans),
    knee: new Vector3(),
    ankle: new Vector3(),
    reach: new Vector3(),
    pole: new Vector3(sx * 0.14, 0.15, -1).normalize(),
  }));
  const arms = [-1, 1].map((sx, i) => ({
    shoulder: shoulders[i].joint,
    upper: part(upperArmGeo, jacket),
    fore: part(forearmGeo, jacket),
    elbow: new Vector3(),
    grip: new Vector3(),
    reach: new Vector3(),
    marker: gripMarkers[i],
    pole: new Vector3(sx * 0.9, -0.5, 0.35).normalize(),
  }));
  for (const l of legs) body.add(l.thigh, l.shin);
  for (const a of arms) body.add(a.upper, a.fore);

  let crankAngle = 0.4;
  let pedalRate = 0;
  let lastSpeed = 0;
  const animate = (dt: number, speed: number): void => {
    if (dt > 0) {
      const accel = (speed - lastSpeed) / dt;
      lastSpeed = speed;
      // Pedal while holding speed or speeding up; freewheel when slowing down.
      const pedalling = speed > 0.3 && accel > -0.5 ? 1 : 0;
      pedalRate += (pedalling - pedalRate) * (1 - Math.exp(-5 * dt));
      crankAngle -= ((speed * dt) / R / GEAR) * pedalRate;
      if (pedalRate < 0.5) {
        // Coasting: bring the cranks level (pedals at 3 and 9 o'clock).
        const level = Math.round((crankAngle - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2;
        crankAngle += (level - crankAngle) * (1 - Math.exp(-3 * dt));
      }
    }
    crank.rotation.x = crankAngle;
    for (const p of pedals) p.rotation.x = -crankAngle;

    const c = Math.cos(crankAngle);
    const s = Math.sin(crankAngle);
    for (const l of legs) {
      // Pedal spindle: (sx * 0.12, -sx * CRANK, 0) turned around X by the crank angle.
      const py = -l.sx * CRANK;
      l.ankle.set(l.sx * 0.12, BB.y + py * c, BB.z + py * s).add(ANKLE_OFFSET);
      solveTwoBone(l.hip, l.ankle, THIGH, SHIN, l.pole, l.knee, l.reach);
      aim(l.thigh, l.hip, l.knee);
      aim(l.shin, l.knee, l.reach);
    }
    for (const a of arms) {
      a.marker.updateWorldMatrix(true, false);
      a.grip.setFromMatrixPosition(a.marker.matrixWorld);
      body.worldToLocal(a.grip);
      solveTwoBone(a.shoulder, a.grip, UPPER_ARM, FOREARM, a.pole, a.elbow, a.reach);
      aim(a.upper, a.shoulder, a.elbow);
      aim(a.fore, a.elbow, a.reach);
    }
  };
  animate(0, 0);

  return {
    root,
    body,
    wheels,
    steering,
    hideInFirstPerson: [torso, pelvis, neck, head, hairCap, nose, ...ears, ...shoulders.map((s) => s.mesh), ...arms.map((a) => a.upper)],
    animate,
  };
}

/** Ankle relative to the pedal spindle: above it and a little behind (ball of the foot on the pedal). */
const ANKLE_OFFSET = new Vector3(0, 0.085, 0.06);
