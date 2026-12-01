/**
 * The DM's items: weapons, armour, potions, gear and magic items, kept once
 * (name, kind, rarity, a usual price, weight, a description, the numbers
 * for its kind, a picture and the DM's own notes) and stocked by merchants (merchants.js). Made by hand,
 * looked up (the DM's own items first, then the group's books, then the
 * AI's knowledge: items/find.js), or found online by the AI.
 *
 * Players see an item only through a merchant that sells it, and never the
 * DM's notes. Archived like creatures (library.js).
 */
import { createLibrary, normalizeArt } from '../library.js';
import { addToInventory, normalizeItemStats } from '@dndapp/shared/gear.js';
import { normalizeActions } from '@dndapp/shared/item-actions.js';

export const ITEM_KINDS = ['weapon', 'armor', 'gear', 'tool', 'potion', 'scroll', 'magic', 'other'];
export const RARITIES = ['', 'common', 'uncommon', 'rare', 'very rare', 'legendary', 'artifact'];
export const ITEM_SOURCES = ['dm', 'book', 'ai', 'web'];
export const MAX_ITEMS = 1000;
export const MAX_ITEM_TEXT = 8000;
export const MAX_ITEM_NOTES = 4000;

const str = (v, max) => String(v ?? '').slice(0, max);
const num = (v, { min = 0, max = 1e9 } = {}) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.min(max, Math.max(min, Number(v))));

/** An item read from the database or the archive, with anything unknown dropped. */
export function normalizeItem(x = {}) {
  const price = num(x.price, { max: 1e9 });
  return {
    id: String(x.id),
    name: str(x.name, 80).trim() || 'Item',
    kind: ITEM_KINDS.includes(x.kind) ? x.kind : 'other',
    rarity: RARITIES.includes(x.rarity) ? x.rarity : '',
    attunement: !!x.attunement,
    // The usual price in copper pieces (a merchant sets its own); null if unknown.
    price: price == null ? null : Math.round(price),
    // Pounds; null if unknown.
    weight: num(x.weight, { max: 100_000 }),
    // What it is and does, in Markdown (damage, properties, effects): players see this.
    text: str(x.text, MAX_ITEM_TEXT),
    // The numbers the DM set for its kind (a weapon's damage, armour's AC, what a potion heals…): they go
    // into a buyer's inventory as they are. null: read from the tables and the description instead.
    stats: normalizeItemStats(x.stats, ITEM_KINDS.includes(x.kind) ? x.kind : 'other'),
    // What it lets its owner do (summon, cast, attack, heal: shared/item-actions.js), when the AI worked it out on
    // lookup; null: read from the item's rules by name and its description instead. Carried into a buyer's inventory.
    actions: Array.isArray(x.actions) && x.actions.length ? normalizeActions(x.actions) : null,
    // Its charges as the AI read them on lookup ({ max, recharge, when }), for a buyer's inventory when the description's wording doesn't say.
    uses: x.uses && Number(x.uses.max) > 0 ? { max: Math.min(999, Math.trunc(Number(x.uses.max))), recharge: str(x.uses.recharge, 20), when: str(x.uses.when, 30) } : null,
    // Players get it unidentified: they see `guise` ("Unknown ring"; worked out from its name when empty)
    // until someone identifies it (the Identify button on their inventory line).
    unidentified: !!x.unidentified,
    guise: str(x.guise, 80).trim(),
    // Only the DM sees these.
    notes: str(x.notes, MAX_ITEM_NOTES),
    art: normalizeArt(x.art),
    // Where its description came from: the DM, a book (from: "Player's Handbook, page 150"), the AI's knowledge, or the web.
    source: x.source && ITEM_SOURCES.includes(x.source.kind)
      ? {
          kind: x.source.kind,
          from: str(x.source.from, 200),
          url: /^https?:\/\//.test(x.source.url ?? '') ? str(x.source.url, 1000) : null,
          official: x.source.official == null ? null : !!x.source.official,
          picture: /^https?:\/\//.test(x.source.picture ?? '') ? str(x.source.picture, 1000) : null,
        }
      : null,
    // Being found online: { query, status: 'pending' | 'failed', error? }; null once found.
    finding: x.finding && ['pending', 'failed'].includes(x.finding.status) ? { query: str(x.finding.query, 200), status: x.finding.status, error: x.finding.error ? str(x.finding.error, 500) : null } : null,
    created_by: x.created_by ?? null,
    created_at: String(x.created_at ?? ''),
    updated_at: String(x.updated_at ?? x.created_at ?? ''),
    removed: !!x.removed,
  };
}

/** What an unidentified item says about itself. */
export const UNIDENTIFIED_TEXT = "A magic item nobody has identified yet. Cast *Identify* on it, spend a short rest handling it, or attune to it to learn what it is.";

