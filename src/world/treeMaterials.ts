import { DoubleSide, MeshDepthMaterial, MeshStandardMaterial, Vector4, type Material, type WebGLProgramParametersWithUniforms } from 'three';
import { addLampLight } from '../render/lampLight';
import { patchMaterial } from '../render/patches';
import { seasonUniforms } from '../render/season';
import { WOOD_UV, leafAtlas, patchLeafCards } from './treeCrowns';
import { THINNING } from './treeModels';

/*
 * Materials for the city's trees: one for a tree's leaf cards and wood
 * together (so each form is one draw call), and one for the far crowns. Every
 * tree is the same instanced model as its neighbours of the same form, so the
 * vertex shader makes each its own: a smooth warp seeded by where the tree
 * stands (the bend of its trunk and limbs, the lobes of its crown) and a share
 * of its leaf cards dropped at random (its own gaps). The shadow pass runs the
 * same code, so shadows match the trees that cast them.
 */

/** Uniforms shared by the tree materials. */
export const treeUniforms = {
  /** Meters each tree's crown is warped by (at most, high in the crown). */
  treeWarp: { value: 0.45 },
  /** Share of each tree's leaf cards dropped. */
  treeThin: { value: THINNING },
  /** Where the levels of detail were last chosen: camera x, z, height above the ground (for the cutoff), and the mid range. */
  treeLod: { value: new Vector4(0, 0, 0, 0) },
  /** The same for the shadows: the far crowns cast them for every tree but the near ones. */
  treeShadowLod: { value: new Vector4(0, 0, 0, 0) },
  /** Meters per level-of-detail cell. */
  treeCell: { value: 40 },
  /** Winter's blend (render/season.ts): the deciduous trees drop their leaves. */
  treeBare: seasonUniforms.winter,
};

/** Share of a bare tree's leaf cards kept in winter, drawn as the fine tracery of its twigs. */
const TWIGS = 0.32;

const NOISE = /* glsl */ `
float treeHash( vec3 p ) {
	p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
	p += dot( p, p.yzx + 33.33 );
	return fract( ( p.x + p.y ) * p.z );
}
float treeNoise( vec3 x ) {
	vec3 i = floor( x );
	vec3 f = fract( x );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mix( treeHash( i ), treeHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( treeHash( i + vec3( 0, 1, 0 ) ), treeHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
	            mix( mix( treeHash( i + vec3( 0, 0, 1 ) ), treeHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( treeHash( i + vec3( 0, 1, 1 ) ), treeHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}`;

/** GLSL after begin_vertex: thins and warps each instance (and bares the deciduous ones in winter). */
const WARP = /* glsl */ `
#ifdef USE_INSTANCING
{
	vec3 treeAt = instanceMatrix[ 3 ].xyz;
	float s1 = fract( sin( dot( treeAt.xz, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
	float s2 = fract( s1 * 7.31 + 0.17 );
	float s3 = fract( s1 * 13.7 + 0.43 );
	if ( aCard >= 0.0 && fract( aCard + s2 * 5.17 ) < treeThin ) transformed = vec3( 0.0 );
	// Winter: the deciduous trees (their cards marked 2 up, their crown's dark core -2) drop
	// their leaves and core, a card at a time as the season turns; the cards they keep are drawn
	// as twigs.
	vTreeTwig = 0.0;
	if ( treeBare > 0.0 ) {
		if ( aCard < -1.5 && treeBare > 0.5 ) transformed = vec3( 0.0 );
		else if ( aCard >= 2.0 ) {
			if ( fract( aCard * 7.13 + s3 * 3.1 ) > 1.0 - treeBare * ${(1 - TWIGS).toFixed(2)} ) transformed = vec3( 0.0 );
			else vTreeTwig = treeBare;
		}
	}
	vec3 q = transformed * 0.33 + vec3( s1, s2, s3 ) * 40.0;
	float treeUp = smoothstep( 0.5, 6.0, transformed.y );
	transformed += vec3( sin( q.y + q.z * 0.7 ), 0.5 * sin( q.x * 0.8 + q.z ), sin( q.x + q.y * 0.9 ) ) * ( treeWarp * treeUp );
}
#endif`;

