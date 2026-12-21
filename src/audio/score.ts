/**
 * The New Year music's score: four public-domain tunes, arranged in code for
 * a celesta melody over a music box's arpeggios, a soft pad and a plucked
 * bass (synth.ts plays them).
 *
 * - "V lesu rodilas yolochka" (A little fir was born in the forest): music by
 *   Leonid Bekman (1872-1939), the New Year song of every Baku childhood.
 * - "Jingle Bells" (chorus): James Lord Pierpont (1822-1893).
 * - "Deck the Halls": traditional Welsh melody (18th century or older).
 * - "We Wish You a Merry Christmas": traditional English.
 *
 * Notes are written "name+octave:beats" (e.g. "Bb4:0.5"; "r" is a rest), and
 * chords one per entry with their length in beats ("F:2", "C7:1").
 */

export interface Tune {
  name: string;
  bpm: number;
  beatsPerBar: number;
  /** Beats before the first downbeat (an upbeat). */
  pickup: number;
  melody: string;
  /** From the first downbeat. */
  chords: string;
  /** Play the melody this many octaves up (a celesta sounds an octave above its written notes). */
  octave: number;
  /** Times through. */
  repeat: number;
  /** Sleigh bells on the beat. */
  bells?: boolean;
}

export const TUNES: Tune[] = [
  {
    name: 'V lesu rodilas yolochka',
    bpm: 108,
    beatsPerBar: 2,
    pickup: 0.5,
    melody: `C4:.5
      A4:.5 A4:.5 G4:.5 A4:.5  F4:.5 C4:.5 C4:.5 C4:.5
      A4:.5 A4:.5 Bb4:.5 G4:.5  C5:1.5 C5:.5
      D5:.5 D5:.5 Bb4:.5 Bb4:.5  A4:.5 G4:.5 F4:.5 C4:.5
      A4:.5 A4:.5 G4:.5 A4:.5  F4:1.5`,
    chords: 'F:2 F:2 F:1 C7:1 F:2 Bb:2 F:1 C7:1 F:1 C7:1 F:2',
    octave: 1,
    repeat: 2,
  },
  {
    name: 'Jingle Bells',
    bpm: 118,
    beatsPerBar: 4,
    pickup: 0,
    melody: `B4:1 B4:1 B4:2  B4:1 B4:1 B4:2  B4:1 D5:1 G4:1.5 A4:.5  B4:4
      C5:1 C5:1 C5:1.5 C5:.5  C5:1 B4:1 B4:1 B4:.5 B4:.5  B4:1 A4:1 A4:1 B4:1  A4:2 D5:2
      B4:1 B4:1 B4:2  B4:1 B4:1 B4:2  B4:1 D5:1 G4:1.5 A4:.5  B4:4
      C5:1 C5:1 C5:1.5 C5:.5  C5:1 B4:1 B4:1 B4:.5 B4:.5  D5:1 D5:1 C5:1 A4:1  G4:4`,
    chords: 'G:4 G:4 G:4 G:4 C:4 G:4 A7:4 D7:4 G:4 G:4 G:4 G:4 C:4 G:4 D7:4 G:4',
    octave: 1,
    repeat: 1,
    bells: true,
  },
  {
    name: 'Deck the Halls',
    bpm: 104,
    beatsPerBar: 4,
    pickup: 0,
    melody: `D5:1.5 C5:.5 B4:1 A4:1  G4:1 A4:1 B4:1 G4:1  A4:.5 B4:.5 C5:.5 A4:.5 B4:1.5 A4:.5  G4:1 F#4:1 G4:2
      D5:1.5 C5:.5 B4:1 A4:1  G4:1 A4:1 B4:1 G4:1  A4:.5 B4:.5 C5:.5 A4:.5 B4:1.5 A4:.5  G4:1 F#4:1 G4:2
      A4:1.5 B4:.5 C5:1 A4:1  B4:1.5 C5:.5 D5:1 A4:1  B4:.5 C#5:.5 D5:1 E5:.5 F#5:.5 G5:1  F#5:1 E5:1 D5:2
      D5:1.5 C5:.5 B4:1 A4:1  G4:1 A4:1 B4:1 G4:1  E5:.5 E5:.5 E5:.5 E5:.5 D5:1.5 C5:.5  B4:1 A4:1 G4:2`,
    chords: 'G:4 C:2 G:2 D7:2 G:2 D7:2 G:2 G:4 C:2 G:2 D7:2 G:2 D7:2 G:2 D:2 Am:2 G:2 D:2 A7:2 D:2 A7:2 D:2 G:4 C:2 G:2 C:2 D7:2 G:2 D7:1 G:1',
    octave: 1,
    repeat: 1,
  },
  {
    name: 'We Wish You a Merry Christmas',
    bpm: 132,
    beatsPerBar: 3,
    pickup: 1,
    melody: `D4:1
      G4:1 G4:.5 A4:.5 G4:.5 F#4:.5  E4:1 E4:1 E4:1  A4:1 A4:.5 B4:.5 A4:.5 G4:.5  F#4:1 D4:1 D4:1
      B4:1 B4:.5 C5:.5 B4:.5 A4:.5  G4:1 E4:1 D4:.5 D4:.5  E4:1 A4:1 F#4:1  G4:2`,
    chords: 'G:3 C:3 A7:3 D:3 B7:3 Em:3 Am:1.5 D7:1.5 G:3',
    octave: 1,
    repeat: 2,
  },
];

const NAMES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** MIDI number of a note name like "Bb4" or "F#5". */
export function midi(name: string): number {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  if (!m) throw new Error(`Bad note ${name}`);
  return 12 * (Number(m[3]) + 1) + NAMES[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

/** [midi or -1 for a rest, beats] for each note of a melody. */
export function parseMelody(text: string): [number, number][] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => {
      const [n, d] = tok.split(':');
      return [n === 'r' ? -1 : midi(n), Number(d)];
    });
}

const QUALITIES: Record<string, number[]> = { '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10] };

/** [root pitch class, intervals, beats] for each chord. */
export function parseChords(text: string): [number, number[], number][] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => {
      const [sym, d] = tok.split(':');
      const m = /^([A-G])(#|b)?(m|7)?$/.exec(sym);
      if (!m) throw new Error(`Bad chord ${sym}`);
      const root = (NAMES[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
      return [root, QUALITIES[m[3] ?? ''], Number(d)];
    });
}
