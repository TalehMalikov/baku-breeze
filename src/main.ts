import './style.css';
import {
  CustomToneMapping,
  MathUtils,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  Timer,
  Vector3,
  WebGLRenderer,
  type Mesh,
  type Object3D,
} from 'three';
import { loadBusStopsData, type BusStopsData } from './data/busStopsData';
import { loadCityData } from './data/cityData';
import { loadJunctionsData, type JunctionsData } from './data/junctionsData';
import { loadLandmarkData, type LandmarkData } from './data/landmarkData';
import { loadPropsData, type PropsData } from './data/propsData';
import { loadTerrainData } from './data/terrainData';
import { Input } from './player/input';
import { carPartsNow, createFerrari, loadCarParts, loadLightCarParts } from './player/models/ferrari';
import { Player } from './player/player';
import { TouchControls } from './player/touch';
import { readTimeFromHash, readViewFromHash, ViewLink } from './player/viewLink';
import { FarShadow, addFarShadow } from './render/farShadow';
import { Lighting, WINTER } from './render/lighting';
import { addBounce, addHaze } from './render/patches';
import { DEFAULT_SEASON, readSeasonFromLocation, season } from './render/season';
import { addSnow } from './render/snowCover';
import { PostProcessing, TONE_LOOK } from './render/post';
import { FrameGovernor } from './render/frameGovernor';
import { QUALITY, TOUCH_FIRST } from './render/quality';
import { bakuToday } from './render/solar';
import { warmUp, warmUpShownFirst } from './render/warmUp';
import { Hud } from './ui/hud';
import { LoadingCard } from './ui/loading';
import { ContextMenu } from './ui/contextMenu';
import { Credits } from './ui/credits';
import { TimePanel } from './ui/timePanel';
import { createAzadliqMasts } from './world/azadliqMasts';
import { azadliqBusStops, azadliqProps, createAzadliqGround, joinAzadliqGround } from './world/azadliqSquare';
import { azadliqTraffic } from './world/azadliqTraffic';
import { createCity } from './world/city';
import { highlandProps } from './world/landmarks/highlandSite';
import { carriageway } from './world/carriageway';
import { Crossroads } from './world/crossroads';
import { DAB_ON, dabArea, dabBusStops, dabCarriageway, dabClosed, dabProps, DriveAtBaku, prepareDriveAtBaku } from './world/driveAtBaku';
import { createGround } from './world/ground';
import { updateLandmarks } from './world/landmarks';
import { Terrain } from './world/terrain';
import { createStreetFurniture, updateStreetFurniture } from './world/streetFurniture';
import { updateRooftops } from './world/rooftops';
import { updateSea } from './world/sea';
import { createTrees, updateTrees } from './world/trees';
import { updateBuildingDetail } from './world/buildings';
import { Traffic } from './world/traffic';
import { BusStops } from './world/busStops';
import { BoatTour } from './world/boatTour';
import { Pedestrians } from './world/pedestrians';
import { MUSIC_SPOTS, NewYear, onSeason, setSeasonDate } from './world/newYear';
import { fairKeepsClearOf } from './world/newYear/fairLayout';
import { FestiveMusic } from './audio/festiveMusic';
import { CarSounds } from './audio/carSounds';
import { Compass } from './ui/compass';
import { SoundButton } from './ui/soundButton';
import { Speedometer } from './ui/speedometer';
import { ThumbStick } from './ui/thumbStick';
import { introTime, startIntro } from './intro/journey';
import { pretexturesReady, releasePretextures, startPretextures } from './world/pretextures';
import { Snowfall } from './world/snowfall';
import { Impacts } from './world/impacts';

/** Load timeline marks (`load:*` in the browser's performance entries): cheap, and readable on the live site. */
const mark = (step: string) => performance.mark(`load:${step}`);
mark('main');
// The landmarks' stone textures, drawn by workers meanwhile (started by the title card).
startPretextures();

// Opening view: over the bay, looking northwest past the Old City to the Flame Towers.
const START = { x: 650, y: 300, z: 950, yaw: 48, pitch: -17 };

