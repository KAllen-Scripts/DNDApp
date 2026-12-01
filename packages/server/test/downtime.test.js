/**
 * Downtime: the DM gives the party days; a player spends them on a project,
 * paying its gold from their coins (or not).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { projectPreset, spendDays, normalizeDowntime } from '@dndapp/shared/downtime.js';

test('downtime: presets and spending days (never past the goal or the bank)', () => {
  assert.deepEqual(projectPreset('crafting', { price: 50 }), { goal_days: 10, cost_gp: 25 }, '2014: 5 gp a day, half the price');
  assert.deepEqual(projectPreset('crafting', { price: 50, edition: '2024' }), { goal_days: 5, cost_gp: 25 });
  assert.deepEqual(projectPreset('training'), { goal_days: 250, cost_gp: 250 });
  const dt = normalizeDowntime({ days: 20, projects: [{ id: 'a', name: 'Longsword', kind: 'crafting', goal_days: 6, cost_gp: 12 }] });
  const res = spendDays(dt, 'a', 10);
  assert.equal(res.days, 6, 'only as many as the project needs');
  assert.equal(res.cost_gp, 12);
  assert.equal(res.downtime.days, 14);
  assert.ok(res.downtime.projects[0].finished);
  assert.match(spendDays(res.downtime, 'a', 1).error, /done/);
  assert.match(spendDays(normalizeDowntime({ projects: [{ id: 'b' }] }), 'b', 1).error, /No downtime days/);
});

test('downtime: the DM gives days; a player spends them on a project and pays from their coins', async () => {
  const t = await setup();
  const url = (p) => `/campaigns/${t.campaign.id}${p}`;
  try {
    const save = (who, sheet) => t.request('PUT', url('/sheet'), { as: who.token, body: { sheet, version: 0 } });
    assert.equal((await save(t.sam, { name: 'Thorin', coins: { gp: 10 }, downtime: { projects: [{ id: 'sword', name: 'Craft a longsword', kind: 'crafting', goal_days: 3, cost_gp: 8 }] } })).statusCode, 200);

    assert.equal((await t.request('POST', url('/downtime'), { as: t.sam.token, body: { days: 5 } })).statusCode, 403, 'only the DM gives days');
    const given = (await t.request('POST', url('/downtime'), { body: { days: 5, reason: 'a week in Fenwick' } })).json();
    assert.deepEqual(given.given, [t.sam.id]);
    assert.deepEqual(given.skipped, [t.alex.id], 'no sheet yet');

    const spent = (await t.request('POST', url('/sheet/downtime/spend'), { as: t.sam.token, body: { project: 'sword', days: 2 } })).json();
    assert.equal(spent.days, 2);
    assert.equal(spent.cost_gp, 6);
    assert.equal(spent.sheet.coins.gp, 4);
    assert.equal(spent.sheet.downtime.days, 3);
    assert.equal(spent.sheet.downtime.projects[0].done_days, 2);

    const broke = await t.request('POST', url('/sheet/downtime/spend'), { as: t.sam.token, body: { project: 'sword', days: 1 } });
    assert.equal(broke.statusCode, 200, 'the last 2 gp');
    assert.ok(broke.json().sheet.downtime.projects[0].finished);
    assert.equal((await t.request('POST', url('/sheet/downtime/spend'), { as: t.sam.token, body: { project: 'nope', days: 1 } })).statusCode, 400);
  } finally {
    await t.cleanup();
  }
});
