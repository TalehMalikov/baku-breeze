import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  LatheGeometry,
  MeshDepthMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { addLampLight } from '../render/lampLight';
import { patchMaterial } from '../render/patches';

/**
 * The people's bodies: one mesh with every garment and accessory anyone might
 * wear (the parts a person doesn't have collapse to nothing in the shader), and
 * a vertex shader that poses it: walking, standing and chatting, sitting on a
 * bench, leaning on the sea balustrade, taking a photo or reading a phone.
 *
 * Model space: about 1.75 m tall, facing -Z, feet at the origin, +X to the right.
 */

// Joints, in meters.
const HIP = 0.92;
const KNEE = 0.5;
const ANKLE = 0.09;
const SHOULDER = 1.42;
const SHOULDER_X = 0.19;
const ELBOW = 1.13;
const NECK = 1.535;
/** How far a sitter's hip joint is above the seat. */
export const SIT_HIP = 0.09;

/** Body regions, colored per person. */
const SKIN = 0;
const TOP = 1;
const BOTTOM = 2;
const SHOES = 3;
const HAIR = 4;
const ACCENT = 5; // scarves, hats, headscarves
const BAG = 6;
const PHONE = 7;
const SCREEN = 8;

/** Limbs: 0 the trunk, 1-2 legs, 3-4 arms (1 and 3 on the right), 5 the head, 6 a coat's or skirt's hem. */
const TRUNK = 0;
const HEAD = 5;
const HEM = 6;

/** What someone wears or carries: bit numbers in the per-person wear mask. */
export const WEAR = {
  coat: 0, // a knee-length coat
  longHair: 1,
  shortHair: 2,
  beanie: 3,
  scarf: 4,
  backpack: 5,
  headscarf: 6,
  flatCap: 7,
  puffer: 8, // a quilted down jacket (with a coat: a long puffer coat)
  skirt: 9, // a long skirt
  handbag: 10, // a shoulder bag
  shoppingBag: 11,
  phone: 12, // a phone in the right hand
  ponytail: 13,
  bun: 14,
  boots: 15, // tall boots (shading only)
  elder: 16, // a slight stoop (pose only)
} as const;

/** Poses, read per person by the shader. */
export const POSE = { walk: 0, stand: 1, chat: 2, sit: 3, rail: 4, photo: 5, phone: 6, look: 7 } as const;

/** Tags every vertex with its region, limb and the garment bit (+1; 0 for parts everyone has). */
function tag(g: BufferGeometry, region: number, limb: number, wear = -1): BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(n.attributes)) if (name !== 'position' && name !== 'normal') n.deleteAttribute(name);
  const count = n.getAttribute('position').count;
  const part = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) part.set([region, limb, wear + 1], i * 3);
  n.setAttribute('aPart', new Float32BufferAttribute(part, 3));
  return n;
}

/** A tapered limb between two points, as a cylinder. */
function segment(a: Vector3, b: Vector3, r0: number, r1: number, sides = 8): BufferGeometry {
  const len = a.distanceTo(b);
  const g = new CylinderGeometry(r1, r0, len, sides, 1);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}

