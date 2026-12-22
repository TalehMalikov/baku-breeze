import { DataTexture, FloatType, MeshDepthMaterial, MeshStandardMaterial, NearestFilter, RGBAFormat } from 'three';
import { QUALITY } from '../render/quality';
import { addLampLight } from '../render/lampLight';
import { patchMaterial } from '../render/patches';
import { HEAD, HEMS, J, LIMB, POSE, REGION, SIT_HIP, STYLE, WEAR } from './peopleBody';

/**
 * How the people move and look: a vertex shader that dresses and poses the
 * body (coat lengths, down jackets puffed out in quilted channels, hair raised
 * from the scalp, builds, bellies; walking with the arms swinging and the feet
 * planted, standing, chatting, sitting, leaning, photographing), and fabric
 * shading per garment: matte wool with a soft rim, glossy quilted down, creased
 * leather, faded denim, knit, polished shoes on their soles, and faces painted
 * on the head's relief.
 */

const f = (v: number) => v.toFixed(4);

/**
 * Bodies knocked down by a car (knockdowns.ts) are posed from this texture, a row of six texels each: the
 * ragdoll pose, its row in place of the stride (iAnim.z). After the ragdolls' rows, those of the people
 * lying dead (crash/bodies.ts). Shared by every people material.
 */
export const RAG_SLOTS = 8;
export const BODY_SLOTS = QUALITY.low ? 24 : 40;
const ragTexture = new DataTexture(new Float32Array((RAG_SLOTS + BODY_SLOTS) * 24), 6, RAG_SLOTS + BODY_SLOTS, RGBAFormat, FloatType);
ragTexture.minFilter = ragTexture.magFilter = NearestFilter;
ragTexture.needsUpdate = true;
export const ragUniform = {
  value: ragTexture,
  /** Writes a pose (24 joint values) into a row. */
  set(row: number, values: Float32Array): void {
    (ragTexture.image.data as Float32Array).set(values, row * 24);
    ragTexture.needsUpdate = true;
  },
};
const style = (k: keyof typeof STYLE) => `pStyle( ${STYLE[k][0]}, ${STYLE[k][1]} )`;
const wears = (k: keyof typeof WEAR) => `pWears( ${WEAR[k]} )`;
const isLimb = (k: keyof typeof LIMB) => `( abs( limb - ${f(LIMB[k])} ) < 0.5 )`;
const isRegion = (k: keyof typeof REGION) => `( abs( region - ${f(REGION[k])} ) < 0.5 )`;

/**
 * Per-person data the shader reads: four sRGB colors packed as 24-bit integers
 * in each of iColA (top, bottom, hair, accent) and iColB (shoes, skin, bag,
 * legwear under a skirt); iAnim (walk phase, pose, stride amplitude or the
 * seat's height, a running clock in seconds); iBody (wear mask, style bits,
 * girth, child 0..1). Exported for the intro's traveller, whose hair and clothes
 * are posed with the same code.
 */
