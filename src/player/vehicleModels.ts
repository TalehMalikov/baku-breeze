import {
  BoxGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';

/**
 * Gray-box vehicles built from primitives (no outside assets).
 * Local frame: forward is -Z, up is +Y, the origin is on the ground between the wheels.
 */
export interface VehicleModel {
  root: Group;
  /** Rolls and pitches with the ride; wheels stay outside it so they keep touching the ground. */
  body: Object3D;
  wheels: Object3D[]; // spin around local X
  steering: Object3D[]; // turn around local Y with the steering angle
  /** Parts hidden in first person (the rider's head and torso). */
  hideInFirstPerson: Object3D[];
}

const mat = (color: string, roughness = 0.8, metalness = 0) => new MeshStandardMaterial({ color, roughness, metalness });

function part(geometry: BufferGeometry, material: Material, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** A thin cylinder from a to b. */
function rod(a: Vector3, b: Vector3, radius: number, material: Material): Mesh {
  const dir = new Vector3().subVectors(b, a);
  const m = part(new CylinderGeometry(radius, radius, dir.length(), 8), material);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize());
  return m;
}

export function createCarModel(): VehicleModel {
  const paint = mat('#c9c5bc', 0.6, 0.1);
  const glass = mat('#1e252c', 0.15, 0.3);
  const tire = mat('#1b1b1c', 0.95);
  const rim = mat('#9b9c9e', 0.4, 0.6);
  const head = new MeshStandardMaterial({ color: '#fff6dd', emissive: '#fff1c8', emissiveIntensity: 0.6 });
  const tail = new MeshStandardMaterial({ color: '#8a1712', emissive: '#a01810', emissiveIntensity: 0.5 });

  const root = new Group();
  const body = new Group();
  root.add(body);
  body.add(part(new BoxGeometry(1.8, 0.62, 4.4), paint, 0, 0.66, 0)); // lower body
  body.add(part(new BoxGeometry(1.6, 0.52, 2.2), glass, 0, 1.23, 0.25)); // cabin
  body.add(part(new BoxGeometry(1.5, 0.06, 2.0), paint, 0, 1.5, 0.25)); // roof
  for (const x of [-0.62, 0.62]) {
    body.add(part(new BoxGeometry(0.34, 0.14, 0.05), head, x, 0.78, -2.2));
    body.add(part(new BoxGeometry(0.34, 0.14, 0.05), tail, x, 0.8, 2.2));
  }

  const wheels: Object3D[] = [];
  const steering: Object3D[] = [];
  const wheelGeo = new CylinderGeometry(0.34, 0.34, 0.24, 20).rotateZ(Math.PI / 2);
  const rimGeo = new CylinderGeometry(0.2, 0.2, 0.26, 12).rotateZ(Math.PI / 2);
  for (const [x, z] of [[-0.8, -1.35], [0.8, -1.35], [-0.8, 1.35], [0.8, 1.35]] as const) {
    const pivot = new Group(); // steers
    pivot.position.set(x, 0.34, z);
    const wheel = new Group(); // spins
    wheel.add(part(wheelGeo, tire), part(rimGeo, rim));
    pivot.add(wheel);
    root.add(pivot);
    wheels.push(wheel);
    if (z < 0) steering.push(pivot);
  }
  return { root, body, wheels, steering, hideInFirstPerson: [] };
}

export function createBikeModel(): VehicleModel {
  const frame = mat('#2f4a5e', 0.5, 0.3);
  const tire = mat('#1b1b1c', 0.95);
  const metal = mat('#a7a9ac', 0.35, 0.7);
  const skin = mat('#c9b29a', 0.8);
  const shirt = mat('#8a8f96', 0.85);
  const pants = mat('#3b3f46', 0.9);

  const root = new Group();
  const body = new Group(); // leans into turns, with the rider
  root.add(body);

  const r = 0.34;
  const rear = new Vector3(0, r, 0.52);
  const front = new Vector3(0, r, -0.52);
  const crank = new Vector3(0, 0.3, 0.05);
  const seat = new Vector3(0, 0.95, 0.22);
  const headTube = new Vector3(0, 0.92, -0.42);
  const bars = new Vector3(0, 1.05, -0.45);
  for (const [a, b] of [[rear, crank], [rear, seat], [crank, seat], [crank, headTube], [seat, headTube]] as const) {
    body.add(rod(a, b, 0.02, frame));
  }
  body.add(part(new BoxGeometry(0.12, 0.04, 0.24), pants, seat.x, seat.y + 0.03, seat.z)); // saddle

  const wheels: Object3D[] = [];
  const steering: Object3D[] = [];
  const tireGeo = new TorusGeometry(r - 0.02, 0.022, 8, 28).rotateY(Math.PI / 2);
  const hubGeo = new CylinderGeometry(0.03, 0.03, 0.08, 8).rotateZ(Math.PI / 2);
  for (const [pos, steers] of [[rear, false], [front, true]] as const) {
    const pivot = new Group();
    pivot.position.copy(pos);
    const wheel = new Group();
    wheel.add(part(tireGeo, tire), part(hubGeo, metal));
    for (let i = 0; i < 6; i++) {
      // Spokes, so the spin is visible.
      const a = (i / 6) * Math.PI;
      const spoke = part(new BoxGeometry(0.006, (r - 0.03) * 2, 0.006), metal);
      spoke.rotation.x = a;
      wheel.add(spoke);
    }
    pivot.add(wheel);
    body.add(pivot);
    wheels.push(wheel);
    if (steers) {
      // The fork and handlebar turn with the front wheel.
      pivot.add(rod(new Vector3(0, 0, 0), new Vector3(0, bars.y - r, bars.z - front.z + 0.04), 0.018, metal));
      pivot.add(rod(new Vector3(-0.28, bars.y - r, bars.z - front.z), new Vector3(0.28, bars.y - r, bars.z - front.z), 0.015, metal));
      steering.push(pivot);
    }
  }

  // Rider, leaning toward the handlebar.
  const torso = part(new CapsuleGeometry(0.16, 0.42, 4, 10), shirt, 0, 1.33, 0.02);
  torso.rotation.x = -0.55;
  const head = part(new SphereGeometry(0.12, 14, 10), skin, 0, 1.68, -0.15);
  const arms = [-0.2, 0.2].map((x) => rod(new Vector3(x, 1.47, -0.05), new Vector3(x * 1.2, bars.y, bars.z), 0.045, shirt));
  const legs = [-0.12, 0.12].map((x) => rod(new Vector3(x, seat.y + 0.02, seat.z), new Vector3(x, crank.y + 0.15, crank.z - 0.12), 0.06, pants));
  body.add(torso, head, ...arms, ...legs);

  return { root, body, wheels, steering, hideInFirstPerson: [torso, head, ...arms] };
}
