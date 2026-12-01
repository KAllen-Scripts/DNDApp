/**
 * The Downtime box on the sheet's Features tab (shared/downtime.js): the
 * downtime days the character has banked (the DM gives them; the number can be
 * changed by hand), and their projects (crafting, training, research, work):
 * how far along, what they cost, and Spend days, which the server does so the
 * gold comes out of the coins properly. sheet.js owns the sheet.
 */
import { api } from '../page/api.js';
import { DOWNTIME_KINDS, MAX_DOWNTIME_PROJECTS, normalizeProject, projectPreset, dayCost } from '/shared/downtime.js';
import { h } from '../page/dom.js';

/**
 * @param {object} ctx
 * @param {object} ctx.state  the sheet's state (sheet, campaignId, guarded, settings, edition)
 * @param {() => void} ctx.changed  the sheet changed: save soon
 * @param {() => Promise<void>} ctx.flush  save now
 * @param {(sheet, version, number) => void} ctx.useSheet  take the sheet the server saved
 */
// The last thing a Spend said: the sheet is drawn again after it, so the new box shows it.
let said = { number: null, text: '' };

export function downtimeBox({ state, changed, flush, useSheet }) {
  const el = h('section', { class: 'sh-box downtime', id: 'downtime-box' });
  const status = h('p', { class: 'muted small', role: 'status' }, said.number === state.number ? said.text : '');
  said = { number: null, text: '' };
  const dt = () => state.sheet.downtime;
  const edition = () => state.settings?.edition || state.edition || '2014';

  const num = (value, label, onInput, attrs = {}) => {
    const input = h('input', { type: 'number', min: 0, step: 1, value, 'aria-label': label, class: 'dt-num', ...attrs });
    input.addEventListener('change', () => onInput(Math.max(0, Math.trunc(Number(input.value) || 0))));
    return input;
  };

  const spend = async (p, days, pay) => {
    try {
      await flush();
      const res = await state.guarded(() => api('POST', `/campaigns/${state.campaignId}/sheet/downtime/spend`, { project: p.id, days, pay }));
      if (!res) return;
      const text = `${res.days} day${res.days === 1 ? '' : 's'} on ${p.name}${res.paid ? `, paid ${res.cost_gp} gp from your coins` : res.cost_gp ? ` (${res.cost_gp} gp to pay another way)` : ''}.`;
      said = { number: res.number ?? state.number, text };
      status.textContent = text;
      useSheet(res.sheet, res.version, res.number);
    } catch (err) {
      status.textContent = err.message;
    }
  };

  const project = (p) => {
    const pct = p.goal_days ? Math.min(100, Math.round((p.done_days / p.goal_days) * 100)) : null;
    const edit = (patch) => { Object.assign(p, normalizeProject({ ...p, ...patch })); changed(); draw(); };
    const days = h('input', { type: 'number', min: 1, step: 1, value: Math.max(1, Math.min(dt().days, p.goal_days ? p.goal_days - p.done_days : dt().days) || 1), 'aria-label': `Days to spend on ${p.name}`, class: 'dt-num' });
    const pay = h('input', { type: 'checkbox', checked: true });
    const cost = () => dayCost(p, Number(days.value) || 0);
    const costNote = h('span', { class: 'muted small' });
    const showCost = () => { costNote.textContent = cost() ? `${cost()} gp` : ''; };
    days.addEventListener('input', showCost);
    showCost();
    return h('li', { class: `dt-project${p.finished ? ' finished' : ''}` },
      h('div', { class: 'dt-head' },
        h('input', { type: 'text', value: p.name, maxLength: 120, 'aria-label': 'Project', class: 'dt-name', onchange: (e) => edit({ name: e.target.value }) }),
        h('select', { 'aria-label': 'Kind', onchange: (e) => edit({ kind: e.target.value }) }, Object.entries(DOWNTIME_KINDS).map(([k, label]) => h('option', { value: k, selected: k === p.kind }, label))),
        h('button', { type: 'button', class: 'icon-btn', title: 'Remove this project', 'aria-label': `Remove ${p.name}`, onclick: () => {
          if (!confirm(`Remove "${p.name}"?`)) return;
          dt().projects = dt().projects.filter((x) => x !== p);
          changed();
          draw();
        } }, '×')),
      h('div', { class: 'dt-progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': p.goal_days || 0, 'aria-valuenow': p.done_days, 'aria-label': `${p.name}: progress` },
        h('span', { style: `width: ${pct ?? 0}%` })),
      h('div', { class: 'dt-facts small' },
        h('label', {}, 'Done ', num(p.done_days, 'Days done', (v) => edit({ done_days: v }))),
        h('label', {}, ' of ', num(p.goal_days, 'Days it takes (0: no set length)', (v) => edit({ goal_days: v })), ' days'),
        h('label', {}, ' · Paid ', num(p.spent_gp, 'Gold paid', (v) => edit({ spent_gp: v })), ' of ', num(p.cost_gp, 'Gold it costs', (v) => edit({ cost_gp: v })), ' gp'),
        p.finished ? h('strong', { class: 'dt-done' }, ' ✓ Done') : null),
      p.finished ? null : h('div', { class: 'dt-spend small' },
        h('button', { type: 'button', class: 'ghost', disabled: !dt().days, onclick: () => spend(p, Number(days.value) || 1, pay.checked) }, 'Spend'), days, ' days ', costNote,
        h('label', { class: 'map-check' }, pay, ' pay from my coins')),
      h('textarea', { rows: 2, maxLength: 2000, value: p.notes, placeholder: 'Notes (what the DM said, a tool check…)', 'aria-label': `Notes on ${p.name}`, class: 'dt-notes', onchange: (e) => edit({ notes: e.target.value }) }));
  };

  const adder = () => {
    const kind = h('select', { 'aria-label': 'Kind of project' }, Object.entries(DOWNTIME_KINDS).map(([k, label]) => h('option', { value: k }, label)));
    const name = h('input', { type: 'text', maxLength: 120, placeholder: 'Craft a longsword, learn Elvish…', 'aria-label': 'New project' });
    const price = h('input', { type: 'number', min: 0, step: 1, placeholder: 'Item price (gp)', 'aria-label': 'Item price in gold', class: 'dt-num' });
    const sync = () => { price.hidden = kind.value !== 'crafting'; };
    kind.addEventListener('change', sync);
    sync();
    const add = () => {
      if (dt().projects.length >= MAX_DOWNTIME_PROJECTS) return (status.textContent = `Up to ${MAX_DOWNTIME_PROJECTS} projects.`);
      const preset = projectPreset(kind.value, { price: Number(price.value) || 0, edition: edition() });
      dt().projects.push(normalizeProject({ name: name.value.trim() || DOWNTIME_KINDS[kind.value], kind: kind.value, ...preset }));
      changed();
      draw();
      status.textContent = kind.value === 'crafting' ? `Crafting (${edition()} rules): ${preset.goal_days} days, ${preset.cost_gp} gp of materials. Change them if the DM says otherwise.`
        : kind.value === 'training' ? 'Training: 250 days at 1 gp a day (PHB). Change it if the DM says otherwise.'
          : 'Set how long it takes and what it costs, as the DM says.';
    };
    return h('div', { class: 'dt-add' }, kind, name, price, h('button', { type: 'button', class: 'ghost', onclick: add }, 'Add a project'));
  };

  function draw() {
    const d = dt();
    el.replaceChildren(
      h('h3', {}, 'Downtime'),
      h('label', { class: 'dt-days' }, h('strong', {}, 'Days to spend '), num(d.days, 'Downtime days to spend', (v) => { d.days = v; changed(); draw(); }),
        h('span', { class: 'muted small' }, ' The DM gives them between adventures.')),
      d.projects.length ? h('ul', { class: 'dt-projects' }, d.projects.map(project)) : h('p', { class: 'muted small' }, 'No projects yet: crafting, training a tool or language, research, work…'),
      adder(),
      status);
  }
  draw();
  return el;
}
