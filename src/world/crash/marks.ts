import { DynamicDrawUsage, Frustum, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardMaterial, PlaneGeometry, Quaternion, Sphere, Vector3 } from 'three';
import { addLampLight } from '../../render/lampLight';
import { addSkyReflection, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import { seasonUniforms } from '../../render/season';
import type { Terrain } from '../terrain';

/*
 * What a crash leaves on the ground: blood pools that spread under a body,
 * spatter thrown along the way it flew, oil and coolant under a wreck, glass
 * crumbs, scorched asphalt. All of it one instanced draw of flat quads, their
 * shapes drawn by the shader from a seed; a pool's growth runs off the clock, so
 * a mark costs nothing once it's there. They stay for the whole visit; past the
 * budget the oldest one out of view makes way.
 */
export const MARK = { pool: 0, spatter: 1, oil: 2, glass: 3, scorch: 4, smear: 5 } as const;
export type MarkKind = keyof typeof MARK;
const CAPACITY = QUALITY.low ? 56 : 170;

const PARS = /* glsl */ `
varying vec2 vMark;
varying vec4 vMarkHow; // kind, seed, seconds since it began, seconds it takes to spread
varying float vMarkSize; // meters across
float mHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
float mNoise( vec2 p ) { vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mHash( i ), mHash( i + vec2( 1, 0 ) ), f.x ), mix( mHash( i + vec2( 0, 1 ) ), mHash( i + vec2( 1, 1 ) ), f.x ), f.y ); }
// Drops flung along +y: how deep inside one this point is (0 outside), n of them across.
float mDrops( vec2 p, float n, float seed, float stretch ) {
	vec2 q = vec2( p.x, p.y / stretch ) * n;
	vec2 c = floor( q );
	float best = 0.0;
	for ( int j = - 1; j <= 1; j ++ ) for ( int i = - 1; i <= 1; i ++ ) {
		vec2 g = c + vec2( float( i ), float( j ) );
		float a = mHash( g + seed * 3.1 );
		float b = mHash( g + seed * 5.7 + 40.0 );
		vec2 at = ( g + 0.25 + 0.5 * vec2( a, b ) );
		vec2 w = vec2( at.x, at.y * stretch ) / n; // where on the mark this drop fell
		// Fewer and smaller toward the far end and the sides.
		float far = clamp( w.y * 0.5 + 0.5, 0.0, 1.0 );
		float fan = 0.18 + 0.62 * far;
		float here = ( 1.0 - smoothstep( fan * 0.5, fan, abs( w.x ) ) ) * ( 1.0 - 0.8 * far );
		if ( mHash( g + seed * 7.3 + 80.0 ) > here * 0.95 ) continue;
		float r = 0.1 + 0.32 * a * a * ( 1.2 - far );
		best = max( best, 1.0 - length( q - at ) / r );
	}
	return best;
}`;

const SHADE = /* glsl */ `
float mRough = 0.5;
{
	int kind = int( vMarkHow.x + 0.5 );
	float seed = vMarkHow.y;
	vec2 p = vMark;
	float px = length( fwidth( p ) );
	float a = 0.0;
	vec3 c = vec3( 0.0 );
	// Blood: dark and wet where it's thick, redder where thin (much more so on snow), drying browner over minutes.
	float dry = smoothstep( 60.0, 400.0, vMarkHow.z );
	vec3 thick = mix( mix( vec3( 0.105, 0.0035, 0.003 ), vec3( 0.05, 0.009, 0.006 ), dry ), vec3( 0.24, 0.006, 0.006 ), 0.65 * markWinter );
	vec3 thin = mix( mix( vec3( 0.2, 0.01, 0.007 ), vec3( 0.095, 0.022, 0.014 ), dry ), vec3( 0.6, 0.05, 0.05 ), 0.75 * markWinter );
	float n = mNoise( p * 2.3 + seed * 9.0 ) * 0.6 + mNoise( p * 5.9 + seed * 4.0 ) * 0.28 + mNoise( p * 15.0 + seed ) * 0.12;
	if ( kind == ${MARK.pool} || kind == ${MARK.oil} ) {
		float grown = 1.0 - exp( - 3.2 * vMarkHow.z / vMarkHow.w );
		float edge = ( 0.12 + 0.68 * sqrt( grown ) );
		float r = length( p ) + ( n - 0.5 ) * 0.52;
		float inside = edge - r;
		a = smoothstep( - px, max( px, 0.012 ), inside );
		if ( kind == ${MARK.pool} ) {
			c = mix( thin, thick, smoothstep( 0.0, 0.09, inside ) );
			// Soaking into the snow round it.
			float soak = markWinter * smoothstep( - 0.16, 0.0, inside ) * 0.55;
			if ( soak > a ) { c = mix( vec3( 0.75, 0.16, 0.16 ), c, a ); a = soak; }
			a *= 0.96;
			mRough = mix( 0.07, 0.45, dry );
		} else {
			c = vec3( 0.012, 0.011, 0.01 );
			a *= 0.86 * smoothstep( - 0.02, 0.1, inside );
			mRough = 0.12;
		}
	} else if ( kind == ${MARK.spatter} ) {
		float s = max( mDrops( p, 7.0, seed, 2.2 ), mDrops( p, 15.0, seed + 13.0, 1.7 ) );
		// A denser splash where it began.
		vec2 q = p - vec2( 0.0, - 0.72 );
		s = max( s, ( 0.17 - length( q * vec2( 1.0, 0.7 ) ) - ( n - 0.5 ) * 0.36 ) * 6.0 );
		a = smoothstep( 0.0, max( 0.22, px * 9.0 ), s );
		c = mix( thin, thick, smoothstep( 0.2, 0.8, s ) );
		mRough = mix( 0.16, 0.6, dry );
	} else if ( kind == ${MARK.smear} ) {
		// Where the body slid: streaks along the way it went, breaking up.
		float streak = mNoise( vec2( p.x * 17.0 + seed * 5.0, p.y * 1.4 ) ) * 0.65 + mNoise( vec2( p.x * 41.0, p.y * 3.0 + seed ) ) * 0.35;
		float body = ( 1.0 - smoothstep( 0.3, 0.95, abs( p.x ) + ( n - 0.5 ) * 0.5 ) ) * smoothstep( - 1.0, - 0.8, p.y ) * ( 1.0 - smoothstep( 0.75, 1.0, p.y ) );
		a = smoothstep( 0.42, 0.72, streak * 0.7 + body * 0.4 ) * body * 0.9;
		c = mix( thin, thick, streak );
		mRough = mix( 0.25, 0.7, dry );
	} else if ( kind == ${MARK.glass} ) {
		// Safety glass in crumbs, thick near the middle, each catching the light its own way.
		float size = 0.022 / vMarkSize * 2.0;
		vec2 q = p / size;
		vec2 g = floor( q );
		vec2 f = fract( q ) - 0.5;
		float h = mHash( g + seed * 11.0 );
		float dense = pow( max( 1.0 - length( p + ( n - 0.5 ) * 0.7 ), 0.0 ), 1.6 ) * 0.62;
		float on = step( h, dense );
		float shape = 1.0 - smoothstep( 0.2, 0.42, max( abs( f.x + ( mHash( g + 3.0 ) - 0.5 ) * 0.3 ), abs( f.y ) ) );
		// Far off the crumbs run together into a pale dust.
		float blur = smoothstep( 0.35, 1.2, px / size );
		float clump = mNoise( q * 0.8 + seed ) * 0.65 + mNoise( q * 0.23 ) * 0.35;
		a = mix( on * shape * 0.85, dense * 0.55 * smoothstep( 0.4, 0.85, clump ), blur );
		float glint = mHash( g + 21.0 );
		c = mix( vec3( 0.28, 0.33, 0.33 ), vec3( 0.95, 1.0, 1.0 ), mix( glint * glint, 0.3, blur ) );
		mRough = 0.1;
	} else {
		// Scorched black, deepest in the middle.
		float r = length( p ) + ( n - 0.5 ) * 0.7;
		a = ( 1.0 - smoothstep( 0.1, 0.95, r ) ) * 0.85 * ( 1.0 - exp( - vMarkHow.z / vMarkHow.w ) );
		c = vec3( 0.008 );
		mRough = 0.95;
	}
	// Nothing at the quad's edge.
	a *= 1.0 - smoothstep( 0.94, 1.0, max( abs( p.x ), abs( p.y ) ) );
	if ( a < 0.01 ) discard;
	diffuseColor = vec4( c, a );
}`;

export class Marks {
  readonly mesh: InstancedMesh;
  private readonly how: InstancedBufferAttribute; // kind, seed, when it began, how long it spreads
  private readonly born = new Float64Array(CAPACITY);
  private readonly time = { value: 0 };
  private count = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly pos = new Vector3();
  private readonly scale = new Vector3();
  private readonly x = new Vector3();
  private readonly y = new Vector3();
  private readonly z = new Vector3();
  private readonly sphere = new Sphere();
  private frustum: Frustum | null = null;

  constructor(private readonly terrain: Terrain) {
    const g = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2); // +y of the plane becomes -z
    this.how = new InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4).setUsage(DynamicDrawUsage);
    g.setAttribute('iMark', this.how);
    const m = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.4, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12 });
    m.name = 'crash-marks';
    m.userData.snow = 0;
    addLampLight(m, { strength: 1 });
    addSkyReflection(m, 0.55);
    patchMaterial(m, 'crash-marks', (shader) => {
      shader.uniforms.markTime = this.time;
      shader.uniforms.markWinter = seasonUniforms.winter;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 iMark;\nuniform float markTime;\nvarying vec2 vMark;\nvarying vec4 vMarkHow;\nvarying float vMarkSize;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMark = vec2( position.x, - position.z );\nvMarkHow = vec4( iMark.xy, max( markTime - iMark.z, 0.0 ), iMark.w );\nvMarkSize = length( instanceMatrix[ 0 ].xyz ) * 2.0;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float markWinter;\n${PARS}`)
        .replace('#include <color_fragment>', SHADE)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mRough;');
    });
    this.mesh = new InstancedMesh(g, m, CAPACITY);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 2;
    this.mesh.name = 'crash-marks';
  }

  /** The slot for a new mark: a free one, else the oldest out of view (or the oldest of all). */
  private slot(): number {
    if (this.count < CAPACITY) return this.count++;
    let best = 0;
    let bestAt = Infinity;
    for (let i = 0; i < CAPACITY; i++) {
      this.sphere.center.fromArray(this.mesh.instanceMatrix.array, i * 16 + 12);
      this.sphere.radius = 3;
      const at = this.born[i] + (this.frustum?.intersectsSphere(this.sphere) ? 1e6 : 0);
      if (at < bestAt) {
        bestAt = at;
        best = i;
      }
    }
    return best;
  }

  /**
   * Lays a mark centered on (x, z), `half` meters from its middle to its side and `long` to its end, its far
   * end toward (dx, dz); spreading over `seconds`.
   */
  add(kind: MarkKind, x: number, z: number, half: number, long = half, dx = 0, dz = -1, seconds = 6): void {
    const k = this.slot();
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    // Laid on the slope of the ground under it.
    const h = (a: number, b: number) => this.terrain.heightAt(x + a, z + b);
    const ahead = h(dx * long * 0.7, dz * long * 0.7);
    const behind = h(-dx * long * 0.7, -dz * long * 0.7);
    const right = h(-dz * half * 0.7, dx * half * 0.7);
    const left = h(dz * half * 0.7, -dx * half * 0.7);
    this.z.set(-dx * long * 1.4, -(ahead - behind), -dz * long * 1.4).normalize();
    this.x.set(-dz * half * 1.4, right - left, dx * half * 1.4).normalize();
    this.y.crossVectors(this.z, this.x).normalize();
    this.x.crossVectors(this.y, this.z);
    this.q.setFromRotationMatrix(this.m.makeBasis(this.x, this.y, this.z));
    const y = Math.max(h(0, 0), (ahead + behind) / 2, (left + right) / 2) + 0.012 + (k % 8) * 0.0008;
    this.m.compose(this.pos.set(x, y, z), this.q, this.scale.set(half, 1, long));
    this.mesh.setMatrixAt(k, this.m);
    this.how.setXYZW(k, MARK[kind], Math.random() * 10, this.time.value, seconds);
    this.born[k] = this.time.value;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.how.needsUpdate = true;
  }

  update(dt: number, frustum: Frustum): void {
    this.time.value += dt;
    this.frustum = frustum;
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
  }

  get used(): number {
    return this.count;
  }
}
