/**
 * Giving things: the DM gives items, coins and XP to players (each gets the lot, or it's split across them), and a
 * player hands items or coins to another player. The server changes every sheet in it, saved with a reason the
 * archivist reads ("given by the DM: 120 gp, Longsword (the goblin chief's hoard)"), and the players hear it live.
 *
 * Nothing new is stored: the sheets' own history (archive first) is the record.
 */
import { EventEmitter } from 'node:events';
import { COINS, COIN_VALUES } from '@dndapp/shared/coins.js';
import { addToInventory, normalizeGear } from '@dndapp/shared/gear.js';
import { giveItem, guiseName } from '../items/store.js';
import { classKey } from '@dndapp/shared/sheet.js';
import { BadRequestError } from '../store.js';

/** `total` shared across `n` as evenly as it goes: the leftovers go one each to the first ones. [10, 3] -> [4, 3, 3] */
export function shareOut(total, n) {
  const each = Math.floor(total / n);
  const left = total - each * n;
  return Array.from({ length: n }, (_, i) => each + (i < left ? 1 : 0));
}

// A coin that won't split evenly is changed into the next smaller one (electrum into silver).
const SMALLER = { pp: 'gp', gp: 'sp', ep: 'sp', sp: 'cp' };

/**
 * A pile of coins split across `n` players: each coin evenly, what's left of a coin changed into smaller ones
 * (a platinum piece into 10 gold), and copper left at the end one each to the first ones.
 * @returns one purse { cp, sp, ep, gp, pp } per player
 */
export function splitCoins(coins, n) {
  const pile = Object.fromEntries(COINS.map((c) => [c, Math.max(0, Math.trunc(Number(coins?.[c]) || 0))]));
  const out = Array.from({ length: n }, () => Object.fromEntries(COINS.map((c) => [c, 0])));
  for (const c of ['pp', 'gp', 'ep', 'sp']) {
    const each = Math.floor(pile[c] / n);
    for (const p of out) p[c] += each;
    const left = pile[c] - each * n;
    pile[SMALLER[c]] += (left * COIN_VALUES[c]) / COIN_VALUES[SMALLER[c]];
  }
  shareOut(pile.cp, n).forEach((x, i) => (out[i].cp += x));
  return out;
}

const addCoins = (a, b) => Object.fromEntries(COINS.map((c) => [c, Math.max(0, Math.trunc(Number(a?.[c]) || 0)) + (b?.[c] ?? 0)]));
const anyCoins = (coins) => COINS.some((c) => coins?.[c] > 0);
/** "120 gp 5 sp", the biggest coins first. */
export const coinsText = (coins) => [...COINS].reverse().filter((c) => coins?.[c] > 0).map((c) => `${coins[c].toLocaleString('en')} ${c}`).join(' ');

/** The XP on a sheet as a number ("1,200" -> 1200; words only -> 0). */
export const xpOf = (text) => Number(String(text ?? '').replace(/[^\d]/g, '').slice(0, 12)) || 0;

const itemsText = (list) => list.map((g) => (g.qty > 1 ? `${g.qty} × ${g.name}` : g.name)).join(', ');
const giftText = ({ coins, xp, items }) => [anyCoins(coins) && coinsText(coins), itemsText(items), xp > 0 && `${xp.toLocaleString('en')} XP`].filter(Boolean).join(', ');

