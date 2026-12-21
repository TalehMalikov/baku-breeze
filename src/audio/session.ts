/**
 * iPhones play a page's Web Audio through the ringer, so with the ring/silent
 * switch on silent the music makes no sound at all. Saying the page plays
 * media (Safari 17's audio session) puts it on the media volume instead, as
 * a video would be; older iOS gets the same from a silent <audio> element
 * playing alongside. Call from inside a click or tap, before starting sound.
 */

type SessionNavigator = Navigator & { audioSession?: { type: string } };

/** A 0.1 s silent WAV (8 kHz, 8-bit mono). */
function silentWav(): string {
  const samples = 800;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i);
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, samples, true);
  bytes.fill(128, 44); // 8-bit silence is the midpoint
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return `data:audio/wav;base64,${btoa(s)}`;
}

let tag: HTMLAudioElement | null = null;

function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** Puts the page's sound on the media channel (iOS); a no-op elsewhere and after the first call. */
export function mediaPlayback(): void {
  const nav = navigator as SessionNavigator;
  if (nav.audioSession) {
    try {
      if (nav.audioSession.type !== 'playback') nav.audioSession.type = 'playback';
    } catch {
      /* not allowed here */
    }
    return;
  }
  if (tag || !isIOS()) return;
  tag = document.createElement('audio');
  tag.src = silentWav();
  tag.loop = true;
  tag.setAttribute('playsinline', '');
  tag.setAttribute('x-webkit-airplay', 'deny');
  tag.preload = 'auto';
  tag.play().catch(() => (tag = null));
  // Paused while the page is hidden, so it never holds the lock screen's media controls.
  document.addEventListener('visibilitychange', () => {
    if (!tag) return;
    if (document.hidden) tag.pause();
    else tag.play().catch(() => undefined);
  });
}