/** A solid of revolution from [radius, height] pairs, flattened front to back by `depth`. */
function lathe(profile: number[][], depth: number, sides = 12, phiStart = 0, phiLength = Math.PI * 2): BufferGeometry {
  return new LatheGeometry(
    profile.map(([r, y]) => new Vector2(r, y)),
    sides,
    phiStart,
    phiLength,
  ).scale(1, 1, depth);
}

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** One person up close, with every optional part: about 3,000 triangles, most of them collapsed. */
export function personGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, region: number, limb: number, wear = -1) => parts.push(tag(g, region, limb, wear));
  for (const [sx, leg, arm] of [
    [1, 1, 3],
    [-1, 2, 4],
  ]) {
    // Legs: thigh, a knee that stays round as it bends, shin, and a winter shoe.
    add(segment(v(sx * 0.095, HIP + 0.02, 0), v(sx * 0.09, KNEE, 0.01), 0.086, 0.062), BOTTOM, leg);
    add(new SphereGeometry(0.061, 8, 6).translate(sx * 0.09, KNEE, 0.01), BOTTOM, leg);
    add(segment(v(sx * 0.09, KNEE, 0.01), v(sx * 0.088, ANKLE, 0.025), 0.059, 0.044), BOTTOM, leg);
    // A shoe: low and slim, the toe well ahead of the ankle, the heel just behind it.
    add(new SphereGeometry(1, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.047, 0.082, 0.128).translate(sx * 0.088, 0.014, -0.06), SHOES, leg);
    add(new BoxGeometry(0.092, 0.016, 0.262).translate(sx * 0.088, 0.008, -0.06), SHOES, leg);
    // Arms: sleeve, a round elbow, forearm, then a hand.
    add(segment(v(sx * SHOULDER_X, SHOULDER, 0), v(sx * 0.212, ELBOW, 0.02), 0.062, 0.05), TOP, arm);
    add(new SphereGeometry(0.05, 8, 5).translate(sx * 0.212, ELBOW, 0.02), TOP, arm);
    add(segment(v(sx * 0.212, ELBOW, 0.02), v(sx * 0.214, 0.895, -0.035), 0.049, 0.041), TOP, arm);
    add(new SphereGeometry(0.044, 8, 5).scale(0.72, 1.3, 1.05).translate(sx * 0.212, 0.845, -0.045), SKIN, arm);
    // A quilted sleeve over it for down jackets.
    add(segment(v(sx * SHOULDER_X, SHOULDER + 0.01, 0), v(sx * 0.214, ELBOW, 0.02), 0.077, 0.066), TOP, arm, WEAR.puffer);
    add(segment(v(sx * 0.214, ELBOW, 0.02), v(sx * 0.215, 0.91, -0.032), 0.066, 0.057), TOP, arm, WEAR.puffer);
  }
  // Hips in trousers, then a jacket: a shaped trunk with chest, waist and rounded shoulders.
  add(lathe([[0.001, 0.79], [0.12, 0.795], [0.151, 0.83], [0.156, 0.87], [0.148, 0.95]], 0.68), BOTTOM, TRUNK);
  add(
    lathe([[0.15, 0.835], [0.168, 0.85], [0.167, 0.95], [0.16, 1.04], [0.167, 1.14], [0.183, 1.26], [0.197, 1.35], [0.197, 1.405], [0.172, 1.46], [0.112, 1.493], [0.055, 1.508], [0.001, 1.51]], 0.64, 14),
    TOP,
    TRUNK,
  );
  add(new CylinderGeometry(0.048, 0.054, 0.1, 8).translate(0, 1.545, 0), SKIN, TRUNK);
  // The head: skull, a jaw, nose, ears and brows (eyes and mouth are painted on).
  add(new SphereGeometry(0.104, 14, 10).scale(0.88, 1.1, 0.98).translate(0, 1.668, -0.004), SKIN, HEAD);
  add(new SphereGeometry(0.058, 10, 6).scale(1.2, 0.85, 1.0).translate(0, 1.603, -0.04), SKIN, HEAD);
  add(new CylinderGeometry(0.004, 0.016, 0.042, 4).rotateX(0.5).translate(0, 1.648, -0.106), SKIN, HEAD);
  for (const sx of [1, -1]) {
    add(new SphereGeometry(1, 6, 4).scale(0.012, 0.028, 0.021).translate(sx * 0.092, 1.655, 0.0), SKIN, HEAD);
    add(new BoxGeometry(0.034, 0.008, 0.01).rotateZ(sx * -0.12).translate(sx * 0.035, 1.688, -0.1), HAIR, HEAD); // brows
  }
  // Hair. Short: a cap cut above the ears and brow. Long: falling behind the shoulders.
  const cap = (k: number) => new SphereGeometry(0.111 * k, 14, 6, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(0.93, 1.05, 1.04).rotateX(-0.3).translate(0, 1.676, 0.012);
  add(cap(1), HAIR, HEAD, WEAR.shortHair);
  add(cap(1.035), HAIR, HEAD, WEAR.longHair);
  add(lathe([[0.104, 1.71], [0.115, 1.66], [0.112, 1.6], [0.1, 1.54], [0.097, 1.49]], 0.92, 10, -1.3, 2.6).translate(0, 0, 0.018), HAIR, HEAD, WEAR.longHair);
  add(new BoxGeometry(0.2, 0.15, 0.03).rotateX(-0.12).translate(0, 1.44, 0.128), HAIR, TRUNK, WEAR.longHair);
  add(segment(v(0, 1.7, 0.1), v(0, 1.5, 0.128), 0.03, 0.02, 6), HAIR, HEAD, WEAR.ponytail);
  add(new SphereGeometry(0.046, 8, 5).translate(0, 1.735, 0.07), HAIR, HEAD, WEAR.bun);
  // A knit beanie with a turned-up band.
  add(new SphereGeometry(0.12, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.95, 1.08, 1.02).translate(0, 1.7, 0.008), ACCENT, HEAD, WEAR.beanie);
  add(new CylinderGeometry(0.118, 0.118, 0.045, 12, 1, true).scale(0.95, 1, 1.02).translate(0, 1.698, 0.008), ACCENT, HEAD, WEAR.beanie);
  // An older man's flat cap with its short brim.
  add(new SphereGeometry(0.121, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.97, 0.5, 1.1).rotateX(-0.1).translate(0, 1.722, 0.0), ACCENT, HEAD, WEAR.flatCap);
  add(new CylinderGeometry(0.078, 0.078, 0.012, 10, 1, false, Math.PI / 2, Math.PI).scale(1.15, 1, 0.75).rotateX(0.12).translate(0, 1.722, -0.088), ACCENT, HEAD, WEAR.flatCap);
  // A headscarf: wrapped round the head with the face open, draped over the neck and shoulders.
  add(new SphereGeometry(0.124, 16, 8, Math.PI * 1.5 + 0.95, Math.PI * 2 - 1.9, 0, Math.PI * 0.72).scale(0.94, 1.08, 1.04).translate(0, 1.668, 0.004), ACCENT, HEAD, WEAR.headscarf);
  add(lathe([[0.084, 1.61], [0.09, 1.55], [0.122, 1.495], [0.18, 1.45], [0.205, 1.425], [0.17, 1.41]], 0.72, 14), ACCENT, TRUNK, WEAR.headscarf);
  // A scarf wound round the neck, one end hanging down the front.
  add(new TorusGeometry(0.066, 0.03, 5, 12).rotateX(Math.PI / 2).scale(1, 1.3, 1).translate(0, 1.512, 0.0), ACCENT, TRUNK, WEAR.scarf);
  add(new BoxGeometry(0.07, 0.25, 0.016).rotateX(0.07).translate(0.05, 1.37, -0.13), ACCENT, TRUNK, WEAR.scarf);
  // A down jacket: puffy, with a stand-up collar and a hood folded down at the back.
  add(
    lathe([[0.17, 0.8], [0.193, 0.815], [0.196, 0.95], [0.19, 1.05], [0.197, 1.15], [0.21, 1.26], [0.22, 1.35], [0.216, 1.41], [0.19, 1.465], [0.13, 1.5], [0.086, 1.515], [0.083, 1.595], [0.068, 1.6]], 0.68, 16),
    TOP,
    TRUNK,
    WEAR.puffer,
  );
  add(new SphereGeometry(1, 10, 5).scale(0.13, 0.075, 0.07).translate(0, 1.515, 0.125), TOP, TRUNK, WEAR.puffer);
  // A knee-length coat's skirt (pushed out front and back by the legs as they swing).
  add(lathe([[0.192, 0.555], [0.207, 0.56], [0.197, 0.7], [0.181, 0.86], [0.17, 1.0]], 0.72, 14), TOP, HEM, WEAR.coat);
  // A long skirt down to the calves.
  add(lathe([[0.198, 0.3], [0.208, 0.305], [0.197, 0.5], [0.178, 0.75], [0.165, 0.9], [0.157, 0.98]], 0.76, 14), BOTTOM, HEM, WEAR.skirt);
  // A backpack, rounded on top, with its straps over the shoulders.
  add(new BoxGeometry(0.26, 0.3, 0.11).translate(0, 1.16, 0.17), BAG, TRUNK, WEAR.backpack);
  add(new CylinderGeometry(0.055, 0.055, 0.26, 8, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2).translate(0, 1.31, 0.17), BAG, TRUNK, WEAR.backpack);
  for (const sx of [1, -1]) add(new BoxGeometry(0.035, 0.34, 0.015).rotateX(-0.1).translate(sx * 0.09, 1.28, -0.126), BAG, TRUNK, WEAR.backpack);
  // A shoulder bag at the left hip, its strap over the shoulder.
  add(new BoxGeometry(0.07, 0.2, 0.27).translate(-0.255, 0.93, 0.07), BAG, TRUNK, WEAR.handbag);
  add(segment(v(-0.25, 1.02, 0.05), v(-0.165, 1.46, 0.0), 0.012, 0.012, 4), BAG, TRUNK, WEAR.handbag);
  // A shopping bag in the right hand, and its handles.
  add(new BoxGeometry(0.1, 0.32, 0.3).translate(0.215, 0.61, -0.05), BAG, 3, WEAR.shoppingBag);
  add(new BoxGeometry(0.012, 0.14, 0.1).translate(0.215, 0.82, -0.05), BAG, 3, WEAR.shoppingBag);
  // A phone in the right hand, its screen toward the face once the forearm comes up.
  add(new BoxGeometry(0.07, 0.145, 0.01).translate(0.205, 0.8, -0.082), PHONE, 3, WEAR.phone);
  add(new PlaneGeometry(0.062, 0.13).rotateY(Math.PI).translate(0.205, 0.8, -0.0875), SCREEN, 3, WEAR.phone);
  const g = mergeVertices(mergeGeometries(parts)!);
  g.computeBoundingSphere();
  return g;
}

