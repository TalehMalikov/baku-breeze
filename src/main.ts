import './style.css';
import {
  ACESFilmicToneMapping,
  FogExp2,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  Timer,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Atmosphere } from './render/sky';
import { Sun } from './render/sun';
import { createGround } from './world/ground';
import { createOriginMarker } from './world/originMarker';
import { createSurveyGrid } from './world/surveyGrid';

// Placeholder sun until M3 computes the real position for Baku: late afternoon, from the southwest.
const SUN_ELEVATION = 20;
const SUN_AZIMUTH = 235;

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

const camera = new PerspectiveCamera(55, window.innerWidth / window.innerHeight, 1, 40000);
// Start north-northeast of the Maiden Tower, looking south-southwest toward the sun.
camera.position.set(50, 20, -95);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 16, 0);
controls.enableDamping = true;
controls.screenSpacePanning = false; // pan along the ground
controls.minDistance = 10;
controls.maxDistance = 6000;
controls.maxPolarAngle = Math.PI / 2 - 0.03; // stay above the ground
controls.update();

const atmosphere = new Atmosphere(renderer);
const sun = new Sun();
sun.setAngles(SUN_ELEVATION, SUN_AZIMUTH);
scene.environment = atmosphere.setSunDirection(sun.direction);
scene.environmentIntensity = 0.5;

scene.add(atmosphere.sky, sun.light, createGround(), createSurveyGrid(), createOriginMarker());

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const timer = new Timer();
timer.connect(document);

renderer.setAnimationLoop((timestamp) => {
  timer.update(timestamp);
  controls.update(timer.getDelta());
  atmosphere.update(timer.getElapsed(), camera.position);
  renderer.render(scene, camera);
});
