/**
 * A fight on a map: starting one (the DM's Start, or a campaign module's start_fight), initiative modifiers and
 * rolls, and what campaign modules hear of it (fight.started, initiative.rolled, fight.ended).
 */
import crypto from 'node:crypto';
import { dexModifier, initiativeGroup } from '@dndapp/shared/map.js';
import { computeSheet } from '@dndapp/shared/sheet.js';
import { rollAmount } from '@dndapp/shared/modules.js';
import { fightStartUses, monsterFeatures } from '@dndapp/shared/monster-actions.js';
import { mapFacts, sheetsFor, tokenFacts } from '../modules/facts.js';

/** A player character's initiative from their sheet (their own number if they typed one); 0 without a sheet. */
export function sheetInitiative(sheets, cid, userId) {
  const { sheet, version } = sheets.get(cid, userId);
  return version ? (Number(computeSheet(sheet).values.initiative) || 0) : 0;
}

/**
 * A token's initiative modifier: a player character's from their player's sheet (their own number if they typed
 * one), anyone else's Dexterity modifier from their stat block (0 without one).
 */
export function initiativeMod(sheets, cid, token) {
  if (token.kind === 'pc' && token.user_id != null) return sheetInitiative(sheets, cid, token.user_id);
  return dexModifier(token.stats?.text) ?? 0;
}

const d20 = () => crypto.randomInt(1, 21);

/**
 * Roll one fight entry's initiative (in a map being changed); returns { id, name, d20, mod, total, surprised? }.
 * Surprised under 2024 rules: with disadvantage (two d20s, the lower).
 */
export function rollEntry(sheets, cid, m, entry, edition = '2014') {
  const t = m.tokens.find((x) => x.id === entry.id);
  const mod = initiativeMod(sheets, cid, t);
  const worse = entry.surprised && edition === '2024';
  const die = worse ? Math.min(d20(), d20()) : d20();
  Object.assign(entry, { init: die + mod, mod });
  return { id: t.id, name: t.name, d20: die, mod, total: die + mod, ...(worse && { surprised: true }) };
}

/** A fight's facts for modules: its round, whose turn, how many are in it. */
export function combatFacts(map, sheetOf) {
  const turnToken = map.tokens.find((t) => t.id === map.combat?.turn);
  return { round: map.combat?.round ?? null, turn: turnToken ? tokenFacts(map, turnToken, { sheetOf }) : null, count: map.combat?.entries.length ?? 0 };
}

/**
 * Start a fight on a map (in the map being changed): `ids` who's in it (default every token); `surprised` the
 * ones caught by surprise; NPCs and enemies roll straight away. Returns the rolls.
 */
export function beginFight(sheets, cid, m, ids = null, { surprised = [], edition = '2014', grouped = false } = {}) {
  const set = new Set(ids ?? m.tokens.map((t) => t.id));
  m.combat = { round: 1, turn: null, entries: m.tokens.filter((t) => set.has(t.id)).map((t) => ({ id: t.id, init: null, mod: null, ...(surprised.includes(t.id) && { surprised: true }) })), ...(grouped && { grouped: true }) };
  // Monster turns (monster-actions.js): Recharge abilities and legendary actions ready; a stat block with lair
  // actions gives the fight a lair turn on initiative 20.
  const fighting = m.tokens.filter((t) => set.has(t.id));
  for (const t of fighting) if (t.spent) t.spent = fightStartUses(t.spent);
  m.combat.lair = fighting.some((t) => t.kind !== 'pc' && t.stats?.text && !!monsterFeatures(t.stats.text).lair);
  return rollNpcs(sheets, cid, m, m.combat.entries.filter((e) => m.tokens.find((t) => t.id === e.id).kind !== 'pc'), edition);
}

/**
 * Roll these entries (NPCs and enemies, in a map being changed). In a grouped fight (the gaps list, 2026-11-30:
 * "group identical monsters"), creatures of one kind ("Goblin 1".."Goblin 4", the same name less its number) that
 * haven't rolled share one roll, and one already rolled gives its number to the rest. Returns the rolls.
 */
