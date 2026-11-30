/**
 * Campaign modules on the character sheet (SPEC §6.13): a module's `sheet` rules add to a character's numbers
 * (AC, speed, saves…) with sheet_bonus. They're worked out with the sheet, on the server and on the page alike,
 * from the campaign settings' `sheet_rules` (the enabled modules' sheet rules, which the server puts there), so
 * they can't use fields or scripts. Each bonus joins the sheet's effects, as a magic item's would.
 */
import { runModule } from './modules.js';
import { armorClass } from './gear.js';

/** The character, as a module's sheet rules see it. classes: [{ key, level }] (sheet.js classList). */
export function characterForRules(sheet, classes) {
  const worn = armorClass(sheet.inventory, 0);
  const levels = {};
  for (const c of classes) levels[c.key] = (levels[c.key] ?? 0) + c.level;
  return {
    name: sheet.name || '',
    level: Math.min(20, Math.max(1, classes.reduce((n, c) => n + c.level, 0))),
    classes: Object.keys(levels),
    class_levels: levels,
    race: String(sheet.race ?? '').toLowerCase(),
    conditions: [...(sheet.conditions ?? [])],
    armored: !!worn?.armor,
    shield: !!worn?.shield,
  };
}

/**
 * The effects the campaign's modules add to this sheet: [{ target, value, from }] (targets as SHEET_STATS).
 * rules: settings.sheet_rules ([{ key, name, settings, rules }]); a rule that fails is left out.
 */
export function moduleSheetEffects(rules, sheet, classes) {
  if (!Array.isArray(rules) || !rules.length) return [];
  const character = characterForRules(sheet, classes);
  const out = [];
  for (const m of rules) {
    let run;
    try {
      run = runModule({ key: m.key, name: m.name, settings: m.settings ?? {}, fields: {}, tables: {}, buttons: [], rules: m.rules ?? [] }, 'sheet', {
        facts: { character },
        random: () => 1,
        runScript: () => { throw new Error('no scripts on the sheet'); },
      });
    } catch {
      continue;
    }
    for (const a of run.actions) if (a.kind === 'sheet_bonus' && a.amount) out.push({ target: a.stat, value: a.amount, from: a.reason || m.name, module: m.name });
  }
  return out;
}
