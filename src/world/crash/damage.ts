import { BufferAttribute, BufferGeometry, DataTexture, FloatType, Matrix4, Mesh, MeshBasicMaterial, MeshDepthMaterial, NearestFilter, RGBAFormat, type Material, type MeshStandardMaterial } from 'three';
import { VM } from '../../player/models/vehicleParts';
import { patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';

/*
 * What a crash does to a car's body. Every damaged car has a row in one small
 * float texture: its dents (spheres in the car's own frame, each pushing the
 * metal one way), its blood splashes, and how burnt it is. A patch on the car's
 * materials reads the row: the vertex shader pushes the dents in and turns the
 * normals, the fragment shader crumples and scrapes the paint, cracks the glass
 * into a white web, puts out the lamps that were hit, and lays on blood and
 * soot. The materials are patched at startup, so a crash only writes a few
 * floats: nothing is built, compiled or uploaded beyond this texture.
 */

/** Cars damaged at once: the player's (row 0) and the wrecks. */
export const DAMAGE_ROWS = 24;
/** The player's own car. */
export const PLAYER_ROW = 0;
const DENTS = 8;
const SPLATS = 4;
/** Row layout: the head, two texels per dent, one per splash. */
const DENT_AT = 1;
const SPLAT_AT = DENT_AT + DENTS * 2;
const WIDTH = SPLAT_AT + SPLATS;
/** The deepest a dent goes, meters (the engine and the cabin's frame stop it). */
const MAX_DEPTH = 0.8;

const data = new Float32Array(WIDTH * DAMAGE_ROWS * 4);
const texture = new DataTexture(data, WIDTH, DAMAGE_ROWS, RGBAFormat, FloatType);
texture.minFilter = texture.magFilter = NearestFilter;
texture.needsUpdate = true;

const uniforms = {
  damageMap: { value: texture },
  /** World to the player's car's frame. */
  damageFrame: { value: new Matrix4() },
};

/** The player's car's place this frame (its damage is laid out in its own frame). */
export function setDamageFrame(car: Matrix4): void {
  uniforms.damageFrame.value.copy(car).invert();
}

/** One car's damage: a row of the texture. */
export class DamageRow {
  private readonly at: number;
  private dents = 0;
  private splats = 0;

  constructor(readonly row: number) {
    this.at = row * WIDTH * 4;
  }

  /** As new. */
  reset(): void {
    data.fill(0, this.at, this.at + WIDTH * 4);
    this.dents = this.splats = 0;
    texture.needsUpdate = true;
  }

  copy(from: DamageRow): void {
    data.copyWithin(this.at, from.at, from.at + WIDTH * 4);
    this.dents = from.dents;
    this.splats = from.splats;
    texture.needsUpdate = true;
  }

  get dented(): boolean {
    return this.dents > 0;
  }

  /** A dent round (x, y, z) in the car's frame, `r` wide, pushed `depth` meters along (dx, dy, dz). */
  dent(x: number, y: number, z: number, r: number, dx: number, dy: number, dz: number, depth: number): void {
    const d = Math.min(depth, MAX_DEPTH);
    if (d < 0.01) return;
    // Hit again in the same place: deeper there. With no room left, the shallowest makes way.
    let k = -1;
    let least = Infinity;
    let shallow = 0;
    for (let i = 0; i < this.dents; i++) {
      const o = this.at + (DENT_AT + i * 2) * 4;
      const depth0 = Math.hypot(data[o + 4], data[o + 5], data[o + 6]);
      if (depth0 < least) {
        least = depth0;
        shallow = i;
      }
      const near = Math.hypot(data[o] - x, data[o + 1] - y, data[o + 2] - z) < Math.min(r, data[o + 3]) * 0.45;
      const same = (data[o + 4] * dx + data[o + 5] * dy + data[o + 6] * dz) / Math.max(depth0, 1e-4) > 0.6;
      if (near && same) k = i;
    }
    if (k >= 0) {
      const o = this.at + (DENT_AT + k * 2) * 4;
      const depth0 = Math.hypot(data[o + 4], data[o + 5], data[o + 6]);
      const to = Math.min(Math.hypot(depth0, d), MAX_DEPTH) / depth0;
      for (let c = 4; c < 7; c++) data[o + c] *= to;
      data[o + 3] = Math.max(data[o + 3], r);
      texture.needsUpdate = true;
      return;
    }
    if (this.dents < DENTS) k = this.dents++;
    else if (least < d) k = shallow;
    else return;
    data.set([x, y, z, r, dx * d, dy * d, dz * d, 0], this.at + (DENT_AT + k * 2) * 4);
    data[this.at] = this.dents;
    texture.needsUpdate = true;
  }

  /** Blood round (x, y, z), `r` wide. */
  blood(x: number, y: number, z: number, r: number): void {
    const k = this.splats++ % SPLATS;
    data.set([x, y, z, r], this.at + (SPLAT_AT + k) * 4);
    data[this.at + 2] = Math.min(this.splats, SPLATS);
    texture.needsUpdate = true;
  }

  /** How burnt it is, 0 to 1. */
  set soot(v: number) {
    if (Math.abs(data[this.at + 1] - v) < 0.004) return;
    data[this.at + 1] = v;
    texture.needsUpdate = true;
  }

  /** How far the metal at a point of the car has been pushed (to know which lamps are gone). */
  depthAt(x: number, y: number, z: number): number {
    let sum = 0;
    for (let i = 0; i < this.dents; i++) {
      const o = this.at + (DENT_AT + i * 2) * 4;
      const q = 1 - ((x - data[o]) ** 2 + (y - data[o + 1]) ** 2 + (z - data[o + 2]) ** 2) / data[o + 3] ** 2;
      if (q > 0) sum += q * q * Math.hypot(data[o + 4], data[o + 5], data[o + 6]);
    }
    return sum;
  }
}

/** What a surface is to the damage. */
const KIND = { paint: 0, glass: 1, lamp: 2, other: 3 } as const;
export type DamageKind = keyof typeof KIND;

/**
 * How the car is drawn:
 * - `live`: the player's car, its meshes anywhere under its root;
 * - `wreck`: instanced, the geometry in the car's own frame, the row in the instance's `iWreck`;
 * - `fleet`: like it, a traffic vehicle's packed geometry (in units of `unit` meters, its surfaces in `vmat`).
 */
export interface DamageOptions {
  mode: 'live' | 'wreck' | 'fleet';
  kind?: DamageKind;
  unit?: number;
}

/** GLSL (vertex): works out dmgMove (the push on this vertex in its own frame), dmgGrad and the varyings. */
const VERTEX_PARS = (mode: DamageOptions['mode'], shaded: boolean) => /* glsl */ `
uniform highp sampler2D damageMap;
${mode === 'live' ? 'uniform mat4 damageFrame;' : 'attribute float iWreck;'}
${shaded ? 'varying vec4 vDmgPos;\nvarying vec4 vDmg;' : ''}
// The ripples of crumpled sheet metal, -1 to 1.
float dmgRipple( vec3 p ) { return sin( p.x * 13.0 + p.y * 7.0 ) * sin( p.y * 17.0 - p.z * 11.0 ) * 0.6 + sin( p.z * 21.0 + p.x * 9.0 ) * 0.4; }`;

const vertexCode = (o: DamageOptions, shaded: boolean) => /* glsl */ `
vec3 dmgMove = vec3( 0.0 );
{
	int row = ${o.mode === 'live' ? PLAYER_ROW.toString() : 'int( iWreck + 0.5 )'};
	vec4 head = texelFetch( damageMap, ivec2( 0, row ), 0 );
	${o.mode === 'live' ? 'mat4 toCar = damageFrame * modelMatrix;\n\tvec3 car = ( toCar * vec4( position, 1.0 ) ).xyz;' : `vec3 car = position * ${(o.unit ?? 1).toFixed(3)};`}
	vec3 push = vec3( 0.0 );
	${shaded ? 'vDmgPos = vec4( car, head.y );\n\tvDmg = vec4( 0.0 );' : ''}
	int dents = int( head.x + 0.5 );
	if ( dents > 0 ) {
		${shaded ? `${o.mode === 'live' ? 'vec3 nCar = normalize( mat3( toCar ) * objectNormal );' : 'vec3 nCar = objectNormal;'}\n\t\tvec3 turn = vec3( 0.0 );` : ''}
		float ripple = dmgRipple( car );
		for ( int i = 0; i < dents; i ++ ) {
			vec4 at = texelFetch( damageMap, ivec2( ${DENT_AT} + i * 2, row ), 0 );
			vec3 dir = texelFetch( damageMap, ivec2( ${DENT_AT + 1} + i * 2, row ), 0 ).xyz;
			vec3 d = car - at.xyz;
			float r2 = at.w * at.w;
			float q = 1.0 - dot( d, d ) / r2;
			${shaded ? `float depth = length( dir );
			// Glass cracks and lamps go out some way beyond the dent itself.
			float wide = max( 1.0 - length( d ) / ( at.w + 0.75 ), 0.0 );
			vDmg.y = max( vDmg.y, min( wide * depth * 5.0, 1.0 ) );
			vDmg.w = max( vDmg.w, smoothstep( 0.03, 0.09, depth * max( 1.0 - length( d ) / ( at.w + 0.2 ), 0.0 ) ) );` : ''}
			if ( q <= 0.0 ) continue;
			float f = q * q;
			push += dir * f * ( 1.0 + 0.3 * ripple );
			${shaded ? 'turn += ( 4.0 * q / r2 ) * d * dot( dir, nCar );\n\t\t\tvDmg.x = max( vDmg.x, min( f * depth * 4.5, 1.0 ) );' : ''}
		}
		// Never more than the metal has room to go.
		float l = length( push );
		if ( l > ${MAX_DEPTH.toFixed(2)} ) push *= ${MAX_DEPTH.toFixed(2)} / l;
		${o.mode === 'live' ? 'mat3 back = inverse( mat3( toCar ) );\n\t\tdmgMove = back * push;' : `dmgMove = push / ${(o.unit ?? 1).toFixed(3)};`}
		${shaded ? `vec3 bent = nCar + turn;
		float bl = dot( bent, bent );
		if ( bl > 1e-6 ) objectNormal = ${o.mode === 'live' ? 'normalize( transpose( mat3( toCar ) ) * ( bent * inversesqrt( bl ) ) )' : 'bent * inversesqrt( bl )'};` : ''}
	}
	${shaded ? `int splats = int( head.z + 0.5 );
	for ( int i = 0; i < splats; i ++ ) {
		vec4 at = texelFetch( damageMap, ivec2( ${SPLAT_AT} + i, row ), 0 );
		vDmg.z = max( vDmg.z, 1.0 - length( car - at.xyz ) / at.w );
	}` : ''}
}`;

const FRAGMENT_PARS = /* glsl */ `
varying vec4 vDmgPos; // the point in the car's frame before the dents, how burnt the car is
varying vec4 vDmg; // dented, cracked, bloodied, lamps broken
float dmgHash( vec3 p ) { p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) ); p += dot( p, p.yzx + 33.33 ); return fract( ( p.x + p.y ) * p.z ); }
float dmgNoise( vec3 x ) {
	vec3 i = floor( x ); vec3 f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mix( dmgHash( i ), dmgHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( dmgHash( i + vec3( 0, 1, 0 ) ), dmgHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
		mix( mix( dmgHash( i + vec3( 0, 0, 1 ) ), dmgHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( dmgHash( i + vec3( 0, 1, 1 ) ), dmgHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
// How near a point is to a crack: the gap between its two nearest shards (0 on the crack).
float dmgShards( vec3 x ) {
	vec3 i = floor( x ); vec3 f = fract( x );
	float a = 8.0; float b = 8.0;
	for ( int k = 0; k < 27; k ++ ) {
		vec3 g = vec3( float( k % 3 ) - 1.0, float( ( k / 3 ) % 3 ) - 1.0, float( k / 9 ) - 1.0 );
		vec3 c = i + g + 40.0;
		vec3 d = g + vec3( dmgHash( c ), dmgHash( c + 17.0 ), dmgHash( c + 31.0 ) ) - f;
		float l = dot( d, d );
		if ( l < a ) { b = a; a = l; } else if ( l < b ) b = l;
	}
	return sqrt( b ) - sqrt( a );
}
float dmgH = 0.0; // the crumpled metal's height, for the normal
float dmgMatt = 0.0; // how much of the varnish is gone`;

/** GLSL (fragment): the surface's color, roughness and metalness, before the lights. `kind`: an expression, see KIND; `fromEngine`: meters from the engine's end. */
const surface = (kind: string, fromEngine: string) => /* glsl */ `
{
	float dent = vDmg.x;
	float soot = vDmgPos.w;
	vec3 at = vDmgPos.xyz;
	float kind = ${kind};
	if ( kind > 0.5 && kind < 1.5 ) {
		if ( vDmg.y > 0.02 ) {
			// Glass: a web of cracks, finer toward the hit, frosted white where it has gone altogether.
			float fine = smoothstep( 0.3, 0.8, vDmg.y );
			float px = length( fwidth( at ) );
			float gap = dmgShards( at * 7.0 );
			float web = ( 1.0 - smoothstep( 0.0, 0.028 + px * 7.0, gap ) ) * ( 0.95 - 0.35 * smoothstep( 0.002, 0.02, px ) );
			if ( fine > 0.0 ) web = max( web, 0.75 * fine * ( 1.0 - smoothstep( 0.0, 0.05 + px * 20.0, dmgShards( at * 21.0 ) ) ) );
			web *= smoothstep( 0.02, 0.3, vDmg.y + dmgNoise( at * 5.0 ) * 0.2 );
			float frost = clamp( web * 0.8 + fine * 0.22, 0.0, 1.0 );
			diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.62, 0.68, 0.68 ), frost );
			diffuseColor.a = max( diffuseColor.a, frost );
			roughnessFactor = mix( roughnessFactor, 0.55, frost );
			dmgMatt = frost;
		}
	} else if ( dent > 0.01 ) {
		// Metal and plastic: folded, scraped to the primer along the folds, dirt in the creases.
		float fold = dmgNoise( at * vec3( 7.0, 9.0, 7.0 ) );
		float grain = dmgNoise( at * 38.0 );
		float px = length( fwidth( at ) );
		float near = 1.0 - smoothstep( 0.01, 0.05, px );
		dmgH = dent * ( abs( fold - 0.5 ) * 0.07 + ( grain - 0.5 ) * 0.004 * near );
		float scrape = smoothstep( 0.62, 0.8, dmgNoise( vec3( at.x * 6.0, at.y * 42.0, at.z * 6.0 ) ) * 0.75 + dent * 0.42 );
		if ( kind < 0.5 ) {
			vec3 bare = mix( vec3( 0.2, 0.2, 0.205 ), vec3( 0.42, 0.42, 0.42 ), grain );
			diffuseColor.rgb = mix( diffuseColor.rgb, bare, scrape * 0.75 );
			metalnessFactor = mix( metalnessFactor, 0.55, scrape * 0.7 );
		}
		diffuseColor.rgb *= 1.0 - 0.5 * dent * smoothstep( 0.14, 0.0, abs( fold - 0.5 ) );
		roughnessFactor = mix( roughnessFactor, 0.6, dent * 0.7 );
		dmgMatt = dent * 0.75;
	}
	if ( kind > 1.5 && kind < 2.5 ) {
		// A smashed lamp: dark, dull.
		diffuseColor.rgb *= 1.0 - 0.8 * vDmg.w;
		roughnessFactor = mix( roughnessFactor, 0.7, vDmg.w );
		metalnessFactor *= 1.0 - vDmg.w;
	}
	if ( soot > 0.0 ) {
		// Burnt from the engine back: black, with ash-gray and rust where the paint has gone.
		float burn = smoothstep( 0.0, 0.35, soot * 1.5 - ( ${fromEngine} ) * 0.22 * ( 1.6 - soot ) + ( dmgNoise( at * 3.5 ) - 0.5 ) * 0.5 );
		vec3 ash = mix( vec3( 0.012 ), mix( vec3( 0.1, 0.095, 0.09 ), vec3( 0.13, 0.055, 0.025 ), dmgNoise( at * 2.3 + 9.0 ) ), smoothstep( 0.5, 0.8, dmgNoise( at * 9.0 ) ) * soot );
		diffuseColor.rgb = mix( diffuseColor.rgb, ash, burn * 0.94 );
		roughnessFactor = mix( roughnessFactor, 0.95, burn );
		metalnessFactor *= 1.0 - burn;
		dmgMatt = max( dmgMatt, burn );
	}
	if ( vDmg.z > 0.0 ) {
		// Blood: a smear in the middle, drops round it, runs down from both.
		float drip = dmgNoise( vec3( at.x * 34.0, at.y * 3.5, at.z * 34.0 ) );
		float blot = dmgNoise( at * 9.0 ) * 0.6 + dmgNoise( at * 27.0 ) * 0.4;
		float blood = smoothstep( 0.0, 0.05, vDmg.z * 0.85 - blot * 0.95 - 0.02 );
		blood = max( blood, smoothstep( 0.72, 0.78, dmgNoise( at * 46.0 ) ) * step( 0.08, vDmg.z ) );
		blood = max( blood, smoothstep( 0.66, 0.72, drip ) * smoothstep( 0.1, 0.35, vDmg.z ) );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.085, 0.002, 0.002 ), blood * 0.95 );
		diffuseColor.a = max( diffuseColor.a, blood );
		roughnessFactor = mix( roughnessFactor, 0.34, blood );
		dmgMatt = max( dmgMatt, blood * 0.8 );
		metalnessFactor *= 1.0 - blood;
	}
}`;

const BUMP = /* glsl */ `
if ( vDmg.x > 0.01 ) {
	vec3 dpx = dFdx( - vViewPosition );
	vec3 dpy = dFdy( - vViewPosition );
	vec3 r1 = cross( dpy, normal );
	vec3 r2 = cross( normal, dpx );
	float det = dot( dpx, r1 );
	vec3 nb = abs( det ) * normal - sign( det ) * ( dFdx( dmgH ) * r1 + dFdy( dmgH ) * r2 );
	float l2 = dot( nb, nb );
	if ( l2 > 1e-24 ) normal = nb * inversesqrt( l2 );
}`;

function insert(source: string, find: string, code: string, before = false): string {
  if (!source.includes(find)) throw new Error(`Shader chunk ${find} not found`);
  return source.replace(find, before ? `${code}\n${find}` : `${find}\n${code}`);
}

/** Lets a lit material show its car's damage. Call it at startup, after the material's own patches. */
export function addDamage(material: Material, options: DamageOptions): void {
  const kind = options.kind ?? 'paint';
  patchMaterial(material, `damage-${options.mode}-${kind}`, (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const fleet = options.mode === 'fleet';
    let vs = shader.vertexShader;
    vs = insert(vs, '#include <common>', `${VERTEX_PARS(options.mode, true)}\n${fleet ? 'varying float vDmgKind;' : ''}`);
    vs = insert(vs, '#include <beginnormal_vertex>', vertexCode(options, true));
    vs = insert(vs, '#include <begin_vertex>', 'transformed += dmgMove;');
    if (fleet) {
      // Which of the vehicle's surfaces this is (vehicleParts.ts).
      const is = (...ids: number[]) => ids.map((id) => `vm == ${id}`).join(' || ');
      vs = insert(
        vs,
        '#include <begin_vertex>',
        `{ int vm = int( vmat.a * 255.0 + 0.5 );
	vDmgKind = ( ${is(VM.GLASS, VM.CABIN)} ) ? 1.0 : ( ${is(VM.LENS, VM.TAIL, VM.LAMP, VM.AMBER, VM.LED, VM.SIGN)} ) ? 2.0 : ( ${is(VM.PAINT, VM.FIXED)} ) ? 0.0 : 3.0; }`,
      );
    }
    shader.vertexShader = vs;
    let fs = shader.fragmentShader;
    fs = insert(fs, '#include <common>', `${FRAGMENT_PARS}\n${fleet ? 'varying float vDmgKind;' : ''}`);
    fs = insert(fs, '#include <normal_fragment_begin>', surface(fleet ? 'vDmgKind' : KIND[kind].toFixed(1), fleet ? 'at.z + 2.2' : '2.2 - at.z'), true);
    if (!QUALITY.low) fs = insert(fs, '#include <normal_fragment_maps>', BUMP);
    fs = insert(fs, '#include <lights_physical_fragment>', fleet ? 'totalEmissiveRadiance *= 1.0 - max( step( 1.5, vDmgKind ) * step( vDmgKind, 2.5 ) * vDmg.w, vDmgPos.w );' : kind === 'lamp' ? 'totalEmissiveRadiance *= 1.0 - max( vDmg.w, vDmgPos.w );' : '', true);
    fs = insert(fs, '#include <lights_fragment_begin>', '#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= 1.0 - dmgMatt;\n#endif', true);
    shader.fragmentShader = fs;
  });
}

/** The shadow pass's material for a damaged car (else its dents would lie in the shadow of the body as it was). */
export function damageDepthMaterial(options: DamageOptions): MeshDepthMaterial {
  const m = new MeshDepthMaterial();
  patchMaterial(m, `damage-depth-${options.mode}`, (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = insert(insert(shader.vertexShader, '#include <common>', VERTEX_PARS(options.mode, false)), '#include <begin_vertex>', `${vertexCode(options, false)}\ntransformed += dmgMove;`);
  });
  return m;
}

/**
 * A mesh with nothing to see that casts the live car's shadow: in the scene for the first frame, it has that
 * shader compiled with the others (the car itself may be parked out of sight until much later).
 */
export function liveShadowPrimer(): Mesh {
  liveDepth ??= damageDepthMaterial({ mode: 'live' });
  const m = new Mesh(new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(9), 3)), new MeshBasicMaterial());
  m.castShadow = true;
  m.frustumCulled = false;
  m.customDepthMaterial = liveDepth;
  m.name = 'crash-shadow-primer';
  return m;
}

/** What a mesh of a car model is, by its name and its material's. */
export function kindOf(mesh: Mesh, material: Material): DamageKind {
  const name = `${mesh.name} ${material.name}`.toLowerCase();
  if (/glass|windshield|windscreen|window/.test(name)) return 'glass';
  if (/light|lamp|lens|tail|brake|_led|drl|blinker|indicator/.test(name)) return 'lamp';
  if (/plastic|metal|interior|rubber|tire|rim|steer/.test(name)) return 'other';
  if (/paint|body|carrosserie/.test(name)) return 'paint';
  return 'other';
}

let liveDepth: MeshDepthMaterial | null = null;

/**
 * Makes the player's car take damage: patches the materials of its `damageMeshes` (each a standard
 * or physical material) and gives them the matching shadow. Call it once, before the shaders are warmed up.
 */
export function takeDamage(meshes: readonly Mesh[]): void {
  liveDepth ??= damageDepthMaterial({ mode: 'live' });
  for (const mesh of meshes) {
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if ((m as MeshStandardMaterial).isMeshStandardMaterial) addDamage(m, { mode: 'live', kind: kindOf(mesh, m) });
    }
    if (mesh.castShadow) mesh.customDepthMaterial = liveDepth;
  }
}
