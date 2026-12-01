/**
 * Campaign modules (SPEC §6.13, docs/spec/modules.md): the format and its checker, the rules engine, the store
 * (versions, values, the archive), and the moments they run at (attacks, turns, rests, rolls, buttons).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setup, createFakeLLM, fakeEmbedder, terrain } from './helpers.js';
import { createContext } from '../src/context.js';
import { checkModule, evaluate, runModule, fillIn, describeModule } from '@dndapp/shared/modules.js';
import { CATALOGUE, catalogueEntry } from '@dndapp/shared/module-catalogue.js';
import { runScript } from '../src/modules/store.js';
import { houseRules } from '../src/qa/agent.js';
import { sessionDateFor } from '../src/store.js';

const readOut = { readable: true, kind: 'battle', name: 'Cave', description: '', grid: { visible: true, columns: 20, rows: 14 }, scale: { distance: null, unit: null, per: null }, notes: '' };

/** Dice the tests decide: each roll takes the next number (then 10s). */
function scripted() {
  const queue = [];
  return { random: (sides) => Math.min(sides, queue.length ? queue.shift() : 10), next: (...n) => queue.push(...n) };
}

/** A campaign with a shown map, and helpers to add modules and tokens. */
async function table({ structured = async () => readOut } = {}) {
  const dice = scripted();
  const t = await setup({ llm: createFakeLLM({ structured }), random: dice.random });
  const png = await terrain(700, 490, { size: 35 });
  const id = (await t.request('POST', `/campaigns/${t.campaign.id}/maps`, { body: { read: true, filename: 'cave.png', data: png.toString('base64') } })).json().id;
  while (t.maps.get(t.campaign.id, id).reading.status === 'pending') await new Promise((r) => setTimeout(r, 10));
  const base = `/campaigns/${t.campaign.id}/maps/${id}`;
  await t.request('PATCH', base, { body: { shown: true, grid: { size: 35, x: 0, y: 0 }, scale: { distance: 5, unit: 'ft', per: 'square' } } });
  const add = async (body) => (await t.request('POST', `${base}/tokens`, { body })).json().token;
  const mods = `/campaigns/${t.campaign.id}/modules`;
  const module = async (mod, { on = true } = {}) => {
    const res = await t.request('POST', mods, { body: { module: mod } });
    assert.equal(res.statusCode, 201, res.body);
    if (on) assert.equal((await t.request('PATCH', `${mods}/${res.json().id}`, { body: { enabled: true } })).statusCode, 200);
    return res.json();
  };
  const sheet = async (who, changes) => {
    const got = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: who.token })).json();
    const r = await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: who.token, body: { sheet: { ...got.sheet, ...changes }, version: got.version } });
    assert.equal(r.statusCode, 200, r.body);
  };
  return { t, dice, id, base, add, mods, module, sheet };
}

const RAPIER = { name: 'Rapier', qty: 1, equipped: 1, proficient: true, kind: 'weapon', weapon: { damage: '1d8 piercing', ability: 'finesse', category: 'martial', properties: ['finesse'] } };

test('the catalogue: every module passes the checker and says what it does in words', () => {
  const keys = new Set();
  for (const c of CATALOGUE) {
    const { module, problems } = checkModule(c.module);
    assert.deepEqual(problems, [], c.module.key);
    assert.ok(describeModule(module).length > 0);
    assert.ok(c.inspired_by, `${c.module.key} credits its idea`);
    assert.ok(!keys.has(c.module.key));
    keys.add(c.module.key);
  }
  assert.equal(catalogueEntry('flanking').module.name, 'Flanking');
  assert.equal(catalogueEntry('nope'), null);
});

test('the checker turns away what the engine can’t do, and says why', () => {
  const bad = checkModule({
    key: 'bad', name: 'Bad', summary: '',
    rules: [
      { when: 'lunch.time', do: [{ message: { text: 'hi' } }] },
      { when: 'turn.start', do: [{ advantage: { reason: 'too late' } }] },
      { when: 'rest.long', do: [{ roll_table: { table: 'missing' } }] },
      { when: 'attack.before', do: [{ explode: {} }] },
    ],
  });
  assert.ok(bad.problems.length >= 4, 'it cleans what it can and lists every problem');
  const all = bad.problems.join('\n');
  assert.match(all, /lunch\.time/);
  assert.match(all, /advantage/);
  assert.match(all, /missing/);
  assert.match(all, /explode/);
  assert.ok(checkModule('not a module').problems.length);
});

test('conditions: all, any, not, comparisons, settings and fill-ins', () => {
  const facts = { target: { hp: 3, hp_max: 10, conditions: ['prone'], name: 'Goblin' }, attack: { melee: true } };
  const ctx = { facts: { ...facts, settings: { who: 'everyone' } } };
  assert.equal(evaluate({ all: [{ var: 'attack.melee' }, { lt: [{ var: 'target.hp' }, 5] }] }, ctx), true);
  assert.equal(evaluate({ any: [{ var: 'attack.ranged' }, { has: [{ var: 'target.conditions' }, 'stunned'] }] }, ctx), false);
  assert.equal(evaluate({ not: { has: [{ var: 'target.conditions' }, 'stunned'] } }, ctx), true);
  assert.equal(evaluate({ in: ['prone', { var: 'target.conditions' }] }, ctx), true);
  assert.equal(evaluate({ eq: [{ setting: 'who' }, 'everyone'] }, ctx), true);
  assert.equal(fillIn('{target.name} has {target.hp} left', facts), 'Goblin has 3 left');
  // A rule with no `if` always runs; one whose `if` fails doesn't.
  const mod = checkModule({ key: 'm', name: 'M', rules: [{ when: 'rest.long', do: [{ message: { text: 'rested' } }] }, { when: 'rest.long', if: { var: 'creature.down' }, do: [{ message: { text: 'no' } }] }] }).module;
  const run = runModule(mod, 'rest.long', { facts: { creature: { name: 'A', down: false } } });
  assert.deepEqual(run.actions.map((a) => a.text), ['rested']);
});

test('scripts: return more actions; a script that runs forever is stopped, and its module paused', async () => {
  assert.deepEqual(runScript('return { message: { text: "hi " + facts.n } };', { n: 2 }), { message: { text: 'hi 2' } });
  assert.throws(() => runScript('while (true) {}', {}), /time|timed out/i);

  const { t, module, mods } = await table();
  try {
    const m = await module({ key: 'forever', name: 'Forever', rules: [{ when: 'rest.long', do: [{ script: 'while (true) {}' }] }] });
    const res = await t.request('POST', `/campaigns/${t.campaign.id}/rests`, { body: { kind: 'long' } });
    assert.equal(res.statusCode, 201, res.body);
    const now = (await t.request('GET', `${mods}/${m.id}`)).json();
    assert.ok(now.paused, 'paused after its script ran too long');
    assert.equal(now.enabled, true, 'still switched on: the DM sees it paused and why');
  } finally {
    await t.cleanup();
  }
});

test('only the DM adds and changes modules; a new one starts switched off; players see enabled ones in words', async () => {
  const { t, mods } = await table();
  try {
    const mod = catalogueEntry('morale').module;
    assert.equal((await t.request('POST', mods, { as: t.sam.token, body: { module: mod } })).statusCode, 403);
    const bad = await t.request('POST', mods, { body: { module: { key: 'x', name: 'X', rules: [{ when: 'nope', do: [] }] } } });
    assert.equal(bad.statusCode, 400);
    assert.ok(bad.json().problems.length);

    const made = await t.request('POST', `${mods}/install`, { body: { key: 'morale' } });
    assert.equal(made.statusCode, 201, made.body);
    assert.equal(made.json().enabled, false);
    assert.equal(made.json().source.made_by, 'catalogue');
    assert.deepEqual((await t.request('GET', mods, { as: t.sam.token })).json().modules, []);
    const cat = (await t.request('GET', `${mods}/catalogue`)).json().catalogue;
    assert.equal(cat.find((c) => c.key === 'morale').installed, true);

    await t.request('PATCH', `${mods}/${made.json().id}`, { body: { enabled: true } });
    const seen = (await t.request('GET', mods, { as: t.sam.token })).json().modules;
    assert.deepEqual(seen.map((m) => m.name), ['Morale']);
    assert.equal(seen[0].module, undefined, 'players get the words, not the rules');
    assert.equal((await t.request('PATCH', `${mods}/${made.json().id}`, { as: t.sam.token, body: { enabled: false } })).statusCode, 403);
  } finally {
    await t.cleanup();
  }
});

