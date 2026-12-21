import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  PointLight,
  Points,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  Vector3,
  type Group,
} from 'three';
import { roundedRect } from './kit';
import { LAMP, ROOM, WINDOW } from './layout';

/*
 * The window: clean glass that only gives back a faint reflection of the lamp
 * and the room at night, and, when the traveller's view becomes ours, the
 * magic: light flowing over the pane from its frame inward, motes of gold
 * gathering, then the glass burning away from the middle out along a glowing
 * edge, and the motes streaming out into the night ahead of us.
 */

const NOISE = /* glsl */ `
float mHash( vec2 p ) { vec3 p3 = fract( vec3( p.xyx ) * 0.1031 ); p3 += dot( p3, p3.yzx + 33.33 ); return fract( ( p3.x + p3.y ) * p3.z ); }
float mNoise( vec2 p ) {
	vec2 i = floor( p ); vec2 f = fract( p ); vec2 u = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mHash( i ), mHash( i + vec2( 1.0, 0.0 ) ), u.x ), mix( mHash( i + vec2( 0.0, 1.0 ) ), mHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
float mFbm( vec2 p ) { float v = 0.0; float a = 0.5; for ( int i = 0; i < 5; i ++ ) { v += a * mNoise( p ); p = p * 2.03 + vec2( 17.1, 9.3 ); a *= 0.5; } return v; }
`;

const GLASS_VERT = /* glsl */ `
varying vec2 vPane;
varying vec3 vWorld;
void main() {
	vPane = position.xy;
	vec4 world = modelMatrix * vec4( position, 1.0 );
	vWorld = world.xyz;
	gl_Position = projectionMatrix * viewMatrix * world;
}`;

const GLASS_FRAG = /* glsl */ `
uniform float uTime;
uniform float uMagic;
uniform float uDissolve;
uniform float uReflect;
uniform vec3 uLampMirror;
uniform vec2 uHalf;
uniform float uRadius;
varying vec2 vPane;
varying vec3 vWorld;
${NOISE}
float roundRect( vec2 p, vec2 b, float r ) { vec2 q = abs( p ) - b + r; return length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) - r; }
void main() {
	vec3 dir = normalize( vWorld - cameraPosition );
	// The lamp's reflection: where the view ray passes its mirror image behind the glass.
	vec3 toLamp = uLampMirror - cameraPosition;
	float along = max( dot( toLamp, dir ), 0.0 );
	float perp = length( toLamp - dir * along );
	vec3 warm = vec3( 1.0, 0.62, 0.3 );
	vec3 col = warm * ( 0.16 * exp( - perp * perp / 0.0012 ) + 0.012 * exp( - perp * perp / 0.04 ) ) * uReflect;
	// A faint warm sheen of the lit room, stronger toward the bottom and at grazing angles.
	float sheen = 0.003 + 0.006 * smoothstep( 0.2, - 0.45, vPane.y );
	col += warm * sheen * uReflect;

	float d = roundRect( vPane, uHalf, uRadius ); // < 0 inside the pane
	float inner = clamp( - d / 0.5, 0.0, 1.0 );
	if ( uMagic > 0.0 ) {
		float t = uTime;
		// Light pours in from the frame and spreads over the pane as the magic grows.
		float reach = smoothstep( 0.0, 1.0, uMagic * 1.25 - inner * 0.85 );
		vec2 q = vPane * 3.2;
		vec2 flow = vec2( mFbm( q + vec2( t * 0.22, - t * 0.15 ) ), mFbm( q + vec2( 4.3 - t * 0.18, 1.7 + t * 0.2 ) ) );
		// Thin threads of light (contours of the flowing noise), like frost drawn in gold.
		// Drawn a pixel or two wide whatever the distance (the contour's screen-space width), with a soft glow round each.
		float c = mFbm( q * 1.1 + flow * 2.2 + vec2( 0.0, t * 0.3 ) ) * 5.0 - t * 0.25;
		float off = 0.5 - abs( fract( c ) - 0.5 );
		float px = max( fwidth( c ), 1e-4 );
		float thread = 1.0 - smoothstep( 0.0, px * 1.4, off );
		float halo = 1.0 - smoothstep( 0.0, px * 9.0, off );
		float veins = ( thread + 0.12 * halo ) * smoothstep( 0.45, 0.68, mFbm( q * 0.6 - t * 0.12 ) );
		float rim = exp( d / 0.03 );
		float sparkle = step( 0.988, mHash( floor( vPane * 160.0 ) + floor( t * 9.0 ) ) ) * 1.2;
		vec3 gold = vec3( 1.0, 0.72, 0.36 );
		vec3 white = vec3( 1.0, 0.93, 0.82 );
		col += ( gold * ( veins * 0.45 + 0.004 ) + white * sparkle * ( 0.08 + veins ) ) * reach * uMagic;
		col += gold * rim * uMagic * 0.3;
	}
	if ( uDissolve > 0.0 ) {
		// Burns away from the middle out, along a ragged glowing edge.
		float n = mFbm( vPane * 5.0 + 3.7 ) * 0.55 + ( 1.0 - inner ) * 0.45 + length( vPane / uHalf ) * 0.15;
		float edge = uDissolve * 1.25 - n;
		if ( edge > 0.04 ) discard;
		float burn = exp( - abs( edge ) / 0.012 );
		col += vec3( 1.0, 0.66, 0.3 ) * burn * 0.7 + vec3( 1.0, 0.9, 0.7 ) * pow( burn, 8.0 ) * 1.2;
	}
	gl_FragColor = vec4( col, 1.0 );
}`;

