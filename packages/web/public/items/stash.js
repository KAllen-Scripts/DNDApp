/**
 * The party stash: loot the whole party shares. Players open it from their
 * Inventory (Party stash) and move things and coins between their sheet and
 * the stash; the DM opens it from Merchants and adds their items or coins,
 * or takes things away. The server does every move (routes/stash.js); the
 * live stream says when it changed, and an open stash looks again.
 */
import { api, LoggedOut } from '../page/api.js';
import { COINS } from '/shared/coins.js';
import { flush as flushSheet, reloadSheet, state as sheetState } from '../sheet/sheet.js';
import { $, h } from '../page/dom.js';

const state = { campaignId: null, guarded: (fn) => fn(), isDm: false, data: null, message: '', error: false, refresh: null };
const base = () => `/campaigns/${state.campaignId}/stash`;
const coinText = (c) => COINS.filter((k) => c[k]).reverse().map((k) => `${c[k].toLocaleString('en')} ${k}`).join(' ') || 'no coins';

/** Enter a campaign. */
export function loadStash({ campaignId, guarded, isDm }) {
  clearTimeout(state.refresh);
  Object.assign(state, { campaignId, guarded, isDm, data: null, message: '', error: false });
  $('#stash-open-dm')?.toggleAttribute('hidden', !isDm);
}

/** Open the stash dialog. */
export async function openStash() {
  state.message = '';
  try {
    await show();
  } catch (err) {
    if (err instanceof LoggedOut) return state.guarded(() => { throw err; });
    alert(err.message);
  }
}

/** The live stream says the stash changed: look again if it's open. */
export function stashChanged() {
  clearTimeout(state.refresh);
  state.refresh = setTimeout(async () => {
    try {
      if ($('#stash-dialog')?.open) await show();
    } catch { /* the next change tries again */ }
  }, 300);
}

async function show() {
  const data = await state.guarded(() => api('GET', base()));
  if (!data) return;
  state.data = data;
  draw();
}

/** Run a move; show what happened (or why not) and reload the sheet when it changed. */
async function move(path, body, done) {
  try {
    if (!state.isDm) await flushSheet();
    const res = await state.guarded(() => api('POST', `${base()}/${path}`, body));
    if (!res) return;
    state.data = res.stash ?? res;
    Object.assign(state, { message: done, error: false });
    draw();
    if (res.sheet_version) await reloadSheet();
  } catch (err) {
    if (err instanceof LoggedOut) return state.guarded(() => { throw err; });
    Object.assign(state, { message: err.message, error: true });
    draw();
  }
}

const qtyInput = (max, label) => h('input', { type: 'number', min: '1', max: String(max), step: '1', value: '1', class: 'shop-qty', 'aria-label': label });
const howMany = (el, max) => Math.min(max, Math.max(1, Math.round(Number(el.value) || 1)));

/** Coin inputs (pp to cp) and a button that moves them. */
function coinRow(label, button, onMove) {
  const inputs = Object.fromEntries(COINS.map((c) => [c, h('input', { type: 'number', min: '0', step: '1', value: '', placeholder: '0', class: 'shop-qty', 'aria-label': `${label}: ${c}` })]));
  return h('div', { class: 'stash-coins-row' },
    h('span', { class: 'muted small' }, label),
    ...[...COINS].reverse().map((c) => h('label', { class: 'stash-coin' }, inputs[c], ` ${c}`)),
    h('button', { type: 'button', class: 'ghost', onclick: () => {
      const coins = Object.fromEntries(COINS.map((c) => [c, Math.max(0, Math.round(Number(inputs[c].value) || 0))]).filter(([, n]) => n));
      if (Object.keys(coins).length) onMove(coins);
    } }, button));
}

function lineRow(g, button, onMove) {
  const qty = g.qty > 1 ? qtyInput(g.qty, `How many ${g.name}`) : null;
  return h('li', { class: 'shop-item', 'data-line': g.id },
    h('div', { class: 'shop-item-body' },
      h('span', { class: 'shop-item-name' }, g.name),
      h('span', { class: 'muted small' }, [g.qty > 1 ? `${g.qty}` : '', g.unidentified ? 'not identified' : '', g.equipped ? 'equipped' : ''].filter(Boolean).join(' · '))),
    h('span', { class: 'shop-buy' }, qty, h('button', { type: 'button', class: 'ghost', 'aria-label': `${button} ${g.name}`, onclick: () => onMove(qty ? howMany(qty, g.qty) : 1) }, button)));
}