function addWarp(material: Material): void {
  patchMaterial(material, 'tree-warp', (shader: WebGLProgramParametersWithUniforms) => {
    shader.uniforms.treeWarp = treeUniforms.treeWarp;
    shader.uniforms.treeThin = treeUniforms.treeThin;
    shader.uniforms.treeBare = treeUniforms.treeBare;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float treeWarp;\nuniform float treeThin;\nuniform float treeBare;\nattribute float aCard;\nvarying float vTreeTwig;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WARP}`);
  });
}

/** GLSL after begin_vertex: hides far crowns in the cells the near and mid trees are drawn in. */
const CUTOUT = /* glsl */ `
#ifdef USE_INSTANCING
{
	vec2 cc = ( floor( instanceMatrix[ 3 ].xz / treeCell ) + 0.5 ) * treeCell;
	vec2 dd = max( abs( treeLod.xy - cc ) - 0.5 * treeCell, 0.0 );
	if ( length( vec3( dd, treeLod.z ) ) < treeLod.w ) transformed = vec3( 0.0 );
}
#endif`;

function addCutout(material: Material, shadow = false): void {
  patchMaterial(material, 'tree-cutout', (shader: WebGLProgramParametersWithUniforms) => {
    shader.uniforms.treeLod = shadow ? treeUniforms.treeShadowLod : treeUniforms.treeLod;
    shader.uniforms.treeCell = treeUniforms.treeCell;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 treeLod;\nuniform float treeCell;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${shadow ? SHRINK : ''}${CUTOUT}`);
  });
}

/**
 * A far crown casting the shadow of a mid tree is drawn a little smaller (round its axis, and
 * toward its middle, 1 m up in its own units, for the round crowns): the mid tree's outer leaves
 * then stand in the light, as they do on the tree itself.
 */
const SHRINK = /* glsl */ `
transformed.xz *= 0.8;
#ifdef FAR_ROUND
if ( transformed.y > 0.45 ) transformed.y = 1.0 + ( transformed.y - 1.0 ) * 0.85;
#endif
`;

let kit: {
  trees: MeshStandardMaterial;
  far: MeshStandardMaterial;
  treesDepth: MeshDepthMaterial;
  farDepth: MeshDepthMaterial;
  farPalmDepth: MeshDepthMaterial;
} | null = null;

/** The tree materials, made once at startup (so the warm-up prepares them). */
export function treeMaterials(): NonNullable<typeof kit> {
  if (kit) return kit;
  const trees = new MeshStandardMaterial({ map: leafAtlas(), alphaTest: 0.5, side: DoubleSide, vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.7 });
  trees.defines = { TREE_WOOD_FLAG: '' };
  patchLeafCards(trees);
  addBark(trees);
  // Crowns over a lit street glow from below.
  addLampLight(trees, { perVertex: true, strength: 0.55 });
  addWarp(trees);
  addTwigs(trees);
  const far = farCrownMaterial();
  const treesDepth = new MeshDepthMaterial();
  addWarp(treesDepth);
  const farDepth = new MeshDepthMaterial();
  farDepth.defines = { FAR_ROUND: '' };
  addCutout(farDepth, true);
  const farPalmDepth = new MeshDepthMaterial();
  addCutout(farPalmDepth, true);
  kit = { trees, far, treesDepth, farDepth, farPalmDepth };
  return kit;
}

/**
 * The wood drawn with the leaves: told apart by the one texel it samples. It is
 * opaque (no edge-on fading, no light through it), seen from outside only, and
 * carries its bark: ridges and dark furrows (black locust, mulberry, pine) or the
 * plane tree's peeling patches of olive-gray over cream, in the model's own
 * space so each limb keeps its pattern.
 */
function addBark(material: MeshStandardMaterial): void {
  patchMaterial(material, 'bark', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aBark;\nvarying float vBark;\nvarying vec3 vBarkPos;\nvarying vec3 vBarkN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBark = aBark;\nvBarkPos = position;\nvBarkN = objectNormal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vBark;\nvarying vec3 vBarkPos;\nvarying vec3 vBarkN;\nfloat treeWood = 0.0;\n${NOISE}`)
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `#include <clipping_planes_fragment>
treeWood = step( abs( vMapUv.x - ${WOOD_UV[0].toFixed(7)} ) + abs( vMapUv.y - ${WOOD_UV[1].toFixed(7)} ), 2e-4 );
if ( treeWood > 0.5 && ! gl_FrontFacing ) discard;`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
if ( treeWood > 0.5 ) {
	diffuseColor.a = 1.0;
	float barkK = abs( vBark );
	float fur = treeNoise( vBarkPos * vec3( 7.0, 1.2, 7.0 ) ) * 0.65 + treeNoise( vBarkPos * vec3( 17.0, 3.0, 17.0 ) + 5.0 ) * 0.35;
	if ( vBark > 2.5 ) {
		// Palms (codes in treePalms): patterns round the trunk, from its outward normal.
		vec2 around = vBarkN.xz;
		around = dot( around, around ) > 1e-8 ? normalize( around ) : vec2( 1.0, 0.0 );
		float y = vBarkPos.y;
		if ( vBark > 5.5 ) {
			// Fibre: a shaggy wrap of coarse brown hair, hanging in loose sheets.
			float hair = treeNoise( vec3( around * 9.0, y * 1.1 ) ) * 0.55 + treeNoise( vec3( around * 26.0, y * 2.6 ) + 4.0 ) * 0.45;
			float sheet = smoothstep( 0.3, 0.7, treeNoise( vec3( around * 3.0, y * 3.2 ) + 9.0 ) );
			diffuseColor.rgb *= mix( 0.5, 1.2, hair ) * mix( 0.85, 1.12, sheet );
		} else if ( vBark > 4.5 ) {
			// Thatch: dead leaves folded down, in vertical strands with dark gaps.
			float strand = treeNoise( vec3( around * 16.0, y * 0.7 ) ) * 0.6 + treeNoise( vec3( around * 45.0, y * 1.6 ) + 7.0 ) * 0.4;
			diffuseColor.rgb *= mix( 0.45, 1.25, smoothstep( 0.28, 0.72, strand ) ) * mix( 0.92, 1.06, treeNoise( vec3( around * 4.0, y * 5.0 ) ) );
		} else if ( vBark > 3.5 ) {
			// Boots: the cut leaf bases in crossing spirals, each a diamond with its cut face up and a dark crevice below.
			float ang = atan( around.y, around.x ) * 1.5915494; // turns x 10 round the trunk
			vec2 cell = vec2( ang + y * 2.2, ang - y * 2.2 );
			vec2 f = fract( cell ) - 0.5;
			float edge = abs( f.x ) + abs( f.y ); // 0 in the middle, 0.5 at the diamond's corners' edges
			float up = f.y - f.x; // up the trunk: + toward the diamond's top corner
			// Each boot stands out: lit on its upper half, its cut face pale, a deep shadow under its lower edges.
			float face = smoothstep( 0.05, 0.3, up ) * ( 1.0 - smoothstep( 0.3, 0.46, edge ) );
			float shadow = smoothstep( 0.32, 0.5, edge ) * ( 0.6 + 0.4 * smoothstep( 0.0, -0.4, up ) );
			diffuseColor.rgb *= mix( 0.72, 1.12, smoothstep( -0.4, 0.4, up ) ) * ( 1.0 + 0.3 * face ) * ( 1.0 - 0.7 * shadow ) * mix( 0.88, 1.1, fur );
		} else {
			// Ringed: the scars of old leaves in close rings, and fine vertical cracks.
			float ring = smoothstep( 0.72, 1.0, abs( sin( y * 38.0 + treeNoise( vec3( around * 2.5, y * 1.7 ) ) * 3.0 ) ) );
			float crack = smoothstep( 0.25, 0.62, treeNoise( vec3( around * 20.0, y * 1.3 ) + 2.0 ) );
			diffuseColor.rgb *= ( 1.0 - 0.24 * ring ) * mix( 0.78, 1.08, crack );
		}
	} else if ( vBark > 1.5 ) {
		// A crown's core: mottled like leaves in shade, so it never reads as a smooth egg.
		float clump = treeNoise( vBarkPos * 2.2 ) * 0.6 + treeNoise( vBarkPos * 5.5 + 3.0 ) * 0.4;
		diffuseColor.rgb *= mix( 0.55, 1.2, clump );
	} else if ( vBark > 0.0 ) {
		// Ridges and dark furrows between them.
		diffuseColor.rgb *= mix( 1.0, mix( 0.45, 1.15, smoothstep( 0.3, 0.62, fur ) ), barkK );
	} else if ( vBark < 0.0 ) {
		// Peeling plates: cream where the old bark has flaked off, olive-gray where it hasn't.
		float plate = smoothstep( 0.44, 0.56, treeNoise( vBarkPos * vec3( 2.6, 1.6, 2.6 ) + 11.0 ) * 0.75 + fur * 0.25 );
		diffuseColor.rgb *= mix( vec3( 1.0 ), mix( vec3( 0.8, 0.82, 0.72 ), vec3( 1.34, 1.3, 1.12 ), plate ), barkK );
	}
}`,
      );
  });
}

/**
 * A bare tree's kept cards in winter: their leaf shapes broken by fine noise into a dark,
 * see-through tracery of gray-brown twigs (fading to its average far off, so it doesn't shimmer).
 */
function addTwigs(material: MeshStandardMaterial): void {
  patchMaterial(material, 'twigs', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      // Winter's snow (render/snowCover.ts) barely lies on the fine twigs, only on the boughs.
      .replace('#include <common>', '#include <common>\nvarying float vTreeTwig;\n#define SNOW_BARE vTreeTwig')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float twigW = max( fwidth( vMapUv.x ), fwidth( vMapUv.y ) ); // outside the branch: atlas per pixel
if ( vTreeTwig > 0.0 ) {
	// Fine twigs close by; farther off, where they'd shimmer, coarser gaps keep the crown see-through,
	// and farther still the twigs gather in dark clumps with the sky between, as a bare plane tree's
	// crown reads down a street in photos (rather than an even gray veil).
	float twig = treeNoise( vec3( vMapUv * 170.0, 1.7 ) ) * 0.6 + treeNoise( vec3( vMapUv * 430.0, 5.3 ) ) * 0.4;
	float twigFar = clamp( twigW * 170.0 * 1.2 - 0.3, 0.0, 1.0 );
	float twigFarthest = clamp( twigW * 55.0 * 1.2 - 0.3, 0.0, 1.0 );
	twig = mix( twig, treeNoise( vec3( vMapUv * 55.0, 3.1 ) ), twigFar );
	float clump = treeNoise( vec3( vMapUv * 18.0, 7.7 ) );
	twig = mix( twig, clump, twigFarthest );
	diffuseColor.a *= mix( 1.0, mix( smoothstep( 0.4, 0.6, twig ) * 1.25, smoothstep( 0.3, 0.62, clump ) * 1.1, twigFarthest ), vTreeTwig );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.085, 0.073, 0.064 ) * ( 0.75 + 0.5 * twig ), vTreeTwig );
}`,
      );
  });
}