export const PARS = /* glsl */ `
attribute vec3 aPart;
attribute vec4 iColA;
attribute vec4 iColB;
attribute vec4 iAnim;
attribute vec4 iBody;
uniform highp sampler2D pRag;
const float P_HEMS[ 6 ] = float[ 6 ]( ${HEMS.map(f).join(', ')} );
const float P_HAIR[ 4 ] = float[ 4 ]( 1.535, 1.47, 1.4, 1.32 );
const float P_PUFF[ 4 ] = float[ 4 ]( 0.006, 0.024, 0.003, 0.005 );
mat3 pRotX( float a ) { float c = cos( a ); float s = sin( a ); return mat3( 1.0, 0.0, 0.0, 0.0, c, s, 0.0, - s, c ); }
mat3 pRotY( float a ) { float c = cos( a ); float s = sin( a ); return mat3( c, 0.0, - s, 0.0, 1.0, 0.0, s, 0.0, c ); }
mat3 pRotZ( float a ) { float c = cos( a ); float s = sin( a ); return mat3( c, s, 0.0, - s, c, 0.0, 0.0, 0.0, 1.0 ); }
bool pWears( int bit ) { return ( ( int( iBody.x + 0.5 ) >> bit ) & 1 ) == 1; }
int pStyle( int shift, int bits ) { return ( int( iBody.y + 0.5 ) >> shift ) & ( ( 1 << bits ) - 1 ); }
void pTurn( inout vec3 p, inout mat3 R, mat3 M, vec3 c ) { p = c + M * ( p - c ); R = M * R; }
float pBump( float x, float c, float w ) { float d = x - c; d -= 6.2831853 * floor( d / 6.2831853 + 0.5 ); return exp( - d * d / ( w * w ) ); }
float pSq( float x ) { return x * x; }
float pAtan( float y, float x ) { return abs( x ) + abs( y ) < 1e-6 ? 0.0 : atan( y, x ); }

/** Where the hair meets the face and neck, as an elevation on the head for each bearing (0 the front). */
float pHairline( float az, float male ) {
	float a = abs( az );
	return mix( 0.5 + 0.1 * male, - 0.56, smoothstep( 0.35, 2.9, a ) ) + 0.24 * exp( - pSq( ( a - 1.62 ) / 0.33 ) ) + 0.06 * male * exp( - pSq( ( a - 0.75 ) / 0.25 ) );
}
/** 0..1: how much of the scalp at q (head-relative, unit-ish) is under hair. */
float pHairMask( vec3 q, float soft, float male ) {
	float l = max( length( q ), 1e-4 );
	return smoothstep( - soft, soft, q.y / l - pHairline( pAtan( q.x, - q.z ), male ) );
}

/** The knee's bend through a stride (0 straight; negative bends it). */
float pKnee( float ph, float amp ) {
	return - ( ( 0.12 + 2.0 * amp ) * pBump( ph, - 0.95, 0.72 ) + 0.45 * amp * pBump( ph, 2.0, 0.45 ) );
}
/** The foot's angle to the ground through a stride: toes up at heel strike, heel up as it pushes off. */
float pFoot( float ph, float amp ) {
	float k = amp / 0.35;
	return k * ( 0.22 * pBump( ph, 1.57, 0.4 ) - 0.55 * pBump( ph, - 1.85, 0.42 ) + 0.1 * pBump( ph, 0.2, 0.5 ) );
}
/** How far below the hip joint a leg reaches (to the sole) with these angles. */
float pReach( float th, float kn, float ft ) {
	float s = sin( ft );
	return ${f(J.hip - J.knee)} * cos( th ) + ${f(J.knee - J.ankle)} * cos( th + kn ) + ${f(J.ankle)} * cos( ft ) + 0.19 * max( - s, 0.0 ) + 0.1 * max( s, 0.0 );
}

/** Dresses and poses the vertex at p (model space, normal n); R gets the rotation for its normal, obj the dressed rest position for painting. */
vec3 pPose( vec3 p, vec3 n, out mat3 R, out vec3 obj ) {
	R = mat3( 1.0 );
	obj = p;
	float wearTag = aPart.z;
	if ( wearTag > 0.5 && ! pWears( int( wearTag + 0.5 ) - 1 ) ) return vec3( 0.0 );
	if ( wearTag < - 0.5 && pWears( int( - wearTag + 0.5 ) - 1 ) ) return vec3( 0.0 );
	float region = aPart.x;
	float limb = aPart.y;
	float phase = iAnim.x;
	float pose = floor( iAnim.y + 0.5 );
	float amp = iAnim.z;
	float t = iAnim.w;
	float female = float( ${style('female')} );
	int fabric = ${style('fabric')};
	float girth = iBody.z;
	float child = iBody.w;
	float seed = fract( iColA.x * 0.000731 + iColB.y * 0.000419 + iBody.x * 0.00137 );
	bool leg = limb > 0.5 && limb < 2.5;
	bool arm = limb > 2.5 && limb < 4.5;
	bool head = ${isLimb('head')};
	bool hem = ${isLimb('hem')};
	bool neck = ${isLimb('neck')};
	bool collar = ${isLimb('collar')};
	bool trunk = limb < 0.5 || collar;
	float side = ( abs( limb - 1.0 ) < 0.5 || abs( limb - 3.0 ) < 0.5 ) ? 1.0 : - 1.0;
	float puffBase = P_PUFF[ fabric ];

	// The coat's or jacket's skirt ends at the person's hem length; long hair at its length.
	if ( hem && ${isRegion('top')} ) {
		float k = clamp( ( 1.0 - p.y ) / 0.45, 0.0, 1.0 );
		float hy = P_HEMS[ clamp( ${style('hem')}, 0, 5 ) ];
		p.y = 1.0 - k * ( 1.0 - hy );
		// Short jackets hug the hips.
		p.xz *= mix( 0.97, 1.0, smoothstep( 0.82, 0.62, hy ) );
		obj = p;
	}
	if ( head && ${isRegion('hair')} && abs( wearTag - ${f(WEAR.curtain + 1)} ) < 0.5 && p.y < 1.6 ) {
		p.y = 1.6 - ( 1.6 - p.y ) * ( 1.6 - P_HAIR[ ${style('hairLength')} ] ) / 0.27;
		obj = p;
	}
	float oy = p.y;

	// Builds: women's narrower shoulders and waists and fuller hips, girth, bellies, children's bigger heads.
	if ( trunk || hem ) {
		float wHip = exp( - pSq( ( oy - 0.88 ) / 0.1 ) );
		float wWaist = exp( - pSq( ( oy - 1.06 ) / 0.07 ) );
		float wSh = smoothstep( 1.28, 1.42, oy );
		p.x *= ( 1.0 + female * ( 0.07 * wHip - 0.075 * wWaist - 0.1 * wSh ) ) * girth;
		p.z *= girth;
		if ( p.z < - 0.02 ) {
			p.z -= float( ${style('belly')} ) * 0.02 * exp( - pSq( ( oy - 1.06 ) / 0.13 ) ) * smoothstep( 0.17, 0.05, abs( p.x ) );
			p.z -= female * 0.016 * exp( - pSq( ( oy - 1.27 ) / 0.07 ) ) * smoothstep( 0.16, 0.07, abs( p.x ) );
		}
	}
	float shoulderX = ${f(J.shoulderX)} * mix( 1.0, 0.9, female ) * girth;
	if ( arm ) p.x += side * ( shoulderX - ${f(J.shoulderX)} );
	if ( leg && ${isRegion('bottom')} ) {
		// Skinny jeans and leggings hug the leg below the hip; heavier people have heavier legs.
		int lk = ${style('legs')};
		float k = girth * mix( 1.0, 0.95, female ) * ( lk >= 2 ? mix( 1.0, 0.84, smoothstep( 0.92, 0.62, oy ) ) : 1.0 );
		vec2 c = vec2( side * ${f(J.hipX)}, 0.012 );
		p.xz = c + ( p.xz - c ) * k;
		if ( ${wears('boots')} && oy < 0.45 ) p.xz += n.xz * 0.008;
	}
	if ( leg && ${isRegion('shoes')} && ${style('shoes')} == 2 ) p += n * 0.004 * smoothstep( 0.03, 0.0, oy );

	// Clothes have thickness: down jackets puff out in stitched channels, the collar stands up on them and folds down on coats.
	if ( collar ) {
		float h = fabric == 1 ? 0.82 : fabric == 2 ? 0.66 : 0.48;
		float k = clamp( ( oy - 1.49 ) / 0.09, 0.0, 1.0 );
		p.y = 1.49 + ( p.y - 1.49 ) * h;
		vec2 c = vec2( 0.0, 0.012 );
		p.xz = c + ( p.xz - c ) * ( 1.0 + k * ( fabric == 0 ? 0.32 : fabric == 3 ? 0.06 : 0.0 ) );
		oy = p.y;
	}
	if ( ${isRegion('top')} && ( trunk || hem || arm ) ) {
		float puff = puffBase;
		if ( fabric == 1 ) puff *= collar ? 0.45 : ( arm ? 0.68 : 1.0 ) * ( 0.6 + 0.4 * sqrt( abs( sin( oy * 28.0 ) ) ) );
		p += n * puff;
	}
	if ( ( ${isRegion('bag')} || ${isRegion('accent')} || ${isRegion('fur')} ) && trunk ) {
		vec2 d = p.xz - vec2( 0.0, 0.01 );
		float l = length( d );
		if ( l > 1e-4 ) p.xz += d / l * puffBase * ( fabric == 1 ? 1.1 : 1.0 );
	}

	// The head: a child's is bigger for its body; hair is raised off the scalp (flatter under a hat), a beard off the jaw.
	if ( head || neck ) {
		vec3 hc = vec3( 0.0, ${f(HEAD.y)}, 0.0 );
		if ( head && ${isRegion('skin')} && abs( wearTag ) < 0.5 ) {
			vec3 q = ( p - hc ) / vec3( ${f(HEAD.rx)}, ${f(HEAD.ry)}, ${f(HEAD.rz)} );
			float e = q.y / max( length( q ), 1e-4 );
			if ( ${wears('hair')} ) {
				bool hat = ${wears('beanie')} || ${wears('cap')} || ${wears('flatCap')} || ${wears('headscarf')} || ${wears('hoodUp')};
				float thick = female > 0.5 ? 0.009 + 0.009 * smoothstep( 0.1, 0.9, e ) : 0.0035 + 0.0125 * smoothstep( 0.35, 0.95, e );
				float hl = q.y / max( length( q ), 1e-4 ) - pHairline( pAtan( q.x, - q.z ), 1.0 - female );
				p += n * thick * ( hat ? 0.2 : 1.0 ) * smoothstep( - 0.04, 0.3, hl );
			}
			int beard = ${style('beard')};
			if ( beard == 2 ) p += n * 0.006 * smoothstep( - 0.1, - 0.45, e ) * smoothstep( 0.4, - 0.2, q.z );
		}
		vec3 pivot = vec3( 0.0, ${f(J.neck)}, - 0.01 );
		p = pivot + ( p - pivot ) * ( 1.0 + 0.3 * child ) * mix( 1.0, 0.96, female );
	}

	// The pose: joint angles in radians (forward is positive).
	float thR = 0.0, thL = 0.0, knR = 0.0, knL = 0.0, ftR = 0.0, ftL = 0.0;
	float upper = 0.04, fore = 0.2, abd = 0.07, add = 0.0;
	float yaw = 0.0, pitch = 0.0, lean = 0.0, twist = 0.0, sway = 0.0, bob = 0.0;
	float abR = 0.0, abL = 0.0, twR = 0.0, twL = 0.0, roll = 0.0;
	bool sit = abs( pose - ${f(POSE.sit)} ) < 0.5;
	bool rag = abs( pose - ${f(POSE.rag)} ) < 0.5;
	bool walk = pose < 0.5;
	float idle = sin( t * 0.37 + seed * 6.28 );
	float glance = sin( t * 0.23 + seed * 17.0 );
	bool pockets = ${wears('pockets')};
	if ( fabric == 1 ) abd += 0.05;
	if ( rag ) {
		// Knocked down: every angle from the ragdoll (knockdowns.ts), legs spread and twisted at the hips, the chest bent sideways too.
		int b = int( amp + 0.5 );
		vec4 r0 = texelFetch( pRag, ivec2( 0, b ), 0 );
		vec4 r1 = texelFetch( pRag, ivec2( 1, b ), 0 );
		vec4 r2 = texelFetch( pRag, ivec2( 2, b ), 0 );
		vec4 r3 = texelFetch( pRag, ivec2( 3, b ), 0 );
		vec4 r4 = texelFetch( pRag, ivec2( 4, b ), 0 );
		vec4 r5 = texelFetch( pRag, ivec2( 5, b ), 0 );
		thR = r0.x; thL = r0.y; knR = r0.z; knL = r0.w;
		abR = r1.x; abL = r1.y; twR = r1.z; twL = r1.w;
		ftR = r2.x; ftL = r2.y;
		upper = side > 0.0 ? r2.z : r2.w;
		fore = side > 0.0 ? r3.x : r3.y;
		abd = ( side > 0.0 ? r3.z : r3.w ) + ( fabric == 1 ? 0.05 : 0.0 );
		add = side > 0.0 ? r4.x : r4.y;
		lean = r4.z; twist = r4.w; roll = r5.x; yaw = r5.y; pitch = r5.z;
	} else if ( walk ) {
		// Walking: the legs swing from the hips, the knee folds as the leg comes through and gives a little as
		// the heel lands, the foot rolls heel to toe; the arms swing against the legs, the shoulders turn against
		// the hips, the body shifts over the standing leg and rides up and down so the feet stay on the ground.
		float s = sin( phase );
		thR = s * amp;
		thL = - s * amp;
		knR = pKnee( phase, amp );
		knL = pKnee( phase + PI, amp );
		ftR = pFoot( phase, amp );
		ftL = pFoot( phase + PI, amp );
		float swing = amp * ( 0.85 - 0.4 * float( ${wears('elder')} ) ) * ( 0.8 + 0.4 * seed );
		upper = - s * swing * side;
		fore = 0.16 + 0.55 * max( upper, 0.0 ) + 0.12 * amp;
		twist = s * amp * 0.16;
		sway = - cos( phase ) * 0.014 * ( amp / 0.35 );
		lean = 0.025 + amp * 0.06;
		yaw = 0.35 * glance * glance * glance;
		pitch = 0.05;
		if ( pockets ) { upper = 0.08 - 0.12 * s * side * amp; fore = 0.55; abd += 0.06; add = 0.22; }
		if ( ${wears('phone')} ) {
			if ( side > 0.0 ) { upper = 0.42; fore = 1.3; add = 0.35; abd = 0.0; }
			pitch = 0.38;
			yaw = 0.0;
		}
		if ( ${wears('handbag')} && side < 0.0 ) { upper *= 0.25; fore = 0.5; abd = 0.22; }
		if ( ${wears('shoppingBag')} && side > 0.0 ) { upper *= 0.35; fore = 0.06; abd = 0.13; }
	} else if ( sit ) {
		// Sitting: thighs along the seat, shins down to the ground (amp is the seat's height in model meters).
		thR = thL = 1.38;
		float kneeY = ${f(SIT_HIP)} - ${f(J.hip - J.knee)} * cos( 1.38 );
		float shin = acos( clamp( ( kneeY + amp ) / ${f(J.knee)}, 0.0, 1.0 ) );
		knR = shin + 0.08 * idle - 1.38;
		knL = shin - 0.08 * idle - 1.38;
		ftR = ftL = 0.0;
		upper = 0.3;
		fore = 0.95;
		abd = 0.12;
		lean = - 0.08;
		yaw = 0.5 * glance;
		pitch = 0.08;
		if ( ${wears('phone')} ) {
			upper = side > 0.0 ? 0.25 : 0.2;
			fore = side > 0.0 ? 1.35 : 1.25;
			add = side > 0.0 ? 0.32 : 0.38;
			pitch = 0.5;
			yaw = 0.0;
			lean = 0.05;
		} else if ( pockets ) { upper = 0.15; fore = 0.6; add = 0.2; }
	} else {
		// Standing: the weight shifts from foot to foot, the head turns now and then.
		float w = idle;
		sway = 0.022 * w;
		thR = 0.05 * max( 0.0, - w );
		thL = 0.05 * max( 0.0, w );
		knR = - 0.15 * max( 0.0, - w );
		knL = - 0.15 * max( 0.0, w );
		yaw = 0.5 * glance;
		if ( pockets ) { upper = 0.1; fore = 0.55; abd += 0.06; add = 0.22; }
		if ( abs( pose - ${f(POSE.chat)} ) < 0.5 ) {
			// Chatting: one hand comes up to make a point, a nod.
			float g = pow( max( 0.0, sin( t * 0.9 + seed * 9.0 ) ), 3.0 );
			if ( side > 0.0 && ! pockets ) { upper = 0.1 + 0.35 * g; fore = 0.3 + 1.05 * g; add = 0.25 * g; }
			yaw = 0.18 * glance;
			pitch = 0.05 + 0.07 * sin( t * 1.7 ) * g;
		} else if ( abs( pose - ${f(POSE.rail)} ) < 0.5 ) {
			// At the balustrade, hands on the rail, looking out to sea.
			upper = 0.52;
			fore = 0.2;
			abd = 0.0;
			add = 0.12;
			lean = 0.16;
			yaw = 0.35 * glance;
			pitch = 0.12;
		} else if ( abs( pose - ${f(POSE.photo)} ) < 0.5 ) {
			// Holding a phone up in front of the face to take a picture.
			upper = 1.2;
			fore = 1.3;
			add = 0.42;
			abd = 0.0;
			yaw = 0.0;
			pitch = 0.04;
			sway *= 0.4;
		} else if ( abs( pose - ${f(POSE.phone)} ) < 0.5 ) {
			upper = side > 0.0 ? 0.4 : 0.3;
			fore = side > 0.0 ? 1.3 : 1.15;
			add = side > 0.0 ? 0.33 : 0.4;
			abd = 0.0;
			pitch = 0.45;
			yaw = 0.0;
		} else if ( abs( pose - ${f(POSE.look)} ) < 0.5 ) {
			// Looking up at a landmark.
			pitch = - 0.32;
			yaw = 0.25 * glance;
		}
	}
	if ( ${wears('elder')} && ! rag ) { lean += 0.11; pitch -= 0.06; }
	// The standing leg reaches the ground: the body rides down as the legs spread.
	if ( ! sit && ! rag ) bob = max( pReach( thR, knR, ftR ), pReach( thL, knL, ftL ) ) - ${f(J.hip)};

	if ( leg ) {
		float th = side > 0.0 ? thR : thL;
		float kn = side > 0.0 ? knR : knL;
		float ft = side > 0.0 ? ftR : ftL;
		if ( ${isRegion('shoes')} ) pTurn( p, R, pRotX( ft - kn - th ), vec3( 0.0, ${f(J.ankle)}, 0.025 ) );
		pTurn( p, R, pRotX( kn * smoothstep( ${f(J.knee + 0.06)}, ${f(J.knee - 0.06)}, oy ) ), vec3( 0.0, ${f(J.knee)}, 0.01 ) );
		if ( rag ) pTurn( p, R, pRotX( th ) * pRotZ( side > 0.0 ? abR : abL ) * pRotY( side > 0.0 ? twR : twL ), vec3( side * ${f(J.hipX)}, ${f(J.hip)}, 0.0 ) );
		else pTurn( p, R, pRotX( th ), vec3( 0.0, ${f(J.hip)}, 0.0 ) );
	} else if ( hem ) {
		if ( sit ) {
			if ( oy < ${f(J.knee)} ) pTurn( p, R, pRotX( knR ), vec3( 0.0, ${f(J.knee)}, 0.01 ) );
			pTurn( p, R, pRotX( thR ), vec3( 0.0, ${f(J.hip)}, 0.0 ) );
		} else {
			// The skirt's panels swing with the leg behind them, the front pushed out by the knees.
			float th = mix( thL, thR, smoothstep( - 0.07, 0.07, p.x ) );
			pTurn( p, R, pRotX( th * 0.8 * smoothstep( 0.98, 0.6, oy ) ), vec3( 0.0, ${f(J.hip)}, 0.0 ) );
			if ( walk ) p.z += sign( p.z ) * abs( sin( phase ) ) * amp * 0.32 * max( ${f(J.hip)} - oy, 0.0 );
		}
	} else if ( trunk && ${isRegion('bottom')} && oy < ${f(J.hip)} ) {
		// The seat of the trousers follows each thigh a little.
		float th = p.x > 0.0 ? thR : thL;
		pTurn( p, R, pRotX( th * 0.55 * smoothstep( ${f(J.hip)}, 0.79, oy ) * smoothstep( 0.015, 0.07, abs( p.x ) ) ), vec3( 0.0, ${f(J.hip)}, 0.0 ) );
	} else if ( arm ) {
		pTurn( p, R, pRotX( fore * smoothstep( ${f(J.elbow + 0.05)}, ${f(J.elbow - 0.05)}, oy ) ), vec3( 0.0, ${f(J.elbow)}, 0.02 ) );
		float w = mix( 0.5, 1.0, smoothstep( 1.49, 1.4, oy ) );
		pTurn( p, R, pRotY( add * side * w ) * pRotZ( abd * side * w ) * pRotX( upper * w ), vec3( side * shoulderX, ${f(J.shoulder)}, 0.0 ) );
	} else if ( head || neck ) {
		float w = head ? 1.0 : smoothstep( 1.48, 1.6, oy );
		pTurn( p, R, pRotY( yaw * w ) * pRotX( - pitch * w ), vec3( 0.0, ${f(J.neck)}, - 0.01 ) );
	}
	// The upper body leans and turns at the hips, blending in above the waist.
	float wu = ( arm || head || neck ) ? 1.0 : ( trunk && ! ${isRegion('bottom')} ) ? smoothstep( 0.9, 1.12, oy ) : 0.0;
	if ( wu > 0.0 ) pTurn( p, R, pRotY( twist * wu ) * pRotZ( roll * wu ) * pRotX( - lean * wu ), vec3( 0.0, ${f(J.hip)}, 0.0 ) );
	p.x += sway * smoothstep( 0.15, 0.85, oy );
	p.y += bob;
	if ( sit ) p.y -= ${f(J.hip - SIT_HIP)};
	return p;
}`;

