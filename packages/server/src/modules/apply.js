/**
 * Doing what campaign modules said to creatures on a map, outside an attack (an attack does its own, with its
 * card): a condition on or off, hit points (a player character's on their sheet). Used for turn.start and
 * creature.down from a change of hit points by hand.
 */
import { parseRoll, rollDice } from '@dndapp/shared/dice.js';
import crypto from 'node:crypto';

const random = (sides) => crypto.randomInt(1, sides + 1);
const total = (amount) => (typeof amount === 'number' ? amount : rollDice(parseRoll(String(amount)), { mode: 'normal', random }).total);

/**
 * actions: from modules.emit; fx: the facts it ran with (whose `token_id` each creature is). Returns notes in
 * words. Changes to tokens go in one map change; sheets are saved after.
 */
export function applyToMap({ maps, cid, mapId, actions, fx, by }) {
  const notes = [];
  const sheetHp = [];
  const todo = actions.filter((x) => ['add_condition', 'remove_condition', 'change_hp'].includes(x.kind) && fx[x.who]?.token_id);
  if (!todo.length) return notes;
  maps.change(cid, mapId, (m) => {
    for (const x of todo) {
      const token = m.tokens.find((t) => t.id === fx[x.who].token_id);
      if (!token) continue;
      if (x.kind === 'add_condition' && !token.conditions.includes(x.condition)) {
        token.conditions = [...token.conditions, x.condition];
        notes.push(`${x.name}: ${token.name} is ${x.condition}`);
      } else if (x.kind === 'remove_condition' && token.conditions.includes(x.condition)) {
        token.conditions = token.conditions.filter((c) => c !== x.condition);
        notes.push(`${x.name}: ${token.name} is no longer ${x.condition}`);
      } else if (x.kind === 'change_hp') {
        const n = total(x.amount);
        if (n <= 0) continue;
        const who = fx[x.who];
        if (token.kind === 'pc' && token.hp_sheet && token.user_id != null) {
          const now = who.hp ?? 0;
          sheetHp.push({ user_id: token.user_id, current: x.heal ? Math.min(who.hp_max ?? Infinity, Math.max(0, now) + n) : Math.max(0, now - n) });
        } else if (token.hp && (token.hp.current != null || token.hp.max != null)) {
          const now = token.hp.current ?? token.hp.max;
          token.hp = { ...token.hp, current: x.heal ? Math.min(token.hp.max ?? Infinity, Math.max(0, now) + n) : Math.max(0, now - n) };
        } else continue;
        notes.push(`${x.name}: ${token.name} ${x.heal ? 'heals' : 'takes'} ${n}`);
      }
    }
  }, { by, reason: 'a campaign module' });
  for (const s of sheetHp) maps.setSheetHp(cid, s.user_id, s.current, { by });
  return notes;
}

/**
 * The same for a player's character heard from their sheet (no token in the facts): a condition on or off, hit
 * points, saved on the sheet in one change. Returns notes in words.
 */
export function applyToSheet({ sheets, cid, actions, fx, by }) {
  const notes = [];
  const todo = actions.filter((x) => ['add_condition', 'remove_condition', 'change_hp'].includes(x.kind) && fx[x.who]?.user_id != null && !fx[x.who]?.token_id && fx[x.who]?.is_pc);
  for (const userId of new Set(todo.map((x) => fx[x.who].user_id))) {
    const { sheet, version } = sheets.get(cid, userId);
    if (!version) continue;
    const next = structuredClone(sheet);
    for (const x of todo.filter((y) => fx[y.who].user_id === userId)) {
      const who = fx[x.who];
      const conds = next.conditions ?? [];
      if (x.kind === 'add_condition' && !conds.includes(x.condition)) {
        next.conditions = [...conds, x.condition];
        notes.push(`${x.name}: ${who.name} is ${x.condition}`);
      } else if (x.kind === 'remove_condition' && conds.includes(x.condition)) {
        next.conditions = conds.filter((c) => c !== x.condition);
        notes.push(`${x.name}: ${who.name} is no longer ${x.condition}`);
      } else if (x.kind === 'change_hp') {
        const n = total(x.amount);
        if (n <= 0) continue;
        const now = next.hp?.current ?? who.hp ?? 0;
        next.hp = { ...next.hp, current: x.heal ? Math.min(who.hp_max ?? Infinity, Math.max(0, now) + n) : Math.max(0, now - n) };
        notes.push(`${x.name}: ${who.name} ${x.heal ? 'heals' : 'takes'} ${n}`);
      }
    }
    sheets.save(cid, userId, next, { by, reason: 'a campaign module' });
  }
  return notes;
}
