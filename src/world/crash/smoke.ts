import { AddEquation, CustomBlending, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Vector4, type Camera } from 'three';
import { lampLightUniforms } from '../../render/lampLight';
import { cityLightUniforms } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import { snowfallUniforms } from '../snowfall';

/*
 * Smoke and fire from wrecked engines. Each smoking car is an emitter with a
 * fixed number of puffs whose whole life (where from, how far risen, how wide,
 * how faint) is worked out in the vertex shader from the clock, so a standing
 * wreck costs nothing on the CPU: two vectors of uniforms and one draw for all
 * of them. Lit by the sky by day, by the street lamps and its own fire at night.
 */
const EMITTERS = QUALITY.low ? 5 : 12;
const PUFFS = QUALITY.low ? 12 : 26;
/** Emitters farther than this aren't drawn. */
const RANGE = 420;

const VERTEX = /* glsl */ `
uniform float smokeTime;
uniform vec4 smokeAt[ ${EMITTERS} ]; // where it rises from, how thick (0 to 1)
uniform vec4 smokeHow[ ${EMITTERS} ]; // the car's velocity x, z; fire 0 to 1; how black the smoke is
uniform sampler2D lampMap;
uniform vec4 lampRect;
uniform float lampCityLights;
attribute vec2 corner;
attribute vec4 puff; // emitter, 0..1 along its puffs, two random numbers
varying vec2 vCorner;
varying vec4 vPuff; // age 0..1, fire, black, alpha
varying vec3 vGlow;
varying float vSeed;
void main() {
	int e = int( puff.x + 0.5 );
	vec4 at = smokeAt[ e ];
	vec4 how = smokeHow[ e ];
	bool flame = puff.y < 0.45 && how.z > puff.z * 0.6 + 0.02;
	float life = flame ? 0.55 + 0.4 * puff.w : 3.4 + puff.w * 1.6;
	float cycle = smokeTime / life + puff.y * 7.0 + puff.z;
	float t = fract( cycle );
	float age = t * life;
	// A new place in the pack each time round.
	float n = floor( cycle );
	vec2 r = fract( vec2( n * 0.754877 + puff.z, n * 0.569840 + puff.w ) ) - 0.5;
	vec3 p = at.xyz;
	p.xz += r * ( flame ? vec2( 0.95, 0.8 ) * ( 0.5 + 0.6 * how.z ) : vec2( 0.6 ) );
	// Trailing behind a car still moving.
	p.xz -= how.xy * min( 1.0, 7.0 / ( length( how.xy ) + 0.01 ) ) * age * exp( - age * 0.3 ) * ( flame ? 0.25 : 0.6 );
	float size;
	if ( flame ) {
		p.y += age * ( 1.1 + 0.9 * how.z ) + 0.05;
		size = mix( 0.42, 0.16, t ) * ( 0.55 + 0.7 * how.z );
		vPuff = vec4( t, 1.0, 0.0, smoothstep( 0.0, 0.12, t ) * ( 1.0 - t ) );
	} else {
		float thick = at.w;
		p.y += age * ( 0.75 + 0.5 * thick + how.z * 0.7 ) + how.z * 0.7;
		p.xz += vec2( 0.22, 0.55 ) * age * ( 0.5 + 0.35 * age ) + vec2( sin( cycle * 9.0 ), cos( cycle * 7.0 ) ) * 0.12 * age;
		size = mix( 0.22, 1.25, pow( t, 0.75 ) ) * ( 0.55 + 0.75 * thick );
		vPuff = vec4( t, 0.0, how.w, thick * 0.62 * smoothstep( 0.0, 0.1, t ) * pow( 1.0 - t, 1.4 ) );
	}
	vGlow = vec3( 0.0 );
	if ( lampCityLights > 0.0 ) {
		vec2 l = textureLod( lampMap, ( p.xz - lampRect.xy ) * lampRect.zw, 0.0 ).rg;
		vGlow = ( l.r * vec3( 1.0, 0.6, 0.28 ) + l.g * vec3( 1.0, 0.78, 0.54 ) ) * 0.9 * ( lampCityLights / 0.7 );
	}
	// The fire under it lights the smoke from below.
	vGlow += vec3( 1.0, 0.33, 0.07 ) * how.z * 1.1 * exp( - max( p.y - at.y, 0.0 ) * 0.9 );
	float dark = clamp( lampCityLights / 0.7, 0.0, 1.0 );
	// Flames look brighter by day only because the camera is stopped down: at night they'd burn out to white.
	if ( flame ) vGlow = vec3( mix( 5.0, 1.7, dark ) );
	vCorner = corner;
	vSeed = puff.w * 17.0 + n;
	vec4 mv = viewMatrix * vec4( p, 1.0 );
	float a = flame ? r.x * 0.6 : cycle * 0.4 * ( puff.z - 0.5 ) + puff.w * 6.28;
	vec2 c = mat2( cos( a ), sin( a ), - sin( a ), cos( a ) ) * ( flame ? corner * vec2( 0.75, 1.7 ) : corner );
	mv.xy += c * size;
	// Faint right in front of the eye.
	vPuff.w *= smoothstep( 0.6, 2.2, - mv.z );
	if ( puff.y == 0.0 ) {
		// The first of the pack is the firelight on the road round the car, wavering.
		float waver = 0.8 + 0.12 * sin( smokeTime * 11.0 + puff.z * 9.0 ) + 0.08 * sin( smokeTime * 23.0 );
		vPuff = vec4( 0.0, 2.0, 0.0, how.z * dark * waver );
		mv = viewMatrix * vec4( at.x + corner.x * 7.0, at.y - 0.76, at.z + corner.y * 7.0, 1.0 );
	}
	gl_Position = puff.y == 0.0 && vPuff.w < 0.01 ? vec4( 2.0, 2.0, 2.0, 1.0 ) : projectionMatrix * mv;
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 snowLight;
varying vec2 vCorner;
varying vec4 vPuff;
varying vec3 vGlow;
varying float vSeed;
float sHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
float sNoise( vec2 p ) { vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( sHash( i ), sHash( i + vec2( 1, 0 ) ), f.x ), mix( sHash( i + vec2( 0, 1 ) ), sHash( i + vec2( 1, 1 ) ), f.x ), f.y ); }
void main() {
	float d = length( vCorner );
	float n = sNoise( vCorner * 1.9 + vSeed * 3.7 ) * 0.65 + sNoise( vCorner * 4.7 + vSeed ) * 0.35;
	if ( vPuff.y > 1.5 ) {
		float l = max( 1.0 - d, 0.0 ) / ( 0.06 + d * d * 5.0 ) * 0.055 * vPuff.w;
		if ( l < 0.0005 ) discard;
		gl_FragColor = vec4( vec3( 1.0, 0.36, 0.08 ) * l, 0.0 );
		return;
	}
	if ( vPuff.y > 0.5 ) {
		// A tongue of flame: white-yellow at the root, orange, then red as it goes out.
		float w = d + ( n - 0.5 ) * 0.9;
		float a = ( 1.0 - smoothstep( 0.25, 0.85, w ) ) * vPuff.w;
		if ( a < 0.01 ) discard;
		float heat = clamp( ( 1.0 - w ) * 1.2 - vPuff.x * 0.7, 0.0, 1.0 );
		vec3 c = mix( vec3( 1.0, 0.09, 0.008 ), vec3( 1.0, 0.42, 0.07 ), heat );
		c = mix( c, vec3( 1.0, 0.75, 0.32 ), heat * heat );
		gl_FragColor = vec4( c * a * vGlow.x, a * 0.35 );
		return;
	}
	float a = ( 1.0 - smoothstep( 0.15, 1.0, d + ( n - 0.5 ) * 0.75 ) ) * vPuff.w;
	if ( a < 0.004 ) discard;
	vec3 albedo = mix( vec3( 0.72, 0.73, 0.74 ), vec3( 0.045, 0.043, 0.042 ), vPuff.z );
	// Lit from above.
	float up = 0.72 + 0.3 * vCorner.y * ( 1.0 - 0.5 * d ) + 0.2 * ( n - 0.5 );
	gl_FragColor = vec4( albedo * ( snowLight * up + vGlow ) * a, a );
}`;

