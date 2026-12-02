import test from 'node:test';
import assert from 'node:assert/strict';
import { creatureActions } from '../src/attacks.js';
import {
  fightStartUses, monsterFeatures, multiattackOf, normalizeSpent, refundUses, spendUses, turnStartUses, useCheck, usesLeft,
} from '../src/monster-actions.js';

export const DRAGON = `## Adult Red Dragon
*Huge dragon, chaotic evil*
**Armor Class** 19 (natural armor)
**Hit Points** 256 (19d12 + 133)
**DEX** 10 (+0)
***Legendary Resistance (3/Day).*** If the dragon fails a saving throw, it can choose to succeed instead.
### Actions
***Multiattack.*** The dragon can use its Frightful Presence. It then makes three attacks: one with its bite and two with its claws.
***Bite.*** *Melee Weapon Attack:* +14 to hit, reach 10 ft., one target. *Hit:* 19 (2d10 + 8) piercing damage plus 7 (2d6) fire damage.
***Claw.*** *Melee Weapon Attack:* +14 to hit, reach 5 ft., one target. *Hit:* 15 (2d6 + 8) slashing damage.
***Tail.*** *Melee Weapon Attack:* +14 to hit, reach 15 ft., one target. *Hit:* 17 (2d8 + 8) bludgeoning damage.
***Frightful Presence.*** Each creature of the dragon's choice that is within 120 feet of the dragon and aware of it must succeed on a DC 19 Wisdom saving throw or become frightened for 1 minute.
***Fire Breath (Recharge 5–6).*** The dragon exhales fire in a 60-foot cone. Each creature in that area must make a DC 21 Dexterity saving throw, taking 63 (18d6) fire damage on a failed save, or half as much damage on a successful one.
### Legendary Actions
The dragon can take 3 legendary actions, choosing from the options below. Only one legendary action option can be used at a time and only at the end of another creature's turn. The dragon regains spent legendary actions at the start of its turn.
***Detect.*** The dragon makes a Wisdom (Perception) check.
***Tail Attack.*** The dragon makes a tail attack.
***Wing Attack (Costs 2 Actions).*** The dragon beats its wings. Each creature within 10 feet of the dragon must succeed on a DC 22 Dexterity saving throw or take 15 (2d6 + 8) bludgeoning damage and be knocked prone.
### Lair Actions
On initiative count 20 (losing initiative ties), the dragon takes a lair action to cause one of the following effects; the dragon can't use the same effect two rounds in a row:
- Magma erupts from a point on the ground the dragon can see within 120 feet of it, creating a 20-foot-high, 5-foot-radius geyser.
- A tremor shakes the lair in a 60-foot radius around the dragon.`;

const RAPTOR_2024 = `## Cinder Raptor
Bite. Melee Attack Roll: +6, reach 5 ft. Hit: 8 (1d10 + 3) Piercing damage.
Rend. Melee Attack Roll: +6, reach 5 ft. Hit: 7 (1d8 + 3) Slashing damage.
Multiattack. The raptor makes three Rend attacks.
Teleport (2/Day). Dexterity Saving Throw: DC 14, one creature. Failure: 9 (2d8) Force damage.
Legendary Resistance (2/Day, or 3/Day in Lair).
Legendary Actions
Legendary Action Uses: 2. Immediately after another creature's turn, the raptor can expend a use to take one of the following actions.
Pounce. The raptor makes one Bite attack.`;

test('creatureActions tells Recharge, N/Day and legendary costs apart', () => {
  const acts = creatureActions(DRAGON);
  const breath = acts.find((a) => a.name.startsWith('Fire Breath'));
  assert.deepEqual(breath.recharge, { min: 5 });
  const wing = acts.find((a) => a.name.startsWith('Wing Attack'));
  assert.equal(wing.section, 'legendary');
  assert.equal(wing.legendary_cost, 2);
  assert.equal(acts.find((a) => a.name === 'Bite').section, 'actions');
  assert.equal(creatureActions(RAPTOR_2024).find((a) => a.name.startsWith('Teleport')).per_day, 2);
});

test('multiattackOf: "one with its bite and two with its claws", 2024 "three Rend attacks", "two melee attacks"', () => {
  const acts = creatureActions(DRAGON);
  const m = multiattackOf(DRAGON, acts);
  assert.deepEqual(m.steps.map((s) => [s.name, s.count]), [['Bite', 1], ['Claw', 2]]);
  assert.deepEqual(m.also, ['Frightful Presence']);
  const r = multiattackOf(RAPTOR_2024, creatureActions(RAPTOR_2024));
  assert.deepEqual(r.steps.map((s) => [s.name, s.count]), [['Rend', 3]]);
  const ogre = `Multiattack. The ogre makes two melee attacks.\nClub. Melee Weapon Attack: +6 to hit. Hit: 13 (2d8 + 4) bludgeoning damage.`;
  const g = multiattackOf(ogre, creatureActions(ogre));
  assert.deepEqual([g.steps[0].name, g.steps[0].count, g.guess], ['Club', 2, true]);
  const either = `Multiattack. The scout makes two melee attacks or two ranged attacks.\nShortsword. Melee Weapon Attack: +4 to hit. Hit: 5 (1d6 + 2) piercing damage.\nLongbow. Ranged Weapon Attack: +4 to hit. Hit: 6 (1d8 + 2) piercing damage.`;
  assert.equal(multiattackOf(either, creatureActions(either)).steps[0].name, 'Shortsword');
  assert.equal(multiattackOf('Bite. Melee Weapon Attack: +4 to hit. Hit: 5 (1d6 + 2) piercing damage.', []), null);
});