// The site opens on the intro's title card (intro/card.ts): Begin plays a night train into Baku while the
// city loads, Skip goes straight to the city. A link to a view skips the journey: the card just shows
// the city loading, then fades into the view.
const INTRO = document.documentElement.dataset.page === 'intro';
const ROOT = import.meta.env.BASE_URL;

const container = document.getElementById('app');
if (!container) throw new Error('Missing #app container');

const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
const fullPixelRatio = Math.min(window.devicePixelRatio, QUALITY.pixelRatio);
renderer.setPixelRatio(fullPixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = CustomToneMapping; // AgX with a look (post.ts)
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
container.appendChild(renderer.domElement);

/** Vertical field of view for the screen's shape: wider on a portrait phone, so it doesn't feel like a keyhole. */
const fitFov = (aspect: number) => (aspect < 1 ? 60 + (1 - aspect) * 30 : 60);

const scene = new Scene();
const camera = new PerspectiveCamera(fitFov(window.innerWidth / window.innerHeight), window.innerWidth / window.innerHeight, 0.3, 40000);
const post = new PostProcessing(renderer, scene, camera);

// Sun, sky, haze and night, for the time in the link or else early afternoon today in Baku.
const lighting = new Lighting(renderer, scene);
lighting.nightSky.setPixelRatio(renderer.getPixelRatio());
const START_HOUR = 13; // Baku local time: the sun near its highest, in any season
const startTime = readTimeFromHash() ?? (INTRO ? introTime() : null) ?? bakuToday(START_HOUR);
lighting.setTime(startTime);
// The season: summer unless the link asks for winter (not tied to the date on the clock).
season.set(readSeasonFromLocation() ?? DEFAULT_SEASON, true);
season.listen((_s, blend) => {
  lighting.setWinter(blend);
  post.toneLook.value.y = TONE_LOOK.saturation + (WINTER.saturation - TONE_LOOK.saturation) * blend;
});
scene.add(createGround());

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  post.setSize(window.innerWidth, window.innerHeight);
});

const hud = new Hud();
// The intro starts drawing its carriage at once and covers the loading with its story; a link to a view gets the loading card.
const intro = INTRO ? await startIntro({ renderer, scene, camera, post, lighting, hud }) : null;
mark('intro');
const loader = intro ? null : new LoadingCard();
/** Between steps of the build: a frame for the intro's carriage, or the loading line on its way to `to` over about `seconds`. */
const breathe = (to: number, seconds: number): Promise<void> => (intro ? intro.breathe() : loader ? loader.step(to, seconds) : Promise.resolve());
void loader?.step(0.3, 3);

