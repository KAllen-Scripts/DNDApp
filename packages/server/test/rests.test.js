/**
 * Rests and hit dice: players spend hit dice (rolled by the server, shared
 * like any roll) and take short rests; the DM calls short and long rests for
 * the party, which change the sheets, go out live, are archived and counted.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, createFakeLLM, fakeEmbedder } from './helpers.js';
import { createContext } from '../src/context.js';

const THORIN = {
  name: 'Thorin',
  classes: [{ name: 'Fighter', subclass: '', level: 3 }, { name: 'Wizard', subclass: '', level: 2 }],
  abilities: { str: 16, dex: 12, con: 14, int: 12, wis: 10, cha: 8 },
  hp: { current: 10, temp: 4 },
  hit_dice_spent: { 10: 3, 6: 1 },
  death_saves: { successes: 1, failures: 2 },
  spellcasting: { class: 'Wizard', slots_used: { 1: 2 }, pact_used: 0 },
};
// Fighter 3 / Wizard 2, Con +2: 10+2 + 2×(6+2) + 2×(4+2) = 40 hit points; hit dice 3d10 + 2d6.

const saveSheet = async (t, who, sheet) => {
  const res = await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: who.token, body: { sheet, version: 0 } });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
};
const sheetOf = async (t, who) => (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: who.token })).json();

test('spending a hit die: the server rolls it plus Constitution, heals up to the maximum, marks it spent, and shares the roll', async () => {
  const t = await setup();
  try {
    await saveSheet(t, t.sam, THORIN);
    const base = `/campaigns/${t.campaign.id}/sheet/hit-dice`;
    const res = await t.request('POST', base, { as: t.sam.token, body: { die: 6 } });
    assert.equal(res.statusCode, 200, res.body);
    const r = res.json();
    assert.equal(r.notation, '1d6+2');
    assert.ok(r.total >= 3 && r.total <= 8);
    assert.equal(r.healed, r.total);
    assert.equal(r.sheet.hp.current, 10 + r.total);
    assert.deepEqual(r.sheet.hit_dice_spent, { 10: 3, 6: 2 });
    assert.equal(r.version, 2);
    assert.equal(r.roll.label, 'Hit die (d6)');
    // It's in the roll log like any roll: Alex sees it.
    const alexLog = (await t.request('GET', `/campaigns/${t.campaign.id}/rolls`, { as: t.alex.token })).json().rolls;
    assert.deepEqual(alexLog.map((x) => x.label), ['Hit die (d6)']);
    // The archive says why the sheet changed.
    const lines = fs.readFileSync(path.join(t.archive.root, t.campaign.slug, 'character-sheets', `${t.sam.id}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse);
    assert.match(lines.at(-1).reason, /spent a d6 hit die/);

    // None left of that size, or a size they don't have: refused.
    assert.match((await t.request('POST', base, { as: t.sam.token, body: { die: 10 } })).json().error, /no d10 hit dice left/);
    assert.match((await t.request('POST', base, { as: t.sam.token, body: { die: 12 } })).json().error, /no d12/);
    assert.equal((await t.request('POST', base, { as: t.sam.token, body: { die: 7 } })).statusCode, 400);
    // The DM has no sheet, so no hit dice.
    assert.equal((await t.request('POST', base, { body: { die: 6 } })).statusCode, 403);

    // Healing stops at the maximum.
    await t.request('POST', base, { as: t.sam.token, body: { die: 6 } });
    const near = await sheetOf(t, t.sam);
    near.sheet.hp.current = 39;
    near.sheet.hit_dice_spent = {};
    await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: near });
    const capped = (await t.request('POST', base, { as: t.sam.token, body: { die: 10, visibility: 'self' } })).json();
    assert.equal(capped.sheet.hp.current, 40);
    assert.equal(capped.healed, 1);
    assert.equal(capped.roll.visibility, 'self');
  } finally {
    await t.cleanup();
  }
});

test("a player's short rest brings back Pact Magic slots and nothing else", async () => {
  const t = await setup();
  try {
    await saveSheet(t, t.alex, { name: 'Lyra', classes: [{ name: 'Warlock', level: 3 }], hp: { current: 5 }, spellcasting: { class: 'Warlock', pact_used: 2 } });
    const res = await t.request('POST', `/campaigns/${t.campaign.id}/sheet/short-rest`, { as: t.alex.token });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().sheet.spellcasting.pact_used, 0);
    assert.equal(res.json().sheet.hp.current, 5);
    assert.equal((await t.request('POST', `/campaigns/${t.campaign.id}/sheet/short-rest`)).statusCode, 403);
  } finally {
    await t.cleanup();
  }
});

test('the DM calls a long rest: sheets restored (2014: half the hit dice back), players hear it live, archived, counted, restored', async () => {
  const t = await setup();
  try {
    await saveSheet(t, t.sam, THORIN);
    await saveSheet(t, t.alex, { name: 'Lyra', classes: [{ name: 'Rogue', level: 2 }], hp: { current: 0 } });
    const base = `/campaigns/${t.campaign.id}/rests`;
    // Only the DM calls rests.
    assert.equal((await t.request('POST', base, { as: t.sam.token, body: { kind: 'long' } })).statusCode, 403);
    const heard = [];
    t.rests.events.on('rest', (r) => heard.push(r));

    const res = await t.request('POST', base, { body: { kind: 'long' } });
    assert.equal(res.statusCode, 201, res.body);
    const rest = res.json();
    assert.equal(rest.kind, 'long');
    assert.equal(rest.edition, '2014');
    assert.deepEqual(rest.user_ids.sort(), [t.sam.id, t.alex.id].sort());
    // Lyra was at 0 hit points: under the 2014 rules she gets nothing from it.
    assert.deepEqual(rest.skipped, [t.alex.id]);
    assert.equal(heard.length, 1);
    assert.equal(heard[0].campaign_id, t.campaign.id);

    const thorin = (await sheetOf(t, t.sam)).sheet;
    assert.equal(thorin.hp.current, 40);
    assert.equal(thorin.hp.temp, null);
    assert.deepEqual(thorin.death_saves, { successes: 0, failures: 0 });
    assert.deepEqual(thorin.spellcasting.slots_used, {});
    // 5 hit dice in all, so 2 come back, the biggest first: of 3d10 and 1d6 spent, 1d10 and 1d6 stay spent.
    assert.deepEqual(thorin.hit_dice_spent, { 10: 1, 6: 1 });
    assert.equal((await sheetOf(t, t.alex)).sheet.hp.current, 0);

    // A short rest for Sam only.
    const short = (await t.request('POST', base, { body: { kind: 'short', to: [t.sam.id] } })).json();
    assert.deepEqual(short.user_ids, [t.sam.id]);
    // Not a player in this campaign: refused.
    assert.equal((await t.request('POST', base, { body: { kind: 'long', to: [t.dm.id] } })).statusCode, 400);

    // Anyone in the campaign can see the list; counting is for things like merchants restocking.
    const list = (await t.request('GET', base, { as: t.alex.token })).json();
    assert.deepEqual(list.rests.map((r) => r.kind), ['short', 'long']);
    // Who got nothing (at 0 hit points, from a private sheet): only the DM and that player are told.
    assert.deepEqual(list.rests[1].skipped, [t.alex.id]);
    assert.deepEqual((await t.request('GET', base, { as: t.sam.token })).json().rests[1].skipped, []);
    assert.deepEqual((await t.request('GET', base)).json().rests[1].skipped, [t.alex.id]);
    assert.equal(list.edition, '2014');
    assert.equal(t.rests.count(t.campaign.id), 1);
    assert.equal(t.rests.count(t.campaign.id, { kind: 'short' }), 1);
    assert.equal(t.rests.count(t.campaign.id, { since: rest.at }), 0);

    // Archived, and back after losing the database.
    const ctx = await createContext({ config: t.config, paths: { archive: t.archive.root, db: path.join(t.dir, 'fresh.sqlite'), models: path.join(t.dir, 'models') }, llm: createFakeLLM(), embedder: fakeEmbedder, log: { error() {} } });
    try {
      const cid = ctx.db.prepare('SELECT id FROM campaigns WHERE slug = ?').get(t.campaign.slug).id;
      assert.deepEqual(ctx.rests.list(cid).map((r) => r.id), [short.id, rest.id]);
      assert.equal(ctx.rests.count(cid), 1);
    } finally {
      ctx.jobs.stop();
      ctx.db.close();
    }
  } finally {
    await t.cleanup();
  }
});

test('2024 rules (REST_RULES or a 2024 Player\'s Handbook): every hit die back, and a character at 0 hit points rests too', async () => {
  const t = await setup({ config: { sheets: { aiPerHour: 60, restRules: '2024' } } });
  try {
    await saveSheet(t, t.sam, THORIN);
    await saveSheet(t, t.alex, { name: 'Lyra', classes: [{ name: 'Rogue', level: 2 }], hp: { current: 0 } });
    const rest = (await t.request('POST', `/campaigns/${t.campaign.id}/rests`, { body: { kind: 'long' } })).json();
    assert.equal(rest.edition, '2024');
    assert.deepEqual(rest.skipped, []);
    assert.deepEqual((await sheetOf(t, t.sam)).sheet.hit_dice_spent, {});
    assert.equal((await sheetOf(t, t.alex)).sheet.hp.current, 13);
  } finally {
    await t.cleanup();
  }
});

test("the campaign's rules edition (the DM's setting) wins over REST_RULES and the books", async () => {
  const t = await setup({ config: { sheets: { aiPerHour: 60, restRules: '2024' } } });
  try {
    await saveSheet(t, t.alex, { name: 'Lyra', classes: [{ name: 'Rogue', level: 2 }], hp: { current: 0 } });
    t.store.setSettings(t.campaign.id, { edition: '2014' });
    assert.equal((await t.request('GET', `/campaigns/${t.campaign.id}/rests`)).json().edition, '2014');
    const rest = (await t.request('POST', `/campaigns/${t.campaign.id}/rests`, { body: { kind: 'long' } })).json();
    assert.equal(rest.edition, '2014');
    assert.deepEqual(rest.skipped, [t.alex.id], 'at 0 hit points under the 2014 rules');
    // Back to "not chosen": REST_RULES again.
    assert.equal((await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { edition: null } })).json().edition, null);
    assert.equal((await t.request('GET', `/campaigns/${t.campaign.id}/rests`)).json().edition, '2024');
    assert.equal((await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { edition: '5e' } })).statusCode, 400);
  } finally {
    await t.cleanup();
  }
});

test('rests go out live: each player hears the ones that include them, the DM hears every one', async () => {
  const t = await setup();
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = t.app.server.address();
  const open = async (token) => {
    const res = await fetch(`http://127.0.0.1:${port}/campaigns/${t.campaign.id}/live`, { headers: { authorization: `Bearer ${token}` } });
    return { reader: res.body.pipeThrough(new TextDecoderStream()).getReader(), text: '' };
  };
  const read = async (s) => {
    const deadline = Date.now() + 200;
    while (Date.now() < deadline) {
      s.pending ??= s.reader.read();
      const chunk = await Promise.race([s.pending, new Promise((r) => setTimeout(() => r(null), deadline - Date.now()))]);
      if (!chunk) break;
      s.pending = null;
      if (chunk.done) break;
      s.text += chunk.value;
    }
    return [...s.text.matchAll(/event: rest\ndata: (.*)\n/g)].map((m) => JSON.parse(m[1]));
  };
  const alex = await open(t.alex.token);
  const dm = await open(t.dmToken);
  try {
    await t.request('POST', `/campaigns/${t.campaign.id}/rests`, { body: { kind: 'short', to: [t.sam.id] } });
    await t.request('POST', `/campaigns/${t.campaign.id}/rests`, { body: { kind: 'long' } });
    assert.deepEqual((await read(alex)).map((r) => r.kind), ['long']);
    const dmHeard = await read(dm);
    assert.deepEqual(dmHeard.map((r) => r.kind), ['short', 'long']);
    assert.equal(dmHeard[0].campaign_id, undefined);
  } finally {
    await alex.reader.cancel();
    await dm.reader.cancel();
    await t.cleanup();
  }
});

test('class features: Second Wind is rolled by the server and heals; rests the DM calls give uses back; the DM sees uses left', async () => {
  const t = await setup();
  try {
    // Fighter 3 / Wizard 2 with a Lucky row of their own: Second Wind is 1d10+3.
    await saveSheet(t, t.sam, { ...THORIN, class_features: { spent: { action_surge: 1 }, custom: [{ id: 'custom-lucky', name: 'Lucky', max: 3, recharge: 'long' }] } });
    const use = (as, id) => t.request('POST', `/campaigns/${t.campaign.id}/sheet/features/use`, { as: as.token, body: { id } });
    const res = await use(t.sam, 'second_wind');
    assert.equal(res.statusCode, 200, res.body);
    const r = res.json();
    assert.equal(r.notation, '1d10+3');
    assert.equal(r.roll.label, 'Second Wind');
    assert.equal(r.sheet.hp.current, 10 + r.healed);
    assert.equal(r.sheet.class_features.spent.second_wind, 1);
    assert.match((await use(t.sam, 'second_wind')).json().error, /no Second Wind left/);
    assert.match((await use(t.sam, 'action_surge')).json().error, /isn't one of your class features that heals/);
    assert.equal((await use(t, 'second_wind')).statusCode, 403, 'the DM has no sheet');

    // The DM sees what's left (and nothing else of the sheet).
    const sam = async () => (await t.request('GET', `/campaigns/${t.campaign.id}/gear/equipped`)).json().players.find((p) => p.name === 'Sam');
    assert.deepEqual((await sam()).features.map((f) => [f.name, f.left, f.max]), [['Second Wind', 0, 1], ['Action Surge', 0, 1], ['Arcane Recovery', 1, 1], ['Lucky', 3, 3]]);

    // A short rest the DM calls gives Second Wind and Action Surge back; Lucky waits for a long rest.
    await t.sheets.save(t.campaign.id, t.sam.id, { ...(await sheetOf(t, t.sam)).sheet, class_features: { spent: { second_wind: 1, action_surge: 1, 'custom-lucky': 2 }, custom: [{ id: 'custom-lucky', name: 'Lucky', max: 3, recharge: 'long' }] } });
    await t.request('POST', `/campaigns/${t.campaign.id}/rests`, { body: { kind: 'short' } });
    assert.deepEqual((await sheetOf(t, t.sam)).sheet.class_features.spent, { 'custom-lucky': 2 });
    await t.request('POST', `/campaigns/${t.campaign.id}/rests`, { body: { kind: 'long' } });
    assert.deepEqual((await sheetOf(t, t.sam)).sheet.class_features.spent, {});
  } finally {
    await t.cleanup();
  }
});

test('subclass features: Combat Wild Shape heals the form with a spell slot, Portent keeps its d20s, Wholeness of Body heals a set number', async () => {
  const t = await setup();
  try {
    const use = (body) => t.request('POST', `/campaigns/${t.campaign.id}/sheet/features/use`, { as: t.sam.token, body });
    // A Circle of the Moon druid 4 (2014 rules) in a wolf form at 3 of 11 hit points.
    await saveSheet(t, t.sam, {
      name: 'Ash', classes: [{ name: 'Druid', subclass: 'Circle of the Moon', level: 4 }], abilities: { str: 10, dex: 12, con: 12, int: 10, wis: 16, cha: 10 }, hp: { current: 20, temp: null },
      wild_shape: { forms: [{ id: 'wolf', name: 'Wolf', cr: '1/4', ac: 13, hp_max: 11 }], active: { form: 'wolf', hp: 3, uses: 1 } },
    });
    let res = await use({ id: 'combat_wild_shape', slot: 1 });
    assert.equal(res.statusCode, 200, res.body);
    let r = res.json();
    assert.equal(r.notation, '1d8');
    assert.equal(r.sheet.spellcasting.slots_used[1], 1);
    assert.equal(r.sheet.wild_shape.active.hp, Math.min(11, 3 + r.total), 'the form heals, not the druid');
    assert.equal(r.sheet.hp.current, 20);
    assert.match((await use({ id: 'combat_wild_shape', slot: 3 })).json().error, /no level 3 spell slots left/);
    assert.match((await use({ id: 'combat_wild_shape' })).json().error, /Pick the level/);

    // A diviner keeps two d20s; a long rest clears them.
    await t.sheets.save(t.campaign.id, t.sam.id, { name: 'Vell', classes: [{ name: 'Wizard', subclass: 'Divination', level: 2 }], abilities: { str: 8, dex: 12, con: 12, int: 16, wis: 10, cha: 10 } });
    r = (await use({ id: 'portent' })).json();
    assert.equal(r.notation, '2d20');
    assert.equal(r.rolled_numbers.length, 2);
    assert.deepEqual((await sheetOf(t, t.sam)).sheet.class_features.rolled.portent, r.rolled_numbers);
    await t.request('POST', `/campaigns/${t.campaign.id}/rests`, { body: { kind: 'long' } });
    assert.deepEqual((await sheetOf(t, t.sam)).sheet.class_features.rolled, {});

    // Way of the Open Hand 6 (2014): 18 hit points, no dice.
    await t.sheets.save(t.campaign.id, t.sam.id, { name: 'Lin', classes: [{ name: 'Monk', subclass: 'Open Hand', level: 6 }], abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 14, cha: 10 }, hp: { current: 1, temp: null } });
    r = (await use({ id: 'wholeness_of_body' })).json();
    assert.equal(r.roll, undefined, 'nothing to roll');
    assert.equal(r.sheet.hp.current, 19);
    assert.equal(r.sheet.class_features.spent.wholeness_of_body, 1);
  } finally {
    await t.cleanup();
  }
});

test('potions: drinking one is rolled by the server, heals and uses it up; one that doesn\'t heal is refused', async () => {
  const t = await setup();
  try {
    await saveSheet(t, t.sam, { ...THORIN, inventory: [{ id: 'p1', name: 'Potion of Healing', kind: 'potion', qty: 2, heal: '2d4+2' }, { id: 'r1', name: 'Rope', kind: 'gear' }] });
    const drink = (id, as = t.sam) => t.request('POST', `/campaigns/${t.campaign.id}/sheet/gear/drink`, { as: as.token, body: { id } });
    const res = await drink('p1');
    assert.equal(res.statusCode, 200, res.body);
    const r = res.json();
    assert.equal(r.notation, '2d4+2');
    assert.equal(r.roll.label, 'Potion of Healing: healing');
    assert.ok(r.healed >= 4 && r.healed <= 10);
    assert.equal(r.sheet.hp.current, 10 + r.healed);
    assert.deepEqual(r.sheet.inventory.map((g) => [g.name, g.qty]), [['Potion of Healing', 1], ['Rope', 1]]);
    assert.equal((await drink('p1')).statusCode, 200);
    assert.match((await drink('p1')).json().error, /isn't in your inventory/);
    assert.match((await drink('r1')).json().error, /doesn't heal/);
    assert.equal((await drink('p1', t)).statusCode, 403, 'the DM has no sheet');
  } finally {
    await t.cleanup();
  }
});

test('regression: casting a spell from the sheet spends a spell slot (pact if that is all there is); cantrips, a slot too low and none left are refused', async () => {
  const t = await setup();
  try {
    const spells = [
      { id: 'sp1', name: 'Shield', level: 1 },
      { id: 'sp2', name: 'Fire Bolt', level: 0 },
    ];
    await saveSheet(t, t.sam, { ...THORIN, spells });
    const cast = (body) => t.request('POST', `/campaigns/${t.campaign.id}/sheet/spells/cast`, { as: t.sam.token, body });
    // Wizard 2: three 1st-level slots, two used.
    let res = await cast({ id: 'sp1' });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().level, 1);
    assert.equal(res.json().used, 'slot');
    assert.equal(res.json().sheet.spellcasting.slots_used[1], 3);
    assert.equal((await sheetOf(t, t.sam)).sheet.spellcasting.slots_used[1], 3);
    const lines = fs.readFileSync(path.join(t.archive.root, t.campaign.slug, 'character-sheets', `${t.sam.id}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse);
    assert.match(lines.at(-1).reason, /cast Shield \(1st-level slot\)/);
    assert.match((await cast({ id: 'sp1' })).json().error, /No 1st-level spell slots left/);
    assert.match((await cast({ id: 'sp1', slot: 2 })).json().error, /No 2nd-level/);
    assert.match((await cast({ id: 'sp2' })).json().error, /cantrip/);
    assert.equal((await cast({ id: 'nope' })).statusCode, 400);
    assert.equal((await t.request('POST', `/campaigns/${t.campaign.id}/sheet/spells/cast`, { body: { id: 'sp1' } })).statusCode, 403, 'the DM has no sheet');

    // A warlock 3 has two 2nd-level pact slots: a 1st-level spell cast at 2nd uses one.
    await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...THORIN, classes: [{ name: 'Warlock', subclass: '', level: 3 }], spellcasting: { class: 'Warlock', slots_used: {}, pact_used: 0 }, spells: [{ id: 'hx', name: 'Hex', level: 1 }] }, version: 2 } });
    res = await cast({ id: 'hx', slot: 2 });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().used, 'pact');
    assert.equal(res.json().sheet.spellcasting.pact_used, 1);
  } finally {
    await t.cleanup();
  }
});

test('death saves: the server rolls one at 0 hit points and ticks the pips; refused when up, stable or dead', async () => {
  const t = await setup();
  try {
    const base = `/campaigns/${t.campaign.id}/sheet/death-save`;
    await saveSheet(t, t.sam, { ...THORIN, hp: { current: 0, temp: null }, death_saves: { successes: 0, failures: 1 } });
    const res = await t.request('POST', base, { as: t.sam.token, body: {} });
    assert.equal(res.statusCode, 200, res.body);
    const r = res.json();
    assert.equal(r.roll.label, 'Death save');
    const ds = r.sheet.death_saves;
    if (r.natural === 20) assert.deepEqual([r.sheet.hp.current, ds.failures, r.death_save.result], [1, 0, 'up']);
    else if (r.natural === 1) assert.deepEqual([ds.failures, r.death_save.result], [3, 'dead']);
    else if (r.total >= 10) assert.deepEqual([ds.successes, ds.failures], [1, 1]);
    else assert.deepEqual([ds.successes, ds.failures], [0, 2]);
    // Up, stable or dead: nothing to roll.
    await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...r.sheet, hp: { current: 5, temp: null } }, version: r.version } });
    assert.match((await t.request('POST', base, { as: t.sam.token, body: {} })).json().error, /not at 0 hit points/);
    let now = await sheetOf(t, t.sam);
    await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...now.sheet, hp: { current: 0, temp: null }, death_saves: { successes: 3, failures: 0 } }, version: now.version } });
    assert.match((await t.request('POST', base, { as: t.sam.token, body: {} })).json().error, /stable/);
    now = await sheetOf(t, t.sam);
    await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...now.sheet, death_saves: { successes: 0, failures: 3 } }, version: now.version } });
    assert.match((await t.request('POST', base, { as: t.sam.token, body: {} })).json().error, /dead/);
    // The DM has no sheet.
    assert.equal((await t.request('POST', base, { body: {} })).statusCode, 403);
    // The DM switches the dying rules off: it's only a roll, the pips stay as they are.
    assert.equal((await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { dying: { on: false } } })).json().dying.on, false);
    now = await sheetOf(t, t.sam);
    await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...now.sheet, death_saves: { successes: 0, failures: 0 } }, version: now.version } });
    const off = (await t.request('POST', base, { as: t.sam.token, body: {} })).json();
    assert.equal(off.death_save, null);
    assert.deepEqual((await sheetOf(t, t.sam)).sheet.death_saves, { successes: 0, failures: 0 });
  } finally {
    await t.cleanup();
  }
});
