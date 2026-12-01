import { test } from 'node:test';
import assert from 'node:assert/strict';
import { durationMinutes, expireTimers, spellTimer, stampTimers } from '../src/durations.js';
import { emptySheet, normalizeSheet } from '../src/sheet.js';

test('durations: a duration in words in minutes; none for instantaneous, rounds and until dispelled', () => {
  assert.equal(durationMinutes('Concentration, up to 10 minutes'), 10);
  assert.equal(durationMinutes('8 hours'), 480);
  assert.equal(durationMinutes('1 hour'), 60);
  assert.equal(durationMinutes('10 days'), 14400);
  assert.equal(durationMinutes('Instantaneous'), null);
  assert.equal(durationMinutes('1 round'), null);
  assert.equal(durationMinutes('Until dispelled'), null);
});

const fly = { id: 'f', name: 'Fly', level: 3, duration: 'Concentration, up to 10 minutes', concentration: true };
const armor = { id: 'm', name: 'Mage Armor', level: 1, duration: '8 hours', concentration: false };

test('durations: concentration starts a timer from the spell, which the clock ends (and the Fly spell\'s flying with it)', () => {
  const before = { ...emptySheet(), spells: [fly] };
  const after = stampTimers(before, { ...before, concentration: 'Fly', flying: 'fly_spell' }, 600);
  assert.deepEqual(after.timers.map((t) => [t.kind, t.name, t.ends]), [['concentration', 'Fly', 610]]);
  assert.equal(expireTimers(after, 609).ended.length, 0);
  const { sheet, ended } = expireTimers(after, 610);
  assert.deepEqual(ended, ['Fly']);
  assert.equal(sheet.concentration, '');
  assert.equal(sheet.flying, '');
  assert.equal(sheet.timers.length, 0);
  // Ending concentration by hand drops the timer.
  assert.equal(stampTimers(after, { ...after, concentration: '' }, 605).timers.length, 0);
});

test('durations: Mage Armor (no concentration, 8 hours) gets a timer when cast; a short spell gets none', () => {
  const s = spellTimer(emptySheet(), armor, 100);
  assert.deepEqual(s.timers.map((t) => [t.kind, t.name, t.ends]), [['spell', 'Mage Armor', 580]]);
  assert.equal(spellTimer(s, armor, 200).timers.length, 1, 'cast again: one timer, from now');
  assert.equal(spellTimer(emptySheet(), { name: 'Shield', duration: '1 round' }, 100).timers?.length ?? 0, 0);
  assert.deepEqual(expireTimers(s, 580).ended, ['Mage Armor']);
});

test('durations: a Wild Shape form lasts half the druid level in hours; a companion with a time in "until" goes when it runs out', () => {
  const druid = { ...emptySheet(), classes: [{ name: 'Druid', level: 6 }], wild_shape: { forms: [{ id: 'w', name: 'Wolf' }], active: null } };
  const shaped = stampTimers(druid, { ...druid, wild_shape: { ...druid.wild_shape, active: { form: 'w', hp: 11 } } }, 0);
  assert.deepEqual(shaped.timers.map((t) => [t.name, t.ends]), [['Wild Shape (Wolf)', 180]]);
  // Hit points in the form changing don't restart it.
  assert.equal(stampTimers(shaped, { ...shaped, wild_shape: { ...shaped.wild_shape, active: { form: 'w', hp: 4 } } }, 60).timers[0].ends, 180);
  assert.equal(expireTimers(shaped, 180).sheet.wild_shape.active, null);

  const pet = { id: 'c1', name: 'Owl', until: '1 hour', expires: '' };
  const withPet = stampTimers(emptySheet(), { ...emptySheet(), companions: [pet] }, 10);
  assert.equal(withPet.timers[0].ends, 70);
  assert.equal(expireTimers(withPet, 70).sheet.companions.length, 0);
  assert.equal(stampTimers(withPet, { ...withPet, companions: [] }, 20).timers.length, 0, 'dismissed: no timer');
  assert.equal(stampTimers(emptySheet(), { ...emptySheet(), companions: [{ ...pet, until: 'until dawn' }] }, 10).timers.length, 0);
});

test('durations: timers survive normalizeSheet; junk is dropped', () => {
  const s = normalizeSheet({ timers: [{ kind: 'spell', name: 'Mage Armor', ends: 5 }, { kind: 'nope', ends: 1 }, { kind: 'spell', name: 'x' }] });
  assert.equal(s.timers.length, 1);
  assert.equal(s.timers[0].name, 'Mage Armor');
});