const GUISES = ['ring', 'amulet', 'necklace', 'cloak', 'boots', 'gloves', 'gauntlets', 'bracers', 'belt', 'helm', 'circlet', 'wand', 'staff', 'rod', 'orb', 'cape', 'robe', 'bag', 'stone', 'figurine', 'horn', 'brooch', 'mantle', 'goggles', 'lantern', 'shield', 'potion', 'scroll', 'oil', 'dust', 'ammunition', 'arrow', 'bolt', 'dagger', 'sword', 'longsword', 'shortsword', 'greatsword', 'scimitar', 'rapier', 'axe', 'battleaxe', 'mace', 'hammer', 'warhammer', 'bow', 'longbow', 'shortbow', 'crossbow', 'spear', 'trident', 'whip', 'armor', 'armour', 'plate', 'mail'];
const KIND_GUISE = { weapon: 'weapon', armor: 'armour', potion: 'potion', scroll: 'scroll', tool: 'tool', gear: 'item', magic: 'item', other: 'item' };

/** What players call an unidentified item: the DM's guise, else "Unknown ring" from its name, else from its kind. */
export function guiseName(x) {
  if (x.guise) return x.guise;
  const words = x.name.toLowerCase().match(/[a-z]+/g) ?? [];
  const thing = words.find((w) => GUISES.includes(w));
  return `Unknown ${thing ?? KIND_GUISE[x.kind] ?? 'item'}`;
}

/** The bits of an item a player sees at a merchant (no notes, no file names); an unidentified one only as its guise. */
export const itemForPlayers = (x) => (x.unidentified
  ? { id: x.id, name: guiseName(x), kind: x.kind, rarity: '', attunement: x.attunement, weight: x.weight, text: UNIDENTIFIED_TEXT, picture: x.art ? x.art.file.replace(/\.[^.]*$/, '') : null, unidentified: true }
  : { id: x.id, name: x.name, kind: x.kind, rarity: x.rarity, attunement: x.attunement, weight: x.weight, text: x.text, picture: x.art ? x.art.file.replace(/\.[^.]*$/, '') : null });

/** An inventory line for `qty` of the DM's item `x`, as it really is (addToInventory's options). */
export const gearLine = (x, qty, opts) => addToInventory([], x, qty, opts)[0];

/**
 * Add the DM's item to an inventory the way a player gets it: as it is, or (unidentified) as its guise with
 * what it does hidden: its weapon or armour numbers stay (it's still a sword), but no magic bonus, effects,
 * actions, charges, healing or rarity, and the description says to identify it. More of one already there
 * (the same item) just counts up.
 */
export function giveItem(inventory, x, qty, opts) {
  if (!x.unidentified || (inventory ?? []).some((g) => g.item_id === x.id)) return addToInventory(inventory, x, qty, opts);
  const real = gearLine(x, qty, opts);
  const hidden = { ...real, name: guiseName(x), text: UNIDENTIFIED_TEXT, rarity: '', magic: 0, effects: [], actions: [], charges: null, heal: '', unidentified: true };
  return [...(inventory ?? []), hidden];
}

/** An unidentified line made whole: the DM's item as it is, keeping the line's id, count and what's equipped or attuned. */
export function identified(line, x, opts) {
  const real = gearLine(x, line.qty, opts);
  return { ...real, id: line.id, qty: line.qty, equipped: line.equipped, attuned: line.attuned, proficient: line.proficient, unidentified: false };
}

export function createItems({ db, archive, store }) {
  const lib = createLibrary({ db, archive, store, folder: 'items', normalize: normalizeItem, noun: 'item', max: MAX_ITEMS });
  return {
    ...lib,

    /** What the DM's page gets: the picture as a key, never its file name. */
    view: ({ art, created_by: _by, removed: _removed, ...x }) => ({ ...x, picture: art ? art.file.replace(/\.[^.]*$/, '') : null }),

    /** One of the DM's own items by name (ignoring case), not being looked for and not `exclude`; null if none. */
    named(cid, name, { exclude = null } = {}) {
      const want = String(name ?? '').trim().toLowerCase();
      return lib.list(cid).find((x) => x.id !== exclude && !x.finding && x.name.toLowerCase() === want && x.text.trim()) ?? null;
    },

    /** Searches cut short by a restart can't finish; say so, so the DM can search again. */
    failInterrupted() {
      for (const { cid, entry } of lib.all()) {
        if (entry.finding?.status !== 'pending') continue;
        lib.write(cid, { ...entry, finding: { ...entry.finding, status: 'failed', error: 'The server restarted while the AI was searching. Search again.' }, updated_at: new Date().toISOString() });
      }
    },
  };
}
