import { AdditiveBlending, BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial, PlaneGeometry, ShaderMaterial } from 'three';
import { patchMaterial } from '../../render/patches';
import { SURFACE_Y } from '../surfaces';
import { halfBreadth, SHIP } from './mirvari';

/*
 * The boat's wake: foam along her sides from the bow wave, then a trail behind
 * her stern that spreads at the Kelvin angle (about 19.5 degrees either side)
 * and fades over most of a minute. It is a ribbon on the water through points
 * laid behind the stern once a second, kept in a ring; each frame only those
 * few hundred vertices are rewritten. At night a warm glow on the water under
 * her lit windows, stretched toward the camera like a reflection.
 */

const TRAIL = 46; // points behind the stern, one a second
const LIFE = 46; // seconds a point lasts
const HULL = [47.6, 40, 30, 18, 6, 0.4]; // stations along the hull (m forward of the stern) the foam hugs, bow to stern
const ACROSS = 5; // vertices across the ribbon
const NODES = HULL.length + TRAIL;
const SPREAD = Math.tan((19.5 * Math.PI) / 180);

export const wakeUniforms = { wakeTime: { value: 0 } };

export class Wake {
  readonly mesh: Mesh;
  /** The night glow under her windows (null on phones). */
  readonly glow: Mesh | null;
  private readonly glowMaterial: ShaderMaterial | null;
  private readonly position: Float32Array;
  private readonly attrib: Float32Array;
  private readonly geometry: BufferGeometry;
  // The trail: x, z, right x, right z, speed, age, per point, newest at `head`.
  private readonly trail = new Float32Array(TRAIL * 6);
  private head = 0;
  private laid = 0;
  private since = 0;

  constructor(phone: boolean) {
    this.position = new Float32Array(NODES * ACROSS * 3);
    this.attrib = new Float32Array(NODES * ACROSS * 4);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(this.position, 3));
    geometry.setAttribute('aWake', new BufferAttribute(this.attrib, 4));
    const index: number[] = [];
    for (let i = 0; i + 1 < NODES; i++) {
      for (let k = 0; k + 1 < ACROSS; k++) {
        const a = i * ACROSS + k;
        const b = a + ACROSS;
        index.push(a, b, a + 1, a + 1, b, b + 1); // facing up
      }
    }
    geometry.setIndex(index);
    // Its normals all point up.
    const normal = new Float32Array(NODES * ACROSS * 3);
    for (let i = 1; i < normal.length; i += 3) normal[i] = 1;
    geometry.setAttribute('normal', new BufferAttribute(normal, 3));
    this.geometry = geometry;
    this.mesh = new Mesh(geometry, createWakeMaterial());
    this.mesh.name = 'mirvari-wake';
    this.mesh.frustumCulled = false; // it's rebuilt every frame, so its bounds would be stale
    this.mesh.renderOrder = 2; // after the sea
    this.mesh.visible = false;

    if (phone) {
      this.glow = null;
      this.glowMaterial = null;
    } else {
      this.glowMaterial = createGlowMaterial();
      const plane = new PlaneGeometry(1, 1);
      plane.rotateX(-Math.PI / 2);
      this.glow = new Mesh(plane, this.glowMaterial);
      this.glow.name = 'mirvari-night-glow';
      this.glow.renderOrder = 2;
      this.glow.frustumCulled = false;
      this.glow.visible = false;
    }
  }

  /**
   * Lays the wake behind the boat at (x, z) heading `yaw` (0 north), moving at
   * `speed` m/s through the water (negative astern); `night` 0..1 and `lit`
   * light the glow; the camera position orients it.
   */
  update(dt: number, x: number, z: number, yaw: number, speed: number, night: number, camX: number, camZ: number): void {
    wakeUniforms.wakeTime.value += dt;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = -fz;
    const rz = fx;
    // Age the trail; lay a new point every second while she makes way.
    const T = this.trail;
    let alive = false;
    for (let i = 0; i < TRAIL; i++) {
      T[i * 6 + 5] += dt;
      if (T[i * 6 + 5] < LIFE && T[i * 6 + 4] > 0.05) alive = true;
    }
    const v = Math.abs(speed);
    this.since += dt;
    const sternX = x - fx * (SHIP.length / 2 - 0.4);
    const sternZ = z - fz * (SHIP.length / 2 - 0.4);
    if (this.since >= 1) {
      this.since = 0;
      this.head = (this.head + 1) % TRAIL;
      const o = this.head * 6;
      T[o] = sternX;
      T[o + 1] = sternZ;
      T[o + 2] = rx;
      T[o + 3] = rz;
      T[o + 4] = v;
      T[o + 5] = 0;
      this.laid = Math.min(this.laid + 1, TRAIL);
    }
    if (v > 0.05) alive = true;
    this.mesh.visible = alive;
    if (alive) this.write(x, z, fx, fz, rx, rz, v);

    if (this.glow && this.glowMaterial) {
      this.glowMaterial.uniforms.glow.value = night;
      this.glow.visible = night > 0.02;
      if (this.glow.visible) {
        // A strip from under her toward the camera, as wide as she looks from there.
        let vx = camX - x;
        let vz = camZ - z;
        const d = Math.hypot(vx, vz) || 1;
        vx /= d;
        vz /= d;
        const along = Math.abs(fx * -vz + fz * vx); // how side-on she is
        const width = 10 + along * (SHIP.length - 6);
        const reach = Math.min(10 + d * 0.35, 70);
        this.glow.position.set(x + vx * (reach / 2 - 3), SURFACE_Y + 0.04, z + vz * (reach / 2 - 3));
        this.glow.rotation.y = Math.atan2(vx, vz);
        this.glow.scale.set(width, 1, reach + 6);
      }
    }
  }

  /** Writes the ribbon: the foam along her hull, then the trail newest first. */
  private write(x: number, z: number, fx: number, fz: number, rx: number, rz: number, v: number): void {
    const P = this.position;
    const A = this.attrib;
    const y = SURFACE_Y + 0.03;
    const strength = Math.min(v / 5, 1);
    let n = 0;
    const put = (cx: number, cz: number, ax: number, az: number, half: number, age: number, s: number) => {
      for (let k = 0; k < ACROSS; k++) {
        const u = (k / (ACROSS - 1)) * 2 - 1;
        const o = (n * ACROSS + k) * 3;
        P[o] = cx + ax * u * half;
        P[o + 1] = y;
        P[o + 2] = cz + az * u * half;
        const a = (n * ACROSS + k) * 4;
        A[a] = u;
        A[a + 1] = age;
        A[a + 2] = s;
        A[a + 3] = half;
      }
      n++;
    };
    // Along the hull: the bow wave peels off and runs along her sides (only the edges show: no wash yet).
    for (const d of HULL) {
      const off = d - SHIP.length / 2;
      const half = halfBreadth(Math.min(d, 47.4), 0.05) + 0.45 + (d > 44 ? 0.6 : 0);
      put(x + fx * off, z + fz * off, rx, rz, half, d > 1 ? 0.7 : 0, strength * (d > 44 ? 0.6 : 0.8));
    }
    // The trail, newest first: spreading at the Kelvin angle and fading.
    const T = this.trail;
    for (let j = 0; j < TRAIL; j++) {
      const i = (this.head - j + TRAIL) % TRAIL;
      const o = i * 6;
      const age = j < this.laid ? T[o + 5] : LIFE;
      const sv = j < this.laid ? T[o + 4] : 0;
      const f = Math.max(0, 1 - age / LIFE);
      const half = 5.4 + SPREAD * sv * age;
      if (j === 0 && this.laid === 0) {
        put(x - fx * SHIP.length * 0.5, z - fz * SHIP.length * 0.5, rx, rz, 5.4, 0, 0);
        continue;
      }
      put(T[o], T[o + 1], T[o + 2], T[o + 3], half, age / LIFE, Math.min(sv / 5, 1) * f * Math.sqrt(f));
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aWake.needsUpdate = true;
  }
}

