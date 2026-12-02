/**
 * Attacks and area spells from the map: rolling against AC, saves, damage on hit points (tokens and sheets),
 * the DM's OK and Undo, the campaign switch, and what players may see.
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

const RAPIER = { name: 'Rapier', qty: 1, equipped: 1, proficient: true, kind: 'weapon', weapon: { damage: '1d8 piercing', ability: 'finesse', category: 'martial', properties: ['finesse'] } };
const FIREBALL = { name: 'Fireball', level: 3, school: 'Evocation', range: '150 feet', description: 'Each creature in a 20-foot-radius sphere centered on that point must make a Dexterity saving throw. A target takes 8d6 fire damage on a failed save, or half as much damage on a successful one.', higher_levels: 'When you cast this spell using a spell slot of 4th level or higher, the damage increases by 1d6 for each slot level above 3rd.' };

test('a player attacks an enemy they can see: to hit against its AC, damage on its hit points, and a card that hides its AC', async () => {
  const { t, dice, base, add, sheet, attack } = await table();
  try {
    await sheet(t.sam, { classes: [{ name: 'Rogue', subclass: '', level: 5 }], abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 10 }, inventory: [RAPIER] });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 12, max: 12 }, stats: { text: GOBLIN } });
    const lurker = await add({ kind: 'enemy', name: 'Lurker', x: 122.5, y: 52.5, hidden: true, hp: { current: 9, max: 9 } });

    // What Thorin can do against the goblin, with Sneak Attack offered.
    const acts = await t.request('GET', `${base}/tokens/${thorin.id}/actions?target=${goblin.id}`, { as: t.sam.token });
    assert.equal(acts.statusCode, 200, acts.body);
    const rapier = acts.json().actions.find((x) => x.name === 'Rapier');
    assert.deepEqual([rapier.kind, rapier.bonus, rapier.damage], ['attack', 6, '1d8+3 piercing']);
    assert.equal(acts.json().gap, 5);
    assert.deepEqual(acts.json().riders[rapier.id].map((x) => [x.id, x.dice, x.checked]), [['sneak_attack', '3d6', false]]);

    // d20 13 + 6 = 19 hits AC 15; 1d8 5 + 3 = 8, Sneak Attack 3d6 = 1 + 2 + 3.
    dice.next(13, 5, 1, 2, 3);
    const res = await attack({ attacker: thorin.id, action: rapier.id, target: goblin.id, riders: ['sneak_attack'] }, t.sam.token);
    assert.equal(res.statusCode, 200, res.body);
    const card = res.json().attack;
    assert.equal(card.targets[0].hit, true);
    assert.equal(card.targets[0].amount, 14);
    assert.equal(card.targets[0].ac, null, 'players do not see an enemy AC unless the DM shows it');
    assert.equal(card.targets[0].after, null, 'nor its hit points');
    assert.deepEqual(card.action.riders, ['Sneak Attack']);
    assert.equal(res.json().rolls.length, 3);
    assert.equal(t.maps.get(t.campaign.id, res.json().map.id).tokens.find((x) => x.id === goblin.id).hp.current, 0, '12 - 14, to 0 at the lowest');
    // The DM's card has it all.
    const dm = (await t.request('GET', base)).json().attacks.at(-1);
    assert.equal(dm.targets[0].ac, 15);
    assert.deepEqual(dm.targets[0].after, { current: 0, max: 12 });

    // A miss: natural 1.
    dice.next(1);
    const miss = (await attack({ attacker: thorin.id, action: rapier.id, target: goblin.id }, t.sam.token)).json().attack;
    assert.equal(miss.targets[0].hit, false);
    assert.equal(miss.targets[0].amount, 0);

    // Not someone else's token, nor a hidden one; and Alex (who can see the map) sees the cards but not the hidden.
    assert.equal((await attack({ attacker: goblin.id, action: 'stat:0', target: thorin.id }, t.sam.token)).statusCode, 403);
    assert.equal((await attack({ attacker: thorin.id, action: rapier.id, target: lurker.id }, t.sam.token)).statusCode, 404);
    assert.equal((await t.request('GET', base, { as: t.alex.token })).json().attacks.length, 2);

    // The DM shows enemies' AC: now players see it.
    await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { attacks: { show_ac: true } } });
    assert.equal((await t.request('GET', base, { as: t.sam.token })).json().attacks[0].targets[0].ac, 15);

    // Switched off: no attacks from the map.
    await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { attacks: { on: false } } });
    const off = await attack({ attacker: thorin.id, action: rapier.id, target: goblin.id }, t.sam.token);
    assert.equal(off.statusCode, 400);
    assert.match(off.json().error, /switched off/);
  } finally {
    await t.cleanup();
  }
});

test('the DM attacks a character with an enemy: temporary hit points go first, onto the sheet', async () => {
  const { t, dice, add, sheet, sheetOf, attack } = await table();
  try {
    await sheet(t.sam, { classes: [{ name: 'Fighter', subclass: '', level: 1 }], abilities: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 }, hp: { current: 12, temp: 3 } });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, stats: { text: GOBLIN } });
    // Thorin's AC 10; d20 8 + 4 = 12 hits; 1d6 4 + 2 = 6: 3 from temporary, 3 from hit points.
    dice.next(8, 4);
    const res = await attack({ attacker: goblin.id, action: 'stat:0', target: thorin.id });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().attack.targets[0].amount, 6);
    const after = await sheetOf(t.sam);
    assert.deepEqual([after.hp.current, after.hp.temp], [9, 0]);
    // Sam sees the attack and his own numbers (and the goblin's dice aren't his to see).
    const seen = (await t.request('GET', res.json().map ? `/campaigns/${t.campaign.id}/maps/${res.json().map.id}` : '', { as: t.sam.token })).json().attacks.at(-1);
    assert.equal(seen.attacker.name, 'Goblin');
    assert.deepEqual([seen.targets[0].before.current, seen.targets[0].after.current], [12, 9]);
    assert.equal(seen.action.dice, '');
    assert.equal(seen.targets[0].rolled[0].notation, '1d6+2');
  } finally {
    await t.cleanup();
  }
});

test('an area spell: the template catches everyone in it (hidden ones too), each saves, half on a success, a slot is spent', async () => {
  const { t, dice, base, add, sheet, sheetOf, attack } = await table();
  try {
    await sheet(t.alex, { classes: [{ name: 'Wizard', subclass: '', level: 5 }], abilities: { str: 8, dex: 14, con: 12, int: 18, wis: 10, cha: 10 }, spells: [FIREBALL] });
    await sheet(t.sam, { classes: [{ name: 'Fighter', subclass: '', level: 3 }], abilities: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 }, hp: { current: 28 } });
    const lyra = await add({ kind: 'pc', name: 'Lyra', user_id: t.alex.id, x: 437.5, y: 437.5 });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 157.5, y: 157.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 192.5, y: 157.5, hp: { current: 20, max: 20 }, stats: { text: GOBLIN } });
    const lurker = await add({ kind: 'enemy', name: 'Lurker', x: 157.5, y: 192.5, hidden: true, hp: { current: 30, max: 30 } });
    const tpl = (await t.request('POST', `${base}/templates`, { as: t.alex.token, body: { shape: 'circle', x: 175, y: 175, size: 20, label: 'Fireball' } })).json().template;
    const acts = (await t.request('GET', `${base}/tokens/${lyra.id}/actions`, { as: t.alex.token })).json();
    const fb = acts.actions.find((x) => x.name === 'Fireball');
    assert.deepEqual([fb.kind, fb.dc, fb.save, fb.area], ['save', 15, 'dex', { shape: 'circle', size: 20 }]);
    assert.equal(acts.slots[3], 2);

    // 8d6 all 3s = 24; then saves in map order: Thorin d20 10 + 0 fails; Goblin 12 + 4 = 16 succeeds; Lurker 2 fails.
    dice.next(3, 3, 3, 3, 3, 3, 3, 3, 10, 12, 2);
    const res = await attack({ attacker: lyra.id, action: fb.id, template: tpl.id }, t.alex.token);
    assert.equal(res.statusCode, 200, res.body);
    const mine = res.json().attack;
    assert.deepEqual(mine.targets.map((x) => [x.name, x.save.success, x.amount]), [['Thorin', false, 24], ['Goblin', true, 12]], 'Alex does not see the hidden lurker');
    const dm = (await t.request('GET', base)).json().attacks.at(-1);
    assert.deepEqual(dm.targets.map((x) => x.name), ['Thorin', 'Goblin', 'Lurker']);
    const map = t.maps.get(t.campaign.id, res.json().map.id);
    assert.equal(map.tokens.find((x) => x.id === goblin.id).hp.current, 8);
    assert.equal(map.tokens.find((x) => x.id === lurker.id).hp.current, 6);
    assert.equal((await sheetOf(t.sam)).hp.current, 4);
    assert.equal((await sheetOf(t.alex)).spellcasting.slots_used[3], 1, 'a 3rd-level slot spent');
    assert.equal(map.tokens.some((x) => x.id === thorin.id), true);

    // Cast at 4th level: no 4th-level slots at wizard 5.
    const no = await attack({ attacker: lyra.id, action: fb.id, template: tpl.id, slot: 4 }, t.alex.token);
    assert.equal(no.statusCode, 400);
    assert.match(no.json().error, /no 4th-level spell slots/);

    // Undo (the DM): the hit points and the slot come back.
    const undo = await t.request('POST', `${base}/attacks/${dm.id}`, { body: { do: 'undo' } });
    assert.equal(undo.statusCode, 200, undo.body);
    const back = t.maps.get(t.campaign.id, res.json().map.id);
    assert.equal(back.tokens.find((x) => x.id === goblin.id).hp.current, 20);
    assert.equal(back.tokens.find((x) => x.id === lurker.id).hp.current, 30);
    assert.equal((await sheetOf(t.sam)).hp.current, 28);
    assert.equal((await sheetOf(t.alex)).spellcasting.slots_used[3] ?? 0, 0);
    assert.equal(undo.json().attack.status, 'undone');
    // Players can't undo.
    assert.equal((await t.request('POST', `${base}/attacks/${dm.id}`, { as: t.alex.token, body: { do: 'undo' } })).statusCode, 403);
  } finally {
    await t.cleanup();
  }
});

test('damage can wait for the DM: Apply, Half or Skip', async () => {
  const { t, dice, base, add, sheet, attack } = await table();
  try {
    await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { attacks: { damage: 'dm' } } });
    await sheet(t.sam, { classes: [{ name: 'Rogue', subclass: '', level: 1 }], abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 10 }, inventory: [RAPIER] });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 12, max: 12 }, stats: { text: GOBLIN }, conditions: ['concentrating'] });
    const rapier = (await t.request('GET', `${base}/tokens/${thorin.id}/actions`, { as: t.sam.token })).json().actions.find((x) => x.name === 'Rapier');
    dice.next(15, 7);
    const card = (await attack({ attacker: thorin.id, action: rapier.id, target: goblin.id }, t.sam.token)).json().attack;
    assert.equal(card.status, 'pending');
    assert.equal(card.targets[0].status, 'pending');
    const mapId = base.split('/').at(-1);
    assert.equal(t.maps.get(t.campaign.id, mapId).tokens.find((x) => x.id === goblin.id).hp.current, 12, 'nothing yet');
    // Half: 10 → 5. The concentrating goblin rolls its Con save (DC 10): 4 + 0 fails, so it stops concentrating.
    dice.next(4);
    const half = (await t.request('POST', `${base}/attacks/${card.id}`, { body: { do: 'half' } })).json().attack;
    assert.equal(half.status, 'done');
    assert.equal(half.targets[0].amount, 5);
    assert.deepEqual(half.targets[0].concentration, { dc: 10, rolled: 4, kept: false });
    const gob = t.maps.get(t.campaign.id, mapId).tokens.find((x) => x.id === goblin.id);
    assert.deepEqual([gob.hp.current, gob.conditions], [7, []]);
    // Skip another.
    dice.next(15, 7);
    const second = (await attack({ attacker: thorin.id, action: rapier.id, target: goblin.id }, t.sam.token)).json().attack;
    const skipped = (await t.request('POST', `${base}/attacks/${second.id}`, { body: { do: 'skip' } })).json().attack;
    assert.equal(skipped.targets[0].status, 'skipped');
    assert.equal(t.maps.get(t.campaign.id, mapId).tokens.find((x) => x.id === goblin.id).hp.current, 7);
    // The DM's own attacks don't wait.
    dice.next(15, 3);
    const dms = (await attack({ attacker: goblin.id, action: 'stat:0', target: thorin.id })).json().attack;
    assert.equal(dms.status, 'done');
  } finally {
    await t.cleanup();
  }
});

test('Divine Smite from the map: offered unticked, its slot spent on a hit, refused with no slots left', async () => {
  const { t, dice, base, add, sheet, sheetOf, attack } = await table();
  try {
    const LONGSWORD = { name: 'Longsword', qty: 1, equipped: 1, proficient: true, kind: 'weapon', weapon: { damage: '1d8 slashing', ability: 'str', category: 'martial', properties: ['versatile'] } };
    await sheet(t.sam, { classes: [{ name: 'Paladin', subclass: '', level: 2 }], abilities: { str: 16, dex: 10, con: 12, int: 10, wis: 10, cha: 14 }, inventory: [LONGSWORD] });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 30, max: 30 }, stats: { text: GOBLIN } });
    const acts = (await t.request('GET', `${base}/tokens/${thorin.id}/actions?target=${goblin.id}`, { as: t.sam.token })).json();
    const sword = acts.actions.find((x) => x.name === 'Longsword');
    assert.deepEqual(acts.riders[sword.id].map((x) => [x.id, x.dice, x.checked]), [['divine_smite', '2d8', false]]);
    // A hit: d20 15 + 5; 1d8 4 + 3, smite 2d8 = 5 + 6.
    dice.next(15, 4, 5, 6);
    const hit = await attack({ attacker: thorin.id, action: sword.id, target: goblin.id, riders: ['divine_smite'] }, t.sam.token);
    assert.equal(hit.statusCode, 200, hit.body);
    assert.equal(hit.json().attack.targets[0].amount, 18);
    assert.equal((await sheetOf(t.sam)).spellcasting.slots_used[1], 1);
    // A miss spends nothing.
    dice.next(1);
    await attack({ attacker: thorin.id, action: sword.id, target: goblin.id, riders: ['divine_smite'] }, t.sam.token);
    assert.equal((await sheetOf(t.sam)).spellcasting.slots_used[1], 1);
    // The second slot on the next hit; then, with none left, Divine Smite isn't offered and isn't added.
    dice.next(15, 4, 5, 6);
    await attack({ attacker: thorin.id, action: sword.id, target: goblin.id, riders: ['divine_smite'] }, t.sam.token);
    assert.equal((await sheetOf(t.sam)).spellcasting.slots_used[1], 2);
    const after = (await t.request('GET', `${base}/tokens/${thorin.id}/actions?target=${goblin.id}`, { as: t.sam.token })).json();
    assert.equal(after.riders[sword.id], undefined);
    dice.next(15, 4);
    const none = await attack({ attacker: thorin.id, action: sword.id, target: goblin.id, riders: ['divine_smite'] }, t.sam.token);
    assert.deepEqual(none.json().attack.targets[0].rolled.map((r) => r.notation), ['1d8+3']);
  } finally {
    await t.cleanup();
  }
});

test('from the map: Divine Smite with the slot the player picks; Weapon Mastery Topple knocks the target prone (Undo stands it up)', async () => {
  const { t, dice, base, add, sheet, sheetOf, attack } = await table();
  try {
    await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { edition: '2024' } });
    const LONGSWORD = { name: 'Longsword', qty: 1, equipped: 1, proficient: true, kind: 'weapon', weapon: { damage: '1d8 slashing', ability: 'str', category: 'martial', properties: ['versatile'] } };
    const MAUL = { name: 'Maul', qty: 1, equipped: 1, proficient: true, kind: 'weapon', weapon: { damage: '2d6 bludgeoning', ability: 'str', category: 'martial', properties: ['heavy', 'two-handed'] } };
    await sheet(t.sam, { classes: [{ name: 'Paladin', subclass: '', level: 5 }], abilities: { str: 16, dex: 10, con: 12, int: 10, wis: 10, cha: 14 }, inventory: [LONGSWORD, MAUL], combat: { masteries: ['maul'], choices: [], on: {} } });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 60, max: 60 }, stats: { text: GOBLIN } });
    const acts = (await t.request('GET', `${base}/tokens/${thorin.id}/actions?target=${goblin.id}`, { as: t.sam.token })).json();
    const sword = acts.actions.find((x) => x.name === 'Longsword');
    const smite = acts.riders[sword.id].find((x) => x.id === 'divine_smite');
    assert.deepEqual(smite.options.map((o) => o.value), ['free', 1, 2]);
    // The 2nd-level slot: 3d8. d20 15 + 6; 1d8 4 + 3; 3d8 = 2 + 3 + 4.
    dice.next(15, 4, 2, 3, 4);
    const hit = await attack({ attacker: thorin.id, action: sword.id, target: goblin.id, riders: ['divine_smite'], rider_options: { divine_smite: 2 } }, t.sam.token);
    assert.equal(hit.statusCode, 200, hit.body);
    assert.equal(hit.json().attack.targets[0].amount, 16);
    assert.equal((await sheetOf(t.sam)).spellcasting.slots_used[2], 1);

    // The maul (Topple): hit, damage 3 + 3 + 3, the goblin's Con save 5 against DC 8 + 3 + 3: prone.
    const maul = acts.actions.find((x) => x.name === 'Maul');
    dice.next(15, 3, 3, 5);
    const top = (await attack({ attacker: thorin.id, action: maul.id, target: goblin.id }, t.sam.token)).json();
    assert.match(top.attack.targets[0].notes.join(' '), /Topple: Constitution save 5 against DC 14, falls prone/);
    assert.ok(t.maps.get(t.campaign.id, top.map.id).tokens.find((x) => x.id === goblin.id).conditions.includes('prone'));
    await t.request('POST', `${base}/attacks/${top.attack.id}`, { body: { do: 'undo' } });
    assert.ok(!t.maps.get(t.campaign.id, top.map.id).tokens.find((x) => x.id === goblin.id).conditions.includes('prone'));
  } finally {
    await t.cleanup();
  }
});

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

test('regression: an NPC casts the spells its stat block lists (they were left out of its attacks): Fireball at the party, Hold Person on a character', async () => {
  const { t, dice, base, add, sheet, sheetOf, attack } = await table();
  try {
    await sheet(t.sam, { classes: [{ name: 'Fighter', subclass: '', level: 3 }], abilities: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 }, hp: { current: 28 } });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 157.5, y: 157.5 });
    const mage = await add({ kind: 'enemy', name: 'Mage', x: 437.5, y: 437.5, hp: { current: 40, max: 40 }, stats: { text: MAGE } });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 192.5, y: 157.5, hp: { current: 20, max: 20 }, stats: { text: GOBLIN } });
    const acts = (await t.request('GET', `${base}/tokens/${mage.id}/actions`)).json().actions;
    const named = (n) => acts.find((x) => x.name === n);
    assert.equal(named('Dagger').kind, 'attack', 'its own attacks are still there');
    assert.deepEqual([named('Fireball').kind, named('Fireball').dc, named('Fireball').save, named('Fireball').area, named('Fireball').uses], ['save', 14, 'dex', { shape: 'circle', size: 20 }, '3rd level (3 slots)']);
    assert.deepEqual([named('Fire Bolt').kind, named('Fire Bolt').bonus, named('Fire Bolt').damage], ['attack', 6, '2d10 fire'], 'a 9th-level caster\'s cantrip');
    assert.equal(named('Hold Person').conditions.includes('paralyzed'), true);

    // Fireball on Thorin and the goblin: 8d6 all 2s = 16; Thorin 10 + 0 fails, the goblin 15 + 4 saves.
    const tpl = (await t.request('POST', `${base}/templates`, { body: { shape: 'circle', x: 175, y: 175, size: 20, label: 'Fireball' } })).json().template;
    dice.next(2, 2, 2, 2, 2, 2, 2, 2, 10, 15);
    const res = await attack({ attacker: mage.id, action: named('Fireball').id, template: tpl.id });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().attack.targets.map((x) => [x.name, x.save.success, x.amount]), [['Thorin', false, 16], ['Goblin', true, 8]]);
    assert.equal((await sheetOf(t.sam)).hp.current, 12);

    // Hold Person on Thorin: Wis 3 + 0 fails DC 14, paralyzed; the mage concentrates.
    dice.next(3);
    const held = await attack({ attacker: mage.id, action: named('Hold Person').id, target: thorin.id });
    assert.equal(held.statusCode, 200, held.body);
    const map = t.maps.get(t.campaign.id, res.json().map.id);
    assert.equal(map.tokens.find((x) => x.id === thorin.id).conditions.includes('paralyzed'), true);
    assert.equal(map.tokens.find((x) => x.id === mage.id).conditions.includes('concentrating'), true);
    assert.equal(map.spells.length, 1);
    assert.equal(goblin.name, 'Goblin');
  } finally {
    await t.cleanup();
  }
});

test('the DM places their own effect: a trap from no token catches who is in its area, restrains and lasts; players see its name, not its DC', async () => {
  const { t, dice, base, add, sheet, sheetOf, attack } = await table();
  try {
    await sheet(t.sam, { classes: [{ name: 'Fighter', subclass: '', level: 3 }], abilities: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 }, hp: { current: 28 } });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 157.5, y: 157.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 192.5, y: 157.5, hp: { current: 20, max: 20 }, stats: { text: GOBLIN } });
    const tpl = (await t.request('POST', `${base}/templates`, { body: { shape: 'circle', x: 175, y: 157.5, size: 10, label: 'Net trap' } })).json().template;
    const custom = { name: 'Net trap', from: 'A hidden trap', kind: 'save', dc: 13, save: 'dex', damage: '2d6 bludgeoning', half: true, conditions: ['restrained'], lasts: true, rounds: 10, difficult: true };
    // Players can't make up their own.
    assert.equal((await attack({ custom, template: tpl.id }, t.sam.token)).statusCode, 403);

    // 2d6 = 4 + 4; Thorin 5 fails (8, restrained), the goblin 9 + 4 = 13 saves (4).
    dice.next(4, 4, 5, 9);
    const res = await attack({ custom, template: tpl.id });
    assert.equal(res.statusCode, 200, res.body);
    const card = res.json().attack;
    assert.deepEqual(card.attacker, { id: null, name: 'A hidden trap', kind: 'dm' });
    assert.deepEqual(card.targets.map((x) => [x.name, x.save.success, x.amount, x.conditions ?? []]), [['Thorin', false, 8, ['restrained']], ['Goblin', true, 4, []]]);
    assert.equal((await sheetOf(t.sam)).hp.current, 20);
    const map = t.maps.get(t.campaign.id, res.json().map.id);
    assert.deepEqual(map.tokens.find((x) => x.id === thorin.id).conditions, ['restrained']);
    assert.equal(map.spells.length, 1);
    assert.equal(map.spells[0].caster, null);
    assert.equal(map.templates.find((x) => x.id === tpl.id).difficult, true);

    // Sam sees the trap's name, Thorin's line, but not its DC or what the DM filled in.
    const seen = (await t.request('GET', base, { as: t.sam.token })).json();
    assert.equal(seen.attacks.at(-1).attacker.name, 'A hidden trap');
    assert.equal(seen.spells[0].caster_name, 'A hidden trap');
    assert.equal(seen.spells[0].dc, null);
    assert.equal(seen.spells[0].custom, undefined);

    // Rolled again for whoever is in it now (it hurts, so everyone in it): 3 + 3; Thorin 2 fails, the goblin 10 + 4 saves.
    dice.next(3, 3, 2, 10);
    const again = await t.request('POST', `${base}/spells/${map.spells[0].id}`, { body: { do: 'again' } });
    assert.equal(again.statusCode, 200, again.body);
    assert.deepEqual(again.json().attack.targets.map((x) => [x.name, x.amount]), [['Thorin', 6], ['Goblin', 3]]);

    // Undo the first card: its 8 come back to Thorin and the trap ends, so he's free.
    assert.equal((await t.request('POST', `${base}/attacks/${card.id}`, { body: { do: 'undo' } })).statusCode, 200);
    assert.equal((await sheetOf(t.sam)).hp.current, 22);
    const after = t.maps.get(t.campaign.id, res.json().map.id);
    assert.deepEqual(after.tokens.find((x) => x.id === thorin.id).conditions, []);
    assert.equal(goblin.kind, 'enemy');
  } finally {
    await t.cleanup();
  }
});

test('the DM\'s own attack from an NPC: rolled against AC on several targets, its condition on a hit; a heal from nobody', async () => {
  const { t, dice, base, add, attack } = await table();
  try {
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 12, max: 12 }, stats: { text: GOBLIN } });
    const boss = await add({ kind: 'enemy', name: 'Boss', x: 52.5, y: 52.5, hp: { current: 30, max: 30 } });
    const wolf = await add({ kind: 'npc', name: 'Wolf', x: 52.5, y: 87.5, hp: { current: 11, max: 11 } });
    // Hits the goblin (16 + 2 = 18 vs 15: 1d8 = 5, knocked prone); against the wolf (no AC) the DM decides, damage rolled (3).
    dice.next(16, 5, 12, 3);
    const res = await attack({ attacker: boss.id, targets: [goblin.id, wolf.id], custom: { name: 'Tail sweep', kind: 'attack', bonus: 2, damage: '1d8 bludgeoning', conditions: ['prone'] } });
    assert.equal(res.statusCode, 200, res.body);
    const card = res.json().attack;
    assert.equal(card.attacker.name, 'Boss');
    assert.deepEqual(card.targets.map((x) => [x.name, x.hit, x.amount, x.conditions ?? []]), [['Goblin', true, 5, ['prone']], ['Wolf', null, 3, []]]);
    const map = t.maps.get(t.campaign.id, res.json().map.id);
    assert.equal(map.tokens.find((x) => x.id === goblin.id).hp.current, 7);
    assert.deepEqual(map.tokens.find((x) => x.id === goblin.id).conditions, ['prone']);

    dice.next(4);
    const heal = await attack({ targets: [goblin.id], custom: { name: 'Healing fountain', kind: 'heal', damage: '1d6+1' } });
    assert.equal(heal.statusCode, 200, heal.body);
    assert.deepEqual([heal.json().attack.attacker.name, heal.json().attack.targets[0].amount], ['The DM', 5]);
    assert.equal(t.maps.get(t.campaign.id, res.json().map.id).tokens.find((x) => x.id === goblin.id).hp.current, 12);
    // Nothing to do it to.
    assert.equal((await attack({ custom: { name: 'Boom', kind: 'save', damage: '1d6 fire' } })).statusCode, 400);
  } finally {
    await t.cleanup();
  }
});

test('dying from the map: down at 0 (unconscious, prone), a crit at 0 is two failed death saves (Undo takes them back), a goblin at 0 loses its turns', async () => {
  const { t, dice, base, add, sheet, sheetOf, attack } = await table();
  try {
    await sheet(t.sam, { classes: [{ name: 'Fighter', subclass: '', level: 1 }], abilities: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 }, hp: { current: 3, temp: null } });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, stats: { text: GOBLIN }, hp: { current: 7, max: 7 } });
    // d20 8 hits AC 10; 1d6 4 + 2 = 6: down.
    dice.next(8, 4);
    let res = await attack({ attacker: goblin.id, action: 'stat:0', target: thorin.id });
    assert.ok(res.json().attack.targets[0].notes.includes('down'));
    let now = await sheetOf(t.sam);
    assert.equal(now.hp.current, 0);
    assert.deepEqual(now.conditions, ['unconscious', 'prone']);
    // A natural 20 at 0 hit points: two failed death saves.
    dice.next(20, 1, 1);
    res = await attack({ attacker: goblin.id, action: 'stat:0', target: thorin.id });
    assert.ok(res.json().attack.targets[0].notes.includes('2 failed death saves'));
    now = await sheetOf(t.sam);
    assert.deepEqual(now.death_saves, { successes: 0, failures: 2 });
    // Undo: the failed saves come off.
    const undo = await t.request('POST', `${base}/attacks/${res.json().attack.id}`, { body: { do: 'undo' } });
    assert.equal(undo.statusCode, 200, undo.body);
    assert.deepEqual((await sheetOf(t.sam)).death_saves, { successes: 0, failures: 0 });

    // The goblin at 0 is passed over in the turn order; Thorin (at 0, making death saves) isn't.
    const orc = await add({ kind: 'enemy', name: 'Orc', x: 122.5, y: 52.5, hp: { current: 15, max: 15 } });
    await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { hp: { current: 0, max: 7 } } });
    await t.request('POST', `${base}/combat`, { body: { action: 'start', ids: [thorin.id, goblin.id, orc.id] } });
    for (const [id, init] of [[thorin.id, 20], [goblin.id, 15], [orc.id, 10]]) await t.request('POST', `${base}/combat`, { body: { action: 'set', id, init } });
    const turns = [];
    for (let i = 0; i < 3; i++) turns.push((await t.request('POST', `${base}/combat`, { body: { action: 'next' } })).json().map.combat.turn);
    assert.deepEqual(turns, [thorin.id, orc.id, thorin.id]);
    // The DM can switch that off.
    await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { dying: { skip: false } } });
    assert.equal((await t.request('POST', `${base}/combat`, { body: { action: 'next' } })).json().map.combat.turn, goblin.id);
  } finally {
    await t.cleanup();
  }
});

const LONGBOW = { name: 'Longbow', qty: 1, equipped: 1, proficient: true, kind: 'weapon', weapon: { damage: '1d8 piercing', ability: 'dex', category: 'martial', properties: ['ammunition', 'heavy', 'two-handed'] } };
const ARROWS = { name: 'Arrows (20)', qty: 1, kind: 'gear' };

test('a turn in a fight: an attack ticks off the action (its reaction off-turn), cover adds to AC, arrows run out, Undo gives both back', async () => {
  const { t, dice, base, add, sheet, sheetOf, attack } = await table();
  try {
    await sheet(t.sam, { classes: [{ name: 'Fighter', subclass: '', level: 1 }], abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 10 }, inventory: [LONGBOW, ARROWS] });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 192.5, y: 52.5, hp: { current: 30, max: 30 }, stats: { text: GOBLIN } });
    const fight = (body, as) => t.request('POST', `${base}/combat`, { body, as });
    await fight({ action: 'start' });
    await fight({ action: 'set', id: thorin.id, init: 20 });
    await fight({ action: 'set', id: goblin.id, init: 5 });
    await fight({ action: 'next' });

    // The picker: no cover in the open, twenty arrows (the bundle counted one by one).
    const acts = (await t.request('GET', `${base}/tokens/${thorin.id}/actions?target=${goblin.id}`, { as: t.sam.token })).json();
    const bow = acts.actions.find((x) => x.name === 'Longbow');
    assert.deepEqual([bow.ammo, bow.takes, acts.cover.level, acts.ammo[bow.id]], [true, 'action', 'none', { name: 'Arrows', left: 20 }]);

    // d20 10 + 5 = 15: hits AC 15, but not with half cover (17).
    dice.next(10);
    let res = await attack({ attacker: thorin.id, action: bow.id, target: goblin.id, cover: 'half' }, t.sam.token);
    assert.equal(res.statusCode, 200, res.body);
    let card = res.json().attack;
    assert.equal(card.targets[0].hit, false);
    assert.ok(card.targets[0].notes.includes('half cover (+2 AC)'));
    assert.deepEqual(card.action.ammo, { line: card.action.ammo.line, name: 'Arrows', n: 1, left: 19 });
    assert.deepEqual(res.json().map.combat.entries.find((e) => e.id === thorin.id).used, ['action']);
    assert.deepEqual((await sheetOf(t.sam)).inventory.find((g) => g.name === 'Arrows').qty, 19);

    // The DM undoes it: the arrow and the action come back.
    const undone = await t.request('POST', `${base}/attacks/${card.id}`, { body: { do: 'undo' } });
    assert.equal(undone.statusCode, 200, undone.body);
    assert.deepEqual(undone.json().map.combat.entries.find((e) => e.id === thorin.id).used, []);
    assert.equal((await sheetOf(t.sam)).inventory.find((g) => g.name === 'Arrows').qty, 20);

    // Ticking by hand: Sam his own reaction, not the goblin's; the goblin's turn, then his again, gives it back.
    assert.equal((await fight({ action: 'use', id: goblin.id, use: { reaction: true } }, t.sam.token)).statusCode, 403);
    res = await fight({ action: 'use', id: thorin.id, use: { reaction: true, bonus: true } }, t.sam.token);
    assert.deepEqual(res.json().map.combat.entries.find((e) => e.id === thorin.id).used, ['bonus', 'reaction']);
    await fight({ action: 'use', id: thorin.id, use: { bonus: false } }, t.sam.token);
    await fight({ action: 'next' });
    // Off his turn, a shot is his reaction (an opportunity attack); the goblin's own turn left as it was.
    await fight({ action: 'use', id: thorin.id, use: { reaction: false } });
    dice.next(15);
    res = await attack({ attacker: thorin.id, action: bow.id, target: goblin.id }, t.sam.token);
    assert.deepEqual(res.json().map.combat.entries.find((e) => e.id === thorin.id).used, ['reaction']);
    res = await fight({ action: 'next' });
    assert.deepEqual(res.json().map.combat.entries.find((e) => e.id === thorin.id).used, []);

    // Out of arrows: refused, unless he shoots without counting them.
    const now = await sheetOf(t.sam);
    await sheet(t.sam, { inventory: now.inventory.map((g) => (g.name === 'Arrows' ? { ...g, qty: 0 } : g)) });
    res = await attack({ attacker: thorin.id, action: bow.id, target: goblin.id }, t.sam.token);
    assert.equal(res.statusCode, 400);
    assert.match(res.json().error, /no arrows left/);
    dice.next(10);
    res = await attack({ attacker: thorin.id, action: bow.id, target: goblin.id, use_ammo: false }, t.sam.token);
    assert.equal(res.statusCode, 200, res.body);
  } finally {
    await t.cleanup();
  }
});

const MAGIC_MISSILE = { name: 'Magic Missile', level: 1, range: '120 feet', damage: '1d4+1 force', description: 'You create three glowing darts of magical force. Each dart hits a creature of your choice that you can see within range. A dart deals 1d4 + 1 force damage to its target. The darts all strike simultaneously, and you can direct them to hit one creature or several.', higher_levels: 'When you cast this spell using a spell slot of 2nd level or higher, the spell creates one more dart for each slot level above 1st.' };

test('Magic Missile: its darts shared between targets, each rolled on its own; one more dart a slot level', async () => {
  const { t, dice, base, add, sheet, attack } = await table();
  try {
    await sheet(t.alex, { classes: [{ name: 'Wizard', subclass: '', level: 3 }], abilities: { str: 8, dex: 14, con: 12, int: 16, wis: 10, cha: 10 }, spells: [MAGIC_MISSILE] });
    const mira = await add({ kind: 'pc', name: 'Mira', user_id: t.alex.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 192.5, y: 52.5, hp: { current: 30, max: 30 }, stats: { text: GOBLIN } });
    const orc = await add({ kind: 'enemy', name: 'Orc', x: 192.5, y: 122.5, hp: { current: 30, max: 30 } });
    const acts = (await t.request('GET', `${base}/tokens/${mira.id}/actions`, { as: t.alex.token })).json();
    const mm = acts.actions.find((x) => x.name === 'Magic Missile');
    assert.deepEqual([mm.kind, mm.damage, mm.beams], ['auto', '1d4+1 force', { word: 'dart', count: 3 }]);
    // Four darts are too many at 1st level.
    assert.equal((await attack({ attacker: mira.id, action: mm.id, beams: [goblin.id, goblin.id, orc.id, orc.id] }, t.alex.token)).statusCode, 400);
    dice.next(1, 2, 3);
    const res = await attack({ attacker: mira.id, action: mm.id, beams: [goblin.id, goblin.id, orc.id] }, t.alex.token);
    assert.equal(res.statusCode, 200, res.body);
    const card = res.json().attack;
    assert.deepEqual(card.targets.map((x) => [x.name, x.beam, x.amount]), [['Goblin', 1, 2], ['Goblin', 2, 3], ['Orc', 3, 4]]);
    const m = t.maps.get(t.campaign.id, res.json().map.id);
    assert.deepEqual([m.tokens.find((x) => x.id === goblin.id).hp.current, m.tokens.find((x) => x.id === orc.id).hp.current], [25, 26]);
    // With a 2nd-level slot, four.
    const four = await attack({ attacker: mira.id, action: mm.id, slot: 2, beams: [goblin.id, goblin.id, orc.id, orc.id] }, t.alex.token);
    assert.equal(four.statusCode, 200, four.body);
    assert.equal(four.json().attack.targets.length, 4);
  } finally {
    await t.cleanup();
  }
});

test('grapple and shove from the map: 2014 Athletics contest, a card, Undo, a push, the size limit and reach', async () => {
  const { t, dice, base, add, sheet } = await table();
  try {
    await sheet(t.sam, { classes: [{ name: 'Fighter', subclass: '', level: 1 }], abilities: { str: 16, dex: 10, con: 12, int: 10, wis: 10, cha: 10 }, skills: { athletics: 'proficient' } });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, stats: { text: GOBLIN } });
    const giant = await add({ kind: 'enemy', name: 'Giant', size: 3, x: 52.5, y: 122.5 });
    const far = await add({ kind: 'enemy', name: 'Archer', x: 297.5, y: 52.5 });
    const go = (body, as = t.sam.token) => t.request('POST', `${base}/manoeuvre`, { body, as });

    // Thorin's Athletics +5 (Str +3, proficient): 12 + 5 = 17 beats the goblin's Acrobatics (Dex +2) 10 + 2 = 12.
    dice.next(12, 10);
    let res = await go({ attacker: thorin.id, target: goblin.id, kind: 'grapple' });
    assert.equal(res.statusCode, 200, res.body);
    let card = res.json().attack;
    assert.match(card.action.name, /^Grapple · Athletics 17$/);
    assert.deepEqual([card.targets[0].save.ability, card.targets[0].save.total, card.targets[0].save.success], ['acrobatics', 12, false]);
    assert.ok(t.maps.get(t.campaign.id, (await t.request('GET', base)).json().id).tokens.find((x) => x.id === goblin.id).conditions.includes('grappled'));
    // Undo takes it off.
    await t.request('POST', `${base}/attacks/${card.id}`, { body: { do: 'undo' } });
    assert.ok(!(await t.request('GET', base)).json().tokens.find((x) => x.id === goblin.id).conditions.includes('grappled'));

    // Shove to push: the goblin goes 5 ft (one square) further away.
    dice.next(15, 2);
    res = await go({ attacker: thorin.id, target: goblin.id, kind: 'shove', push: true });
    assert.equal(res.json().map.tokens.find((x) => x.id === goblin.id).x, 122.5);

    // Too big, too far.
    assert.match((await go({ attacker: thorin.id, target: giant.id, kind: 'grapple' })).json().error, /too big/);
    assert.match((await go({ attacker: thorin.id, target: far.id, kind: 'shove' })).json().error, /too far/);
  } finally {
    await t.cleanup();
  }
});

test('regression: Sneak Attack (once a turn) can land only once in a turn; a new turn or Undo frees it', async () => {
  const { t, dice, base, add, sheet, attack } = await table();
  try {
    await sheet(t.sam, { classes: [{ name: 'Rogue', subclass: '', level: 5 }], abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 10 }, inventory: [RAPIER] });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 99, max: 99 }, stats: { text: GOBLIN } });
    const fight = (body) => t.request('POST', `${base}/combat`, { body });
    await fight({ action: 'start' });
    await fight({ action: 'set', id: thorin.id, init: 20 });
    await fight({ action: 'set', id: goblin.id, init: 5 });
    await fight({ action: 'next' });
    const rapier = (await t.request('GET', `${base}/tokens/${thorin.id}/actions?target=${goblin.id}`, { as: t.sam.token })).json().actions.find((x) => x.name === 'Rapier');
    const sneak = { attacker: thorin.id, action: rapier.id, target: goblin.id, riders: ['sneak_attack'] };

    dice.next(15);
    let res = await attack(sneak, t.sam.token);
    assert.equal(res.statusCode, 200, res.body);
    const first = res.json().attack;
    // The picker now offers it unticked, saying so; a second one this turn is refused.
    const offered = (await t.request('GET', `${base}/tokens/${thorin.id}/actions?target=${goblin.id}`, { as: t.sam.token })).json().riders[rapier.id][0];
    assert.deepEqual([offered.checked, offered.used], [false, true]);
    res = await attack(sneak, t.sam.token);
    assert.equal(res.statusCode, 400);
    assert.match(res.json().error, /once a turn/);
    // Undo frees it for this turn.
    await t.request('POST', `${base}/attacks/${first.id}`, { body: { do: 'undo' } });
    dice.next(15);
    assert.equal((await attack(sneak, t.sam.token)).statusCode, 200);
    // The goblin's turn is a new turn (a reaction's Sneak Attack would count for it).
    await fight({ action: 'next' });
    dice.next(15);
    assert.equal((await attack(sneak, t.sam.token)).statusCode, 200);
  } finally {
    await t.cleanup();
  }
});

test('attacks from the map go in the roll log: the player\'s shared as their tray says, a hidden attacker\'s only with the DM', async () => {
  const { t, dice, base, add, sheet, attack } = await table();
  try {
    const rolls = async (as) => (await t.request('GET', `/campaigns/${t.campaign.id}/rolls`, { as })).json().rolls;
    await sheet(t.sam, { classes: [{ name: 'Fighter', subclass: '', level: 1 }], abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 10 }, inventory: [RAPIER] });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 12, max: 12 }, stats: { text: GOBLIN } });
    const lurker = await add({ kind: 'enemy', name: 'Lurker', x: 52.5, y: 87.5, hidden: true, hp: { current: 9, max: 9 }, stats: { text: GOBLIN } });
    const rapier = (await t.request('GET', `${base}/tokens/${thorin.id}/actions?target=${goblin.id}`, { as: t.sam.token })).json().actions.find((x) => x.name === 'Rapier');
    dice.next(15, 4);
    let res = await attack({ attacker: thorin.id, action: rapier.id, target: goblin.id, visibility: 'party' }, t.sam.token);
    assert.equal(res.statusCode, 200, res.body);
    const seen = await rolls(t.alex.token);
    const hit = seen.find((r) => /^Rapier vs Goblin: to hit/.test(r.label));
    assert.ok(hit && hit.result.natural === 15 && hit.name === 'Thorin' && hit.visibility === 'party', JSON.stringify(seen));
    assert.ok(seen.some((r) => /^Rapier.*damage/.test(r.label)), JSON.stringify(seen.map((r) => r.label)));
    // Kept to himself: the others don't get it.
    await attack({ attacker: thorin.id, action: rapier.id, target: goblin.id, visibility: 'self' }, t.sam.token);
    assert.equal((await rolls(t.alex.token)).length, seen.length);
    assert.ok((await rolls(t.sam.token)).length > seen.length);
    // The hidden lurker's attack: the DM's roll, named for it, not for the players.
    const scimitar = (await t.request('GET', `${base}/tokens/${lurker.id}/actions?target=${thorin.id}`)).json().actions.find((x) => x.name === 'Scimitar');
    res = await attack({ attacker: lurker.id, action: scimitar.id, target: thorin.id });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal((await rolls(t.alex.token)).length, seen.length);
    assert.ok((await rolls()).some((r) => r.label.startsWith('Lurker: Scimitar vs Thorin') && r.visibility === 'dm'));
  } finally {
    await t.cleanup();
  }
});

const CLERIC_SPELLS = [
  { name: 'Bless', level: 1, school: 'Enchantment', range: '30 feet', concentration: true, duration: 'Concentration, up to 1 minute', description: 'You bless up to three creatures of your choice within range. Whenever a target makes an attack roll or a saving throw before the spell ends, the target can roll a d4 and add the number rolled to the attack roll or saving throw.' },
  { name: 'Shield of Faith', level: 1, school: 'Abjuration', range: '60 feet', concentration: true, duration: 'Concentration, up to 10 minutes', description: 'A shimmering field appears and surrounds a creature of your choice within range, granting it a +2 bonus to AC for the duration.' },
  { name: 'Spirit Guardians', level: 3, school: 'Conjuration', range: 'Self (15-foot radius)', concentration: true, duration: 'Concentration, up to 10 minutes', attack: 'save', save: 'wis', damage: '3d8 radiant', description: 'You call forth spirits to protect you. They flit around you to a distance of 15 feet for the duration. An affected creature must make a Wisdom saving throw. On a failed save, the creature takes 3d8 radiant damage. On a successful save, the creature takes half as much damage.' },
];

test('buffs change the numbers: Bless adds a d4 on the map and on the sheet, Shield of Faith adds AC, Spirit Guardians follows its cleric', async () => {
  const { t, dice, base, add, sheet, attack } = await table();
  try {
    await sheet(t.sam, { classes: [{ name: 'Rogue', subclass: '', level: 5 }], abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 10 }, inventory: [RAPIER] });
    await sheet(t.alex, { classes: [{ name: 'Cleric', subclass: '', level: 5 }], abilities: { str: 10, dex: 10, con: 14, int: 10, wis: 16, cha: 10 }, spells: CLERIC_SPELLS });
    const sq = (col, row) => ({ x: col * 35 + 17.5, y: row * 35 + 17.5 });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, ...sq(1, 1) });
    const lyra = await add({ kind: 'pc', name: 'Lyra', user_id: t.alex.id, ...sq(1, 2) });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', ...sq(2, 1), hp: { current: 40, max: 40 }, stats: { text: GOBLIN } });
    const spells = (await t.request('GET', `${base}/tokens/${lyra.id}/actions`, { as: t.alex.token })).json().actions;
    const spell = (n) => spells.find((x) => x.name === n);
    assert.equal(spell('Spirit Guardians').aura, true);

    // Lyra blesses Thorin; his rapier attack is d20 10 + 6 + d4 4 = 20.
    const blessed = await attack({ attacker: lyra.id, action: spell('Bless').id, targets: [thorin.id] }, t.alex.token);
    assert.equal(blessed.statusCode, 200, blessed.body);
    const rapier = (await t.request('GET', `${base}/tokens/${thorin.id}/actions`, { as: t.sam.token })).json().actions.find((x) => x.name === 'Rapier');
    dice.next(10, 4, 5);
    const hit = (await attack({ attacker: thorin.id, action: rapier.id, target: goblin.id }, t.sam.token)).json().attack;
    assert.equal(hit.targets[0].attack.total, 20);
    assert.ok(hit.targets[0].notes.includes('Bless +1d4'), hit.targets[0].notes.join('; '));

    // His sheet knows, and a save rolled from it gets the d4 too.
    const got = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token })).json();
    assert.deepEqual(got.in_play.list.map((x) => x.name), ['Bless']);
    const save = (await t.request('POST', `/campaigns/${t.campaign.id}/roll`, { as: t.sam.token, body: { notation: '1d20+0', label: 'Wisdom save', test: { kind: 'save', ability: 'wis' } } })).json();
    assert.match(save.notation, /\+1d4$/);
    assert.ok(save.modules.includes('Bless +1d4'));
    // Not on a plain roll from the tray.
    assert.equal((await t.request('POST', `/campaigns/${t.campaign.id}/roll`, { as: t.sam.token, body: { notation: '1d20' } })).json().notation, '1d20');

    // Shield of Faith (it ends Bless: one concentration spell): the goblin needs 15 now, not 13.
    await attack({ attacker: lyra.id, action: spell('Shield of Faith').id, targets: [thorin.id] }, t.alex.token);
    dice.next(10, 3);
    const scimitar = (await attack({ attacker: goblin.id, action: 'stat:0', target: thorin.id })).json().attack;
    assert.equal(scimitar.targets[0].ac, 15);
    assert.equal(scimitar.targets[0].hit, false, '10 + 4 misses AC 15 (13 without it)');
    const inPlay = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet/in-play`, { as: t.sam.token })).json();
    assert.deepEqual([inPlay.list.map((x) => x.name), inPlay.effects.map((e) => [e.target, e.value])], [['Shield of Faith'], [['ac', 2]]]);

    // Spirit Guardians, wherever Lyra taps: it goes on her, catches the goblin, not Thorin (her side) nor herself.
    const tpl = (await t.request('POST', `${base}/templates`, { as: t.alex.token, body: { shape: 'circle', x: 500, y: 400, size: 15, label: 'Spirit Guardians' } })).json().template;
    dice.next(5, 5, 5, 1);
    const sg = await attack({ attacker: lyra.id, action: spell('Spirit Guardians').id, template: tpl.id }, t.alex.token);
    assert.equal(sg.statusCode, 200, sg.body);
    assert.deepEqual(sg.json().attack.targets.map((x) => x.name), ['Goblin']);
    let map = t.maps.get(t.campaign.id, sg.json().map.id);
    assert.deepEqual([map.templates[0].x, map.templates[0].y, map.templates[0].follows], [lyra.x, lyra.y, lyra.id]);
    // She walks off: it goes with her.
    const moved = await t.request('PATCH', `${base}/tokens/${lyra.id}`, { as: t.alex.token, body: sq(6, 6) });
    assert.equal(moved.statusCode, 200, moved.body);
    map = t.maps.get(t.campaign.id, sg.json().map.id);
    assert.deepEqual([map.templates[0].x, map.templates[0].y], [sq(6, 6).x, sq(6, 6).y]);
  } finally {
    await t.cleanup();
  }
});