/** A distant person: blocks for limbs and body, the outline of hair, coats and skirts, about 300 triangles. */
export function farPersonGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, region: number, limb: number, wear = -1) => parts.push(tag(g, region, limb, wear));
  for (const [sx, leg, arm] of [
    [1, 1, 3],
    [-1, 2, 4],
  ]) {
    add(segment(v(sx * 0.095, HIP, 0), v(sx * 0.09, KNEE, 0.01), 0.095, 0.07, 4), BOTTOM, leg);
    add(segment(v(sx * 0.09, KNEE, 0.01), v(sx * 0.088, ANKLE, 0.025), 0.068, 0.052, 4), BOTTOM, leg);
    add(new BoxGeometry(0.09, 0.08, 0.25).translate(sx * 0.088, 0.04, -0.06), SHOES, leg);
    add(segment(v(sx * SHOULDER_X, SHOULDER, 0), v(sx * 0.212, ELBOW, 0.02), 0.065, 0.055, 4), TOP, arm);
    add(segment(v(sx * 0.212, ELBOW, 0.02), v(sx * 0.214, 0.86, -0.04), 0.055, 0.045, 4), TOP, arm);
  }
  add(new BoxGeometry(0.31, 0.2, 0.21).translate(0, 0.9, 0), BOTTOM, TRUNK);
  add(lathe([[0.17, 0.85], [0.165, 1.04], [0.2, 1.36], [0.16, 1.47], [0.001, 1.5]], 0.64, 6).rotateY(Math.PI / 6), TOP, TRUNK);
  add(lathe([[0.2, 0.81], [0.2, 1.05], [0.225, 1.36], [0.15, 1.5], [0.001, 1.53]], 0.7, 6).rotateY(Math.PI / 6), TOP, TRUNK, WEAR.puffer);
  add(new IcosahedronGeometry(0.11, 0).scale(0.9, 1.1, 0.98).translate(0, 1.66, -0.005), SKIN, HEAD);
  add(new BoxGeometry(0.2, 0.09, 0.22).translate(0, 1.745, 0.012), HAIR, HEAD, WEAR.shortHair);
  add(new BoxGeometry(0.21, 0.1, 0.23).translate(0, 1.745, 0.012), HAIR, HEAD, WEAR.longHair);
  add(new BoxGeometry(0.2, 0.26, 0.08).translate(0, 1.56, 0.09), HAIR, HEAD, WEAR.longHair);
  add(new IcosahedronGeometry(0.125, 0).scale(0.95, 1.08, 1.04).translate(0, 1.67, 0.012), ACCENT, HEAD, WEAR.headscarf);
  add(new BoxGeometry(0.2, 0.08, 0.22).translate(0, 1.75, 0.01), ACCENT, HEAD, WEAR.beanie);
  add(new BoxGeometry(0.22, 0.05, 0.27).translate(0, 1.745, -0.01), ACCENT, HEAD, WEAR.flatCap);
  add(lathe([[0.2, 0.56], [0.18, 0.8], [0.17, 1.0]], 0.72, 6).rotateY(Math.PI / 6), TOP, HEM, WEAR.coat);
  add(lathe([[0.2, 0.3], [0.17, 0.7], [0.16, 0.98]], 0.76, 6).rotateY(Math.PI / 6), BOTTOM, HEM, WEAR.skirt);
  add(new BoxGeometry(0.26, 0.32, 0.12).translate(0, 1.18, 0.17), BAG, TRUNK, WEAR.backpack);
  add(new BoxGeometry(0.1, 0.3, 0.28).translate(0.215, 0.6, -0.05), BAG, 3, WEAR.shoppingBag);
  const g = mergeVertices(mergeGeometries(parts)!);
  g.computeBoundingSphere();
  return g;
}

