/**
 * A stat block in a dialog (the DM's, or a player's own companion's), with a way to look up a different
 * creature instead. Used for tokens on the map (map.js) and the DM's saved
 * creatures (creatures.js).
 */
import { markdownBox } from '../page/markdown.js';
import { h } from '../page/dom.js';
import { statBlockRolls } from '/shared/map.js';
import { roll, rollModeFromEvent } from '../dice/dice.js';

const signed = (n) => (n < 0 ? `−${Math.abs(n)}` : `+${n}`);
const plus = (n) => (n < 0 ? `-${Math.abs(n)}` : `+${n}`);

/**
 * Buttons to roll from a stat block (owner's gap list, 2026-11-30: the Bestiary's stat blocks roll outside a
 * map): each attack's to-hit (its damage offered after) and damage, an action's save damage, the six saving
 * throws, ability checks and skills. The server rolls them like any roll from the tray. before(): called first
 * (a modal dialog closes so the dice show). Null when there's nothing to roll.
 */
export function statRolls(name, text, { before = null } = {}) {
  const r = statBlockRolls(text);
  if (!r.attacks.length && !r.actions.length && !r.abilities.length && !r.skills.length) return null;
  const go = (notation, label, e, then = null) => {
    before?.();
    roll(notation, { label: `${name}: ${label}`, mode: rollModeFromEvent(e), then });
  };
  const btn = (text2, title, onclick) => h('button', { type: 'button', class: 'ghost small', title, onclick }, text2);
  const row = (label, ...buttons) => (buttons.length ? h('div', { class: 'stat-rolls-row' }, h('span', { class: 'muted small stat-rolls-label' }, label), ...buttons) : null);
  return h('div', { class: 'stat-rolls' },
    ...r.attacks.map((a) => row(a.name,
      btn(`To hit ${signed(a.hit)}`, 'Roll to hit (Shift: advantage, Alt: disadvantage)', (e) => go(`1d20${plus(a.hit)}`, `${a.name} to hit`, e, a.damage[0] ? { label: `${name}: ${a.name} damage`, notation: a.damage[0] } : null)),
      ...a.damage.map((d) => btn(`Damage ${d}`, 'Roll the damage', (e) => go(d, `${a.name} damage`, e))))),
    ...r.actions.map((a) => row(`${a.name} (DC ${a.dc} ${a.ability})`,
      ...a.damage.map((d) => btn(`Damage ${d}`, 'Roll the damage; who it hits saves for half if it says so', (e) => go(d, `${a.name} damage`, e))))),
    row('Saves', ...r.saves.map((x) => btn(`${x.ability} ${signed(x.mod)}`, `${x.ability} saving throw${x.proficient ? ' (proficient)' : ''}`, (e) => go(`1d20${plus(x.mod)}`, `${x.ability} save`, e)))),
    row('Checks', ...r.abilities.map((x) => btn(`${x.ability} ${signed(x.mod)}`, `${x.ability} check`, (e) => go(`1d20${plus(x.mod)}`, `${x.ability} check`, e)))),
    row('Skills', ...r.skills.map((x) => btn(`${x.name} ${signed(x.mod)}`, `${x.name} check`, (e) => go(`1d20${plus(x.mod)}`, x.name, e)))),
    h('p', { class: 'muted small' }, 'Shift-click rolls with advantage, Alt-click with disadvantage.'),
  );
}

const SOURCES = {
  ai: () => "From the AI's memory of the 5e rules. Only you see this.",
  web: () => 'Found on the web by the AI; check it. Only you see this.',
  book: (st) => `From your books: ${st.from || 'a book'}. Only you see this.`,
};

/**
 * @param {HTMLDialogElement} dialog
 * @param {{ title: string, stats: object, onLookup: (name: string) => void, shared?: boolean }} options  shared: a player's companion (they and the DM see it)
 */
export function showStatBlock(dialog, { title, stats: st, onLookup, shared = false }) {
  const other = h('input', { placeholder: 'Another creature, e.g. Bugbear', maxLength: 100 });
  dialog.replaceChildren(
    h('form', { method: 'dialog', class: 'map-dialog-inner', onsubmit: (e) => {
      e.preventDefault();
      if (other.value.trim()) onLookup(other.value.trim());
      dialog.close();
    } },
      h('h2', {}, `${title}: ${st.name || 'stat block'}`),
      h('p', { class: 'muted small' }, [st.ac != null ? `AC ${st.ac}` : '', st.hp_formula ? `HP ${st.hp_formula}` : '', st.speed, st.challenge ? `CR ${st.challenge}` : ''].filter(Boolean).join(' · ')),
      markdownBox(st.text, { class: 'a stat-text stat-block' }),
      statRolls(title, st.text, { before: () => dialog.close() }),
      h('p', { class: 'muted small' }, ((st.from?.startsWith('your creatures') ? `From ${st.from}. Only you see this.` : SOURCES[st.source]?.(st)) ?? 'Only you see this.')
        .replace('Only you see this.', shared ? 'Only you and the DM see this.' : 'Only you see this.')),
      h('div', { class: 'map-dialog-actions' }, other, h('button', { class: 'ghost' }, 'Look up instead'), h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'primary', onclick: () => dialog.close() }, 'Close')),
    ),
  );
  dialog.onclose = null;
  dialog.showModal();
}

/** The status line after the AI filled a stat block. */
export const statsFound = (name, st) =>
  st.source === 'book' || st.from?.startsWith('your creatures')
    ? `Stat block for ${name}: ${st.name || name}, from ${st.from || 'your books'}.`
    : `Stat block for ${name}: ${st.name || name} (from the AI's memory; it isn't in your books, so check it if it matters).`;