test('monsterFeatures: legendary actions and their attacks, legendary resistance, lair actions', () => {
  const acts = creatureActions(DRAGON);
  const f = monsterFeatures(DRAGON, acts);
  assert.equal(f.legendary.per_round, 3);
  assert.deepEqual(f.legendary.options.map((o) => [o.name, o.cost]), [['Detect', 1], ['Tail Attack', 1], ['Wing Attack', 2]]);
  assert.equal(f.legendary.options[0].action, null);
  assert.equal(acts.find((a) => a.id === f.legendary.options[1].action).name, 'Tail');
  assert.equal(acts.find((a) => a.id === f.legendary.options[2].action).name, 'Wing Attack (Costs 2 Actions)');
  assert.equal(f.resistance, 3);
  assert.equal(f.lair.options.length, 2);
  const r = monsterFeatures(RAPTOR_2024, creatureActions(RAPTOR_2024));
  assert.equal(r.legendary.per_round, 2);
  assert.equal(r.resistance, 2);
  assert.equal(r.lair, null);
  assert.deepEqual(monsterFeatures('Spellcasting. spell save DC 13. 1st level (4 slots): shield\n3rd level (2 slots): fireball', []).slots, { 1: 4, 3: 2 });
});

test('uses: a Recharge ability is spent, rolls back at the start of its turn; legendary actions cap and reset', () => {
  const acts = creatureActions(DRAGON);
  const f = monsterFeatures(DRAGON, acts);
  const breath = acts.find((a) => a.name.startsWith('Fire Breath'));
  let c = useCheck(breath, null, f);
  assert.equal(c.ok, true);
  let spent = spendUses(null, c.spend);
  assert.deepEqual(spent.recharge, ['fire breath']);
  assert.equal(useCheck(breath, spent, f).ok, false);
  const miss = turnStartUses(spent, acts, () => 4);
  assert.deepEqual(miss.rolls, [{ name: 'fire breath', d6: 4, min: 5, back: false }]);
  assert.equal(useCheck(breath, miss.spent, f).ok, false);
  const back = turnStartUses(miss.spent, acts, () => 5);
  assert.equal(useCheck(breath, back.spent, f).ok, true);
  // Wing Attack costs 2 of 3; then Tail (1) fits, another doesn't.
  const wing = acts.find((a) => a.name.startsWith('Wing'));
  c = useCheck(wing, null, f);
  assert.deepEqual(c.spend, { legendary: 2 });
  spent = spendUses(null, c.spend);
  const tail = acts.find((a) => a.name === 'Tail');
  c = useCheck(tail, spent, f, { legendary: 1 });
  spent = spendUses(spent, c.spend);
  assert.equal(useCheck(tail, spent, f, { legendary: 1 }).ok, false);
  assert.equal(usesLeft(spent, f, acts).legendary.left, 0);
  assert.equal(turnStartUses(spent, acts, () => 1).spent, null);
  assert.equal(refundUses(spent, { legendary: 1 }).legendary, 2);
  assert.equal(fightStartUses(spendUses(null, { recharge: 'fire breath', daily: 'x' })).recharge.length, 0);
  assert.equal(normalizeSpent({ legendary: 0 }), null);
});

test('uses: N/day abilities and a stat block\'s spell slots run out', () => {
  const acts = creatureActions(RAPTOR_2024);
  const f = monsterFeatures(RAPTOR_2024, acts);
  const tp = acts.find((a) => a.name.startsWith('Teleport'));
  let spent = null;
  for (let i = 0; i < 2; i++) spent = spendUses(spent, useCheck(tp, spent, f).spend);
  assert.match(useCheck(tp, spent, f).why, /used up/);
  const fireball = { name: 'Fireball', source: 'spell', level: 3, slot: 3, uses: '3rd level (2 slots)' };
  const slots = { slots: { 3: 2 } };
  spent = spendUses(null, useCheck(fireball, null, slots).spend);
  spent = spendUses(spent, useCheck(fireball, spent, slots).spend);
  assert.match(useCheck(fireball, spent, slots).why, /no 3rd-level spell slots left/);
  assert.equal(useCheck({ ...fireball, uses: '1/day each' }, null, slots).spend.daily, 'spell fireball');
});
