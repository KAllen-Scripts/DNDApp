import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptySheet, normalizeSheet, computeSheet } from '../src/sheet.js';
import { spellCounts } from '../src/spell-counts.js';

const sheetWith = (over) => normalizeSheet({ ...emptySheet(), ...over });
const sp = (name, level, prepared = false) => ({ name, level, prepared, attack: '' });

test('2014 wizard 5 with Int 18 prepares 9 and knows 4 cantrips; over is flagged', () => {
  const s = sheetWith({ classes: [{ name: 'Wizard', level: 5 }], abilities: { str: 10, dex: 10, con: 10, int: 18, wis: 10, cha: 10 },
    spells: [sp('Fire Bolt', 0), ...Array.from({ length: 10 }, (_, i) => sp(`S${i}`, 1, true)), sp('Unprepared', 2)] });
  const c = spellCounts(s, computeSheet(s));
  assert.deepEqual(c.cantrips, { have: 1, max: 4 });
  assert.deepEqual(c.spells, { kind: 'prepared', have: 10, max: 9 });
  assert.equal(c.over.length, 1);
});

test('2014 sorcerer counts every levelled spell as known; paladin 1 has none', () => {
  const s = sheetWith({ classes: [{ name: 'Sorcerer', level: 3 }], spells: [sp('A', 1), sp('B', 1), sp('C', 2)] });
  const c = spellCounts(s, computeSheet(s));
  assert.deepEqual(c.spells, { kind: 'known', have: 3, max: 4 });
  assert.equal(c.cantrips.max, 4);
  const p = sheetWith({ classes: [{ name: 'Paladin', level: 1 }] });
  assert.equal(spellCounts(p, computeSheet(p)).limits.length, 0);
});

test('2024 rules use the class tables; an Eldritch Knight 3 has 3 spells and 2 cantrips', () => {
  const s = sheetWith({ classes: [{ name: 'Sorcerer', level: 2 }] });
  assert.equal(spellCounts(s, computeSheet(s, { edition: '2024' })).spells.max, 4);
  const ek = sheetWith({ classes: [{ name: 'Fighter', subclass: 'Eldritch Knight', level: 3 }] });
  const c = spellCounts(ek, computeSheet(ek));
  assert.equal(c.spells.max, 3);
  assert.equal(c.cantrips.max, 2);
});
