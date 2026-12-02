import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMap } from '../src/map.js';
import { attackSituation } from '../src/attacks.js';
import { feels, normalizeSenses, perceives, sensesFromText, tokenSenses } from '../src/senses.js';
import { sightOf } from '../src/map-sight.js';

test('senses: read from a stat block or set by hand; who perceives an invisible creature; attacks', () => {
  assert.deepEqual(sensesFromText('**Senses** blindsight 30 ft. (blind beyond this radius), tremorsense 60 ft., passive Perception 10'), { blindsight: 30, tremorsense: 60, truesight: 0 });
  assert.deepEqual(tokenSenses({ senses: { blindsight: 10 }, stats: { text: 'Senses truesight 120 ft.' } }), { blindsight: 10, tremorsense: 0, truesight: 120 });
  assert.equal(normalizeSenses({ blindsight: 0 }), null);
  const map = { spells: [], timed: [] };
  const ghost = { id: 'g', conditions: ['invisible'], elevation: 0 };
  assert.equal(perceives(map, { id: 'a' }, ghost, 5).sees, false);
  assert.deepEqual(perceives(map, { id: 'a', senses: { blindsight: 10 } }, ghost, 10), { sees: true, by: 'blindsight' });
  assert.equal(perceives(map, { id: 'a', senses: { blindsight: 10 } }, ghost, 15).sees, false, 'out of range');
  assert.equal(perceives(map, { id: 'a', senses: { tremorsense: 30 } }, { ...ghost, elevation: 10 }, 10).sees, false, 'tremorsense: not in the air');
  assert.equal(feels({ senses: { tremorsense: 30 } }, ghost, 20), true);
  assert.deepEqual(perceives({ spells: [{ name: 'See Invisibility', caster: 'a', affected: [] }] }, { id: 'a' }, ghost, 60), { sees: true, by: 'See Invisibility' });
  assert.equal(perceives({ timed: [{ name: 'See Invisibility', on: 'a' }] }, { id: 'a' }, ghost, 60).sees, true);
  // An invisible target: disadvantage, unless the attacker perceives it.
  const attacker = { name: 'Thorin', conditions: [] };
  assert.equal(attackSituation({ attacker, target: { name: 'Ghost', conditions: ['invisible'] } }).mode, 'disadvantage');
  assert.equal(attackSituation({ attacker, target: { name: 'Ghost', conditions: ['invisible'], perceived: true } }).mode, 'normal');
  assert.equal(attackSituation({ attacker: { name: 'Ghost', conditions: ['invisible'] }, target: { name: 'Bat', conditions: [], sees_attacker: true } }).mode, 'normal');
});

test('senses: in the dark, blindsight sees out to its range like darkvision', () => {
  const map = normalizeMap({
    name: 'Cave', image: { file: 'a.png', type: 'image/png', width: 500, height: 500 },
    grid: { size: 50, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' },
    fog: { enabled: true, sight: true, dark: true },
    tokens: [{ id: 'aaaaaaaaaaa1', kind: 'pc', name: 'Thorin', user_id: 2, x: 250, y: 250, senses: { blindsight: 10 } }],
  });
  assert.deepEqual(map.tokens[0].senses, { blindsight: 10, tremorsense: 0, truesight: 0 });
  const seen = sightOf(map, 2);
  assert.equal(seen.length, 1);
  const xs = seen[0].map(([x]) => x);
  assert.ok(Math.max(...xs) <= 350.5 && Math.max(...xs) >= 349, `reaches 10 ft (100 px): ${Math.max(...xs)}`);
});
