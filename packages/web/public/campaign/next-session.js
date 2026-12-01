/**
 * The next session: when the group plays next and who's coming (gaps list,
 * 2026-11-30). A button in the top bar shows the date to everyone once the DM
 * has set one (the DM always has it). Its dialog: the DM sets the date and
 * time, where and a note, or clears it; each player answers Coming, Maybe or
 * Can't make it; everyone sees the answers. Kept in the campaign's settings
 * (`next_session`, shared/settings.js), so a change reaches every page live.
 */
import { api } from '../page/api.js';
import { NEXT_SESSION_REPLIES } from '/shared/settings.js';
import { campaignSettings, onSettings, settingsHeard } from './settings.js';
import { $, h } from '../page/dom.js';

const state = { campaignId: null, guarded: (fn) => fn(), isDm: false, userId: null, players: [] };
const base = () => `/campaigns/${state.campaignId}/next-session`;

/** "Fri 5 Dec, 19:00" in this browser's time zone. */
export const sessionWhen = (iso, { long = false } = {}) => new Date(iso).toLocaleString(undefined, {
  weekday: long ? 'long' : 'short', day: 'numeric', month: long ? 'long' : 'short', hour: '2-digit', minute: '2-digit',
});

/** An ISO time as the value a datetime-local box wants, in this browser's time zone. */
const localValue = (iso) => {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** The top bar button: the date when one is set; the DM always has it, players only then. */
function drawButton() {
  const b = $('#next-open');
  if (!b) return;
  const next = campaignSettings()?.next_session;
  const past = next && Date.parse(next.at) < Date.now() - 12 * 3600 * 1000;
  b.hidden = !state.campaignId || (!state.isDm && (!next || past));
  const mine = next?.replies?.[state.userId];
  b.querySelector('.bar-label').textContent = next && !past ? `Next: ${sessionWhen(next.at)}` : 'Next session';
  b.classList.toggle('needs-reply', !!next && !past && !state.isDm && !mine);
  b.title = next && !past ? `Next session: ${sessionWhen(next.at, { long: true })}${next.where ? `, ${next.where}` : ''}. Click to say if you're coming.` : 'Set when the group plays next';
}

/** Enter a campaign. */
export function setNextSessionCampaign({ campaignId, guarded, isDm, userId }) {
  Object.assign(state, { campaignId, guarded, isDm, userId, players: [] });
  drawButton();
}

async function openDialog() {
  const dialog = $('#next-dialog');
  let res;
  try {
    res = await state.guarded(() => api('GET', base()));
  } catch (err) {
    res = { next_session: campaignSettings()?.next_session ?? null, players: [], error: err.message };
  }
  if (!res) return;
  state.players = res.players;
  draw(dialog, res.next_session, res.error);
  if (!dialog.open) dialog.showModal();
}

function draw(dialog, next, error = '') {
  const result = h('p', { class: 'muted small', role: 'status' }, error);
  const name = (p) => p.character_name ? `${p.character_name} (${p.name})` : p.name;

  const answer = async (reply) => {
    try {
      const saved = await state.guarded(() => api('PUT', `${base()}/reply`, { reply }));
      if (!saved) return;
      settingsHeard(saved);
      draw(dialog, saved.next_session);
    } catch (err) {
      result.textContent = `Couldn't save that: ${err.message}`;
    }
  };

  const who = next ? h('ul', { class: 'next-who' }, ...state.players.map((p) => {
    const r = next.replies[p.id];
    return h('li', { class: `next-reply ${r ?? 'none'}` }, h('span', {}, name(p)), h('strong', { class: 'small' }, r ? NEXT_SESSION_REPLIES[r] : 'Not said yet'));
  })) : null;
  const counts = next ? Object.keys(NEXT_SESSION_REPLIES).map((k) => [k, Object.values(next.replies).filter((r) => r === k).length]).filter(([, n]) => n) : [];

  const mine = next?.replies?.[state.userId];
  const myButtons = next && !state.isDm ? h('div', { class: 'next-mine', role: 'group', 'aria-label': 'Are you coming?' },
    ...Object.entries(NEXT_SESSION_REPLIES).map(([k, label]) => h('button', { type: 'button', class: mine === k ? 'primary' : 'ghost', 'aria-pressed': String(mine === k), onclick: () => answer(mine === k ? null : k) }, label))) : null;

  // The DM's form.
  let form = null;
  if (state.isDm) {
    const at = h('input', { type: 'datetime-local', required: true, value: next ? localValue(next.at) : '', 'aria-label': 'Date and time' });
    const where = h('input', { type: 'text', maxLength: 200, value: next?.where ?? '', placeholder: 'Discord, Sam’s flat…', 'aria-label': 'Where' });
    const note = h('input', { type: 'text', maxLength: 500, value: next?.note ?? '', placeholder: 'Bring snacks; level 5 by then', 'aria-label': 'Note' });
    const save = async (body) => {
      try {
        const saved = await state.guarded(() => api('PATCH', `/campaigns/${state.campaignId}/settings`, { next_session: body }));
        if (!saved) return;
        settingsHeard(saved);
        draw(dialog, saved.next_session);
        $('#next-dialog [role=status]').textContent = body ? 'Saved. Everyone sees it in their top bar.' : 'Cleared.';
      } catch (err) {
        result.textContent = `Couldn't save that: ${err.message}`;
      }
    };
    form = h('form', { class: 'next-form', onsubmit: (e) => {
      e.preventDefault();
      const when = new Date(at.value);
      if (Number.isNaN(when.getTime())) return (result.textContent = 'Pick a date and time.');
      save({ at: when.toISOString(), where: where.value.trim(), note: note.value.trim() });
    } },
    h('label', {}, 'When', at),
    h('label', {}, 'Where', where),
    h('label', {}, 'Note', note),
    h('p', { class: 'muted small' }, 'A new date or time clears everyone’s answers.'),
    h('div', { class: 'map-dialog-actions' },
      next ? h('button', { type: 'button', class: 'ghost', onclick: () => save(null) }, 'Clear it') : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'primary' }, next ? 'Save' : 'Set it')));
  }

  dialog.replaceChildren(h('div', { class: 'map-dialog-inner next-session' },
    h('h2', {}, 'Next session'),
    next
      ? h('div', { class: 'next-when' },
        h('strong', {}, sessionWhen(next.at, { long: true })),
        next.where ? h('span', {}, ` · ${next.where}`) : null,
        next.note ? h('p', { class: 'small' }, next.note) : null)
      : h('p', { class: 'muted' }, state.isDm ? 'Not set yet. Pick when the group plays next; players see it in their top bar and say if they’re coming.' : 'The DM hasn’t set one yet.'),
    myButtons,
    next ? h('h3', {}, 'Who’s coming', counts.length ? h('span', { class: 'muted small' }, ` (${counts.map(([k, n]) => `${n} ${NEXT_SESSION_REPLIES[k].toLowerCase()}`).join(', ')})`) : null) : null,
    who,
    form,
    result,
    h('div', { class: 'map-dialog-actions' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'ghost', onclick: () => dialog.close() }, 'Close')),
  ));
}

export function initNextSession() {
  $('#next-open').addEventListener('click', () => openDialog());
  onSettings(() => {
    drawButton();
    const dialog = $('#next-dialog');
    // Someone answered or the DM moved it while it's open: show the new answers (not while the DM is typing).
    if (dialog?.open && !dialog.contains(document.activeElement?.closest?.('form'))) draw(dialog, campaignSettings().next_session);
  });
}