test('versions: a change is a new version, settings carry over, the DM can go back; all restored from the archive', async () => {
  const { t, mods } = await table();
  try {
    const made = (await t.request('POST', `${mods}/install`, { body: { key: 'flanking' } })).json();
    const url = `${mods}/${made.id}`;
    assert.equal((await t.request('PATCH', url, { body: { settings: { bonus: '+2 to hit' } } })).json().module.settings.bonus.value, '+2 to hit');
    const changed = { ...made.module, name: 'Flanking (ours)' };
    const v = (await t.request('PATCH', url, { body: { module: changed, note: 'renamed' } })).json();
    assert.equal(v.module.name, 'Flanking (ours)');
    assert.equal(v.module.settings.bonus.value, '+2 to hit', 'the DM’s setting is kept through a new version');
    const history = (await t.request('GET', `${url}/history`)).json().versions;
    assert.ok(history.length >= 2);
    assert.ok(history[0].lines.length);
    const back = (await t.request('POST', `${url}/revert`, { body: { version: 1 } })).json();
    assert.equal(back.module.name, 'Flanking');
    assert.ok(back.version > v.version, 'going back is a new version too');
    const file = await t.request('GET', `${url}/export`);
    assert.equal(file.json().key, 'flanking');

    // A field value, then the database rebuilt from the archive.
    const hero = (await t.request('POST', `${mods}/install`, { body: { key: 'hero_points' } })).json();
    await t.request('PATCH', `${mods}/${hero.id}`, { body: { enabled: true } });
    assert.equal((await t.request('PATCH', `${mods}/${hero.id}/fields`, { body: { key: `u:${t.sam.id}`, field: 'hero_points', value: 3 } })).json().value, 3);
    const ctx = await createContext({ config: t.config, paths: { ...t.paths, db: path.join(t.dir, 'restored.sqlite') }, llm: createFakeLLM(), embedder: fakeEmbedder, log: { error() {} } });
    try {
      const cid = ctx.db.prepare('SELECT id FROM campaigns WHERE slug = ?').get(t.campaign.slug).id;
      const list = ctx.modules.list(cid);
      assert.deepEqual(list.map((m) => m.module.name).sort(), ['Flanking', 'Hero points']);
      const h = list.find((m) => m.module.key === 'hero_points');
      assert.equal(h.enabled, true);
      assert.equal(ctx.modules.valuesOf(cid, h.id)[`u:${t.sam.id}`].hero_points, 3);
    } finally {
      ctx.jobs.stop();
      ctx.db.close();
    }
  } finally {
    await t.cleanup();
  }
});

test('attacks: flanking gives advantage, extra damage on a hit, a module can stop an attack, and a crit rolls on a table', async () => {
  const { t, dice, id, base, add, module, sheet } = await table();
  try {
    await sheet(t.sam, { classes: [{ name: 'Fighter', subclass: '', level: 1 }], abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 10 }, inventory: [RAPIER] });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 30, max: 30 }, stats: { text: '**Goblin**\n**Armor Class** 12' } });
    const acts = (await t.request('GET', `${base}/tokens/${thorin.id}/actions?target=${goblin.id}`, { as: t.sam.token })).json();
    const rapier = acts.actions.find((x) => x.name === 'Rapier');
    const attack = (body = {}) => t.request('POST', `${base}/attack`, { as: t.sam.token, body: { attacker: thorin.id, action: rapier.id, target: goblin.id, ...body } });

    await module(catalogueEntry('flanking').module);
    await module({ key: 'blessed_blades', name: 'Blessed blades', rules: [{ when: 'attack.before', if: { var: 'attack.melee' }, do: [{ add_damage: { dice: '1d4', type: 'radiant', reason: 'Blessed blade' } }] }] });

    // Not flanked yet: a normal roll. d20 15 hits; 1d8 4 + 3 and the module's 1d4 2.
    dice.next(15, 4, 2);
    const first = await attack();
    assert.equal(first.statusCode, 200, first.body);
    let card = first.json().attack;
    assert.equal(card.targets[0].hit, true);
    assert.equal(card.targets[0].amount, 9);
    assert.equal(card.targets[0].attack.mode, 'normal');
    assert.deepEqual(card.action.riders, ['Blessed blade']);

    // Lyra stands across the goblin from Thorin: flanking, so advantage (two d20s).
    await add({ kind: 'pc', name: 'Lyra', user_id: t.alex.id, x: 122.5, y: 52.5 });
    dice.next(3, 16, 4, 2);
    const res = await attack();
    assert.equal(res.statusCode, 200, res.body);
    card = res.json().attack;
    assert.equal(card.targets[0].attack.mode, 'advantage');
    assert.deepEqual(card.targets[0].attack.d20, [3, 16]);
    assert.equal(card.targets[0].hit, true, 'the higher d20 of two');
    assert.ok(card.targets[0].notes.some((n) => /Flanking: advantage/.test(n)), JSON.stringify(card.targets[0].notes));

    // A module that forbids attacking someone who is prone stops the attack with its reason.
    await module({ key: 'mercy', name: 'Mercy', rules: [{ when: 'attack.before', if: { has: [{ var: 'target.conditions' }, 'prone'] }, do: [{ cancel: { reason: 'no kicking them while they’re down' } }] }] });
    await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { conditions: ['prone'] } });
    const stopped = await attack();
    assert.equal(stopped.statusCode, 400);
    assert.match(stopped.json().error, /no kicking them/);
    await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { conditions: [] } });

    // A critical hit with a table whose every row knocks the target prone.
    await module({ key: 'crits', name: 'Crits', tables: { c: { label: 'Crit', dice: '1d4', rows: [{ range: [1, 4], text: '{target.name} goes flying', then: [{ add_condition: { who: 'target', condition: 'prone' } }] }] } }, rules: [{ when: 'attack.after', if: { var: 'result.critical' }, do: [{ roll_table: { table: 'c', who: 'target', to: 'table' } }] }] });
    await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { x: 87.5, y: 87.5 } }); // not flanked now
    dice.next(20, 4, 4, 2, 2);
    card = (await attack()).json().attack;
    assert.equal(card.targets[0].hit, true);
    assert.ok(card.targets[0].notes.some((n) => /Goblin goes flying/.test(n)), JSON.stringify(card.targets[0].notes));
    const after = t.maps.get(t.campaign.id, id).tokens.find((x) => x.id === goblin.id);
    assert.ok(after.conditions.includes('prone'));
  } finally {
    await t.cleanup();
  }
});

test('turns: a module hurts a creature at the start of its turn, and it is in the turn’s notes', async () => {
  const { t, id, base, add, module } = await table();
  try {
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 10, max: 10 } });
    await module({ key: 'bleed', name: 'Bleeding', rules: [{ when: 'turn.start', if: { eq: [{ var: 'creature.kind' }, 'enemy'] }, do: [{ change_hp: { who: 'creature', amount: 3 } }, { message: { text: '{creature.name} bleeds.', to: 'table' } }] }] });
    const fight = (body) => t.request('POST', `${base}/combat`, { body });
    await fight({ action: 'start' });
    await fight({ action: 'set', id: goblin.id, init: 12 });
    const res = (await fight({ action: 'next' })).json();
    assert.ok(res.notes.some((n) => /Goblin bleeds/.test(n)), JSON.stringify(res.notes));
    assert.ok(res.notes.some((n) => /takes 3/.test(n)));
    assert.equal(t.maps.get(t.campaign.id, id).tokens.find((x) => x.id === goblin.id).hp.current, 7);
  } finally {
    await t.cleanup();
  }
});

