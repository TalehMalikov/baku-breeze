import {
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Camera,
  type Group,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cityLightUniforms, patchMaterial } from '../render/patches';
import { along, type Arm, type JunctionLayout } from './junctions';
import { carriageway } from './carriageway';
import { posts } from './posts';
import type { Terrain } from './terrain';

/**
 * Traffic lights at the signalled junctions and crossings: black poles (a mast
 * arm reaching over the lanes on wide approaches), three-lens heads with visors
 * and the green/red countdown display Baku's lights carry, and pedestrian heads
 * with the standing and walking figures. The lamps run on one clock shared with
 * the cars (traffic.ts), which stop at red.
 *
 * Every light is an instance; only those within REACH of the camera are drawn,
 * the set renewed as the camera moves. Three draw calls in all.
 */

/** The cycle, seconds: phase p is green from 30p for GREEN s, then amber for AMBER s, then red (2 s all red between). */
export const CYCLE = 60;
const GREEN = 25;
const AMBER = 3;
/** Pedestrians cross on the other phase's green: WALK s steady, then the green figure flashes until it ends. */
const WALK = 19;

/** 0 green, 1 amber, 2 red for traffic in `phase` at a cluster whose cycle is shifted by `offset` s. */
export function vehicleState(time: number, offset: number, phase: number): number {
  const k = (((time + offset - phase * 30) % CYCLE) + CYCLE) % CYCLE;
  return k < GREEN ? 0 : k < GREEN + AMBER ? 1 : 2;
}

/**
 * What the pedestrian heads show to people crossing the road of `phase` (the other phase's green):
 * 0 the walking figure, 1 the walking figure flashing, 2 the standing figure.
 */
export function walkState(time: number, offset: number, phase: number): number {
  const w = (((time + offset - phase * 30 - 30) % CYCLE) + CYCLE) % CYCLE;
  return w < WALK ? 0 : w <= GREEN ? 1 : 2;
}

const REACH = 320; // meters from the camera within which lights are drawn
const RENEW = 30; // meters the camera moves before the drawn set is renewed

const POLE_RADIUS = 0.075;
const HEAD_Y = 2.95; // a pole-top head's middle, meters above the pavement
const MAST_Y = 5.7; // a mast arm's height
const PED_Y = 2.15;
const KERB_SETBACK = 0.65; // meters behind the kerb a pole stands

/** One pole (or mast arm: a pole lying down). */
interface Pole {
  x: number;
  z: number;
  y: number;
  height: number;
  /** Horizontal: the direction it reaches (radians about Y), else NaN. */
  reach: number;
}

/** A lamp head: where, which way it faces (radians about Y: 0 faces +Z), its cluster's offset and its phase. */
interface Head {
  x: number;
  y: number;
  z: number;
  heading: number;
  offset: number;
  phase: number;
}

/* ---------------------------------------------------------------- models */

/** A part with a lens id (0 housing, 1 red, 2 amber, 3 green, 4 countdown, 5 standing figure, 6 walking figure). */
function lensPart(g: BufferGeometry, lens: number): BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  if (!geo.getAttribute('uv')) geo.setAttribute('uv', new Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 2), 2));
  geo.setAttribute('lens', new Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count).fill(lens), 1));
  return geo;
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts);
  if (!g) throw new Error('Could not merge traffic light parts');
  return g;
}

/** A vehicle head facing +Z, its middle at the origin: housing, three lenses under visors, the countdown below. */
function vehicleHead(): BufferGeometry {
  const parts: BufferGeometry[] = [lensPart(new BoxGeometry(0.34, 0.98, 0.2), 0)];
  [1, 2, 3].forEach((lens, i) => {
    const y = 0.3 - i * 0.3;
    parts.push(lensPart(new CircleGeometry(0.105, 14).translate(0, y, 0.102), lens));
    // Visor: half a tube over the top of the lens.
    const visor = new CylinderGeometry(0.125, 0.125, 0.2, 10, 1, true, -Math.PI / 2, Math.PI);
    visor.rotateX(-Math.PI / 2);
    visor.translate(0, y, 0.2);
    parts.push(lensPart(visor, 0));
  });
  // Countdown box below the head, its face showing two digits.
  parts.push(lensPart(new BoxGeometry(0.34, 0.26, 0.14).translate(0, -0.66, -0.02), 0));
  parts.push(lensPart(new PlaneGeometry(0.3, 0.22).translate(0, -0.66, 0.051), 4));
  return merged(parts);
}

