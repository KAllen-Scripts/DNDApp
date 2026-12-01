/** Start and end of turn: reading a spell's turns, timed effects counting down and ending. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spellTurns } from '../src/spell-effects.js';
import { addTimed, countDown, endTimed, turnMoment, untilLeft, timedFor } from '../src/turn-effects.js';

test('spellTurns reads the save again and damage on a turn from the spell text', () => {
  assert.deepEqual(spellTurns('At the end of each of its turns, the target can make another Wisdom saving throw. On a success, the spell ends on the target.'), { repeat: { at: 'end', ability: 'wis' }, ongoing: null });
  assert.deepEqual(spellTurns('On a hit, the target takes 4d4 acid damage immediately and 2d4 acid damage at the end of its next turn.').ongoing, { at: 'end', dice: '2d4', type: 'acid', save: '', once: true });
  assert.deepEqual(spellTurns("At the start of each of the target's turns before the spell ends, the target must succeed on a Wisdom saving throw or take 4d10 psychic damage.").ongoing, { at: 'start', dice: '4d10', type: 'psychic', save: 'wis', once: false });
  // Not a save that ends it (Bestow Curse), not damage on a later turn (Shocking Grasp's reactions).
  assert.equal(spellTurns('While cursed, the target must make a Wisdom saving throw at the start of each of its turns. If it fails, it wastes its action that turn doing nothing.').repeat, null);
  assert.equal(spellTurns("On a hit, the target takes 1d8 lightning damage, and it can't take reactions until the start of its next turn.").ongoing, null);
});

test('timed effects: "until the end of your next turn" skips this turn; conditions stay while something else gives them', () => {
  const m = { tokens: [{ id: 'aaaaaa', conditions: [] }, { id: 'bbbbbb', conditions: [] }], spells: [], timed: [], combat: { round: 1, turn: 'aaaaaa', entries: [{ id: 'aaaaaa' }, { id: 'bbbbbb' }] } };
  assert.equal(untilLeft({ at: 'end', of: 'aaaaaa' }, m.combat), 2);
  assert.equal(untilLeft({ at: 'start', of: 'aaaaaa' }, m.combat), 1);
  assert.equal(untilLeft({ at: 'end', of: 'bbbbbb' }, m.combat), 1);
  addTimed(m, { id: 'eeeee1', name: 'Stun', on: 'bbbbbb', condition: 'stunned', until: { at: 'end', of: 'aaaaaa', left: 2 } });
  addTimed(m, { id: 'eeeee2', name: 'Web', on: 'bbbbbb', condition: 'stunned', until: null, save: { at: 'end', ability: 'str', dc: 12 } });
  assert.deepEqual(countDown(m, 'end', 'aaaaaa'), []);
  assert.equal(countDown(m, 'end', 'aaaaaa')[0].name, 'Stun');
  assert.deepEqual(m.tokens[1].conditions, ['stunned'], 'the other effect still gives it');
  assert.deepEqual(turnMoment(m, 'end', 'bbbbbb').saves.map((s) => s.name), ['Web']);
  endTimed(m, 'eeeee2');
  assert.deepEqual(m.tokens[1].conditions, []);
});

test('timedFor: players get effects on tokens they see, not whose hidden turn times them', () => {
  const list = [{ id: 'x1', on: 'aaaaaa', by: 'hidden', until: { at: 'start', of: 'hidden', left: 1 } }, { id: 'x2', on: 'hidden', by: null, until: null }];
  const got = timedFor(list, { dm: false, visible: new Set(['aaaaaa']), own: new Set() });
  assert.deepEqual(got.map((x) => [x.id, x.by, x.until.of]), [['x1', null, null]]);
});