test('buttons and fields: a player spends their own hero point, can’t press the DM’s button, and sees only what they may', async () => {
  const { t, mods, sheet } = await table();
  try {
    await sheet(t.sam, { name: 'Thorin' });
    const hero = (await t.request('POST', `${mods}/install`, { body: { key: 'hero_points' } })).json();
    await t.request('PATCH', `${mods}/${hero.id}`, { body: { enabled: true } });
    const url = `${mods}/${hero.id}`;

    // Thorin starts with 1. Spending it rolls a d6 for the table; then he has none.
    const spent = await t.request('POST', `${url}/buttons/spend`, { as: t.sam.token, body: {} });
    assert.equal(spent.statusCode, 200, spent.body);
    assert.ok(spent.json().notes.some((n) => /Thorin’s hero point: \d/.test(n)), JSON.stringify(spent.json()));
    assert.equal(t.modules.valuesOf(t.campaign.id, hero.id)[`u:${t.sam.id}`].hero_points, 0);
    const none = (await t.request('POST', `${url}/buttons/spend`, { as: t.sam.token, body: {} })).json();
    assert.ok(none.notes.some((n) => /no hero points left/.test(n)));

    // The DM's button is the DM's; the DM gives one to Thorin.
    assert.equal((await t.request('POST', `${url}/buttons/give`, { as: t.sam.token, body: {} })).statusCode, 403);
    assert.equal((await t.request('POST', `${url}/buttons/give`, { body: { user_id: t.sam.id } })).statusCode, 200);
    assert.equal(t.modules.valuesOf(t.campaign.id, hero.id)[`u:${t.sam.id}`].hero_points, 1);

    // Hero points are seen by their owner only (and the DM); a player can't set them by hand.
    const samSees = (await t.request('GET', `/campaigns/${t.campaign.id}/module-fields`, { as: t.sam.token })).json();
    assert.equal(samSees.modules[0].values[`u:${t.sam.id}`].hero_points, 1);
    const alexSees = (await t.request('GET', `/campaigns/${t.campaign.id}/module-fields`, { as: t.alex.token })).json();
    assert.equal(alexSees.modules[0].values[`u:${t.sam.id}`], undefined);
    assert.equal((await t.request('PATCH', `${url}/fields`, { as: t.sam.token, body: { key: `u:${t.sam.id}`, field: 'hero_points', value: 5 } })).statusCode, 403);
    // Counters stay within their maximum.
    assert.equal((await t.request('PATCH', `${url}/fields`, { body: { key: `u:${t.sam.id}`, field: 'hero_points', value: 99 } })).json().value, 5);
  } finally {
    await t.cleanup();
  }
});

test('rests and rolls: a long rest tops up a field; a roll the party sees runs roll.made', async () => {
  const { t, mods, module } = await table();
  try {
    const m = await module({ key: 'grit', name: 'Grit', fields: { grit: { on: 'character', type: 'counter', label: 'Grit', max: 3, start: 0, see: 'party' } }, rules: [{ when: 'rest.long', do: [{ add_field: { field: 'grit', who: 'creature', amount: 2 } }] }] });
    assert.equal((await t.request('POST', `/campaigns/${t.campaign.id}/rests`, { body: { kind: 'long' } })).statusCode, 201);
    const values = t.modules.valuesOf(t.campaign.id, m.id);
    assert.equal(values[`u:${t.sam.id}`].grit, 2);
    assert.equal(values[`u:${t.alex.id}`].grit, 2);

    const said = [];
    t.modules.events.on('message', (e) => said.push(e));
    await module({ key: 'cheer', name: 'Cheer', rules: [{ when: 'roll.made', if: { gte: [{ var: 'roll.total' }, 1] }, do: [{ message: { text: '{creature.name} rolled {roll.total}', to: 'table' } }] }] });
    assert.equal((await t.request('POST', `/campaigns/${t.campaign.id}/roll`, { as: t.sam.token, body: { notation: '1d20' } })).statusCode, 200);
    assert.equal(said.length, 1);
    assert.match(said[0].text, /rolled \d+/);
    const log = (await t.request('GET', `${mods}/log`)).json().log;
    assert.ok(log.some((l) => l.event === 'roll.made'));
    assert.equal((await t.request('GET', `${mods}/log`, { as: t.sam.token })).statusCode, 403);
  } finally {
    await t.cleanup();
  }
});

test('trying a module keeps nothing and sends nothing', async () => {
  const { t, mods } = await table();
  try {
    const said = [];
    t.modules.events.on('message', (e) => said.push(e));
    const res = await t.request('POST', `${mods}/try`, {
      body: { module: catalogueEntry('flanking').module, event: 'attack.before', facts: { attacker: { name: 'A', side: 'party' }, target: { name: 'B' }, attack: { melee: true, flanking: true } } },
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().actions.map((a) => a.kind), ['advantage']);
    const msg = (await t.request('POST', `${mods}/try`, { body: { module: catalogueEntry('morale').module, event: 'creature.down', facts: { creature: { name: 'Orc', side: 'enemy' } } } })).json();
    assert.match(msg.notes[0].text, /Orc is down/);
    assert.equal(said.length, 0);
    assert.deepEqual((await t.request('GET', `${mods}/log`)).json().log, []);
  } finally {
    await t.cleanup();
  }
});

test('Ask knows the switched-on house rules; the DM pauses every module at once; the host can switch them all off', async () => {
  const llm = createFakeLLM({ qaScript: [[{ answer: 'Yes, flanking gives advantage here.' }]] });
  const t = await setup({ llm });
  try {
    const mods = `/campaigns/${t.campaign.id}/modules`;
    const flank = (await t.request('POST', `${mods}/install`, { body: { key: 'flanking' } })).json();
    await t.request('POST', `${mods}/install`, { body: { key: 'morale' } }); // stays off
    await t.request('PATCH', `${mods}/${flank.id}`, { body: { enabled: true } });
    const res = await t.request('POST', `/campaigns/${t.campaign.id}/ask`, { as: t.sam.token, body: { question: 'Does flanking give advantage?' } });
    assert.equal(res.statusCode, 200);
    const system = llm.calls.find((c) => c.purpose === 'qa').system;
    assert.match(system, /<house_rules[^>]*>\n- Flanking: /);
    assert.doesNotMatch(system, /Morale/, 'only modules that are switched on');
    assert.equal(houseRules([]), '');

    // Pause them all: none runs; each says why, and switching one on again clears it.
    assert.equal((await t.request('POST', `${mods}/pause-all`, { as: t.sam.token })).statusCode, 403);
    assert.equal((await t.request('POST', `${mods}/pause-all`)).json().paused, 1);
    assert.deepEqual(t.modules.enabled(t.campaign.id), []);
    assert.match((await t.request('GET', `${mods}/${flank.id}`)).json().paused, /paused every module/);
    assert.equal((await t.request('PATCH', `${mods}/${flank.id}`, { body: { enabled: true } })).json().paused, null);
    assert.equal((await t.request('GET', mods)).json().off, false);
  } finally {
    await t.cleanup();
  }

  // MODULES=off: nothing runs, but the DM can still try one.
  const off = await setup({ config: { modules: { off: true } } });
  try {
    const mods = `/campaigns/${off.campaign.id}/modules`;
    const m = (await off.request('POST', `${mods}/install`, { body: { key: 'hero_points' } })).json();
    await off.request('PATCH', `${mods}/${m.id}`, { body: { enabled: true } });
    assert.equal((await off.request('GET', mods)).json().off, true);
    await off.request('POST', `/campaigns/${off.campaign.id}/rests`, { body: { kind: 'long' } });
    await off.request('PATCH', `${mods}/${m.id}`, { body: { settings: { long_rest: true } } });
    await off.request('POST', `/campaigns/${off.campaign.id}/rests`, { body: { kind: 'long' } });
    assert.deepEqual(off.modules.valuesOf(off.campaign.id, m.id), {}, 'no rest gave a hero point');
    const tried = (await off.request('POST', `${mods}/try`, { body: { module: catalogueEntry('morale').module, event: 'creature.down', facts: { creature: { name: 'Orc', side: 'enemy' } } } })).json();
    assert.equal(tried.notes.length, 1);
  } finally {
    await off.cleanup();
  }
});

test('stage 3: the archivist hears what modules said at the table; the DM undoes a field change from the log', async () => {
  const { t, mods, sheet } = await table();
  try {
    await sheet(t.sam, { name: 'Thorin' });
    const hero = (await t.request('POST', `${mods}/install`, { body: { key: 'hero_points' } })).json();
    await t.request('PATCH', `${mods}/${hero.id}`, { body: { enabled: true } });
    const insp = (await t.request('POST', `${mods}/install`, { body: { key: 'inspiration' } })).json();
    await t.request('PATCH', `${mods}/${insp.id}`, { body: { enabled: true } });
    await t.request('POST', `${mods}/${insp.id}/buttons/give`, { body: { user_id: t.sam.id } });
    await t.request('POST', `${mods}/${hero.id}/buttons/give`, { body: { user_id: t.sam.id } }); // to the owner: Sam's alone

    const date = sessionDateFor(new Date(), t.config.notes.rolloverHour);
    const lines = t.modules.eventsOn(t.campaign.id, date, t.config.notes.rolloverHour).map((x) => x.line);
    assert.ok(lines.some((l) => /^\[\d\d:\d\d\] Inspiration: Thorin is inspired!$/.test(l)), lines.join('\n'));
    assert.ok(lines.some((l) => l.endsWith(`Hero points: Thorin gets a hero point. [seen only by user ${t.sam.id}]`)), lines.join('\n'));
    assert.deepEqual(t.modules.eventsOn(t.campaign.id, '2001-01-01', 4), []);
    // The archivist gets them among the map events, in time order.
    const heard = t.sessionEvents(t.campaign.id, date);
    assert.ok(heard.some((l) => /The DM showed the map/.test(l)) && heard.some((l) => /Thorin is inspired/.test(l)), heard.join('\n'));

    // Undo the hero point from the log; a second undo, or one after a later change, is refused.
    const log = (await t.request('GET', `${mods}/log`)).json().log;
    const gave = log.find((l) => l.module_id === hero.id && l.kind === 'add_field');
    assert.deepEqual(gave.change, { key: `u:${t.sam.id}`, field: 'hero_points', before: 1, after: 2 });
    assert.equal((await t.request('POST', `${mods}/log/${gave.id}/undo`, { as: t.sam.token })).statusCode, 403);
    assert.equal((await t.request('POST', `${mods}/log/${gave.id}/undo`)).json().value, 1);
    assert.equal((await t.request('POST', `${mods}/log/${gave.id}/undo`)).statusCode, 400);
    const said = log.find((l) => l.kind === 'message');
    assert.equal((await t.request('POST', `${mods}/log/${said.id}/undo`)).statusCode, 400, 'only field changes');
    const set = log.find((l) => l.module_id === insp.id && l.kind === 'set_field');
    await t.request('PATCH', `${mods}/${insp.id}/fields`, { body: { key: `u:${t.sam.id}`, field: 'inspired', value: false } });
    assert.match((await t.request('POST', `${mods}/log/${set.id}/undo`)).json().error, /changed since/);
  } finally {
    await t.cleanup();
  }
});

test('stage 3: a new round is announced, and a dying character’s turn calls for a death save', async () => {
  const { t, base, add, mods } = await table();
  try {
    for (const key of ['round_announcer', 'death_saves']) {
      const m = (await t.request('POST', `${mods}/install`, { body: { key } })).json();
      await t.request('PATCH', `${mods}/${m.id}`, { body: { enabled: true } });
    }
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5, hp: { current: 0, max: 10 } });
    const fight = (body) => t.request('POST', `${base}/combat`, { body });
    await fight({ action: 'start' });
    await fight({ action: 'set', id: thorin.id, init: 12 });
    const first = (await fight({ action: 'next' })).json();
    assert.ok(first.notes?.some((n) => /Thorin is dying/.test(n)), JSON.stringify(first.notes));
    const second = (await fight({ action: 'next' })).json();
    assert.ok(second.notes.some((n) => /Round 2 begins/.test(n)), JSON.stringify(second.notes));
  } finally {
    await t.cleanup();
  }
});