const MOTE_VERT = /* glsl */ `
attribute vec4 aSeed; // pane position u, v (meters), phase, size
uniform float uTime;
uniform float uGather; // 0..1: motes appear on the pane
uniform float uFlow; // 0..1+: they stream out of the window
uniform float uScale;
varying float vAlpha;
varying float vHue;
void main() {
	float ph = aSeed.z * 6.2831853;
	float sp = 0.6 + fract( aSeed.z * 7.13 ) * 0.9;
	vec3 p = vec3( - 0.04 - 0.08 * fract( aSeed.z * 3.7 ), aSeed.y, aSeed.x );
	// Drifting on the pane.
	p.y += 0.03 * sin( uTime * sp + ph );
	p.z += 0.03 * cos( uTime * sp * 0.8 + ph * 1.3 );
	// Streaming out: away from the room (+X), spiralling about the window's axis, spreading.
	float f = uFlow * uFlow * ( 0.6 + 0.8 * fract( aSeed.z * 5.3 ) );
	float ang = ph + uTime * ( 1.2 + sp ) + f * 3.0;
	float rad = length( aSeed.xy ) * ( 1.0 + f * 1.8 ) + f * 0.6;
	p.x += f * ( 9.0 + 14.0 * fract( aSeed.z * 9.1 ) );
	p.yz = mix( p.yz, vec2( sin( ang ), cos( ang ) ) * rad, smoothstep( 0.0, 0.5, f ) );
	vec4 mv = modelViewMatrix * vec4( p, 1.0 );
	gl_Position = projectionMatrix * mv;
	float tw = 0.6 + 0.4 * sin( uTime * ( 3.0 + sp * 4.0 ) + ph * 3.0 );
	vAlpha = uGather * tw * ( 1.0 - smoothstep( 0.75, 1.0, uFlow * 0.8 ) );
	vHue = fract( aSeed.z * 13.7 );
	gl_PointSize = aSeed.w * uScale / max( - mv.z, 0.05 ) * ( 1.0 + f * 0.5 );
}`;

const MOTE_FRAG = /* glsl */ `
varying float vAlpha;
varying float vHue;
void main() {
	vec2 c = gl_PointCoord - 0.5;
	float r = dot( c, c ) * 4.0;
	float a = exp( - r * 3.5 ) * vAlpha;
	if ( a < 0.003 ) discard;
	vec3 col = mix( vec3( 1.0, 0.7, 0.32 ), vec3( 1.0, 0.95, 0.85 ), vHue );
	gl_FragColor = vec4( col * a * 1.3, 1.0 );
}`;

const MOTES = 420;

export class WindowMagic {
  readonly glass: Mesh;
  readonly motes: Points;
  /** The window's glow lighting up the room at the height of the magic. */
  readonly flood: PointLight;
  private readonly glassMat: ShaderMaterial;
  private readonly moteMat: ShaderMaterial;