let data;
let terrain;
let landmarks: LandmarkData | null = null;
let props: PropsData | null = null;
let busStopsData: BusStopsData | null = null;
let junctionInfo: JunctionsData | null = null;
try {
  const base = `${ROOT}data/`;
  const [cityData, terrainData, landmarkData, propsData, stopsData, junctionsData] = await Promise.all([
    loadCityData(`${base}area-a.json`),
    loadTerrainData(`${base}terrain-a.bin`),
    // The city still works without the landmarks; they fall back to plain boxes.
    loadLandmarkData(`${base}landmarks-a.json`).catch((err: unknown) => {
      console.warn('Landmarks unavailable:', err);
      return null;
    }),
    loadPropsData(`${base}props-a.json`).catch((err: unknown) => {
      console.warn('Trees and street furniture unavailable:', err);
      return null;
    }),
    loadBusStopsData(`${base}busStops.json`).catch((err: unknown) => {
      console.warn('Bus stops unavailable:', err);
      return null;
    }),
    loadJunctionsData(`${base}junctions.json`).catch((err: unknown) => {
      console.warn('Junction details unavailable:', err);
      return null;
    }),
  ]);
  junctionInfo = junctionsData;
  props = propsData;
  busStopsData = stopsData;
  data = cityData;
  landmarks = landmarkData;
  terrain = new Terrain(terrainData);
  mark('data');
} catch (err) {
  hud.setStatus('Could not load the city data. Run npm run data:fetch, then reload.');
  intro?.fail();
  loader?.fail();
  throw err;
}
// With the city's own data in, start on the district's big model while the title card is up (downloaded, parsed and laid onto the terrain).
const DAB_BASE = `${ROOT}data/dab/`;
if (DAB_ON) DriveAtBaku.prefetch(DAB_BASE, terrain);
// And on the player's car, much smaller.
const CAR_BASE = `${ROOT}data/car/`;
const carLoading = loadCarParts(CAR_BASE);
carLoading.catch(() => undefined); // reported below
// The intro builds the city only once the journey has begun (the build holds up the page for seconds).
if (intro) await intro.begun;
else await breathe(0.62, 5);
mark('begun');
await pretexturesReady();
// Azadliq Square and the avenue before Government House are ours: laid before the district's hole is cut.
const azadliq = createAzadliqGround(terrain);
prepareDriveAtBaku();
// Our trees, lamps and benches step out of the district's carriageways, and off the square.
if (props) props = azadliqProps(dabProps(props));
// The junctions: painted onto the roads, with their lights and signs (the district has its own).
carriageway.build(data);
const crossroads = new Crossroads(data, junctionInfo, terrain, landmarks?.oldCity ?? null, DAB_ON ? (x, z) => dabArea().inside(x, z) : () => false);
const city = createCity(data, terrain, landmarks, (builder) => crossroads.paint(builder));
joinAzadliqGround(city.group, azadliq);
scene.add(city.group);
mark('city');
// The district from DriveAtBaku's map (his circuit; the Government House district on phones). If it was laid
// in time (a first visit's intro lays it while the city is built), it joins the city here and is readied with it.
const district = DAB_ON ? new DriveAtBaku() : null;
let districtNow = district?.attachNow(DAB_BASE, scene) ?? false;
await breathe(0.72, 1.5);
// Nor do they stand in Highland Park's stairs or the funicular's cutting.
if (props) props = highlandProps(props);
// The New Year fair's stalls on Fountain Square keep off its benches, lamps and trees.
if (props) fairKeepsClearOf(props);
// The floodlight masts along the square (their light joins the street lamps' when it is baked).
const masts = createAzadliqMasts(terrain);
if (masts) scene.add(masts);
if (props) scene.add(createTrees(props, terrain), createStreetFurniture(props, terrain));
mark('trees');
await breathe(0.82, 1.5);
// The traffic drives the avenue's nine lanes before Government House (OSM maps four).
const traffic = new Traffic(azadliqTraffic(data), terrain);
mark('traffic');
// No cars down the odd street the district built over.
const closed = dabClosed();
if (closed) traffic.close(closed);
// Bus stops step back out of the district's carriageways too; the buses still pull up at our lanes.
const stops = busStopsData ? dabBusStops(azadliqBusStops(busStopsData)) : null;
const busStops = stops ? new BusStops(stops.drawn, terrain) : null;
mark('busStops');
if (stops) traffic.setStops(stops.served);
crossroads.connect(traffic);
const pedestrians = new Pedestrians(data, terrain, {
  props,
  landmarks,
  busStops: stops?.drawn ?? null,
  collision: city.collision,
  carriageway: dabCarriageway(),
  crossroads,
});
// The cars give way to people on the crossings, and at a zebra to anyone about to step out.
traffic.yieldTo(pedestrians.walkers);
mark('people');
pedestrians.setTime(startTime.hours);
scene.add(traffic.group, pedestrians.group, crossroads.group);
await breathe(0.88, 1);
if (busStops) scene.add(busStops.group);
// The Mirvari's sightseeing trips round the bay from the pier by the Sea Terminal.
const boatTour = new BoatTour(terrain);
boatTour.setTime(startTime.hours);
scene.add(boatTour.group);
mark('boat');
// Baku's New Year: the tree at Azneft, the trees and lights on Fountain Square and Tarqovu (in season only).
const newYear = new NewYear(terrain);
scene.add(newYear.group);
mark('newYear');
// Winter's falling snow (hidden in summer, compiled with the rest below).
const snowfall = new Snowfall();
scene.add(snowfall.mesh);
mark('snowfall');
const pretextures = releasePretextures();