/**
 * Per-person data the shader reads: four sRGB colors packed as 24-bit integers
 * in each of iColA (top, bottom, hair, accent) and iColB (shoes, skin, bag,
 * legwear under a skirt); iAnim (walk phase, pose, stride amplitude or the
 * seat's height, a running clock in seconds); iBody (wear mask, female 0/1,
 * girth, child 0..1).
 */
const PARS = /* glsl */ `
attribute vec3 aPart;
attribute vec4 iColA;
attribute vec4 iColB;
attribute vec4 iAnim;
attribute vec4 iBody;
mat3 pRotX( float a ) { float c = cos( a ); float s = sin( a ); return mat3( 1.0, 0.0, 0.0, 0.0, c, s, 0.0, - s, c ); }
mat3 pRotY( float a ) { float c = cos( a ); float s = sin( a ); return mat3( c, 0.0, - s, 0.0, 1.0, 0.0, s, 0.0, c ); }
mat3 pRotZ( float a ) { float c = cos( a ); float s = sin( a ); return mat3( c, s, 0.0, - s, c, 0.0, 0.0, 0.0, 1.0 ); }
bool pWears( int bit ) { return ( ( int( iBody.x + 0.5 ) >> bit ) & 1 ) == 1; }
void pTurn( inout vec3 p, inout mat3 R, mat3 M, vec3 c ) { p = c + M * ( p - c ); R = M * R; }

/** Poses the vertex at p (model space); R gets the rotation for its normal. */
vec3 pPose( vec3 p, out mat3 R ) {
	R = mat3( 1.0 );
	float region = aPart.x;
	float limb = aPart.y;
	float oy = p.y;
	float phase = iAnim.x;
	float pose = floor( iAnim.y + 0.5 );
	float amp = iAnim.z;
	float t = iAnim.w;
	float female = iBody.y;
	float girth = iBody.z;
	float seed = fract( iColA.x * 0.000731 + iColB.y * 0.000419 + iBody.x * 0.00137 );
	bool leg = limb > 0.5 && limb < 2.5;
	bool arm = limb > 2.5 && limb < 4.5;
	bool head = abs( limb - ${HEAD.toFixed(1)} ) < 0.5;
	bool hem = abs( limb - ${HEM.toFixed(1)} ) < 0.5;
	float side = ( abs( limb - 1.0 ) < 0.5 || abs( limb - 3.0 ) < 0.5 ) ? 1.0 : - 1.0;

	// Build: women's narrower shoulders and fuller hips, stockier people, children's bigger heads.
	if ( ( limb < 0.5 || hem ) && oy < 1.52 ) {
		float up = smoothstep( 1.0, 1.32, oy );
		p.x *= mix( mix( 1.0, 1.05, female ), mix( 1.0, 0.9, female ), up ) * girth;
		p.z *= girth;
	}
	float shoulderX = ${SHOULDER_X.toFixed(3)} + ( mix( 1.0, 0.9, female ) * girth - 1.0 ) * ${SHOULDER_X.toFixed(3)};
	if ( arm ) p.x += side * ( shoulderX - ${SHOULDER_X.toFixed(3)} );
	if ( head ) p = vec3( 0.0, ${NECK.toFixed(3)}, - 0.01 ) + ( p - vec3( 0.0, ${NECK.toFixed(3)}, - 0.01 ) ) * ( 1.0 + 0.3 * iBody.w ) * mix( 1.0, 0.96, female );

	// The pose: joint angles in radians (forward is positive).
	float thigh = 0.0, knee = 0.0, foot = 0.0;
	float upper = 0.04, fore = 0.18, abd = 0.06, add = 0.0;
	float yaw = 0.0, pitch = 0.0, lean = 0.0, twist = 0.0, sway = 0.0, bob = 0.0;
	bool sit = abs( pose - ${POSE.sit.toFixed(1)} ) < 0.5;
	float idle = sin( t * 0.37 + seed * 6.28 );
	float glance = sin( t * 0.23 + seed * 17.0 );
	if ( pose < 0.5 ) {
		// Walking: legs swing from the hips, the knee folds as the leg comes through, the foot
		// lands flat; arms swing against the legs, the shoulders turn a little against the hips.
		float s = sin( phase );
		thigh = s * amp * side;
		knee = - max( cos( phase + ( side > 0.0 ? 0.0 : PI ) + 0.5 ), 0.0 ) * ( 0.3 + 1.5 * amp );
		foot = - ( thigh + knee ) * 0.8;
		upper = - s * amp * 0.8 * side;
		fore = 0.2 + max( upper, 0.0 ) * 0.9 + amp * 0.25;
		abd = 0.07;
		twist = s * amp * 0.14;
		bob = ( 0.5 + 0.5 * cos( 2.0 * phase ) ) * amp * 0.075;
		lean = 0.03 + amp * 0.06;
		yaw = 0.35 * glance * glance * glance;
		pitch = 0.04;
		if ( pWears( ${WEAR.phone} ) ) {
			if ( side > 0.0 ) { upper = 0.42; fore = 1.3; add = 0.35; abd = 0.0; }
			pitch = 0.38;
			yaw = 0.0;
		}
		if ( pWears( ${WEAR.handbag} ) && side < 0.0 ) { upper *= 0.25; fore = 0.5; abd = 0.2; }
		if ( pWears( ${WEAR.shoppingBag} ) && side > 0.0 ) { upper *= 0.35; fore = 0.06; abd = 0.13; }
	} else if ( sit ) {
		// Sitting: thighs along the seat, shins down to the ground (amp is the seat's height in model meters).
		thigh = 1.38;
		float kneeY = ${SIT_HIP.toFixed(3)} - ${(HIP - KNEE).toFixed(3)} * cos( thigh );
		float shin = acos( clamp( ( kneeY + amp ) / ${KNEE.toFixed(3)}, 0.0, 1.0 ) ) + 0.08 * side * idle;
		knee = shin - thigh;
		foot = - shin;
		upper = 0.3;
		fore = 0.95;
		abd = 0.12;
		lean = - 0.08;
		yaw = 0.5 * glance;
		pitch = 0.08;
		if ( pWears( ${WEAR.phone} ) ) {
			upper = side > 0.0 ? 0.25 : 0.2;
			fore = side > 0.0 ? 1.35 : 1.25;
			add = side > 0.0 ? 0.32 : 0.38;
			pitch = 0.5;
			yaw = 0.0;
			lean = 0.05;
		}
	} else {
		// Standing: the weight shifts from foot to foot, the head turns now and then.
		float w = idle;
		sway = 0.022 * w;
		thigh = 0.05 * max( 0.0, - w * side );
		knee = - 0.15 * max( 0.0, - w * side );
		foot = - ( thigh + knee );
		yaw = 0.5 * glance;
		if ( abs( pose - ${POSE.chat.toFixed(1)} ) < 0.5 ) {
			// Chatting: one hand comes up to make a point, a nod.
			float g = pow( max( 0.0, sin( t * 0.9 + seed * 9.0 ) ), 3.0 );
			if ( side > 0.0 ) { upper = 0.1 + 0.35 * g; fore = 0.3 + 1.05 * g; add = 0.25 * g; }
			yaw = 0.18 * glance;
			pitch = 0.05 + 0.07 * sin( t * 1.7 ) * g;
		} else if ( abs( pose - ${POSE.rail.toFixed(1)} ) < 0.5 ) {
			// At the balustrade, hands on the rail, looking out to sea.
			upper = 0.52;
			fore = 0.2;
			abd = 0.0;
			add = 0.12;
			lean = 0.16;
			yaw = 0.35 * glance;
			pitch = 0.12;
		} else if ( abs( pose - ${POSE.photo.toFixed(1)} ) < 0.5 ) {
			// Holding a phone up in front of the face to take a picture.
			upper = 1.2;
			fore = 1.3;
			add = 0.42;
			abd = 0.0;
			yaw = 0.0;
			pitch = 0.04;
			sway *= 0.4;
		} else if ( abs( pose - ${POSE.phone.toFixed(1)} ) < 0.5 ) {
			upper = side > 0.0 ? 0.4 : 0.3;
			fore = side > 0.0 ? 1.3 : 1.15;
			add = side > 0.0 ? 0.33 : 0.4;
			abd = 0.0;
			pitch = 0.45;
			yaw = 0.0;
		} else if ( abs( pose - ${POSE.look.toFixed(1)} ) < 0.5 ) {
			// Looking up at a landmark.
			pitch = - 0.32;
			yaw = 0.25 * glance;
		}
	}
	if ( pWears( ${WEAR.elder} ) ) lean += 0.11;

	if ( leg ) {
		if ( region > ${(SHOES - 0.5).toFixed(1)} && region < ${(SHOES + 0.5).toFixed(1)} ) pTurn( p, R, pRotX( foot ), vec3( 0.0, ${ANKLE.toFixed(3)}, 0.025 ) );
		if ( oy < ${KNEE.toFixed(3)} ) pTurn( p, R, pRotX( knee ), vec3( 0.0, ${KNEE.toFixed(3)}, 0.01 ) );
		pTurn( p, R, pRotX( thigh ), vec3( 0.0, ${HIP.toFixed(3)}, 0.0 ) );
	} else if ( hem ) {
		if ( sit ) {
			if ( oy < ${KNEE.toFixed(3)} ) pTurn( p, R, pRotX( knee ), vec3( 0.0, ${KNEE.toFixed(3)}, 0.01 ) );
			pTurn( p, R, pRotX( thigh ), vec3( 0.0, ${HIP.toFixed(3)}, 0.0 ) );
		} else if ( pose < 0.5 && oy < ${HIP.toFixed(3)} ) {
			// The hem is pushed out front and back by the legs as they swing.
			p.z += sign( p.z ) * abs( sin( phase ) ) * amp * 0.85 * ( ${HIP.toFixed(3)} - oy );
		}
	} else if ( arm ) {
		if ( oy < ${ELBOW.toFixed(3)} ) pTurn( p, R, pRotX( fore ), vec3( 0.0, ${ELBOW.toFixed(3)}, 0.02 ) );
		pTurn( p, R, pRotY( add * side ) * pRotZ( abd * side ) * pRotX( upper ), vec3( side * shoulderX, ${SHOULDER.toFixed(3)}, 0.0 ) );
	} else if ( head ) {
		pTurn( p, R, pRotY( yaw ) * pRotX( - pitch ), vec3( 0.0, ${NECK.toFixed(3)}, - 0.01 ) );
	}
	// The upper body leans and turns at the hips.
	if ( arm || head || ( limb < 0.5 && abs( region - ${BOTTOM.toFixed(1)} ) > 0.5 && oy > 0.79 ) ) {
		pTurn( p, R, pRotY( twist ) * pRotX( - lean ), vec3( 0.0, ${HIP.toFixed(3)}, 0.0 ) );
		p.x += sway;
	}
	p.y += bob;
	if ( sit ) p.y -= ${(HIP - SIT_HIP).toFixed(3)};
	float wearBit = aPart.z;
	if ( wearBit > 0.5 && ! pWears( int( wearBit + 0.5 ) - 1 ) ) p = vec3( 0.0 );
	return p;
}`;