/** A pedestrian head facing +Z: the red standing figure over the green walking one. */
function pedestrianHead(): BufferGeometry {
  return merged([
    lensPart(new BoxGeometry(0.3, 0.62, 0.17), 0),
    lensPart(new PlaneGeometry(0.24, 0.25).translate(0, 0.145, 0.086), 5),
    lensPart(new PlaneGeometry(0.24, 0.25).translate(0, -0.145, 0.086), 6),
    // A short hood over each.
    lensPart(new BoxGeometry(0.3, 0.02, 0.1).translate(0, 0.29, 0.13), 0),
    lensPart(new BoxGeometry(0.3, 0.02, 0.1).translate(0, 0.0, 0.13), 0),
  ]);
}

/* -------------------------------------------------------------- material */

const signalUniforms = { signalTime: { value: 0 } };

const LENS_GLSL = /* glsl */ `
float sgSeg( vec2 p, vec2 a, vec2 b ) {
	vec2 pa = p - a;
	vec2 ba = b - a;
	float h = clamp( dot( pa, ba ) / dot( ba, ba ), 0.0, 1.0 );
	return 1.0 - smoothstep( 0.08, 0.11, length( pa - ba * h ) );
}
// A seven-segment digit in a 0..1 box.
float sgDigit( vec2 p, float d ) {
	if ( p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 ) return 0.0;
	// Segments a..g lit for d: bits of a mask per digit.
	float masks[ 10 ] = float[ 10 ]( 63.0, 6.0, 91.0, 79.0, 102.0, 109.0, 125.0, 7.0, 127.0, 111.0 );
	float m = masks[ int( clamp( d, 0.0, 9.0 ) ) ];
	float o = 0.0;
	vec2 tl = vec2( 0.22, 0.9 ), tr = vec2( 0.78, 0.9 ), ml = vec2( 0.22, 0.5 ), mr = vec2( 0.78, 0.5 ), bl = vec2( 0.22, 0.1 ), br = vec2( 0.78, 0.1 );
	if ( mod( m, 2.0 ) >= 1.0 ) o = max( o, sgSeg( p, tl, tr ) );
	if ( mod( floor( m / 2.0 ), 2.0 ) >= 1.0 ) o = max( o, sgSeg( p, tr, mr ) );
	if ( mod( floor( m / 4.0 ), 2.0 ) >= 1.0 ) o = max( o, sgSeg( p, mr, br ) );
	if ( mod( floor( m / 8.0 ), 2.0 ) >= 1.0 ) o = max( o, sgSeg( p, bl, br ) );
	if ( mod( floor( m / 16.0 ), 2.0 ) >= 1.0 ) o = max( o, sgSeg( p, ml, bl ) );
	if ( mod( floor( m / 32.0 ), 2.0 ) >= 1.0 ) o = max( o, sgSeg( p, tl, ml ) );
	if ( mod( floor( m / 64.0 ), 2.0 ) >= 1.0 ) o = max( o, sgSeg( p, ml, mr ) );
	return o;
}
float sgCapsule( vec2 p, vec2 a, vec2 b, float r ) {
	vec2 pa = p - a;
	vec2 ba = b - a;
	float h = clamp( dot( pa, ba ) / dot( ba, ba ), 0.0, 1.0 );
	return 1.0 - smoothstep( r - 0.02, r + 0.02, length( pa - ba * h ) );
}
// The pedestrian figures, in a 0..1 box: standing (arms down) or walking (legs apart).
float sgFigure( vec2 p, bool walking ) {
	float o = 1.0 - smoothstep( 0.07, 0.09, length( p - vec2( 0.5, 0.84 ) ) );
	o = max( o, sgCapsule( p, vec2( 0.5, 0.68 ), vec2( 0.5, 0.42 ), 0.09 ) );
	if ( walking ) {
		o = max( o, sgCapsule( p, vec2( 0.5, 0.42 ), vec2( 0.34, 0.1 ), 0.055 ) );
		o = max( o, sgCapsule( p, vec2( 0.5, 0.42 ), vec2( 0.68, 0.12 ), 0.055 ) );
		o = max( o, sgCapsule( p, vec2( 0.5, 0.64 ), vec2( 0.33, 0.46 ), 0.045 ) );
		o = max( o, sgCapsule( p, vec2( 0.5, 0.64 ), vec2( 0.68, 0.48 ), 0.045 ) );
	} else {
		o = max( o, sgCapsule( p, vec2( 0.46, 0.42 ), vec2( 0.45, 0.1 ), 0.055 ) );
		o = max( o, sgCapsule( p, vec2( 0.54, 0.42 ), vec2( 0.55, 0.1 ), 0.055 ) );
		o = max( o, sgCapsule( p, vec2( 0.41, 0.64 ), vec2( 0.37, 0.4 ), 0.045 ) );
		o = max( o, sgCapsule( p, vec2( 0.59, 0.64 ), vec2( 0.63, 0.4 ), 0.045 ) );
	}
	return o;
}
`;