const input = new Input(renderer.domElement);
const player = new Player(city.collision, terrain);
// What a car or bike can't drive through, and what happens when it hits something.
const impacts = new Impacts(city.collision, terrain);
player.obstacles = impacts.obstacles;
impacts.setTraffic(traffic);
impacts.setPeople(pedestrians);
impacts.setPlayer(player, post);
scene.add(impacts.group);
player.baseFov = camera.fov;
window.addEventListener('resize', () => (player.baseFov = fitFov(window.innerWidth / window.innerHeight)));
scene.add(player.vehicles);
// The car's model, if it's here by now (it joins the warm-up below); else it comes in the background.
const carParts = carPartsNow();
if (carParts) player.car.setModel(createFerrari(carParts));
mark('player');
if (district && !districtNow) districtNow = district.attachNow(DAB_BASE, scene);
// Tickets for the boat trip at the kiosk on the pier (B).
boatTour.connect(player);
// Touch gestures work on any touch screen; phones and tablets also get the touch hints.
const touch = new TouchControls(renderer.domElement, player, camera, terrain, input);
if (TOUCH_FIRST) hud.useTouch();
if (!readViewFromHash(player)) {
  player.position.set(START.x, START.y, START.z);
  player.yaw = MathUtils.degToRad(START.yaw);
  // A tall phone screen shows more sky: look a little further down.
  player.pitch = MathUtils.degToRad(START.pitch - (camera.aspect < 1 ? 8 : 0));
}

// Every lit surface fades into the sky's horizon color with distance, gets light
// bounced off the sunlit city, and takes shadows from the far city beyond the
// sharp shadows near the camera.
const dress = (root: Object3D): void => root.traverse((o) => {
  const material = (o as Mesh).material;
  for (const m of Array.isArray(material) ? material : material ? [material] : []) {
    if (m instanceof MeshStandardMaterial) {
      addHaze(m);
      addBounce(m);
      addFarShadow(m);
      // And in winter, snow on whatever faces up.
      addSnow(m);
    }
  }
});
dress(scene);
player.car.onModel.push((model) => {
  dress(model.root);
  dress(impacts.group); // its wrecks
});
const farShadow = new FarShadow(renderer, scene);
farShadow.addCasters(city.group);
mark('patched');
// Else the district arrives in the background, readied hidden like the rest of the city, so it doesn't stall when it first comes into view.
const districtLoading = districtNow
  ? Promise.resolve()
  : district
      ?.load(DAB_BASE, terrain, scene, farShadow, renderer, camera, (root) => warmUp(renderer, scene, camera, root))
      .catch((err: unknown) => console.warn('DriveAtBaku district unavailable:', err));

// Prepare every shader, texture and buffer now, behind the loading message, so
// nothing stalls the first time it comes into view (on phones, for up to seconds).
// The lighting first, so the shaders compile for the sky's reflections and the sun as they'll be drawn.
lighting.update(performance.now(), camera.position);
await breathe(0.97, 3);
mark('warmUp');
// What is shown compiles first; what is hidden (close-up detail, vehicles, lights for other hours...) then
// compiles a few milliseconds' worth per frame, still behind the intro: compiled after the reveal, it froze the
// flight over the bay for up to a second.
const { hidden: hiddenCompiled } = await warmUpShownFirst(renderer, scene, camera);
mark('warm');
await hiddenCompiled;
mark('warm-hidden');
// The district readied with the city: its ground heights for walking (after everything was placed, as when it comes later) and its far shadows.
if (districtNow) district?.finish(terrain, farShadow);
// Compiled and uploaded with the rest above; now shown only if it's the season on the clock.
setSeasonDate(startTime);
// A car that came late: readied hidden, then swapped in.
if (!carParts) {
  carLoading
    .then(async (parts) => {
      const model = createFerrari(parts);
      const wrecks = impacts.setCarModel(model);
      dress(model.root);
      dress(wrecks);
      model.root.visible = false;
      scene.add(model.root);
      await warmUp(renderer, scene, camera, model.root);
      await warmUp(renderer, scene, camera, wrecks);
      player.car.setModel(model);
    })
    .catch((err: unknown) => console.warn('The car model is unavailable (a plain one stands in):', err));
}
// The wrecks' lighter model, in the background too (a phone's car is light as it is).
if (!QUALITY.low) {
  carLoading
    .then(() => loadLightCarParts(CAR_BASE))
    .then(async (parts) => {
      const wrecks = impacts.wrecks.setLightModel(createFerrari(parts));
      dress(wrecks);
      await warmUp(renderer, scene, camera, wrecks);
    })
    .catch((err: unknown) => console.warn('The lighter car is unavailable (wrecks keep the full one):', err));
}
// With the intro, the regular hint waits until the journey lands in the city.
if (!intro) hud.setStatus(null);

