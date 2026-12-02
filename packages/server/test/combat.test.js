/**
 * Fights on a map (initiative and turns) and spell templates (areas of
 * effect): who may do what, what players see, and the archive.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, createFakeLLM, terrain } from './helpers.js';

const readOut = { readable: true, kind: 'battle', name: 'Cave', description: '', grid: { visible: true, columns: 20, rows: 14 }, scale: { distance: null, unit: null, per: null }, notes: '' };

/** A shown 700 x 490 map with a 35 px grid, 5 ft squares. */
async function shownMap(t) {
  const png = await terrain(700, 490, { size: 35 });
  const res = await t.request('POST', `/campaigns/${t.campaign.id}/maps`, { body: { read: true, filename: 'cave.png', data: png.toString('base64') } });
  const id = res.json().id;
  for (let i = 0; t.maps.get(t.campaign.id, id).reading.status === 'pending'; i++) await new Promise((r) => setTimeout(r, 10));
  const base = `/campaigns/${t.campaign.id}/maps/${id}`;
  await t.request('PATCH', base, { body: { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } } });
  const add = async (body) => (await t.request('POST', `${base}/tokens`, { body })).json().token;
  return { id, base, add };
}

const GOBLIN = '**Goblin**\n\n| STR | DEX | CON | INT | WIS | CHA |\n|---|---|---|---|---|---|\n| 8 (-1) | 14 (+2) | 10 (+0) | 10 (+0) | 8 (-1) | 8 (-1) |';

