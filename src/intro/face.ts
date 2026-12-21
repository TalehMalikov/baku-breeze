import { BufferGeometry, Color, Float32BufferAttribute, MeshStandardMaterial, SphereGeometry, Vector3, type Camera, type Object3D } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { patchMaterial } from '../render/patches';
import { HEAD, LIMB, REGION, WEAR, headPoint } from '../world/peopleBody';
import { PARS } from '../world/peopleShading';

/*
 * The traveller's own head, ears and neck, in place of the people's generic
 * ones (avatar.ts takes those off the body): a head sculpted after the owner's
 * photos, with a straight nose, cheekbones, a defined jaw and chin, soft eye
 * sockets under a brow ridge; ears with a bowl and a rim; and a full neck that
 * rises from under the collar up behind the jaw and into the skull, so nothing
 * shows through between the head and the shoulders, whichever way the head
 * turns. The skull above the hairline is the people's own (headPoint), so the
 * hair (hair.ts) sits on it as before.
 *
 * Shading (faceMaterial): the people's skin, with the face painted on the
 * relief (dark eyes under a lash line, thick dark brows, lips, nostrils, dark
 * stubble on the jaw, chin and upper lip and under the jaw), the hair painted
 * on the scalp under the locks, and a warm rim from the lamps so the profile
 * reads in the dark compartment. Posed with the body by the people's pose code.
 *
 * Model space of the people (peopleBody.ts): about 1.75 m tall, facing -Z,
 * +X to the person's right, the head's ellipsoid centered at y = HEAD.y.
 */

