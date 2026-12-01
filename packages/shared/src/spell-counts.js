/**
 * How many spells a character can have ready: cantrips known, and spells
 * known (2014 bards, sorcerers, warlocks, rangers, Eldritch Knights and Arcane
 * Tricksters) or prepared (2014 clerics, druids, wizards, paladins and
 * artificers; every class under 2024 rules, from its class table). The sheet
 * shows the count against the limit and warns when over; nothing is locked
 * (the DM may allow more, and spells a subclass or race always has prepared
 * don't count, which the sheet can't tell apart).
 */
import { ABILITY_NAMES, abilityMod } from './sheet.js';

// Index = class level (0 unused).
const KNOWN_2014 = {
  bard: [0, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 15, 16, 18, 19, 19, 20, 22, 22, 22],
  sorcerer: [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 13, 13, 14, 14, 15, 15, 15, 15],
  warlock: [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15],
  ranger: [0, 0, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11],
};
// Eldritch Knight and Arcane Trickster (both editions: 2024 calls them prepared).
const THIRD = [0, 0, 0, 3, 4, 4, 4, 5, 6, 6, 7, 8, 8, 9, 10, 10, 11, 11, 11, 12, 13];
const PREPARED_2024 = {
  bard: [0, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22],
  cleric: [0, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22],
  druid: [0, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22],
  sorcerer: [0, 2, 4, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22],
  warlock: [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15],
  wizard: [0, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 18, 19, 21, 22, 23, 24, 25],
  paladin: [0, 2, 3, 4, 5, 6, 6, 7, 7, 9, 9, 10, 10, 11, 11, 12, 12, 14, 14, 15, 15],
  ranger: [0, 2, 3, 4, 5, 6, 6, 7, 7, 9, 9, 10, 10, 11, 11, 12, 12, 14, 14, 15, 15],
};
// Cantrips known: [at 1st, from 4th, from 10th] (the same in both editions).
const CANTRIPS = { bard: [2, 3, 4], cleric: [3, 4, 5], druid: [2, 3, 4], sorcerer: [4, 5, 6], warlock: [2, 3, 4], wizard: [3, 4, 5] };

const at = (table, level) => table[Math.min(20, Math.max(0, level))] ?? 0;

/** One caster class's limits: { key, name, level, kind: 'known'|'prepared', spells, cantrips, why } or null. */
export function classSpellLimit(c, scores, edition = '2014') {
  const L = Math.min(20, Math.max(1, Number(c.level) || 1));
  const key = c.key;
  const name = c.name?.trim() || key;
  const modOf = (a) => abilityMod(scores?.[a] ?? 10);
  let cantrips = 0;
  if (CANTRIPS[key]) cantrips = CANTRIPS[key][L >= 10 ? 2 : L >= 4 ? 1 : 0];
  if (key === 'artificer') cantrips = L >= 14 ? 4 : L >= 10 ? 3 : 2;
  if (c.caster === 'third') {
    if (L < 3) return null;
    cantrips = key === 'rogue' ? (L >= 10 ? 4 : 3) : L >= 10 ? 3 : 2;
    return { key, name, level: L, kind: edition === '2024' ? 'prepared' : 'known', spells: at(THIRD, L), cantrips, why: `${name} ${L}` };
  }
  if (edition === '2024' && PREPARED_2024[key]) {
    return { key, name, level: L, kind: 'prepared', spells: at(PREPARED_2024[key], L), cantrips, why: `${name} ${L}` };
  }
  if (KNOWN_2014[key]) {
    const spells = at(KNOWN_2014[key], L);
    if (!spells && !cantrips) return null;
    return { key, name, level: L, kind: 'known', spells, cantrips, why: `${name} ${L}` };
  }
  const prep = { cleric: ['wis', 1], druid: ['wis', 1], wizard: ['int', 1], paladin: ['cha', 2], artificer: ['int', 2] }[key];
  if (!prep) return null;
  const [ability, div] = prep;
  if (key === 'paladin' && L < 2) return null;
  const lv = Math.floor(L / div);
  const m = modOf(ability);
  const spells = Math.max(1, lv + m);
  const short = ABILITY_NAMES[ability].slice(0, 3);
  return { key, name, level: L, kind: 'prepared', spells, cantrips, why: `${div === 2 ? `half of ${name} ${L}` : `${name} ${L}`} ${m >= 0 ? '+' : '−'} ${short} ${Math.abs(m)}` };
}

/**
 * The sheet's spell counts against its limits.
 * @returns {{ limits: object[], cantrips: { have, max }, spells: { have, max, kind } | null, over: string[] }}
 */
export function spellCounts(sheet, calc, { edition = calc?.edition ?? '2014' } = {}) {
  const byKey = new Map();
  for (const c of calc?.casters ?? []) {
    if (!c.key) continue;
    const prev = byKey.get(c.key);
    byKey.set(c.key, prev ? { ...prev, level: prev.level + c.level } : { ...c });
  }
  const limits = [...byKey.values()].map((c) => classSpellLimit(c, calc?.scores, edition)).filter(Boolean);
  const spells = sheet.spells ?? [];
  const cantripsMax = limits.reduce((n, l) => n + l.cantrips, 0);
  const cantrips = { have: spells.filter((s) => s.name && !s.level).length, max: cantripsMax };
  const kinds = new Set(limits.map((l) => l.kind));
  let counted = null;
  if (limits.length && kinds.size === 1) {
    const kind = [...kinds][0];
    const leveled = spells.filter((s) => s.name && s.level >= 1);
    counted = { kind, have: kind === 'known' ? leveled.length : leveled.filter((s) => s.prepared).length, max: limits.reduce((n, l) => n + l.spells, 0) };
  }
  const over = [];
  if (cantripsMax && cantrips.have > cantripsMax) over.push(`${cantrips.have} cantrips, ${cantripsMax} allowed`);
  if (counted && counted.max && counted.have > counted.max) over.push(`${counted.have} spells ${counted.kind}, ${counted.max} allowed`);
  return { limits, cantrips, spells: counted, over };
}
