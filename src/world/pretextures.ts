/**
 * The procedural stone textures (the landmarks' masonry and the Maiden Tower's courses) take
 * a couple of seconds of arithmetic to draw, which used to hold up the city's build. Two
 * workers draw them instead while the title card is up (started by intro/card.ts), with the
 * same code (landmarks/stonePixels.ts, landmarks/maidenStonePixels.ts), so the textures are
 * byte for byte the same. The stone modules take the pixels when they make their textures,
 * or draw them themselves if a worker hasn't (or couldn't).
 */

export type PretextureJob = 'stone' | 'maiden';

export interface Pixels {
  color: Uint8Array;
  normal: Uint8Array;
}

/** Every texture the city draws at startup, on any device: 7 jobs, 8 MB each. */
const JOBS: [PretextureJob, string][] = [
  ['stone', 'limestone'],
  ['maiden', 'ribbed'],
  ['stone', 'paving'],
  ['stone', 'marble'],
  ['maiden', 'ashlar'],
  ['stone', 'rubble'],
  ['stone', 'granite'],
];

const drawn = new Map<string, Pixels>();
let ready: Promise<void> = Promise.resolve();
let started = false;
const stats = { taken: [] as string[], missed: [] as string[] };

/** Starts the workers on every texture (once). */
export function startPretextures(): void {
  if (started || typeof Worker === 'undefined') return;
  started = true;
  const queue = JOBS.slice();
  const runWorker = (): Promise<void> =>
    new Promise((resolve) => {
      let worker: Worker;
      try {
        worker = new Worker(new URL('./pretextureWorker.ts', import.meta.url), { type: 'module' });
      } catch {
        resolve();
        return;
      }
      const next = () => {
        const job = queue.shift();
        if (!job) {
          worker.terminate();
          resolve();
          return;
        }
        worker.postMessage({ job: job[0], key: job[1] });
      };
      worker.onmessage = (e: MessageEvent<{ job: PretextureJob; key: string } & Pixels>) => {
        const { job, key, color, normal } = e.data;
        drawn.set(`${job}:${key}`, { color, normal });
        next();
      };
      // Whatever's left is drawn on the main thread when it's needed.
      worker.onerror = () => {
        worker.terminate();
        resolve();
      };
      next();
    });
  ready = Promise.all([runWorker(), runWorker()]).then(() => undefined);
}

/** Resolves once the workers are done (or have given up). */
export function pretexturesReady(): Promise<void> {
  return ready;
}

/** The worker's pixels for a texture (handed over once), or null to draw them here. */
export function takePixels(job: PretextureJob, key: string): Pixels | null {
  const k = `${job}:${key}`;
  const p = drawn.get(k) ?? null;
  drawn.delete(k);
  if (import.meta.env.DEV) (p ? stats.taken : stats.missed).push(k);
  return p;
}

/** After the build: lets go of any pixels nobody took. Returns what was (development) and wasn't used. */
export function releasePretextures(): { taken: string[]; missed: string[]; unused: string[] } {
  const unused = [...drawn.keys()];
  drawn.clear();
  return { ...stats, unused };
}
