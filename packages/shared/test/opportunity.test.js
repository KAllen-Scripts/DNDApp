import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMap } from '../src/map.js';
import { creatureReach, provokedBy } from '../src/opportunity.js';

/** A 10 × 10 map of 50 px, 5 ft squares, with a fight on Thorin's turn. */
function fight(tokens, extra = {}) {
  return normalizeMap({
    name: 'Yard', image: { file: 'a.png', type: 'image/png', width: 500, height: 500 },
    grid: { size: 50, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' },
    tokens,
    combat: { round: 1, turn: 'aaaaaaaaaaa1', entries: tokens.map((t, i) => ({ id: t.id, init: 20 - i })) },
    ...extra,
  });
}
const thorin = { id: 'aaaaaaaaaaa1', kind: 'pc', name: 'Thorin', x: 125, y: 125 };
const goblin = { id: 'aaaaaaaaaaa2', kind: 'enemy', name: 'Goblin', x: 175, y: 125 };
const lyra = { id: 'aaaaaaaaaaa3', kind: 'pc', name: 'Lyra', x: 75, y: 125 };
const away = (m, to) => [{ x: thorin.x, y: thorin.y }, to];

test('opportunity attacks: leaving an enemy\'s reach asks it; not allies, not with Disengage, its reaction used, or staying close', () => {
  let m = fight([thorin, goblin, lyra]);
  const t = m.tokens[0];
  assert.deepEqual(provokedBy(m, t, away(m, { x: 25, y: 125 })), [goblin.id], 'walks away from the goblin; Lyra is on his side');
  assert.deepEqual(provokedBy(m, t, away(m, { x: 125, y: 175 })), [], 'still next to it (diagonally)');
  assert.deepEqual(provokedBy(m, t, [{ x: 125, y: 125 }, { x: 125, y: 225 }, { x: 225, y: 225 }]), [goblin.id], 'out of reach on the way, even if it ends near');
  // Reach 10 ft: two squares away is still in reach.
  const long = fight([thorin, { ...goblin, stats: { text: '***Glaive.*** *Melee Weapon Attack:* +5 to hit, reach 10 ft., one target.' } }]);
  assert.equal(creatureReach(long.tokens[1].stats.text), 10);
  assert.deepEqual(provokedBy(long, long.tokens[0], away(long, { x: 75, y: 125 })), []);
  assert.deepEqual(provokedBy(long, long.tokens[0], away(long, { x: 25, y: 125 })), [goblin.id]);
  // Disengage, a used reaction, a stunned goblin, an invisible mover: nobody.
  m = fight([thorin, goblin], { timed: [{ id: 'cccccccccccc', name: 'Disengage', on: thorin.id, by: thorin.id, until: { at: 'end', of: thorin.id, left: 1 } }] });
  assert.deepEqual(provokedBy(m, m.tokens[0], away(m, { x: 25, y: 125 })), []);
  m = fight([thorin, goblin]);
  m.combat.entries[1].used = ['reaction'];
  assert.deepEqual(provokedBy(m, m.tokens[0], away(m, { x: 25, y: 125 })), []);
  m = fight([thorin, { ...goblin, conditions: ['stunned'] }]);
  assert.deepEqual(provokedBy(m, m.tokens[0], away(m, { x: 25, y: 125 })), []);
  m = fight([{ ...thorin, conditions: ['invisible'] }, goblin]);
  assert.deepEqual(provokedBy(m, m.tokens[0], away(m, { x: 25, y: 125 })), []);
  // Kept on the fight for this turn only, while the goblin still has its reaction.
  const kept = normalizeMap({ ...m, combat: { ...m.combat, provoked: [{ by: goblin.id, target: thorin.id, at: `1:${thorin.id}` }, { by: goblin.id, target: thorin.id, at: '1:other' }] } });
  assert.deepEqual(kept.combat.provoked, [{ by: goblin.id, target: thorin.id, at: `1:${thorin.id}` }]);
  const used = normalizeMap({ ...kept, combat: { ...kept.combat, entries: kept.combat.entries.map((e) => (e.id === goblin.id ? { ...e, used: ['reaction'] } : e)) } });
  assert.equal(used.combat.provoked, undefined);
});
