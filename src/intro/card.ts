import './intro.css';
import { STORY } from './story';

/*
 * The intro's overlay, put on screen the moment the page opens (this module is
 * tiny; the city's code is still loading): the title card with its Begin
 * button (enabled by journey.ts once the carriage is ready), the story lines,
 * the "through my eyes" button, and Skip and the sound switch in the corner.
 * journey.ts finds these elements by class and runs them.
 */

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = className;
  if (text) e.textContent = text;
  return e;
};

const root = el('div', 'intro');
// Keeps clicks and touches off the city underneath while the journey plays.
const shield = el('div', 'intro-shield');
const veil = el('div', 'intro-veil');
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
document.body.append(root);

// Then the city, which starts the journey. (Imported, not a second script tag: bundled, a static import
// would run the whole city build, top-level awaits and all, before this card existed.)
void import('../main');
