import { MathUtils } from 'three';
import type { Mode, Player } from './player';

/**
 * Keeps the current view in the URL hash (#fly/x/y/z/yaw/pitch), so a link
 * opens exactly where you were standing.
 */
export function readViewFromHash(player: Player): boolean {
  const parts = location.hash.replace(/^#/, '').split('/');
  if (parts.length !== 6 || (parts[0] !== 'fly' && parts[0] !== 'walk')) return false;
  const [x, y, z, yaw, pitch] = parts.slice(1).map(Number);
  if (![x, y, z, yaw, pitch].every(Number.isFinite)) return false;
  player.position.set(x, y, z);
  player.yaw = MathUtils.degToRad(yaw);
  player.pitch = MathUtils.degToRad(pitch);
  if (parts[0] === 'walk') player.setMode('walk' as Mode);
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
    const p = this.player;
    const hash = [
      p.mode,
      p.position.x.toFixed(1),
      p.position.y.toFixed(1),
      p.position.z.toFixed(1),
      MathUtils.radToDeg(p.yaw).toFixed(1),
      MathUtils.radToDeg(p.pitch).toFixed(1),
    ].join('/');
    if (hash === this.last) return;
    this.last = hash;
    history.replaceState(null, '', `#${hash}`);
  }
}
