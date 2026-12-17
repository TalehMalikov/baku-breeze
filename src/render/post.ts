import { HalfFloatType, Vector2, WebGLRenderTarget, type Camera, type Scene, type ShaderMaterial, type WebGLRenderer } from 'three';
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

/**
 * Makes a pass read the scene with any NaN or infinite pixel cleaned out. One
 * such pixel (a degenerate triangle, a shader's edge case) would otherwise be
 * blurred by the bloom over the whole screen, and the frame would flash blank.
 * GPUs' max() and min() return the other operand when one is NaN, so clamping
 * to the half-float range catches both.
 */
function scrub(material: ShaderMaterial, read: string): void {
  if (!material.fragmentShader.includes(read)) throw new Error(`Post shader line not found: ${read}`);
  const [lhs, rhs] = read.split(' = ');
  material.fragmentShader = material.fragmentShader.replace(
    read,
    `${lhs} = min( max( ${rhs.replace(/;$/, '')}, vec4( 0.0 ) ), vec4( 65504.0 ) );`,
  );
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

  constructor(renderer: WebGLRenderer, scene: Scene, camera: Camera) {
    const size = renderer.getDrawingBufferSize(new Vector2());
    const target = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(size.clone(), 0.3, 0, 2);
    scrub(this.bloom.materialHighPassFilter, 'vec4 texel = texture2D( tDiffuse, vUv );');
    this.composer.addPass(this.bloom);
    const output = new OutputPass();
    scrub(output.material, 'gl_FragColor = texture2D( tDiffuse, vUv );');
    this.composer.addPass(output);
    this.composer.addPass(new FXAAPass());
    this.pixelRatio = renderer.getPixelRatio();
    this.setSize(size.x / this.pixelRatio, size.y / this.pixelRatio);
  }

  private readonly pixelRatio: number;

  /** Bloom tracks the exposure so the same on-screen brightness starts to glow, day or night. */
  setBloom(exposure: number, darkness: number): void {
    this.bloom.threshold = (BLOOM_ONSET.day + (BLOOM_ONSET.night - BLOOM_ONSET.day) * darkness) / exposure;
    this.bloom.strength = 0.07 + 0.33 * darkness;
    const levels = this.bloom.compositeMaterial.uniforms.bloomFactors.value as number[];
    for (let k = 0; k < levels.length; k++) levels[k] = BLOOM_LEVELS.day[k] + (BLOOM_LEVELS.night[k] - BLOOM_LEVELS.day[k]) * darkness;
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