export interface Emitter {
  x: number;
  y: number;
  z: number;
  /** 0 to 1: a wisp of steam to a thick column. */
  smoke: number;
  /** 0 to 1. */
  fire: number;
  /** 0 white steam to 1 black oil smoke. */
  black: number;
  vx: number;
  vz: number;
}

export class Smoke {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly at = Array.from({ length: EMITTERS }, () => new Vector4());
  private readonly how = Array.from({ length: EMITTERS }, () => new Vector4());
  private readonly dist = new Float32Array(EMITTERS);
  private readonly time = { value: 0 };
  private count = 0;

  constructor() {
    const g = new InstancedBufferGeometry();
    g.setAttribute('corner', new Float32BufferAttribute([-1, -1, 1, -1, 1, 1, -1, 1], 2));
    g.setAttribute('position', new Float32BufferAttribute(new Float32Array(12), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const puffs = new Float32Array(EMITTERS * PUFFS * 4);
    for (let i = 0; i < EMITTERS * PUFFS; i++) puffs.set([Math.floor(i / PUFFS), (i % PUFFS) / PUFFS, (i * 0.618034) % 1, (i * 0.754878) % 1], i * 4);
    g.setAttribute('puff', new InstancedBufferAttribute(puffs, 4));
    g.instanceCount = 0;
    const material = new ShaderMaterial({
      uniforms: {
        smokeTime: this.time,
        smokeAt: { value: this.at },
        smokeHow: { value: this.how },
        snowLight: snowfallUniforms.snowLight,
        lampMap: lampLightUniforms.lampMap,
        lampRect: lampLightUniforms.lampRect,
        lampCityLights: cityLightUniforms.cityLights,
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      // Premultiplied: smoke covers what's behind it, flames add to it.
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      fog: false,
    });
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.name = 'crash-smoke';
  }

  begin(dt: number): void {
    this.time.value = (this.time.value + dt) % 4000;
    this.count = 0;
  }

  /** Smoke rising from a car this frame; with too many, the farthest go without. */
  add(e: Emitter, camera: Camera): void {
    if (e.smoke < 0.02 && e.fire < 0.02) return;
    const d = Math.hypot(e.x - camera.position.x, e.y - camera.position.y, e.z - camera.position.z);
    if (d > RANGE) return;
    let k = this.count;
    if (k === EMITTERS) {
      k = 0;
      for (let i = 1; i < EMITTERS; i++) if (this.dist[i] > this.dist[k]) k = i;
      if (this.dist[k] < d) return;
    } else this.count++;
    this.dist[k] = d;
    this.at[k].set(e.x, e.y, e.z, Math.min(e.smoke, 1));
    this.how[k].set(e.vx, e.vz, e.fire, e.black);
  }

  finish(): void {
    this.mesh.visible = this.count > 0;
    this.mesh.geometry.instanceCount = this.count * PUFFS;
  }
}