export interface FaceLook {
  /** Skin and hair (brows, stubble, the scalp under the locks), sRGB hex. */
  skin: string;
  hair: string;
  /** How dark the stubble is (0 none .. 1 a full shadow). */
  stubble: number;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const bump = (x: number, y: number) => Math.exp(-(x * x + y * y));
/** A smooth maximum (blends over k). */
const smax = (a: number, b: number, k: number) => {
  const h = Math.min(Math.max(0.5 + (0.5 * (a - b)) / k, 0), 1);
  return lerp(b, a, h) + k * h * (1 - h);
};

/** n + 1 values from a to b, spaced as 1 / density (denser where the face is). */
function spaced(a: number, b: number, n: number, density: (x: number) => number): number[] {
  const steps = 4000;
  const cum = [0];
  for (let i = 1; i <= steps; i++) cum.push(cum[i - 1] + density(a + ((b - a) * (i - 0.5)) / steps));
  const total = cum[steps];
  const out: number[] = [];
  let j = 0;
  for (let k = 0; k <= n; k++) {
    const target = (total * k) / n;
    while (j < steps - 1 && cum[j + 1] < target) j++;
    const f = Math.min(Math.max((target - cum[j]) / Math.max(cum[j + 1] - cum[j], 1e-12), 0), 1);
    out.push(a + ((b - a) * (j + f)) / steps);
  }
  return out;
}

/**
 * The face's relief at a point q of the base head (relative to the head's center): how far to push the
 * surface out along its normal (`n`) and straight forward (`f`, the nose, lips and chin), in meters.
 */
function relief(q: Vector3): { n: number; f: number } {
  const ax = Math.abs(q.x);
  const y = q.y;
  const face = smooth(-0.035, -0.072, q.z);
  // The middle of the face, by bearing (the lower face recedes, so not by depth).
  const mid = smooth(0.95, 0.35, Math.abs(Math.atan2(q.x, -q.z))) * smooth(0.005, -0.03, q.z);

  // The nose: a straight bridge from between the eyes down to a rounded tip, the wings at its base.
  const yN = 0.012;
  const yT = -0.025;
  const drop = 0.0115;
  let ridge = 0;
  if (y > yT) ridge = lerp(0.0205, 0.0042, smooth(yT, yN, y)) * (y > yN ? smooth(yN + 0.009, yN, y) : 1) * (1 - 0.06 * bump((y + 0.006) / 0.008, 0));
  else ridge = 0.0205 * Math.sqrt(Math.max(0, 1 - ((yT - y) / drop) ** 2));
  ridge += 0.0011 * bump((y - yT - 0.0015) / 0.0055, 0);
  const halfWidth = 0.0062 + 0.0038 * smooth(-0.004, -0.027, y);
  const across = Math.pow(smooth(1, 0, ax / halfWidth), 0.8);
  const wings = 0.0078 * bump((ax - 0.0118) / 0.0064, (y + 0.0305) / 0.0056);
  const nose = smax(ridge * across, wings, 0.0025) * mid;

  // The lower face forward to a defined chin; the lips; the groove under the lower lip.
  const lower = 0.016 * smooth(-0.04, -0.092, y) * smooth(-0.135, -0.105, y) * Math.exp(-((q.x / 0.042) ** 2));
  const lips =
    0.0034 * bump(q.x / 0.017, (y + 0.0495) / 0.0068) + 0.0033 * bump(q.x / 0.0145, (y + 0.0625) / 0.0052) - 0.0014 * bump(q.x / 0.02, (y + 0.0571) / 0.0013);
  const chin = 0.0065 * bump(q.x / 0.023, (y + 0.093) / 0.014) - 0.0017 * bump(q.x / 0.018, (y + 0.0745) / 0.0045);
  const fwd = nose + (lower + lips + chin) * mid;

  // Along the surface: the brow ridge, the eye sockets with the eyes in them, cheekbones and the hollow
  // under them, the angle of the jaw.
  let n = 0;
  n += 0.0036 * bump((y - 0.0235) / 0.009, 0) * smooth(0.058, 0.034, ax) * face;
  n += (-0.0072 * bump((ax - 0.0305) / 0.017, (y - 0.002) / 0.013) + 0.0056 * bump((ax - 0.0305) / 0.0105, (y - 0.0015) / 0.0074)) * face;
  n += 0.0045 * bump((ax - 0.048) / 0.016, (y + 0.016) / 0.013) * face;
  n -= 0.0038 * bump((ax - 0.046) / 0.015, (y + 0.052) / 0.017) * face;
  n += 0.0042 * bump((y + 0.074) / 0.014, (q.z - 0.012) / 0.026) * smooth(0.02, 0.045, ax);
  // The jaw's lower edge, from the chin back to its angle, with the hollow under it.
  const jawY = -0.104 + 0.03 * smooth(0.015, 0.055, ax);
  const side = smooth(0.012, 0.03, ax) * smooth(0.06, 0.03, q.z);
  n += (0.0026 * bump((y - jawY) / 0.0075, 0) - 0.0022 * bump((y - jawY + 0.016) / 0.008, 0)) * side;
  return { n, f: fwd };
}

/** The head: the people's skull, sculpted into the owner's face, on a grid that is finest round the nose. */
function headMesh(cols: number, rows: number): BufferGeometry {
  // Bearing round the head (0 the front) and elevation, denser over the face.
  const az = spaced(-Math.PI, Math.PI, cols, (a) => 1 + 3.2 * Math.exp(-((a / 0.62) ** 2)));
  const el = spaced(Math.PI / 2, -Math.PI / 2, rows, (e) => 1 + 2.6 * Math.exp(-(((e + 0.22) / 0.38) ** 2)));
  const pos: number[] = [];
  const d = new Vector3();
  const q = new Vector3();
  const nrm = new Vector3();
  const C = new Vector3(0, HEAD.y, 0);
  for (let j = 0; j <= rows; j++) {
    const ce = Math.cos(el[j]);
    const se = Math.sin(el[j]);
    for (let i = 0; i < cols; i++) {
      d.set(Math.sin(az[i]) * ce, se, -Math.cos(az[i]) * ce);
      if (j === 0 || j === rows) d.set(0, Math.sign(se), 0);
      const p = headPoint(d);
      q.copy(p).sub(C);
      nrm.set(q.x / (HEAD.rx * HEAD.rx), q.y / (HEAD.ry * HEAD.ry), q.z / (HEAD.rz * HEAD.rz)).normalize();
      const r = relief(q);
      p.addScaledVector(nrm, r.n);
      p.z -= r.f;
      pos.push(p.x, p.y, p.z);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * cols + i;
      const b = j * cols + ((i + 1) % cols);
      const c = a + cols;
      const e = b + cols;
      // Facing out (seen from outside, counterclockwise).
      if (j > 0) idx.push(a, b, c);
      if (j < rows - 1) idx.push(b, e, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // The poles: one normal for all their copies.
  const nAttr = g.getAttribute('normal');
  for (const [j, y] of [
    [0, 1],
    [rows, -1],
  ]) {
    for (let i = 0; i < cols; i++) nAttr.setXYZ(j * cols + i, 0, y, 0);
  }
  // Check the winding: the forehead's normal points forward.
  const k = Math.round(rows * 0.35) * cols + Math.round(cols / 2);
  if (nAttr.getZ(k) > 0) {
    for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

/** An ear: a shell with a bowl and a rim round it, set where the people's ears are (sx: +1 the right). */
function earMesh(sx: number, fine: boolean): BufferGeometry {
  const s = new SphereGeometry(1, fine ? 18 : 12, fine ? 14 : 9);
  s.deleteAttribute('uv');
  s.deleteAttribute('normal');
  const p = s.getAttribute('position');
  const ao = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const r = Math.hypot(y / 0.95, z);
    // The outer face is hollowed into a bowl (deepest in front of the middle, where the earbud sits).
    const bowl = smooth(0.82, 0.25, Math.hypot(y / 0.95, z + 0.12));
    if (x * sx > 0) x *= 1 - 0.9 * bowl;
    // The lobe a little fuller and the top thinner.
    const t = 1 + 0.15 * smooth(0.2, -0.7, y) - 0.2 * smooth(0.3, 0.9, y);
    p.setXYZ(i, x * t, y, z * (0.92 + 0.08 * r));
    ao[i] = x * sx > 0 ? 1 - 0.55 * bowl : 0.75;
  }
  s.scale(0.012, 0.031, 0.02)
    .rotateZ(sx * 0.18)
    .rotateY(sx * -0.25)
    .translate(sx * 0.0775, HEAD.y - 0.005, 0.009);
  const g = s.toNonIndexed();
  const aoList = s.index ? Array.from(s.index.array as ArrayLike<number>, (v) => ao[v]) : Array.from(ao);
  g.computeVertexNormals();
  g.setAttribute('aSkin', new Float32BufferAttribute(aoList.flatMap((v) => [v, 1]), 2));
  return g;
}

/**
 * The neck: from inside the collar up into the skull, widening at the top behind the jaw and under the ears
 * (as the muscles running up behind the ears do), the throat forward under the chin. Tagged as the neck, so the
 * pose code turns its top with the head and its base with the body.
 */
function neckMesh(sides: number): BufferGeometry {
  // y, half-width, front and back half-depths, center z.
  const rings: [number, number, number, number, number][] = [
    [1.415, 0.06, 0.05, 0.06, 0.012],
    [1.455, 0.058, 0.049, 0.057, 0.012],
    [1.5, 0.0555, 0.0475, 0.0535, 0.013],
    [1.54, 0.054, 0.046, 0.052, 0.015],
    [1.57, 0.0565, 0.043, 0.054, 0.018],
    [1.6, 0.061, 0.036, 0.056, 0.022],
    [1.63, 0.059, 0.03, 0.054, 0.025],
    [1.655, 0.05, 0.024, 0.048, 0.025],
  ];
  const pos: number[] = [];
  for (const [y, rx, zf, zb, cz] of rings) {
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      // A touch squarer at the back (the nape is flatter than a tube).
      const sq = c < 0 ? Math.sign(c) * Math.abs(c) ** 0.85 : c;
      pos.push(rx * s, y, cz - (c > 0 ? zf : zb) * sq);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < rings.length - 1; j++) {
    for (let k = 0; k < sides; k++) {
      const a = j * sides + k;
      const b = j * sides + ((k + 1) % sides);
      idx.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Facing out: the front's normal points forward.
  if (g.getAttribute('normal').getZ(2 * sides) > 0) {
    for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

function tag(g: BufferGeometry, limb: number, wear: number, kind: number): BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g;
  const count = n.getAttribute('position').count;
  const part = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) part.set([REGION.skin, limb, wear], i * 3);
  n.setAttribute('aPart', new Float32BufferAttribute(part, 3));
  if (!n.getAttribute('aSkin')) {
    const s = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) s.set([1, kind], i * 2);
    n.setAttribute('aSkin', new Float32BufferAttribute(s, 2));
  }
  return n;
}

/** The traveller's head, ears and neck in one geometry (coarser on phones). */
export function faceGeometry(low: boolean): BufferGeometry {
  const head = low ? headMesh(84, 64) : headMesh(120, 92);
  const parts = [
    tag(head, LIMB.head, 0, 0),
    tag(earMesh(1, !low), LIMB.head, -(WEAR.hoodUp + 1), 1),
    tag(earMesh(-1, !low), LIMB.head, -(WEAR.hoodUp + 1), 1),
    tag(neckMesh(low ? 20 : 28), LIMB.neck, 0, 2),
  ];
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}

/** A light the skin's rim answers to (carriage space), and how strongly. */
export interface FaceLight {
  at: Vector3;
  color: Color;
  rim: number;
}

const f = (v: number) => v.toFixed(4);

/**
 * The skin: the face painted on the relief, the scalp's hair under the locks, stubble, and a warm rim from the
 * lamps. `holder` is the mesh (its onBeforeRender carries the lights into view space).
 */
export function faceMaterial(look: FaceLook, lights: FaceLight[], holder: Object3D): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: look.skin, roughness: 0.56, metalness: 0, envMapIntensity: 0.5 });
  const N = lights.length;
  const hair = new Color(look.hair);
  const uniforms = {
    uFaceLightPos: { value: lights.map(() => new Vector3()) },
    uFaceLightColor: { value: lights.map((l) => l.color.clone().multiplyScalar(l.rim)) },
  };
  const v = new Vector3();
  holder.onBeforeRender = (_r, _s, camera: Camera) => {
    lights.forEach((l, i) => uniforms.uFaceLightPos.value[i].copy(v.copy(l.at).applyMatrix4(holder.matrixWorld).applyMatrix4(camera.matrixWorldInverse)));
  };
  m.userData.face = uniforms;
  const hc = (x: number) => f(x);
  patchMaterial(m, 'intro-face', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PARS}\nattribute vec2 aSkin;\nvarying vec3 vFaceObj;\nvarying vec2 vSkin;`)
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>\nmat3 pR;\nvec3 pObj;\nvec3 pPosed = pPose( position, normal, pR, pObj );\nobjectNormal = pR * objectNormal;`,
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = pPosed;\nvFaceObj = pObj;\nvSkin = aSkin;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vFaceObj;
varying vec2 vSkin;
uniform vec3 uFaceLightPos[ ${N} ];
uniform vec3 uFaceLightColor[ ${N} ];
float fHash( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float fNoise( vec3 x ) {
	vec3 i = floor( x ); vec3 fr = fract( x ); fr = fr * fr * ( 3.0 - 2.0 * fr );
	return mix( mix( mix( fHash( i ), fHash( i + vec3( 1, 0, 0 ) ), fr.x ), mix( fHash( i + vec3( 0, 1, 0 ) ), fHash( i + vec3( 1, 1, 0 ) ), fr.x ), fr.y ),
		mix( mix( fHash( i + vec3( 0, 0, 1 ) ), fHash( i + vec3( 1, 0, 1 ) ), fr.x ), mix( fHash( i + vec3( 0, 1, 1 ) ), fHash( i + vec3( 1, 1, 1 ) ), fr.x ), fr.y ), fr.z );
}
float fSq( float x ) { return x * x; }
float fAtan( float y, float x ) { return abs( x ) + abs( y ) < 1e-6 ? 0.0 : atan( y, x ); }
float fG( vec2 d ) { return exp( - dot( d, d ) ); }
/** The hairline (a man's, as the people's): an elevation for each bearing (0 the front). */
float fHairline( float az ) { float a = abs( az ); return mix( 0.6, - 0.56, smoothstep( 0.35, 2.9, a ) ) + 0.24 * exp( - fSq( ( a - 1.62 ) / 0.33 ) ) + 0.06 * exp( - fSq( ( a - 0.75 ) / 0.25 ) ); }
float fRough = 0.56;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
	vec3 o = vFaceObj;
	vec3 q = o - vec3( 0.0, ${hc(HEAD.y)}, 0.0 );
	float ax = abs( q.x );
	float kind = vSkin.y;
	vec3 c = diffuseColor.rgb;
	vec3 hair = vec3( ${hc(hair.r)}, ${hc(hair.g)}, ${hc(hair.b)} );
	float fine = 1.0 - smoothstep( 0.0015, 0.006, length( fwidth( o ) ) );
	float front = smoothstep( - 0.035, - 0.068, q.z );
	// Skin: a little uneven; warmer on the cheeks, the nose's tip and the ears; the baked shade (the ear's bowl).
	c *= 0.95 + 0.1 * fNoise( o * 160.0 );
	float flush = front * ( 0.7 * fG( vec2( ax - 0.045, q.y + 0.026 ) / 0.02 ) + 0.6 * fG( vec2( q.x, q.y + 0.028 ) / vec2( 0.012, 0.01 ) ) );
	flush += kind > 0.5 && kind < 1.5 ? 0.7 : 0.0;
	c *= mix( vec3( 1.0 ), vec3( 1.06, 0.9, 0.87 ), clamp( flush, 0.0, 1.0 ) );
	c *= vSkin.x;
	float stub = 0.0;
	if ( kind < 0.5 ) {
		// Eyes in the sockets: dark brown, under a lash line and the lid's crease.
		vec2 ey = vec2( ax - 0.0305, q.y - 0.0018 );
		float almond = length( ey / vec2( 0.0105, 0.0042 + 0.0009 * sign( ey.y ) ) );
		float open = ( 1.0 - smoothstep( 0.8, 1.0, almond ) ) * front;
		float iris = 1.0 - smoothstep( 0.0042, 0.0056, length( ey - vec2( - 0.0004, - 0.0003 ) ) );
		vec3 eye = mix( mix( c * 0.72, vec3( 0.34, 0.31, 0.28 ), 0.3 ), vec3( 0.025, 0.015, 0.01 ), iris );
		// (The upper lid shades the top of the eye.)
		eye *= 1.0 - 0.35 * smoothstep( - 0.001, 0.003, ey.y );
		c = mix( c, eye, open );
		float lash = smoothstep( 0.7, 0.95, almond ) * ( 1.0 - smoothstep( 1.0, 1.35, almond ) ) * step( - 0.0008, ey.y ) * front;
		c = mix( c, c * 0.14, lash * 0.9 );
		c *= 1.0 - 0.12 * front * fG( vec2( ey.x / 0.011, ( ey.y + 0.0065 ) / 0.0022 ) );
		c *= 1.0 - 0.22 * front * fG( vec2( ey.x / 0.012, ( ey.y - 0.0075 ) / 0.0022 ) );
		// Thick dark brows, straight with a slight arch, close over the nose.
		float by = q.y - 0.0215 - 0.0032 * ( 1.0 - fSq( ( ax - 0.03 ) / 0.024 ) );
		float bw = mix( 0.0046, 0.0026, smoothstep( 0.012, 0.054, ax ) );
		float brow = smoothstep( bw, bw * 0.45, abs( by ) ) * smoothstep( 0.0055, 0.011, ax ) * smoothstep( 0.057, 0.049, ax ) * front;
		float browHair = 0.75 + 0.5 * fNoise( vec3( ax * 900.0 + q.y * 300.0, q.y * 2600.0, 0.0 ) ) * fine + 0.25 * ( 1.0 - fine );
		c = mix( c, hair * 1.2, clamp( brow * browHair, 0.0, 1.0 ) * 0.92 );
		// Nostrils under the tip.
		c *= 1.0 - 0.6 * fG( vec2( ax - 0.0078, q.y + 0.035 ) / vec2( 0.0042, 0.0028 ) ) * smoothstep( - 0.085, - 0.1, q.z );
		// Lips, a little darker and rosier, and the line between them.
		vec2 lp = vec2( q.x / 0.0205, ( q.y + 0.0568 ) / ( q.y + 0.0568 > 0.0 ? 0.0056 : 0.0074 ) );
		float lips = ( 1.0 - smoothstep( 0.75, 1.0, length( lp ) ) ) * front;
		c = mix( c, c * vec3( 0.88, 0.68, 0.66 ), lips );
		c *= 1.0 - 0.55 * lips * smoothstep( 0.0016, 0.0004, abs( q.y + 0.0568 ) ) * smoothstep( 1.0, 0.7, abs( lp.x ) );
		// Shade under the nose and in the corners of the mouth.
		c *= 1.0 - 0.18 * fG( vec2( q.x / 0.014, ( q.y + 0.039 ) / 0.004 ) ) * front;
		// Stubble: the jaw and chin, the upper lip, the cheeks up toward the sideburns.
		float az = abs( fAtan( q.x, - q.z ) );
		float wob = ( fNoise( o * 420.0 ) - 0.5 ) * 0.008;
		float top = mix( - 0.05, - 0.012, smoothstep( 0.026, 0.075, ax ) ) + wob;
		float cheek = smoothstep( top + 0.006, top - 0.014, q.y ) * smoothstep( 2.0, 1.65, az );
		// Fuller along the jaw and on the chin than up the cheeks.
		float jawLine = smoothstep( - 0.06, - 0.085, q.y + 0.01 * smoothstep( 0.03, 0.06, ax ) );
		float tache = smoothstep( 0.031, 0.016, ax + 0.25 * max( 0.0, q.y + 0.04 ) ) * smoothstep( - 0.0365, - 0.0425, q.y ) * smoothstep( - 0.0545, - 0.0485, q.y ) * front;
		stub = max( cheek * mix( 0.7, 1.0, jawLine ), tache * 0.85 ) * ( 1.0 - lips );
		// The hair on the scalp, under the locks: whatever shows between them reads as hair.
		vec3 qn = q / vec3( ${hc(HEAD.rx)}, ${hc(HEAD.ry)}, ${hc(HEAD.rz)} );
		float jitter = ( fNoise( o * 300.0 ) - 0.5 ) * 0.06;
		vec3 qj = qn + vec3( 0.0, jitter, 0.0 );
		float hm = smoothstep( - 0.05, 0.05, qj.y / max( length( qj ), 1e-4 ) - fHairline( fAtan( qj.x, - qj.z ) ) );
		float strands = fNoise( vec3( fAtan( q.x, - q.z ) * 30.0, q.y * 6.0, 0.0 ) );
		c = mix( c, hair * ( 0.8 + 0.4 * strands ), hm );
		stub *= 1.0 - hm;
		fRough = mix( 0.56, 0.62, hm );
	} else if ( kind > 1.5 ) {
		// Stubble on the neck under the jaw, thinning toward the collar.
		stub = smoothstep( - 0.135, - 0.1, q.y ) * smoothstep( 0.035, - 0.03, q.z );
	}
	// Stubble: fine dark grain over a blue-grey shadow.
	float grain = fNoise( o * 2200.0 ) * fine + 0.5 * ( 1.0 - fine );
	c = mix( c, mix( c * 0.6, hair * 1.5, 0.5 ), stub * ${f(look.stubble)} * ( 0.4 + 0.6 * grain ) );
	diffuseColor.rgb = c;
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = fRough;')
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
	// A warm rim where the lamps are behind the skin as we see it (light through the edge of the cheek and the ear).
	vec3 V = normalize( vViewPosition );
	float edge = pow( 1.0 - clamp( dot( normal, V ), 0.0, 1.0 ), 2.5 );
	vec3 rim = vec3( 0.0 );
	for ( int i = 0; i < ${N}; i ++ ) {
		vec3 L = normalize( uFaceLightPos[ i ] + vViewPosition );
		rim += uFaceLightColor[ i ] * edge * smoothstep( - 0.15, 0.6, dot( normal, L ) ) * smoothstep( 0.45, - 0.5, dot( L, V ) );
	}
	reflectedLight.directDiffuse += rim * diffuseColor.rgb * vec3( 1.0, 0.82, 0.7 );
}`,
      );
  });
  return m;
}
