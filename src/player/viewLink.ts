import { MathUtils } from 'three';
import { DEFAULT_SEASON, type Season } from '../render/season';
import type { LocalTime } from '../render/solar';
import { MODES, type Mode, type Player } from './player';

/**
 * Links to a view: #mode/x/y/z/yaw/pitch/2026-12-16T17:30/winter (the time and the season are
 * optional; links without a season open in summer) opens exactly there and then. The address bar
 * stays clean while you move; "Copy link to this view" in the right-click menu makes such a link
 * on demand. The season is read in render/season.ts (also as `?season=winter`).
 */
function hashParts(): string[] {
  return location.hash.replace(/^#/, '').split('/');
}

export function readViewFromHash(player: Player): boolean {
  const parts = hashParts();
  if (parts.length < 6 || !(MODES as readonly string[]).includes(parts[0])) return false;
  const [x, y, z, yaw, pitch] = parts.slice(1, 6).map(Number);
  if (![x, y, z, yaw, pitch].every(Number.isFinite)) return false;
  player.restore(parts[0] as Mode, x, y, z, MathUtils.degToRad(yaw), MathUtils.degToRad(pitch));
  return true;
}

export function readTimeFromHash(): LocalTime | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(hashParts()[6] ?? '');
  if (!m) return null;
  const [year, month, day, hh, mm] = m.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hh > 23 || mm > 59) return null;
  return { year, month, day, hours: hh + mm / 60 };
}

function formatTime(t: LocalTime): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const minutes = Math.round(t.hours * 60) % (24 * 60);
  return `${t.year}-${pad(t.month)}-${pad(t.day)}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

export class ViewLink {
  constructor(
    private readonly player: Player,
    private readonly time: () => LocalTime,
    private readonly season: () => Season,
  ) {
    // A link's view was read at startup: tidy it out of the address bar.
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  }

  /** A link that opens the current view at the current time (and season, unless summer). */
  link(): string {
    const v = this.player.viewState;
    const hash = [
      v.mode,
      v.x.toFixed(1),
      v.y.toFixed(1),
      v.z.toFixed(1),
      MathUtils.radToDeg(v.yaw).toFixed(1),
      MathUtils.radToDeg(v.pitch).toFixed(1),
      formatTime(this.time()),
    ];
    // Summer is the default: only winter (and later seasons) need saying, which keeps old links' form.
    const season = this.season();
    if (season !== DEFAULT_SEASON) hash.push(season);
    return `${location.origin}${location.pathname}#${hash.join('/')}`;
  }
}