/** The people's material: colors per person and region, faces painted on, quilted down jackets, lit by the street lamps. */
export function peopleMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 });
  // Lit by the street lamps they walk under (sampled a step to each side, so the lamp side is brighter).
  // Added first so its code runs after the pose below.
  addLampLight(m, { perVertex: true, strength: 0.9 });
  patchMaterial(m, 'people', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
${PARS}
varying vec3 vPersonColor;
varying vec3 vPersonObj;
varying vec2 vPersonInfo;
vec3 pColor( float packed ) {
	vec3 c = vec3( floor( packed / 65536.0 ), mod( floor( packed / 256.0 ), 256.0 ), mod( packed, 256.0 ) ) / 255.0;
	return pow( c, vec3( 2.2 ) );
}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `#include <beginnormal_vertex>
mat3 pR;
vec3 pPosed = pPose( position, pR );
objectNormal = pR * objectNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
transformed = pPosed;
{
	float r = aPart.x;
	float limb = aPart.y;
	bool legs = limb > 0.5 && limb < 2.5;
	vec3 c = r < 0.5 ? pColor( iColB.y ) : r < 1.5 ? pColor( iColA.x ) : r < 2.5 ? pColor( legs && pWears( ${WEAR.skirt} ) ? iColB.w : iColA.y ) : r < 3.5 ? pColor( iColB.x ) : r < 4.5 ? pColor( iColA.z ) : r < 5.5 ? pColor( iColA.w ) : r < 6.5 ? pColor( iColB.z ) : vec3( 0.012 );
	// Tall boots up to the knee.
	if ( legs && r > 1.5 && r < 2.5 && position.y < 0.44 && pWears( ${WEAR.boots} ) ) c = pColor( iColB.x );
	vPersonColor = c;
	vPersonObj = position;
	vPersonInfo = vec2( r, r > 0.5 && r < 1.5 && pWears( ${WEAR.puffer} ) ? 1.0 : 0.0 );
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vPersonColor;\nvarying vec3 vPersonObj;\nvarying vec2 vPersonInfo;',
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `diffuseColor.rgb *= vPersonColor;
// Down jackets in quilted bands.
if ( vPersonInfo.y > 0.5 ) diffuseColor.rgb *= 0.76 + 0.24 * sin( fract( vPersonObj.y * 8.5 ) * PI );
// Eyes and a mouth on the face.
if ( vPersonInfo.x < 0.5 && vPersonObj.y > 1.585 && vPersonObj.z < - 0.06 ) {
	float eye = length( vec2( abs( vPersonObj.x ) - 0.034, ( vPersonObj.y - 1.668 ) * 1.6 ) );
	diffuseColor.rgb *= mix( 0.1, 1.0, smoothstep( 0.008, 0.013, eye ) );
	float mouth = length( vec2( vPersonObj.x * 0.42, vPersonObj.y - 1.606 ) );
	diffuseColor.rgb *= mix( 0.5, 1.0, smoothstep( 0.0035, 0.0065, mouth ) );
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        // A lit phone screen.
        '#include <emissivemap_fragment>\nif ( vPersonInfo.x > 7.5 ) totalEmissiveRadiance += vec3( 0.32, 0.4, 0.52 );',
      );
  });
  return m;
}

/** Shadows that walk, sit and lean too, and only of what each person wears. */
export function peopleDepthMaterial(): MeshDepthMaterial {
  const m = new MeshDepthMaterial();
  patchMaterial(m, 'people-depth', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nmat3 pR;\ntransformed = pPose( position, pR );');
  });
  return m;
}
