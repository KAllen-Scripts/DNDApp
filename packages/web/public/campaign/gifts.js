/**
 * Giving things (the Give button in the top bar). The DM gives coins, XP and items (their own items, or anything
 * typed) to chosen players: each gets all of it, or it's split across them. A player hands coins or things from
 * their inventory to another player. The server changes the sheets; whoever gets something hears it live
 * (table.js calls giftHeard) and their sheet reloads.
 */
import { api } from '../page/api.js';
import { showToast } from '../dice/dice.js';
import { flush, reloadSheet } from '../sheet/sheet.js';
import { $, h } from '../page/dom.js';

const COINS = ['pp', 'gp', 'ep', 'sp', 'cp'];
const state = { campaignId: null, guarded: (fn) => fn(), isDm: false };
const base = () => `/campaigns/${state.campaignId}`;

/** Enter a campaign: everyone gets the Give button (the DM's gives loot, a player's hands things over). */
export function setGiftsCampaign({ campaignId, guarded, isDm }) {
  Object.assign(state, { campaignId, guarded, isDm });
  const button = $('#give-open');
  button.hidden = false;
  button.title = isDm ? 'Give coins, XP and items to players' : 'Give coins or items to another player';
}

/** Someone gave this player something (live): a note; the sheet reloads by itself. */
export function giftHeard({ from, text, reason }) {
  showToast(h('strong', {}, from.charAt(0).toUpperCase() + from.slice(1)), ` gave you ${text}`, reason ? ` (${reason}).` : '.');
}

const number = (label, { max = 10_000_000 } = {}) => h('input', { type: 'number', min: 0, max, step: 1, inputmode: 'numeric', placeholder: '0', 'aria-label': label });
const coinRow = () => {
  const inputs = Object.fromEntries(COINS.map((c) => [c, number(`${c.toUpperCase()} to give`)]));
  const row = h('div', { class: 'give-coins' }, COINS.map((c) => h('label', {}, h('span', { class: 'small muted' }, c.toUpperCase()), inputs[c])));
  const read = () => Object.fromEntries(COINS.map((c) => [c, Math.max(0, Math.trunc(Number(inputs[c].value) || 0))]).filter(([, n]) => n));
  return { row, read };
};
const dialogShell = (title, ...body) => {
  const dialog = $('#give-dialog');
  dialog.replaceChildren(h('form', { method: 'dialog', class: 'map-dialog-inner', onsubmit: (e) => e.preventDefault() }, h('h2', {}, title), ...body));
  dialog.showModal();
  return dialog;
};

async function openDm() {
  const loaded = await Promise.all([
    state.guarded(() => api('GET', `${base()}/party`)),
    state.guarded(() => api('GET', `${base()}/items`)),
  ]).catch(() => null);
  if (!loaded?.[0]) return;
  const [{ players }, { items } = { items: [] }] = loaded;
  const ready = (items ?? []).filter((x) => !x.finding);
  const ticks = players.map((p) => h('input', { type: 'checkbox', checked: true, value: p.id, 'aria-label': p.name }));
  const split = h('input', { type: 'checkbox', id: 'give-split' });
  const coins = coinRow();
  const xp = number('XP to give');
  const reason = h('input', { type: 'text', maxlength: 200, placeholder: 'What for: the goblin hoard, a job well done', 'aria-label': 'What for' });
  // Items: one of the DM's own, or a name typed in; each with how many.
  const lines = h('div', { class: 'give-lines' });
  const addLine = () => {
    const pick = h('select', { 'aria-label': 'Item' }, h('option', { value: '' }, 'Type a name →'), ready.map((x) => h('option', { value: x.id }, x.name)));
    const name = h('input', { type: 'text', maxlength: 80, placeholder: 'Item name', 'aria-label': 'Item name' });
    const qty = h('input', { type: 'number', min: 1, max: 999, value: 1, 'aria-label': 'How many' });
    pick.addEventListener('change', () => (name.hidden = !!pick.value));
    const line = h('div', { class: 'give-line' }, pick, name, qty, h('button', { type: 'button', class: 'ghost small', 'aria-label': 'Remove', onclick: () => line.remove() }, '×'));
    line.read = () => {
      const n = Math.max(1, Math.trunc(Number(qty.value) || 1));
      if (pick.value) return { item: pick.value, qty: n };
      return name.value.trim() ? { name: name.value.trim(), qty: n } : null;
    };
    lines.append(line);
  };
  const result = h('p', { class: 'muted small rest-result', role: 'status' });
  const give = async () => {
    const to = ticks.filter((t) => t.checked).map((t) => Number(t.value));
    if (!to.length) return (result.textContent = 'Tick at least one player.');
    const body = { to: to.length === players.length ? 'everyone' : to, split: split.checked, coins: coins.read(), xp: Math.max(0, Math.trunc(Number(xp.value) || 0)), items: [...lines.children].map((l) => l.read()).filter(Boolean), reason: reason.value.trim() };
    try {
      const res = await state.guarded(() => api('POST', `${base()}/gifts`, body));
      if (!res) return;
      result.textContent = res.given.map((g) => `${g.name}: ${[coinsText(g.coins), g.items.map((i) => (i.qty > 1 ? `${i.qty} × ${i.name}` : i.name)).join(', '), g.xp > 0 && `${g.xp} XP`].filter(Boolean).join(', ')}`).join('. ') + '.';
    } catch (err) {
      result.textContent = `Couldn't do that: ${err.message}`;
    }
  };
  const dialog = dialogShell('Give',
    players.length
      ? h('fieldset', { class: 'rest-who' }, h('legend', {}, 'To'), players.map((p, i) => h('label', {}, ticks[i], ` ${p.name}`)))
      : h('p', { class: 'muted' }, 'There are no players in this campaign yet.'),
    h('label', { class: 'map-check small', title: 'Off: each player gets all of it. On: it is shared out, leftovers to the first ones.' }, split, ' Split it between them (otherwise each gets all of it)'),
    h('h3', {}, 'Coins'), coins.row,
    h('label', { class: 'map-field' }, 'XP', xp),
    h('h3', {}, 'Items'), lines,
    h('button', { type: 'button', class: 'ghost small', onclick: addLine }, '+ Item'),
    h('label', { class: 'map-field' }, 'What for (saved on their sheets)', reason),
    result,
    h('div', { class: 'map-dialog-actions' },
      h('button', { type: 'button', class: 'ghost', onclick: () => dialog.close() }, 'Close'),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'primary', disabled: !players.length, onclick: give }, 'Give')),
  );
}

