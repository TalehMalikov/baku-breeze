/**
 * Downloads one file and hands its bytes over (see fetchOffThread in driveAtBaku.ts). A download
 * read by the page itself only moves while the page is free to take in its chunks, so the
 * district's 10 MB stood still while the city was being built; read here, it keeps coming.
 */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<{ url: string }>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

scope.onmessage = (e) => {
  fetch(e.data.url)
    .then((res) => {
      if (!res.ok) throw new Error(`Failed to load ${e.data.url}: ${res.status}`);
      return res.arrayBuffer();
    })
    .then(
      (buffer) => scope.postMessage({ buffer }, [buffer]),
      (err: unknown) => scope.postMessage({ error: String(err) }),
    );
};
