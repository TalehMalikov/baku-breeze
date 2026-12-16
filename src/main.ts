import './style.css';
import {
  ACESFilmicToneMapping,
  FogExp2,
  MathUtils,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  Timer,
  Vector3,
  WebGLRenderer,
} from 'three';
import { loadCityData } from './data/cityData';
import { Input } from './player/input';
import { Player } from './player/player';
import { readViewFromHash, ViewLink } from './player/viewLink';
import { Atmosphere } from './render/sky';
import { Sun } from './render/sun';
import { Hud } from './ui/hud';
import { createCity } from './world/city';
import { createGround } from './world/ground';

// Placeholder sun until M3 computes the real position for Baku: late afternoon, from the southwest.
const SUN_ELEVATION = 24;
const SUN_AZIMUTH = 235;

// Opening view: over the bay, looking northwest past the Old City to the Flame Towers.
const START = { x: 650, y: 300, z: 950, yaw: 48, pitch: -17 };

const container = document.getElementById('app');
if (!container) throw new Error('Missing #app container');

const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
container.appendChild(renderer.domElement);

const scene = new Scene();
// Light haze: nearly clear across Area A, fully hazed by the horizon so the ground blends into the sky.
// Fog color is applied after tone mapping, so it is matched by eye to the sky's horizon.
scene.fog = new FogExp2(0xe1e5e7, 0.0002);

const camera = new PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.3, 40000);

const atmosphere = new Atmosphere(renderer);
const sun = new Sun();
sun.setAngles(SUN_ELEVATION, SUN_AZIMUTH);
scene.environment = atmosphere.setSunDirection(sun.direction);
scene.environmentIntensity = 0.32;
scene.add(atmosphere.sky, sun.light, sun.light.target, createGround());

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const hud = new Hud();
hud.setStatus('Loading Baku…');

let data;
try {
  data = await loadCityData(`${import.meta.env.BASE_URL}data/area-a.json`);
} catch (err) {
  hud.setStatus('Could not load the city data. Run npm run data:fetch, then reload.');
  throw err;
}
const city = createCity(data);
scene.add(city.group);
hud.setStatus(null);

const input = new Input(renderer.domElement);
const player = new Player(city.collision);
scene.add(player.vehicles);
if (!readViewFromHash(player)) {
  player.position.set(START.x, START.y, START.z);
  player.yaw = MathUtils.degToRad(START.yaw);
  player.pitch = MathUtils.degToRad(START.pitch);
}
const viewLink = new ViewLink(player);

const lookDir = new Vector3();
const timer = new Timer();
timer.connect(document);

renderer.setAnimationLoop((timestamp) => {
  timer.update(timestamp);
  const dt = Math.min(timer.getDelta(), 0.1);

  player.update(dt, input);
  input.endFrame();
  player.applyTo(camera, dt);

  // Keep the shadowed area just ahead of the camera, sized to how much ground is in view.
  sun.setShadowExtent(MathUtils.clamp(camera.position.y * 1.6 + 60, 80, 500));
  const ahead = sun.shadowExtent * 0.6;
  camera.getWorldDirection(lookDir);
  const flat = Math.hypot(lookDir.x, lookDir.z) || 1;
  sun.follow(camera.position.x + (lookDir.x / flat) * ahead, camera.position.z + (lookDir.z / flat) * ahead);

  atmosphere.update(timer.getElapsed(), camera.position);
  hud.update({
    mode: player.mode,
    speed: player.speed,
    flySpeed: player.flySpeed,
    running: player.isRunning,
    firstPerson: player.firstPersonInVehicles,
    locked: input.locked,
  });
  viewLink.update(dt);
  renderer.render(scene, camera);
});
