import { maidenPixels, type MaidenKind } from './landmarks/maidenStonePixels';
import { stonePixels, type StoneKind } from './landmarks/stonePixels';

/** Draws one procedural texture per message and hands its pixels back (see pretextures.ts). */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<{ job: 'stone' | 'maiden'; key: string }>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};

scope.onmessage = (e) => {
  const { job, key } = e.data;
  const { color, normal } = job === 'stone' ? stonePixels(key as StoneKind) : maidenPixels(key as MaidenKind);
  scope.postMessage({ job, key, color, normal }, [color.buffer, normal.buffer]);
};