function draw() {
  const dialog = $('#stash-dialog');
  const s = state.data;
  const stash = h('ul', { class: 'shop-list' }, ...s.inventory.map((g) => (state.isDm
    ? lineRow(g, 'Take away', (n) => move('remove', { line: g.id, qty: n }, `Took ${g.name} away.`))
    : lineRow(g, 'Take', (n) => move('take', { line: g.id, qty: n }, `You took ${n > 1 ? `${n} × ` : ''}${g.name}. It's in your Inventory.`)))));
  const mine = state.isDm ? null : sheetState.sheet?.inventory ?? [];
  dialog.replaceChildren(
    h('div', { class: 'map-dialog-inner shop stash' },
      h('h2', {}, s.name),
      h('p', { class: 'shop-purse' }, `Coins: ${coinText(s.coins)}`, h('span', { class: 'muted small' }, ` (worth ${s.worth})`)),
      s.inventory.length ? stash : h('p', { class: 'muted' }, 'Nothing in the stash yet.'),
      state.isDm
        ? coinRow('Take coins away', 'Take away', (coins) => move('remove', { coins }, `Took ${coinText(coins)} away.`))
        : coinRow('Take coins', 'Take', (coins) => move('take', { coins }, `You took ${coinText(coins)}.`)),
      state.isDm ? dmAdd() : h('details', { class: 'shop-sell', open: true },
        h('summary', {}, 'Put in from your Inventory'),
        coinRow('Put coins in', 'Put in', (coins) => move('put', { coins }, `You put ${coinText(coins)} in the stash.`)),
        mine.length ? h('ul', { class: 'shop-list' }, ...mine.map((g) => lineRow(g, 'Put in', (n) => move('put', { line: g.id, qty: n }, `You put ${n > 1 ? `${n} × ` : ''}${g.name} in the stash.`)))) : h('p', { class: 'muted small' }, 'Your inventory is empty.')),
      s.log.length ? h('details', { class: 'stash-log' }, h('summary', {}, 'Who moved what'),
        h('ul', { class: 'sales' }, ...s.log.map((l) => h('li', {}, `${l.who || 'Someone'} ${l.did} ${l.what}`, h('span', { class: 'muted small' }, ` ${new Date(l.at).toLocaleString()}`))))) : null,
      h('p', { class: state.error ? 'error small' : 'muted small', role: 'status' }, state.message),
      h('div', { class: 'map-dialog-actions' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'primary', onclick: () => dialog.close() }, 'Close'))),
  );
  if (!dialog.open) dialog.showModal();
}

/** The DM: add one of their items (unidentified ones go in as their guise) and coins. */
function dmAdd() {
  const pick = h('select', { 'aria-label': 'Item to add' }, new Option('Loading your items…', ''));
  const qty = qtyInput(9999, 'How many to add');
  state.guarded(() => api('GET', `/campaigns/${state.campaignId}/items`)).then((res) => {
    pick.replaceChildren(new Option('Pick one of your items', ''), ...(res?.items ?? []).map((x) => new Option(`${x.name}${x.unidentified ? ' (unidentified)' : ''}`, x.id)));
  }).catch(() => pick.replaceChildren(new Option("Couldn't load your items", '')));
  return h('details', { class: 'shop-sell', open: true },
    h('summary', {}, 'Add loot'),
    h('div', { class: 'stash-coins-row' }, pick, qty, h('button', { type: 'button', class: 'primary', onclick: () => {
      if (!pick.value) return;
      move('add', { item: pick.value, qty: howMany(qty, 9999) }, `Added ${pick.selectedOptions[0].textContent}.`);
    } }, 'Add')),
    coinRow('Add coins', 'Add', (coins) => move('add', { coins }, `Added ${coinText(coins)}.`)));
}