export function createGifts({ db, sheets, items, editions }) {
  const events = new EventEmitter();
  events.setMaxListeners(0);

  const players = (cid) =>
    db.prepare("SELECT u.id, u.name, m.character_name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.campaign_id = ? AND m.role = 'player' AND u.revoked_at IS NULL ORDER BY u.id").all(cid);
  const nameOf = (cid, p) => sheets.get(cid, p.id).sheet.name || p.character_name || p.name;
  const keyOf = (sheet) => classKey(sheet.classes?.find((c) => c.name.trim())?.name);

  return {
    events,

    /** The players someone can give to: [{ id, name (their character's) }], the asker left out. */
    party(cid, { userId }) {
      return players(cid).filter((p) => p.id !== userId).map((p) => ({ id: p.id, name: nameOf(cid, p) }));
    },

    /**
     * The DM gives: { to: [user ids], split, coins, xp, items: [{ item (the DM's item's id) | name, text?, qty }],
     * reason }. Without split each player gets all of it; with split the coins, XP and each item's count are shared
     * out across them (leftovers to the first ones). @returns { given: [{ user_id, name, coins, xp, items, version }] }
     */
    async dmGive(cid, { to, split = false, coins = {}, xp = 0, items: lines = [], reason = '', by }) {
      const party = players(cid);
      const chosen = [...new Set(to)].map((id) => party.find((p) => p.id === id));
      if (!chosen.length || chosen.some((p) => !p)) throw new BadRequestError('Pick players in this campaign to give to.');
      const things = lines.map((l) => {
        if (!l.item) return { thing: { name: l.name, text: l.text ?? '' }, qty: l.qty };
        const x = items.get(cid, l.item);
        if (x.finding) throw new BadRequestError(x.finding.status === 'pending' ? 'The AI is still looking for that item.' : "The AI didn't find that item.");
        return { thing: x, qty: l.qty, shown: x.unidentified ? guiseName(x) : x.name };
      });
      if (!anyCoins(coins) && !(xp > 0) && !things.length) throw new BadRequestError('Give something: coins, XP or an item.');
      const n = chosen.length;
      const purses = split ? splitCoins(coins, n) : chosen.map(() => addCoins({}, coins));
      const xps = split ? shareOut(xp, n) : chosen.map(() => xp);
      const counts = things.map((t) => (split ? shareOut(t.qty, n) : chosen.map(() => t.qty)));
      const edition = await editions.of(cid);
      const given = [];
      chosen.forEach((p, i) => {
        const share = { coins: purses[i], xp: xps[i], items: things.map((t, j) => ({ name: t.shown ?? t.thing.name, qty: counts[j][i] })).filter((g) => g.qty > 0) };
        if (!anyCoins(share.coins) && !(share.xp > 0) && !share.items.length) return;
        const { sheet } = sheets.get(cid, p.id);
        let inventory = sheet.inventory;
        things.forEach((t, j) => {
          if (counts[j][i] > 0) inventory = (t.thing.id ? giveItem : addToInventory)(inventory, t.thing, counts[j][i], { classKey: keyOf(sheet), edition });
        });
        const text = giftText(share);
        const next = { ...sheet, coins: addCoins(sheet.coins, share.coins), inventory, ...(share.xp > 0 && { xp: String(xpOf(sheet.xp) + share.xp) }) };
        const saved = sheets.save(cid, p.id, next, { by, reason: `given by the DM: ${text}${reason ? ` (${reason})` : ''}` });
        given.push({ user_id: p.id, name: saved.sheet.name || p.character_name || p.name, ...share, version: saved.version });
        events.emit('gift', { campaign_id: cid, user_id: p.id, from: 'the DM', text, reason });
      });
      return { given };
    },

    /**
     * A player hands things to another player: { to (user id), coins (exactly these coins), items: [{ line (an
     * inventory line's id), qty }], reason }. Both sheets change. @returns { sheet, version, updated_at, number, to, text }
     */
    playerGive(cid, from, { to, coins = {}, items: lines = [], reason = '' }) {
      if (to === from) throw new BadRequestError("You can't give things to yourself.");
      const party = players(cid);
      const giver = party.find((p) => p.id === from);
      const taker = party.find((p) => p.id === to);
      if (!giver || !taker) throw new BadRequestError('Pick another player in this campaign.');
      const mine = sheets.get(cid, from).sheet;
      const purse = addCoins(mine.coins, {});
      for (const c of COINS) {
        if ((coins[c] ?? 0) > purse[c]) throw new BadRequestError(`You only have ${purse[c]} ${c}.`);
        purse[c] -= coins[c] ?? 0;
      }
      // The lines handed over: one entry per line, its count added up if it's named twice.
      const want = new Map();
      for (const l of lines) want.set(l.line, (want.get(l.line) ?? 0) + l.qty);
      const moved = [];
      let inventory = mine.inventory.map((g) => ({ ...g }));
      for (const [id, qty] of want) {
        const g = inventory.find((x) => x.id === id);
        if (!g) throw new BadRequestError("Something you picked isn't in your inventory any more.");
        if (qty > g.qty) throw new BadRequestError(`You only have ${g.qty} × ${g.name}.`);
        moved.push({ line: g, qty });
        inventory = qty >= g.qty ? inventory.filter((x) => x !== g) : inventory.map((x) => (x === g ? { ...x, qty: x.qty - qty, equipped: Math.min(x.equipped, x.qty - qty) } : x));
      }
      const share = { coins: Object.fromEntries(COINS.map((c) => [c, coins[c] ?? 0])), xp: 0, items: moved.map((m) => ({ name: m.line.name, qty: m.qty })) };
      if (!anyCoins(share.coins) && !moved.length) throw new BadRequestError('Pick coins or something from your inventory to give.');
      const text = giftText(share);
      const giverName = mine.name || giver.character_name || giver.name;
      const theirs = sheets.get(cid, to).sheet;
      const takerName = theirs.name || taker.character_name || taker.name;
      // What they get: the same lines (charges used, notes and all), not worn or attuned; joined to a line they already have.
      let got = theirs.inventory.map((g) => ({ ...g }));
      for (const { line, qty } of moved) {
        // The DM's items join only the same item (and identified or not alike); others join a line of the same name.
        const same = got.find((g) => (line.item_id ? g.item_id === line.item_id && !!g.unidentified === !!line.unidentified : !g.item_id && g.name.toLowerCase() === line.name.toLowerCase()));
        if (same) same.qty += qty;
        else got.push(normalizeGear({ ...line, id: undefined, qty, equipped: 0, attuned: false }));
      }
      // Both together (no waiting in between), so the same coins can't be given twice.
      const why = reason ? ` (${reason})` : '';
      const saved = sheets.save(cid, from, { ...mine, coins: purse, inventory }, { by: from, reason: `gave ${takerName} ${text}${why}` });
      sheets.save(cid, to, { ...theirs, coins: addCoins(theirs.coins, share.coins), inventory: got }, { by: from, reason: `given by ${giverName}: ${text}${why}` });
      events.emit('gift', { campaign_id: cid, user_id: to, from: giverName, text, reason });
      return { ...saved, to: takerName, text };
    },
  };
}