test('initiative: the DM starts a fight (enemies roll with their Dex), players roll with their sheet, turns go round', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const { base, add } = await shownMap(t);
    // Sam's sheet: Dex 16 gives +3 initiative.
    const sheet = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token })).json();
    await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...sheet.sheet, abilities: { ...sheet.sheet.abilities, dex: 16 } }, version: sheet.version } });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 122.5, y: 52.5, stats: { text: GOBLIN } });
    const lurker = await add({ kind: 'enemy', name: 'Lurker', x: 192.5, y: 52.5, hidden: true });
    const fight = (body, as) => t.request('POST', `${base}/combat`, { body, as });

    // Only the DM starts one; nothing to do before it's started.
    assert.equal((await fight({ action: 'start' }, t.sam.token)).statusCode, 403);
    assert.equal((await fight({ action: 'next' })).statusCode, 400);

    const started = (await fight({ action: 'start' })).json();
    assert.equal(started.map.combat.round, 1);
    assert.equal(started.map.combat.turn, null);
    const goblinRoll = started.rolls.find((r) => r.id === goblin.id);
    assert.equal(goblinRoll.mod, 2); // from the stat block's table
    assert.ok(goblinRoll.d20 >= 1 && goblinRoll.d20 <= 20 && goblinRoll.total === goblinRoll.d20 + 2);
    assert.equal(started.rolls.find((r) => r.id === lurker.id).mod, 0); // no stat block
    assert.equal(started.rolls.some((r) => r.id === thorin.id), false); // players roll their own
    assert.equal(started.map.combat.entries.at(-1).id, thorin.id); // not rolled yet: last

    // Sam sees only what Thorin can see: not the hidden lurker.
    const seen = (await t.request('GET', base, { as: t.sam.token })).json();
    assert.deepEqual(seen.combat.entries.map((e) => e.id).sort(), [thorin.id, goblin.id].sort());

    // Sam can't roll for the goblin, or move the turn on; he rolls for Thorin once.
    assert.equal((await fight({ action: 'roll', id: goblin.id }, t.sam.token)).statusCode, 403); // not his token
    const rolled = await fight({ action: 'roll', id: thorin.id }, t.sam.token);
    assert.equal(rolled.statusCode, 200, rolled.body);
    const [r] = rolled.json().rolls;
    assert.equal(r.mod, 3);
    assert.equal((await fight({ action: 'roll', id: thorin.id }, t.sam.token)).json().error, 'You already rolled initiative.');
    // Or he types what he rolled at the table.
    assert.equal((await fight({ action: 'set', id: thorin.id, init: 30 }, t.sam.token)).statusCode, 200);
    assert.equal((await fight({ action: 'next' }, t.sam.token)).statusCode, 403); // not his turn (nobody's yet)

    // The DM types the others' rolls so the order is known: Thorin 30, goblin 20, lurker 10.
    await fight({ action: 'set', id: goblin.id, init: 20 });
    await fight({ action: 'set', id: lurker.id, init: 10 });
    let c = (await fight({ action: 'next' })).json().map.combat;
    assert.deepEqual([c.round, c.turn], [1, thorin.id]);
    // On his own turn, Sam ends it.
    c = (await fight({ action: 'next' }, t.sam.token)).json().map.combat;
    assert.deepEqual([c.round, c.turn], [1, goblin.id]);
    c = (await fight({ action: 'next' })).json().map.combat;
    assert.equal(c.turn, lurker.id);
    // While it's the hidden lurker's turn, Sam isn't told whose it is.
    const theirs = (await t.request('GET', base, { as: t.sam.token })).json().combat;
    assert.equal(theirs.turn, null);
    assert.equal(theirs.turn_unseen, true);
    // Back a turn, then forward past the end: round 2 starts at the top.
    c = (await fight({ action: 'prev' })).json().map.combat;
    assert.equal(c.turn, goblin.id);
    for (let i = 0; i < 2; i++) c = (await fight({ action: 'next' })).json().map.combat;
    assert.deepEqual([c.round, c.turn], [2, thorin.id]);
    // Back past the top returns to round 1's last turn.
    c = (await fight({ action: 'prev' })).json().map.combat;
    assert.deepEqual([c.round, c.turn], [1, lurker.id]);
    c = (await fight({ action: 'next' })).json().map.combat;

    // Removing a token whose turn it is passes the turn on; it leaves the order.
    await t.request('DELETE', `${base}/tokens/${thorin.id}`);
    c = (await t.request('GET', base)).json().combat;
    assert.equal(c.entries.length, 2);
    assert.deepEqual([c.round, c.turn], [2, goblin.id]);

    // The DM types a roll, takes a token out, adds it back (not rolled), and rolls for it.
    assert.equal((await fight({ action: 'set', id: goblin.id, init: 1 })).json().map.combat.entries.at(-1).id, goblin.id);
    assert.equal((await fight({ action: 'remove', id: goblin.id })).json().map.combat.entries.length, 1);
    c = (await fight({ action: 'add', ids: [goblin.id] })).json().map.combat;
    assert.deepEqual(c.entries.at(-1), { id: goblin.id, init: null, mod: null, moved: 0, used: [] });
    const all = (await fight({ action: 'roll' })).json();
    assert.deepEqual(all.rolls.map((x) => x.id), [goblin.id]); // only those not rolled yet

    // Ending it.
    assert.equal((await fight({ action: 'end' })).json().map.combat, null);

    // All archived with the map.
    const lines = fs.readFileSync(path.join(t.paths.archive, t.campaign.slug, 'maps', (await t.request('GET', base)).json().id, 'changes.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(lines.some((l) => l.reason === 'fight started'));
    assert.ok(lines.some((l) => l.reason === 'fight ended'));
  } finally {
    await t.cleanup();
  }
});

