/**
 * The compendium (⚙ → Compendium, everyone): the SRD's spells, monsters, magic
 * items, equipment, conditions and rules, to look something up without asking
 * Ask (gaps list, 2026-11-30). The server searches and sends the text
 * (GET …/compendium, …/compendium/:kind/:name); dice in it are inline rolls.
 */
import { api } from '../page/api.js';
import { markdownBox } from '../page/markdown.js';
import { $, h } from '../page/dom.js';

const state = { campaignId: null, guarded: (fn) => fn(), kind: 'spells', q: '', text: false, open: null, seq: 0 };
const base = () => `/campaigns/${state.campaignId}/compendium`;
const LEVELS = ['Cantrips', '1st level', '2nd level', '3rd level', '4th level', '5th level', '6th level', '7th level', '8th level', '9th level'];

export function setCompendiumCampaign({ campaignId, guarded }) {
  Object.assign(state, { campaignId, guarded, open: null });
}

function dialogBox() {
  let d = $('#compendium-dialog');
  if (!d) {
    d = h('dialog', { id: 'compendium-dialog', class: 'map-dialog compendium-dialog', 'aria-label': 'Compendium' });
    document.body.append(d);
  }
  return d;
}

/** Open the compendium (optionally at a kind and an entry). */
export async function openCompendium({ kind = state.kind, name = null } = {}) {
  const d = dialogBox();
  state.kind = kind;
  const search = h('input', { type: 'search', value: state.q, placeholder: 'Search by name', 'aria-label': 'Search the compendium', autocomplete: 'off' });
  const inText = h('input', { type: 'checkbox', checked: state.text });
  const kinds = h('div', { class: 'compendium-kinds', role: 'tablist' });
  const list = h('div', { class: 'compendium-list', role: 'list' });
  const entry = h('article', { class: 'compendium-entry', 'aria-live': 'polite' });
  const source = h('p', { class: 'muted small compendium-source' });
  let timer = null;

  const showEntry = async (k, n) => {
    state.open = { kind: k, name: n };
    for (const b of list.querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.name === n));
    try {
      const e = await state.guarded(() => api('GET', `${base()}/${k}/${encodeURIComponent(n)}`));
      if (!e || state.open?.name !== n) return;
      entry.replaceChildren(h('h3', {}, e.name), markdownBox(e.md, { class: 'stat-text compendium-text' }));
      d.classList.add('showing-entry');
    } catch (err) {
      entry.replaceChildren(h('p', { class: 'error small' }, err.message));
    }
  };

  const load = async () => {
    const seq = ++state.seq;
    let res;
    try {
      res = await state.guarded(() => api('GET', `${base()}?kind=${state.kind}&q=${encodeURIComponent(state.q)}&text=${state.text ? 1 : 0}`));
    } catch (err) {
      list.replaceChildren(h('p', { class: 'error small' }, err.message));
      return;
    }
    if (!res || seq !== state.seq) return;
    source.textContent = `From the ${res.source}.`;
    kinds.replaceChildren(...Object.entries(res.kinds).map(([k, label]) => h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(k === state.kind), class: k === state.kind ? 'primary' : 'ghost',
      onclick: () => { state.kind = k; d.classList.remove('showing-entry'); load(); },
    }, label, h('span', { class: 'muted small' }, ` ${res.counts[k]}`))));
    let group = null;
    const rows = [];
    for (const e of res.entries) {
      // Spells by level, the way the books list them.
      const g = e.level != null ? LEVELS[e.level] : null;
      if (g && g !== group && !state.q) rows.push(h('p', { class: 'compendium-group small' }, (group = g)));
      rows.push(h('button', { type: 'button', class: 'compendium-row', role: 'listitem', 'data-name': e.name, onclick: () => showEntry(state.kind, e.name) },
        h('strong', {}, e.name), e.line ? h('span', { class: 'muted small' }, e.line) : null));
    }
    list.replaceChildren(...(rows.length ? rows : [h('p', { class: 'muted small' }, state.q ? `Nothing called "${state.q}".${state.text ? '' : ' Tick "In the text too" to look inside entries.'}` : 'Nothing here.')]));
  };

  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { state.q = search.value.trim(); load(); }, 200);
  });
  inText.addEventListener('change', () => { state.text = inText.checked; load(); });

  d.replaceChildren(h('div', { class: 'map-dialog-inner compendium' },
    h('header', { class: 'compendium-head' },
      h('h2', {}, 'Compendium'),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: () => d.close() }, '×')),
    kinds,
    h('div', { class: 'compendium-search' }, search, h('label', { class: 'map-check small' }, inText, ' In the text too')),
    h('div', { class: 'compendium-body' },
      list,
      h('div', { class: 'compendium-side' },
        h('button', { type: 'button', class: 'link small compendium-back', onclick: () => d.classList.remove('showing-entry') }, '← Back to the list'),
        entry)),
    source));
  entry.replaceChildren(h('p', { class: 'muted small' }, 'Pick something on the left. Dice in it roll when clicked.'));
  if (!d.open) d.showModal();
  await load();
  if (name) await showEntry(kind, name);
  else if (state.open?.kind === state.kind) await showEntry(state.open.kind, state.open.name);
  search.focus();
}

export function initCompendium() {
  $('#compendium-open').addEventListener('click', () => openCompendium());
}
