/**
 * Start and end of turn in a fight: timed effects (Dodge, Sap, burning), saves again at the end of a turn,
 * ongoing damage, and effects running out on the right turn (routes/turns.js, shared/turn-effects.js).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, createFakeLLM, terrain } from './helpers.js';

const readOut = { readable: true, kind: 'battle', name: 'Cave', description: '', grid: { visible: true, columns: 20, rows: 14 }, scale: { distance: null, unit: null, per: null }, notes: '' };

/** Dice the tests decide: each roll takes the next number (then 10s). */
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
  const sheet = async (who, changes) => {
    const got = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: who.token })).json();
    const r = await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: who.token, body: { sheet: { ...got.sheet, ...changes }, version: got.version } });
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
  const sheetOf = async (who) => (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: who.token })).json().sheet;
  const attack = (body, as) => t.request('POST', `${base}/attack`, { body, as });
  return { t, dice, base, add, sheet, sheetOf, attack, id };
}

const GOBLIN = `**Goblin**
**Armor Class** 15
**Saving Throws** Dex +4
**Damage Immunities** poison
| STR | DEX | CON | INT | WIS | CHA |
|---|---|---|---|---|---|
| 8 (-1) | 14 (+2) | 10 (+0) | 10 (+0) | 8 (-1) | 8 (-1) |
***Scimitar.*** *Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 5 (1d6 + 2) slashing damage.`;

const MAGE = `**Mage**
**Armor Class** 12 (15 with mage armor)
| STR | DEX | CON | INT | WIS | CHA |
|---|---|---|---|---|---|
| 9 (-1) | 14 (+2) | 11 (+0) | 17 (+3) | 12 (+1) | 11 (+0) |
***Spellcasting.*** The mage is a 9th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 14, +6 to hit with spell attacks). The mage has the following wizard spells prepared:
- Cantrips (at will): *fire bolt, light, mage hand, prestidigitation*
- 1st level (4 slots): *detect magic, mage armor, magic missile, shield*
- 2nd level (3 slots): *misty step, hold person*
- 3rd level (3 slots): *counterspell, fireball, fly*
***Dagger.*** *Melee or Ranged Weapon Attack:* +5 to hit, reach 5 ft. or range 20/60 ft., one target. *Hit:* 4 (1d4 + 2) piercing damage.`;

