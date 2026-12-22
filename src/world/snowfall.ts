import {
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Float32BufferAttribute,
  Mesh,
  NormalBlending,
  ShaderMaterial,
  type Camera,
  type PerspectiveCamera,
} from 'three';
import { lampLightUniforms } from '../render/lampLight';
import { cityLightUniforms } from '../render/patches';
import { QUALITY } from '../render/quality';
import { season } from '../render/season';
import { CAR_LAMPS, carLamps } from './carLamps';
import type { Terrain } from './terrain';

/*
 * Falling snow in winter: flakes in boxes that travel with the camera (each flake wraps round
 * inside its box as it falls), drifting on the khazri, the north wind (toward +z and a little
 * east, as the sea's waves run), each wobbling on its own. Two layers in one draw: small,
 * dense flakes close by and a sparser veil of bigger, fainter ones farther out, both fading with
 * distance so the far city disappears into the haze behind them (lighting.ts thickens it).
 * Lit by the overcast sky by day and after dark by the street lamps' baked light map, so the
 * flakes glow warm in the sodium pools, and by the nearest cars' lamps (carLamps.ts): white-warm
 * in the headlight beams, faint red just behind the tail lights, as in photos of Baku's traffic in
 * a snowfall at night (dimly by day, when the cars drive on dipped lights). Phones get fewer flakes.
 */
const NEAR = { count: QUALITY.low ? 2600 : 9000, box: [18, 14, 18] };
const FAR = { count: QUALITY.low ? 2400 : 9000, box: [90, 44, 90] };
/** Flake radius in meters (wet flakes clumped together, up to two centimetres; drawn a little blurred, as a camera sees them). */
const SIZE: [number, number] = [0.008, 0.02];
const FALL = 1.15; // m/s, as snowflakes fall in still air
const WIND = [0.55, 1.6]; // m/s toward +x, +z: the khazri from the north-northwest

const VERTEX = /* glsl */ `
uniform float snowTime;
uniform float snowAmount;
uniform float snowPixel; // meters per pixel at 1 m, for a minimum on-screen size
uniform float snowGround; // ground height under the camera
uniform vec3 snowNearBox;
uniform vec3 snowFarBox;
uniform vec2 snowWind;
uniform sampler2D lampMap;
uniform vec4 lampRect;
uniform float lampCityLights;
uniform vec4 carLampPos[ ${CAR_LAMPS} ]; // a car's middle at lamp height, half its length
uniform vec4 carLampDir[ ${CAR_LAMPS} ]; // forward x, z; 1 for a car (0: no more)
attribute vec4 seed;
attribute vec2 corner;
varying vec2 vCorner;
varying float vAlpha;
varying vec3 vLamp;
void main() {
	vAlpha = 0.0;
	vLamp = vec3( 0.0 );
	vCorner = corner;
	// The season eases the snowfall in and out by showing a share of the flakes.
	if ( fract( seed.w * 13.17 ) >= snowAmount ) { gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); return; }
	bool near = seed.w < 0.5;
	vec3 box = near ? snowNearBox : snowFarBox;
	float k = fract( seed.w * 7.31 );
	float t = snowTime;
	vec3 p = seed.xyz * box;
	p.y -= t * ${FALL.toFixed(2)} * ( 0.75 + 0.5 * k );
	// Gusts and each flake's own flutter.
	float gust = 1.0 + 0.45 * sin( t * 0.21 + seed.x * 2.0 ) + 0.25 * sin( t * 0.53 + seed.z * 3.0 );
	p.xz += snowWind * t * gust * ( 0.8 + 0.4 * k );
	p.x += sin( t * ( 0.9 + k ) + seed.w * 61.0 ) * 0.35;
	p.z += cos( t * ( 0.7 + k * 0.8 ) + seed.w * 37.0 ) * 0.35;
	p.y += sin( t * 1.7 + seed.w * 23.0 ) * 0.08;
	// Wrapped into the box round the camera.
	vec3 q = mod( p - cameraPosition + box * 0.5, box ) - box * 0.5;
	vec3 w = cameraPosition + q;
	vec4 mv = viewMatrix * vec4( w, 1.0 );
	float dist = - mv.z;
	if ( dist < 0.25 ) { gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); return; }
	float r = mix( ${SIZE[0].toFixed(4)}, ${SIZE[1].toFixed(4)}, k * k ) * ( near ? 1.0 : 1.5 );
	// At least about a pixel across, fainter for it, so the far veil doesn't shimmer.
	float minR = dist * snowPixel * 0.9;
	float drawn = max( r, minR );
	vAlpha = ( r * r ) / ( drawn * drawn );
	// Faded at the box's edges (no popping as flakes wrap), right in front of the eye, and far off.
	vec3 e = abs( q ) / ( box * 0.5 );
	vAlpha *= 1.0 - smoothstep( 0.7, 1.0, max( max( e.x, e.z ), e.y ) );
	vAlpha *= smoothstep( 0.25, 1.2, dist );
	vAlpha *= near ? 1.0 : 0.75 * ( 1.0 - smoothstep( 25.0, 44.0, dist ) );
	// The street lamps' light where the flake is, if it's down among them.
	if ( lampCityLights > 0.0 ) {
		vec2 l = textureLod( lampMap, ( w.xz - lampRect.xy ) * lampRect.zw, 0.0 ).rg;
		float h = w.y - snowGround;
		l *= vec2( exp( - max( h - 4.0, 0.0 ) / 2.5 ), exp( - max( h - 8.0, 0.0 ) / 4.0 ) );
		vLamp = ( l.r * vec3( 1.0, 0.6, 0.28 ) + l.g * vec3( 1.0, 0.78, 0.54 ) ) * 1.9 * ( lampCityLights / 0.7 );
	}
	// The nearest cars' lamps: a pair of dipped beams from the nose, spreading and sloping a little
	// down, falling off with the square of the distance; a faint red glow just behind the tail.
	vec3 cars = vec3( 0.0 );
	for ( int i = 0; i < ${CAR_LAMPS}; i++ ) {
		vec4 cd = carLampDir[ i ];
		if ( cd.z < 0.5 || vAlpha < 0.002 ) break;
		vec4 cp = carLampPos[ i ];
		vec3 d = w - cp.xyz;
		float ahead = dot( d.xz, cd.xy ) - cp.w; // meters ahead of the nose (negative: behind it)
		float side = abs( d.x * cd.y - d.z * cd.x ); // meters off the car's line
		if ( ahead > 0.0 ) {
			float spread = 0.75 + ahead * 0.2;
			float beam = ( 1.0 - smoothstep( spread * 0.45, spread, side ) ) * ( 1.0 - smoothstep( 0.25 + ahead * 0.07, 0.5 + ahead * 0.12, abs( d.y + ahead * 0.025 ) ) );
			cars += vec3( 1.0, 0.9, 0.74 ) * beam * 90.0 / ( 4.0 + ahead * ahead );
		} else {
			float back = - ahead - 2.0 * cp.w; // meters behind the tail
			if ( back > - 0.3 ) cars += vec3( 1.0, 0.05, 0.03 ) * ( 1.0 - smoothstep( 0.5, 1.3, side ) ) * ( 1.0 - smoothstep( 0.2, 1.0, abs( d.y ) ) ) * 4.0 / ( 1.0 + back * back * 1.2 );
		}
	}
	// Bright at night; by day (dipped lights in the overcast) barely there.
	vLamp += cars * mix( 0.08, 1.0, clamp( lampCityLights / 0.7, 0.0, 1.0 ) );
	// Falling: drawn longer than wide, the streak it makes in a frame.
	mv.xy += corner * drawn * vec2( 1.0, 1.5 );
	gl_Position = projectionMatrix * mv;
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 snowLight;
varying vec2 vCorner;
varying float vAlpha;
varying vec3 vLamp;
void main() {
	float d = length( vCorner );
	float a = ( 1.0 - smoothstep( 0.25, 1.0, d ) ) * vAlpha;
	if ( a < 0.004 ) discard;
	gl_FragColor = vec4( snowLight + vLamp, a );
}`;

