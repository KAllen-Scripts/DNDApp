/**
 * Grapple and shove on the map (the gaps list, 2026-11-30: "Grapple and shove as map actions (2014 contest / 2024
 * save) giving grappled or prone"). Both PHBs: the target can be at most one size larger than the attacker, and
 * it takes one attack of the Attack action.
 * - 2014: a contest. The attacker's Strength (Athletics) check against the target's Strength (Athletics) or
 *   Dexterity (Acrobatics), the target's choice (the better). The attacker wins only by beating it (a tie keeps
 *   things as they are).
 * - 2024 (Unarmed Strike): the target makes a Strength or Dexterity saving throw (its choice: the better), DC 8 +
 *   the attacker's Strength modifier + proficiency bonus; a paralyzed, stunned, unconscious or petrified target
 *   fails it.
 * On a win: grapple gives Grappled; shove gives Prone, or pushes it 5 feet away.
 */
import { parseRoll, rollDice } from './dice.js';
import { TOKEN_SIZES, abilityModifier, statBlockRolls } from './map.js';
import { challengeValue } from './bestiary.js';
import { saveSituation } from './attacks.js';

export const MANOEUVRES = { grapple: 'Grapple', shove: 'Shove' };

const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);

/** Proficiency bonus by challenge rating (DMG), for a creature: "Proficiency Bonus +3" when its block says it. */
export function creatureProficiency(text, challenge = null) {
  const said = /Proficiency Bonus[*_:\s]*\+\s*(\d)/i.exec(String(text ?? ''));
  if (said) return Number(said[1]);
  const cr = challengeValue(challenge ?? /Challenge[*_:\s]*([\d/]+)/i.exec(String(text ?? ''))?.[1]) ?? 0;
  return Math.min(9, 2 + Math.max(0, Math.floor((Math.max(1, Math.ceil(cr)) - 1) / 4)));
}

/** A creature's numbers for grappling, from its stat block: { athletics, acrobatics, str, dex, pb }. */
export function creatureGrapple(stats) {
  const text = stats?.text ?? '';
  const skills = new Map(statBlockRolls(text).skills.map((s) => [s.name.toLowerCase(), s.mod]));
  const str = abilityModifier(text, 'STR') ?? 0;
  const dex = abilityModifier(text, 'DEX') ?? 0;
  return { athletics: skills.get('athletics') ?? str, acrobatics: skills.get('acrobatics') ?? dex, str, dex, pb: creatureProficiency(text, stats?.challenge) };
}

/** A character's numbers for grappling, from computeSheet's values. */
export function sheetGrapple(values) {
  const n = (k) => Number(values?.[k]) || 0;
  return { athletics: n('skill.athletics'), acrobatics: n('skill.acrobatics'), str: n('mod.str'), dex: n('mod.dex'), pb: n('proficiency_bonus') || 2 };
}

const sizeIndex = (size) => Math.max(0, TOKEN_SIZES.indexOf(Number(size) || 1));

/**
 * Work out a grapple or shove. attacker / target: { name, size, conditions, ...creatureGrapple or sheetGrapple };
 * the target also { saves: { str, dex } } and sheetSave?(ability) (2024). Returns { ok: false, why } when it can't
 * be tried, else { ok: true, success, edition, by: { total, d20, bonus } (2014), save: the card's target save
 * line, condition: 'grappled' | 'prone' | null, push: bool, rolls: [{ label, result }] }.
 */
export function resolveManoeuvre({ kind, push = false, attacker, target, edition = '2014', random }) {
  if (!MANOEUVRES[kind]) return { ok: false, why: 'Grapple or shove?' };
  if (sizeIndex(target.size) > sizeIndex(attacker.size) + 1) return { ok: false, why: `${target.name} is too big for ${attacker.name} to ${kind} (more than one size larger).` };
  const rolls = [];
  const d20 = (bonus, label, mode = 'normal') => {
    const result = rollDice(parseRoll(`1d20${bonus ? signed(bonus) : ''}`), { mode, random });
    rolls.push({ label, result });
    return { total: result.total, d20: result.terms.find((x) => x.sides === 20).dice.map((d) => d.value), bonus };
  };
  const condition = kind === 'grapple' ? 'grappled' : push ? null : 'prone';
  if (edition === '2024') {
    const ability = (target.saves?.dex ?? target.dex ?? 0) > (target.saves?.str ?? target.str ?? 0) ? 'dex' : 'str';
    const bonus = target.saves?.[ability] ?? target[ability] ?? 0;
    const dc = 8 + (attacker.str ?? 0) + (attacker.pb ?? 2);
    const sit = saveSituation(target, ability, { sheetWhy: target.sheetSave?.(ability) ?? '' });
    const r = d20(bonus, `${target.name}: ${ability === 'str' ? 'Strength' : 'Dexterity'} save`, sit.mode);
    const saved = !sit.autoFail && r.total >= dc;
    return {
      ok: true, edition, success: !saved, condition: saved ? null : condition, push: !saved && kind === 'shove' && push, rolls, dc,
      save: { ability, d20: r.d20, bonus, total: r.total, dc, success: saved, auto_fail: sit.autoFail, mode: sit.mode },
    };
  }
  const by = d20(attacker.athletics ?? 0, `${attacker.name}: Athletics (${MANOEUVRES[kind].toLowerCase()})`);
  const skill = (target.acrobatics ?? 0) > (target.athletics ?? 0) ? 'acrobatics' : 'athletics';
  const r = d20(target[skill] ?? 0, `${target.name}: ${skill === 'athletics' ? 'Athletics' : 'Acrobatics'}`);
  // An unconscious, paralyzed, stunned or petrified creature can't resist (it's incapacitated and can't move).
  const helpless = ['paralyzed', 'petrified', 'stunned', 'unconscious'].some((c) => (target.conditions ?? []).includes(c));
  const won = helpless || by.total > r.total;
  return {
    ok: true, edition, success: won, condition: won ? condition : null, push: won && kind === 'shove' && push, rolls, by, dc: by.total,
    save: { ability: skill, d20: r.d20, bonus: r.bonus, total: r.total, dc: by.total, success: !won, auto_fail: helpless, contest: true },
  };
}

/** Where a pushed token ends up: one square (5 ft) straight away from the attacker, in map pixels. */
export function pushedTo(map, attacker, target, square) {
  const dx = target.x - attacker.x;
  const dy = target.y - attacker.y;
  const len = Math.hypot(dx, dy) || 1;
  // On a grid, the push goes along the main direction (diagonals count as one square too).
  const sx = Math.abs(dx) / len > 0.38 ? Math.sign(dx) : 0;
  const sy = Math.abs(dy) / len > 0.38 ? Math.sign(dy) : 0;
  return { x: target.x + sx * square, y: target.y + sy * square };
}
