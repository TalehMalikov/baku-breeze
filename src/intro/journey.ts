import {
  Color,
  Float32BufferAttribute,
  FogExp2,
  MathUtils,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import type { FestiveMusic } from '../audio/festiveMusic';
import type { Player } from '../player/player';
import { cityLightUniforms, addBounce, addHaze } from '../render/patches';
import type { Lighting } from '../render/lighting';
import type { PostProcessing } from '../render/post';
import { bakuToday, type LocalTime } from '../render/solar';
import { compileFor } from '../render/warmUp';
import type { Hud } from '../ui/hud';
import { addSeaWaves, updateSea } from '../world/sea';
import { LAYER, SURFACE_Y, surfaceMaterial } from '../world/surfaces';
import type { Terrain } from '../world/terrain';
import { Avatar } from './avatar';
import { createCarriage, type Carriage } from './carriage';
import { LAMP_POWER, ROOM, SPILL, WINDOW } from './layout';
import { WindowMagic } from './magic';
import { Overlay } from './overlay';
import { Soundtrack } from './sound';
import { Steam } from './steam';

/*
 * The intro: a night train into Baku. The page opens on a title card; Begin
 * starts the sound and fades in a compartment gliding over the Caspian in the
 * blue hour, the traveller at the window. The city is built behind a sea mist
 * while the story is told (the build holds up the page for seconds at a time:
 * the story lines and the sway run on the compositor meanwhile). When Baku is
 * ready the khazri blows the mist away and the city lights come up. "See Baku
 * through my eyes" moves the camera into the traveller's eye line; the window
 * turns to light and burns away, and the camera flies out over the bay onto the
 * Boulevard, where walking takes over.
 *
 * The compartment is its own scene, drawn over the city in the same frame by
 * a second render pass (with its own lights, so the city's shaders never see
 * them), placed in world space on the train's path. Until the city is ready
 * only the sky and the sea are drawn (camera layer INTRO_LAYER), so nothing of
 * the half-built city is compiled or shown early.
 */

/** The hour of the journey, Baku time: the blue hour going into night, city lights and the Flame Towers on. */
export const INTRO_HOUR = 17 + 50 / 60;
/** The time the city opens at on the intro page. */
export function introTime(): LocalTime {
  return bakuToday(INTRO_HOUR);
}

const INTRO_LAYER = 9;

/**
 * The train's path over the bay (world space): a straight run north about 500 m off the Boulevard,
 * the window (on the train's left) looking west to the Flame Towers, the TV Tower and the shore.
 */
const TRAIN = { x: 505, y: 7.2, z0: 1240, heading: Math.PI } as const;
/** m/s: gliding while the story is told, slowing to a drift once the invitation is up. */
const SPEED = { story: 6, drift: 1.6 } as const;
/** Where the journey lands: on the Boulevard by the sea railing south of Deniz Mall, the Flame Towers and the TV Tower ahead. */
const LANDING = { x: -25, z: 960, yaw: MathUtils.degToRad(85), pitch: MathUtils.degToRad(3) } as const;
/** On a tall screen (narrow view) the landing turns to the Flame Towers. */
const LANDING_TALL_YAW = MathUtils.degToRad(75);

/** The flight's arc: meters it climbs over the bay, and the height it comes in from over the water. */
const FLIGHT = { rise: 150, approach: 55 } as const;

/** The mist over the sea while the city is built, and the clear air it lifts to. */
const MIST = 0.0034;
/** Over the bay the air clears to a little better than the city's usual (back to normal on the way down). */
const BAY_AIR = 0.55;

/** Story timing, seconds after Begin. */
const T = {
  build: 1.3, // the city's build starts (the carriage has faded in, smooth)
  line1: 3.2,
  line1Out: 9.4,
  line2: 11.0,
  revealEarliest: 13.0, // the mist lifts on the khazri line, once the city is ready
  line2MinOut: 17.5,
  mistLift: 8.0, // seconds the mist takes to clear
  line3After: 2.2, // after line 2 has gone
  line3Hold: 5.6,
  inviteAfter: 7.0, // after line 3 appears (it has faded by then: the invitation takes its place)
  lightsUp: 5.0, // the city lights come up over line 3
} as const;

/** The finale, seconds after the click. */
const F = {
  toEye: 2.8, // the camera moves into the traveller's eye line
  magicIn: [1.2, 3.6], // the window fills with light
  gather: [1.6, 3.0], // motes gather on the pane
  lean: [2.9, 4.9], // leaning in to the glass and through it
  dissolve: [3.7, 4.9],
  flow: [4.0, 7.0],
  fly: 10.0, // the flight from the glass, up over the bay and down onto the Boulevard
} as const;

/** Camera poses in carriage space, for a wide screen and a tall one (blended by aspect). */
const POSE = {
  wide: { pos: new Vector3(-0.72, 1.33, -0.84), target: new Vector3(1.05, 1.42, 0.08), fov: 46 },
  tall: { pos: new Vector3(-0.8, 1.45, -0.26), target: new Vector3(1.05, 1.38, 0.1), fov: 72 },
} as const;

export interface IntroWorld {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  post: PostProcessing;
  lighting: Lighting;
  hud: Hud;
}

export interface IntroCity {
  player: Player;
  music: FestiveMusic;
  terrain: Terrain;
  district: Promise<unknown> | null;
}

type Stage = 'card' | 'story' | 'reveal' | 'invite' | 'finale' | 'done';

const smooth = (a: number, b: number, x: number) => {
  const t = MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const smoother = (t: number) => {
  const x = MathUtils.clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/**
 * Progress along the flight: leaving the glass at speed `k` (path lengths per duration), surging to
 * full speed in the first third, then a long glide down to a soft stop.
 */
const flightCurve = (x: number, k: number) => {
  const t = MathUtils.clamp(x, 0, 1);
  const w = MathUtils.clamp(k / 4, 0, 0.5);
  return (1 - w) * (6 * t * t - 8 * t ** 3 + 3 * t ** 4) + w * (1 - (1 - t) ** 4);
};

export async function startIntro(world: IntroWorld): Promise<Journey> {
  return new Journey(world);
}

export class Journey {
  /** Resolves when the city may start building (shortly after Begin, or on Skip). */
  readonly begun: Promise<void>;
  /** True while the journey drives the camera. */
  active = true;

  private readonly overlay = new Overlay();
  /** The score's finale cue is written to the finale's moments: the chime, passing through the glass, the landing. */
  private readonly sound = new Soundtrack({ chime: F.magicIn[0] - 0.3, glass: F.lean[1], landing: F.lean[1] + F.fly });
  private readonly carriage: Carriage;
  private readonly avatar = new Avatar();
  private readonly magic: WindowMagic;
  private readonly steam = new Steam();
  private readonly pass: RenderPass;
  /** The compartment's camera: the world camera's view with a near plane for things a hand's width away. */
  private readonly innerCam = new PerspectiveCamera(50, 1, 0.02, 120);
  private readonly sea: Mesh;
  private readonly fog: FogExp2;
  private readonly clearAir: number;
  private readonly calm: boolean;

  private stage: Stage = 'card';
  /** Seconds since the page's intro started (animation clock) and since Begin (story clock). */
  private clock = 0;
  private story = -1;
  /** performance.now() at Begin: the story runs on the wall clock, like the captions and the music. */
  private beganAt = 0;
  private startBuild: (() => void) | null = null;
  private city: IntroCity | null = null;
  private cityReady = false;
  private districtReady = false;
  private skipRequested = false;
  private revealAt = -1;
  private line2OutAt = -1;
  private line3At = -1;
  private inviteAt = -1;
  private finaleAt = -1;
  private distance = 0;
  private speed: number = SPEED.story;
  private lastFrame = 0;
  private breathers: (() => void)[] = [];
  /** Where the traveller mostly looks (head yaw, radians). */
  private lookBias = -0.33;

  // Finale scratch.
  private readonly fromPos = new Vector3();
  private readonly fromQuat = new Quaternion();
  private readonly flight = { p0: new Vector3(), p1: new Vector3(), p2: new Vector3(), p3: new Vector3(), q: new Quaternion(), length: 1, from: new Vector3(), to: new Vector3() };
  private readonly pos = new Vector3();
  private readonly quat = new Quaternion();
  private readonly v1 = new Vector3();
  private readonly v2 = new Vector3();
  private readonly v3 = new Vector3();
  private readonly q1 = new Quaternion();
  private readonly m1 = new Matrix4();
  private readonly up = new Vector3(0, 1, 0);

  constructor(private readonly world: IntroWorld) {
    const { renderer, scene, camera, post, lighting } = world;
    world.hud.setStatus(null); // the city's loading box: the story covers the load
    this.calm = this.overlay.reducedMotion;
    this.carriage = createCarriage(renderer);
    this.carriage.group.add(this.avatar.root, this.steam.mesh);
    this.magic = new WindowMagic(this.carriage.group);
    // Everything in the compartment is seen in both phases (intro layer before the city, layer 0 after).
    this.carriage.scene.traverse((o) => o.layers.enable(INTRO_LAYER));

    // The compartment is drawn after the city, over it, with the depth cleared: it's always nearer.
    this.pass = new RenderPass(this.carriage.scene, this.innerCam);
    this.pass.clear = false;
    this.pass.clearDepth = true;
    post.composer.insertPass(this.pass, 1);

    // Until the city is ready: the sky, the stars, the moon's light and a sea of our own.
    for (const o of [lighting.atmosphere.sky, lighting.sun.light, ...lighting.nightSky.group.children]) o.layers.enable(INTRO_LAYER);
    lighting.nightSky.group.traverse((o) => o.layers.enable(INTRO_LAYER));
    this.sea = this.createSea();
    scene.add(this.sea);
    this.fog = scene.fog as FogExp2;
    this.clearAir = this.fog.density;
    this.fog.density = MIST;

    this.begun = new Promise((resolve) => (this.startBuild = resolve));
    this.overlay.setMuted(this.sound.muted);
    this.sound.onChange((m) => this.overlay.setMuted(m));
    this.overlay.onMute(() => {
      this.sound.setMuted(!this.sound.muted);
      this.city?.music.setOn(!this.sound.muted);
    });
    this.overlay.onSkip(() => this.skip());
    window.addEventListener('keydown', this.onKey);

    this.place(0);
    renderer.setAnimationLoop(this.loop);
    // The carriage's shaders and the traveller (loaded, then compiled), before Begin can be pressed (in parallel where the browser can).
    const traveller = this.avatar.ready.then(
      () => compileFor(renderer, this.avatar.root, camera, this.carriage.scene),
      (e: unknown) => console.warn('The traveller could not load:', e),
    );
    void Promise.all([compileFor(renderer, this.carriage.scene, camera, this.carriage.scene), traveller, this.sound.prepared, document.fonts?.ready]).then(() => {
      if (this.stage === 'card') this.overlay.enableBegin(() => this.begin());
    });

    if (import.meta.env.DEV) Object.assign(window, { bakuIntro: this, bakuIntroPose: POSE });
  }

  /** A sea for before the city exists: the city's own water material, out to the horizon. */
  private createSea(): Mesh {
    const size = 24000;
    const g = new PlaneGeometry(size, size, 48, 48);
    g.rotateX(-Math.PI / 2);
    const color = new Color('#52708c');
    const n = g.getAttribute('position').count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set([color.r, color.g, color.b], i * 3);
    g.setAttribute('color', new Float32BufferAttribute(c, 3));
    const m = surfaceMaterial({ roughness: 0.045 });
    addSeaWaves(m);
    addHaze(m);
    addBounce(m);
    const sea = new Mesh(g, m);
    sea.name = 'intro-sea';
    sea.position.set(TRAIN.x, SURFACE_Y, TRAIN.z0);
    sea.renderOrder = LAYER.sea;
    sea.receiveShadow = true;
    sea.layers.enable(INTRO_LAYER);
    return sea;
  }

  private readonly onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && this.stage !== 'done') this.skip();
  };

  /** Lets a frame be drawn between steps of the city's build. */
  breathe(): Promise<void> {
    return new Promise((resolve) => {
      this.breathers.push(resolve);
      // Hidden tabs draw no frames: don't hold the build up.
      window.setTimeout(resolve, 120);
    });
  }

  /** The city data couldn't load. */
  fail(): void {
    this.overlay.root.classList.add('gone');
    document.documentElement.classList.remove('intro-playing');
  }

  /** The city is built and its shaders prepared; the main loop takes over drawing. */
  ready(city: IntroCity): void {
    this.city = city;
    this.cityReady = true;
    performance.mark('intro:ready');
    this.world.scene.remove(this.sea);
    this.sea.geometry.dispose();
    this.world.camera.layers.set(0);
    const done = () => (this.districtReady = true);
    if (city.district) {
      void city.district.then(done, done);
      // Don't wait for ever on the district.
      window.setTimeout(done, 25000);
    } else done();
    if (this.skipRequested) this.land(true);
  }

  private begin(): void {
    if (this.stage !== 'card') return;
    this.stage = 'story';
    performance.mark('intro:story');
    this.story = 0;
    this.beganAt = performance.now();
    this.sound.start({ line1: T.line1, line2: T.line2 });
    this.overlay.begun();
    this.overlay.line(0, T.line1, T.line1Out - T.line1);
    this.overlay.line(1, T.line2);
    // (In development, ?hold keeps the city from building until bakuIntro.build() is called: for stills of the story.)
    if (!(import.meta.env.DEV && location.search.includes('hold'))) window.setTimeout(() => this.startBuild?.(), T.build * 1000);
  }

  /** Development: starts a held build. */
  build(): void {
    this.startBuild?.();
  }

  private skip(): void {
    if (this.stage === 'done' || this.skipRequested) return;
    this.skipRequested = true;
    if (this.stage === 'card') {
      this.stage = 'story';
      performance.mark('intro:story');
      this.overlay.begun();
    }
    this.startBuild?.();
    if (this.cityReady) this.land(true);
    else this.overlay.waiting(true);
  }

  // --- Per frame.

  /** Drawing before the city is ready: the sky, the sea and the compartment. */
  private readonly loop = (timestamp: number) => {
    const dt = this.lastFrame ? Math.min((timestamp - this.lastFrame) / 1000, 0.1) : 0;
    this.lastFrame = timestamp;
    const { lighting, post, renderer, camera } = this.world;
    this.tick(dt);
    lighting.update(timestamp, camera.position);
    lighting.atmosphere.update(this.clock, camera.position);
    updateSea(this.clock);
    renderer.toneMappingExposure = lighting.exposure;
    post.setBloom(lighting.exposure, lighting.darkness);
    camera.layers.set(INTRO_LAYER);
    post.render(dt);
    camera.layers.set(0);
    const waiting = this.breathers;
    this.breathers = [];
    for (const r of waiting) r();
  };

  /** From the main loop once the city is ready. */
  update(dt: number, camera: PerspectiveCamera): void {
    void camera;
    this.tick(dt);
  }

  private tick(dt: number): void {
    this.clock += dt;
    if (this.story >= 0) this.story = (performance.now() - this.beganAt) / 1000;
    const s = this.story;

    if (this.stage === 'story' || this.stage === 'reveal' || this.stage === 'invite') this.timeline(s);

    // The train glides on, slowing to a drift once the invitation is up.
    const want = this.stage === 'invite' || this.stage === 'finale' ? SPEED.drift : SPEED.story;
    this.speed += (want - this.speed) * (1 - Math.exp(-dt / 6));
    if (this.stage !== 'card') this.distance += this.speed * dt;
    this.place(dt);
  }

  /** The story's beats after Begin. */
  private timeline(s: number): void {
    if (this.stage === 'story' && this.cityReady && this.districtReady && s >= T.revealEarliest && !this.skipRequested) {
      this.stage = 'reveal';
      performance.mark('intro:reveal');
      this.revealAt = s;
      this.line2OutAt = Math.max(T.line2MinOut, s + 4.5);
      this.sound.khazri();
    }
    if (this.revealAt >= 0) {
      const u = (s - this.revealAt) / T.mistLift;
      const k = smoother(u);
      this.fog.density = Math.exp(Math.log(MIST) + (Math.log(this.clearAir * BAY_AIR) - Math.log(MIST)) * k);
      if (this.line2OutAt >= 0 && s >= this.line2OutAt) {
        this.overlay.lineOut(1);
        this.line3At = s + T.line3After;
        this.line2OutAt = -1;
      }
      if (this.line3At >= 0 && s >= this.line3At && this.inviteAt < 0) {
        this.overlay.line(2, 0, T.line3Hold);
        this.inviteAt = s + T.inviteAfter;
      }
      // The lights come up through line 3, "street by street".
      const lights = this.line3At >= 0 ? smooth(this.line3At, this.line3At + T.lightsUp, s) : 0;
      cityLightUniforms.cityLights.value = 0.7 * (0.35 + 0.65 * lights);
      if (this.inviteAt >= 0 && s >= this.inviteAt && this.stage === 'reveal') {
        this.stage = 'invite';
        performance.mark('intro:invite');
        this.overlay.invite(() => this.chooseEyes());
        this.sound.invite();
      }
    } else if (this.cityReady) {
      // Behind the mist, the lights wait low.
      cityLightUniforms.cityLights.value = 0.7 * 0.35;
    }
  }

  /** The camera pose in the compartment for this screen shape. */
  private restPose(pos: Vector3, target: Vector3): number {
    const aspect = this.world.camera.aspect;
    const k = smooth(0.62, 1.45, aspect); // 0 tall .. 1 wide
    pos.lerpVectors(POSE.tall.pos, POSE.wide.pos, k);
    target.lerpVectors(POSE.tall.target, POSE.wide.target, k);
    return POSE.tall.fov + (POSE.wide.fov - POSE.tall.fov) * k;
  }

  /** Moves the train, the compartment's life and the camera. */
  private place(dt: number): void {
    const { camera } = this.world;
    const g = this.carriage.group;
    const t = this.clock;
    // The train: along its line, rolling a little on the swell and the rails.
    const roll = this.calm ? 0 : MathUtils.degToRad(0.22) * Math.sin(t * 0.97) + MathUtils.degToRad(0.08) * Math.sin(t * 2.3 + 1);
    const pitch = this.calm ? 0 : MathUtils.degToRad(0.06) * Math.sin(t * 0.61 + 2);
    g.position.set(TRAIN.x, TRAIN.y + (this.calm ? 0 : 0.02 * Math.sin(t * 0.8)), TRAIN.z0 - this.distance);
    g.rotation.set(pitch, TRAIN.heading, roll, 'YXZ');
    g.updateMatrixWorld(true);

    // The traveller looks out, turning now and then toward what's coming.
    const look = this.lookBias + 0.1 * Math.sin(t * 0.21 + 0.6) + 0.05 * Math.sin(t * 0.53);
    this.avatar.update(t, this.stage === 'finale' ? look * Math.max(0, 1 - (t - this.finaleAt) / 1.5) : look, -roll * 0.6);
    this.steam.update(t);
    const flicker = 1 + 0.015 * Math.sin(t * 13.1) * Math.sin(t * 3.7);
    this.carriage.lamps[0].intensity = LAMP_POWER * flicker;
    this.carriage.lamps[1].intensity = LAMP_POWER * SPILL * flicker;

    // The window's magic and the camera.
    let magic = 0;
    let dissolve = 0;
    let gather = 0;
    let flow = 0;
    if (this.stage === 'finale' || this.stage === 'done') {
      // On the animation clock: a hitch pauses the finale rather than jumping it.
      const f = t - this.finaleAt;
      magic = smooth(F.magicIn[0], F.magicIn[1], f);
      dissolve = smooth(F.dissolve[0], F.dissolve[1], f);
      gather = smooth(F.gather[0], F.gather[1], f);
      flow = MathUtils.clamp((f - F.flow[0]) / (F.flow[1] - F.flow[0]), 0, 1.3);
      if (this.stage === 'finale' && !this.calm) this.finaleCamera(f);
    }
    // At rest in the compartment (and there throughout the finale with reduced motion: the window glows, the picture dips).
    if ((this.stage !== 'finale' && this.stage !== 'done') || (this.calm && this.stage === 'finale')) {
      const fov = this.restPose(this.v1, this.v2);
      this.v1.applyMatrix4(g.matrixWorld);
      this.v2.applyMatrix4(g.matrixWorld);
      camera.position.copy(this.v1);
      camera.up.set(0, 1, 0).applyQuaternion(g.quaternion);
      camera.lookAt(this.v2);
      camera.up.set(0, 1, 0);
      this.setFov(fov);
    }
    const pixelScale = this.world.renderer.domElement.height / (2 * Math.tan(MathUtils.degToRad(camera.fov) / 2));
    this.magic.update(t, magic, dissolve, gather, flow, pixelScale);
    this.syncInner();
    void dt;
  }

  private setFov(fov: number): void {
    const camera = this.world.camera;
    if (Math.abs(camera.fov - fov) > 1e-3) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  // --- The finale: through my eyes.

  private chooseEyes(): void {
    if (this.stage !== 'invite') return;
    this.stage = 'finale';
    performance.mark('intro:finale');
    this.finaleAt = this.clock;
    this.overlay.chosen();
    this.sound.magic();
    // Where the camera starts, in the compartment (which keeps moving).
    const camera = this.world.camera;
    const g = this.carriage.group;
    this.fromPos.copy(camera.position).applyMatrix4(this.m1.copy(g.matrixWorld).invert());
    this.fromQuat.copy(g.quaternion).invert().multiply(camera.quaternion);
    if (this.calm) {
      // Reduced motion: the window glows, the picture dips to dark and opens on the Boulevard.
      window.setTimeout(() => this.overlay.dark(true), 3200);
      window.setTimeout(() => this.land(false), 4200);
    }
  }

  /** The camera's path through the finale, `f` seconds after the click. */
  private finaleCamera(f: number): void {
    const camera = this.world.camera;
    const g = this.carriage.group;
    if (f < F.lean[1]) {
      // In the compartment: up beside the traveller's head into their eye line, then leaning in to the glass and through it.
      const eye = this.avatar.eye(this.v1).add(this.v3.set(0, 0.05, -0.16));
      const outward = this.v2.set(1, 0.015, 0).normalize();
      this.m1.lookAt(eye, this.v3.copy(eye).add(outward), this.up);
      this.q1.setFromRotationMatrix(this.m1);
      const a = smoother(f / F.toEye);
      this.pos.lerpVectors(this.fromPos, eye, a);
      this.quat.slerpQuaternions(this.fromQuat, this.q1, a);
      // Slow at first, gathering speed toward the glass (a cubic ease-in): about 3 m/s at the pane.
      const lean = MathUtils.clamp((f - F.lean[0]) / (F.lean[1] - F.lean[0]), 0, 1);
      this.pos.lerp(this.v3.set(ROOM.halfX + 0.05, WINDOW.y - 0.04, eye.z + 0.04), lean * lean * lean);
      camera.position.copy(this.pos).applyMatrix4(g.matrixWorld);
      camera.quaternion.copy(g.quaternion).multiply(this.quat);
      this.setFov(MathUtils.lerp(this.restFov(), 58, a));
      // The traveller stays beside us until we pass them.
      this.avatar.root.visible = this.pos.x < eye.x + 0.12;
      if (f > F.lean[1] - 0.6 && !this.overlay.root.classList.contains('flying')) this.overlay.flying();
      return;
    }
    if (!this.flightReady) this.planFlight(this.v2.set(1, 0, 0).transformDirection(g.matrixWorld));
    const x = (f - F.lean[1]) / F.fly;
    const fl = this.flight;
    const u = flightCurve(x, (3 * F.fly) / fl.length);
    // Along a cubic Bezier: up and out over the bay, round and down onto the Boulevard.
    const p = camera.position;
    const iu = 1 - u;
    p.copy(fl.p0).multiplyScalar(iu * iu * iu);
    p.addScaledVector(fl.p1, 3 * iu * iu * u).addScaledVector(fl.p2, 3 * iu * u * u).addScaledVector(fl.p3, u * u * u);
    // Looking out ahead at first, then at the city in front of the landing, settling into the walking view.
    const focus = this.v3.lerpVectors(fl.from, fl.to, smooth(0.06, 0.65, u));
    this.m1.lookAt(p, focus, this.up);
    this.q1.setFromRotationMatrix(this.m1);
    camera.quaternion.slerpQuaternions(this.q1, fl.q, smooth(0.8, 1, u));
    this.setFov(MathUtils.lerp(58, this.city?.player.baseFov ?? 60, smooth(0.3, 1, u)));
    this.fog.density = this.clearAir * MathUtils.lerp(BAY_AIR, 1, smooth(0.35, 1, u));
    this.avatar.root.visible = false;
    if (x >= 1) this.land(false);
  }

  private flightReady = false;

  /** The compartment's camera follows the world camera. */
  private syncInner(): void {
    const c = this.world.camera;
    const i = this.innerCam;
    i.position.copy(c.position);
    i.quaternion.copy(c.quaternion);
    if (i.fov !== c.fov || i.aspect !== c.aspect) {
      i.fov = c.fov;
      i.aspect = c.aspect;
      i.updateProjectionMatrix();
    }
    i.updateMatrixWorld();
  }

  private restFov(): number {
    return this.restPose(new Vector3(), new Vector3());
  }

  private landingYaw(): number {
    return this.world.camera.aspect < 1 ? LANDING_TALL_YAW : LANDING.yaw;
  }

  /** Plans the flight from where the camera left the window to the landing on the Boulevard. */
  private planFlight(outward: Vector3): void {
    this.flightReady = true;
    const fl = this.flight;
    const ground = this.city ? Math.max(this.city.terrain.heightAt(LANDING.x, LANDING.z), 0) : 2;
    const out = outward.setY(0).normalize();
    const yaw = this.landingYaw();
    const fwd = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    fl.p0.copy(this.world.camera.position);
    fl.p3.set(LANDING.x, ground + 1.7, LANDING.z);
    const span = Math.hypot(fl.p3.x - fl.p0.x, fl.p3.z - fl.p0.z);
    fl.p1.copy(fl.p0).addScaledVector(out, span * 0.3);
    fl.p1.y += FLIGHT.rise;
    // Coming in over the water from the south-east (wide of Deniz Mall), turning to the landing view at the end.
    fl.p2.copy(fl.p3).addScaledVector(this.v1.set(-fwd.x, 0, -fwd.z + 1.2).normalize(), span * 0.42);
    fl.p2.y += FLIGHT.approach;
    // What the camera looks at: far out ahead of the window at first, then the city in front of the landing.
    fl.from.copy(fl.p0).addScaledVector(out, 520);
    fl.from.y = SURFACE_Y;
    fl.to.copy(fl.p3).addScaledVector(fwd, 400);
    fl.to.y += 400 * Math.tan(LANDING.pitch);
    // Rough length of the curve.
    let len = 0;
    const a = new Vector3().copy(fl.p0);
    const b = new Vector3();
    for (let i = 1; i <= 32; i++) {
      const u = i / 32;
      const iu = 1 - u;
      b.copy(fl.p0).multiplyScalar(iu * iu * iu).addScaledVector(fl.p1, 3 * iu * iu * u).addScaledVector(fl.p2, 3 * iu * u * u).addScaledVector(fl.p3, u * u * u);
      len += a.distanceTo(b);
      a.copy(b);
    }
    fl.length = len;
    const e = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromAxisAngle(this.up, yaw));
    fl.q.setFromRotationMatrix(e).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), LANDING.pitch));
  }

  // --- Landing: walking takes over.

  private land(cut: boolean): void {
    if (this.stage === 'done' || !this.city) return;
    const { player } = this.city;
    const { camera, post, scene } = this.world;
    const finish = () => {
      this.stage = 'done';
      performance.mark('intro:done');
      this.active = false;
      const ground = Math.max(this.city!.terrain.heightAt(LANDING.x, LANDING.z), 0);
      player.restore('walk', LANDING.x, ground + 1.7, LANDING.z, this.landingYaw(), LANDING.pitch);
      camera.fov = player.baseFov;
      camera.updateProjectionMatrix();
      post.composer.removePass(this.pass);
      this.fog.density = this.clearAir;
      cityLightUniforms.cityLights.value = 0.7;
      scene.remove(this.sea);
      this.world.hud.setStatus(null);
      this.overlay.waiting(false);
      this.overlay.land();
      this.sound.land();
      window.removeEventListener('keydown', this.onKey);
      // Let the compartment go a moment later (its last frame may still be in flight).
      window.setTimeout(() => {
        this.carriage.dispose();
        this.avatar.dispose();
        this.magic.dispose();
        this.steam.dispose();
      }, 500);
    };
    if (cut) {
      // Skipping: dip to black, cut to the Boulevard, fade in.
      this.overlay.dark(true);
      window.setTimeout(() => {
        finish();
        window.setTimeout(() => this.overlay.dark(false), 150);
      }, 650);
    } else {
      finish();
      if (this.calm) window.setTimeout(() => this.overlay.dark(false), 150);
    }
  }
}