test('initiative from the dice (the sheet or the map): it goes into every fight waiting for your character, and is a shared roll', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const { base, add } = await shownMap(t);
    const sheet = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token })).json();
    await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...sheet.sheet, abilities: { ...sheet.sheet.abilities, dex: 16 } }, version: sheet.version } });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const mira = await add({ kind: 'pc', name: 'Mira', user_id: t.alex.id, x: 122.5, y: 52.5 });
    const roll = (body, as = t.sam.token) => t.request('POST', `/campaigns/${t.campaign.id}/roll`, { body, as });

    // No fight: just a roll. A roll needs dice unless it's initiative.
    assert.equal((await roll({ mode: 'normal' })).statusCode, 400);
    const plain = (await roll({ initiative: true })).json();
    assert.equal(plain.notation, '1d20+3'); // d20 + the sheet's initiative
    assert.equal(plain.initiative.length, 0);
    assert.equal(plain.roll.label, 'Initiative');

    await t.request('POST', `${base}/combat`, { body: { action: 'start' } });
    // Not an initiative roll: the fight still waits.
    await roll({ notation: '1d20+3', label: 'Stealth' });
    assert.equal(t.maps.get(t.campaign.id, (await t.request('GET', base)).json().id).combat.entries.find((e) => e.id === thorin.id).init, null);

    // From the sheet (its own number), shared with the party, into the fight; only Thorin's entry.
    const res = (await roll({ notation: '1d20+3', label: 'Initiative', initiative: true })).json();
    assert.deepEqual(res.initiative, [{ map_id: res.initiative[0].map_id, map: 'Cave', token_id: thorin.id, name: 'Thorin' }]);
    let combat = (await t.request('GET', base)).json().combat;
    assert.deepEqual(combat.entries.find((e) => e.id === thorin.id), { id: thorin.id, init: res.total, mod: 3, moved: 0, used: [] });
    assert.equal(combat.entries.find((e) => e.id === mira.id).init, null);
    const seen = (await t.request('GET', `/campaigns/${t.campaign.id}/rolls`, { as: t.alex.token })).json().rolls;
    assert.equal(seen[0].label, 'Initiative');
    assert.equal(seen[0].result.total, res.total);

    // Once rolled, another initiative roll doesn't change it (only the DM rolls again).
    const again = (await roll({ notation: '1d20+3', initiative: true })).json();
    assert.equal(again.initiative.length, 0);
    combat = (await t.request('GET', base)).json().combat;
    assert.equal(combat.entries.find((e) => e.id === thorin.id).init, res.total);

    // Damage dice don't count as initiative.
    const dmg = (await roll({ notation: '2d6+3', initiative: true }, t.alex.token)).json();
    assert.equal(dmg.initiative, undefined);
    // Alex's roll with advantage: the modifier is what's added to the kept die.
    const adv = (await roll({ notation: '1d20+1', mode: 'advantage', initiative: true }, t.alex.token)).json();
    combat = (await t.request('GET', base)).json().combat;
    assert.deepEqual(combat.entries.find((e) => e.id === mira.id), { id: mira.id, init: adv.total, mod: 1, moved: 0, used: [] });
    assert.equal(adv.natural + 1, adv.total);
  } finally {
    await t.cleanup();
  }
});

test('templates: anyone places areas of effect; only their owner or the DM changes them; fog hides others\' from players', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const { base, add } = await shownMap(t);
    await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const place = (body, as) => t.request('POST', `${base}/templates`, { body, as });

    const res = await place({ shape: 'circle', x: 70, y: 70, size: 20, label: 'Fireball' }, t.sam.token);
    assert.equal(res.statusCode, 201, res.body);
    const fireball = res.json().template;
    assert.equal(fireball.user_id, t.sam.id);
    assert.equal(fireball.color, '#e8743b');
    const cone = (await place({ shape: 'cone', x: 600, y: 400, angle: 90, size: 15, label: 'Breath' })).json().template;

    // Alex sees both, but can only change the DM's and Sam's if he placed them: he didn't.
    assert.equal((await t.request('GET', base, { as: t.alex.token })).json().templates.length, 2);
    assert.equal((await t.request('PATCH', `${base}/templates/${fireball.id}`, { as: t.alex.token, body: { x: 10 } })).statusCode, 403);
    assert.equal((await t.request('DELETE', `${base}/templates/${cone.id}`, { as: t.sam.token })).statusCode, 403);
    // Sam turns and moves his own; bad shapes are refused.
    const moved = (await t.request('PATCH', `${base}/templates/${fireball.id}`, { as: t.sam.token, body: { x: 140, angle: 450 } })).json().template;
    assert.deepEqual([moved.x, moved.angle], [140, 90]);
    assert.equal((await place({ shape: 'star', x: 1, y: 1, size: 5 }, t.sam.token)).statusCode, 400);

    // With fog on, players only get templates whose point of origin they can see (and their own).
    await t.request('PATCH', `${base}/fog`, { body: { enabled: true, add: { op: 'reveal', x: 0, y: 0, w: 350, h: 245 } } });
    assert.deepEqual((await t.request('GET', base, { as: t.alex.token })).json().templates.map((x) => x.id), [fireball.id]);
    await t.request('PATCH', `${base}/fog`, { body: { reset: 'cover' } });
    assert.deepEqual((await t.request('GET', base, { as: t.sam.token })).json().templates.map((x) => x.id), [fireball.id]);
    assert.deepEqual((await t.request('GET', base, { as: t.alex.token })).json().templates, []);

    // The DM removes anyone's.
    assert.equal((await t.request('DELETE', `${base}/templates/${fireball.id}`)).statusCode, 200);
    assert.deepEqual((await t.request('GET', base)).json().templates.map((x) => x.id), [cone.id]);
  } finally {
    await t.cleanup();
  }
});

