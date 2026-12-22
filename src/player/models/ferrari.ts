import {
  BufferAttribute,
  CanvasTexture,
  CustomBlending,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  MultiplyBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { addLampLight } from '../../render/lampLight';
import { addSkyReflection, cityLightUniforms } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import { createDriver } from './driver';
import type { VehicleModel } from './kit';

/**
 * The player's car: the Ferrari 458 Italia by vicent091036 (Sketchfab, CC BY 4.0), as distributed in
 * the three.js examples, merged by surface and thinned out by tools/car/pack.mjs (a lighter file for
 * phones). Its paint, glass, rubber and lamps are made here.
 */

/** Deep metallic red (Rosso Mugello). */
const PAINT = '#5c040a';
const LOW = QUALITY.low;

export interface CarParts {
  /** The merged meshes' geometry by group and surface ('body_paint', 'wheel-f_rim'...), in the car's frame (wheels and steering wheel: their own). */
  geometry: Map<string, BufferGeometry>;
  hubs: Record<'fl' | 'fr' | 'rl' | 'rr', [number, number, number]>;
  steering: { position: Vector3; quaternion: Quaternion };
}

let loading: Promise<CarParts> | null = null;
let loaded: CarParts | null = null;

/** The car's file if it has arrived. */
export const carPartsNow = (): CarParts | null => loaded;

/** Downloads and unpacks the car (once). */
export function loadCarParts(base: string): Promise<CarParts> {
  return (loading ??= load(base, LOW).then((p) => (loaded = p)));
}

/** The lighter car, for the wrecks away from the camera (on a phone it is the car). */
export const loadLightCarParts = (base: string): Promise<CarParts> => (LOW ? loadCarParts(base) : load(base, true));

async function load(base: string, light: boolean): Promise<CarParts> {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${base}ferrari${light ? '-low' : ''}.glb`);
  const geometry = new Map<string, BufferGeometry>();
  const steering = { position: new Vector3(), quaternion: new Quaternion() };
  const scale = new Matrix4();
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    const mesh = o as Mesh;
    if (o.name === 'steering') {
      steering.position.copy(o.position);
      steering.quaternion.copy(o.quaternion);
    }
    if (!mesh.isMesh) return;
    // Plain meters (the file packs positions in 16 bits), so whoever dents it can move vertices as they are.
    const g = mesh.geometry;
    const from = g.getAttribute('position');
    const p = new Float32Array(from.count * 3);
    for (let i = 0; i < from.count; i++) {
      p[i * 3] = from.getX(i);
      p[i * 3 + 1] = from.getY(i);
      p[i * 3 + 2] = from.getZ(i);
    }
    g.setAttribute('position', new BufferAttribute(p, 3));
    const color = g.getAttribute('color');
    if (color) {
      // Colors come as square roots, which keeps the darks' steps in 8 bits.
      const c = new Float32Array(color.count * 3);
      for (let i = 0; i < color.count; i++) for (let k = 0; k < 3; k++) c[i * 3 + k] = color.getComponent(i, k) ** 2;
      g.setAttribute('color', new BufferAttribute(c, 3));
    }
    g.applyMatrix4(scale.makeScale(mesh.scale.x, mesh.scale.y, mesh.scale.z));
    geometry.set(mesh.name, g);
  });
  const extras = gltf.scene.userData.hubs ?? gltf.userData.hubs ?? (gltf.parser.json as { extras?: { hubs?: unknown } }).extras?.hubs;
  return { geometry, hubs: extras as CarParts['hubs'], steering };
}

/** The soft dark patch the body throws on the ground right under it, in sun or shade. */
function contactShadow(): Mesh {
  const [w, h] = [64, 128];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(w, h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      // Distance (m) to the body's outline from inside: dark under the floor, gone a little way outside.
      const x = Math.abs(((i + 0.5) / w - 0.5) * 2.7);
      const z = Math.abs(((j + 0.5) / h - 0.5) * 5.3);
      const qx = x - 0.62;
      const qz = z - 1.92;
      const d = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
      const t = Math.min(Math.max((0.66 - d) / 0.85, 0), 1);
      const v = 255 * (1 - 0.72 * t * t * (3 - 2 * t));
      image.data.set([v, v, v, 255], (j * w + i) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  const map = new CanvasTexture(canvas);
  const material = new MeshBasicMaterial({ map, blending: MultiplyBlending, transparent: true, premultipliedAlpha: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const mesh = new Mesh(new PlaneGeometry(2.7, 5.3).rotateX(-Math.PI / 2), material);
  mesh.position.y = 0.015;
  mesh.renderOrder = 1;
  mesh.name = 'contact-shadow';
  return mesh;
}

export function createFerrari(parts: CarParts): VehicleModel {
  const paint = LOW
    ? new MeshStandardMaterial({ color: PAINT, metalness: 0.45, roughness: 0.24 })
    : new MeshPhysicalMaterial({ color: PAINT, metalness: 0.45, roughness: 0.27, clearcoat: 0.6, clearcoatRoughness: 0.07 });
  // Smoked glass: the reflections at full strength over a darkened view through it.
  const glass = new MeshStandardMaterial({ color: '#05070a', metalness: 0, roughness: 0.03, transparent: true, opacity: 0.62, depthWrite: false });
  glass.blending = CustomBlending;
  glass.blendSrc = OneFactor;
  glass.blendDst = OneMinusSrcAlphaFactor;
  const tinted = (roughness: number, metalness: number) => new MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness, metalness });
  const plastic = tinted(0.5, 0);
  const interior = tinted(0.75, 0);
  const metal = tinted(0.2, 1);
  const rim = tinted(0.3, 1);
  rim.color.set('#9a9da2');
  const rubber = tinted(0.85, 0);
  const tail = new MeshStandardMaterial({ color: '#5c0405', emissive: '#ff0602', emissiveIntensity: 0, roughness: 0.12, metalness: 0.1 });
  const brake = tail.clone();
  const lens = new MeshStandardMaterial({ color: '#c9d2da', emissive: '#fff1dc', emissiveIntensity: 0, roughness: 0.05, metalness: 0.4 });
  const led = new MeshStandardMaterial({ color: '#e8ecef', emissive: '#f4f7ff', emissiveIntensity: 0, roughness: 0.25 });
  const reverse = new MeshStandardMaterial({ color: '#a9a9a6', emissive: '#fff6ea', emissiveIntensity: 0, roughness: 0.15 });
  addSkyReflection(paint, 0.45);
  addSkyReflection(glass, 0.9);
  for (const m of [metal, tail, brake, lens]) addSkyReflection(m, 0.75);
  // In winter a driven car carries a dusting on its bodywork, and nothing on its glass, lamps, wheels and seats.
  paint.userData.snow = 0.3;
  for (const m of [glass, plastic, interior, metal, rim, rubber, tail, brake, lens, led, reverse]) m.userData.snow = 0;
  // The street lamps light it after dark, as they do the traffic.
  for (const m of [paint, plastic, metal, rim, interior]) addLampLight(m, { perVertex: true, height: '0.8' });

  const root = new Group();
  const body = new Group();
  root.add(body);
  const damageMeshes: Mesh[] = [];
  const add = (to: Object3D, name: string, material: MeshStandardMaterial, shadow: boolean): Mesh | null => {
    const g = parts.geometry.get(name);
    if (!g) return null;
    const m = new Mesh(g, material);
    m.name = name;
    m.castShadow = shadow;
    m.receiveShadow = true;
    to.add(m);
    return m;
  };
  const surfaces: [string, MeshStandardMaterial, boolean][] = [
    ['paint', paint, true], ['plastic', plastic, true], ['glass', glass, false], ['metal', metal, false],
    ['tail', tail, false], ['brake', brake, false], ['lamp', lens, false], ['led', led, false],
  ];
  for (const [name, material, shadow] of surfaces) {
    const m = add(body, `body_${name}`, material, shadow);
    if (m) damageMeshes.push(m);
  }
  add(body, 'body_interior', interior, true);
  const glassMesh = body.getObjectByName('body_glass');
  if (glassMesh) glassMesh.renderOrder = 2;
  // The reversing lamp in the middle of the diffuser.
  const rev = new Mesh(new PlaneGeometry(0.15, 0.035), reverse);
  rev.name = 'reverse';
  rev.position.set(0, 0.335, 2.262);
  body.add(rev);

  // The wheel turns on its column (a pivot that lies along the column's axis, and a spinner in it).
  const column = new Group();
  column.position.copy(parts.steering.position);
  column.quaternion.copy(parts.steering.quaternion);
  const steeringWheel = add(column, 'steering_steer', interior, false);
  body.add(column);
  const driver = createDriver(interior, parts.steering.position.x, column);
  body.add(driver.root);

  const wheels: Object3D[] = [];
  const steering: Object3D[] = [];
  const suspension: Object3D[] = [];
  for (const id of ['fl', 'fr', 'rl', 'rr'] as const) {
    const [x, y, z] = parts.hubs[id];
    const pivot = new Group();
    pivot.position.set(x, y, z);
    const spin = new Group();
    const wheel = new Group();
    add(wheel, `wheel-${id[0]}_tire`, rubber, true);
    add(wheel, `wheel-${id[0]}_rim`, rim, false);
    // The file keeps the right-hand wheels; the left ones are the same turned round.
    if (id[1] === 'l') wheel.rotation.y = Math.PI;
    spin.add(wheel);
    pivot.add(spin);
    root.add(pivot);
    wheels.push(spin);
    suspension.push(pivot);
    if (id[0] === 'f') steering.push(pivot);
  }
  root.add(contactShadow());

  const turn = new Quaternion();
  const axis = new Vector3(0, 1, 0);
  let brakeGlow = 0;
  return {
    root, body, wheels, steering, suspension, hideInFirstPerson: driver.head, damageMeshes,
    animate(_dt, _speed, steerAngle) {
      steeringWheel?.quaternion.copy(turn.setFromAxisAngle(axis, -steerAngle * 4.5));
      driver.steer(-steerAngle * 4.5);
    },
    lamps({ brake: pressed, reverse: backing }) {
      // Lamps come on with the city's lights. Emission is in scene light: by day it competes with the sun.
      const night = Math.min(cityLightUniforms.cityLights.value / 0.7, 1);
      brakeGlow += ((pressed > 0.05 ? 1 : 0) - brakeGlow) * 0.35;
      tail.emissiveIntensity = night * 0.35 + brakeGlow * (1.6 - 1.05 * night);
      brake.emissiveIntensity = 0.05 + night * 0.4 + brakeGlow * (2.6 - 1.7 * night);
      lens.emissiveIntensity = night * 5;
      led.emissiveIntensity = 1.2 - night * 0.7;
      reverse.emissiveIntensity = backing ? 4 - 2.9 * night : 0;
    },
    setInside(inside) {
      glass.opacity = inside ? 0.16 : 0.62;
    },
  };
}
