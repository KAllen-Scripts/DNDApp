/**
 * Timed effects in the turn order (start and end of turn): what's on each creature and until when, ending one
 * early, and putting one on (Dodge, Shield, Sap, burning, or your own). The server times them and rolls their
 * saves and damage on the right turn (routes/turns.js).
 */
import { onMap } from './map.js';
import { api } from '../page/api.js';
import { base, report, state, status } from './state.js';
import { CONDITIONS, ownToken } from '/shared/map.js';
import { TIMED_PRESETS, untilText } from '/shared/turn-effects.js';
import { h } from '../page/dom.js';

const ABILITIES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
let formOpen = false;

async function send(method, path, body) {
  try {
    const res = await state.guarded(() => api(method, `${base()}/${state.current.id}/timed${path}`, body));
    if (!res) return null;
    onMap(res.map);
    return res;
  } catch (err) {
    report(err);
    return null;
  }
}

/** What happened on the turn (saves again, damage, effects ending), from Next turn's notes. */
export function turnNotes(notes) {
  if (notes?.length) status(notes.join('. ') + '.');
}

/** The effects on one token, as small chips with how long they last (and ✕ for whoever may end them). */
export function timedChips(map, token) {
  const list = (map.timed ?? []).filter((x) => x.on === token.id);
  if (!list.length) return null;
  const nameOf = (id) => map.tokens.find((t) => t.id === id)?.name ?? 'someone';
  const mine = (id) => ownToken(map.tokens.find((t) => t.id === id), state.userId);
  return h('li', { class: 'timed-row', 'data-on': token.id }, ...list.map((x) => {
    const how = [untilText(x, nameOf), x.save ? `${ABILITIES[x.save.ability]} save DC ${x.save.dc} at the ${x.save.at} of its turns` : '', x.damage ? `${x.damage.dice} ${x.damage.type} at the ${x.damage.at} of its turns` : ''].filter(Boolean).join('; ');
    const canEnd = state.canEdit || x.user_id === state.userId || mine(x.on) || mine(x.by);
    return h('span', { class: 'timed-chip', title: [x.note, how].filter(Boolean).join(' — ') },
      `${x.name}${x.condition && x.condition.toLowerCase() !== x.name.toLowerCase() ? ` (${x.condition})` : ''} · ${how}`,
      canEnd ? h('button', { type: 'button', class: 'ghost icon-btn', 'aria-label': `End ${x.name} on ${token.name}`, onclick: () => send('DELETE', `/${x.id}`) }, '✕') : null);
  }));
}

/** The form to put an effect on: who it's on, a ready-made one or your own, how it ends. */
export function timedForm(map) {
  const c = map.combat;
  const mine = (t) => state.canEdit || ownToken(t, state.userId);
  const tokens = map.tokens.filter((t) => c.entries.some((e) => e.id === t.id));
  if (!tokens.some(mine)) return null;
  const opt = (t) => new Option(t.name, t.id);
  const current = tokens.find((t) => t.id === c.turn);
  const on = h('select', { name: 'on', 'aria-label': 'On' }, ...tokens.map(opt));
  const by = h('select', { name: 'by', 'aria-label': 'Whose turn times it' }, ...tokens.filter(mine).map(opt));
  if (current && mine(current)) { on.value = current.id; by.value = current.id; }
  const preset = h('select', { name: 'preset', 'aria-label': 'Effect' }, new Option('Your own…', ''), ...Object.entries(TIMED_PRESETS).map(([k, p]) => new Option(p.name, k)));
  const name = h('input', { name: 'name', placeholder: 'Name', maxlength: 60 });
  const condition = h('select', { name: 'condition', 'aria-label': 'Condition it gives' }, new Option('No condition', ''), ...CONDITIONS.filter((x) => x !== 'concentrating').map((x) => new Option(x, x)));
  const lasts = h('select', { name: 'lasts', 'aria-label': 'Lasts' },
    new Option('until the start of their next turn', 'start'), new Option('until the end of their next turn', 'end'), new Option('until it saves', 'save'));
  const turns = h('input', { name: 'turns', type: 'number', min: 1, max: 100, value: 1, 'aria-label': 'Turns', title: 'How many of their turns (10 for a minute)' });
  const ability = h('select', { name: 'ability', 'aria-label': 'Save' }, new Option('No save', ''), ...Object.entries(ABILITIES).map(([k, v]) => new Option(`${v} save`, k)));
  const dc = h('input', { name: 'dc', type: 'number', min: 1, max: 40, placeholder: 'DC', 'aria-label': 'DC' });
  const dice = h('input', { name: 'dice', placeholder: 'Damage (1d6)', maxlength: 12, 'aria-label': 'Damage each turn' });
  const type = h('input', { name: 'type', placeholder: 'type', maxlength: 20, 'aria-label': 'Damage type' });
  const at = h('select', { name: 'at', 'aria-label': 'When' }, new Option('at the start of its turns', 'start'), new Option('at the end of its turns', 'end'));
  const own = h('div', { class: 'timed-own' },
    h('label', {}, 'Name ', name), h('label', {}, 'Gives ', condition), h('label', {}, 'Lasts ', lasts, turns),
    h('label', {}, 'Saves at the end of its turns: ', ability, dc), h('label', {}, 'Damage ', dice, type, at));
  const fill = () => { own.hidden = !!preset.value; };
  preset.addEventListener('change', fill);
  fill();
  const submit = async (e) => {
    e.preventDefault();
    let body = { on: on.value, by: by.value || null };
    if (preset.value) {
      const p = TIMED_PRESETS[preset.value];
      // Dodge and Shield go on whoever's turn times them; Sap and Vex on who was hit, timed by the attacker.
      body = p.self ? { on: on.value, preset: preset.value } : { ...body, preset: preset.value };
    } else {
      const save = ability.value && dc.value ? { at: 'end', ability: ability.value, dc: Number(dc.value) } : null;
      Object.assign(body, {
        name: name.value.trim(), condition: condition.value,
        until: lasts.value === 'save' ? null : { at: lasts.value, of: by.value || null, turns: Number(turns.value) || 1 },
        save,
        damage: dice.value.trim() ? { at: at.value, dice: dice.value.trim(), type: type.value.trim(), save: '' } : null,
      });
    }
    const res = await send('POST', '', body);
    if (res?.timed) status(`${res.timed.name} is on ${map.tokens.find((t) => t.id === body.on)?.name ?? 'them'}.`);
  };
  const box = h('details', { class: 'timed-form', ...(formOpen && { open: '' }) },
    h('summary', {}, '+ Effect until a turn'),
    h('form', { onsubmit: submit },
      h('label', {}, 'On ', on), h('label', {}, 'Timed by ', by), h('label', {}, 'Effect ', preset), own,
      h('button', { class: 'primary', type: 'submit' }, 'Put it on')));
  box.addEventListener('toggle', () => { formOpen = box.open; });
  return box;
}
