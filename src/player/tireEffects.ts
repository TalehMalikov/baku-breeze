import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DynamicDrawUsage,
  Group,
  Mesh,
  MultiplyBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Points,
  ShaderMaterial,
} from 'three';
import { cityLightUniforms } from '../render/patches';
import { QUALITY } from '../render/quality';
import { AXLES } from './carDynamics';
import type { Ground, Vehicle } from './vehicle';

/**
 * What the car's tires leave when they slide: rubber on the road, which fades over half a minute, and
 * a little smoke off the rear ones (not on phones). Both are fixed pools written round and round, so
 * driving allocates nothing, and neither is drawn when there is none.
 */
const MARKS = QUALITY.low ? 240 : 900; // pieces of rubber, all wheels together
const PIECE = 0.4; // m, the length of one
const WIDTH = 0.115; // m, half a mark's width
const LIFE = 32; // s
const PUFFS = QUALITY.low ? 0 : 72;
const PUFF_LIFE = 1.5; // s

const markMaterial = (): ShaderMaterial =>
  new ShaderMaterial({
    uniforms: { now: { value: 0 } },
    vertexShader: /* glsl */ `
attribute vec3 rubber; // when it was laid, how dark, and across (-1 to 1)
uniform float now;
varying float vDark;
varying float vAcross;
void main() {
	float age = clamp( ( now - rubber.x ) / ${LIFE.toFixed(1)}, 0.0, 1.0 );
	vDark = rubber.y * ( 1.0 - age * age );
	vAcross = rubber.z;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,
    fragmentShader: /* glsl */ `
varying float vDark;
varying float vAcross;
void main() {
	// Soft edges, and the lighter lines the tread's grooves leave.
	float a = vDark * ( 1.0 - smoothstep( 0.7, 1.0, abs( vAcross ) ) ) * ( 0.82 + 0.18 * cos( vAcross * 14.0 ) );
	gl_FragColor = vec4( vec3( 1.0 - 0.72 * clamp( a, 0.0, 1.0 ) ), 1.0 );
}`,
    blending: MultiplyBlending,
    premultipliedAlpha: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -6,
  });

const smokeMaterial = (): ShaderMaterial => {
  const m = new ShaderMaterial({
    uniforms: { cityLights: cityLightUniforms.cityLights, scale: { value: 500 } },
    vertexShader: /* glsl */ `
attribute vec2 puff; // size (m) and thickness
uniform float scale;
varying float vThick;
void main() {
	vec4 mv = modelViewMatrix * vec4( position, 1.0 );
	gl_Position = projectionMatrix * mv;
	// Nearer in depth than it is, so the road doesn't cut a puff off in a straight line.
	vec4 nearer = projectionMatrix * ( mv + vec4( 0.0, 0.0, min( puff.x * 0.8, - mv.z * 0.4 ), 0.0 ) );
	gl_Position.z = nearer.z / nearer.w * gl_Position.w;
	gl_PointSize = puff.y > 0.0 ? min( puff.x * scale / max( - mv.z, 0.5 ), 400.0 ) : 0.0;
	vThick = puff.y * smoothstep( 1.0, 5.0, - mv.z );
}`,
    fragmentShader: /* glsl */ `
uniform float cityLights;
varying float vThick;
void main() {
	vec2 p = gl_PointCoord * 2.0 - 1.0;
	float r = dot( p, p );
	if ( r >= 1.0 ) discard;
	float a = vThick * ( 1.0 - r ) * ( 1.0 - r );
	// Sunlit by day; by night only what the street lamps give it.
	vec3 light = mix( vec3( 0.62, 0.63, 0.65 ), vec3( 0.11, 0.095, 0.08 ), clamp( cityLights / 0.7, 0.0, 1.0 ) );
	gl_FragColor = vec4( light * a, a );
}`,
    transparent: true,
    depthWrite: false,
  });
  m.blending = CustomBlending;
  m.blendSrc = OneFactor;
  m.blendDst = OneMinusSrcAlphaFactor;
  return m;
};

export class TireEffects {
  readonly group = new Group();
  private readonly marks: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly smoke: Points<BufferGeometry, ShaderMaterial> | null = null;
  private time = 0;
  private next = 0;
  private lastMark = -Infinity;
  private nextPuff = 0;
  private lastPuff = -Infinity;
  private puffDue = 0;
  /** Per wheel: where its mark ends now (left and right edge), and whether one is being drawn. */
  private readonly ends = new Float32Array(4 * 6);
  private readonly drawing = new Uint8Array(4);
  private readonly puffs = new Float32Array(PUFFS * 5); // velocity x, y, z, age, thickness

  constructor(private readonly ground: Ground) {
    this.group.name = 'tire-effects';
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(MARKS * 12), 3).setUsage(DynamicDrawUsage));
    const rubber = new BufferAttribute(new Float32Array(MARKS * 12), 3).setUsage(DynamicDrawUsage);
    for (let i = 0; i < MARKS * 4; i++) rubber.setXYZ(i, -1e4, 0, i % 2 ? 1 : -1);
    g.setAttribute('rubber', rubber);
    const index = new Uint16Array(MARKS * 6);
    for (let i = 0; i < MARKS; i++) index.set([0, 1, 2, 2, 1, 3].map((k) => i * 4 + k), i * 6);
    g.setIndex(new BufferAttribute(index, 1));
    this.marks = new Mesh(g, markMaterial());
    this.marks.name = 'skid-marks';
    this.marks.frustumCulled = false;
    this.marks.visible = false;
    this.marks.renderOrder = 1;
    this.group.add(this.marks);
    if (PUFFS) {
      const s = new BufferGeometry();
      s.setAttribute('position', new BufferAttribute(new Float32Array(PUFFS * 3), 3).setUsage(DynamicDrawUsage));
      s.setAttribute('puff', new BufferAttribute(new Float32Array(PUFFS * 2), 2).setUsage(DynamicDrawUsage));
      this.smoke = new Points(s, smokeMaterial());
      this.smoke.name = 'tire-smoke';
      this.smoke.frustumCulled = false;
      this.smoke.visible = false;
      this.smoke.renderOrder = 3;
      this.group.add(this.smoke);
    }
  }

  /** Marks laid so far that are still on the road (for the record). */
  get count(): number {
    const a = this.marks.geometry.getAttribute('rubber');
    let n = 0;
    for (let i = 0; i < MARKS; i++) if (this.time - a.getX(i * 4) < LIFE) n++;
    return n;
  }

  /** `car`: the car being driven, or null. `pixels`: the screen's height over the view's (for the smoke's size). */
  update(dt: number, car: Vehicle | null, pixels: number): void {
    this.time += dt;
    const d = car?.car;
    if (car && d) for (let i = 0; i < 4; i++) this.wheel(car, i, i < 2 ? d.slipFront : d.slipRear);
    else this.drawing.fill(0);
    this.marks.visible = this.time - this.lastMark < LIFE;
    this.marks.material.uniforms.now.value = this.time;
    if (this.smoke) this.updateSmoke(this.smoke, dt, car, pixels);
  }

  private wheel(car: Vehicle, i: number, slip: number): void {
    if (slip < 0.22) {
      this.drawing[i] = 0;
      return;
    }
    const along = i < 2 ? AXLES.front : -AXLES.rear;
    const side = i % 2 ? AXLES.track / 2 : -AXLES.track / 2;
    const x = car.position.x + car.forwardX * along + car.rightX * side;
    const z = car.position.z + car.forwardZ * along + car.rightZ * side;
    const e = this.ends;
    const o = i * 6;
    const [mx, mz] = [(e[o] + e[o + 3]) / 2, (e[o + 2] + e[o + 5]) / 2];
    const dx = x - mx;
    const dz = z - mz;
    const d = Math.hypot(dx, dz);
    const on = this.drawing[i] === 1 && d < 6;
    if (on && d < PIECE) return;
    // Across the way the wheel goes (or, starting, the way the car goes).
    const [wx, wz] = on ? [dx / d, dz / d] : [car.vx, car.vz];
    const l = Math.hypot(wx, wz) || 1;
    const px = (-wz / l) * WIDTH;
    const pz = (wx / l) * WIDTH;
    const ax = x - px;
    const az = z - pz;
    const bx = x + px;
    const bz = z + pz;
    const ay = this.ground.heightAt(ax, az) + 0.018;
    const by = this.ground.heightAt(bx, bz) + 0.018;
    if (on) {
      const pos = this.marks.geometry.getAttribute('position') as BufferAttribute;
      const rub = this.marks.geometry.getAttribute('rubber') as BufferAttribute;
      const v = this.next * 4;
      const p = pos.array as Float32Array;
      for (let k = 0; k < 6; k++) p[v * 3 + k] = e[o + k];
      pos.setXYZ(v + 2, ax, ay, az);
      pos.setXYZ(v + 3, bx, by, bz);
      const dark = Math.min(1, 0.25 + slip * 0.75);
      for (let k = 0; k < 4; k++) {
        rub.setX(v + k, this.time);
        rub.setY(v + k, dark);
      }
      pos.addUpdateRange(v * 3, 12);
      rub.addUpdateRange(v * 3, 12);
      pos.needsUpdate = rub.needsUpdate = true;
      this.next = (this.next + 1) % MARKS;
      this.lastMark = this.time;
    }
    e[o] = ax;
    e[o + 1] = ay;
    e[o + 2] = az;
    e[o + 3] = bx;
    e[o + 4] = by;
    e[o + 5] = bz;
    this.drawing[i] = 1;
  }

  private updateSmoke(points: Points<BufferGeometry, ShaderMaterial>, dt: number, car: Vehicle | null, pixels: number): void {
    const pos = points.geometry.getAttribute('position') as BufferAttribute;
    const puff = points.geometry.getAttribute('puff') as BufferAttribute;
    const slip = car?.car ? car.car.slipRear : 0;
    if (car && slip > 0.5) {
      this.puffDue += dt * 34 * slip;
      while (this.puffDue >= 1) {
        this.puffDue--;
        const i = this.nextPuff;
        this.nextPuff = (i + 1) % PUFFS;
        const side = (i % 2 ? 0.5 : -0.5) * AXLES.track;
        const x = car.position.x - car.forwardX * AXLES.rear + car.rightX * side + (Math.random() - 0.5) * 0.3;
        const z = car.position.z - car.forwardZ * AXLES.rear + car.rightZ * side + (Math.random() - 0.5) * 0.3;
        pos.setXYZ(i, x, car.position.y + 0.15, z);
        const o = i * 5;
        this.puffs[o] = car.vx * 0.22 + (Math.random() - 0.5) * 1.2;
        this.puffs[o + 1] = 0.5 + Math.random() * 0.6;
        this.puffs[o + 2] = car.vz * 0.22 + (Math.random() - 0.5) * 1.2;
        this.puffs[o + 3] = 1e-4;
        this.puffs[o + 4] = 0.13 * slip * (0.7 + Math.random() * 0.6);
        this.lastPuff = this.time;
      }
    } else this.puffDue = 0;
    points.visible = this.time - this.lastPuff < PUFF_LIFE + 0.2;
    if (!points.visible) return;
    const slow = Math.exp(-1.8 * dt);
    for (let i = 0; i < PUFFS; i++) {
      const o = i * 5;
      if (this.puffs[o + 3] <= 0) continue;
      const t = (this.puffs[o + 3] += dt) / PUFF_LIFE;
      if (t >= 1) {
        this.puffs[o + 3] = 0;
        puff.setXY(i, 0, 0);
        continue;
      }
      pos.setXYZ(i, pos.getX(i) + this.puffs[o] * dt, pos.getY(i) + this.puffs[o + 1] * dt, pos.getZ(i) + this.puffs[o + 2] * dt);
      this.puffs[o] *= slow;
      this.puffs[o + 2] *= slow;
      puff.setXY(i, 0.5 + 2.3 * Math.sqrt(t), this.puffs[o + 4] * Math.min(1, t * 8) * (1 - t) ** 1.3);
    }
    pos.needsUpdate = puff.needsUpdate = true;
    points.material.uniforms.scale.value = pixels;
  }
}
