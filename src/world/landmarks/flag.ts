import {
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  FloatType,
  LOD,
  Mesh,
  MeshPhysicalMaterial,
  NearestFilter,
  RGBAFormat,
  ShaderChunk,
  Sphere,
  Vector3,
} from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { FlagCloth, type FlagClothOptions } from './flagCloth';

export const FLAG_LENGTH = 72; // meters (the flag raised in 2024 measured 36 x 72 m)
export const FLAG_HEIGHT = 36;
const COLUMNS = 49; // cloth particles along the length, 1.5 m apart
const SETTLE = 4; // seconds the cloth runs before it is first drawn
const PAUSE_AFTER = 1000; // ms without being drawn before the cloth stops moving
/** Mesh detail by distance: grid cells along the length, and from how far away. */
const LEVELS: [number, number][] = [
  [192, 0],
  [96, 550],
  [48, 1700],
];

/** Animation time for the flag's finest ripples, seconds. */
const flagUniforms = { flagTime: { value: 0 } };
let active: FlagMotion | null = null;

/** Advances the flag: the cloth simulation (in a worker when possible) and its ripples. */
export function updateFlag(seconds: number): void {
  flagUniforms.flagTime.value = seconds;
  active?.update(seconds);
}

/**
 * The State Flag, 72 x 36 m, on its halyard. `origin` is the pole's axis
 * level with the top of the flag; the cloth streams out along `heading`.
 * `floods` are the floodlights that light it from below at night.
 */
export function createFlag(origin: Vector3, heading: [number, number], poleRadius: number, poleTaper: number, floods: Vector3[]): LOD {
  const motion = new FlagMotion({ length: FLAG_LENGTH, height: FLAG_HEIGHT, columns: COLUMNS, heading, poleRadius, poleTaper, gap: 0.35 });
  active = motion;
  const material = flagMaterial(motion, floods.map((f) => f.clone().sub(origin)));
  const lod = new LOD();
  lod.name = 'state-flag';
  lod.position.copy(origin);
  // The cloth stays within this ball whatever the wind does (the shader moves the vertices).
  const bounds = new Sphere(new Vector3(heading[0] * 34, -24, heading[1] * 34), 60);
  for (const [cells, distance] of LEVELS) {
    const mesh = new Mesh(gridGeometry(cells, cells / 2, bounds), material);
    mesh.name = `state-flag-${cells}`;
    mesh.onBeforeRender = () => (motion.lastSeen = performance.now());
    lod.addLevel(mesh, distance);
  }
  return lod;
}

/**
 * Keeps the cloth moving and its particles in a float texture for the shader.
 * The simulation runs in a worker; if workers aren't available it runs here.
 * It pauses while the flag is out of sight.
 */
class FlagMotion {
  readonly texture: DataTexture;
  readonly nu: number;
  readonly nv: number;
  lastSeen = -Infinity;
  private readonly cloth: FlagCloth;
  private worker: Worker | null = null;
  private spare: Float32Array | null;
  private busy = false;
  private pending = 0;
  private last = -1;

