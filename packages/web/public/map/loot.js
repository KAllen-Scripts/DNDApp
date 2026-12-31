/**
 * Loot piles on the map (gaps list, 2026-12-01): the DM puts coins and things on a token (a defeated
 * creature's pockets, a chest); a player whose character stands next to it takes some or all of it,
 * straight into their inventory and purse (the server's loot/take, through the DM's Give).
 */
import { api } from '../page/api.js';
import { $, h } from '../page/dom.js';
import { base, report, state, status } from './state.js';
import { onMap } from './map.js';

const COINS = ['pp', 'gp', 'ep', 'sp', 'cp'];

/** "12 gp, 5 sp · Rusty key, Dagger ×2" */
export function lootText(loot) {
  const coins = COINS.filter((c) => loot.coins[c] > 0).map((c) => `${loot.coins[c]} ${c}`).join(', ');
  const things = loot.items.map((l) => (l.qty > 1 ? `${l.name} ×${l.qty}` : l.name)).join(', ');
  return [coins, things].filter(Boolean).join(' · ');
}

/** What the selection bar shows for a token's loot: the DM's Loot button, a player's look and Take. */
export function lootControls(token) {
  if (state.canEdit) return [h('button', { class: 'ghost', title: 'Put coins and things on it for the players to take (a defeated creature\'s pockets, a chest)', onclick: () => lootDialog(token) }, token.loot ? 'Loot…' : 'Add loot')];
  if (!token.loot) return [];
  return [
    h('span', { class: 'small loot-line', title: 'What it has: walk up to it to take it' }, `Loot: ${lootText(token.loot)}`),
    h('button', { class: 'primary', onclick: () => takeDialog(token) }, 'Take…'),
  ];
}

/** A player picks what to take (all of it by default). */
export function takeDialog(token) {
  const dialog = $('#map-dialog');
  const loot = token.loot;
  const qty = loot.items.map((l) => ({ l, input: h('input', { type: 'number', min: '0', max: String(l.qty), step: '1', value: String(l.qty), class: 'map-num', 'aria-label': `How many ${l.name}` }) }));
  const coins = COINS.filter((c) => loot.coins[c] > 0).map((c) => ({ c, input: h('input', { type: 'number', min: '0', max: String(loot.coins[c]), step: '1', value: String(loot.coins[c]), class: 'map-num', 'aria-label': c }) }));
  const take = async () => {
    const body = {
      items: qty.map(({ l, input }) => ({ id: l.id, qty: Math.min(l.qty, Math.max(0, Math.round(Number(input.value)) || 0)) })).filter((x) => x.qty > 0),
      coins: Object.fromEntries(coins.map(({ c, input }) => [c, Math.min(loot.coins[c], Math.max(0, Math.round(Number(input.value)) || 0))])),
    };
    const res = await state.guarded(() => api('POST', `${base()}/${state.current.id}/tokens/${token.id}/loot/take`, body));
    if (!res) return;
    onMap(res.map);
    status(`Taken from ${token.name}: it's in your inventory.`);
  };
  dialog.replaceChildren(h('form', { method: 'dialog', class: 'map-dialog-inner loot-take', onsubmit: (e) => {
    e.preventDefault();
    take().then(() => dialog.close()).catch(report);
  } },
    h('h2', {}, `Take from ${token.name}`),
    ...qty.map(({ l, input }) => h('label', { class: 'map-check loot-row' }, input, ` × ${l.name}`, l.text ? h('span', { class: 'muted small' }, ` ${l.text}`) : null)),
    coins.length ? h('div', { class: 'loot-row' }, ...coins.map(({ c, input }) => h('label', { class: 'map-check' }, input, ` ${c}`))) : null,
    h('div', { class: 'map-dialog-actions' },
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'ghost', onclick: () => dialog.close() }, 'Cancel'),
      h('button', { class: 'primary' }, 'Take'))));
  dialog.showModal();
}

