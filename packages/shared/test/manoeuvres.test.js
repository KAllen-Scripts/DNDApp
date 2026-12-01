import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creatureGrapple, creatureProficiency, pushedTo, resolveManoeuvre, sheetGrapple } from '../src/manoeuvres.js';

/** Dice that roll these numbers in turn. */
const dice = (...n) => () => n.shift();

test('grapple and shove: 2014 contest, 2024 save, size limit, pushes', () => {
  const ogre = creatureGrapple({ text: '| STR | DEX |\n|---|---|\n| 19 (+4) | 8 (-1) |\n**Skills** Athletics +6\n**Challenge** 2 (450 XP)' });
  assert.deepEqual(ogre, { athletics: 6, acrobatics: -1, str: 4, dex: -1, pb: 2 });
  assert.equal(creatureProficiency('Challenge 9 (5,000 XP)'), 4);
  assert.equal(creatureProficiency('**Proficiency Bonus** +3'), 3);
  assert.deepEqual(sheetGrapple({ 'skill.athletics': 5, 'skill.acrobatics': 1, 'mod.str': 3, 'mod.dex': 1, proficiency_bonus: 2 }), { athletics: 5, acrobatics: 1, str: 3, dex: 1, pb: 2 });

  const thorin = { name: 'Thorin', size: 1, conditions: [], athletics: 5, acrobatics: 1, str: 3, dex: 1, pb: 2 };
  const goblin = { name: 'Goblin', size: 1, conditions: [], athletics: -1, acrobatics: 6, str: -1, dex: 2, pb: 2, saves: { str: -1, dex: 2 } };
  // 2014: 12 + 5 = 17 against the goblin's better (Acrobatics) 10 + 6 = 16: grappled.
  let r = resolveManoeuvre({ kind: 'grapple', attacker: thorin, target: goblin, random: dice(12, 10) });
  assert.equal(r.success, true);
  assert.equal(r.condition, 'grappled');
  assert.equal(r.save.ability, 'acrobatics');
  assert.equal(r.save.contest, true);
  // A tie: nothing happens.
  r = resolveManoeuvre({ kind: 'shove', attacker: thorin, target: goblin, random: dice(11, 10) });
  assert.equal(r.success, false);
  assert.equal(r.condition, null);
  // 2024: the goblin's Dex save (+2) against DC 8 + 3 + 2 = 13; 10 + 2 = 12 fails: prone.
  r = resolveManoeuvre({ kind: 'shove', edition: '2024', attacker: thorin, target: goblin, random: dice(10) });
  assert.deepEqual([r.success, r.condition, r.save.ability, r.save.dc], [true, 'prone', 'dex', 13]);
  // Shove to push: no condition, a push.
  r = resolveManoeuvre({ kind: 'shove', push: true, edition: '2024', attacker: thorin, target: goblin, random: dice(1) });
  assert.deepEqual([r.condition, r.push], [null, true]);
  // Unconscious: fails the save.
  r = resolveManoeuvre({ kind: 'grapple', edition: '2024', attacker: thorin, target: { ...goblin, conditions: ['unconscious'] }, random: dice(20) });
  assert.equal(r.success, true);
  // Too big: a Medium dwarf can't grapple a Huge giant.
  r = resolveManoeuvre({ kind: 'grapple', attacker: thorin, target: { ...goblin, name: 'Giant', size: 3 }, random: dice(20, 1) });
  assert.equal(r.ok, false);
  assert.match(r.why, /too big/);

  assert.deepEqual(pushedTo({}, { x: 0, y: 0 }, { x: 70, y: 0 }, 70), { x: 140, y: 0 });
  assert.deepEqual(pushedTo({}, { x: 0, y: 0 }, { x: 70, y: 70 }, 70), { x: 140, y: 140 });
});
