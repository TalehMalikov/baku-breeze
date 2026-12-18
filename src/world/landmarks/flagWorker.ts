import { FlagCloth, type FlagClothOptions } from './flagCloth';

/**
 * Runs the flag's cloth off the main thread. The page sends the time to
 * advance and a buffer; the worker steps the cloth, fills the buffer with the
 * particles and sends it back with the wind's heading.
 */
interface Message {
  init?: FlagClothOptions;
  settle?: number;
  dt?: number;
  buffer?: Float32Array;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<Message>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};
let cloth: FlagCloth | null = null;

scope.onmessage = (e) => {
  const msg = e.data;
  if (msg.init) {
    cloth = new FlagCloth(msg.init);
    cloth.settle(msg.settle ?? 0);
  }
  if (cloth && msg.buffer) {
    cloth.update(msg.dt ?? 0);
    msg.buffer.set(cloth.out);
    scope.postMessage({ buffer: msg.buffer, heading: cloth.heading }, [msg.buffer.buffer]);
  }
};
