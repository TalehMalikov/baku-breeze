import { HalfFloatType, WebGLRenderTarget, type Camera, type Object3D, type Scene, type WebGLRenderer } from 'three';

/*
 * Shaders, textures and buffers are normally prepared the first time something
 * is drawn, so every object that comes into view for the first time stalls that
 * frame: a few milliseconds on a computer, but up to seconds on a phone, where
 * flying across the city kept freezing for half a second at a time. Warming up
 * prepares everything under a root before it is shown.
 */

/** Lights must stay in the scene while warming up, or the shaders compile for the wrong set of lights. */
function holdsLight(root: Object3D): boolean {
  let found = false;
  root.traverse((o) => {
    if ((o as { isLight?: boolean }).isLight) found = true;
  });
  return found;
}

/** A tiny HDR target like the one the scene is drawn into, so shaders compile for it rather than for the screen. */
let target: WebGLRenderTarget | null = null;
const hdrTarget = (): WebGLRenderTarget => (target ??= new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: true }));

/**
 * Compiles the shaders `root` needs, in parallel where the browser can, for the
 * HDR target the scene is drawn into (compiled for the screen, they come out
 * tone-mapped and would be compiled again when first drawn).
 */
export function compileFor(renderer: WebGLRenderer, root: Object3D, camera: Camera, scene: Scene): Promise<unknown> {
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(hdrTarget());
  const compiling = renderer.compileAsync(root, camera, scene);
  renderer.setRenderTarget(previous);
  return compiling;
}

/**
 * Compiles every shader `root` needs (in parallel where the browser can), then
 * draws what is visible of it once, unculled, into a 1-pixel target, which builds
 * the shadow pass shaders and uploads its textures and buffers. Call it before
 * the root comes into view (e.g. behind the loading screen).
 */
export async function warmUp(renderer: WebGLRenderer, scene: Scene, camera: Camera, root: Object3D = scene): Promise<void> {
  // Compile first. This changes nothing in the scene, so frames can go on being drawn meanwhile.
  await compileFor(renderer, root, camera, scene);

  // Then one draw, all in this task: everything visible under the root, regardless of the
  // view. Hidden objects (like the buildings' close-up detail, 170 MB of it) only got their
  // shaders compiled: uploading them all at once would double the memory a phone needs.
  const culled: [Object3D, boolean][] = [];
  root.traverse((o) => {
    culled.push([o, o.frustumCulled]);
    o.frustumCulled = false;
  });
  // The root itself (it may be waiting hidden to be shown) and its ancestors have to be visible,
  // and (when warming a part of the scene) what isn't under it hidden.
  const shown: [Object3D, boolean][] = [[root, root.visible]];
  root.visible = true;
  for (let o: Object3D = root; o.parent; o = o.parent) {
    shown.push([o.parent, o.parent.visible]);
    o.parent.visible = true;
    for (const sibling of o.parent.children) {
      if (sibling !== o && sibling.visible && !holdsLight(sibling)) {
        shown.push([sibling, true]);
        sibling.visible = false;
      }
    }
  }
  const previous = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(hdrTarget());
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
  } finally {
    for (const [o, wasCulled] of culled) o.frustumCulled = wasCulled;
    for (const [o, visible] of shown.reverse()) o.visible = visible;
    renderer.setRenderTarget(previous);
  }
}
