import { MathUtils } from 'three';
import type { LocalTime } from '../render/solar';
import { MODES, type Mode, type Player } from './player';

/**
 * Keeps the current view in the URL hash, so a link opens exactly where (and
 * when) you were: #mode/x/y/z/yaw/pitch/2026-12-16T17:30. The time is optional.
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
  private last = '';
  private elapsed = 0;

  constructor(
    private readonly player: Player,
    private readonly time: () => LocalTime,
  ) {}

  update(dt: number): void {
    this.elapsed += dt;
    if (this.elapsed < 0.5) return;
    this.elapsed = 0;
    const v = this.player.viewState;
    const hash = [
      v.mode,
      v.x.toFixed(1),
      v.y.toFixed(1),
      v.z.toFixed(1),
      MathUtils.radToDeg(v.yaw).toFixed(1),
      MathUtils.radToDeg(v.pitch).toFixed(1),
      formatTime(this.time()),
    ].join('/');
    if (hash === this.last) return;
    this.last = hash;
    history.replaceState(null, '', `#${hash}`);
  }
}
