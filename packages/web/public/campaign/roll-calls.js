/**
 * Rolls the DM calls for: "Everyone roll Perception", "Dexterity save, DC 15".
 *
 *   - The DM's Call roll button (top bar) opens a dialog: the check, save or skill, a DC (shown, hidden from
 *     the players, or none), advantage or disadvantage for everyone, secret rolls, and who rolls.
 *   - Each player asked gets a prompt in the corner; Roll rolls it from their sheet (the server works it
 *     out as the sheet's own button would; Shift: advantage, Alt: disadvantage, or the Next d20 buttons).
 *   - The DM's corner list fills in live: each player's total and whether it made the DC. Put away ends it.
 *
 * Calls arrive live (table.js calls rollCallHeard).
 */
import { api } from '../page/api.js';
import { roll, rollModeFromEvent, nextRollMode, showToast } from '../dice/dice.js';
import { ABILITIES, ABILITY_NAMES, SKILLS } from '/shared/sheet.js';
import { $, h } from '../page/dom.js';

const state = { campaignId: null, guarded: (fn) => fn(), isDm: false, userId: null, calls: [], dismissed: new Set() };
const base = () => `/campaigns/${state.campaignId}`;

const KINDS = { skill: 'Skill check', save: 'Saving throw', check: 'Ability check' };

/** Enter a campaign: the DM gets the Call roll button; everyone's open calls are loaded. */
export function setRollCallsCampaign({ campaignId, guarded, isDm, userId }) {
  Object.assign(state, { campaignId, guarded, isDm, userId, calls: [], dismissed: new Set() });
  $('#roll-call-open').hidden = !isDm;
  draw();
  return loadRollCalls();
}

/** Load the calls again (entering a campaign, or after the live connection dropped). */
export async function loadRollCalls() {
  const cid = state.campaignId;
  try {
    const res = await state.guarded(() => api('GET', `${base()}/roll-calls`));
    if (!res || cid !== state.campaignId) return;
    state.calls = res.calls;
    draw();
  } catch { /* a nicety: the next live call brings them */ }
}

/** A call arrived live: new, someone rolled for it, or it was put away. */
export function rollCallHeard(call) {
  const known = state.calls.some((c) => c.id === call.id);
  put(call);
  if (!known && !state.isDm && call.open) showToast('The DM calls for a roll: ', h('strong', {}, call.label), '.');
}

function put(call) {
  const i = state.calls.findIndex((c) => c.id === call.id);
  if (i >= 0) state.calls[i] = call;
  else state.calls.unshift(call);
  draw();
}

/** "DC 15", "DC hidden", or nothing; "advantage", "secret". */
function details(call) {
  const bits = [];
  if (call.dc != null) bits.push(`DC ${call.dc}${call.hide_dc && state.isDm ? ' (hidden from players)' : ''}`);
  else if (call.hide_dc) bits.push('the DM knows the DC');
  if (call.mode !== 'normal') bits.push(`with ${call.mode}`);
  if (call.visibility === 'dm') bits.push('only the DM sees the rolls');
  return bits.join(' · ');
}

const madeMark = (made) => (made == null ? null : h('span', { class: `rc-made ${made ? 'yes' : 'no'}`, title: made ? 'Made the DC' : 'Missed the DC' }, made ? '✓' : '✗'));

/** The DM's card: everyone asked, their totals as they come in. */
function dmCard(call) {
  const rolled = call.rows.filter((r) => r.rolled).length;
  return h('article', { class: 'rc-card card', 'data-id': call.id },
    h('header', { class: 'rc-head' }, h('strong', {}, call.label), h('span', { class: 'muted small' }, `${rolled} of ${call.rows.length} rolled`)),
    details(call) ? h('p', { class: 'muted small' }, details(call)) : null,
    h('ul', { class: 'rc-rows' }, call.rows.map((r) => h('li', { 'data-user': r.user_id, class: r.rolled ? 'rolled' : 'waiting' },
      h('span', { class: 'rc-name' }, r.name),
      r.rolled
        ? h('span', { class: 'rc-total', title: r.label }, h('strong', {}, String(r.total)), r.natural === 20 ? ' (nat 20)' : r.natural === 1 ? ' (nat 1)' : '', ' ', madeMark(r.made))
        : h('span', { class: 'muted small' }, 'waiting…')))),
    h('div', { class: 'rc-actions' }, h('button', { type: 'button', class: 'ghost rc-close', onclick: () => putAway(call) }, 'Put away')),
  );
}

/** A player's card: Roll, then what they rolled. */
function playerCard(call) {
  const mine = call.rows.find((r) => r.user_id === state.userId);
  return h('article', { class: 'rc-card card', 'data-id': call.id },
    h('header', { class: 'rc-head' }, h('span', {}, 'The DM calls for ', h('strong', {}, call.label)),
      mine?.rolled ? h('button', { type: 'button', class: 'ghost icon-btn rc-dismiss', 'aria-label': 'Hide this', onclick: () => { state.dismissed.add(call.id); draw(); } }, '✕') : null),
    details(call) ? h('p', { class: 'muted small' }, details(call)) : null,
    mine?.rolled
      ? h('p', { class: 'rc-mine' }, 'You rolled ', h('strong', {}, String(mine.total)), ' ', madeMark(mine.made))
      : h('div', { class: 'rc-actions' }, h('button', { type: 'button', class: 'primary rc-roll', title: 'Roll it from your sheet (Shift: advantage, Alt: disadvantage)', onclick: (e) => rollFor(call, e) }, 'Roll')),
  );
}