  constructor(options: FlagClothOptions) {
    this.cloth = new FlagCloth(options);
    this.nu = this.cloth.nu;
    this.nv = this.cloth.nv;
    const data = new Float32Array(this.cloth.out);
    this.texture = new DataTexture(data, this.nu, this.nv, RGBAFormat, FloatType);
    this.texture.minFilter = this.texture.magFilter = NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    this.spare = new Float32Array(data.length);
    try {
      this.worker = new Worker(new URL('./flagWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<{ buffer: Float32Array }>) => this.receive(e.data.buffer);
      this.worker.onerror = () => this.runHere();
      this.worker.postMessage({ init: options, settle: SETTLE });
    } catch {
      this.runHere();
    }
  }

  update(seconds: number): void {
    const dt = this.last < 0 ? 0 : Math.min(Math.max(seconds - this.last, 0), 0.1);
    this.last = seconds;
    if (performance.now() - this.lastSeen > PAUSE_AFTER) return;
    if (!this.worker) {
      this.cloth.update(dt);
      this.upload(this.cloth.out);
      return;
    }
    this.pending += dt;
    if (this.busy || !this.spare) return;
    const buffer = this.spare;
    this.spare = null;
    this.busy = true;
    this.worker.postMessage({ dt: Math.min(this.pending, 0.1), buffer }, [buffer.buffer]);
    this.pending = 0;
  }

  private receive(buffer: Float32Array): void {
    this.upload(buffer);
    this.spare = buffer;
    this.busy = false;
  }

  private upload(state: Float32Array): void {
    (this.texture.image.data as Float32Array).set(state);
    this.texture.needsUpdate = true;
  }

  /** No worker: simulate on the main thread instead. */
  private runHere(): void {
    this.worker?.terminate();
    this.worker = null;
    this.cloth.settle(SETTLE);
    this.upload(this.cloth.out);
  }
}

/** A grid over the cloth: position holds (u, v) from the hoist's foot; the shader places it. */
function gridGeometry(nu: number, nv: number, bounds: Sphere): BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) pos.push(i / nu, j / nv, 0);
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      index.push(a, a + 1, a + nu + 2, a, a + nu + 2, a + nu + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.boundingSphere = bounds.clone();
  return g;
}

const glslColor = (hex: number, scale = DYE) => {
  const c = new Color(hex).multiplyScalar(scale);
  return `vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} )`;
};
const f = (x: number) => x.toFixed(4);
/** The official colors as dyed cloth reflects them: a little less light than the printed swatches, so in full sun they stay deep and vivid instead of washing out. */
const DYE = 0.6;

/**
 * The flag's cloth. Its shape comes from the simulation: a smooth (Catmull-Rom)
 * surface through the particles, with its normals from the surface's slopes,
 * plus small ripples riding the big waves up close. The flag of Azerbaijan is
 * drawn in the fragment shader to the official construction sheet: three
 * equal bands in #00B5E2, #EF3340 and #509E2F, and the white crescent and
 * eight-pointed star centered in the red band. Polyester has a soft sheen, the
 * sun glows through it from behind, the hollows of folds see less sky, and at
 * night floodlights at the foot of the pole light it from below.
 */
function flagMaterial(motion: FlagMotion, floods: Vector3[]): MeshPhysicalMaterial {
  const material = new MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.58,
    metalness: 0,
    side: DoubleSide,
    sheen: 0.6,
    sheenRoughness: 0.5,
    sheenColor: new Color(0.3, 0.3, 0.3),
    specularIntensity: 0.4,
  });
  const flood = floods.map((p) => `vec3( ${f(p.x)}, ${f(p.y)}, ${f(p.z)} )`);
  // The cloth's surface, shared by both shaders: the vertex shader places the mesh with it, and
  // the fragment shader takes the normal from it at every pixel, so the shading is as smooth
  // as the cloth whatever the mesh's resolution.
  const surface = /* glsl */ `
uniform highp sampler2D flagState;
uniform float flagTime;
#define FLAG_NU ${motion.nu}
#define FLAG_NV ${motion.nv}
vec4 flagTexel( int i, int j ) {
	return texelFetch( flagState, ivec2( clamp( i, 0, FLAG_NU - 1 ), clamp( j, 0, FLAG_NV - 1 ) ), 0 );
}
// Catmull-Rom weights and their slopes.
void flagSpline( float t, out vec4 w, out vec4 dw ) {
	float t2 = t * t;
	float t3 = t2 * t;
	w = vec4( -0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1.0, -1.5 * t3 + 2.0 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2 );
	dw = vec4( -1.5 * t2 + 2.0 * t - 0.5, 4.5 * t2 - 5.0 * t, -4.5 * t2 + 4.0 * t + 0.5, 1.5 * t2 - t );
}
// One row of particles blended along the length: position and fold depth, and the slope along the length.
vec4 flagRow( int i, int j, vec4 w, vec4 dw, out vec3 slope ) {
	vec4 a = flagTexel( i - 1, j );
	vec4 b = flagTexel( i, j );
	vec4 c = flagTexel( i + 1, j );
	vec4 d = flagTexel( i + 2, j );
	slope = a.xyz * dw.x + b.xyz * dw.y + c.xyz * dw.z + d.xyz * dw.w;
	return a * w.x + b * w.y + c * w.z + d * w.w;
}
// The cloth at (u, v) from the hoist's foot: position (xyz) and fold depth (w), and unit
// directions along the length and up the cloth.
vec4 flagSurface( vec2 uv, out vec3 tu, out vec3 tv ) {
	vec2 g = uv * vec2( float( FLAG_NU - 1 ), float( FLAG_NV - 1 ) );
	ivec2 c = ivec2( clamp( floor( g ), vec2( 0.0 ), vec2( float( FLAG_NU - 2 ), float( FLAG_NV - 2 ) ) ) );
	vec2 f = g - vec2( c );
	vec4 wu, dwu, wv, dwv;
	flagSpline( f.x, wu, dwu );
	flagSpline( f.y, wv, dwv );
	vec3 s0, s1, s2, s3;
	vec4 r0 = flagRow( c.x, c.y - 1, wu, dwu, s0 );
	vec4 r1 = flagRow( c.x, c.y, wu, dwu, s1 );
	vec4 r2 = flagRow( c.x, c.y + 1, wu, dwu, s2 );
	vec4 r3 = flagRow( c.x, c.y + 2, wu, dwu, s3 );
	vec3 pu = s0 * wv.x + s1 * wv.y + s2 * wv.z + s3 * wv.w;
	vec3 pv = r0.xyz * dwv.x + r1.xyz * dwv.y + r2.xyz * dwv.z + r3.xyz * dwv.w;
	float lu = length( pu );
	float lv = length( pv );
	tu = lu > 1e-5 ? pu / lu : vec3( 1.0, 0.0, 0.0 );
	tv = lv > 1e-5 ? pv / lv : vec3( 0.0, 1.0, 0.0 );
	return r0 * wv.x + r1 * wv.y + r2 * wv.z + r3 * wv.w;
}
vec3 flagNormal( vec3 tu, vec3 tv ) {
	vec3 n = cross( tu, tv );
	float l = length( n );
	return l > 1e-5 ? n / l : vec3( 0.0, 0.0, 1.0 );
}
// Ripples riding on the big waves, up close only: three trains running out from the hoist a
// little askew at 3 to 4 m/s, in patches, growing toward the slack fly end. Returns the
// height off the cloth and its slope per meter along and up.
float flagRipples( vec2 uv, float detail, out vec2 slope ) {
	vec2 m = uv * vec2( ${f(FLAG_LENGTH)}, ${f(FLAG_HEIGHT)} );
	float t = flagTime;
	float p1 = 0.92 * m.x + 0.31 * m.y - 3.4 * t;
	float p2 = 1.45 * m.x - 0.52 * m.y - 5.1 * t + 1.9;
	float p3 = 0.61 * m.x + 0.83 * m.y - 2.6 * t + 4.2;
	float patches = 0.62 + 0.38 * sin( 0.13 * m.x + 0.21 * m.y - 0.9 * t );
	float amp = detail * patches * ( 0.05 + 0.3 * uv.x * uv.x );
	slope = amp * ( 0.5 * cos( p1 ) * vec2( 0.92, 0.31 ) + 0.28 * cos( p2 ) * vec2( 1.45, -0.52 ) + 0.32 * cos( p3 ) * vec2( 0.61, 0.83 ) );
	return amp * ( 0.5 * sin( p1 ) + 0.28 * sin( p2 ) + 0.32 * sin( p3 ) );
}
varying vec2 vFlagUv;
varying vec3 vFlagLocal;
varying float vFlagDetail;`;
  patchMaterial(material, 'state-flag-cloth', (shader) => {
    shader.uniforms.flagState = { value: motion.texture };
    shader.uniforms.flagTime = flagUniforms.flagTime;
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${surface}`)
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `vec3 flagTu, flagTv;
	vec4 flagP = flagSurface( position.xy, flagTu, flagTv );
	vec3 flagN = flagNormal( flagTu, flagTv );
	vFlagDetail = 1.0 - smoothstep( 300.0, 1100.0, distance( ( modelMatrix * vec4( flagP.xyz, 1.0 ) ).xyz, cameraPosition ) );
	vec2 flagRippleSlope;
	flagP.xyz += flagN * flagRipples( position.xy, vFlagDetail, flagRippleSlope );
	vec3 objectNormal = normalize( flagN - flagTu * flagRippleSlope.x - flagTv * flagRippleSlope.y );
	vFlagUv = position.xy;
	vFlagLocal = flagP.xyz;
#ifdef USE_TANGENT
	vec3 objectTangent = vec3( tangent.xyz );
#endif`,
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = flagP.xyz;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
${surface}
uniform float cityLights;
// The flag in units of its height, from its center (x across -1..1, y -0.5..0.5), after
// the construction sheet: the crescent is a white disc of radius 0.15 centered 0.05 toward
// the hoist, less a disc of 0.125 centered 0.0167 toward the hoist; the star's points
// reach 0.0833 from its center, 0.1167 toward the fly, and its inner corners 0.0417.
vec3 flagColor( vec2 uv ) {
	float aaBand = fwidth( uv.y ) * 0.75 + 1e-5;
	vec3 c = mix( ${glslColor(0x509e2f)}, ${glslColor(0xef3340)}, smoothstep( 1.0 / 3.0 - aaBand, 1.0 / 3.0 + aaBand, uv.y ) );
	c = mix( c, ${glslColor(0x00b5e2)}, smoothstep( 2.0 / 3.0 - aaBand, 2.0 / 3.0 + aaBand, uv.y ) );
	vec2 p = vec2( ( uv.x - 0.5 ) * 2.0, uv.y - 0.5 );
	float aa = max( fwidth( p.x ), fwidth( p.y ) ) * 0.75 + 1e-5;
	float outer = smoothstep( 0.15 + aa, 0.15 - aa, length( p - vec2( -0.05, 0.0 ) ) );
	float inner = smoothstep( 0.125 - aa, 0.125 + aa, length( p - vec2( -0.016667, 0.0 ) ) );
	vec2 q = p - vec2( 0.116667, 0.0 );
	float r = length( q );
	// Fold the angle into one half point: from a tip (angle 0) to the next inner corner (pi / 8).
	float a = r > 1e-6 ? atan( q.y, q.x ) : 0.0;
	a = mod( a, PI / 4.0 );
	a = min( a, PI / 4.0 - a );
	vec2 g = r * vec2( cos( a ), sin( a ) );
	vec2 tip = vec2( 0.083333, 0.0 );
	vec2 corner = 0.041667 * vec2( cos( PI / 8.0 ), sin( PI / 8.0 ) );
	vec2 e = corner - tip;
	float side = dot( g - tip, normalize( vec2( e.y, -e.x ) ) );
	float star = smoothstep( aa, -aa, side );
	c = mix( c, vec3( ${f(0.86 * DYE + 0.25)} ), max( outer * inner, star ) );
	// The hoist's heading: a strip of white canvas along the pole, carrying the halyard's toggles.
	c = mix( vec3( 0.62, 0.62, 0.59 ), c, smoothstep( 0.0105, 0.0125, uv.x ) );
	return c;
}
// Fine creases as a slope (per meter along and up the cloth): tension creases fanning out from
// the top and bottom of the hoist, where the halyard holds the cloth. They fade out before
// they get finer than a few pixels.
vec2 flagCreases( vec2 m, float px ) {
	vec2 slope = vec2( 0.0 );
	for ( int k = 0; k < 2; k++ ) {
		vec2 q = m - ( k == 0 ? vec2( -2.5, ${f(FLAG_HEIGHT + 1.5)} ) : vec2( -2.5, -1.5 ) );
		float d = length( q );
		float ang = atan( q.y, q.x );
		float n = 46.0;
		float ph = ang * n + 2.2 * sin( ang * 9.0 + d * 0.21 ) + float( k ) * 1.3;
		float amp = 0.07 * exp( -d / 13.0 ) * smoothstep( 1.5, 4.0, d );
		float spacing = 6.2832 * d / n;
		amp *= smoothstep( 3.0 * px, 6.0 * px, spacing );
		// Slope of amp * sin( ph ): the angle changes across the fan at (-q.y, q.x) / d^2.
		slope += amp * cos( ph ) * ( n + 2.2 * 9.0 * cos( ang * 9.0 + d * 0.21 ) ) * vec2( -q.y, q.x ) / ( d * d );
	}
	return slope;
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	diffuseColor.rgb = flagColor( vFlagUv );
	float flagAO = 1.0;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
	{
		// The normal from the cloth's surface at this pixel, with the ripples and creases on it.
		// The flag is never rotated, so its object space turns into view space like the world does.
		vec3 tu, tv;
		vec4 cloth = flagSurface( vFlagUv, tu, tv );
		vec3 n = flagNormal( tu, tv );
		vec2 slope;
		flagRipples( vFlagUv, vFlagDetail, slope );
		if ( vFlagDetail > 0.0 ) {
			vec2 m = vFlagUv * vec2( ${f(FLAG_LENGTH)}, ${f(FLAG_HEIGHT)} );
			slope += flagCreases( m, max( length( fwidth( m ) ), 1e-4 ) ) * vFlagDetail;
		}
		n = normalize( n - tu * slope.x - tv * slope.y );
		normal = normalize( mat3( viewMatrix ) * n ) * faceDirection;
		// Hollows of the folds, on whichever side faces the camera, see less of the sky.
		float hollow = cloth.w * faceDirection;
		flagAO = 1.0 - 0.5 * smoothstep( 0.0, 0.16, hollow );
	}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( cityLights > 0.0 ) {
		// Floodlights at the foot of the pole, on both sides of the flag; the cloth lets some through.
		vec3 flagNormalW = inverseTransformDirection( normal, viewMatrix );
		float flagLit = 0.0;
		${flood
          .map(
            (p) => `{
			float d = dot( flagNormalW, normalize( ${p} - vFlagLocal ) );
			flagLit += max( d, 0.0 ) + 0.3 * max( -d, 0.0 );
		}`,
          )
          .join('\n\t\t')}
		totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.94, 0.84 ) * flagLit * ( 0.42 * cityLights ) * ( 0.5 + 0.5 * flagAO );
	}`,
      )
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
	{
		// Sunlight through the cloth when the sun is behind it: about half gets through, and the
		// dye it passes colors it deeper.
		float through = max( -dot( normal, directionalLights[ 0 ].direction ), 0.0 );
		reflectedLight.directDiffuse += directionalLights[ 0 ].color * through * BRDF_Lambert( diffuseColor.rgb * sqrt( diffuseColor.rgb ) ) * 0.7;
	}
#endif`,
      )
      // three.js roughens surfaces by how fast the interpolated normal turns across each
      // triangle (against sparkle on fine meshes); on a curved cloth that changes from one
      // triangle to the next and shows the mesh as a faint lattice. Roughen with distance instead.
      .replace(
        '#include <lights_physical_fragment>',
        ShaderChunk.lights_physical_fragment.replace(
          'material.roughness += geometryRoughness;',
          'material.roughness += 0.2 * ( 1.0 - vFlagDetail );',
        ),
      )
      .replace(
        '#include <aomap_fragment>',
        /* glsl */ `#include <aomap_fragment>
	reflectedLight.indirectDiffuse *= flagAO;
	reflectedLight.indirectSpecular *= flagAO;
	reflectedLight.directDiffuse *= 0.75 + 0.25 * flagAO;`,
      );
  });
  return material;
}
