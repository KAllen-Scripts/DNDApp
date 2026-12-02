/**
 * Buffs and auras on a map, for the server (shared/buffs.js does the rules; SPEC §6.6 "Buffs and auras"): the
 * paladins' Aura of Protection read from their sheets, and what's working on a token or on a player's character.
 */
import { buffsOn, protectionAura } from '@dndapp/shared/buffs.js';
import { characterMap } from '@dndapp/shared/map.js';
import { computeSheet } from '@dndapp/shared/sheet.js';

/** The paladins' auras on a map: [{ id, name, bonus, radius }] (their characters' saved sheets). */
export function aurasOn({ sheets, store }, cid, map) {
  const out = [];
  const settings = store.getSettings(cid);
  for (const t of map.tokens) {
    if (t.kind !== 'pc' || t.user_id == null) continue;
    const { sheet, version } = sheets.get(cid, t.user_id);
    if (!version || !(sheet.classes ?? []).some((c) => /paladin/i.test(c?.name ?? ''))) continue;
    const aura = protectionAura(sheet.classes, computeSheet(sheet, settings).values['mod.cha']);
    if (aura) out.push({ id: t.id, name: t.name, ...aura });
  }
  return out;
}

/** What spells in play and auras do to a token on a map (shared/buffs.js buffsOn). */
export const mapBuffs = (r, cid, map, token, edition) => buffsOn(map, token, { auras: aurasOn(r, cid, map), edition });

/**
 * What's working on a player's character now: their token on the map they're on (a character is on one map at
 * a time). { map, token, buffs } or null when they're on no map.
 */
export function characterBuffs(r, cid, userId, edition) {
  const map = characterMap(r.maps.list(cid), userId);
  const token = map?.tokens.find((t) => t.kind === 'pc' && t.user_id === userId);
  if (!token) return null;
  return { map, token, buffs: mapBuffs(r, cid, map, token, edition) };
}