test('movement: paths with waypoints, walls checked on every leg, speed used per turn (double in difficult terrain)', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const { base, add } = await shownMap(t);
    const sheet = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token })).json();
    await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...sheet.sheet, race: 'Hill Dwarf' }, version: sheet.version } });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 17.5, y: 17.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 612.5, y: 402.5, stats: { text: GOBLIN, speed: '30 ft.' } });
    const view = async (as) => (await t.request('GET', base, { as })).json();
    // How far each walks: the sheet (a dwarf: 25), the stat block, or what the DM sets.
    assert.equal((await view(t.sam.token)).tokens.find((x) => x.id === thorin.id).move_speed, 25);
    assert.equal((await view()).tokens.find((x) => x.id === goblin.id).move_speed, 30);

    // Difficult terrain is the DM's; players get the areas they can see.
    assert.equal((await t.request('PATCH', `${base}/terrain`, { as: t.sam.token, body: { add: { points: [[0, 0], [1, 0], [1, 1]] } } })).statusCode, 403);
    const area = (await t.request('PATCH', `${base}/terrain`, { body: { add: { points: [[105, 0], [175, 0], [175, 490], [105, 490]] } } })).json().terrain[0];
    assert.equal((await view(t.sam.token)).terrain.length, 1);

    // A wall down column 2 with a gap at the bottom: a straight move is refused, a path round it isn't.
    await t.request('PATCH', `${base}/walls`, { body: { add: { x1: 70, y1: 0, x2: 70, y2: 420 } } });
    const move = (body) => t.request('PATCH', `${base}/tokens/${thorin.id}`, { as: t.sam.token, body });
    assert.equal((await move({ x: 87.5, y: 17.5 })).statusCode, 400);
    assert.equal((await move({ x: 87.5, y: 17.5, path: [[17.5, 437.5], [87.5, 437.5]] })).statusCode, 200);

    // In a fight, moving counts against the turn; a new turn starts at nothing.
    await t.request('POST', `${base}/combat`, { body: { action: 'start' } });
    await t.request('POST', `${base}/combat`, { body: { action: 'set', id: thorin.id, init: 20 } });
    await t.request('POST', `${base}/combat`, { body: { action: 'set', id: goblin.id, init: 10 } });
    await t.request('POST', `${base}/combat`, { body: { action: 'next' } });
    await move({ x: 192.5, y: 17.5 }); // 3 squares, two of them difficult: 5 squares
    const moved = (await view(t.sam.token)).combat.entries.find((e) => e.id === thorin.id).moved;
    assert.equal(moved, 25);
    await t.request('POST', `${base}/combat`, { body: { action: 'next' } });
    await t.request('POST', `${base}/combat`, { body: { action: 'next' } });
    assert.equal((await view()).combat.entries.find((e) => e.id === thorin.id).moved, 0);

    await t.request('PATCH', `${base}/terrain`, { body: { remove: area.id } });
    assert.deepEqual((await view()).terrain, []);
  } finally {
    await t.cleanup();
  }
});