/** Packs region, limb, wear tag and a per-person seed for the fragment shader. */
const VARYINGS = /* glsl */ `
varying vec3 vPersonColor;
varying vec3 vPersonObj;
// The same at all three corners of a triangle. Not flat: flat varyings make ANGLE's Direct3D 11
// backend (Chrome on Windows) draw through a geometry shader, which tripled the people's cost.
varying vec4 vPersonPart;
varying vec2 vPersonBits; // the few things worn that the fragment shader needs (small, so exact), the style bits
varying vec3 vPersonHair;`;

/** A cheap hash of a point. */
const HASH = /* glsl */ `
float pHash( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float pNoise( vec3 x ) {
	vec3 i = floor( x ); vec3 fr = fract( x ); fr = fr * fr * ( 3.0 - 2.0 * fr );
	return mix( mix( mix( pHash( i ), pHash( i + vec3( 1, 0, 0 ) ), fr.x ), mix( pHash( i + vec3( 0, 1, 0 ) ), pHash( i + vec3( 1, 1, 0 ) ), fr.x ), fr.y ),
		mix( mix( pHash( i + vec3( 0, 0, 1 ) ), pHash( i + vec3( 1, 0, 1 ) ), fr.x ), mix( pHash( i + vec3( 0, 1, 1 ) ), pHash( i + vec3( 1, 1, 1 ) ), fr.x ), fr.y ), fr.z );
}`;