const coinsText = (coins) => COINS.filter((c) => coins?.[c] > 0).map((c) => `${coins[c]} ${c}`).join(' ');

async function openPlayer() {
  await flush();
  const loaded = await Promise.all([state.guarded(() => api('GET', `${base()}/party`)), state.guarded(() => api('GET', `${base()}/sheet`))]).catch(() => null);
  if (!loaded?.[0] || !loaded[1]) return;
  const [{ players }, { sheet }] = loaded;
  const to = h('select', { 'aria-label': 'Give to' }, players.map((p) => h('option', { value: p.id }, p.name)));
  const coins = coinRow();
  const have = h('p', { class: 'muted small' }, `You have ${coinsText(sheet.coins) || 'no coins'}.`);
  const rows = sheet.inventory.map((g) => {
    const tick = h('input', { type: 'checkbox', 'aria-label': `Give ${g.name}` });
    const qty = h('input', { type: 'number', min: 1, max: g.qty, value: g.qty, 'aria-label': `How many ${g.name}`, hidden: g.qty < 2 });
    const row = h('label', { class: 'give-item' }, tick, ` ${g.name}`, g.qty > 1 ? h('span', { class: 'muted small' }, ` (of ${g.qty})`) : null, qty);
    row.read = () => (tick.checked ? { line: g.id, qty: Math.min(g.qty, Math.max(1, Math.trunc(Number(qty.value) || 1))) } : null);
    return row;
  });
  const reason = h('input', { type: 'text', maxlength: 200, placeholder: 'What for (optional)', 'aria-label': 'What for' });
  const result = h('p', { class: 'muted small rest-result', role: 'status' });
  const give = async () => {
    await flush();
    const body = { to: Number(to.value), coins: coins.read(), items: rows.map((r) => r.read()).filter(Boolean), reason: reason.value.trim() };
    try {
      const res = await state.guarded(() => api('POST', `${base()}/sheet/give`, body));
      if (!res) return;
      dialog.close();
      showToast(`You gave ${res.to} ${res.text}.`);
      await reloadSheet();
    } catch (err) {
      result.textContent = `Couldn't do that: ${err.message}`;
    }
  };
  const dialog = dialogShell('Give to another player',
    players.length ? h('label', { class: 'map-field' }, 'To', to) : h('p', { class: 'muted' }, 'There is nobody else in this campaign to give to.'),
    h('h3', {}, 'Coins'), coins.row, have,
    h('h3', {}, 'From your inventory'),
    rows.length ? h('div', { class: 'give-items' }, rows) : h('p', { class: 'muted small' }, 'Your inventory is empty.'),
    h('label', { class: 'map-field' }, 'What for', reason),
    result,
    h('div', { class: 'map-dialog-actions' },
      h('button', { type: 'button', class: 'ghost', onclick: () => dialog.close() }, 'Close'),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'primary', disabled: !players.length, onclick: give }, 'Give')),
  );
}

export function initGifts() {
  $('#give-open').addEventListener('click', () => (state.isDm ? openDm() : openPlayer()));
}
