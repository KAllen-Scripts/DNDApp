import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encounterDifficulty, multiplier2014, xpForChallenge } from '../src/encounter.js';

test('encounter XP by challenge as the bestiary writes it', () => {
  assert.equal(xpForChallenge('1/4'), 50);
  assert.equal(xpForChallenge('5 (1,800 XP)'), 1800);
  assert.equal(xpForChallenge(0), 10);
  assert.equal(xpForChallenge(''), null);
});

test('2014: monsters multiplied by their number, the party size shifts it; thresholds add up', () => {
  assert.equal(multiplier2014(1, 4), 1);
  assert.equal(multiplier2014(4, 4), 2);
  assert.equal(multiplier2014(4, 2), 2.5, 'a small party steps up');
  assert.equal(multiplier2014(1, 6), 0.5, 'a big party steps down');
  // Four level 3 characters (thresholds 300/600/900/1600) against 4 goblins: 200 XP × 2 = 400.
  const r = encounterDifficulty({ edition: '2014', levels: [3, 3, 3, 3], monsters: [{ challenge: '1/4', count: 4 }] });
  assert.deepEqual(r.thresholds, { easy: 300, medium: 600, hard: 900, deadly: 1600 });
  assert.equal(r.xp, 200);
  assert.equal(r.adjusted, 400);
  assert.equal(r.rating, 'easy');
  const ogre = encounterDifficulty({ edition: '2014', levels: [3, 3, 3, 3], monsters: [{ challenge: '2', count: 2 }, { challenge: '1/4', count: 2 }] });
  assert.equal(ogre.adjusted, (900 + 100) * 2);
  assert.equal(ogre.rating, 'deadly');
  assert.equal(encounterDifficulty({ levels: [5], monsters: [{ challenge: '1/8' }] }).rating, 'trivial');
  assert.equal(encounterDifficulty({ levels: [5], monsters: [] }).rating, 'none');
  assert.equal(encounterDifficulty({ levels: [5], monsters: [{ challenge: '' , count: 2 }] }).unknown, 2);
});

test('2024: the XP budget per character, no multiplier', () => {
  const r = encounterDifficulty({ edition: '2024', levels: [5, 5, 5, 5], monsters: [{ challenge: '2', count: 4 }] });
  assert.deepEqual(r.thresholds, { low: 2000, moderate: 3000, high: 4400 });
  assert.equal(r.adjusted, 1800);
  assert.equal(r.rating, 'under low');
  assert.equal(encounterDifficulty({ edition: '2024', levels: [5, 5, 5, 5], monsters: [{ challenge: '5', count: 2 }] }).rating, 'moderate');
  assert.equal(encounterDifficulty({ edition: '2024', levels: [1], monsters: [{ challenge: '5' }] }).rating, 'beyond high');
});