export const snowfallUniforms = {
  snowTime: { value: 0 },
  snowAmount: { value: 0 },
  snowPixel: { value: 0.001 },
  snowGround: { value: 0 },
  snowNearBox: { value: NEAR.box },
  snowFarBox: { value: FAR.box },
  snowWind: { value: WIND },
  /** The flakes' color by the sky's light (linear, before exposure); lighting.ts sets it. */
  snowLight: { value: new Color(0.5, 0.5, 0.5) },
};

/** The falling snow (one draw), hidden in summer. */
export class Snowfall {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private time = 0;

  constructor() {
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('corner', new Float32BufferAttribute([-1, -1, 1, -1, 1, 1, -1, 1], 2));
    // Three.js wants a position attribute to count vertices by.
    geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(12), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const count = NEAR.count + FAR.count;
    const seeds = new Float32Array(count * 4);
    let s = 7;
    const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < count; i++) {
      seeds[i * 4] = rnd();
      seeds[i * 4 + 1] = rnd();
      seeds[i * 4 + 2] = rnd();
      // Below 0.5 the near layer, above it the far one.
      seeds[i * 4 + 3] = i < NEAR.count ? rnd() * 0.4999 : 0.5 + rnd() * 0.4999;
    }
    geometry.setAttribute('seed', new InstancedBufferAttribute(seeds, 4));
    geometry.instanceCount = count;
    const material = new ShaderMaterial({
      uniforms: {
        ...snowfallUniforms,
        lampMap: lampLightUniforms.lampMap,
        lampRect: lampLightUniforms.lampRect,
        lampCityLights: cityLightUniforms.cityLights,
        carLampPos: { value: carLamps.pos },
        carLampDir: { value: carLamps.dir },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      fog: false,
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.name = 'snowfall';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    season.listen((_s, blend) => {
      snowfallUniforms.snowAmount.value = blend;
      this.mesh.visible = blend > 0;
      carLamps.active = blend > 0;
    });
  }

  update(dt: number, camera: Camera, terrain: Terrain): void {
    if (!this.mesh.visible) return;
    // Wrapped now and then, so float precision holds (a jump nobody sees in a snowstorm).
    this.time = (this.time + dt) % 3000;
    snowfallUniforms.snowTime.value = this.time;
    snowfallUniforms.snowGround.value = terrain.heightAt(camera.position.x, camera.position.z);
    const cam = camera as PerspectiveCamera;
    const h = (window.innerHeight || 1) * (cam.zoom ?? 1);
    snowfallUniforms.snowPixel.value = (2 * Math.tan(((cam.fov ?? 60) * Math.PI) / 360)) / h;
  }
}
