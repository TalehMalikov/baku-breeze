import { GLSL3, HalfFloatType, Matrix3, ShaderChunk, Vector2, WebGLRenderTarget, type Camera, type RawShaderMaterial, type Scene, type ShaderMaterial, type WebGLRenderer } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

// Bloom catches only what would blow out on screen: the sun and its glint on the sea by day,
// lamps and headlights at night. Onset is the displayed brightness (after exposure) where glow
// starts; by day it sits above the bright sky around the sun so the whole view doesn't haze over.
const BLOOM_ONSET = { day: 4.5, night: 1.5 };
// Weights of the five blur levels, finest first. By day the glow is broad and soft; at night it
// hugs each light (a lens glow, not fog), so the wide levels nearly drop out.
const BLOOM_LEVELS = { day: [0.64, 0.62, 0.6, 0.58, 0.56], night: [1.0, 0.42, 0.16, 0.06, 0.02] };
// Brightest displayed value one pixel may feed into the glow. The sun's disc peaks near 230 and
// night lights under 5, but single sparkles of sun on the sea reach thousands (and overflow the
// half-float buffer on phones): blurred, one such pixel lit the whole screen for a frame.
const BLOOM_CAP = 256;

/**
 * Cleans one texel: NaN becomes black, +infinity the brightest half-float, and
 * anything else is kept within 0..65504. NaN and infinity are recognized by
 * their bits, because min() and max() only drop NaN on desktop GPUs: phone GPUs
 * may return NaN from them, and fast-math compilers (Safari's, for one) may
 * remove isnan() checks altogether.
 */
const SCRUB_GLSL = /* glsl */ `
float scrubChannel( float v ) {
	uint b = floatBitsToUint( v );
	if ( ( b & 0x7f800000u ) == 0x7f800000u ) return ( b & 0x807fffffu ) == 0u ? 65504.0 : 0.0;
	return clamp( v, 0.0, 65504.0 );
}
vec4 scrubTexel( vec4 c ) {
	return vec4( scrubChannel( c.r ), scrubChannel( c.g ), scrubChannel( c.b ), scrubChannel( c.a ) );
}
`;

/**
 * The tone curve (renderer.toneMapping = CustomToneMapping): AgX, as three.js has it (after
 * Filament and Blender), with a mild look on top. Measured against photos of Baku, ACES crushed
 * everything below the sunlit walls: shaded limestone came out half as bright as in photos
 * (luma 81 against 120-150), asphalt nearly black, the sea navy and the sky a deep, saturated
 * blue. AgX keeps the shade, the sea and the haze where cameras see them and rolls bright colors
 * off toward white the way film does; the look gives back a little of the contrast and color
 * plain AgX washes out (blue sky, the Flame Towers' glass). Exposure is scaled by 1 / 0.6 like
 * three.js's ACES, so the same toneMappingExposure keeps the same mid-gray (and the bloom onset).
 *
 * The outset is the exact inverse of the inset: three.js's outset leaves an eighth of the red
 * primary in blue, which turned the flag's red, red buses and the Flame Towers' red flames pink.
 */
export const TONE_LOOK = { power: 1.1, saturation: 1.38 };
/** S-curve strength in display space: deeper shadows and brighter highlights, so the city doesn't read pale. */
const TONE_S_CURVE = 0.4;
const TONE_WHITE_BALANCE = [0.96, 1.0, 1.06];
const AGX_INSET = new Matrix3().set(
  0.856627153315983, 0.0951212405381588, 0.0482516061458583,
  0.137318972929847, 0.761241990602591, 0.101439036467562,
  0.11189821299995, 0.0767994186031903, 0.811302368396859,
);
const glslMat3 = (m: Matrix3) => `mat3( ${Array.from(m.elements, (v) => v.toFixed(10)).join(', ')} )`;
const TONE_CURVE_GLSL = /* glsl */ `
vec3 CustomToneMapping( vec3 color ) {
	const mat3 AgXInsetMatrix = ${glslMat3(AGX_INSET)};
	const mat3 AgXOutsetMatrix = ${glslMat3(AGX_INSET.clone().invert())};
	const float AgxMinEv = - 12.47393;
	const float AgxMaxEv = 4.026069;
	color *= toneMappingExposure / 0.6;
	// A slightly cool white balance: clear-air daylight, so limestone reads gray-beige rather than yellow.
	color *= vec3( ${TONE_WHITE_BALANCE.map((v) => v.toFixed(3)).join(', ')} );
	color = LINEAR_SRGB_TO_LINEAR_REC2020 * color;
	color = AgXInsetMatrix * color;
	color = max( color, 1e-10 );
	color = log2( color );
	color = ( color - AgxMinEv ) / ( AgxMaxEv - AgxMinEv );
	color = clamp( color, 0.0, 1.0 );
	color = agxDefaultContrastApprox( color );
	// The look, in AgX's display-encoded space: a touch more contrast and color.
	color = pow( max( color, vec3( 0.0 ) ), vec3( toneLook.x ) );
	color = mix( color, color * color * ( 3.0 - 2.0 * color ), ${TONE_S_CURVE.toFixed(2)} );
	float toneLuma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
	color = toneLuma + toneLook.y * ( color - toneLuma );
	color = AgXOutsetMatrix * color;
	color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
	color = LINEAR_REC2020_TO_LINEAR_SRGB * color;
	return clamp( color, 0.0, 1.0 );
}
`;