/**
 * The far crowns: leaf clumps from world-space noise (as bump and color
 * variation), and ragged crown edges cut where the surface turns away from
 * the eye, so crowns read as leaves rather than smooth blobs. Hidden where the
 * near and mid trees stand.
 */
function farCrownMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  patchMaterial(material, 'foliage', (shader) => {
    shader.uniforms.treeBare = treeUniforms.treeBare;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLeafPos;\nvarying float vLeafy;\nuniform float treeBare;\nvarying float vFarBare;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
// A deciduous tree's crown carries 2 on its blue (trees.ts): bare in winter.
vFarBare = 0.0;
#ifdef USE_INSTANCING_COLOR
if ( instanceColor.b > 1.5 ) {
	vColor.b = color.b * ( instanceColor.b - 2.0 );
	vFarBare = treeBare;
}
#endif
vec4 leafWorld = modelMatrix * vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
leafWorld = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
#endif
vLeafPos = leafWorld.xyz;
vLeafy = color.g > color.r * 1.05 ? 1.0 : 0.0;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLeafPos;\nvarying float vLeafy;\nvarying float vFarBare;\n#define SNOW_BARE ( vLeafy * vFarBare )\n${NOISE}`)
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `#include <clipping_planes_fragment>
float leafClump = treeNoise( vLeafPos * 2.0 ) * 0.45 + treeNoise( vLeafPos * 5.0 ) * 0.33 + treeNoise( vLeafPos * 11.0 ) * 0.22;
if ( vLeafy > 0.5 ) {
	float facing = abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) );
	if ( leafClump < ( 1.0 - facing ) * 0.85 - 0.1 ) discard;
	// Bare in winter: the crown thins to a see-through haze of twigs.
	if ( vFarBare > 0.0 && leafClump < 0.52 * vFarBare ) discard;
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if ( vLeafy > 0.5 ) diffuseColor.rgb *= mix( vec3( 0.72, 0.74, 0.8 ), vec3( 1.22, 1.2, 1.02 ), leafClump );
if ( vLeafy > 0.5 && vFarBare > 0.0 ) diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.1, 0.088, 0.077 ) * ( 0.7 + 0.6 * leafClump ), vFarBare );`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
if ( vLeafy > 0.5 ) {
	// Bump from the clump noise (Mikkelsen's surface-gradient method).
	vec3 sp = - vViewPosition;
	vec3 sx = dFdx( sp );
	vec3 sy = dFdy( sp );
	vec2 dh = vec2( dFdx( leafClump ), dFdy( leafClump ) ) * 1.3;
	vec3 r1 = cross( sy, normal );
	vec3 r2 = cross( normal, sx );
	float det = dot( sx, r1 );
	vec3 bumped = abs( det ) * normal - sign( det ) * ( dh.x * r1 + dh.y * r2 );
	normal = dot( bumped, bumped ) > 1e-20 ? normalize( bumped ) : normal;
}`,
      );
  });
  addLampLight(material, { perVertex: true, strength: 0.5 });
  addCutout(material);
  return material;
}