/** The DM fills or changes a token's loot: coins, and things (typed, or from their items). */
async function lootDialog(token) {
  const dialog = $('#map-dialog');
  const loot = token.loot ?? { coins: {}, items: [] };
  let mine = [];
  try {
    mine = (await api('GET', `/campaigns/${state.campaignId}/items`)).items?.filter((x) => !x.finding) ?? [];
  } catch { /* no items: typed lines only */ }
  const coinInputs = COINS.map((c) => ({ c, input: h('input', { type: 'number', min: '0', step: '1', value: String(loot.coins?.[c] || ''), placeholder: '0', class: 'map-num', 'aria-label': c }) }));
  const rows = h('div', { class: 'loot-lines' });
  const lines = loot.items.map((l) => ({ ...l }));
  const draw = () => rows.replaceChildren(...(lines.length ? lines.map((l, i) => {
    const name = h('input', { value: l.name, maxLength: 120, placeholder: 'What is it?', 'aria-label': 'Name', disabled: !!l.item });
    name.addEventListener('input', () => (l.name = name.value));
    const qty = h('input', { type: 'number', min: '1', max: '999', step: '1', value: String(l.qty), class: 'map-num', 'aria-label': `How many ${l.name}` });
    qty.addEventListener('input', () => (l.qty = Math.max(1, Math.round(Number(qty.value)) || 1)));
    return h('div', { class: 'loot-row' }, qty, ' × ', name, l.item ? h('span', { class: 'muted small' }, ' (your item)') : null,
      h('button', { type: 'button', class: 'ghost small', 'aria-label': `Take out ${l.name || 'this'}`, onclick: () => { lines.splice(i, 1); draw(); } }, '×'));
  }) : [h('p', { class: 'muted small' }, 'Nothing yet: add things below.')]));
  const pick = h('select', { 'aria-label': 'Add one of your items' }, h('option', { value: '' }, mine.length ? 'Add one of your items…' : 'No items of your own yet'), ...mine.map((x) => h('option', { value: String(x.id) }, x.name)));
  pick.addEventListener('change', () => {
    const x = mine.find((i) => String(i.id) === pick.value);
    pick.value = '';
    if (x) lines.push({ item: String(x.id), name: x.name, qty: 1 });
    draw();
  });
  const save = async (empty = false) => {
    const body = empty ? null : {
      coins: Object.fromEntries(coinInputs.map(({ c, input }) => [c, Math.max(0, Math.round(Number(input.value)) || 0)])),
      items: lines.filter((l) => l.item || l.name.trim()).map((l) => ({ ...(l.id && { id: l.id }), ...(l.item ? { item: l.item } : { name: l.name.trim(), text: l.text ?? '' }), qty: l.qty })),
    };
    const res = await state.guarded(() => api('PUT', `${base()}/${state.current.id}/tokens/${token.id}/loot`, body));
    if (res) onMap(res.map);
  };
  draw();
  dialog.replaceChildren(h('form', { method: 'dialog', class: 'map-dialog-inner loot-edit', onsubmit: (e) => {
    e.preventDefault();
    save().then(() => dialog.close()).catch(report);
  } },
    h('h2', {}, `Loot on ${token.name}`),
    h('p', { class: 'muted small' }, 'Players whose character stands next to it can take it, into their inventory.'),
    h('div', { class: 'loot-row' }, ...coinInputs.map(({ c, input }) => h('label', { class: 'map-check' }, input, ` ${c}`))),
    rows,
    h('div', { class: 'loot-row' },
      h('button', { type: 'button', class: 'ghost', onclick: () => { lines.push({ item: null, name: '', qty: 1 }); draw(); rows.querySelector('.loot-row:last-child input:not([type=number])')?.focus(); } }, 'Add a thing'),
      pick),
    h('div', { class: 'map-dialog-actions' },
      token.loot ? h('button', { type: 'button', class: 'ghost danger', onclick: () => save(true).then(() => dialog.close()).catch(report) }, 'Empty it') : null,
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'ghost', onclick: () => dialog.close() }, 'Cancel'),
      h('button', { class: 'primary' }, 'Save'))));
  dialog.showModal();
}
