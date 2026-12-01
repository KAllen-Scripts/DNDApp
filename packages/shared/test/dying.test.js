import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DYING, conditionsAtHp, damageCharacter, dyingState, normalizeDying, outOfFight, rollDeathSave } from '../src/dying.js';
import { changeHp } from '../src/conditions.js';
import { emptySheet, normalizeSheet } from '../src/sheet.js';
import { normalizeSettings } from '../src/settings.js';
import { stepTurn } from '../src/map.js';

const sheetWith = (over) => normalizeSheet({ ...emptySheet(), ...over });

test('dying: the campaign switches default on and keep only booleans', () => {
  assert.deepEqual(normalizeDying(), { on: true, massive: true, skip: true });
  assert.deepEqual(normalizeDying({ on: false, massive: 'no', extra: true }), { on: false, massive: true, skip: true });
  assert.deepEqual(normalizeSettings({}).dying, DEFAULT_DYING);
  assert.equal(normalizeSettings({ dying: { skip: false } }).dying.skip, false);
});

test('dying: dropping to 0, damage at 0 is a failed save (a crit, two), three is dead', () => {
  let d = damageCharacter({ current: 5, temp: 2, max: 30 }, 10);
  assert.deepEqual([d.current, d.temp, d.down, d.dead], [0, 0, true, false]);
  d = damageCharacter({ current: 0, max: 30, death_saves: { successes: 1, failures: 0 } }, 4);
  assert.deepEqual([d.failed, d.death_saves], [1, { successes: 1, failures: 1 }]);
  d = damageCharacter({ current: 0, max: 30, death_saves: { failures: 1 } }, 4, { crit: true });
  assert.deepEqual([d.failed, d.death_saves.failures, d.dead], [2, 3, true]);
  // Temporary hit points soak it all: no failed save.
  assert.equal(damageCharacter({ current: 0, temp: 5, max: 30 }, 4).failed, 0);
  // Stable and hit again: dying again, the saves start over.
  assert.deepEqual(damageCharacter({ current: 0, max: 30, death_saves: { successes: 3 } }, 1).death_saves, { successes: 0, failures: 1 });
  // Switched off: hit points only.
  assert.equal(damageCharacter({ current: 0, max: 30 }, 4, { rules: { on: false } }).failed, 0);
});

test('dying: massive damage kills outright (left over after 0, or at 0, at least the maximum)', () => {
  let d = damageCharacter({ current: 10, max: 20 }, 30);
  assert.deepEqual([d.dead, d.massive, d.death_saves.failures], [true, true, 3]);
  assert.equal(damageCharacter({ current: 10, max: 20 }, 29).dead, false);
  assert.equal(damageCharacter({ current: 0, max: 20 }, 20).massive, true);
  assert.equal(damageCharacter({ current: 10, max: 20 }, 30, { rules: { massive: false } }).dead, false);
});

test('dying: a death save roll ticks the pips (1 is two fails, 20 is up with 1 hit point)', () => {
  assert.deepEqual(rollDeathSave({}, 12), { death_saves: { successes: 1, failures: 0 }, result: 'success', regain: 0 });
  assert.equal(rollDeathSave({ successes: 2 }, 15).result, 'stable');
  assert.deepEqual(rollDeathSave({ failures: 1 }, 1).death_saves, { successes: 0, failures: 3 });
  assert.equal(rollDeathSave({ failures: 1 }, 1).result, 'dead');
  assert.equal(rollDeathSave({}, 9).result, 'failure');
  assert.equal(rollDeathSave({}, 9, 10).result, 'success', 'a bonus counts');
  assert.deepEqual(rollDeathSave({ failures: 2 }, 20), { death_saves: { successes: 0, failures: 0 }, result: 'up', regain: 1 });
  assert.deepEqual(['dying', 'stable', 'dead', 'up'], [dyingState(0, {}), dyingState(0, { successes: 3 }), dyingState(0, { failures: 3 }), dyingState(4, {})]);
});

test('dying: unconscious and prone at 0, unconscious off when back up; the sheet\'s Damage and Heal do it', () => {
  assert.deepEqual(conditionsAtHp(['poisoned'], 5, 0), ['poisoned', 'unconscious', 'prone']);
  assert.deepEqual(conditionsAtHp(['unconscious', 'prone'], 0, 3), ['prone']);
  assert.deepEqual(conditionsAtHp([], 5, 0, false), []);
  const s = sheetWith({ hp: { current: 6, temp: null }, concentration: 'Bless' });
  let r = changeHp(s, 30, { kind: 'damage', amount: 8 });
  assert.equal(r.down, true);
  assert.deepEqual(r.sheet.conditions, ['unconscious', 'prone']);
  assert.equal(r.sheet.concentration, '', 'unconscious ends concentration');
  assert.equal(r.concentrationDC, null);
  r = changeHp(r.sheet, 30, { kind: 'damage', amount: 2, crit: true });
  assert.deepEqual([r.failed, r.sheet.death_saves.failures], [2, 2]);
  r = changeHp(r.sheet, 30, { kind: 'heal', amount: 3 });
  assert.deepEqual([r.sheet.hp.current, r.sheet.death_saves.failures, r.sheet.conditions], [3, 0, ['prone']]);
});

test('dying: monsters at 0 drop out of the turn order; player characters stay in it', () => {
  assert.equal(outOfFight({ kind: 'enemy', hp: { current: 0, max: 7 } }), true);
  assert.equal(outOfFight({ kind: 'pc', hp: { current: 0, max: 7 } }), false);
  assert.equal(outOfFight({ kind: 'npc', hp: { current: null, max: null } }), false);
  const combat = { round: 1, turn: 'a', entries: [{ id: 'a', init: 20 }, { id: 'b', init: 15 }, { id: 'c', init: 10 }] };
  assert.deepEqual(stepTurn(combat, 1, (id) => id === 'b'), { round: 1, turn: 'c' });
  assert.deepEqual(stepTurn({ ...combat, turn: 'c' }, 1, (id) => id === 'a'), { round: 2, turn: 'b' });
  assert.deepEqual(stepTurn(combat, 1, () => true), { round: 1, turn: 'b' }, 'everyone down: plain order');
});
