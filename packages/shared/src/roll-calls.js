/**
 * d20 tests from a character sheet (ability checks, saves, skill checks), and the rolls the DM calls for
 * ("Everyone roll Perception", "Dexterity save, DC 15"). The sheet's own roll buttons and the server's roll
 * for a called roll both use d20Test, so a called roll is exactly what the sheet would have rolled.
 */
import { ABILITY_NAMES, ABILITIES, SKILLS, checkNotation, rollAdvantage, rollDisadvantage } from './sheet.js';
import { d20Plus } from './dice.js';
import { withD20Rule } from './feats.js';

export const CALL_KINDS = ['check', 'save', 'skill'];

/**
 * A d20 plus a value the sheet worked out (`calc` from computeSheet): key names it ("save.dex",
 * "skill.stealth", "mod.str", "initiative"); why: { ability, skill, kind: check | save, initiative }.
 * Returns { notation, label, disadvantage, advantage (why, or ''), test (what campaign modules hear) }.
 * A skill the character is proficient in rolls 1d20min10 with Reliable Talent; 2024 exhaustion takes 2 a
 * level off; a save the character's conditions make fail is noted in the label.
 */
export function d20Test(calc, sheet, key, label, why = {}) {
  const penalty = calc?.conditions?.d20Penalty || 0;
  const value = (Number(calc?.values?.[key]) || 0) + penalty;
  const fails = why.kind === 'save' && calc?.conditions?.failSaves?.abilities.includes(why.ability) ? calc.conditions.failSaves.why : '';
  const notes = [why.skill && calc?.reliable && sheet?.skills?.[why.skill] ? 'Reliable Talent' : '', penalty ? `exhaustion ${penalty}` : '', fails ? `fails automatically: ${fails}` : ''].filter(Boolean);
  return {
    notation: why.skill ? checkNotation(calc, sheet, why.skill, value) : d20Plus(value),
    label: notes.length ? `${label} (${notes.join(', ')})` : label,
    disadvantage: rollDisadvantage(calc, { kind: 'check', ...why }),
    advantage: rollAdvantage(calc, why),
    ...(why.ability && { test: { kind: why.skill ? 'skill' : why.kind === 'save' ? 'save' : 'check', ability: why.ability, ...(why.skill && { skill: why.skill }) } }),
  };
}

/** A called roll's name: "Dexterity save", "Strength check", "Perception". */
export function callLabel({ kind, ability, skill } = {}) {
  if (kind === 'skill') return SKILLS[skill]?.name ?? 'Skill check';
  return `${ABILITY_NAMES[ability] ?? 'Ability'} ${kind === 'save' ? 'save' : 'check'}`;
}

/** Whether a call names a real test: a skill for a skill check, an ability for the others. */
export const validCall = ({ kind, ability, skill } = {}) => CALL_KINDS.includes(kind) && (kind === 'skill' ? !!SKILLS[skill] : ABILITIES.includes(ability));

/** What a character rolls for a call, from their sheet: d20Test with the sheet's d20 rule (a halfling's Luck). */
export function callTest(calc, sheet, call) {
  const skill = call.kind === 'skill' ? call.skill : '';
  const ability = skill ? SKILLS[skill].ability : call.ability;
  const key = skill ? `skill.${skill}` : call.kind === 'save' ? `save.${ability}` : `mod.${ability}`;
  const t = d20Test(calc, sheet, key, callLabel(call), skill ? { ability, skill } : { ability, kind: call.kind });
  return { ...t, notation: withD20Rule(t.notation, calc?.d20) };
}

/**
 * Advantage and disadvantage from every source ({ advantage: [why…], disadvantage: [why…] }, empty
 * whys dropped): any of each cancels out (5e). Returns { mode, note } (note: '' or "advantage: …").
 */
export function combineModes({ advantage = [], disadvantage = [] } = {}) {
  const adv = advantage.filter(Boolean);
  const dis = disadvantage.filter(Boolean);
  if (adv.length && dis.length) return { mode: 'normal', note: `advantage: ${adv.join(', ')}; disadvantage: ${dis.join(', ')}` };
  if (adv.length) return { mode: 'advantage', note: `advantage: ${adv.join(', ')}` };
  if (dis.length) return { mode: 'disadvantage', note: `disadvantage: ${dis.join(', ')}` };
  return { mode: 'normal', note: '' };
}

/** Whether a total makes a DC (null without one). */
export const makesDc = (total, dc) => (dc == null || total == null ? null : total >= dc);