test('surprise: 2014 passes over a surprised creature in round 1; 2024 rolls its initiative with disadvantage', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const { base, add } = await shownMap(t);
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 122.5, y: 52.5, stats: { text: GOBLIN } });
    const wolf = await add({ kind: 'enemy', name: 'Wolf', x: 192.5, y: 52.5 });
    const fight = async (body, as) => (await t.request('POST', `${base}/combat`, { body, as })).json();

    // 2014: the goblin's caught napping.
    let res = await fight({ action: 'start', surprised: [goblin.id] });
    assert.equal(res.map.combat.entries.find((e) => e.id === goblin.id).surprised, true);
    assert.equal(res.map.combat.entries.find((e) => e.id === wolf.id).surprised, undefined);
    // Fix the order: goblin 20, Thorin 15, wolf 10.
    await fight({ action: 'set', id: goblin.id, init: 20 });
    await fight({ action: 'set', id: thorin.id, init: 15 });
    await fight({ action: 'set', id: wolf.id, init: 10 });
    res = await fight({ action: 'next' });
    assert.equal(res.map.combat.turn, thorin.id, "the goblin's first turn is passed over");
    assert.match(res.notes.join(' '), /Surprised, so no turn this round: Goblin/);
    assert.equal(res.map.combat.entries.find((e) => e.id === goblin.id).surprised, undefined, 'its surprise is over');
    await fight({ action: 'next' });
    res = await fight({ action: 'next' });
    assert.deepEqual([res.map.combat.round, res.map.combat.turn], [2, goblin.id], 'round 2: the goblin acts');
    await fight({ action: 'end' });

    // The DM marks one surprised after starting (only in round 1).
    res = await fight({ action: 'start' });
    res = await fight({ action: 'surprise', id: wolf.id, surprised: true });
    assert.equal(res.map.combat.entries.find((e) => e.id === wolf.id).surprised, true);
    res = await fight({ action: 'surprise', id: wolf.id, surprised: false });
    assert.equal(res.map.combat.entries.find((e) => e.id === wolf.id).surprised, undefined);
    assert.equal((await t.request('POST', `${base}/combat`, { body: { action: 'surprise', id: wolf.id, surprised: true }, as: t.sam.token })).statusCode, 403);
    await fight({ action: 'end' });

    // 2024: surprised creatures still take their turns, but roll initiative with disadvantage (players too).
    await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { edition: '2024' } });
    res = await fight({ action: 'start', surprised: [goblin.id, thorin.id] });
    assert.equal(res.rolls.find((r) => r.id === goblin.id).surprised, true);
    assert.equal(res.rolls.find((r) => r.id === wolf.id).surprised, undefined);
    const own = (await t.request('POST', `/campaigns/${t.campaign.id}/roll`, { as: t.sam.token, body: { initiative: true, notation: '1d20+1' } })).json();
    assert.equal(own.mode, 'disadvantage');
    await fight({ action: 'set', id: goblin.id, init: 20 });
    res = await fight({ action: 'next' });
    assert.equal(res.map.combat.turn, goblin.id, '2024: no turn is passed over');
  } finally {
    await t.cleanup();
  }
});

