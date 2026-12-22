import { Color, FogExp2, Vector3, type Scene, type WebGLRenderer } from 'three';
import { ORIGIN } from '../data/geo';
import { NightSky } from './nightSky';
import { cityLightUniforms, hazeUniforms } from './patches';
import { snowfallUniforms } from '../world/snowfall';
import { Atmosphere } from './sky';
import { moonPosition, siderealDegrees, sunPosition, toDate, type LocalTime } from './solar';
import { Sun, sunDirection } from './sun';

const DEG = Math.PI / 180;
const BAKE_INTERVAL = 80; // ms between sky re-bakes while the time is being scrubbed
const HAZE_DENSITY = 0.00004; // with the linear part (patches.ts): a tenth gone by 2 km, a third by 6 km (clear winter air)

// Direct sunlight: the look was tuned at 24 degrees elevation with intensity 7.
const SUN_REFERENCE = { elevation: 24, intensity: 7 };
// Optical depth of the air straight up, for red, green and blue: molecules plus a light coastal haze.
const TAU = [0.14, 0.23, 0.39];
const WHITE = new Color(1, 1, 1);
const MOON_INTENSITY = 0.35; // full moon, before exposure
const MOON_COLOR = new Color(0.62, 0.72, 1.0);
const SKYGLOW_INTENSITY = 0.04; // no moon: a faint light from overhead so shapes still read

// Night sky (linear, before exposure): a dark navy overhead, and the city's own glow on the
// horizon. Night photos of Baku show the sky over the city near black and only faintly blue
// (about 10, 15, 30), so it is less saturated than a clear moonless sky far from towns.
const NIGHT_ZENITH = new Color(0.0009, 0.0015, 0.004);
const CITY_GLOW = new Color(0.0058, 0.0034, 0.0018);
const WINDOW_BRIGHTNESS = 0.7;

// Exposure in stops above daytime, by sun elevation: eyes adjusting as it gets dark. The tone
// curve (post.ts) has a gentle toe, so night needs less lift than it did under ACES to keep the
// sky, the sea and unlit streets as dark as night photos of Baku show them, while floodlit
// stone stays as bright as it photographs (about 125, 95, 60).
const EXPOSURE_DAY = 0.5;
const EXPOSURE_STOPS: [number, number][] = [
  [20, 0],
  [8, 0.6],
  [3, 1.25],
  [0, 1.55],
  [-4, 1.7],
  [-8, 1.6],
  [-14, 1.6],
];
// Extra skylight at night, so unlit streets aren't pitch black. Kept small: at night most of
// what you see should be lit by the city's own lamps and windows, not by a gray glow.
const NIGHT_SKYLIGHT = 0.45;
// In the blue hour the glowing sky is the main light: more of it, so dusk isn't darker than night.
const TWILIGHT_SKYLIGHT = 0.6;

// Winter (season.ts), after photos of Baku's snowy days: a low overcast hides the sun, so the light
// is soft and shadowless, mostly the gray-white sky's; falling snow thickens the haze so the far
// city fades into it; after dark the cloud base glows with the city's sodium light.
export const WINTER = {
  /** Share of direct sunlight left through the overcast. */
  sun: 0.06,
  /** The overcast's brightness overhead at full daylight (linear, before exposure), and its tint. */
  day: 0.42,
  dayTint: new Color(0.92, 0.96, 1.0),
  /** Lit from below by the city at night. */
  night: new Color(0.045, 0.03, 0.025),
  /** Ambient light from it, relative to summer's skylight. */
  skylight: 2.1,
  /** Haze density, relative to summer's clear air. */
  haze: 5.5,
  /** The tone curve's color boost (post.ts TONE_LOOK.saturation in summer): overcast light is muted. */
  saturation: 1.0,
  /** Exposure, in stops, by day and at night. */
  exposureDay: 0.95,
  exposureNight: 0.5,
};

/** Smooth 0..1 ramp as x goes from a to b (either direction). */
function ramp(x: number, a: number, b: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}