/** White foam, broken up by noise: the V's two arms and the churned water right behind the stern. */
function createWakeMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xf4f6f6, roughness: 0.85, metalness: 0, transparent: true, depthWrite: false });
  patchMaterial(material, 'ship-wake', (shader) => {
    shader.uniforms.wakeTime = wakeUniforms.wakeTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aWake;\nvarying vec4 vWake;\nvarying vec2 vWakeAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWake = aWake;\nvWakeAt = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float wakeTime;
varying vec4 vWake;
varying vec2 vWakeAt;
float wakeHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float wakeNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( wakeHash( i ), wakeHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( wakeHash( i + vec2( 0.0, 1.0 ) ), wakeHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
	float u = abs( vWake.x );
	float age = vWake.y;
	// The arms of the V at the ribbon's edges; down its middle the churned wash from the propellers,
	// about her width astern and spreading slowly, white when fresh.
	float arms = smoothstep( 0.8, 0.93, u ) * ( 1.0 - smoothstep( 0.95, 1.0, u ) );
	float across = u * vWake.w / ( 4.2 + age * 9.0 );
	float wash = ( 1.0 - smoothstep( 0.4, 1.0, across ) ) * ( 1.0 - smoothstep( 0.0, 0.55, age ) );
	float n = wakeNoise( vWakeAt * 0.55 + vec2( wakeTime * 0.21, -wakeTime * 0.13 ) ) * 0.6 + wakeNoise( vWakeAt * 1.9 - vec2( wakeTime * 0.37 ) ) * 0.4;
	float streaks = wakeNoise( vec2( vWake.x * 7.0, vWakeAt.x * 0.08 + vWakeAt.y * 0.08 ) );
	float foam = arms * 0.5 * smoothstep( 0.36, 0.76, n ) + wash * ( 0.2 + 0.65 * smoothstep( 0.3, 0.75, n * 0.7 + streaks * 0.3 ) ) * ( 1.0 - 0.6 * age );
	diffuseColor.a *= clamp( foam * vWake.z, 0.0, 0.92 );
}`,
      );
  });
  return material;
}

/** Warm streaks on the water under her lit windows (additive, night only). */
function createGlowMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { glow: { value: 0 }, wakeTime: wakeUniforms.wakeTime },
    vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,
    fragmentShader: /* glsl */ `
uniform float glow;
uniform float wakeTime;
varying vec2 vUv;
float h( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
float n( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( h( i ), h( i + vec2( 1.0, 0.0 ) ), f.x ), mix( h( i + vec2( 0.0, 1.0 ) ), h( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
void main() {
	// v runs from the camera's side (0) to under the boat (1).
	float across = smoothstep( 0.0, 0.18, vUv.x ) * smoothstep( 1.0, 0.82, vUv.x );
	float along = smoothstep( 0.0, 0.75, vUv.y ) * smoothstep( 1.0, 0.86, vUv.y );
	float streak = n( vec2( vUv.x * 46.0, vUv.y * 5.0 - wakeTime * 0.6 ) );
	streak = streak * streak * ( 0.6 + 0.8 * n( vec2( vUv.x * 9.0 + wakeTime * 0.1, vUv.y * 22.0 + wakeTime * 0.9 ) ) );
	vec3 warm = vec3( 1.0, 0.7, 0.3 );
	gl_FragColor = vec4( warm * streak * across * along * glow * 0.42, 1.0 );
}`,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
  });
}