/** Fragment: per-garment color details, roughness, a bump height and a fiber rim; sets pRough, pH, pSheen. */
const SHADE = /* glsl */ `
float pRough = 0.85;
float pH = 0.0;
float pSheen = 0.0;
{
	int region = int( vPersonPart.x + 0.5 );
	int limb = int( vPersonPart.y + 0.5 );
	float wearTag = vPersonPart.z;
	float seed = vPersonPart.w;
	int wearBits = int( vPersonBits.x + 0.5 );
	int styleBits = int( vPersonBits.y + 0.5 );
	vec3 o = vPersonObj;
	vec3 c = diffuseColor.rgb;
	// Fine detail fades out where it would shimmer.
	float fine = 1.0 - smoothstep( 0.003, 0.012, length( fwidth( o ) ) );
	int fabric = ( styleBits >> ${STYLE.fabric[0]} ) & 3;
	if ( region == ${REGION.skin} && limb == ${LIMB.head} && abs( wearTag ) < 0.5 ) {
		// The face, on the head's relief: soft eye sockets, small brown eyes under a lash line, brows, lips,
		// cheeks reddened by the cold, a beard or stubble on men, and the hair painted onto the scalp.
		vec3 q = o - vec3( 0.0, ${f(HEAD.y)}, 0.0 );
		vec3 hair = vPersonHair;
		float female = float( styleBits & 1 );
		float front = smoothstep( - 0.035, - 0.065, q.z );
		float ax = abs( q.x );
		vec2 sk = vec2( ax - 0.031, q.y + 0.001 );
		c *= 1.0 - 0.16 * front * exp( - dot( sk / vec2( 0.021, 0.015 ), sk / vec2( 0.021, 0.015 ) ) );
		vec2 ey = vec2( ax - 0.0305, q.y - 0.002 );
		float almond = length( ey / vec2( 0.011, 0.0044 + 0.001 * sign( ey.y ) ) );
		float open = ( 1.0 - smoothstep( 0.8, 1.0, almond ) ) * front;
		float iris = 1.0 - smoothstep( 0.0042, 0.0057, length( ey - vec2( 0.0005, - 0.0004 ) ) );
		vec3 eye = mix( mix( c * 0.85, vec3( 0.5, 0.47, 0.44 ), 0.35 ), vec3( 0.04, 0.025, 0.016 ), iris );
		c = mix( c, eye, open );
		float lash = smoothstep( 0.7, 0.95, almond ) * ( 1.0 - smoothstep( 1.0, 1.22, almond ) ) * step( 0.0, ey.y ) * front;
		c = mix( c, c * 0.28, lash * ( 0.55 + 0.35 * female ) );
		float by = q.y - 0.02 - 0.004 * ( 1.0 - pSq( ( ax - 0.033 ) / 0.022 ) );
		float brow = smoothstep( 0.0038 - 0.0008 * female, 0.0018, abs( by ) ) * smoothstep( 0.009, 0.014, ax ) * smoothstep( 0.057, 0.048, ax ) * front;
		c = mix( c, hair * 0.85, brow * 0.85 );
		float nostril = exp( - dot( vec2( ax - 0.0085, q.y + 0.033 ) / 0.0045, vec2( ax - 0.0085, q.y + 0.033 ) / 0.0045 ) ) * smoothstep( - 0.09, - 0.1, q.z );
		c *= 1.0 - 0.55 * nostril;
		vec2 lp = vec2( q.x / ( 0.021 - 0.001 * female ), ( q.y + 0.057 ) / ( q.y + 0.057 > 0.0 ? 0.0058 : 0.0075 ) );
		float lips = ( 1.0 - smoothstep( 0.75, 1.0, length( lp ) ) ) * front;
		c = mix( c, c * mix( vec3( 0.9, 0.7, 0.68 ), vec3( 0.82, 0.52, 0.52 ), female * step( 0.6, seed ) ), lips );
		c *= 1.0 - 0.5 * lips * smoothstep( 0.0016, 0.0004, abs( q.y + 0.057 ) ) * smoothstep( 1.0, 0.7, abs( lp.x ) );
		c *= mix( vec3( 1.0 ), vec3( 1.05, 0.93, 0.91 ), front * exp( - dot( vec2( ax - 0.046, q.y + 0.024 ) / 0.024, vec2( ax - 0.046, q.y + 0.024 ) / 0.024 ) ) );
		int beard = ( styleBits >> ${STYLE.beard[0]} ) & 3;
		if ( beard > 0 ) {
			float az = abs( pAtan( q.x, - q.z ) );
			float jaw = smoothstep( - 0.022, - 0.04, q.y ) * smoothstep( 1.9, 1.5, az ) * ( 1.0 - lips );
			float ty = q.y + 0.045 + 0.006 * smoothstep( 0.012, 0.03, ax );
			float tache = smoothstep( 0.033, 0.026, ax ) * smoothstep( 0.0065, 0.004, abs( ty ) ) * front;
			float side = smoothstep( 0.0, - 0.02, q.y ) * smoothstep( 1.25, 1.45, az ) * smoothstep( 1.85, 1.6, az );
			float m = beard == 3 ? max( tache, 0.35 * max( jaw, side ) ) : max( max( jaw, tache ), side );
			c = mix( c, hair * ( 0.75 + 0.3 * pNoise( o * 900.0 ) ), m * ( beard == 1 ? 0.42 : 0.88 ) );
		}
		if ( ( wearBits & 1 ) != 0 ) {
			vec3 qn = q / vec3( ${f(HEAD.rx)}, ${f(HEAD.ry)}, ${f(HEAD.rz)} );
			float jitter = ( pNoise( o * 300.0 ) - 0.5 ) * 0.06;
			float male = 1.0 - female;
			float hm = pHairMask( qn + vec3( 0.0, jitter, 0.0 ), 0.02 + 0.03 * male, male );
			// Men's short sides and back fade into the skin.
			float el = qn.y / max( length( qn ), 1e-4 ) - pHairline( pAtan( qn.x, - qn.z ), male );
			hm *= mix( 1.0, mix( 0.5, 1.0, smoothstep( 0.02, 0.3, el ) ), male );
			// A parting on top.
			int part = ( styleBits >> ${STYLE.part[0]} ) & 3;
			float px = part == 0 ? 0.0 : part == 1 ? - 0.025 : 0.025;
			float parting = part < 3 ? smoothstep( 0.0025, 0.0, abs( q.x - px ) ) * smoothstep( - 0.03, - 0.06, - q.y ) * smoothstep( 0.05, - 0.04, q.z ) * female : 0.0;
			float strands = pNoise( vec3( pAtan( q.x, - q.z ) * 30.0, q.y * 6.0, 0.0 ) );
			c = mix( c, hair * ( 0.8 + 0.4 * strands ) * ( 1.0 - 0.4 * parting ), hm );
			pRough = mix( 0.6, 0.5, hm );
			pH = hm * strands * 0.0004;
		} else pRough = 0.5;
	} else if ( region == ${REGION.skin} || ( region == ${REGION.hand} && ( wearBits & 2 ) == 0 ) ) {
		pRough = 0.58;
		if ( region == ${REGION.hand} ) {
			// Fingers.
			float fz = fract( ( o.z + 0.03 ) * 95.0 );
			c *= 1.0 - 0.18 * smoothstep( 0.79, 0.76, o.y ) * smoothstep( 0.12, 0.0, abs( fz - 0.5 ) - 0.38 ) * fine;
		}
	} else if ( region == ${REGION.hand} ) {
		pRough = 0.5; // leather or knit gloves
	} else if ( region == ${REGION.top} || region == ${REGION.fur} && ( wearBits & 4 ) == 0 ) {
		bool body = limb == ${LIMB.trunk} || limb == ${LIMB.hem};
		bool front = body && o.z < - 0.045;
		if ( fabric == 1 ) {
			// Down: a nylon shell with a soft sheen, stitched into channels.
			float ch = abs( sin( o.y * 28.0 ) );
			float seam = 1.0 - smoothstep( 0.0, 0.3, ch );
			pRough = mix( 0.52, 0.8, seam );
			pH = 0.0045 * sqrt( ch ) + 0.0007 * pNoise( o * vec3( 70.0, 25.0, 70.0 ) ) * fine;
			c *= ( 0.92 + 0.08 * ch ) * ( 1.0 - 0.32 * seam );
		} else if ( fabric == 2 ) {
			// Leather: smooth and a little glossy, creased.
			// Creases gather at the elbows and the waist.
			float cr = pNoise( o * 48.0 ) * ( 0.4 + 0.6 * exp( - pSq( ( o.y - 1.13 ) / 0.08 ) ) + 0.5 * exp( - pSq( ( o.y - 1.0 ) / 0.06 ) ) );
			pRough = 0.44 + 0.12 * cr;
			pH = 0.0009 * cr * fine;
			c *= 0.95 + 0.1 * pNoise( o * 14.0 );
		} else if ( fabric == 0 ) {
			// Wool: matte, with a soft rim of fibers.
			pRough = 0.95;
			pSheen = 0.45;
			c *= 0.94 + 0.12 * pNoise( o * 160.0 ) * fine;
		} else {
			// Knit or fleece: ribbed.
			pRough = 0.92;
			pSheen = 0.3;
			pH = 0.0005 * abs( sin( pAtan( o.x, - o.z ) * 70.0 ) ) * fine;
		}
		if ( front && o.y < 1.47 ) {
			if ( fabric == 0 ) {
				// The coat's front edge, a little right of the middle, with its buttons; welt pockets on the hips.
				float edge = smoothstep( 0.003, 0.0, abs( o.x - 0.014 ) );
				c *= 1.0 - 0.45 * edge;
				pH -= 0.0012 * smoothstep( 0.0, 0.004, o.x - 0.014 );
				vec2 b = vec2( o.x + 0.02, fract( ( o.y - 0.98 ) / 0.11 ) * 0.11 - 0.055 );
				float button = smoothstep( 0.0085, 0.0065, length( b ) ) * step( 0.86, o.y ) * step( o.y, 1.4 );
				c = mix( c, c * 0.35, button );
				pH += 0.0015 * button;
				// The lapels: a darker V from the collar to the chest.
				float v = abs( abs( o.x ) - ( 1.48 - o.y ) * 0.5 );
				c *= 1.0 - 0.3 * smoothstep( 0.004, 0.0, v ) * step( 1.28, o.y );
			} else {
				// A zip up the middle.
				float zip = smoothstep( 0.0045, 0.0018, abs( o.x ) );
				c = mix( c, vec3( 0.025 ), 0.85 * zip );
				pRough = mix( pRough, 0.3, zip );
			}
			float pocket = smoothstep( 0.003, 0.0, abs( o.y - 0.9 + 0.25 * ( abs( o.x ) - 0.12 ) ) ) * smoothstep( 0.08, 0.09, abs( o.x ) ) * smoothstep( 0.165, 0.155, abs( o.x ) );
			c *= 1.0 - 0.35 * pocket;
		}
		// Cuffs: a darker band at the end of the sleeve.
		if ( limb == ${LIMB.armR} || limb == ${LIMB.armL} ) c *= 1.0 - 0.18 * smoothstep( 0.93, 0.905, o.y ) * ( fabric == 3 ? 1.0 : 0.4 );
	} else if ( region == ${REGION.fur} ) {
		// Fur round the hood: fluffy, light at the tips.
		pRough = 1.0;
		pSheen = 0.8;
		float fl = pNoise( o * 420.0 );
		c *= 0.7 + 0.6 * fl;
		pH = 0.0012 * fl * fine;
	} else if ( region == ${REGION.bottom} ) {
		int lk = ( styleBits >> ${STYLE.legs[0]} ) & 3;
		bool skirtPart = limb == ${LIMB.hem};
		bool legs = limb == ${LIMB.legR} || limb == ${LIMB.legL};
		vec2 lc = vec2( sign( o.x ) * 0.09, 0.012 );
		float legFront = smoothstep( 0.0, - 0.05, o.z - lc.y );
		if ( legs && ( wearBits & 8 ) != 0 && o.y < 0.45 ) {
			pRough = 0.38;
			c *= 0.95 + 0.1 * pNoise( o * 50.0 );
		} else if ( skirtPart ) {
			pRough = 0.92;
			pSheen = 0.3;
		} else if ( lk == 1 || lk == 2 ) {
			// Denim: faded on the thighs and knees, a twill grain, the outside seam.
			pRough = 0.88;
			float fade = legFront * ( 0.55 * exp( - pSq( ( o.y - 0.72 ) / 0.14 ) ) + 0.45 * exp( - pSq( ( o.y - 0.52 ) / 0.05 ) ) );
			c *= 1.0 + 0.45 * fade + 0.12 * ( pNoise( vec3( ( o.x + o.y ) * 900.0, o.z * 900.0, 0.0 ) ) - 0.5 ) * fine;
			float seam = smoothstep( 0.004, 0.0, abs( abs( o.x - lc.x ) - 0.055 ) ) * step( abs( lc.x ), abs( o.x ) );
			c *= 1.0 + 0.2 * seam * fine;
		} else if ( lk == 3 ) {
			// Leggings and tights: a slight sheen.
			pRough = 0.55;
		} else {
			// Trousers: a pressed crease down the front of each leg.
			pRough = 0.82;
			pSheen = 0.25;
			float crease = smoothstep( 0.004, 0.0, abs( o.x - lc.x ) ) * legFront;
			pH += 0.0009 * crease;
		}
	} else if ( region == ${REGION.shoes} ) {
		int sk = ( styleBits >> ${STYLE.shoes[0]} ) & 3;
		float soleTop = sk == 1 ? 0.028 : sk == 2 ? 0.026 : 0.017;
		float sole = 1.0 - smoothstep( soleTop - 0.003, soleTop, o.y );
		vec3 soleColor = sk == 1 ? vec3( 0.72, 0.7, 0.66 ) : sk == 3 ? vec3( 0.2, 0.15, 0.1 ) : vec3( 0.025 );
		pRough = sk == 1 ? 0.75 : sk == 3 ? 0.95 : 0.32;
		if ( sk == 1 ) {
			// Laces down the instep.
			float lx = abs( o.x - sign( o.x ) * 0.088 );
			float laces = smoothstep( 0.017, 0.012, lx ) * step( 0.05, o.y ) * smoothstep( 0.03, 0.0, o.z + 0.09 ) * smoothstep( - 0.03, 0.0, o.z );
			c *= 1.0 - 0.3 * laces * step( 0.5, fract( o.z * 80.0 ) ) * fine;
		}
		c = mix( c, soleColor, sole );
		pRough = mix( pRough, 0.85, sole );
	} else if ( region == ${REGION.hair} ) {
		// Hair: strands with a soft sheen.
		float strands = pNoise( vec3( pAtan( o.x, o.z - 0.02 ) * 32.0, o.y * 5.0, 0.0 ) );
		c *= 0.78 + 0.44 * strands;
		pRough = 0.5;
		pH = 0.0005 * strands * fine;
	} else if ( region == ${REGION.accent} ) {
		bool knit = abs( wearTag - ${f(WEAR.beanie + 1)} ) < 0.5 || abs( wearTag - ${f(WEAR.scarf + 1)} ) < 0.5;
		pRough = knit ? 0.97 : abs( wearTag - ${f(WEAR.headscarf + 1)} ) < 0.5 ? 0.62 : 0.85;
		pSheen = knit ? 0.4 : 0.1;
		if ( knit ) pH = 0.0006 * abs( sin( ( pAtan( o.x, - o.z ) + o.y * 4.0 ) * 60.0 ) ) * fine;
		if ( abs( wearTag - ${f(WEAR.scarf + 1)} ) < 0.5 && ( styleBits & ${1 << STYLE.tartan[0]} ) != 0 ) {
			// A checked scarf.
			float cx = step( 0.5, fract( ( o.x + o.z ) * 22.0 ) );
			float cy = step( 0.5, fract( o.y * 22.0 ) );
			c *= mix( 0.55, 1.35, cx * cy ) * mix( vec3( 1.0 ), vec3( 0.9, 0.95, 1.2 ), ( 1.0 - cx ) * cy );
		}
	} else if ( region == ${REGION.bag} ) {
		bool paper = abs( wearTag - ${f(WEAR.shoppingBag + 1)} ) < 0.5;
		pRough = paper ? 0.9 : 0.42;
	} else if ( region == ${REGION.phone} ) {
		pRough = 0.25;
	}
	diffuseColor.rgb = c;
	pH *= fine;
}`;