export function rollNpcs(sheets, cid, m, entries, edition = '2014') {
  if (!m.combat?.grouped) return entries.map((e) => rollEntry(sheets, cid, m, e, edition));
  const nameOf = (e) => initiativeGroup(m.tokens.find((t) => t.id === e.id)?.name);
  const rolls = [];
  for (const e of entries) {
    const mate = m.combat.entries.find((x) => x !== e && x.init != null && !x.delayed && m.tokens.find((t) => t.id === x.id)?.kind !== 'pc' && nameOf(x) === nameOf(e));
    if (mate) {
      const t = m.tokens.find((x) => x.id === e.id);
      Object.assign(e, { init: mate.init, mod: mate.mod });
      rolls.push({ id: t.id, name: t.name, d20: null, mod: mate.mod, total: mate.init, group: mate.id });
    } else {
      rolls.push(rollEntry(sheets, cid, m, e, edition));
    }
  }
  return rolls;
}

/**
 * Campaign modules hear a fight's moments. `fight`: { started, ended, rolls: [{ id, d20, mod, total, by }] }.
 * A module's set_initiative goes on the fight. Returns what they said to the table, in words.
 */
export function fightModules({ maps, sheets, store, modules }, cid, mapId, { started = false, ended = null, rolls = [] }, by) {
  if (!modules) return [];
  const notes = [];
  const table = (res) => notes.push(...res.notes.filter((n) => n.to === 'table').map((n) => `${n.name}: ${n.text}`));
  const sheetOf = sheetsFor({ sheets, store }, cid);
  let map = maps.get(cid, mapId);
  if (ended) table(modules.emit(cid, 'fight.ended', { combat: ended, map: mapFacts(map) }, { by }));
  if (started && map.combat) table(modules.emit(cid, 'fight.started', { combat: combatFacts(map, sheetOf), map: mapFacts(map) }, { by }));
  if (rolls.length && map.combat && modules.listens(cid, 'initiative.rolled')) {
    const changes = [];
    for (const r of rolls) {
      const tok = map.tokens.find((t) => t.id === r.id);
      if (!tok) continue;
      const fx = { creature: tokenFacts(map, tok, { sheetOf }), initiative: { d20: r.d20 ?? null, mod: r.mod ?? 0, total: r.total, by: r.by ?? 'roll' }, map: mapFacts(map) };
      const res = modules.emit(cid, 'initiative.rolled', fx, { by });
      table(res);
      changes.push({ actions: res.actions, fx });
    }
    for (const c of changes) notes.push(...applyInitiative({ maps, modules }, cid, mapId, c.actions, c.fx, by));
  }
  return notes;
}

/** A module's set_initiative actions, on the fight (outside one, nothing). Returns notes in words. */
export function applyInitiative({ maps }, cid, mapId, actions, fx, by) {
  const todo = actions.filter((x) => x.kind === 'set_initiative' && fx[x.who]?.token_id);
  if (!todo.length) return [];
  const notes = [];
  const random = (sides) => crypto.randomInt(1, sides + 1);
  maps.change(cid, mapId, (m) => {
    for (const x of todo) {
      const entry = m.combat?.entries.find((e) => e.id === fx[x.who].token_id);
      if (!entry) continue;
      const n = rollAmount(x.amount, random).total;
      entry.init = Math.max(-20, Math.min(99, x.add ? (entry.init ?? 0) + n : n));
      notes.push(`${x.name}: ${fx[x.who].name}'s initiative is ${entry.init}`);
    }
  }, { by, reason: 'a campaign module' });
  return notes;
}

/**
 * A module's start_fight: a fight on this map with every token not hidden, unless one is on. Modules hear it
 * start. Returns notes in words.
 */
export function moduleStartFight(r, cid, mapId, actions, by) {
  const want = actions.find((x) => x.kind === 'start_fight');
  if (!want || r.maps.get(cid, mapId).combat) return [];
  let rolls = [];
  r.maps.change(cid, mapId, (m) => {
    rolls = beginFight(r.sheets, cid, m, m.tokens.filter((t) => !t.hidden).map((t) => t.id)).map((x) => ({ ...x, by: 'roll' }));
  }, { by, reason: 'fight started' });
  return [`${want.name}: a fight starts${want.reason ? ` (${want.reason})` : ''}`, ...fightModules(r, cid, mapId, { started: true, rolls }, by)];
}