function draw() {
  const box = $('#roll-calls');
  if (!box) return;
  const open = state.calls.filter((c) => c.open && !state.dismissed.has(c.id));
  box.replaceChildren(...open.map((c) => (state.isDm ? dmCard(c) : playerCard(c))));
  box.hidden = !open.length;
}

async function rollFor(call, e) {
  e.currentTarget.disabled = true;
  const mode = rollModeFromEvent(e) ?? nextRollMode();
  await roll(null, {
    label: call.label,
    path: `${base()}/roll-calls/${call.id}/roll`,
    body: mode !== 'normal' ? { mode } : {},
    onServer: (res) => res.call && put(res.call),
  });
  draw(); // a refused roll (already rolled, put away) gets its button back with the reason in the dice card
}

async function putAway(call) {
  try {
    const res = await state.guarded(() => api('POST', `${base()}/roll-calls/${call.id}/close`));
    if (res) put(res);
  } catch (err) {
    showToast(`Couldn't put it away: ${err.message}`);
  }
}

// ---------- the DM's dialog ----------

async function openDialog() {
  const dialog = $('#roll-call-dialog');
  const members = await state.guarded(() => api('GET', `${base()}/members`)).catch(() => null);
  if (!members) return;
  const players = members.filter((m) => m.role === 'player' && !m.revoked_at);
  const kind = h('select', { name: 'kind', 'aria-label': 'What to roll' }, Object.entries(KINDS).map(([k, label]) => h('option', { value: k }, label)));
  const skill = h('select', { name: 'skill', 'aria-label': 'Skill' }, Object.entries(SKILLS).map(([k, s]) => h('option', { value: k, selected: k === 'perception' }, s.name)));
  const ability = h('select', { name: 'ability', 'aria-label': 'Ability', hidden: true }, ABILITIES.map((a) => h('option', { value: a }, ABILITY_NAMES[a])));
  kind.addEventListener('change', () => {
    skill.hidden = kind.value !== 'skill';
    ability.hidden = kind.value === 'skill';
  });
  const dc = h('input', { type: 'number', name: 'dc', min: 1, max: 40, placeholder: 'none', 'aria-label': 'DC', class: 'rc-dc' });
  const hide = h('input', { type: 'checkbox', name: 'hide_dc' });
  const mode = h('select', { name: 'mode', 'aria-label': 'Advantage' }, h('option', { value: 'normal' }, 'Normal'), h('option', { value: 'advantage' }, 'Advantage for all'), h('option', { value: 'disadvantage' }, 'Disadvantage for all'));
  const secret = h('input', { type: 'checkbox', name: 'secret' });
  const ticks = players.map((p) => h('input', { type: 'checkbox', checked: true, value: p.id, 'aria-label': p.character_name || p.name }));
  const result = h('p', { class: 'error small rc-error', role: 'alert' });
  const call = async () => {
    const chosen = ticks.filter((t) => t.checked).map((t) => Number(t.value));
    if (!chosen.length) return (result.textContent = 'Tick at least one player.');
    const body = {
      kind: kind.value,
      ...(kind.value === 'skill' ? { skill: skill.value } : { ability: ability.value }),
      dc: dc.value ? Number(dc.value) : null,
      hide_dc: hide.checked && !!dc.value,
      mode: mode.value,
      visibility: secret.checked ? 'dm' : 'party',
      to: chosen.length === players.length ? 'everyone' : chosen,
    };
    try {
      const res = await state.guarded(() => api('POST', `${base()}/roll-calls`, body));
      if (!res) return;
      put(res);
      dialog.close();
    } catch (err) {
      result.textContent = `Couldn't call for it: ${err.message}`;
    }
  };
  dialog.replaceChildren(
    h('form', { method: 'dialog', class: 'map-dialog-inner', onsubmit: (e) => { e.preventDefault(); call(); } },
      h('h2', {}, 'Call for a roll'),
      h('p', { class: 'muted small' }, 'Each player gets a prompt and rolls from their sheet with one tap. Their results come back to you in one list.'),
      h('div', { class: 'rc-what' }, kind, skill, ability),
      h('div', { class: 'rc-what' },
        h('label', { class: 'small' }, 'DC ', dc),
        h('label', { class: 'map-check small' }, hide, ' Hide the DC from the players'),
      ),
      h('div', { class: 'rc-what' }, mode, h('label', { class: 'map-check small' }, secret, ' Only I see the rolls')),
      players.length
        ? h('fieldset', { class: 'rest-who' }, h('legend', {}, 'Who rolls'), players.map((p, i) => h('label', {}, ticks[i], ` ${p.character_name || p.name}`)))
        : h('p', { class: 'muted' }, 'There are no players in this campaign yet.'),
      result,
      h('div', { class: 'map-dialog-actions' },
        h('button', { type: 'button', class: 'ghost', onclick: () => dialog.close() }, 'Close'),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'primary rc-call', disabled: !players.length, onclick: () => call() }, 'Call for the roll')),
    ),
  );
  dialog.showModal();
}

export function initRollCalls() {
  $('#roll-call-open').addEventListener('click', () => openDialog());
}
