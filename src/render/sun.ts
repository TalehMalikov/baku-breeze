import { DirectionalLight, MathUtils, Vector3 } from 'three';

/**
 * Unit vector pointing from the ground toward the sun.
 * Azimuth is measured clockwise from north (90 = east), elevation from the horizon.
 */
export function sunDirection(elevationDeg: number, azimuthDeg: number, out = new Vector3()): Vector3 {
  const el = MathUtils.degToRad(elevationDeg);
  const az = MathUtils.degToRad(azimuthDeg);
  const h = Math.cos(el);
  // +X is east, -Z is north.
  return out.set(Math.sin(az) * h, Math.sin(el), -Math.cos(az) * h);
}

const SHADOW_EXTENT = 250; // half-size of the shadow camera, meters
const SUN_DISTANCE = 1000; // how far the light sits from its target, meters

export class Sun {
  readonly light: DirectionalLight;
  readonly direction = new Vector3();

  constructor() {
    const light = new DirectionalLight(0xffe9d1, 6);
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    light.shadow.bias = -0.0003;
    light.shadow.normalBias = 0.5;
    const cam = light.shadow.camera;
    cam.left = -SHADOW_EXTENT;
    cam.right = SHADOW_EXTENT;
    cam.top = SHADOW_EXTENT;
    cam.bottom = -SHADOW_EXTENT;
    cam.near = 1;
    cam.far = SUN_DISTANCE * 2;
    this.light = light;
  }

  /** Points the sun at the given angles. */
  setAngles(elevationDeg: number, azimuthDeg: number): void {
    sunDirection(elevationDeg, azimuthDeg, this.direction);
    this.light.position.copy(this.light.target.position).addScaledVector(this.direction, SUN_DISTANCE);
  }
}