/**
 * Black painted metal; the lenses dark glass that lights in its color when on,
 * from the shared clock: `signal` per instance is its cluster's offset and phase.
 */
function signalMaterial(): MeshStandardMaterial {
  // Both sides: the visors are open half tubes.
  const material = new MeshStandardMaterial({ color: '#17181a', roughness: 0.55, metalness: 0.3, side: DoubleSide });
  patchMaterial(material, 'traffic-signal', (shader) => {
    shader.uniforms.signalTime = signalUniforms.signalTime;
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float lens;\nattribute vec2 signal;\nvarying float vLens;\nvarying vec2 vSignal;\nvarying vec2 vLensUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLens = lens;\nvSignal = signal;\nvLensUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform float signalTime;\nuniform float cityLights;\nvarying float vLens;\nvarying vec2 vSignal;\nvarying vec2 vLensUv;\n${LENS_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
vec3 sgGlow = vec3( 0.0 );
float sgGlass = 0.0;
if ( vLens > 0.5 ) {
	// Where this cluster's cycle is, for this head's phase: k seconds into its green.
	float k = mod( signalTime + vSignal.x - vSignal.y * 30.0, ${CYCLE.toFixed(1)} );
	float green = step( k, ${GREEN.toFixed(1)} );
	float amber = step( ${GREEN.toFixed(1)}, k ) * step( k, ${(GREEN + AMBER).toFixed(1)} );
	float red = 1.0 - green - amber;
	// Kept below white after tone mapping, so red stays red rather than going orange.
	vec3 cRed = vec3( 1.0, 0.025, 0.015 );
	vec3 cAmber = vec3( 1.0, 0.36, 0.02 );
	vec3 cGreen = vec3( 0.06, 1.0, 0.55 );
	sgGlass = 1.0;
	if ( vLens < 1.5 ) {
		sgGlow = cRed * red;
		diffuseColor.rgb = cRed * 0.035;
	} else if ( vLens < 2.5 ) {
		sgGlow = cAmber * amber;
		diffuseColor.rgb = cAmber * 0.03;
	} else if ( vLens < 3.5 ) {
		sgGlow = cGreen * green;
		diffuseColor.rgb = cGreen * 0.03;
	} else if ( vLens < 4.5 ) {
		// Seconds left: of green (green digits), or until green (red digits); dark on amber.
		float left = green > 0.5 ? ${GREEN.toFixed(1)} - k : ${CYCLE.toFixed(1)} - k;
		float n = clamp( ceil( left ), 0.0, 99.0 );
		vec2 p = vLensUv;
		// Two digits side by side, a gap between them.
		float lit = sgDigit( vec2( ( p.x - 0.1 ) / 0.38, ( p.y - 0.12 ) / 0.76 ), floor( n / 10.0 ) ) * step( 10.0, n )
			+ sgDigit( vec2( ( p.x - 0.52 ) / 0.38, ( p.y - 0.12 ) / 0.76 ), mod( n, 10.0 ) );
		sgGlow = ( green > 0.5 ? cGreen : cRed ) * min( lit, 1.0 ) * ( 1.0 - amber ) * 0.8;
		diffuseColor.rgb = vec3( 0.01 );
	} else {
		// Pedestrians: phase is the road they cross; they walk on the other phase's green.
		float w = mod( k - 30.0, ${CYCLE.toFixed(1)} );
		float walk = step( w, ${WALK.toFixed(1)} );
		float flash = step( ${WALK.toFixed(1)}, w ) * step( w, ${GREEN.toFixed(1)} ) * step( 0.5, fract( signalTime ) );
		bool walking = vLens > 5.5;
		float shape = sgFigure( vLensUv, walking );
		float on = walking ? max( walk, flash ) : 1.0 - step( w, ${GREEN.toFixed(1)} );
		sgGlow = ( walking ? cGreen : cRed ) * shape * on;
		diffuseColor.rgb = ( walking ? cGreen : cRed ) * 0.03 * shape + vec3( 0.006 );
	}
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif ( sgGlass > 0.5 ) roughnessFactor = 0.18;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif ( sgGlass > 0.5 ) metalnessFactor = 0.0;')
      .replace(
        '#include <emissivemap_fragment>',
        // LEDs read by day; after dark (exposure up) less is as bright.
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += sgGlow * mix( 2.2, 1.1, clamp( cityLights / 0.7, 0.0, 1.0 ) );',
      );
  });
  return material;
}

/* ------------------------------------------------------------- placement */

/** Point `t` meters out along an arm and `u` meters right of its line, with the arm's direction there. */
function armPoint(arm: Arm, t: number, u: number): { x: number; z: number; dx: number; dz: number } {
  const [x, z, dx, dz] = along(arm.pts, arm.cum, Math.min(Math.max(t, 0), arm.length));
  return { x: x - dz * u, z: z + dx * u, dx, dz };
}

const headingOf = (fx: number, fz: number): number => Math.atan2(fx, fz);

export class TrafficLights {
  readonly poles: Pole[] = [];
  readonly heads: Head[] = [];
  readonly peds: Head[] = [];
  private readonly poleMesh: InstancedMesh;
  private readonly headMesh: InstancedMesh;
  private readonly pedMesh: InstancedMesh;
  private readonly lastCamera = new Vector3(Infinity, 0, Infinity);
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly p = new Vector3();
  private readonly s = new Vector3();
  private readonly yAxis = new Vector3(0, 1, 0);

  constructor(layout: JunctionLayout, terrain: Terrain, group: Group) {
    this.place(layout, terrain);
    const material = signalMaterial();
    const pole = new CylinderGeometry(POLE_RADIUS * 0.85, POLE_RADIUS, 1, 8, 1, true).translate(0, 0.5, 0);
    pole.setAttribute('lens', new Float32BufferAttribute(new Float32Array(pole.getAttribute('position').count), 1));
    this.poleMesh = this.mesh(pole, material, this.poles.length, 'traffic-light-poles');
    this.headMesh = this.mesh(vehicleHead(), material, this.heads.length, 'traffic-light-heads');
    this.pedMesh = this.mesh(pedestrianHead(), material, this.peds.length, 'pedestrian-lights');
    group.add(this.poleMesh, this.headMesh, this.pedMesh);
  }

  private mesh(geometry: BufferGeometry, material: MeshStandardMaterial, total: number, name: string): InstancedMesh {
    const n = Math.max(total, 1);
    const mesh = new InstancedMesh(geometry, material, n);
    mesh.name = name;
    // Culled by distance here, not by three.js: the instances cover the whole city.
    mesh.frustumCulled = false;
    geometry.setAttribute('signal', new InstancedBufferAttribute(new Float32Array(n * 2), 2));
    mesh.count = 1; // drawn (and compiled) from the start; the real set comes with the first update
    return mesh;
  }

  /** Every pole and head, from the junction layout. */
  private place(layout: JunctionLayout, terrain: Terrain): void {
    const ground = (x: number, z: number) => terrain.heightAt(x, z);
    // Vehicle poles by cluster, for hanging the pedestrian heads on where they stand close.
    const near: { x: number; z: number; y: number }[] = [];
    const addPole = (x: number, z: number, height: number) => {
      const y = ground(x, z);
      this.poles.push({ x, z, y, height, reach: NaN });
      posts.post(x, z, POLE_RADIUS);
      return y;
    };

    for (const node of layout.nodes) {
      const cluster = node.cluster;
      if (!cluster.signalled) continue;
      for (const arm of node.arms) {
        if (!arm.entry || arm.stop < 0 || arm.lanesIn === 0) continue;
        // The incoming lanes: the left of the arm's line looking out (right of the drivers).
        const lo = arm.center - arm.half;
        const hi = arm.flow === -1 ? arm.center + arm.half : arm.center;
        const at = armPoint(arm, arm.stop - 0.6, lo - KERB_SETBACK);
        // (Off any other road that runs there; the mast reaches as much further.)
        const spot = carriageway.clear(at.x, at.z);
        if (!spot) continue;
        const further = (at.x - spot[0]) * -at.dz + (at.z - spot[1]) * at.dx;
        [at.x, at.z] = spot;
        const facing = headingOf(at.dx, at.dz);
        const wide = arm.lanesIn >= 3;
        const y = addPole(at.x, at.z, wide ? MAST_Y + 0.25 : HEAD_Y + 0.75);
        near.push({ x: at.x, z: at.z, y });
        this.heads.push({ x: at.x + at.dx * 0.2, y: y + HEAD_Y, z: at.z + at.dz * 0.2, heading: facing, offset: cluster.offset, phase: arm.phase });
        if (wide) {
          // A mast arm out over the lanes, a head hung over their middle.
          const span = (hi - lo) * 0.62 + KERB_SETBACK + Math.max(further, 0);
          const rx = -at.dz;
          const rz = at.dx;
          this.poles.push({ x: at.x, z: at.z, y: y + MAST_Y, height: span, reach: Math.atan2(rx, rz) });
          const hx = at.x + rx * (span - 0.25);
          const hz = at.z + rz * (span - 0.25);
          this.heads.push({ x: hx, y: y + MAST_Y - 0.62, z: hz, heading: facing, offset: cluster.offset, phase: arm.phase });
        }
      }
    }

    // Crossings with lights of their own: a pole each side, for the traffic coming each way.
    for (const c of layout.crossings) {
      if (!c.midBlock || !c.cluster) continue;
      const back = c.width + 1.6 - 0.6;
      const mx = c.x + c.nx * c.center;
      const mz = c.z + c.nz * c.center;
      const pole = (v: number, u: number, fx: number, fz: number) => {
        const spot = carriageway.clear(mx + c.dx * v + c.nx * u, mz + c.dz * v + c.nz * u);
        if (!spot) return;
        const [x, z] = spot;
        const y = addPole(x, z, HEAD_Y + 0.75);
        near.push({ x, z, y });
        this.heads.push({ x: x + fx * 0.2, y: y + HEAD_Y, z: z + fz * 0.2, heading: headingOf(fx, fz), offset: c.cluster!.offset, phase: 0 });
      };
      if (c.oneway >= 0) pole(-back, c.half + KERB_SETBACK, -c.dx, -c.dz);
      if (c.oneway <= 0) pole(back, -c.half - KERB_SETBACK, c.dx, c.dz);
    }

    // Pedestrian heads at both ends of each crossing at the lights, facing across.
    for (const c of layout.crossings) {
      if (!c.cluster || !c.kind) continue;
      const phase = c.midBlock ? 0 : Math.abs(c.dx * c.cluster.axisX + c.dz * c.cluster.axisZ) > Math.SQRT1_2 ? 0 : 1;
      const mx = c.x + c.nx * c.center;
      const mz = c.z + c.nz * c.center;
      for (const e of [1, -1]) {
        const u = e * (c.half + KERB_SETBACK);
        const v = c.width + 0.25;
        let x = mx + c.dx * v + c.nx * u;
        let z = mz + c.dz * v + c.nz * u;
        const fx = -e * c.nx;
        const fz = -e * c.nz;
        // On a vehicle light's pole if one stands close by, else on a short pole of its own.
        const host = near.find((p) => Math.hypot(p.x - x, p.z - z) < 2.6);
        let y: number;
        if (host) {
          x = host.x;
          z = host.z;
          y = host.y - 0.2; // below the vehicle head's countdown
        } else {
          const spot = carriageway.clear(x, z);
          if (!spot) continue;
          [x, z] = spot;
          y = addPole(x, z, PED_Y + 0.4);
        }
        this.peds.push({ x: x + fx * 0.17, y: y + PED_Y, z: z + fz * 0.17, heading: headingOf(fx, fz), offset: c.cluster.offset, phase });
      }
    }
  }

  /** Advances the lights' clock and renews the drawn set when the camera has moved. */
  update(time: number, camera: Camera): void {
    signalUniforms.signalTime.value = time % (CYCLE * 1000);
    const c = camera.position;
    if (Math.hypot(c.x - this.lastCamera.x, c.z - this.lastCamera.z) < RENEW) return;
    this.lastCamera.copy(c);
    this.fillPoles(c.x, c.z);
    this.fillHeads(this.headMesh, this.heads, c.x, c.z);
    this.fillHeads(this.pedMesh, this.peds, c.x, c.z);
  }

  private fillPoles(cx: number, cz: number): void {
    let n = 0;
    for (const p of this.poles) {
      if (Math.abs(p.x - cx) > REACH || Math.abs(p.z - cz) > REACH) continue;
      this.p.set(p.x, p.y, p.z);
      if (Number.isNaN(p.reach)) {
        this.q.identity();
      } else {
        // Lying down, pointing along `reach`: the cylinder's +Y turned onto that direction.
        this.s.set(Math.sin(p.reach), 0, Math.cos(p.reach));
        this.q.setFromUnitVectors(this.yAxis, this.s);
      }
      this.s.set(1, p.height, 1);
      this.m.compose(this.p, this.q, this.s);
      this.poleMesh.setMatrixAt(n++, this.m);
    }
    this.poleMesh.count = n;
    this.poleMesh.instanceMatrix.needsUpdate = true;
  }

  private fillHeads(mesh: InstancedMesh, heads: Head[], cx: number, cz: number): void {
    const signal = mesh.geometry.getAttribute('signal') as InstancedBufferAttribute;
    let n = 0;
    this.s.set(1, 1, 1);
    for (const h of heads) {
      if (Math.abs(h.x - cx) > REACH || Math.abs(h.z - cz) > REACH) continue;
      this.p.set(h.x, h.y, h.z);
      this.q.setFromAxisAngle(this.yAxis, h.heading);
      this.m.compose(this.p, this.q, this.s);
      mesh.setMatrixAt(n, this.m);
      signal.setXY(n, h.offset % CYCLE, h.phase);
      n++;
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    signal.needsUpdate = true;
  }
}
