import './intro.css';
import { startPretextures } from '../world/pretextures';
import { STORY } from './story';

// The landmarks' stone textures are drawn by workers while the card is up (world/pretextures.ts).
startPretextures();

/*
 * The site's front page, put on screen the moment the page opens (this module is tiny; the city's
 * code is still loading): the title card with its Begin button (enabled by journey.ts once the
 * carriage is ready), the story lines, the "through my eyes" button, and Skip and the sound switch
 * in the corner. journey.ts finds these elements by class and runs them.
 *
 * A link to a view (#mode/x/y/z/yaw/pitch[/time], player/viewLink.ts) skips the journey: the card
 * shows just the logo and a thin gold line while the city loads (ui/loading.ts runs it), then
 * fades into the view.
 */

/** Whether the address is a link to a view (the same test as readViewFromHash, without the city's code). */
function isViewLink(hash: string): boolean {
  const parts = hash.replace(/^#/, '').split('/');
  return parts.length >= 6 && ['walk', 'bike', 'car', 'fly'].includes(parts[0]) && parts.slice(1, 6).every((p) => p !== '' && Number.isFinite(Number(p)));
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = className;
  if (text) e.textContent = text;
  return e;
};

const root = el('div', 'intro');
// Keeps clicks and touches off the city underneath while the card or the journey is up.
const shield = el('div', 'intro-shield');
const veil = el('div', 'intro-veil');

if (isViewLink(location.hash)) {
  document.documentElement.dataset.page = 'view';
  const loader = el('div', 'intro-loader');
  const logo = el('img', 'intro-logo');
  logo.src = `${import.meta.env.BASE_URL}logo.png`;
  logo.alt = 'Baku';
  logo.decoding = 'async';
  const progress = el('div', 'intro-progress');
  progress.setAttribute('role', 'progressbar');
  progress.setAttribute('aria-label', STORY.loading);
  progress.append(el('div', 'intro-progress-fill'));
  loader.append(logo, progress);
  root.classList.add('intro-loading');
  root.append(shield, veil, loader);
} else {
  const vignette = el('div', 'intro-vignette');

  const card = el('div', 'intro-card');
  const title = el('h1', 'intro-title', STORY.title);
  const rule = el('div', 'intro-rule');
  const subtitle = el('p', 'intro-subtitle', STORY.subtitle);
  const begin = el('button', 'intro-begin');
  begin.type = 'button';
  begin.disabled = true;
  begin.append(el('span', 'intro-begin-label', STORY.begin), el('span', 'intro-begin-wait'));
  const hint = el('p', 'intro-hint', STORY.hint);
  card.append(title, rule, subtitle, begin, hint);

  const captions = el('div', 'intro-captions');
  for (const line of STORY.lines) captions.append(el('p', 'intro-line', line));

  const through = el('button', 'intro-through', STORY.through);
  through.type = 'button';
  through.tabIndex = -1;

  const controls = el('div', 'intro-controls');
  const mute = el('button', 'intro-mute');
  mute.type = 'button';
  const skip = el('button', 'intro-skip', STORY.skip);
  skip.type = 'button';
  controls.append(mute, skip);

  const status = el('p', 'intro-status', STORY.loading);
  const flash = el('div', 'intro-flash');

  root.append(shield, vignette, veil, card, captions, through, status, controls, flash);
}
document.body.append(root);

// Then the city, which starts the journey. (Imported, not a second script tag: bundled, a static import
// would run the whole city build, top-level awaits and all, before this card existed.)
void import('../main');
