/**
 * Monster turns (gaps list pick 5): Multiattack in one go, Recharge 5-6, uses a day, legendary actions and
 * Legendary Resistance, lair actions on initiative 20. Dice are scripted; the fake AI.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, createFakeLLM, terrain } from './helpers.js';

const readOut = { readable: true, kind: 'battle', name: 'Cave', description: '', grid: { visible: true, columns: 20, rows: 14 }, scale: { distance: null, unit: null, per: null }, notes: '' };

function scripted() {
  const queue = [];
  const random = (sides) => Math.min(sides, queue.length ? queue.shift() : 10);
  return { random, next: (...n) => queue.push(...n), queue };
}

async function table() {
  const dice = scripted();
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }), random: dice.random });
  const png = await terrain(700, 490, { size: 35 });
  const res = await t.request('POST', `/campaigns/${t.campaign.id}/maps`, { body: { read: true, filename: 'cave.png', data: png.toString('base64') } });
  const id = res.json().id;
  for (let i = 0; t.maps.get(t.campaign.id, id).reading.status === 'pending'; i++) await new Promise((r) => setTimeout(r, 10));
  const base = `/campaigns/${t.campaign.id}/maps/${id}`;
  await t.request('PATCH', base, { body: { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } } });
  const add = async (body) => (await t.request('POST', `${base}/tokens`, { body })).json().token;
  const attack = (body, as) => t.request('POST', `${base}/attack`, { body, as });
  const token = (tid) => t.maps.get(t.campaign.id, id).tokens.find((x) => x.id === tid);
  return { t, dice, base, add, attack, token };
}

const DRAKE = `**Cinder Drake**
**Armor Class** 17
| STR | DEX | CON | INT | WIS | CHA |
|---|---|---|---|---|---|
| 18 (+4) | 10 (+0) | 16 (+3) | 10 (+0) | 12 (+1) | 10 (+0) |
***Legendary Resistance (2/Day).*** If the drake fails a saving throw, it can choose to succeed instead.
### Actions
***Multiattack.*** The drake makes three attacks: one with its bite and two with its claws.
***Bite.*** *Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 9 (1d10 + 4) piercing damage.
***Claw.*** *Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 7 (1d6 + 4) slashing damage.
***Fire Breath (Recharge 5–6).*** The drake exhales fire in a 15-foot cone. Each creature in that area must make a DC 13 Dexterity saving throw, taking 14 (4d6) fire damage on a failed save, or half as much damage on a successful one.
### Legendary Actions
The drake can take 2 legendary actions, choosing from the options below. Only one legendary action option can be used at a time and only at the end of another creature's turn.
***Detect.*** The drake makes a Wisdom (Perception) check.
***Claw Attack.*** The drake makes one claw attack.
### Lair Actions
On initiative count 20 (losing initiative ties), the drake takes a lair action:
- Smoke fills a 20-foot-radius sphere.`;

const OGRE = `**Ogre**
**Armor Class** 11
***Slam.*** *Melee Weapon Attack:* +6 to hit, reach 5 ft., one target. *Hit:* 13 (2d8 + 4) bludgeoning damage.
***Hold (Recharge 6).*** Each creature within 5 feet must make a DC 15 Strength saving throw or be restrained.`;

test('Multiattack in one go: bite then two claws at one target, a card each; it stops when the target drops', async () => {
  const { t, dice, add, attack, base, token } = await table();
  try {
    const drake = await add({ kind: 'enemy', name: 'Drake', x: 52.5, y: 52.5, hp: { current: 60, max: 60 }, stats: { text: DRAKE } });
    const ogre = await add({ kind: 'enemy', name: 'Ogre', x: 87.5, y: 52.5, hp: { current: 50, max: 50 }, stats: { text: OGRE } });
    const acts = (await t.request('GET', `${base}/tokens/${drake.id}/actions?target=${ogre.id}`)).json();
    assert.deepEqual(acts.monster.multiattack.steps.map((s) => [s.name, s.count]), [['Bite', 1], ['Claw', 2]]);
    assert.deepEqual(acts.monster.left.legendary, { left: 2, of: 2 });
    assert.deepEqual(acts.monster.left.resistance, { left: 2, of: 2 });
    // Bite: d20 15 hits AC 11, d10 6 + 4 = 10. Claw: d20 2 + 7 = 9 misses. Claw: 15 hits, d6 3 + 4 = 7.
    dice.next(15, 6, 2, 15, 3);
    const res = await attack({ attacker: drake.id, target: ogre.id, multiattack: true });
    assert.equal(res.statusCode, 200, res.body);
    const { attacks, skipped } = res.json();
    assert.deepEqual(attacks.map((e) => [e.action.name, e.action.label, e.targets[0].hit]), [['Bite', 'Multiattack 1 of 3', true], ['Claw', 'Multiattack 2 of 3', false], ['Claw', 'Multiattack 3 of 3', true]]);
    assert.deepEqual(skipped, []);
    assert.equal(token(ogre.id).hp.current, 33);
    // A target at 0 isn't attacked again: the rest are listed for the DM.
    await t.request('PATCH', `${base}/tokens/${ogre.id}`, { body: { hp: { current: 5, max: 50 } } });
    dice.next(15, 6);
    const again = (await attack({ attacker: drake.id, target: ogre.id, multiattack: true })).json();
    assert.equal(again.attacks.length, 1);
    assert.deepEqual(again.skipped, ['Claw', 'Claw']);
    // A stat block with no Multiattack says so.
    assert.equal((await attack({ attacker: ogre.id, target: drake.id, multiattack: true })).statusCode, 400);
  } finally {
    await t.cleanup();
  }
});

test('Recharge 5-6: used once, refused until a 5 or 6 at the start of its turn; Undo gives it back', async () => {
  const { t, dice, add, attack, base, token } = await table();
  try {
    const drake = await add({ kind: 'enemy', name: 'Drake', x: 52.5, y: 52.5, hp: { current: 60, max: 60 }, stats: { text: DRAKE } });
    const ogre = await add({ kind: 'enemy', name: 'Ogre', x: 87.5, y: 52.5, hp: { current: 50, max: 50 }, stats: { text: OGRE } });
    const breathId = (await t.request('GET', `${base}/tokens/${drake.id}/actions`)).json().actions.find((x) => x.name.startsWith('Fire Breath')).id;
    const first = await attack({ attacker: drake.id, action: breathId, targets: [ogre.id] });
    assert.equal(first.statusCode, 200, first.body);
    assert.deepEqual(token(drake.id).spent.recharge, ['fire breath']);
    const refused = await attack({ attacker: drake.id, action: breathId, targets: [ogre.id] });
    assert.equal(refused.statusCode, 400);
    assert.match(refused.json().error ?? refused.body, /hasn't recharged/);
    const acts = (await t.request('GET', `${base}/tokens/${drake.id}/actions`)).json();
    assert.match(acts.actions.find((x) => x.id === breathId).blocked, /hasn't recharged/);
    // Undo the breath: ready again.
    await t.request('POST', `${base}/attacks/${first.json().attack.id}`, { body: { do: 'undo' } });
    assert.equal(token(drake.id).spent, null);
    await attack({ attacker: drake.id, action: breathId, targets: [ogre.id] });

    // A fight: the drake's turn rolls the d6 (a 4: not yet; then a 6: back).
    const fight = (body) => t.request('POST', `${base}/combat`, { body });
    const started = (await fight({ action: 'start' })).json();
    assert.equal(started.map.combat.lair, true, 'its stat block has lair actions');
    assert.equal(token(drake.id).spent, null, 'a fight starts with Recharge abilities ready');
    await attack({ attacker: drake.id, action: breathId, targets: [ogre.id] });
    await fight({ action: 'set', id: drake.id, init: 15 });
    await fight({ action: 'set', id: ogre.id, init: 22 });
    // Order: Ogre 22, the lair on 20, Drake 15.
    let turn = (await fight({ action: 'next' })).json();
    assert.equal(turn.map.combat.turn, ogre.id);
    turn = (await fight({ action: 'next' })).json();
    assert.equal(turn.map.combat.turn, 'lair');
    dice.next(4);
    turn = (await fight({ action: 'next' })).json();
    assert.equal(turn.map.combat.turn, drake.id);
    assert.deepEqual(turn.recharge, [{ name: 'fire breath', d6: 4, min: 5, back: false, token: 'Drake' }]);
    assert.deepEqual(token(drake.id).spent.recharge, ['fire breath']);
    await fight({ action: 'next' });
    await fight({ action: 'next' });
    dice.next(6);
    turn = (await fight({ action: 'next' })).json();
    assert.equal(turn.recharge[0].back, true);
    assert.equal(token(drake.id).spent?.recharge.length ?? 0, 0);
    // The DM turns the lair off: its turn goes.
    assert.equal((await fight({ action: 'lair', on: false })).json().map.combat.lair, false);
  } finally {
    await t.cleanup();
  }
});

test('legendary actions: an option that attacks spends its cost; one with no roll by hand; they come back on its turn', async () => {
  const { t, dice, add, attack, base, token } = await table();
  try {
    const drake = await add({ kind: 'enemy', name: 'Drake', x: 52.5, y: 52.5, hp: { current: 60, max: 60 }, stats: { text: DRAKE } });
    const ogre = await add({ kind: 'enemy', name: 'Ogre', x: 87.5, y: 52.5, hp: { current: 50, max: 50 }, stats: { text: OGRE } });
    const acts = (await t.request('GET', `${base}/tokens/${drake.id}/actions`)).json();
    const options = acts.monster.legendary.options;
    assert.deepEqual(options.map((o) => o.name), ['Detect', 'Claw Attack']);
    const claw = options[1];
    dice.next(15, 3);
    const res = await attack({ attacker: drake.id, action: claw.action, target: ogre.id, legendary: 1 });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().attack.action.label, 'legendary action');
    assert.equal(token(drake.id).spent.legendary, 1);
    // Detect: nothing to roll, spent by hand. Then none left.
    assert.equal((await t.request('POST', `${base}/tokens/${drake.id}/uses`, { body: { do: 'legendary', cost: 1 } })).statusCode, 200);
    assert.equal(token(drake.id).spent.legendary, 2);
    assert.equal((await attack({ attacker: drake.id, action: claw.action, target: ogre.id, legendary: 1 })).statusCode, 400);
    // Players can't.
    assert.equal((await t.request('POST', `${base}/tokens/${drake.id}/uses`, { body: { do: 'legendary' }, as: t.sam.token })).statusCode, 403);
    // Its turn: back to 2.
    const fight = (body) => t.request('POST', `${base}/combat`, { body });
    await fight({ action: 'start' });
    await fight({ action: 'set', id: drake.id, init: 25 });
    await fight({ action: 'set', id: ogre.id, init: 5 });
    await t.request('POST', `${base}/tokens/${drake.id}/uses`, { body: { do: 'legendary', cost: 2 } });
    await fight({ action: 'next' });
    assert.equal(token(drake.id).spent?.legendary ?? 0, 0);
  } finally {
    await t.cleanup();
  }
});

test('Legendary Resistance: a failed save becomes a success on the DM\'s card (damage halved, a use spent); Undo gives it back; players never see what it has left', async () => {
  const { t, dice, add, attack, base, token } = await table();
  try {
    const drake = await add({ kind: 'enemy', name: 'Drake', x: 52.5, y: 52.5, hp: { current: 60, max: 60 }, stats: { text: DRAKE } });
    const ogre = await add({ kind: 'enemy', name: 'Ogre', x: 87.5, y: 52.5, hp: { current: 50, max: 50 }, stats: { text: OGRE } });
    await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 122.5, y: 52.5 });
    const breathId = (await t.request('GET', `${base}/tokens/${ogre.id}/actions`)).json().actions.find((x) => x.name.startsWith('Fire Breath'))?.id;
    assert.equal(breathId, undefined);
    // The ogre's custom fire at the drake: DC 15 Dex, 4d6, half on a save. Damage 4d6 = 12, then its save: 2 + 0 fails.
    dice.next(3, 3, 3, 3, 2);
    const res = await attack({ custom: { name: 'Firebomb', kind: 'save', dc: 15, save: 'dex', damage: '4d6 fire', half: true }, attacker: ogre.id, targets: [drake.id] });
    assert.equal(res.statusCode, 200, res.body);
    const card = res.json().attack;
    assert.equal(card.targets[0].save.success, false);
    assert.equal(token(drake.id).hp.current, 48);
    const resisted = await t.request('POST', `${base}/attacks/${card.id}`, { body: { do: 'resist', target: drake.id } });
    assert.equal(resisted.statusCode, 200, resisted.body);
    const tl = resisted.json().attack.targets[0];
    assert.deepEqual([tl.save.success, tl.amount], [true, 6]);
    assert.equal(token(drake.id).hp.current, 54);
    assert.equal(token(drake.id).spent.resistance, 1);
    // Twice on one card: refused (it already succeeded).
    assert.equal((await t.request('POST', `${base}/attacks/${card.id}`, { body: { do: 'resist', target: drake.id } })).statusCode, 400);
    // Players don't get what a creature has used.
    const seen = (await t.request('GET', base, { as: t.sam.token })).json().tokens.find((x) => x.id === drake.id);
    assert.equal(seen.spent, null);
    await t.request('POST', `${base}/attacks/${card.id}`, { body: { do: 'undo' } });
    assert.equal(token(drake.id).spent, null);
    assert.equal(token(drake.id).hp.current, 60);
  } finally {
    await t.cleanup();
  }
});