test('the module builder: writes a module from the DM’s words, tries again with the checker’s problems, runs its examples, keeps what it couldn’t do', async () => {
  const good = {
    key: 'second_wind_cheer', name: 'Bloodied cheer', summary: 'The table cheers when an enemy is bloodied.',
    rules: [{ when: 'attack.after', if: { all: [{ var: 'target.bloodied' }, { eq: [{ var: 'target.side' }, 'enemy'] }] }, do: [{ message: { text: '{target.name} is reeling!', to: 'table' } }] }],
  };
  const answers = [
    { reply: 'Here it is.', module_json: JSON.stringify({ ...good, rules: [{ when: 'attack.after', do: [{ advantage: {} }] }] }), feature_request: '', examples: [] },
    {
      reply: 'Done: the table hears when an enemy is bloodied. I can’t make it play a sound yet.',
      module_json: JSON.stringify(good),
      feature_request: 'A "sound" action, to play a sound for the table.',
      examples: [
        { event: 'attack.after', facts_json: JSON.stringify({ target: { name: 'Orc', side: 'enemy', bloodied: true } }), button: '', expect: 'The table hears the orc is reeling' },
        { event: 'attack.after', facts_json: JSON.stringify({ target: { name: 'Orc', side: 'enemy', bloodied: false } }), button: '', expect: 'Nothing' },
        { event: 'attack.after', facts_json: '{oops', button: '', expect: '?' },
      ],
    },
  ];
  const prompts = [];
  const llm = createFakeLLM({ structured: async (opts) => { prompts.push(opts); return answers.shift(); } });
  const t = await setup({ llm });
  try {
    const mods = `/campaigns/${t.campaign.id}/modules`;
    assert.equal((await t.request('POST', `${mods}/build`, { as: t.sam.token, body: { asked: 'a cheer when an enemy is bloodied' } })).statusCode, 403);
    const res = await t.request('POST', `${mods}/build`, { body: { asked: 'a cheer when an enemy is bloodied, with a sound' } });
    assert.equal(res.statusCode, 200, res.body);
    const out = res.json();
    assert.equal(prompts.length, 2, 'asked again after the checker refused the first');
    assert.equal(prompts[0].task, 'modules');
    assert.equal(prompts[0].campaignId, t.campaign.id);
    assert.match(prompts[0].system, /<events>[\s\S]*attack\.before/);
    assert.match(prompts[1].prompt, /<problems[\s\S]*advantage/);
    assert.equal(out.module.name, 'Bloodied cheer');
    assert.deepEqual(out.problems, []);
    assert.ok(out.lines.length);
    assert.deepEqual(out.examples[0].notes, ['Orc is reeling!']);
    assert.deepEqual(out.examples[1].notes, []);
    assert.match(out.examples[2].problems[0], /valid JSON/);
    assert.deepEqual(t.modules.list(t.campaign.id), [], 'nothing saved');

    // The DM adds it as the AI's; what it couldn't do is on the admin's list.
    const added = (await t.request('POST', mods, { body: { module: out.module, source: { made_by: 'ai', asked: 'a cheer when an enemy is bloodied, with a sound' } } })).json();
    assert.equal(added.source.made_by, 'ai');
    const reqs = (await t.request('GET', '/admin/module-requests')).json().requests;
    assert.equal(reqs.length, 1);
    assert.match(reqs[0].request, /sound/);
    assert.equal(reqs[0].campaign, t.campaign.name);
    assert.equal((await t.request('GET', '/admin/module-requests', { as: t.sam.token })).statusCode, 403);

    // Changing it: the builder sees the module to change.
    answers.push({ reply: 'Now for allies too.', module_json: JSON.stringify({ ...good, name: 'Bloodied cheer (all)' }), feature_request: '', examples: [] });
    const changed = (await t.request('POST', `${mods}/build`, { body: { asked: 'for allies too', module_id: added.id } })).json();
    assert.match(prompts.at(-1).prompt, /<module_to_change>[\s\S]*second_wind_cheer/);
    assert.equal(changed.module.name, 'Bloodied cheer (all)');
    assert.equal(t.config.llm.tasks.modules.label, 'Module builder');
  } finally {
    await t.cleanup();
  }
});

test('stage 5: a check from the sheet hears check.before (advantage, a bonus) and check.made; a secret roll stays out', async () => {
  const { t, module } = await table();
  try {
    const said = [];
    t.modules.events.on('message', (e) => said.push(e));
    await module({
      key: 'sneaky', name: 'Sneaky',
      rules: [
        { when: 'check.before', if: { eq: [{ var: 'check.skill' }, 'stealth'] }, do: [{ advantage: { reason: 'Shadows' } }, { add_to_roll: { amount: 2, reason: 'Cloak' } }] },
        { when: 'check.made', do: [{ message: { text: '{creature.name}: {check.label} {check.total}', to: 'table' } }] },
      ],
    });
    const roll = (body, who = t.sam) => t.request('POST', `/campaigns/${t.campaign.id}/roll`, { as: who.token, body });
    const res = await roll({ notation: '1d20+3', label: 'Stealth', test: { kind: 'skill', ability: 'dex', skill: 'stealth' } });
    assert.equal(res.statusCode, 200, res.body);
    const r = res.json();
    assert.match(r.notation, /\+2$/, 'the bonus joins the dice');
    assert.equal(r.roll.mode ?? r.mode, 'advantage');
    assert.deepEqual(r.modules, ['Shadows: advantage', 'Cloak: +2']);
    assert.equal(said.length, 1);
    assert.match(said[0].text, new RegExp(`Stealth ${r.total}$`));
    // Another skill: no advantage, no bonus, but check.made still hears it.
    const other = (await roll({ notation: '1d20+1', label: 'Athletics', test: { kind: 'skill', ability: 'str', skill: 'athletics' } })).json();
    assert.equal(other.notation, '1d20+1');
    assert.equal(other.modules, undefined);
    assert.equal(said.length, 2);
    // A roll only you see: modules don't hear it at all.
    const secret = (await roll({ notation: '1d20+3', label: 'Stealth', visibility: 'self', test: { kind: 'skill', ability: 'dex', skill: 'stealth' } })).json();
    assert.equal(secret.notation, '1d20+3');
    assert.equal(said.length, 2);
    // Disadvantage the roller chose and a module's advantage cancel out.
    const both = (await roll({ notation: '1d20', mode: 'disadvantage', label: 'Stealth', test: { kind: 'skill', ability: 'dex', skill: 'stealth' } })).json();
    assert.equal(both.roll.mode ?? both.mode, 'normal');
  } finally {
    await t.cleanup();
  }
});

