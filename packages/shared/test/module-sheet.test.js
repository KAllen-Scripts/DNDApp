/**
 * Campaign modules on the character sheet (SPEC §6.13, docs/spec/modules.md): a module's `sheet` rules add to a
 * character's numbers with sheet_bonus, worked out with the sheet (the page and the server alike).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkModule } from '../src/modules.js';
import { moduleSheetEffects } from '../src/module-sheet.js';
import { computeSheet, normalizeSheet } from '../src/sheet.js';
import { normalizeSettings } from '../src/settings.js';

const rulesOf = (mod) => {
  const { module, problems } = checkModule(mod);
  assert.deepEqual(problems, []);
  return [{ key: module.key, name: module.name, settings: module.settings, rules: module.rules.filter((r) => r.when === 'sheet') }];
};

const FIGHTER = normalizeSheet({ name: 'Thorin', classes: [{ name: 'Fighter', subclass: '', level: 5 }], abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 8 } });
const WIZARD = normalizeSheet({ name: 'Ivy', classes: [{ name: 'Wizard', subclass: '', level: 2 }], abilities: { str: 8, dex: 14, con: 12, int: 16, wis: 10, cha: 8 } });

test('sheet rules: a bonus for one class, by level, shown where it came from; others untouched', () => {
  const rules = rulesOf({
    key: 'veterans', name: 'Veterans',
    settings: { on: { label: 'On', type: 'check', value: true } },
    rules: [
      { when: 'sheet', if: { all: [{ setting: 'on' }, { has: [{ var: 'character.classes' }, 'fighter'] }, { gte: [{ var: 'character.level' }, 5] }] }, do: [{ sheet_bonus: { stat: 'ac', amount: 1, reason: 'Veteran' } }, { sheet_bonus: { stat: 'save.wis', amount: 2 } }] },
      { when: 'sheet', if: { not: { var: 'character.armored' } }, do: [{ sheet_bonus: { stat: 'speed', amount: 5, reason: 'Light on their feet' } }] },
    ],
  });
  const fx = moduleSheetEffects(rules, FIGHTER, [{ key: 'fighter', level: 5 }]);
  assert.deepEqual(fx.map((e) => [e.target, e.value, e.from]), [['ac', 1, 'Veteran'], ['save.wis', 2, 'Veterans'], ['speed', 5, 'Light on their feet']]);

  const settings = normalizeSettings({ sheet_rules: rules });
  const plain = computeSheet(FIGHTER, {}).values;
  const ruled = computeSheet(FIGHTER, settings).values;
  assert.equal(ruled.ac, plain.ac + 1);
  assert.equal(ruled['save.wis'], plain['save.wis'] + 2);
  assert.equal(ruled.speed, plain.speed + 5);
  const wiz = computeSheet(WIZARD, settings).values;
  assert.equal(wiz.ac, computeSheet(WIZARD, {}).values.ac, 'not a fighter');
  assert.equal(wiz.speed, computeSheet(WIZARD, {}).values.speed + 5);
});

test('sheet rules: the hit point maximum, and a broken list does nothing', () => {
  const rules = rulesOf({ key: 'hardy', name: 'Hardy', rules: [{ when: 'sheet', do: [{ sheet_bonus: { stat: 'hp_max', amount: 5 } }] }] });
  assert.equal(computeSheet(FIGHTER, { sheet_rules: rules }).values.hp_max, computeSheet(FIGHTER, {}).values.hp_max + 5);
  assert.deepEqual(moduleSheetEffects([{ key: 'x', rules: [{ when: 'sheet', if: { nope: 1 }, do: [] }] }], FIGHTER, []), []);
  assert.deepEqual(moduleSheetEffects(null, FIGHTER, []), []);
  assert.equal(normalizeSettings({ sheet_rules: 'nope' }).sheet_rules, undefined);
});