function interpolate(points: [number, number][], x: number): number {
  if (x >= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x >= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return points[points.length - 1][1];
}

/** Sunlight left after passing through the air at this elevation, per color channel. */
function transmittance(elevation: number, out: Color): Color {
  const z = 90 - Math.max(elevation, -1);
  // Kasten and Young's air mass, good down to the horizon.
  const m = 1 / (Math.cos(z * DEG) + 0.50572 * (96.07995 - z) ** -1.6364);
  return out.setRGB(Math.exp(-TAU[0] * (m - 1)), Math.exp(-TAU[1] * (m - 1)), Math.exp(-TAU[2] * (m - 1)));
}

const luminance = (c: Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/**
 * Time of day: puts the sun, moon and stars where they really are over Baku
 * at the chosen moment, and sets the sky, sunlight, haze, exposure and city
 * lights to match.
 */
export class Lighting {
  readonly atmosphere: Atmosphere;
  readonly sun = new Sun();
  readonly nightSky = new NightSky();
  /** Renderer exposure for the current time. */
  exposure = EXPOSURE_DAY;
  /** 0 in daylight, 1 once twilight is over. */
  darkness = 0;
  private time: LocalTime = { year: 2026, month: 6, day: 21, hours: 12 };
  /** Winter's blend: 0 in summer, 1 in winter (season.ts). */
  private winter = 0;
  private readonly overcast = new Color();
  private dirty = true;
  private lastBake = -Infinity;
  private readonly sunDir = new Vector3();
  private readonly moonDir = new Vector3();
  private readonly lightDir = new Vector3();
  private readonly color = new Color();
  private readonly referenceLuminance = luminance(transmittance(SUN_REFERENCE.elevation, new Color()));

  constructor(
    renderer: WebGLRenderer,
    private readonly scene: Scene,
  ) {
    this.atmosphere = new Atmosphere(renderer);
    hazeUniforms.hazeHorizon.value = this.atmosphere.horizon;
    scene.fog = new FogExp2(0xe1e5e7, HAZE_DENSITY);
    scene.add(this.atmosphere.sky, this.sun.light, this.sun.light.target, this.nightSky.group);
  }

  get localTime(): LocalTime {
    return { ...this.time };
  }

  get sunElevation(): number {
    return sunPosition(toDate(this.time)).elevation;
  }

  setTime(t: LocalTime): void {
    this.time = { ...t };
    this.dirty = true;
  }

  /** The season's blend toward winter (0 summer, 1 winter). */
  setWinter(blend: number): void {
    if (blend === this.winter) return;
    this.winter = blend;
    this.dirty = true;
  }

  /** Applies a pending time change (at most every BAKE_INTERVAL ms) and keeps the sky on the camera. */
  update(nowMs: number, camera: Vector3): void {
    if (this.dirty && nowMs - this.lastBake >= BAKE_INTERVAL) {
      this.dirty = false;
      this.lastBake = nowMs;
      this.apply();
    }
    this.nightSky.follow(camera);
  }

  private apply(): void {
    const date = toDate(this.time);
    const s = sunPosition(date);
    const m = moonPosition(date);
    sunDirection(s.elevation, s.azimuth, this.sunDir);
    sunDirection(m.elevation, m.azimuth, this.moonDir);
    const el = s.elevation;
    const night = ramp(el, 2, -10);
    const moonlight = ramp(m.elevation, -1, 8) * m.illumination;
    this.darkness = night;

    // Sky and the ambient light baked from it. Twilight keeps the sky blue, glowing
    // toward where the sun went down, until it is fully dark.
    const twilight = ramp(el, 1.5, -2) * ramp(el, -13, -5);
    const w = this.winter;
    this.atmosphere.setTwilight(twilight);
    // Winter's overcast: daylight through the cloud, fading through dusk to the city's glow on its base.
    const daylight = ramp(el, -7, 28) ** 1.4;
    this.overcast.copy(WINTER.dayTint).multiplyScalar(WINTER.day * daylight).add(this.color.copy(WINTER.night).multiplyScalar(night));
    this.atmosphere.setOvercast(w, this.overcast);
    this.atmosphere.setNight(
      this.color.copy(NIGHT_ZENITH).multiplyScalar(night * (1 + moonlight * 2)),
      new Color().copy(CITY_GLOW).multiplyScalar(night),
    );
    this.scene.environment = this.atmosphere.setSunDirection(this.sunDir);
    // Skylight matters more when the sun is low; at night it is all there is.
    this.scene.environmentIntensity = 0.28 * (1 + 0.6 * ramp(el, 12, 0)) * (1 + NIGHT_SKYLIGHT * night + TWILIGHT_SKYLIGHT * twilight) * (1 + (WINTER.skylight - 1) * w);
    const fog = this.scene.fog as FogExp2;
    fog.color.copy(this.atmosphere.horizonAverage);
    fog.density = HAZE_DENSITY * (1 + (WINTER.haze - 1) * w);

    // Direct light: the sun while it is up, then the moon, or a faint glow from overhead.
    const light = this.sun.light;
    if (el > -2.5) {
      // Shadows from a sun right on the horizon would stretch to infinity; keep the light a little higher.
      sunDirection(Math.max(el, 2), s.azimuth, this.lightDir);
      transmittance(el, this.color);
      const lum = luminance(this.color);
      // Normalized, with a little white mixed in: pure transmittance reads too red on screen.
      light.color.copy(this.color).multiplyScalar(1 / Math.max(this.color.r, this.color.g, this.color.b)).lerp(WHITE, 0.4);
      // Compressed: eyes and cameras adapt, so low sun looks dimmer but not ten times dimmer.
      light.intensity = SUN_REFERENCE.intensity * (lum / this.referenceLuminance) ** 0.35 * ramp(el, -2.5, 1.5);
    } else if (m.elevation > 0) {
      sunDirection(Math.max(m.elevation, 8), m.azimuth, this.lightDir);
      light.color.copy(MOON_COLOR);
      light.intensity = Math.max(MOON_INTENSITY * moonlight * night, SKYGLOW_INTENSITY);
    } else {
      sunDirection(70, 200, this.lightDir);
      light.color.copy(MOON_COLOR);
      light.intensity = SKYGLOW_INTENSITY;
    }
    // The overcast lets little direct light through, all of it white.
    if (w > 0) {
      light.intensity *= 1 - (1 - WINTER.sun) * w;
      light.color.lerp(WHITE, w * 0.6);
    }
    this.sun.setDirection(this.lightDir);

    this.exposure = EXPOSURE_DAY * 2 ** (interpolate(EXPOSURE_STOPS, el) + w * (WINTER.exposureDay + (WINTER.exposureNight - WINTER.exposureDay) * night));
    // The falling snow's flakes, lit all round like a white surface by the sky and a little by the sun.
    snowfallUniforms.snowLight.value
      .copy(this.atmosphere.horizonAverage)
      .multiplyScalar(0.85 * 1.6 * this.scene.environmentIntensity)
      .add(this.color.copy(light.color).multiplyScalar((0.85 * 0.3 * light.intensity) / Math.PI));
    cityLightUniforms.cityLights.value = ramp(el, 1, -5) * WINDOW_BRIGHTNESS;
    const stars = ramp(el, -5, -12) * (1 - 0.6 * moonlight) * (1 - w);
    this.nightSky.setOvercast(w);
    this.nightSky.update(siderealDegrees(date), ORIGIN.lat, this.sunDir, this.moonDir, stars);
  }
}
