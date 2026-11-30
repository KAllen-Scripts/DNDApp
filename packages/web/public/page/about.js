/**
 * About the app (owner, 2026-11-30): a guide to every feature with examples, indexed and in short lines (the
 * owner: "No big blocks of text"). The content is page/about-guide.js; this draws it in a dialog, from
 * ⚙ → About the app (everyone in a campaign) and the admin screen's About button.
 *
 * The index lists every section (with who it's for); a click goes to it. "For" narrows the sections to one kind
 * of user, and Find narrows the lines to the words typed.
 */
import { $, h } from './dom.js';
import { GUIDE, WHO } from './about-guide.js';

/** Lower-case words of a line, for Find. */
const words = (...parts) => parts.filter(Boolean).join(' ').toLowerCase();

function itemRow(item) {
  return h('li', { class: 'about-item', 'data-find': words(item.name, item.what, item.example) },
    h('strong', { class: 'about-name' }, item.name),
    h('span', { class: 'about-what' }, item.what),
    item.example ? h('span', { class: 'about-example' }, h('span', { class: 'about-eg', 'aria-hidden': 'true' }, 'e.g.'), ' ', item.example) : null);
}

function sectionBox(section) {
  return h('section', { class: 'about-section', id: `about-${section.id}`, 'data-who': section.who, 'aria-labelledby': `about-${section.id}-title` },
    h('h3', { id: `about-${section.id}-title` },
      h('span', { class: 'about-icon', 'aria-hidden': 'true' }, section.icon), ' ', section.title,
      h('span', { class: 'about-who' }, section.who)),
    h('p', { class: 'about-intro muted' }, section.intro),
    h('ul', { class: 'about-items' }, ...section.items.map(itemRow)),
    h('a', { href: '#about-index', class: 'about-top small', onclick: (e) => { e.preventDefault(); $('#about-index')?.scrollIntoView?.({ block: 'start' }); } }, '↑ Index'));
}

/** Show only the sections for `who` (null: all) and the lines with every word of `find`. */
function narrow(dialog, who, find) {
  const terms = find.toLowerCase().split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const box of dialog.querySelectorAll('.about-section')) {
    const forWho = !who || box.dataset.who === who || box.dataset.who === 'Everyone';
    const title = box.querySelector('h3').textContent.toLowerCase();
    let lines = 0;
    for (const li of box.querySelectorAll('.about-item')) {
      const hit = forWho && terms.every((t) => li.dataset.find.includes(t) || title.includes(t));
      li.hidden = !hit;
      if (hit) lines += 1;
    }
    box.hidden = !lines;
    shown += lines;
    const link = dialog.querySelector(`.about-index a[data-section="${box.id}"]`);
    if (link) link.parentElement.hidden = box.hidden;
  }
  const none = dialog.querySelector('.about-none');
  if (none) none.hidden = shown > 0;
}

/** Open the guide. `who`: which kind of user to start on (null: everyone's sections). */
export function openAbout({ who = null, section = null } = {}) {
  const dialog = $('#about-dialog');
  if (!dialog) return;
  let forWho = who;
  const find = h('input', { type: 'search', class: 'about-find', placeholder: 'Find: flying, hero points, fog…', 'aria-label': 'Find in the guide', autocomplete: 'off' });
  const chips = h('div', { class: 'about-for', role: 'group', 'aria-label': 'Show the features for' },
    ...[null, ...WHO.filter((w) => w !== 'Everyone')].map((w) => h('button', {
      type: 'button',
      class: 'ghost about-chip',
      'data-who': w ?? '',
      'aria-pressed': String(w === forWho),
      onclick: () => { forWho = w; refresh(); },
    }, w ?? 'All')));
  const refresh = () => {
    for (const c of chips.children) c.setAttribute('aria-pressed', String((c.dataset.who || null) === forWho));
    narrow(dialog, forWho, find.value);
  };
  find.addEventListener('input', refresh);

  const index = h('nav', { class: 'about-index', id: 'about-index', 'aria-label': 'Index' },
    h('ol', {}, ...GUIDE.map((s) => h('li', {},
      h('a', {
        href: `#about-${s.id}`,
        'data-section': `about-${s.id}`,
        onclick: (e) => { e.preventDefault(); dialog.querySelector(`#about-${s.id}`)?.scrollIntoView?.({ block: 'start' }); },
      }, h('span', { class: 'about-icon', 'aria-hidden': 'true' }, s.icon), ' ', s.title)))));

  dialog.replaceChildren(h('div', { class: 'about-inner' },
    h('div', { class: 'about-head' },
      h('h2', {}, 'About the app'),
      h('button', { type: 'button', class: 'ghost icon-btn about-close', 'aria-label': 'Close', title: 'Close', onclick: () => dialog.close() }, '✕')),
    h('p', { class: 'muted small about-lead' }, 'Everything The Party Ledger does, a line each, with examples. Pick a section, or find a word.'),
    h('div', { class: 'about-tools' }, find, chips),
    h('div', { class: 'about-body' },
      index,
      h('div', { class: 'about-sections' },
        h('p', { class: 'muted about-none', hidden: true }, 'Nothing matches. Try another word, or All.'),
        ...GUIDE.map(sectionBox)))));
  refresh();
  if (!dialog.open) dialog.showModal?.();
  if (section) dialog.querySelector(`#about-${section}`)?.scrollIntoView?.({ block: 'start' });
}

/** Wire the buttons that open it: everyone's from ⚙, the admin's starting at the admin screen's section. */
export function initAbout() {
  $('#about-open')?.addEventListener('click', () => openAbout());
  $('#admin-about-open')?.addEventListener('click', () => openAbout({ section: 'admin' }));
}
