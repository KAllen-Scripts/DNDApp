/**
 * The facts campaign modules read (shared/modules.js FACTS), built from the map, the tokens and the sheets. Each
 * creature carries `key` (whose module fields: "u:<user>" for a player character, "t:<map>:<token>" for any other
 * token), `user_id` (its player) and the numbers a rule can compare.
 */
import { PLAYER_KINDS } from '@dndapp/shared/map.js';
import { classKey, computeSheet } from '@dndapp/shared/sheet.js';
import { tokenGap } from '@dndapp/shared/attacks.js';

export const sideOf = (kind) => (PLAYER_KINDS.includes(kind) ? 'party' : kind === 'enemy' ? 'enemy' : null);
/** A character's classes, as keys ("fighter", "wizard"). */
const classesOf = (sheet) => [...new Set((sheet?.classes ?? []).map((c) => classKey(c.name ?? '')).filter(Boolean))];
const OUT_OF_IT = ['incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious'];

/** A creature's numbers: hit points, how hurt, down. */
function health(hp, max) {
  const ratio = max ? Math.max(0, Math.min(1, hp / max)) : null;
  return { hp, hp_max: max, hp_ratio: ratio, bloodied: ratio != null && ratio <= 0.5, down: hp != null && hp <= 0 };
}

/** A player's character, from their sheet: for rests, rolls and buttons, where there's no token. */
export function characterFacts({ sheets, store }, cid, userId) {
  const got = sheets.get(cid, userId);
  const sheet = got.sheet;
  const values = got.version ? computeSheet(sheet, store.getSettings(cid)).values : {};
  const max = values.hp_max == null ? null : Number(values.hp_max);
  const hp = sheet.hp?.current ?? max;
  const level = (sheet.classes ?? []).reduce((n, c) => n + (Number(c.level) || 0), 0) || null;
  return {
    key: `u:${userId}`, user_id: userId, name: sheet.name || 'A character', kind: 'pc', side: 'party', is_pc: true,
    ...health(hp, max), conditions: [...(sheet.conditions ?? [])], ac: values.ac ?? null, level, classes: classesOf(sheet),
  };
}

/**
 * A token on a map. `sheetOf(token)`: its player's sheet worked out ({ sheet, calc }) or null; `ac`: what the
 * attack route already knows of its AC.
 */
export function tokenFacts(map, token, { sheetOf = () => null, ac = null } = {}) {
  if (!token) return null;
  const s = token.kind === 'pc' ? sheetOf(token) : null;
  let hp = token.hp?.current ?? token.hp?.max ?? null;
  let max = token.hp?.max ?? null;
  let level = null;
  if (s) {
    max = s.calc.values.hp_max == null ? max : Number(s.calc.values.hp_max);
    hp = s.sheet.hp?.current ?? max;
    level = (s.sheet.classes ?? []).reduce((n, c) => n + (Number(c.level) || 0), 0) || null;
  }
  const pcKey = token.kind === 'pc' && token.user_id != null;
  return {
    key: pcKey ? `u:${token.user_id}` : `t:${map.id}:${token.id}`,
    token_id: token.id,
    user_id: token.user_id ?? null,
    name: token.name,
    kind: token.kind,
    side: sideOf(token.kind),
    is_pc: token.kind === 'pc',
    ...health(hp, max),
    conditions: [...(token.conditions ?? [])],
    ac: ac ?? s?.calc.values.ac ?? null,
    level,
    classes: s ? classesOf(s.sheet) : [],
  };
}

/**
 * Is the target flanked: another creature on the attacker's side, able to act, within 5 ft of the target and on
 * its far side (the angle between them, seen from the target, at least 135°: the DMG's line through opposite
 * sides or corners, on any grid). And is any such ally within 5 ft at all (Sneak Attack's "ally near").
 */
export function flanking(map, attacker, target) {
  const side = sideOf(attacker?.kind);
  if (!attacker || !target || !side) return { flanking: false, ally_near: false };
  let near = false;
  let flank = false;
  const ax = attacker.x - target.x;
  const ay = attacker.y - target.y;
  for (const t of map.tokens) {
    if (t.id === attacker.id || t.id === target.id || sideOf(t.kind) !== side || t.hidden) continue;
    if ((t.conditions ?? []).some((c) => OUT_OF_IT.includes(c))) continue;
    if (tokenGap(map, t, target) > 5) continue;
    near = true;
    const bx = t.x - target.x;
    const by = t.y - target.y;
    const cos = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1);
    if (cos <= Math.cos((135 * Math.PI) / 180) + 1e-9) flank = true;
  }
  return { flanking: flank && tokenGap(map, attacker, target) <= 5, ally_near: near };
}

/** sheetOf for tokenFacts: a player character's token's sheet, worked out (or null). */
export const sheetsFor = ({ sheets, store }, cid) => (t) => {
  if (t.kind !== 'pc' || t.user_id == null) return null;
  const { sheet, version } = sheets.get(cid, t.user_id);
  return version ? { sheet, calc: computeSheet(sheet, store.getSettings(cid)) } : null;
};

/** The map, for facts. */
export const mapFacts = (map) => ({ name: map.name, in_combat: !!map.combat, round: map.combat?.round ?? null });

/** A spell as campaign modules see it (spell.cast). level: the slot it used (0 for a cantrip). */
export const spellFacts = (spell, level, from) => ({
  name: spell.name || '',
  level: Number(level ?? spell.level) || 0,
  cantrip: !(Number(spell.level) >= 1),
  school: String((spell.spell_info ?? spell).school ?? '').toLowerCase(),
  concentration: !!(spell.spell_info ?? spell).concentration,
  ritual: !!(spell.spell_info ?? spell).ritual,
  from,
});
