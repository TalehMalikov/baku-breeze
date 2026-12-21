/**
 * Every word the intro shows, in one place: rewrite freely. The story lines
 * appear one at a time over the train ride (the first two while the city
 * loads, the third as Baku comes out of the mist), then the button.
 */
export const STORY = {
  title: 'Baku Breeze',
  subtitle: 'A night train home',
  begin: 'Begin',
  hint: 'Best with sound',
  lines: [
    'I left Baku to study abroad.',
    "I didn't think I'd miss it this much.",
    'So I started building it, street by street.',
  ],
  through: 'See Baku through my eyes',
  skip: 'Skip',
  loading: 'Loading Baku…',
  sound: { on: 'Sound on (click to mute)', off: 'Sound off (click to play)' },
} as const;