test('start and end of turn: Hold Person is saved off at the end of the held creature\'s turn; Dodge ends at the start of its next turn; burning hurts at the start of the turn; a fight ending takes timed effects off', async () => {
  const { t, dice, base, add, sheet, attack } = await table();
  try {
    await sheet(t.sam, { classes: [{ name: 'Fighter', subclass: '', level: 3 }], abilities: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 }, hp: { current: 28 } });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 157.5, y: 157.5 });
    const mage = await add({ kind: 'enemy', name: 'Mage', x: 437.5, y: 437.5, hp: { current: 40, max: 40 }, stats: { text: MAGE } });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 192.5, y: 157.5, hp: { current: 20, max: 20 }, stats: { text: GOBLIN } });
    const fight = async (body, as) => { const r = await t.request('POST', `${base}/combat`, { body, as }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
    const timed = (body, as) => t.request('POST', `${base}/timed`, { body, as });
    const map = () => t.maps.get(t.campaign.id, base.split('/').at(-1));
    const tok = (id) => map().tokens.find((x) => x.id === id);
    await fight({ action: 'start' });
    await fight({ action: 'set', id: mage.id, init: 20 });
    await fight({ action: 'set', id: thorin.id, init: 15 });
    await fight({ action: 'set', id: goblin.id, init: 10 });
    assert.equal((await fight({ action: 'next' })).map.combat.turn, mage.id);

    // The mage holds Thorin: its text says he saves again at the end of each of his turns.
    const acts = (await t.request('GET', `${base}/tokens/${mage.id}/actions`)).json().actions;
    dice.next(3);
    const held = await attack({ attacker: mage.id, action: acts.find((x) => x.name === 'Hold Person').id, target: thorin.id });
    assert.equal(held.statusCode, 200, held.body);
    assert.deepEqual(map().spells[0].repeat, { at: 'end', ability: 'wis' });
    assert.ok(tok(thorin.id).conditions.includes('paralyzed'));

    // Sam can't put an effect on the goblin by itself; he can Dodge with Thorin. The DM sets the goblin alight.
    assert.equal((await timed({ on: goblin.id, by: null, name: 'Cursed', until: { at: 'end', turns: 1 } }, t.sam.token)).statusCode, 403);
    const dodge = await timed({ on: thorin.id, preset: 'dodge' }, t.sam.token);
    assert.equal(dodge.statusCode, 200, dodge.body);
    assert.deepEqual(dodge.json().timed.until, { at: 'start', of: thorin.id, left: 1 });
    const burn = await timed({ on: goblin.id, preset: 'burning' });
    assert.equal(burn.statusCode, 200, burn.body);
    // Players see effects on tokens they get.
    assert.deepEqual((await t.request('GET', base, { as: t.sam.token })).json().timed.map((x) => x.name).sort(), ['Burning', 'Dodge']);

    // Thorin's turn starts: his Dodge runs out.
    const next1 = await fight({ action: 'next' });
    assert.equal(next1.map.combat.turn, thorin.id);
    assert.deepEqual(map().timed.map((x) => x.name), ['Burning']);
    assert.ok(next1.notes.some((n) => /Dodge on Thorin ends/.test(n)), next1.notes.join('; '));

    // The end of Thorin's turn: a Wisdom save, 15 against DC 14, frees him (and the spell ends, nobody left under it).
    // Then the goblin's turn starts: it burns for 3 (1d4).
    dice.next(15, 3);
    const next2 = await fight({ action: 'next' }, t.sam.token);
    assert.equal(next2.map.combat.turn, goblin.id);
    assert.ok(!tok(thorin.id).conditions.includes('paralyzed'));
    assert.equal(map().spells.length, 0);
    assert.equal(tok(goblin.id).hp.current, 17);
    const cards = map().attacks.slice(-2);
    assert.deepEqual(cards.map((c) => c.action.name), ['Hold Person: saving again', 'Burning: start of turn']);
    assert.equal(cards[0].targets[0].save.success, true);

    // The fight ends: the burning goes with it.
    await fight({ action: 'end' });
    assert.equal(map().timed.length, 0);
  } finally {
    await t.cleanup();
  }
});

test('timed effects from an attack: Sap lasts until the start of the attacker\'s next turn; a condition given by hand comes off when its time is up', async () => {
  const { t, base, add } = await table();
  try {
    const a = await add({ kind: 'npc', name: 'Guard', x: 157.5, y: 157.5, hp: { current: 10, max: 10 } });
    const b = await add({ kind: 'enemy', name: 'Bandit', x: 192.5, y: 157.5, hp: { current: 10, max: 10 } });
    const fight = async (body) => (await t.request('POST', `${base}/combat`, { body })).json();
    const map = () => t.maps.get(t.campaign.id, base.split('/').at(-1));
    await fight({ action: 'start' });
    await fight({ action: 'set', id: a.id, init: 20 });
    await fight({ action: 'set', id: b.id, init: 10 });
    await fight({ action: 'next' }); // the guard's turn
    // Stunned until the end of the guard's next turn: made on the guard's turn, it skips this turn's end.
    const r = await t.request('POST', `${base}/timed`, { body: { on: b.id, by: a.id, name: 'Stunned', condition: 'stunned', until: { at: 'end', turns: 1 } } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().timed.until.left, 2);
    assert.ok(map().tokens.find((x) => x.id === b.id).conditions.includes('stunned'));
    await fight({ action: 'next' }); // end of the guard's turn (1 left), the bandit's turn
    assert.ok(map().tokens.find((x) => x.id === b.id).conditions.includes('stunned'));
    await fight({ action: 'next' }); // round 2, the guard's turn
    await fight({ action: 'next' }); // the end of the guard's next turn: over
    assert.ok(!map().tokens.find((x) => x.id === b.id).conditions.includes('stunned'));
    assert.equal(map().timed.length, 0);
    // Ended by hand.
    const again = (await t.request('POST', `${base}/timed`, { body: { on: b.id, preset: 'sap', by: a.id } })).json().timed;
    assert.equal((await t.request('DELETE', `${base}/timed/${again.id}`)).statusCode, 200);
    assert.equal(map().timed.length, 0);
  } finally {
    await t.cleanup();
  }
});
