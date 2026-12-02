import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountOf, normalizeMap, riderOf } from '../src/map.js';

const base = (tokens, combat) => normalizeMap({ name: 'Field', image: { file: 'a.png', type: 'image/png', width: 500, height: 500 }, tokens, combat });

test('mounted combat: one rider a mount, nobody rides a rider; a controlled mount goes on its rider\'s initiative, straight after them', () => {
  const thorin = { id: 'aaaaaaaaaaa1', kind: 'pc', name: 'Thorin', user_id: 2, riding: { on: 'aaaaaaaaaaa2' } };
  const horse = { id: 'aaaaaaaaaaa2', kind: 'npc', name: 'Warhorse', size: 2 };
  const lyra = { id: 'aaaaaaaaaaa3', kind: 'pc', name: 'Lyra', user_id: 3, riding: { on: 'aaaaaaaaaaa2' } };
  let m = base([thorin, horse, lyra]);
  assert.deepEqual(m.tokens[0].riding, { on: horse.id, free: false });
  assert.equal(m.tokens[2].riding, undefined, 'one rider on a mount');
  assert.equal(mountOf(m, m.tokens[0]).name, 'Warhorse');
  assert.equal(riderOf(m, m.tokens[1]).name, 'Thorin');
  assert.equal(base([{ ...thorin, riding: { on: 'bbbbbbbbbbbb' } }]).tokens[0].riding, undefined, 'no such mount');

  const goblin = { id: 'aaaaaaaaaaa4', kind: 'enemy', name: 'Goblin' };
  m = base([thorin, horse, goblin], { round: 1, turn: null, entries: [{ id: horse.id, init: 22, mod: 1 }, { id: goblin.id, init: 15, mod: 2 }, { id: thorin.id, init: 12, mod: 1 }] });
  assert.deepEqual(m.combat.entries.map((e) => [e.id, e.init]), [[goblin.id, 15], [thorin.id, 12], [horse.id, 12]]);
  // An independent mount keeps its own.
  m = base([{ ...thorin, riding: { on: horse.id, free: true } }, horse, goblin], { round: 1, turn: null, entries: [{ id: horse.id, init: 22 }, { id: thorin.id, init: 12 }] });
  assert.deepEqual(m.combat.entries.map((e) => [e.id, e.init]), [[horse.id, 22], [thorin.id, 12]]);
});
