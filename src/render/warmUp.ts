import { HalfFloatType, Object3D, WebGLRenderTarget, type Camera, type Material, type Scene, type WebGLRenderer } from 'three';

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

/** A compiled program as three keeps it (WebGLProgram): `isReady` asks the GPU whether it has finished compiling. */
interface Program {
  isReady(): boolean;
}

/**
 * Resolves once all the programs have compiled. Asks about one at a time, in the order they were
 * started (the browser finishes them about in that order), and only once per program: three's
 * `compileAsync` asks for every material every 10 ms, each a round trip to the GPU process, which
 * kept the page busy for seconds while it waited.
 */
async function compiled(programs: Program[]): Promise<void> {
  let i = 0;
  while (i < programs.length) {
    if (programs[i].isReady()) i++;
    else await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** The programs the materials were compiled into (as `compileAsync` waits for them). */
function programsOf(renderer: WebGLRenderer, materials: Set<Material>): Program[] {
  const programs = new Set<Program>();
  for (const m of materials) {
    const program = (renderer.properties.get(m) as { currentProgram?: Program }).currentProgram;
    if (program) programs.add(program);
  }
  return [...programs];
}

/** Compiles the shaders of `root` for the HDR target, without waiting for them. */
function startCompiling(renderer: WebGLRenderer, root: Object3D, camera: Camera, scene: Scene): Program[] {
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(hdrTarget());
  const materials = renderer.compile(root, camera, scene);
  renderer.setRenderTarget(previous);
  return programsOf(renderer, materials);
}

/**
 * Compiles the shaders `root` needs, in parallel where the browser can, for the
 * HDR target the scene is drawn into (compiled for the screen, they come out
 * tone-mapped and would be compiled again when first drawn).
 */
export function compileFor(renderer: WebGLRenderer, root: Object3D, camera: Camera, scene: Scene): Promise<void> {
  return compiled(startCompiling(renderer, root, camera, scene));
}

/**
 * Compiles what is shown under `root` (which counts as shown), or with `parts` (topmost hidden
 * objects), only those and all beneath them. three's compile walks the whole tree; for the while,
 * its walk is one that takes in only the chosen objects.
 */
function compileSelected(renderer: WebGLRenderer, root: Object3D, camera: Camera, scene: Scene, parts: Set<Object3D> | null = null): Program[] {
  const proto = Object3D.prototype;
  const traverse = proto.traverse;
  proto.traverse = function (this: Object3D, callback: (o: Object3D) => void): void {
    const walk = (o: Object3D, inPart: boolean): void => {
      if (!inPart && o !== root && !o.visible) {
        if (parts?.has(o)) walk(o, true);
        return;
      }
      if (inPart || !parts) callback(o);
      for (const child of o.children) walk(child, inPart);
    };
    walk(this, false);
  };
  try {
    return startCompiling(renderer, root, camera, scene);
  } finally {
    proto.traverse = traverse;
  }
}

/** The topmost hidden objects under `root`: everything hidden lies under one of them. */
function hiddenUnder(root: Object3D): Object3D[] {
  const out: Object3D[] = [];
  const visit = (o: Object3D): void => {
    for (const child of o.children) {
      if (child.visible) visit(child);
      else out.push(child);
    }
  };
  visit(root);
  return out;
}

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

/**
 * Compiles what is hidden under `root`, a few milliseconds' worth per frame (as many hidden parts
 * at a time as fit), and resolves once it has all compiled.
 */
async function compileHidden(renderer: WebGLRenderer, root: Object3D, camera: Camera, scene: Scene): Promise<void> {
  const parts = hiddenUnder(root);
  const programs = new Set<Program>();
  let batch = 64;
  for (let i = 0; i < parts.length; ) {
    await nextFrame();
    const start = performance.now();
    const some = new Set(parts.slice(i, i + batch));
    i += batch;
    for (const p of compileSelected(renderer, root, camera, scene, some)) programs.add(p);
    const took = performance.now() - start;
    batch = took < 4 ? batch * 2 : took > 12 ? Math.max(4, batch >> 1) : batch;
  }
  await compiled([...programs]);
}

/**
 * Starts compiling the shaders of what is shown under `root` (as warmUpShownFirst will want them),
 * without waiting: the GPU compiles them while the page builds the rest of the city, instead of
 * all at once in the warm-up.
 */
export function startCompilingShown(renderer: WebGLRenderer, root: Object3D, camera: Camera, scene: Scene): void {
  compileSelected(renderer, root, camera, scene);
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
  draw(renderer, scene, camera, root);
}

/**
 * The city's warm-up: like warmUp, but only what is shown is compiled before it resolves. What is
 * hidden (close-up detail, the vehicles not yet taken, the snowfall out of season, lights for
 * other hours...) is compiled just after, while the intro still runs; `hidden` resolves when it has.
 */
export async function warmUpShownFirst(renderer: WebGLRenderer, scene: Scene, camera: Camera): Promise<{ hidden: Promise<void> }> {
  await compiled(compileSelected(renderer, scene, camera, scene));
  draw(renderer, scene, camera, scene);
  const hidden = compileHidden(renderer, scene, camera, scene);
  return { hidden };
}

/**
 * One draw, all in this task, into the 1-pixel target: everything visible under the root,
 * regardless of the view.
 */
function draw(renderer: WebGLRenderer, scene: Scene, camera: Camera, root: Object3D): void {
  // Hidden objects (like the buildings' close-up detail, 170 MB of it) only got their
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