test('initiative extras: grouped creatures share a roll; delay holds a turn back until it acts; ready lasts until its next turn', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const { base, add } = await shownMap(t);
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const g1 = await add({ kind: 'enemy', name: 'Goblin 1', x: 122.5, y: 52.5, stats: { text: GOBLIN } });
    const g2 = await add({ kind: 'enemy', name: 'Goblin 2', x: 157.5, y: 52.5, stats: { text: GOBLIN } });
    const wolf = await add({ kind: 'enemy', name: 'Wolf', x: 192.5, y: 52.5 });
    const fight = async (body, as) => (await t.request('POST', `${base}/combat`, { body, as })).json();
    const call = (body, as) => t.request('POST', `${base}/combat`, { body, as });

    let res = await fight({ action: 'start', group: true });
    const init = (id) => res.map.combat.entries.find((e) => e.id === id).init;
    assert.equal(init(g1.id), init(g2.id), 'the goblins share one roll');
    assert.equal(res.rolls.filter((r) => r.group).length, 1);
    assert.equal(res.map.combat.grouped, true);

    // Order: Thorin 20, goblins 15, wolf 10.
    await fight({ action: 'set', id: thorin.id, init: 20 });
    await fight({ action: 'set', id: g1.id, init: 15 });
    await fight({ action: 'set', id: g2.id, init: 15 });
    res = await fight({ action: 'set', id: wolf.id, init: 10 });
    res = await fight({ action: 'next' });
    assert.equal(res.map.combat.turn, thorin.id);

    // Sam readies, then delays on Thorin's turn; not on someone else's.
    res = await fight({ action: 'ready', id: thorin.id, text: 'Shoot the first goblin through the door' }, t.sam.token);
    assert.equal(res.map.combat.entries.find((e) => e.id === thorin.id).ready, 'Shoot the first goblin through the door');
    res = await fight({ action: 'delay', id: thorin.id }, t.sam.token);
    assert.ok([g1.id, g2.id].includes(res.map.combat.turn), 'the goblins go');
    assert.equal(res.map.combat.entries.find((e) => e.id === thorin.id).delayed, true);
    assert.equal((await call({ action: 'delay', id: thorin.id }, t.sam.token)).statusCode, 403, 'not his turn now');

    // Two turns on (both goblins), the wolf's up: Thorin is passed over while delayed.
    res = await fight({ action: 'next' });
    res = await fight({ action: 'next' });
    assert.equal(res.map.combat.turn, wolf.id);
    // He acts: straight after the wolf, and keeps that place.
    res = await fight({ action: 'act', id: thorin.id }, t.sam.token);
    const order = res.map.combat.entries.map((e) => e.id);
    assert.equal(order.indexOf(thorin.id), order.indexOf(wolf.id) + 1);
    assert.equal(res.map.combat.entries.find((e) => e.id === thorin.id).delayed, undefined);
    res = await fight({ action: 'next' });
    assert.equal(res.map.combat.turn, thorin.id);
    assert.equal(res.map.combat.entries.find((e) => e.id === thorin.id).ready, undefined, 'his ready ends as his turn starts');
    assert.equal((await call({ action: 'act', id: thorin.id }, t.sam.token)).statusCode, 400, "he isn't holding back now");
  } finally {
    await t.cleanup();
  }
});

test('opportunity attacks: leaving an enemy\'s reach asks whoever controls it; a reaction attack or Let it go clears it', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const { base, add } = await shownMap(t);
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, stats: { text: `${GOBLIN}\n***Scimitar.*** *Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 5 (1d6 + 2) slashing damage.` } });
    const fight = (body, as) => t.request('POST', `${base}/combat`, { body, as });
    await fight({ action: 'start' });
    await fight({ action: 'set', id: thorin.id, init: 20 });
    await fight({ action: 'set', id: goblin.id, init: 5 });
    await fight({ action: 'next' });
    // Thorin walks away from the goblin on his turn: the DM is asked, Sam isn't (it's not his creature).
    let res = await t.request('PATCH', `${base}/tokens/${thorin.id}`, { as: t.sam.token, body: { x: 17.5, y: 87.5 } });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().map.combat.provoked, []);
    let dm = (await t.request('GET', base)).json();
    assert.deepEqual(dm.combat.provoked.map((p) => [p.by, p.target]), [[goblin.id, thorin.id]]);
    // The goblin takes it: an attack off its turn uses its reaction, and the prompt goes.
    const scimitar = (await t.request('GET', `${base}/tokens/${goblin.id}/actions?target=${thorin.id}`)).json().actions.find((x) => x.name === 'Scimitar');
    res = await t.request('POST', `${base}/attack`, { body: { attacker: goblin.id, action: scimitar.id, target: thorin.id } });
    assert.equal(res.statusCode, 200, res.body);
    dm = (await t.request('GET', base)).json();
    assert.equal(dm.combat.provoked, undefined);
    assert.deepEqual(dm.combat.entries.find((e) => e.id === goblin.id).used, ['reaction']);
    // The goblin's turn: it backs off from Thorin, so Sam is asked and lets it go.
    await fight({ action: 'next' });
    await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { x: 17.5, y: 52.5 } });
    await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { x: 157.5, y: 157.5 } });
    let sam = (await t.request('GET', base, { as: t.sam.token })).json();
    assert.deepEqual(sam.combat.provoked.map((p) => [p.by, p.target]), [[thorin.id, goblin.id]]);
    assert.equal((await fight({ action: 'let-go', id: goblin.id }, t.sam.token)).statusCode, 403, 'not his to let go');
    res = await fight({ action: 'let-go', id: thorin.id, target: goblin.id }, t.sam.token);
    assert.equal(res.statusCode, 200, res.body);
    sam = (await t.request('GET', base, { as: t.sam.token })).json();
    assert.deepEqual(sam.combat.provoked, []);
  } finally {
    await t.cleanup();
  }
});

