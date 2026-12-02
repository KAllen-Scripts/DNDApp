import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buffRoll, buffedAc, buffsOn, combineModes, protectionAura, sheetInPlay, spellBuff } from '../src/buffs.js';
import { isAuraSpell, resolveAttack, rollToEnd, sheetActions } from '../src/attacks.js';
import { afterTokensMoved, spellAreaOccupants } from '../src/spell-effects.js';
import { computeSheet, emptySheet, normalizeSheet } from '../src/sheet.js';
import { normalizeMap } from '../src/map.js';

/** Dice that come up in order (each call takes the next number). */
const dice = (...values) => {
  const list = [...values];
  return () => {
    if (!list.length) throw new Error('ran out of dice');
    return list.shift();
  };
};

// A 5 ft grid: 50 px squares, 20 × 20.
const board = (tokens, spells = [], templates = [], combat = null) => ({
  grid: { size: 50, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' }, image: { width: 1000, height: 1000 },
  tokens: tokens.map((t) => ({ size: 1, conditions: [], ...t })), spells, templates, combat,
});
const at = (col, row) => ({ x: col * 50 + 25, y: row * 50 + 25 });

test('spells in play change the numbers: Bless and Bane on rolls, Shield of Faith and Haste on AC, Faerie Fire on attacks against', () => {
  const map = board([
    { id: 'a', name: 'Sam', kind: 'pc', ...at(1, 1) },
    { id: 'g', name: 'Goblin', kind: 'enemy', ...at(5, 5) },
  ], [
    { id: 's1', name: 'Bless', affected: [{ id: 'a', conditions: [] }] },
    { id: 's2', name: 'Shield of Faith', affected: [{ id: 'a', conditions: [] }] },
    { id: 's3', name: 'Haste', affected: [{ id: 'a', conditions: [] }] },
    { id: 's4', name: 'Bane', affected: [{ id: 'g', conditions: [] }] },
    { id: 's5', name: 'Faerie Fire', affected: [{ id: 'g', conditions: [] }] },
    // The same spell twice is one d4.
    { id: 's6', name: 'bless', affected: [{ id: 'a', conditions: [] }] },
  ]);
  const sam = buffsOn(map, map.tokens[0]);
  assert.equal(sam.ac, 4);
  assert.equal(buffedAc(14, sam), 18);
  assert.equal(buffRoll(sam, 'attack').add, '+1d4');
  const dex = buffRoll(sam, 'save', 'dex');
  assert.equal(dex.add, '+1d4');
  assert.equal(dex.mode, 'advantage');
  assert.equal(buffRoll(sam, 'save', 'wis').mode, null);
  const gob = buffsOn(map, map.tokens[1]);
  assert.equal(buffRoll(gob, 'attack').add, '-1d4');
  assert.deepEqual(gob.attacked.map((x) => x.mode), ['advantage']);
  // Only the numbers the sheet shows: AC.
  assert.deepEqual(sheetInPlay(sam).effects.map((e) => [e.target, e.value]), [['ac', 2], ['ac', 2]]);
  assert.equal(sheetInPlay(sam).list.length, 3);
  // Edition rules: Barkskin 16 / 17; 2014 Guidance is used up, 2024's isn't; 2024 Resistance isn't a +1d4.
  assert.equal(spellBuff('Barkskin', '2014').ac_min, 16);
  assert.equal(spellBuff('Barkskin', '2024').ac_min, 17);
  assert.equal(spellBuff('Guidance', '2014').once, true);
  assert.equal(spellBuff('Guidance', '2024').once, false);
  assert.equal(spellBuff('Resistance', '2024'), null);
  assert.equal(combineModes('disadvantage', 'advantage'), 'normal');
  // A timed effect from the turn order (Shield, Dodge) works the same way.
  const timedMap = { ...map, spells: [], timed: [{ id: 't1', on: 'a', name: 'Shield' }, { id: 't2', on: 'a', name: 'Dodge' }] };
  const shielded = buffsOn(timedMap, map.tokens[0]);
  assert.equal(shielded.ac, 5);
  assert.deepEqual(shielded.attacked.map((x) => x.mode), ['disadvantage']);
  assert.equal(buffRoll(shielded, 'save', 'dex').mode, 'advantage');
});

test('Aura of Protection: + Cha to friends within 10 ft (30 ft at 18th), not enemies, not when the paladin is out of it', () => {
  assert.equal(protectionAura([{ name: 'Paladin', level: 5 }], 3), null);
  assert.deepEqual(protectionAura([{ name: 'Paladin', level: 6 }], 3), { bonus: 3, radius: 10 });
  assert.deepEqual(protectionAura([{ name: 'Paladin', level: 18 }], -1), { bonus: 1, radius: 30 });
  const map = board([
    { id: 'p', name: 'Pal', kind: 'pc', ...at(1, 1) },
    { id: 'n', name: 'Near', kind: 'pc', ...at(3, 1) }, // 10 ft
    { id: 'f', name: 'Far', kind: 'pc', ...at(4, 1) }, // 15 ft
    { id: 'e', name: 'Orc', kind: 'enemy', ...at(2, 1) },
  ]);
  const auras = [{ id: 'p', name: 'Pal', bonus: 3, radius: 10 }];
  assert.equal(buffRoll(buffsOn(map, map.tokens[1], { auras }), 'save', 'wis').add, '+3');
  assert.equal(buffRoll(buffsOn(map, map.tokens[2], { auras }), 'save', 'wis').add, '');
  assert.equal(buffRoll(buffsOn(map, map.tokens[3], { auras }), 'save', 'wis').add, '');
  // The paladin's own is on their sheet already.
  assert.equal(buffRoll(buffsOn(map, map.tokens[0], { auras }), 'save', 'wis').add, '');
  map.tokens[0].conditions = ['unconscious'];
  assert.equal(buffRoll(buffsOn(map, map.tokens[1], { auras }), 'save', 'wis').add, '');
});

test('resolveAttack adds Bless to the roll to hit, the target\'s buffed AC decides, and a save adds its buff', () => {
  const action = { name: 'Sword', kind: 'attack', bonus: 3, damage: [{ dice: '1d8', type: 'slashing' }] };
  // d20 12 + 3 + d4 4 = 19 against AC 18 (16 + Shield of Faith): a hit.
  const res = resolveAttack({ action, attacker: { name: 'Sam', conditions: [] }, targets: [{ id: 'g', name: 'Goblin', ac: 18, acNote: 'AC 18 with Shield of Faith', conditions: [] }], hitBuff: { add: '+1d4', mode: null, notes: ['Bless +1d4'], once: [] }, random: dice(12, 4, 5) });
  assert.equal(res.targets[0].attack.total, 19);
  assert.equal(res.targets[0].hit, true);
  assert.ok(res.targets[0].notes.includes('Bless +1d4'));
  assert.ok(res.targets[0].notes.includes('AC 18 with Shield of Faith'));
  // Faerie Fire on the target: advantage (two d20s, the higher kept).
  const ff = resolveAttack({ action, attacker: { name: 'Sam', conditions: [] }, targets: [{ id: 'g', name: 'Goblin', ac: 30, conditions: [], attacked: [{ mode: 'advantage', why: 'Goblin is under Faerie Fire' }] }], random: dice(3, 15) });
  assert.equal(ff.targets[0].attack.mode, 'advantage');
  assert.equal(ff.targets[0].attack.natural, 15);
  // A save with Bane's −1d4: 12 + 1 − 3 = 10 against DC 11 fails.
  const save = { name: 'Sacred Flame', kind: 'save', save: 'dex', dc: 11, damage: [{ dice: '1d8', type: 'radiant' }] };
  const s = resolveAttack({ action: save, targets: [{ id: 'g', name: 'Goblin', saves: { dex: 1 }, conditions: [], saveBuff: () => ({ add: '-1d4', mode: null, notes: ['Bane −1d4'], once: [] }) }], random: dice(4, 12, 3) });
  assert.equal(s.targets[0].save.total, 10);
  assert.equal(s.targets[0].save.success, false);
  // Saving again against Hold Person with Haste's advantage on a Dex save… and Bless.
  const again = rollToEnd({ target: { name: 'Sam', conditions: [], saves: { dex: 0 }, saveBuff: () => ({ add: '+1d4', mode: 'advantage', notes: ['Bless +1d4', 'advantage: Haste'], once: [] }) }, ability: 'dex', dc: 14, random: dice(2, 11, 3) });
  assert.equal(again.total, 14);
  assert.equal(again.success, true);
});

test('Spirit Guardians is an aura: it follows its caster, and whoever it newly reaches in a fight is noted on it', () => {
  assert.equal(isAuraSpell({ range: 'Self (15-foot radius)' }), true);
  assert.equal(isAuraSpell({ range: 'Self (15-foot cone)' }), false);
  assert.equal(isAuraSpell({ range: '150 feet' }), false);
  const sheet = normalizeSheet({ ...emptySheet(), classes: [{ name: 'Cleric', level: 5 }], abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 16, cha: 10 },
    spells: [{ name: 'Spirit Guardians', level: 3, range: 'Self (15-foot radius)', concentration: true, duration: 'Concentration, up to 10 minutes', attack: 'save', save: 'wis', damage: '3d8 radiant', description: 'Spirits flit around you to a distance of 15 feet. An affected creature must make a Wisdom saving throw. On a failed save, the creature takes 3d8 radiant damage (or necrotic).' }] });
  const sg = sheetActions(sheet, computeSheet(sheet)).find((x) => x.name === 'Spirit Guardians');
  assert.equal(sg.aura, true);

  const m = normalizeMap({ ...board([
    { id: 'cleric1', name: 'Cleric', kind: 'pc', ...at(5, 5) },
    { id: 'orcone', name: 'Orc', kind: 'enemy', ...at(12, 5) },
    { id: 'friend1', name: 'Friend', kind: 'pc', ...at(11, 5) },
  ], [{ id: 'spirit1', name: 'Spirit Guardians', caster: 'cleric1', template: 'templ1', save: 'wis', dc: 13, affected: [] }],
  [{ id: 'templ1', shape: 'circle', size: 15, ...at(5, 5), spell: 'spirit1', follows: 'cleric1' }], { round: 1, turn: 'cleric1', entries: [{ id: 'cleric1', init: 15 }, { id: 'orcone', init: 10 }] }) });
  assert.equal(m.templates[0].follows, 'cleric1');
  const before = spellAreaOccupants(m);
  assert.deepEqual([...before.get('spirit1')], []);
  // The cleric walks up to the orc: the aura goes with them; the orc is in it now, the friend isn't counted.
  Object.assign(m.tokens[0], at(9, 5));
  const came = afterTokensMoved(m, before);
  assert.deepEqual([m.templates[0].x, m.templates[0].y], [at(9, 5).x, at(9, 5).y]);
  assert.deepEqual(came, [{ spell: 'spirit1', name: 'Spirit Guardians', tokens: ['orcone'] }]);
  assert.deepEqual(m.spells[0].entered, ['orcone']);
  // Out of a fight it still follows, but nobody is noted.
  m.combat = null;
  m.spells[0].entered = undefined;
  Object.assign(m.tokens[0], at(5, 5));
  assert.deepEqual(afterTokensMoved(m, spellAreaOccupants(m)), []);
  assert.equal(m.templates[0].x, at(5, 5).x);
});
