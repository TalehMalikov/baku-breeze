/**
 * Where the sun and moon are in Baku's sky at a given moment.
 *
 * Low-precision formulas from the Astronomical Almanac: good to about 0.01
 * degrees for the sun and about a degree for the moon, which is plenty here.
 */
import { ORIGIN } from '../data/geo';

/** Baku keeps UTC+4 all year (no daylight saving since 2016). */
export const BAKU_UTC_OFFSET = 4;

export interface SkyPosition {
  elevation: number; // degrees above the horizon
  azimuth: number; // degrees clockwise from north
}

/** A calendar day in Baku and a local time on it. */
export interface LocalTime {
  year: number;
  month: number; // 1-12
  day: number;
  hours: number; // 0-24, fractional
}

const DEG = Math.PI / 180;

export function toDate(t: LocalTime): Date {
  return new Date(Date.UTC(t.year, t.month - 1, t.day) + (t.hours - BAKU_UTC_OFFSET) * 3600e3);
}

export function bakuNow(): LocalTime {
  const d = new Date(Date.now() + BAKU_UTC_OFFSET * 3600e3);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hours: d.getUTCHours() + d.getUTCMinutes() / 60,
  };
}

/** Today in Baku at `hours` local time (the city opens in daylight, whatever the time is there now). */
export function bakuToday(hours: number): LocalTime {
  return { ...bakuNow(), hours };
}

/** Days since J2000.0 (2000-01-01 12:00 TT, close enough to UTC here). */
function daysSinceJ2000(date: Date): number {
  return date.getTime() / 86400000 - 10957.5;
}

function horizontal(ra: number, dec: number, d: number, lat: number, lon: number): SkyPosition {
  const gmst = 280.46061837 + 360.98564736629 * d; // degrees
  const hourAngle = (gmst + lon) * DEG - ra;
  const phi = lat * DEG;
  const sinEl = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(hourAngle);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  // Azimuth from the south, westward; shift by 180 to measure from the north, eastward.
  const az = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
  return { elevation: el / DEG, azimuth: ((az / DEG + 540) % 360) };
}

/** Atmospheric refraction lifts objects near the horizon by up to about half a degree. */
function refract(elevation: number): number {
  if (elevation < -1.5) return elevation;
  const r = 1.02 / Math.tan((elevation + 10.3 / (elevation + 5.11)) * DEG) / 60;
  return elevation + Math.max(r, 0);
}

function sunEquatorial(d: number): { ra: number; dec: number } {
  const g = (357.529 + 0.98560028 * d) * DEG; // mean anomaly
  const q = 280.459 + 0.98564736 * d; // mean longitude, degrees
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG; // ecliptic longitude
  const e = (23.439 - 0.00000036 * d) * DEG; // obliquity
  return { ra: Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec: Math.asin(Math.sin(e) * Math.sin(l)) };
}

function moonEquatorial(d: number): { ra: number; dec: number } {
  const L = (218.316 + 13.176396 * d) * DEG; // mean longitude
  const M = (134.963 + 13.064993 * d) * DEG; // mean anomaly
  const F = (93.272 + 13.22935 * d) * DEG; // argument of latitude
  const l = L + 6.289 * DEG * Math.sin(M); // ecliptic longitude
  const b = 5.128 * DEG * Math.sin(F); // ecliptic latitude
  const e = 23.4397 * DEG;
  return {
    ra: Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l)),
    dec: Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l)),
  };
}

/** Local sidereal time in degrees: how far the sky has turned. */
export function siderealDegrees(date: Date, lon = ORIGIN.lon): number {
  return (((280.46061837 + 360.98564736629 * daysSinceJ2000(date) + lon) % 360) + 360) % 360;
}

export function sunPosition(date: Date, lat = ORIGIN.lat, lon = ORIGIN.lon): SkyPosition {
  const d = daysSinceJ2000(date);
  const { ra, dec } = sunEquatorial(d);
  const p = horizontal(ra, dec, d, lat, lon);
  return { elevation: refract(p.elevation), azimuth: p.azimuth };
}

/** The moon's position and how much of its disc is lit (0 new, 1 full). */
export function moonPosition(date: Date, lat = ORIGIN.lat, lon = ORIGIN.lon): SkyPosition & { illumination: number } {
  const d = daysSinceJ2000(date);
  const m = moonEquatorial(d);
  const s = sunEquatorial(d);
  const p = horizontal(m.ra, m.dec, d, lat, lon);
  const elongation = Math.acos(
    Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra),
  );
  return { elevation: refract(p.elevation), azimuth: p.azimuth, illumination: (1 - Math.cos(elongation)) / 2 };
}

/**
 * The evening time (local hours) when the sun sinks to the given elevation,
 * or the time it is lowest if it never gets that low.
 */
export function eveningTime(day: Omit<LocalTime, 'hours'>, elevation: number): number {
  let lowest = 12;
  let lowestEl = Infinity;
  let prev = sunPosition(toDate({ ...day, hours: 12 })).elevation;
  for (let h = 12 + 1 / 30; h <= 24.001; h += 1 / 30) {
    const el = sunPosition(toDate({ ...day, hours: h })).elevation;
    if (prev >= elevation && el < elevation) return h - (1 / 30) * ((elevation - el) / (prev - el));
    if (el < lowestEl) {
      lowestEl = el;
      lowest = h;
    }
    prev = el;
  }
  return lowest;
}