test('stage 5: casting a spell from the sheet or on the map runs spell.cast; a module can’t give conditions there', async () => {
  const { t, base, add, module, sheet } = await table();
  try {
    const said = [];
    t.modules.events.on('message', (e) => said.push(e));
    await module({ key: 'announce', name: 'Announce', rules: [{ when: 'spell.cast', if: { gte: [{ var: 'spell.level' }, 1] }, do: [{ message: { text: '{creature.name} casts {spell.name} ({spell.from}, level {spell.level}, {spell.school})', to: 'table' } }] }] });
    await sheet(t.sam, { name: 'Thorin', classes: [{ name: 'Wizard', subclass: '', level: 3 }], abilities: { str: 10, dex: 12, con: 14, int: 16, wis: 10, cha: 8 }, spellcasting: { class: 'Wizard', slots_used: {}, pact_used: 0 }, spells: [{ id: 'sp1', name: 'Shield', level: 1, school: 'Abjuration' }] });
    const res = await t.request('POST', `/campaigns/${t.campaign.id}/sheet/spells/cast`, { as: t.sam.token, body: { id: 'sp1', slot: 2 } });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(said.map((s) => s.text), ['Thorin casts Shield (sheet, level 2, abjuration)']);
    // On the map: a druid's Bless (enchantment, concentration).
    await sheet(t.alex, { name: 'Lyra', classes: [{ name: 'Druid', subclass: '', level: 3 }], abilities: { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 10 }, spells: [{ name: 'Bless', level: 1, school: 'Enchantment', concentration: true, range: '30 feet', duration: 'Concentration, up to 1 minute', description: 'You bless up to three creatures of your choice within range.' }] });
    const lyra = await add({ kind: 'pc', name: 'Lyra', user_id: t.alex.id, x: 87.5, y: 52.5 });
    const bless = (await t.request('GET', `${base}/tokens/${lyra.id}/actions`, { as: t.alex.token })).json().actions.find((x) => x.name === 'Bless');
    const cast = await t.request('POST', `${base}/attack`, { as: t.alex.token, body: { attacker: lyra.id, action: bless.id, targets: [lyra.id] } });
    assert.equal(cast.statusCode, 200, cast.body);
    assert.equal(said.at(-1).text, 'Lyra casts Bless (map, level 1, enchantment)');
    const bad = checkModule({ key: 'x', name: 'X', rules: [{ when: 'spell.cast', do: [{ add_condition: { who: 'creature', condition: 'prone' } }] }] });
    assert.match(bad.problems.join(), /add_condition/);
  } finally {
    await t.cleanup();
  }
});

test('stage 5: a token moving runs token.moved with how far it went; a module can knock it prone', async () => {
  const { t, id, base, add, module } = await table();
  try {
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5 });
    const said = [];
    t.modules.events.on('message', (e) => said.push(e));
    // Nothing listens yet: a move is just a move.
    assert.equal((await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { x: 122.5, y: 52.5 } })).statusCode, 200);
    await module({ key: 'slip', name: 'Slippery', rules: [{ when: 'token.moved', if: { gte: [{ var: 'move.feet' }, 10] }, do: [{ add_condition: { who: 'creature', condition: 'prone' } }, { message: { text: '{creature.name} slips after {move.feet} ft', to: 'table' } }] }] });
    const short = await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { x: 157.5, y: 52.5 } });
    assert.equal(short.statusCode, 200, short.body);
    assert.equal(said.length, 0, '5 ft is too short');
    const far = (await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { x: 227.5, y: 52.5 } })).json();
    assert.deepEqual(said.map((s) => s.text), ['Goblin slips after 10 ft']);
    assert.deepEqual(far.token.conditions, ['prone'], 'the reply has the condition already');
    assert.deepEqual(t.maps.get(t.campaign.id, id).tokens.find((x) => x.id === goblin.id).conditions, ['prone']);
  } finally {
    await t.cleanup();
  }
});

test('stage 5: a module’s sheet rules change the character’s numbers, ride on the settings (never saved there), and are sent when modules change', async () => {
  const { t, mods, sheet } = await table();
  try {
    await sheet(t.sam, { name: 'Thorin', classes: [{ name: 'Fighter', subclass: '', level: 3 }], abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 } });
    const { computeSheet } = await import('@dndapp/shared/sheet.js');
    const hpMax = () => computeSheet(t.sheets.get(t.campaign.id, t.sam.id).sheet, t.store.getSettings(t.campaign.id)).values.hp_max;
    const before = hpMax();
    const heard = [];
    t.store.events.on('settings', (e) => heard.push(e.settings));
    const hardy = (await t.request('POST', `${mods}/install`, { body: { key: 'hardy_heroes' } })).json();
    assert.equal(heard.length, 0, 'installed, it is still off');
    await t.request('PATCH', `${mods}/${hardy.id}`, { body: { enabled: true } });
    assert.equal(heard.length, 1);
    assert.equal(heard[0].sheet_rules.length, 1);
    assert.equal(hpMax(), before + 5);
    await t.request('PATCH', `${mods}/${hardy.id}`, { body: { settings: { bonus: '10' } } });
    assert.equal(hpMax(), before + 10);
    assert.equal(heard.length, 2);
    // The players' page gets them with the campaign (and works the sheet out the same way).
    const me = (await t.request('GET', `/campaigns/${t.campaign.id}`, { as: t.sam.token })).json();
    assert.equal(me.settings.sheet_rules.length, 1);
    // Changing another setting doesn't save them with it.
    assert.equal((await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { weight: 'ignore' } })).statusCode, 200);
    const row = t.db.prepare('SELECT settings FROM campaign_settings WHERE campaign_id = ?').get(t.campaign.id);
    assert.equal(JSON.parse(row.settings).sheet_rules, undefined);
    await t.request('PATCH', `${mods}/${hardy.id}`, { body: { enabled: false } });
    assert.equal(hpMax(), before);
    assert.equal(t.store.getSettings(t.campaign.id).sheet_rules, undefined);
    // Only sheet_bonus at sheet, and no scripts.
    const bad = checkModule({ key: 'x', name: 'X', rules: [{ when: 'sheet', if: { script: 'return true' }, do: [{ message: { text: 'hi' } }, { sheet_bonus: { stat: 'luck', amount: 2 } }] }] });
    assert.match(bad.problems.join('\n'), /no scripts at sheet/);
    assert.match(bad.problems.join('\n'), /only sheet_bonus/);
    assert.match(bad.problems.join('\n'), /stat: one of/);
  } finally {
    await t.cleanup();
  }
});

test('stage 5: badges on tokens: each viewer gets the ones they may see, never a hidden token’s', async () => {
  const { t, id, base, add, mods, module } = await table();
  try {
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 87.5, y: 52.5 });
    const bandit = await add({ kind: 'enemy', name: 'Bandit', x: 157.5, y: 52.5 });
    const lurker = await add({ kind: 'enemy', name: 'Lurker', x: 227.5, y: 52.5, hidden: true });
    const bounty = (await t.request('POST', `${mods}/install`, { body: { key: 'bounties' } })).json();
    await t.request('PATCH', `${mods}/${bounty.id}`, { body: { enabled: true } });
    const m = await module({ key: 'marks', name: 'Marks', fields: { doom: { on: 'character', type: 'counter', label: 'Doom', max: 3, start: 1, see: 'owner', badge: true }, secret: { on: 'creature', type: 'check', label: 'Cursed', start: false, see: 'dm', badge: true } } });
    const set = (mid, key, field, value) => t.request('PATCH', `${mods}/${mid}/fields`, { body: { key, field, value } });
    await set(bounty.id, `t:${id}:${bandit.id}`, 'bounty', 50);
    await set(bounty.id, `t:${id}:${lurker.id}`, 'bounty', 99);
    await set(m.id, `t:${id}:${bandit.id}`, 'secret', true);
    const badges = async (who) => (await t.request('GET', `${base}/badges`, { as: who?.token })).json().badges;
    const dm = await badges();
    assert.deepEqual(dm[bandit.id].map((b) => b.text), ['Bounty (gp) 50', 'Cursed']);
    assert.deepEqual(dm[thorin.id].map((b) => b.text), ['Doom 1/3']);
    assert.ok(dm[lurker.id]);
    const sam = await badges(t.sam);
    assert.deepEqual(sam[bandit.id].map((b) => b.text), ['Bounty (gp) 50'], 'not the DM’s own field');
    assert.deepEqual(sam[thorin.id].map((b) => b.text), ['Doom 1/3'], 'his own');
    assert.equal(sam[lurker.id], undefined, 'a hidden token isn’t given away');
    const alex = await badges(t.alex);
    assert.equal(alex[thorin.id], undefined, 'someone else’s owner-only field');
    assert.ok(alex[bandit.id]);
  } finally {
    await t.cleanup();
  }
});