test('senses: an invisible enemy is hidden from players unless their token perceives it (blindsight, See Invisibility); the party still see an invisible friend', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const { base, add } = await shownMap(t);
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const lyra = await add({ kind: 'pc', name: 'Lyra', user_id: t.alex.id, x: 87.5, y: 87.5, conditions: ['invisible'] });
    const ghost = await add({ kind: 'enemy', name: 'Ghost', x: 87.5, y: 52.5, conditions: ['invisible'] });
    const sees = async (who, id) => (await t.request('GET', base, { as: who.token })).json().tokens.some((x) => x.id === id);
    assert.equal(await sees(t.sam, ghost.id), false, 'invisible');
    assert.equal(await sees(t.sam, lyra.id), true, 'a friend');
    // Blindsight 10 ft on Thorin's token: the ghost next to him shows.
    let res = await t.request('PATCH', `${base}/tokens/${thorin.id}`, { as: t.sam.token, body: { senses: { blindsight: 10 } } });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(await sees(t.sam, ghost.id), true);
    assert.equal(await sees(t.alex, ghost.id), false, 'only to whoever perceives it');
    // See Invisibility as a timed effect on Lyra.
    res = await t.request('POST', `${base}/timed`, { body: { on: lyra.id, name: 'See Invisibility', until: { at: 'end', of: lyra.id, turns: 10 } } });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(await sees(t.alex, ghost.id), true);
  } finally {
    await t.cleanup();
  }
});

test('mounted combat: a player gets on a horse next to them, the horse carries them, it goes on their initiative, and moving off gets off', async () => {
  const t = await setup({ llm: createFakeLLM({ structured: async () => readOut }) });
  try {
    const { base, add } = await shownMap(t);
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const horse = await add({ kind: 'npc', name: 'Warhorse', size: 2, x: 105, y: 70 });
    const pony = await add({ kind: 'npc', name: 'Pony', size: 1, x: 17.5, y: 17.5 });
    const ride = (body) => t.request('PATCH', `${base}/tokens/${thorin.id}`, { as: t.sam.token, body });
    assert.match((await ride({ riding: { on: pony.id } })).json().error, /too small/);
    let res = await ride({ riding: { on: horse.id } });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual([res.json().token.x, res.json().token.y, res.json().token.riding], [105, 70, { on: horse.id, free: false }]);
    // The DM moves the horse: Thorin goes with it.
    await t.request('PATCH', `${base}/tokens/${horse.id}`, { body: { x: 245, y: 140 } });
    let now = t.maps.get(t.campaign.id, (await t.request('GET', base)).json().id).tokens;
    const h = now.find((x) => x.id === horse.id);
    assert.deepEqual([now.find((x) => x.id === thorin.id).x, now.find((x) => x.id === thorin.id).y], [h.x, h.y]);
    // In a fight the horse goes on Thorin's initiative, straight after him.
    const fight = (body, as) => t.request('POST', `${base}/combat`, { body, as });
    await fight({ action: 'start' });
    await fight({ action: 'set', id: thorin.id, init: 14 }, t.sam.token);
    const entries = t.maps.get(t.campaign.id, (await t.request('GET', base)).json().id).combat.entries;
    const at = (id) => entries.findIndex((e) => e.id === id);
    assert.equal(entries[at(horse.id)].init, 14);
    assert.equal(at(horse.id), at(thorin.id) + 1);
    // Thorin walks off on his own: he's off the horse.
    res = await ride({ x: 297.5, y: 157.5 });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().token.riding, undefined);
  } finally {
    await t.cleanup();
  }
});
