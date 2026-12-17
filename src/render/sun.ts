import { DirectionalLight, MathUtils, Vector3 } from 'three';
import { QUALITY } from './quality';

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

const SHADOW_MAP = QUALITY.shadowMap;
const SUN_DISTANCE = 1500; // how far the light sits from its target, meters

const UP = new Vector3(0, 1, 0);

export class Sun {
  readonly light: DirectionalLight;
  readonly direction = new Vector3();
  private readonly axisX = new Vector3();
  private readonly axisY = new Vector3();
  private readonly snapped = new Vector3();
  private extent = 0; // half-size of the shadow camera, meters

  constructor() {
    const light = new DirectionalLight(0xffe6c8, 7);
    light.castShadow = true;
    light.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    light.shadow.bias = -0.0002;
    light.shadow.camera.near = 1;
    light.shadow.camera.far = SUN_DISTANCE * 2;
    this.light = light;
    this.setShadowExtent(350);
  }

  /**
   * Sets the half-size of the shadowed area. Small is sharp (on foot), large
   * reaches further (flying high). Snapped to steps so it doesn't change every frame.
   */
  setShadowExtent(extent: number): void {
    const stepped = 2 ** (Math.round(Math.log2(extent) * 4) / 4);
    if (stepped === this.extent) return;
    this.extent = stepped;
    const cam = this.light.shadow.camera;
    cam.left = cam.bottom = -stepped;
    cam.right = cam.top = stepped;
    cam.updateProjectionMatrix();
    // Offset lookups along the surface normal by about one and a half shadow texels.
    this.light.shadow.normalBias = ((stepped * 2) / SHADOW_MAP) * 1.5;
  }

  /** Points the light at the given angles. */
  setAngles(elevationDeg: number, azimuthDeg: number): void {
    sunDirection(elevationDeg, azimuthDeg, this.direction);
    this.place();
  }

  /** Points the light along a unit vector toward the light source. */
  setDirection(direction: Vector3): void {
    this.direction.copy(direction);
    this.place();
  }

  /**
   * Centers the shadow area on a ground point (usually just ahead of the camera).
   * The center snaps to whole shadow-map texels, measured along the shadow
   * camera's own axes, so shadows don't shimmer as you move.
   */
  follow(x: number, y: number, z: number): void {
    // Same basis three.js uses for the shadow camera: it looks along -direction with +Y up.
    this.axisX.crossVectors(UP, this.direction).normalize();
    this.axisY.crossVectors(this.direction, this.axisX);
    const texel = (this.extent * 2) / SHADOW_MAP;
    this.snapped.set(x, y, z);
    const a = Math.round(this.snapped.dot(this.axisX) / texel) * texel;
    const b = Math.round(this.snapped.dot(this.axisY) / texel) * texel;
    const c = this.snapped.dot(this.direction);
    this.snapped.copy(this.axisX).multiplyScalar(a).addScaledVector(this.axisY, b).addScaledVector(this.direction, c);
    const target = this.light.target.position;
    if (target.equals(this.snapped)) return;
    target.copy(this.snapped);
    this.place();
  }

  private place(): void {
    this.light.position.copy(this.light.target.position).addScaledVector(this.direction, SUN_DISTANCE);
    this.light.target.updateMatrixWorld();
  }

  get shadowExtent(): number {
    return this.extent;
  }
}