test('stage 6: a cantrip cast from the sheet is heard (nothing spent); arriving through a link, the clock and a new day, bringing the players', async () => {
  const { t, id, base, add, module, sheet } = await table();
  try {
    const said = [];
    t.modules.events.on('message', (e) => said.push(e.text));
    await module({
      key: 'world', name: 'World',
      rules: [
        { when: 'spell.cast', if: { var: 'spell.cantrip' }, do: [{ message: { text: '{creature.name} casts the cantrip {spell.name}', to: 'table' } }] },
        { when: 'token.arrived', do: [{ add_condition: { who: 'creature', condition: 'blinded' } }, { message: { text: '{creature.name} arrives on {map.name} by {arrival.how} from {arrival.from_map}', to: 'table' } }] },
        { when: 'time.passed', do: [{ message: { text: '{clock.minutes_passed} minutes pass; day {clock.day}', to: 'table' } }] },
        { when: 'day.started', do: [{ message: { text: 'A new day for {creature.name}', to: 'owner' } }] },
        { when: 'map.brought', do: [{ message: { text: 'The party gathers on {map.name}', to: 'table' } }] },
      ],
    });
    await sheet(t.sam, { name: 'Thorin', classes: [{ name: 'Wizard', subclass: '', level: 1 }], spellcasting: { class: 'Wizard', slots_used: {}, pact_used: 0 }, spells: [{ id: 'c1', name: 'Light', level: 0 }] });
    const cast = await t.request('POST', `/campaigns/${t.campaign.id}/sheet/spells/cantrip`, { as: t.sam.token, body: { id: 'c1' } });
    assert.equal(cast.statusCode, 200, cast.body);
    assert.equal(cast.json().level, 0);
    assert.deepEqual(said, ['Thorin casts the cantrip Light']);
    await sheet(t.alex, { name: 'Lyra', spells: [{ id: 's1', name: 'Shield', level: 1 }] });
    assert.match((await t.request('POST', `/campaigns/${t.campaign.id}/sheet/spells/cantrip`, { as: t.alex.token, body: { id: 's1' } })).json().error, /isn't a cantrip/);
    // A ritual cast as a ritual spends nothing; a spell that isn't one is refused.
    await sheet(t.alex, { name: 'Lyra', spells: [{ id: 's1', name: 'Shield', level: 1 }, { id: 'r1', name: 'Detect Magic', level: 1, ritual: true }] });
    assert.match((await t.request('POST', `/campaigns/${t.campaign.id}/sheet/spells/cantrip`, { as: t.alex.token, body: { id: 's1', ritual: true } })).json().error, /isn't a ritual/);
    const rit = await t.request('POST', `/campaigns/${t.campaign.id}/sheet/spells/cantrip`, { as: t.alex.token, body: { id: 'r1', ritual: true } });
    assert.deepEqual(rit.json(), { level: 1, ritual: true });

    // Down the stairs to another map: Thorin arrives there, and the module blinds him.
    const png = await terrain(700, 490, { size: 35 });
    const cellar = (await t.request('POST', `/campaigns/${t.campaign.id}/maps`, { body: { read: true, filename: 'cellar.png', data: png.toString('base64') } })).json().id;
    while (t.maps.get(t.campaign.id, cellar).reading.status === 'pending') await new Promise((r) => setTimeout(r, 10));
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 87.5, y: 52.5 });
    const link = (await t.request('PATCH', `${base}/links`, { body: { add: { x: 105, y: 52.5, to: cellar, label: 'Stairs' } } })).json().links[0];
    const used = await t.request('POST', `${base}/links/${link.id}/use`, { body: { token: thorin.id } });
    assert.equal(used.statusCode, 200, used.body);
    assert.equal(said.at(-1), 'Thorin arrives on Cave by link from Cave'.replace('on Cave', `on ${t.maps.get(t.campaign.id, cellar).name}`));
    assert.deepEqual(used.json().map.tokens.find((x) => x.name === 'Thorin').conditions, ['blinded'], 'the reply has it already');

    // The clock: 24 hours on (a dawn passes): time.passed once, day.started for each character (to them).
    const owner = [];
    t.modules.events.on('message', (e) => e.to === 'owner' && owner.push(e.user_id));
    const clock = (await t.request('POST', `/campaigns/${t.campaign.id}/clock`, { body: { add: 24 * 60, stop: false } })).json();
    assert.ok(said.includes('1440 minutes pass; day 2'), said.join(' | '));
    assert.ok(clock.notes.some((n) => /World: 1440 minutes pass/.test(n.text)));
    assert.deepEqual(owner.sort(), [t.sam.id, t.alex.id].sort());

    await t.request('POST', `${base}/bring`);
    assert.equal(said.at(-1), `The party gathers on ${t.maps.get(t.campaign.id, id).name}`);
  } finally {
    await t.cleanup();
  }
});

test('stage 6: ask_ai: the AI’s words arrive as the module’s message; tried, it only says it would; a campaign gets a few an hour', async () => {
  const asked = [];
  const { t, base, add, module, mods } = await table({
    structured: async (opts) => {
      if (opts.purpose !== 'modules:play') return readOut;
      asked.push(opts);
      return { text: 'The goblin shrieks and scrambles back.' };
    },
  });
  try {
    const heard = new Promise((resolve) => t.modules.events.on('message', (e) => e.module === 'Narrator' && resolve(e)));
    const narrator = { key: 'narrator', name: 'Narrator', summary: 'Narrates big hits.', rules: [{ when: 'creature.down', do: [{ ask_ai: { prompt: 'Describe how {creature.name} falls.', to: 'table' } }] }] };
    await module(narrator);
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 7, max: 7 } });
    await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { hp: { current: 0, max: 7 } } });
    const e = await heard;
    assert.equal(e.text, 'The goblin shrieks and scrambles back.');
    assert.equal(asked[0].task, 'modules_play');
    assert.equal(asked[0].campaignId, t.campaign.id);
    assert.match(asked[0].prompt, /Describe how Goblin falls\./);
    // Tried: nothing is asked.
    const tried = (await t.request('POST', `${mods}/try`, { body: { module: narrator, event: 'creature.down', facts: { creature: { name: 'Orc' } } } })).json();
    assert.ok(tried.notes.some((n) => /would ask the AI: Describe how Orc falls/.test(n.text)), JSON.stringify(tried));
    assert.equal(asked.length, 1);
    // The 31st in an hour is skipped (AI_PER_HOUR 30), and says why.
    let last;
    for (let i = 0; i < 30; i++) last = t.modules.emit(t.campaign.id, 'creature.down', { creature: { name: `Orc ${i}` } });
    assert.equal(asked.length, 30);
    assert.match(last.problems.join(), /too often this hour/);
    assert.ok(t.config.llm.tasks.modules_play.label);
  } finally {
    await t.cleanup();
  }
});

test('stage 7: modules that change the page: each viewer gets the page parts meant for them; a failing script is kept for the DM once a version', async () => {
  const { t, mods, module } = await table();
  try {
    const all = await module({ key: 'look', name: 'Look', page: { css: '.x { color: red; }', script: 'app.panel("float").append("hi");' } });
    await module({ key: 'dmtool', name: 'DM tool', page: { who: 'dm', script: 'app.panel("map");' } });
    await module({ key: 'plain', name: 'Plain', rules: [] });
    await module({ key: 'off', name: 'Off', page: { css: 'body { }' } }, { on: false });
    const pages = async (who) => (await t.request('GET', `/campaigns/${t.campaign.id}/module-pages`, { as: who?.token })).json().modules.map((m) => m.name);
    assert.deepEqual(await pages(), ['Look', 'DM tool']);
    assert.deepEqual(await pages(t.sam), ['Look']);
    assert.match(checkModule({ name: 'Bad', page: { script: 'app.(' } }).problems.join(), /page\.script/);
    assert.match(checkModule({ name: 'Bad', page: { who: 'cats', css: 'a{}' } }).problems.join(), /page\.who/);

    const said = [];
    t.modules.events.on('message', (e) => said.push(e));
    const report = (who, version) => t.request('POST', `${mods}/${all.id}/page-error`, { as: who.token, body: { message: 'app.nope is not a function', version } });
    assert.equal((await report(t.sam, 1)).json().kept, true);
    assert.equal((await report(t.alex, 1)).json().kept, false, 'once a version');
    assert.equal((await report(t.sam, 9)).json().kept, false, 'not an old or made-up version');
    const failed = said.filter((e) => /page code failed/.test(e.text));
    assert.equal(failed.length, 1);
    assert.equal(failed[0].to, 'dm');
    assert.match(failed[0].text, /page code failed \(on a player’s page\): app\.nope/);
    const card = (await t.request('GET', mods)).json().modules.find((m) => m.id === all.id);
    assert.equal(card.page_error.message, 'app.nope is not a function');
    // A new version starts clean.
    await t.request('PATCH', `${mods}/${all.id}`, { body: { module: { key: 'look', name: 'Look', page: { css: '.x { color: blue; }' } } } });
    assert.equal((await t.request('GET', mods)).json().modules.find((m) => m.id === all.id).page_error, null);
  } finally {
    await t.cleanup();
  }
});