const timePanel = new TimePanel(startTime, (t) => {
  lighting.setTime(t);
  pedestrians.setTime(t.hours);
  boatTour.setTime(t.hours);
  setSeasonDate(t);
});
const viewLink = new ViewLink(player, () => timePanel.value, () => season.season);
// A phone's browser can drop the 3D context when memory runs short. three.js brings it back
// and re-uploads the scene, but what was baked into textures (the sky's reflections and the
// far shadows) is gone: bake it again, and prepare the shaders again before they're needed.
renderer.domElement.addEventListener('webglcontextrestored', () => {
  lighting.setTime(timePanel.value);
  farShadow.invalidate();
  warmUp(renderer, scene, camera).catch((err: unknown) => console.warn('Warm-up after a lost context failed:', err));
});
new ContextMenu(renderer.domElement, {
  goTo: (place, yaw, pitch) => player.flyTo(place.x, place.z, place.eye, yaw, pitch),
  mode: () => player.mode,
  setMode: (mode) => player.setMode(mode),
  flySpeed: () => player.flySpeed,
  scaleFlySpeed: (factor) => player.scaleFlySpeed(factor),
  release: () => {
    input.releaseAll();
    touch.release();
  },
  copyLink: () =>
    navigator.clipboard.writeText(viewLink.link()).then(
      () => hud.flash('Link to this view copied'),
      () => hud.flash('Could not copy the link'),
    ),
});
new Credits();
// Phones and tablets: a compass to turn by, and a thumb stick while on the ground.
const compass = TOUCH_FIRST ? new Compass(touch) : null;
const thumbStick = TOUCH_FIRST
  ? new ThumbStick(input.stick, () => {
      if (!touch.atStreetLevel) return;
      // Down at street level but still flying: step onto the street, looking the same way.
      const pitch = player.pitch;
      player.setMode('walk');
      player.pitch = pitch;
    })
  : null;
// The New Year music from the tree at Azneft, Fountain Square and Tarqovu, after the first click or tap, in season.
const music = new FestiveMusic(MUSIC_SPOTS.map((s) => ({ x: s.x, y: terrain.heightAt(s.x, s.z) + s.y, z: s.z })));
new SoundButton(music);
onSeason((on) => {
  music.setSeason(on);
  impacts.setSeason(on);
});
impacts.setSounds(player, () => music.on);
const carSounds = new CarSounds(CAR_BASE, () => music.on);
const speedometer = new Speedometer();
impacts.start(scene, districtLoading ?? null);
// The city is built: the intro reveals it, and hands over to the player when it lands.
intro?.ready({ player, music, terrain, district: districtLoading ?? null });
loader?.done();

// Handy in the browser console while developing.
if (import.meta.env.DEV) Object.assign(window, { baku: { renderer, scene, camera, post, lighting, player, terrain, traffic, busStops, pedestrians, farShadow, touch, district, crossroads, boatTour, newYear, music, intro, season, snowfall, impacts, pretextures, carSounds } });

const lookDir = new Vector3();
const playerSpot = new Vector3();
const timer = new Timer();
timer.connect(document);

