/**
 * A campaign module giving a player's character an item or coins (give_item, give_coins), or taking coins back:
 * saved on their sheet with the module's name as the reason, like a merchant's sale. A creature that isn't a
 * player's character gets nothing (its loot is the DM's).
 */
import { COIN_VALUES, formatPrice, payCoins } from '@dndapp/shared/coins.js';
import { giveItem, itemForPlayers } from '../items/store.js';
import { classKey } from '@dndapp/shared/sheet.js';

/** give(cid, userId, action, by): does it; returns { text } said, or { problem }. */
export function createGiving({ sheets, items, store }) {
  return function give(cid, userId, a, by) {
    const { sheet, version } = sheets.get(cid, userId);
    if (!version) return { problem: 'that character has no sheet yet' };
    const who = sheet.name || 'A character';
    if (a.kind === 'give_item') {
      // The DM's own item of that name (its text, stats and actions), else a plain line with the name.
      const own = items?.named(cid, a.item) ?? null;
      const x = own ?? { name: a.item, kind: 'other', text: a.text ?? '' };
      const inventory = giveItem(sheet.inventory, x, a.qty, { classKey: classKey(sheet.classes.find((c) => c.name.trim())?.name), edition: store.getSettings(cid).edition || '2014' });
      sheets.save(cid, userId, { ...sheet, inventory }, { by, reason: `${a.name} gave ${a.qty > 1 ? `${a.qty} × ` : ''}${x.name}` });
      // An unidentified item is said by its guise, as the player sees it.
      const said = own?.unidentified ? itemForPlayers(own).name : x.name;
      return { text: `${who} gets ${a.qty > 1 ? `${a.qty} × ` : ''}${said}` };
    }
    const n = Math.round(Number(a.total) || 0);
    if (!n) return { text: '' };
    if (n > 0) {
      const coins = { ...sheet.coins, [a.coin]: (Number(sheet.coins?.[a.coin]) || 0) + n };
      sheets.save(cid, userId, { ...sheet, coins }, { by, reason: `${a.name} gave ${n} ${a.coin}` });
      return { text: `${who} gets ${n} ${a.coin}` };
    }
    const purse = payCoins(sheet.coins, -n * COIN_VALUES[a.coin]);
    if (!purse) return { problem: `${who} can't pay ${-n} ${a.coin}` };
    sheets.save(cid, userId, { ...sheet, coins: purse }, { by, reason: `${a.name} took ${formatPrice(-n * COIN_VALUES[a.coin])}` });
    return { text: `${who} pays ${-n} ${a.coin}` };
  };
}