test('stage 8: after an update every module is checked again: fine ones are noted, broken ones fixed by the AI (a new version), unfixable ones paused; a failing page script is fixed too', async () => {
  const asked = [];
  const fixedTalk = { key: 'talk', name: 'Talk', summary: 'Says hello each round.', rules: [{ when: 'round.start', do: [{ message: { text: 'Hello, round {combat.round}', to: 'table' } }] }] };
  const fixedLook = { key: 'look', name: 'Look', page: { script: 'app.toast("fine now");' } };
  const { t, module } = await table({
    structured: async (opts) => {
      if (opts.purpose !== 'modules:build') return readOut;
      asked.push(opts.prompt);
      const fix = /"key":"talk"/.test(opts.prompt) ? fixedTalk : /"key":"look"/.test(opts.prompt) ? fixedLook : null;
      return { reply: fix ? 'Moved it to the round’s start.' : 'I can’t.', module_json: fix ? JSON.stringify(fix) : '', feature_request: '', examples: [] };
    },
  });
  try {
    const fine = await module({ key: 'fine', name: 'Fine', rules: [{ when: 'round.start', do: [{ message: { text: 'ok', to: 'dm' } }] }] });
    const talk = await module({ ...fixedTalk });
    const lost = await module({ key: 'lost', name: 'Lost', rules: [{ when: 'round.start', do: [{ message: { text: 'x', to: 'dm' } }] }] });
    // As if saved by an older app: an event that's gone now, and checked with another engine.
    const age = (id, change) => {
      const row = t.db.prepare('SELECT data FROM modules WHERE id = ?').get(id);
      const data = JSON.parse(row.data);
      change(data);
      data.checked_with = '0.old';
      t.db.prepare('UPDATE modules SET data = ? WHERE id = ?').run(JSON.stringify(data), id);
    };
    age(fine.id, () => {});
    age(talk.id, (d) => { d.module.rules[0].when = 'round.begins'; });
    age(lost.id, (d) => { d.module.rules[0].when = 'lunch.time'; });
    const said = [];
    t.modules.events.on('message', (e) => said.push(e));

    const out = await t.moduleRepair.recheckAll();
    assert.deepEqual(out.map((x) => [x.name, x.result]), [['Fine', 'ok'], ['Talk', 'fixed'], ['Lost', 'paused']]);
    assert.equal(asked.length, 2, 'the AI is asked about the two broken ones');
    assert.match(asked[0], /no longer passes its checks/);
    assert.match(asked[0], /round\.begins/);
    const now = (id) => t.modules.get(t.campaign.id, id);
    assert.equal(now(fine.id).version, 1, 'a fine one gets no new version');
    assert.equal(now(talk.id).version, 2);
    assert.equal(now(talk.id).enabled, true);
    assert.equal(now(talk.id).source.made_by, 'ai');
    assert.match(now(lost.id).paused, /no longer works with this version of the app/);
    assert.match(now(lost.id).repair_failed.why, /lunch\.time/);
    assert.ok(said.some((e) => e.module === 'Talk' && e.to === 'dm' && /The AI fixed it \(version 2/.test(e.text)));
    // Checked once per engine: again, nothing to do.
    assert.deepEqual(await t.moduleRepair.recheckAll(), []);

    // A page script failing in a browser: the AI fixes it as a new version.
    const look = await module({ key: 'look', name: 'Look', page: { script: 'app.nope();' } });
    const fixed = new Promise((resolve) => t.modules.events.on('message', (e) => e.module === 'Look' && /The AI fixed it/.test(e.text) && resolve()));
    await t.request('POST', `/campaigns/${t.campaign.id}/modules/${look.id}/page-error`, { as: t.sam.token, body: { message: 'app.nope is not a function', version: 1 } });
    await fixed;
    assert.equal(now(look.id).version, 2);
    assert.equal(now(look.id).module.page.script, 'app.toast("fine now");');
  } finally {
    await t.cleanup();
  }
});

test('fights: turn.end, a fight starting and ending, initiative rolled or set (set_initiative), and a module starting a fight (start_fight)', async () => {
  const { t, id, base, add, module } = await table();
  try {
    const said = [];
    t.modules.events.on('message', (e) => said.push(e.text));
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 10, max: 10 } });
    const thorin = await add({ kind: 'pc', name: 'Thorin', user_id: t.sam.id, x: 52.5, y: 52.5 });
    await module({
      key: 'fights', name: 'Fights',
      rules: [
        { when: 'fight.started', do: [{ message: { text: 'Fight! {combat.count} in it', to: 'table' } }] },
        { when: 'initiative.rolled', if: { eq: [{ var: 'initiative.by' }, 'set'] }, do: [{ set_initiative: { who: 'creature', amount: 2, add: true } }] },
        { when: 'turn.end', do: [{ message: { text: '{creature.name} ends their turn', to: 'table' } }, { add_condition: { who: 'creature', condition: 'prone' } }] },
        { when: 'fight.ended', do: [{ message: { text: 'Over after {combat.round} rounds', to: 'table' } }] },
      ],
    });
    const fight = (body) => t.request('POST', `${base}/combat`, { body });
    const started = (await fight({ action: 'start' })).json();
    assert.ok(started.notes.includes('Fights: Fight! 2 in it'), JSON.stringify(started.notes));
    // Thorin's player says 12; the module adds 2.
    const set = (await fight({ action: 'set', id: thorin.id, init: 12 })).json();
    assert.equal(set.map.combat.entries.find((e) => e.id === thorin.id).init, 14);
    assert.ok(set.notes.some((n) => /Thorin's initiative is 14/.test(n)));
    await fight({ action: 'set', id: goblin.id, init: 1 });
    const first = (await fight({ action: 'next' })).json();
    assert.ok(!(first.notes ?? []).some((n) => /ends their turn/.test(n)), 'no turn had started yet');
    const second = (await fight({ action: 'next' })).json();
    assert.ok(second.notes.includes('Fights: Thorin ends their turn'), JSON.stringify(second.notes));
    assert.deepEqual(t.maps.get(t.campaign.id, id).tokens.find((x) => x.id === thorin.id).conditions, ['prone']);
    const ended = (await fight({ action: 'end' })).json();
    assert.ok(ended.notes.includes('Fights: Over after 1 rounds'), JSON.stringify(ended.notes));

    // An ambush: a module starts a fight when the players are brought here; the hidden assassin stays out of it.
    const assassin = await add({ kind: 'enemy', name: 'Assassin', x: 157.5, y: 52.5, hidden: true });
    assert.match((await t.request('POST', `/campaigns/${t.campaign.id}/modules`, { body: { module: { key: 'bad', name: 'Bad', rules: [{ when: 'turn.start', do: [{ start_fight: {} }] }] } } })).json().problems.join(' '), /start_fight" only works at/);
    await module({ key: 'ambush', name: 'Ambush', rules: [{ when: 'map.brought', do: [{ start_fight: { reason: 'ambush' } }] }] });
    const brought = (await t.request('POST', `${base}/bring`)).json();
    assert.ok(brought.combat, 'the reply has the fight');
    assert.deepEqual(brought.combat.entries.map((e) => e.id).sort(), [goblin.id, thorin.id].sort());
    assert.ok(!brought.combat.entries.some((e) => e.id === assassin.id));
    assert.ok(said.includes('Fight! 2 in it'));
    // A fight already on: nothing more.
    const again = (await t.request('POST', `${base}/bring`)).json();
    assert.equal(again.combat.round, brought.combat.round);
  } finally {
    await t.cleanup();
  }
});

test('modules hear damage, healing, conditions, a level, death saves and spells ending, however they changed; what a module does isn’t heard again', async () => {
  const { t, id, base, add, module, sheet } = await table();
  try {
    const said = [];
    t.modules.events.on('message', (e) => said.push(e.text));
    const goblin = await add({ kind: 'enemy', name: 'Goblin', x: 87.5, y: 52.5, hp: { current: 10, max: 10 } });
    await sheet(t.sam, { name: 'Thorin', classes: [{ name: 'Fighter', subclass: '', level: 1 }], hp: { current: 8, max: 12 } });
    await module({
      key: 'watch', name: 'Watch',
      rules: [
        { when: 'damage.taken', do: [{ message: { text: '{creature.name} takes {change.amount} ({change.before} to {change.after})', to: 'table' } }] },
        { when: 'healed', do: [{ message: { text: '{creature.name} heals {change.amount}', to: 'table' } }] },
        { when: 'condition.added', do: [{ message: { text: '{creature.name} is now {condition.name}', to: 'table' } }] },
        // Poisoned knocks you prone: done by the module, so "now prone" isn't heard again.
        { when: 'condition.added', if: { eq: [{ var: 'condition.name' }, 'poisoned'] }, do: [{ add_condition: { who: 'creature', condition: 'prone' } }] },
        { when: 'condition.removed', do: [{ message: { text: '{creature.name} is no longer {condition.name}', to: 'table' } }] },
        { when: 'level.up', do: [{ message: { text: '{creature.name} reaches level {level_up.to} ({level_up.class})', to: 'table' } }] },
        { when: 'death_save.made', do: [{ message: { text: '{creature.name} death save: {death_save.successes} up, {death_save.failures} down', to: 'table' } }] },
        { when: 'concentration.ended', do: [{ message: { text: '{creature.name} loses {spell.name}', to: 'table' } }] },
        { when: 'spell.ended', do: [{ message: { text: '{spell.name} ends', to: 'table' } }] },
      ],
    });
    // A token's hit points and conditions, by hand.
    await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { hp: { current: 6, max: 10 } } });
    await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { conditions: ['poisoned'] } });
    assert.deepEqual(said.splice(0), ['Goblin takes 4 (10 to 6)', 'Goblin is now poisoned']);
    assert.deepEqual(t.maps.get(t.campaign.id, id).tokens.find((x) => x.id === goblin.id).conditions.sort(), ['poisoned', 'prone']);
    await t.request('PATCH', `${base}/tokens/${goblin.id}`, { body: { hp: { current: 9, max: 10 }, conditions: [] } });
    assert.deepEqual(said.splice(0).sort(), ['Goblin heals 3', 'Goblin is no longer poisoned', 'Goblin is no longer prone']);

    // A character, from their sheet: hit points, a condition, concentration, death saves, a level.
    await sheet(t.sam, { hp: { current: 3, max: 12 }, conditions: ['frightened'], concentration: 'Bless' });
    assert.deepEqual(said.splice(0), ['Thorin takes 5 (8 to 3)', 'Thorin is now frightened']);
    await sheet(t.sam, { concentration: '', death_saves: { successes: 1, failures: 0 } });
    assert.deepEqual(said.splice(0), ['Thorin loses Bless', 'Thorin death save: 1 up, 0 down']);
    await sheet(t.sam, { classes: [{ name: 'Fighter', subclass: '', level: 2 }] });
    assert.deepEqual(said.splice(0), ['Thorin reaches level 2 (fighter)']);

    // A lasting spell ending on the map.
    t.maps.change(t.campaign.id, id, (m) => { m.spells = [{ id: 'spell01', name: 'Entangle', caster: goblin.id, caster_name: 'Goblin', user_id: null, action: '', slot: 1, concentration: false, rounds: 10, ends: null }]; });
    said.splice(0);
    t.maps.change(t.campaign.id, id, (m) => { m.spells = []; });
    assert.deepEqual(said.splice(0), ['Entangle ends']);
  } finally {
    await t.cleanup();
  }
});

