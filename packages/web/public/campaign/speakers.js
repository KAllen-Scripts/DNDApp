/**
 * On the DM's Sessions tab: who's who in the transcripts (the speaker map) and
 * how names are spelled (the glossary), edited on the page (gaps list,
 * 2026-11-30; before, only through the API). Both are what the server already
 * keeps: GET/PUT …/speakers and …/glossary. The speaker map is what
 * attendance and privacy follow; the glossary helps the archivist spell names.
 * Loaded when the box is opened.
 */
import { api } from '../page/api.js';
import { h } from '../page/dom.js';

/** The box: a <details> that loads both lists the first time it's opened. */
export function speakersBox({ campaignId, guarded }) {
  const base = `/campaigns/${campaignId}`;
  const body = h('div', { class: 'speakers-edit' }, h('p', { class: 'muted small' }, 'Loading…'));
  const box = h('details', { class: 'upload speakers-box', id: 'speakers-box' },
    h('summary', {}, 'Who’s who and name spellings'),
    body);
  let loaded = false;
  box.addEventListener('toggle', async () => {
    if (!box.open || loaded) return;
    loaded = true;
    try {
      const [speakers, glossary, members] = await guarded(() => Promise.all([
        api('GET', `${base}/speakers`), api('GET', `${base}/glossary`), api('GET', `${base}/members`)]));
      body.replaceChildren(speakerEditor(base, guarded, speakers, members.filter((m) => !m.revoked_at)), glossaryEditor(base, guarded, glossary));
    } catch (err) {
      loaded = false;
      body.replaceChildren(h('p', { class: 'error small' }, `Couldn't load them: ${err.message}`));
    }
  });
  return box;
}

const removeButton = (label, onclick) => h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, onclick }, '×');

/** The speaker map: a row per name in the transcripts, with who it is. */
function speakerEditor(base, guarded, speakers, members) {
  const rows = h('div', { class: 'speaker-edit-rows' });
  const status = h('p', { class: 'muted small', role: 'status' });
  const add = (sp = { speaker: '', display_name: '', user_id: null }) => {
    const speaker = h('input', { type: 'text', value: sp.speaker, maxLength: 100, placeholder: 'SamPlays', 'aria-label': 'Name in the transcript' });
    const shown = h('input', { type: 'text', value: sp.display_name, maxLength: 100, placeholder: 'Thorin (Sam)', 'aria-label': 'Shown as' });
    const who = h('select', { 'aria-label': 'Account' },
      h('option', { value: '' }, 'Nobody (an NPC voice, a guest)'),
      ...members.map((m) => h('option', { value: m.id, selected: m.id === sp.user_id }, `${m.character_name ? `${m.character_name} (${m.name})` : m.name}${m.role === 'dm' ? ', DM' : ''}`)));
    const row = h('div', { class: 'speaker-edit-row' }, speaker, shown, who, removeButton('Remove this name', () => row.remove()));
    row.read = () => ({ speaker: speaker.value.trim(), display_name: shown.value.trim() || speaker.value.trim(), user_id: who.value ? Number(who.value) : null });
    rows.append(row);
    return row;
  };
  speakers.forEach((s) => add(s));
  const save = async () => {
    const list = [...rows.children].map((r) => r.read()).filter((s) => s.speaker);
    const names = list.map((s) => s.speaker.toLowerCase());
    if (new Set(names).size !== names.length) return (status.textContent = 'Each name in the transcript can only be listed once.');
    try {
      const saved = await guarded(() => api('PUT', `${base}/speakers`, list));
      if (!saved) return;
      rows.replaceChildren();
      saved.forEach((s) => add(s));
      status.textContent = `Saved ${saved.length} name${saved.length === 1 ? '' : 's'}. Sessions already read keep who was there until they're read again (Archivist → Rebuild).`;
    } catch (err) {
      status.textContent = `Couldn't save: ${err.message}`;
    }
  };
  return h('section', { class: 'speaker-edit' },
    h('h3', {}, 'Who’s who in the transcripts'),
    h('p', { class: 'muted small' }, 'Each name the transcripts use, and whose account it is. Attendance and who knows what follow it.'),
    rows,
    h('div', { class: 'map-dialog-actions' },
      h('button', { type: 'button', class: 'ghost', onclick: () => add().querySelector('input').focus() }, 'Add a name'),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'primary', onclick: save }, 'Save who’s who')),
    status);
}

/** The glossary: how names are spelled, with the ways the transcripts get them wrong. */
function glossaryEditor(base, guarded, glossary) {
  const rows = h('div', { class: 'glossary-rows' });
  const status = h('p', { class: 'muted small', role: 'status' });
  const add = (g = { term: '', variants: [], note: '' }) => {
    const term = h('input', { type: 'text', value: g.term, maxLength: 100, placeholder: 'Vexmoor', 'aria-label': 'Spelling' });
    const variants = h('input', { type: 'text', value: (g.variants ?? []).join(', '), maxLength: 500, placeholder: 'Vex Moor, Vexmore', 'aria-label': 'Heard as (commas between)' });
    const note = h('input', { type: 'text', value: g.note ?? '', maxLength: 300, placeholder: 'The swamp town', 'aria-label': 'Note' });
    const row = h('div', { class: 'glossary-row' }, term, variants, note, removeButton('Remove this spelling', () => row.remove()));
    row.read = () => ({ term: term.value.trim(), variants: variants.value.split(',').map((v) => v.trim()).filter(Boolean), note: note.value.trim() || null });
    rows.append(row);
    return row;
  };
  glossary.forEach((g) => add(g));
  const save = async () => {
    const list = [...rows.children].map((r) => r.read()).filter((g) => g.term);
    try {
      const saved = await guarded(() => api('PUT', `${base}/glossary`, list));
      if (!saved) return;
      rows.replaceChildren();
      saved.forEach((g) => add(g));
      status.textContent = `Saved ${saved.length} spelling${saved.length === 1 ? '' : 's'}. The archivist uses them from the next session it reads.`;
    } catch (err) {
      status.textContent = `Couldn't save: ${err.message}`;
    }
  };
  return h('section', { class: 'glossary-edit' },
    h('h3', {}, 'Name spellings'),
    h('p', { class: 'muted small' }, 'Names the speech-to-text gets wrong: the right spelling, then how it comes out. The archivist uses the right one.'),
    rows,
    h('div', { class: 'map-dialog-actions' },
      h('button', { type: 'button', class: 'ghost', onclick: () => add().querySelector('input').focus() }, 'Add a spelling'),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'primary', onclick: save }, 'Save spellings')),
    status);
}