// A lower render resolution when the GPU can't keep up, as on most laptops' integrated graphics
// (`?smooth=0` turns it off). Phones, already drawn lighter, don't go as low.
const governor = new FrameGovernor(
  renderer,
  (scale) => {
    const ratio = fullPixelRatio * scale;
    renderer.setPixelRatio(ratio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    post.setPixelRatio(ratio, window.innerWidth, window.innerHeight);
    lighting.nightSky.setPixelRatio(ratio);
  },
  new URLSearchParams(window.location.search).get('smooth') !== '0',
  TOUCH_FIRST ? 0.75 : 0.5,
);
// Not while the district is still arriving in the background (its uploads and compiles take the GPU's time for
// seconds), nor for a moment after: judged then, even a fast GPU looked slow and the city stayed blurry for minutes.
governor.hold(Infinity);
const settled = () => governor.hold(3000, true);
if (districtLoading) {
  void districtLoading.then(settled, settled);
  window.setTimeout(settled, 30000);
} else settled();
if (import.meta.env.DEV) (window as unknown as { baku: Record<string, unknown> }).baku.governor = governor;

renderer.setAnimationLoop((timestamp) => {
  governor.begin();
  timer.update(timestamp);
  const real = Math.min(timer.getDelta(), 0.1);
  // (The city's time runs slow for a moment when a crash ends a drive.)
  const dt = real * impacts.timeScale;

  season.update(dt);
  boatTour.update(dt, camera);
  if (intro?.active) {
    // The journey drives the camera until it lands in the city.
    intro.update(dt, camera);
    input.endFrame();
  } else {
    touch.update(dt);
    impacts.update(player);
    impacts.crash?.update(real);
    player.update(dt, input);
    input.endFrame();
    player.applyTo(camera, dt);
    impacts.crash?.camera(camera, real);
  }

  // Keep the shadowed area just ahead of the camera, sized to how much ground is in view.
  const sun = lighting.sun;
  const altitude = camera.position.y - terrain.heightAt(camera.position.x, camera.position.z);
  sun.setShadowExtent(MathUtils.clamp(altitude * 2 + 60, 80, 900));
  const ahead = sun.shadowExtent * 0.6;
  camera.getWorldDirection(lookDir);
  const flat = Math.hypot(lookDir.x, lookDir.z) || 1;
  const fx = camera.position.x + (lookDir.x / flat) * ahead;
  const fz = camera.position.z + (lookDir.z / flat) * ahead;
  sun.follow(fx, terrain.heightAt(fx, fz), fz);

  lighting.update(timestamp, camera.position);
  lighting.atmosphere.update(timer.getElapsed(), camera.position);
  farShadow.update(sun.direction, sun.light.intensity > 0, camera);
  updateLandmarks(timer.getElapsed());
  newYear.update(timer.getElapsed(), camera, renderer);
  music.update(dt, camera);
  updateTrees(camera, altitude);
  crossroads.update(dt, camera);
  traffic.setPlayerCar(player.hold ? null : player.vehicle); // (hidden while a drive ends: its wreck stands there)
  traffic.update(dt, camera, !player.hold && player.groundPosition(playerSpot) ? playerSpot : null);
  busStops?.update(camera, altitude);
  pedestrians.update(dt, camera);
  impacts.draw(dt, camera);
  updateStreetFurniture(camera, altitude, timer.getElapsed());
  updateSea(timer.getElapsed());
  snowfall.update(dt, camera, terrain);
  updateRooftops(camera, altitude);
  updateBuildingDetail(camera, altitude);
  renderer.toneMappingExposure = lighting.exposure;
  post.setBloom(lighting.exposure, lighting.darkness);

  // (Not once a crash has ended the drive: the engine's dead, and the next car isn't there yet.)
  const driven = player.mode === 'car' && !intro?.active && !player.hold ? player.car : null;
  carSounds.update(dt, driven?.car ?? null, driven?.speed ?? 0, player.horn);
  speedometer.update(driven?.car ?? null, driven?.speed ?? 0);
  hud.update({ mode: player.mode, flySpeed: player.flySpeed });
  if (TOUCH_FIRST) {
    hud.updateTouch(dt, touch.gestures);
    compass?.update(player.yaw, !player.vehicle);
    thumbStick?.show(!intro?.active && !player.travelling && (player.mode !== 'fly' || touch.atStreetLevel));
  }
  post.render(real);
  governor.end();
});
