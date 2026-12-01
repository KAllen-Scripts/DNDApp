/**
 * ⋯ More → History: the active character's earlier versions (from the archive, server-side), each with
 * Restore, which saves that version again as a new one (so a restore can itself be undone).
 */
import { $, h } from '../page/dom.js';
import { api } from '../page/api.js';

const when = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

/** ctx: { state, base, flush, status, adopt(res) } from sheet.js. */
export async function showHistory({ state, base, flush, status, adopt }) {
  const box = $('#sheet-history-list');
  $('.sheet-more')?.removeAttribute('open');
  await flush();
  let res;
  try {
    res = await state.guarded(() => api('GET', `${base()}/sheet/history`));
  } catch (err) {
    return status(`Couldn't load the history: ${err.message}`, true);
  }
  if (!res) return;
  const close = h('button', { type: 'button', class: 'ghost small', onclick: () => { box.hidden = true; } }, 'Close');
  const rows = res.versions.map((v, i) => h('li', { class: 'history-row' },
    h('span', { class: 'history-when' }, when(v.saved_at)),
    h('span', { class: 'history-what' }, v.reason || 'saved', v.summary ? h('span', { class: 'muted small' }, ` · ${v.name || 'unnamed'}: ${v.summary}`) : ''),
    i === 0 ? h('span', { class: 'muted small' }, 'now') : h('button', { type: 'button', class: 'ghost small', 'aria-label': `Restore version ${v.version}`, onclick: async () => {
      if (!confirm(`Put the sheet back as it was on ${when(v.saved_at)}? Your sheet now is kept in the history too, so you can come back to it.`)) return;
      await flush();
      try {
        const out = await state.guarded(() => api('POST', `${base()}/sheet/restore`, { version: v.version, current: state.version }));
        if (!out) return;
        adopt(out);
        box.hidden = true;
        status(`Restored the sheet as it was on ${when(v.saved_at)}.`);
      } catch (err) {
        status(`Couldn't restore it: ${err.message}`, true);
      }
    } }, 'Restore')));
  box.replaceChildren(
    h('div', { class: 'history-head' }, h('h3', {}, 'Earlier versions'), close),
    rows.length ? h('ol', { class: 'history-list' }, rows) : h('p', { class: 'muted' }, 'Nothing saved yet.'),
    h('p', { class: 'muted small' }, 'Saves made while typing are grouped; rests, level ups and spells cast are listed one by one.'));
  box.hidden = false;
}