/** Puts the tone curve into OutputPass's shader in place of three.js's empty CustomToneMapping. */
function useToneCurve(material: RawShaderMaterial, look: { value: Vector2 }): void {
  const stub = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
  const include = '#include <tonemapping_pars_fragment>';
  if (!ShaderChunk.tonemapping_pars_fragment.includes(stub) || !material.fragmentShader.includes(include)) {
    throw new Error('Tone mapping chunk not found');
  }
  material.uniforms.toneLook = look;
  material.fragmentShader = material.fragmentShader.replace(
    include,
    `uniform vec2 toneLook;\n${ShaderChunk.tonemapping_pars_fragment.replace(stub, TONE_CURVE_GLSL)}`,
  );
  material.needsUpdate = true;
}

/** Rewrites a raw GLSL ES 1.00 shader (OutputPass's) as 3.00, which has the bit functions scrub() needs. */
function toGlsl3(material: RawShaderMaterial): void {
  const precision = 'precision highp float;';
  if (!material.vertexShader.includes(precision) || !material.fragmentShader.includes(precision)) {
    throw new Error('Raw shader without a precision line');
  }
  material.glslVersion = GLSL3;
  material.vertexShader = material.vertexShader.replace(/\battribute\s/g, 'in ').replace(/\bvarying\s/g, 'out ');
  material.fragmentShader = material.fragmentShader
    .replace(/\bvarying\s/g, 'in ')
    .replace(
      precision,
      `${precision}\nlayout(location = 0) out highp vec4 pc_fragColor;\n#define gl_FragColor pc_fragColor\n#define texture2D texture`,
    );
  material.needsUpdate = true;
}

/**
 * Makes a pass read the scene with any NaN or infinite pixel cleaned out. One
 * such pixel (a degenerate triangle, a shader's edge case) would otherwise be
 * blurred by the bloom over the whole screen, and the frame would flash blank.
 * With `cap`, each channel is also held at or below that uniform.
 */
function scrub(material: ShaderMaterial, read: string, cap?: { value: number }): void {
  if (!material.fragmentShader.includes(read) || !material.fragmentShader.includes('void main()')) {
    throw new Error(`Post shader line not found: ${read}`);
  }
  const [lhs, rhs] = read.split(' = ');
  let value = `scrubTexel( ${rhs.replace(/;$/, '')} )`;
  let glsl = SCRUB_GLSL;
  if (cap) {
    material.uniforms.scrubCap = cap;
    glsl += 'uniform float scrubCap;\n';
    value = `min( ${value}, vec4( scrubCap ) )`;
  }
  material.fragmentShader = material.fragmentShader
    .replace('void main()', `${glsl}\nvoid main()`)
    .replace(read, `${lhs} = ${value};`);
  material.needsUpdate = true;
}

/**
 * Renders the scene in HDR (half-float), adds bloom, tone maps (ACES) and
 * converts to the screen's color space in OutputPass, then smooths edges with
 * FXAA. (Multisampling a half-float target halved the frame rate on
 * integrated graphics, and SMAA cost three times what FXAA does.)
 */
export class PostProcessing {
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  private readonly bloomCap = { value: BLOOM_CAP };
  /** The tone curve's look: (contrast power, saturation). */
  readonly toneLook = { value: new Vector2(TONE_LOOK.power, TONE_LOOK.saturation) };

  constructor(renderer: WebGLRenderer, scene: Scene, camera: Camera) {
    const size = renderer.getDrawingBufferSize(new Vector2());
    const target = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(size.clone(), 0.3, 0, 2);
    scrub(this.bloom.materialHighPassFilter, 'vec4 texel = texture2D( tDiffuse, vUv );', this.bloomCap);
    this.composer.addPass(this.bloom);
    const output = new OutputPass();
    useToneCurve(output.material, this.toneLook);
    toGlsl3(output.material);
    scrub(output.material, 'gl_FragColor = texture2D( tDiffuse, vUv );');
    this.composer.addPass(output);
    this.composer.addPass(new FXAAPass());
    this.pixelRatio = renderer.getPixelRatio();
    this.setSize(size.x / this.pixelRatio, size.y / this.pixelRatio);
  }

  private pixelRatio: number;

  /** Bloom tracks the exposure so the same on-screen brightness starts to glow, day or night. */
  setBloom(exposure: number, darkness: number): void {
    this.bloom.threshold = (BLOOM_ONSET.day + (BLOOM_ONSET.night - BLOOM_ONSET.day) * darkness) / exposure;
    this.bloomCap.value = BLOOM_CAP / exposure;
    this.bloom.strength = 0.07 + 0.33 * darkness;
    const levels = this.bloom.compositeMaterial.uniforms.bloomFactors.value as number[];
    for (let k = 0; k < levels.length; k++) levels[k] = BLOOM_LEVELS.day[k] + (BLOOM_LEVELS.night[k] - BLOOM_LEVELS.day[k]) * darkness;
  }

  /** For a changed render resolution (FrameGovernor). */
  setPixelRatio(ratio: number, width: number, height: number): void {
    this.pixelRatio = ratio;
    this.composer.setPixelRatio(ratio);
    this.setSize(width, height);
  }

  setSize(width: number, height: number): void {
    this.composer.setSize(width, height);
    // Glow is soft anyway: start its blur chain at a quarter of the screen's resolution.
    this.bloom.setSize((width * this.pixelRatio) / 2, (height * this.pixelRatio) / 2);
  }

  render(dt: number): void {
    this.composer.render(dt);
  }
}