/** The people's material: colors per person and region, fabric shading, faces painted on, lit by the street lamps. */
export function peopleMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 });
  m.userData.snow = 0; // winter's snow doesn't settle on people (render/snowCover.ts)
  // Lit by the street lamps they walk under (sampled a step to each side, so the lamp side is brighter).
  // Added first so its code runs after the pose below.
  addLampLight(m, { perVertex: true, strength: 0.9 });
  patchMaterial(m, 'people', (shader) => {
    shader.uniforms.pRag = ragUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
${PARS}
${VARYINGS}
vec3 pColor( float packed ) {
	vec3 c = vec3( floor( packed / 65536.0 ), mod( floor( packed / 256.0 ), 256.0 ), mod( packed, 256.0 ) ) / 255.0;
	return pow( c, vec3( 2.2 ) );
}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `#include <beginnormal_vertex>
mat3 pR;
vec3 pObj;
vec3 pPosed = pPose( position, normal, pR, pObj );
objectNormal = pR * objectNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
transformed = pPosed;
{
	float region = aPart.x;
	float limb = aPart.y;
	bool legs = limb > 0.5 && limb < 2.5;
	int r = int( region + 0.5 );
	vec3 c;
	if ( r == ${REGION.skin} ) c = pColor( iColB.y );
	else if ( r == ${REGION.top} ) c = pColor( iColA.x );
	else if ( r == ${REGION.bottom} ) c = pColor( legs && pWears( ${WEAR.skirt} ) ? iColB.w : iColA.y );
	else if ( r == ${REGION.shoes} ) c = pColor( iColB.x );
	else if ( r == ${REGION.hair} ) c = pColor( iColA.z );
	else if ( r == ${REGION.accent} ) c = pColor( iColA.w );
	else if ( r == ${REGION.bag} ) c = pColor( iColB.z );
	else if ( r == ${REGION.hand} ) c = pWears( ${WEAR.gloves} ) ? mix( vec3( 0.008 ), pColor( iColB.z ), 0.3 ) : pColor( iColB.y );
	else if ( r == ${REGION.fur} ) c = pWears( ${WEAR.fur} ) ? mix( vec3( 0.32, 0.27, 0.22 ), vec3( 0.06, 0.055, 0.05 ), step( 0.7, fract( iColA.x * 0.00037 ) ) ) : pColor( iColA.x );
	else c = vec3( 0.012 );
	// Tall boots up to the knee.
	if ( legs && r == ${REGION.bottom} && position.y < 0.45 && pWears( ${WEAR.boots} ) ) c = pColor( iColB.x );
	vPersonColor = c;
	vPersonObj = pObj;
	vPersonPart = vec4( aPart, fract( iColA.x * 0.000731 + iColB.y * 0.000419 ) );
	vPersonBits = vec2( float( pWears( ${WEAR.hair} ) ) + 2.0 * float( pWears( ${WEAR.gloves} ) ) + 4.0 * float( pWears( ${WEAR.fur} ) ) + 8.0 * float( pWears( ${WEAR.boots} ) ), iBody.y );
	vPersonHair = pColor( iColA.z );
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${VARYINGS}\n${HASH}\nfloat pSq( float x ) { return x * x; }\nfloat pAtan( float y, float x ) { return abs( x ) + abs( y ) < 1e-6 ? 0.0 : atan( y, x ); }\nfloat pHairline( float az, float male ) { float a = abs( az ); return mix( 0.5 + 0.1 * male, - 0.56, smoothstep( 0.35, 2.9, a ) ) + 0.24 * exp( - pSq( ( a - 1.62 ) / 0.33 ) ) + 0.06 * male * exp( - pSq( ( a - 0.75 ) / 0.25 ) ); }\nfloat pHairMask( vec3 q, float soft, float male ) { float l = max( length( q ), 1e-4 ); return smoothstep( - soft, soft, q.y / l - pHairline( pAtan( q.x, - q.z ), male ) ); }`,
      )
      .replace('#include <color_fragment>', `diffuseColor.rgb *= vPersonColor;\n${SHADE}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = pRough;')
      .replace(
        '#include <normal_fragment_begin>',
        /* glsl */ `#include <normal_fragment_begin>
{
	// Stitching, seams, knit and creases as a bump on the surface.
	vec3 dpx = dFdx( - vViewPosition );
	vec3 dpy = dFdy( - vViewPosition );
	float dhx = dFdx( pH );
	float dhy = dFdy( pH );
	vec3 r1 = cross( dpy, normal );
	vec3 r2 = cross( normal, dpx );
	float det = dot( dpx, r1 );
	vec3 nb = abs( det ) * normal - sign( det ) * ( dhx * r1 + dhy * r2 );
	float l2 = dot( nb, nb );
	if ( l2 > 1e-24 ) normal = nb * inversesqrt( l2 );
	// Fibers catch the light at grazing angles.
	float ndv = clamp( dot( normal, normalize( vViewPosition + vec3( 0.0, 0.0, 1e-6 ) ) ), 0.0, 1.0 );
	diffuseColor.rgb *= 1.0 + pSheen * pow( 1.0 - ndv, 3.0 );
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        // A lit phone screen.
        `#include <emissivemap_fragment>\nif ( int( vPersonPart.x + 0.5 ) == ${REGION.screen} ) totalEmissiveRadiance += vec3( 0.32, 0.4, 0.52 );`,
      );
  });
  return m;
}

/** Shadows that walk, sit and lean too, and only of what each person wears. */
export function peopleDepthMaterial(): MeshDepthMaterial {
  const m = new MeshDepthMaterial();
  patchMaterial(m, 'people-depth', (shader) => {
    shader.uniforms.pRag = ragUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nmat3 pR;\nvec3 pObj;\ntransformed = pPose( position, normal, pR, pObj );');
  });
  return m;
}
