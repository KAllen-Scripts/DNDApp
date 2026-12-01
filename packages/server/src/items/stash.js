/**
 * The party stash: loot the whole party shares (the cart, the bag of
 * holding they pass round). One per campaign: coins and lines like a
 * sheet's inventory, and a log of who put in or took out what. Players move
 * things between their own sheet and the stash (routes/stash.js); the DM
 * adds the DM's items or coins, and takes things away. Everyone in the
 * campaign sees it. Kept like merchants (library.js): the whole stash after
 * each change in the archive's stashes/<id>/changes.jsonl.
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { COINS } from '@dndapp/shared/coins.js';
import { normalizeGear, MAX_INVENTORY } from '@dndapp/shared/gear.js';
import { createLibrary } from '../library.js';

export const MAX_STASH_LOG = 100;

const str = (v, max) => String(v ?? '').slice(0, max);
const whole = (v, max = 1e9) => Math.min(max, Math.max(0, Math.trunc(Number(v) || 0)));

/** Coins { cp, sp, ep, gp, pp }, whole and never below 0. */
export const cleanCoins = (c = {}) => Object.fromEntries(COINS.map((k) => [k, whole(c?.[k])]));

/** A stash read from the database or the archive. Lines are never equipped or attuned while in it. */
export function normalizeStash(x = {}) {
  return {
    id: String(x.id),
    name: str(x.name, 80).trim() || 'Party stash',
    coins: cleanCoins(x.coins),
    inventory: (Array.isArray(x.inventory) ? x.inventory : []).slice(0, MAX_INVENTORY).map((g) => ({ ...normalizeGear(g ?? {}), equipped: 0, attuned: false })),
    // Newest last: { at, user_id, who, did: 'put' | 'took' | 'added' | 'removed', what }.
    log: (Array.isArray(x.log) ? x.log : []).slice(-MAX_STASH_LOG).map((l) => ({
      at: str(l.at, 40), user_id: l.user_id == null ? null : whole(l.user_id), who: str(l.who, 100), did: ['put', 'took', 'added', 'removed'].includes(l.did) ? l.did : 'put', what: str(l.what, 200),
    })),
    created_by: x.created_by ?? null,
    created_at: String(x.created_at ?? ''),
    updated_at: String(x.updated_at ?? x.created_at ?? ''),
    removed: !!x.removed,
  };
}

/** The same thing in a list: the same DM item (or none), name and identified-ness. */
export const sameGear = (a, b) => (a.item_id ?? null) === (b.item_id ?? null) && a.name.trim().toLowerCase() === b.name.trim().toLowerCase() && !!a.unidentified === !!b.unidentified;

/**
 * Move `qty` of `line` into `list`: more of the same line there, else a new line (a new id, not equipped or
 * attuned). Returns the new list.
 */
export function addGear(list, line, qty) {
  const out = (list ?? []).map((g) => ({ ...g }));
  const same = out.find((g) => sameGear(g, line));
  if (same) same.qty += qty;
  else out.push({ ...line, id: crypto.randomBytes(6).toString('hex'), qty, equipped: 0, attuned: false });
  return out;
}

/** Take `qty` off the line `id` (the last one removes it; fewer equipped if need be). Returns the new list. */
export const takeGear = (list, id, qty) => (list ?? []).flatMap((g) => (g.id !== id ? [g] : g.qty > qty ? [{ ...g, qty: g.qty - qty, equipped: Math.min(g.equipped ?? 0, g.qty - qty) }] : []));

export function createStashes({ db, archive, store }) {
  // update { campaign_id, stash }: the live stream tells pages to look again.
  const events = new EventEmitter();
  events.setMaxListeners(0);
  const lib = createLibrary({ db, archive, store, folder: 'stashes', normalize: normalizeStash, noun: 'stash', max: 1, onWrite: (stash, cid) => events.emit('update', { campaign_id: cid, stash }) });

  /** The campaign's stash; an empty one (not saved yet) when nobody has used it. */
  const get = (cid) => lib.list(cid)[0] ?? normalizeStash({ id: '', coins: {}, inventory: [] });

  return {
    events,
    get,
    /**
     * Change the stash: fn(a copy) returns the new one. Saved as the whole stash, with `log` entries added.
     * The first change makes it.
     */
    change(cid, fn, { by, log = [] }) {
      const current = get(cid);
      const next = fn(structuredClone(current));
      const now = new Date().toISOString();
      const entry = { ...next, log: [...current.log, ...log.map((l) => ({ at: now, ...l }))] };
      if (!current.id) return lib.create(cid, entry, { by });
      return lib.write(cid, { ...entry, id: current.id, created_at: current.created_at, updated_at: now });
    },
  };
}
