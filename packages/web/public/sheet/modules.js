/**
 * House rules on the sheet's Features tab (SPEC §6.13): the switched-on campaign modules' fields on this character
 * (hero points, lingering injuries…) and the buttons meant for players. Filled from GET /module-fields; drawn
 * again when a module changes a field (live `module-data`). Hidden when no module has anything for the character.
 */
import { api } from '../page/api.js';
import { h } from '../page/dom.js';
import { fieldInput, onModuleData } from '../campaign/modules.js';

let current = null; // { el, campaignId, userId, guarded }
onModuleData(() => { if (current?.el.isConnected) fill(); });

/** The box (empty until it loads). */
export function houseRulesBox({ campaignId, userId, guarded }) {
  const el = h('section', { class: 'sh-box d-house-rules', hidden: true });
  // Kept when the box fills again (a field changing live), so a button's result stays.
  const status = h('p', { class: 'muted small', role: 'status' });
  current = { el, status, campaignId, userId, guarded };
  fill();
  return el;
}

async function fill() {
  const { el, status, campaignId, userId, guarded } = current;
  let res;
  try {
    res = await guarded(() => api('GET', `/campaigns/${campaignId}/module-fields`));
  } catch { return; }
  if (!res || current?.el !== el) return;
  const key = `u:${userId}`;
  const show = (text, error = false) => { status.textContent = text; status.classList.toggle('error', error); };
  const parts = [];
  for (const m of res.modules) {
    const mine = m.values[key] ?? {};
    const fields = Object.entries(m.fields).filter(([name, f]) => f.on === 'character' && name in mine);
    const buttons = m.buttons.filter((b) => b.who === 'player');
    if (!fields.length && !buttons.length) continue;
    parts.push(h('div', { class: 'house-rule' },
      h('h4', {}, m.name),
      fields.map(([name, f]) => h('label', { class: 'house-field' }, h('span', {}, f.label), fieldInput(m.id, key, name, f, mine[name], show, { canEdit: !!f.player_edits }))),
      buttons.length ? h('div', { class: 'house-buttons' }, buttons.map((b) => h('button', {
        type: 'button', class: 'ghost',
        onclick: async () => {
          try {
            const r = await guarded(() => api('POST', `/campaigns/${campaignId}/modules/${m.id}/buttons/${b.id}`, {}));
            if (r) show(r.notes.join(' ') || 'Nothing happened.');
          } catch (err) { show(err.message, true); }
        },
      }, b.label))) : null,
    ));
  }
  el.hidden = !parts.length;
  el.replaceChildren(h('h3', {}, 'House rules'), ...parts, status);
}
