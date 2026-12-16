import { MathUtils } from 'three';
import { MODES, type Mode, type Player } from './player';

/**
 * Keeps the current view in the URL hash (#mode/x/y/z/yaw/pitch), so a link
 * opens exactly where you were.
 */
export function readViewFromHash(player: Player): boolean {
  const parts = location.hash.replace(/^#/, '').split('/');
  if (parts.length !== 6 || !(MODES as readonly string[]).includes(parts[0])) return false;
  const [x, y, z, yaw, pitch] = parts.slice(1).map(Number);
  if (![x, y, z, yaw, pitch].every(Number.isFinite)) return false;
  player.restore(parts[0] as Mode, x, y, z, MathUtils.degToRad(yaw), MathUtils.degToRad(pitch));
  return true;
}

export class ViewLink {
  private last = '';
  private elapsed = 0;

  constructor(private readonly player: Player) {}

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
    ].join('/');
    if (hash === this.last) return;
    this.last = hash;
    history.replaceState(null, '', `#${hash}`);
  }
}
