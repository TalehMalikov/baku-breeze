import type { Storey, Win } from './facade';
import type { WindowStyle } from './kit';
import { FRAME } from './material';

/** Shorthands for the fronts' specs. */

export function win(head: WindowStyle['head'], trim: number, w = 1.45, h = 2.15, sill = 0.85, o: Partial<WindowStyle> & { arch?: boolean } = {}): Win {
  const { arch, ...style } = o;
  return { w, h, sill, arch, style: { surround: 0.16, head, frame: FRAME.white, depth: 0.22, sill: true, trim, ...style } };
}

/** `count` storeys of height `h`, the window and balconies chosen storey by storey (k from 0). */
export function storeys(
  count: number,
  h: number,
  pick: (k: number) => Omit<Storey, 'h'> & { h?: number },
  first = 0,
): Storey[] {
  const out: Storey[] = [];
  for (let k = first; k < first + count; k++) {
    const p = pick(k);
    out.push({ ...p, h: p.h ?? h });
  }
  return out;
}