test('items and coins: buying, selling and using an item are heard; give_item and give_coins put things on a character’s sheet', async () => {
  const { t, base, module } = await table();
  try {
    const said = [];
    t.modules.events.on('message', (e) => said.push(e.text));
    const { addToInventory } = await import('@dndapp/shared/gear.js');
    await (async () => {
      const got = (await t.request('GET', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token })).json();
      await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { ...got.sheet, name: 'Thorin', coins: { cp: 0, sp: 0, ep: 0, gp: 10, pp: 0 }, inventory: addToInventory([], { name: 'Wand of Fireballs', kind: 'magic' }, 1) }, version: got.version } });
    })();
    const items = `/campaigns/${t.campaign.id}/items`;
    const rope = (await t.request('POST', items, { body: { name: 'Rope', kind: 'gear', price: 100 } })).json();
    await t.request('POST', items, { body: { name: 'Lucky coin', kind: 'other', text: 'Once a day, reroll a 1.' } });
    const shops = `/campaigns/${t.campaign.id}/merchants`;
    let m = (await t.request('POST', shops, { body: { name: 'Mira', open: true } })).json();
    m = (await t.request('POST', `${shops}/${m.id}/stock`, { body: { item: rope.id, qty: null } })).json();
    assert.equal((await t.request('POST', `${base}/merchants/${m.id}`, { body: { x: 100, y: 100 } })).statusCode, 201);
    await module({
      key: 'trade', name: 'Trade',
      buttons: [{ id: 'reward', label: 'Reward', who: 'dm' }, { id: 'fine', label: 'Fine', who: 'dm' }],
      rules: [
        { when: 'item.bought', do: [{ message: { text: '{creature.name} bought {item.qty} {item.name} from {item.merchant} for {item.paid} cp', to: 'table' } }] },
        { when: 'item.used', do: [{ message: { text: '{creature.name} used {item.name} ({item.action})', to: 'table' } }] },
        { when: 'button.pressed', button: 'reward', do: [{ give_item: { who: 'creature', item: 'Lucky coin' } }, { give_coins: { who: 'creature', amount: 25, coin: 'gp' } }] },
        { when: 'button.pressed', button: 'fine', do: [{ give_coins: { who: 'creature', amount: -100, coin: 'gp' } }] },
      ],
    });
    const mod = (await t.request('GET', `/campaigns/${t.campaign.id}/modules`)).json().modules.find((x) => x.module.key === 'trade');
    const bought = await t.request('POST', `${shops}/${m.id}/buy`, { as: t.sam.token, body: { line: m.stock[0].id } });
    assert.equal(bought.statusCode, 200, bought.body);
    assert.deepEqual(said.splice(0), ['Thorin bought 1 Rope from Mira for 100 cp']);
    const potion = t.sheets.get(t.campaign.id, t.sam.id).sheet.inventory.find((g) => g.name === 'Wand of Fireballs');
    assert.ok(potion.actions?.length, 'a wand can be used from the sheet');
    {
      const used = await t.request('POST', `/campaigns/${t.campaign.id}/sheet/gear/use`, { as: t.sam.token, body: { id: potion.id, action: potion.actions[0].id } });
      assert.equal(used.statusCode, 200, used.body);
      assert.equal(said.splice(0).filter((x) => /used Wand of Fireballs/.test(x)).length, 1);
    }
    const press = (button) => t.request('POST', `/campaigns/${t.campaign.id}/modules/${mod.id}/buttons/${button}`, { body: { user_id: t.sam.id } });
    const reward = await press('reward');
    assert.equal(reward.statusCode, 200, reward.body);
    const sheet = t.sheets.get(t.campaign.id, t.sam.id).sheet;
    assert.equal(sheet.coins.gp, 9 + 25);
    const coin = sheet.inventory.find((g) => g.name === 'Lucky coin');
    assert.ok(coin, 'the DM’s own item');
    assert.match(coin.text, /reroll a 1/);
    // Too poor to pay the fine: nothing is taken, and the DM hears why.
    const fine = (await press('fine')).json();
    assert.equal(t.sheets.get(t.campaign.id, t.sam.id).sheet.coins.gp, 34);
    assert.match(JSON.stringify(fine), /can't pay 100 gp/);
    // Not a player's character: no sheet to give to; the checker wants an item's name.
    assert.match((await t.request('POST', `/campaigns/${t.campaign.id}/modules`, { body: { module: { key: 'x', name: 'X', rules: [{ when: 'round.start', do: [{ give_item: { item: 'Rope' } }] }] } } })).json().problems.join(' '), /no creature to act on/);
  } finally {
    await t.cleanup();
  }
});