  constructor(group: Group) {
    const pane = new ShapeGeometry(new Shape(roundedRect(WINDOW.w, WINDOW.h, WINDOW.r, 10)), 10);
    // Pane space: x across the window (toward -Z... see below), y up; turned to face the room (-X).
    pane.rotateY(Math.PI / 2);
    this.glassMat = new ShaderMaterial({
      vertexShader: GLASS_VERT.replace('vPane = position.xy;', 'vPane = vec2( - position.z, position.y );'),
      fragmentShader: GLASS_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uMagic: { value: 0 },
        uDissolve: { value: 0 },
        uReflect: { value: 1 },
        uLampMirror: { value: new Vector3() },
        uHalf: { value: [WINDOW.w / 2, WINDOW.h / 2] },
        uRadius: { value: WINDOW.r },
      },
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    });
    this.glass = new Mesh(pane, this.glassMat);
    this.glass.position.set(ROOM.halfX + 0.03, WINDOW.y, WINDOW.z);
    this.glass.renderOrder = 3;
    this.glass.name = 'intro-glass';

    // Motes: random spots over the pane (pane space u = -z, v = y, relative to the window's center).
    const seeds = new Float32Array(MOTES * 4);
    for (let i = 0; i < MOTES; i++) {
      let u = 0;
      let v = 0;
      do {
        u = (Math.random() - 0.5) * WINDOW.w;
        v = (Math.random() - 0.5) * WINDOW.h;
      } while (Math.abs(u) > WINDOW.w / 2 - 0.05 && Math.abs(v) > WINDOW.h / 2 - 0.05);
      seeds.set([u, v, Math.random(), 0.004 + Math.random() ** 3 * 0.014], i * 4);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(new Float32Array(MOTES * 3), 3));
    geo.setAttribute('aSeed', new Float32BufferAttribute(seeds, 4));
    this.moteMat = new ShaderMaterial({
      vertexShader: MOTE_VERT,
      fragmentShader: MOTE_FRAG,
      uniforms: { uTime: { value: 0 }, uGather: { value: 0 }, uFlow: { value: 0 }, uScale: { value: 600 } },
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    this.motes = new Points(geo, this.moteMat);
    this.motes.position.set(ROOM.halfX, WINDOW.y, WINDOW.z);
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 4;
    this.motes.name = 'intro-motes';

    this.flood = new PointLight(new Color('#ffc886'), 0, 0, 2);
    this.flood.position.set(ROOM.halfX - 0.25, WINDOW.y, WINDOW.z);
    group.add(this.glass, this.motes, this.flood);
    this.setLamp(new Vector3(LAMP.x, LAMP.y, LAMP.z));
  }

  /** The lamp's mirror image in the glass (carriage space), turned to world space by the group each frame. */
  private readonly lampLocal = new Vector3();
  setLamp(local: Vector3): void {
    this.lampLocal.set(2 * (ROOM.halfX + 0.03) - local.x, local.y, local.z);
  }

  /** Per frame: the clock, the magic's stages (0..1 each), and the pixel scale for the motes. */
  update(time: number, magic: number, dissolve: number, gather: number, flow: number, pixelScale: number): void {
    const u = this.glassMat.uniforms;
    u.uTime.value = time;
    u.uMagic.value = magic;
    u.uDissolve.value = dissolve;
    this.glass.updateWorldMatrix(true, false);
    const parent = this.glass.parent;
    if (parent) (u.uLampMirror.value as Vector3).copy(this.lampLocal).applyMatrix4(parent.matrixWorld);
    this.glass.visible = dissolve < 1;
    const m = this.moteMat.uniforms;
    m.uTime.value = time;
    m.uGather.value = gather;
    m.uFlow.value = flow;
    m.uScale.value = pixelScale;
    this.motes.visible = gather > 0.001 && flow < 1.25;
    this.flood.intensity = 0.9 * magic * (1 - 0.6 * dissolve) + 1.6 * dissolve * (1 - dissolve);
  }

  dispose(): void {
    this.glass.geometry.dispose();
    this.motes.geometry.dispose();
    this.glassMat.dispose();
    this.moteMat.dispose();
  }
}
