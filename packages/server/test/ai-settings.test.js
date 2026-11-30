/**
 * The admin's AI choices per campaign (owner, 2026-11-30: "Anything at all that uses the AI should have a setting in
 * the admin panel to set, per campaign, the model and effort level"): llm/settings.js, the admin routes in
 * routes/accounts.js, and the providers running each task on the campaign's choice.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.js';
import { createClaudeCodeProvider } from '../src/llm/claude-code.js';
import { createApiProvider } from '../src/llm/api.js';
import { createUsage } from '../src/llm/common.js';
import { taskSetting, normalizeAiSettings } from '../src/llm/settings.js';
import { openDb } from '../src/db/index.js';
import { createArchive } from '../src/archive.js';
import { createStore } from '../src/store.js';

const ai = (t, cid = t.campaign.id, opts) => t.request('GET', `/admin/campaigns/${cid}/ai`, opts);
const put = (t, tasks, cid = t.campaign.id, opts = {}) => t.request('PUT', `/admin/campaigns/${cid}/ai`, { body: { tasks }, ...opts });

test('admin: every AI task in config.llm.tasks is listed with its default, and nothing is changed at first', async () => {
  const t = await setup();
  try {
    const res = await ai(t);
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.deepEqual(body.tasks.map((x) => x.id), Object.keys(t.config.llm.tasks));
    for (const id of ['archivist', 'qa', 'qa_fast', 'qa_quick', 'walls', 'wiki_list']) assert.ok(body.tasks.some((x) => x.id === id), id);
    const walls = body.tasks.find((x) => x.id === 'walls');
    assert.deepEqual(walls.default, { model: t.config.llm.tasks.walls.model, effort: t.config.llm.tasks.walls.effort });
    assert.equal(walls.model, null);
    assert.equal(walls.effort, null);
    assert.ok(walls.label && walls.about);
    assert.deepEqual(body.efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
    assert.ok(body.models.includes(t.config.llm.tasks.qa.model));
    // Only the admin.
    assert.equal((await ai(t, t.campaign.id, { as: t.sam.token })).statusCode, 403);
    assert.equal((await put(t, {}, t.campaign.id, { as: t.sam.token })).statusCode, 403);
  } finally {
    await t.cleanup();
  }
});

test('admin: a campaign\'s choice replaces the default in that campaign only, is archived, and can be reset', async () => {
  const t = await setup();
  try {
    const other = t.store.createCampaign('Other Campaign');
    const res = await put(t, { walls: { effort: 'low' }, qa: { model: 'claude-sonnet-5-5', effort: '' }, archivist: { model: '  ', effort: '' } });
    assert.equal(res.statusCode, 200, res.body);
    const view = res.json();
    assert.deepEqual([view.tasks.find((x) => x.id === 'walls').effort, view.tasks.find((x) => x.id === 'qa').model], ['low', 'claude-sonnet-5-5']);
    assert.equal(view.tasks.find((x) => x.id === 'archivist').model, null, 'blank is the default');
    assert.deepEqual(t.store.getAiSettings(t.campaign.id), { walls: { effort: 'low' }, qa: { model: 'claude-sonnet-5-5' } });

    const deps = { db: t.db, config: t.config };
    assert.deepEqual(taskSetting(deps, 'walls', t.campaign.id), { model: t.config.llm.tasks.walls.model, effort: 'low' });
    assert.deepEqual(taskSetting(deps, 'qa', t.campaign.id), { model: 'claude-sonnet-5-5', effort: t.config.llm.tasks.qa.effort });
    assert.deepEqual(taskSetting(deps, 'walls', other.id), { model: t.config.llm.tasks.walls.model, effort: t.config.llm.tasks.walls.effort });
    assert.deepEqual(taskSetting(deps, 'walls', null), { model: t.config.llm.tasks.walls.model, effort: t.config.llm.tasks.walls.effort });

    // The DM's AI walls dialog shows the campaign's effort as the one used when they don't pick.
    assert.equal((await t.request('GET', `/campaigns/${t.campaign.id}/maps`)).json().walls_effort, 'low');

    // Archived, so a rebuild keeps it.
    const file = path.join(t.dir, 'archive', t.campaign.slug, 'ai.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).tasks, { walls: { effort: 'low' }, qa: { model: 'claude-sonnet-5-5' } });
    const db = openDb(':memory:');
    try {
      createStore({ db, archive: createArchive(path.join(t.dir, 'archive')), config: t.config }).restoreFromArchive();
      const cid = db.prepare('SELECT id FROM campaigns WHERE slug = ?').get(t.campaign.slug).id;
      assert.deepEqual(taskSetting({ db, config: t.config }, 'walls', cid).effort, 'low');
    } finally {
      db.close();
    }

    // Bad values are refused with a reason.
    assert.match((await put(t, { nope: { effort: 'low' } })).json().error, /no AI task called "nope"/);
    assert.match((await put(t, { qa: { effort: 'extreme' } })).json().error, /effort must be one of/);
    assert.match((await put(t, { qa: { model: 'two words' } })).json().error, /doesn't look like a model/);
    assert.equal((await put(t, { qa: { effort: 'extreme' } })).statusCode, 400);

    // Reset: everything back on the defaults.
    assert.deepEqual((await put(t, {})).json().tasks.filter((x) => x.model || x.effort), []);
    assert.deepEqual(t.store.getAiSettings(t.campaign.id), {});
  } finally {
    await t.cleanup();
  }
});

test('the providers run each task on the campaign\'s choice; a pick for one call (AI walls) still wins', async () => {
  const t = await setup();
  try {
    t.store.setAiSettings(t.campaign.id, { qa: { model: 'claude-haiku-4-5', effort: 'max' }, walls: { effort: 'low' } });
    const taskFor = (task, cid) => taskSetting({ db: t.db, config: t.config }, task, cid);
    const usage = createUsage({ db: t.db, config: t.config });

    const calls = [];
    const queryFn = ({ options }) => {
      calls.push(options);
      return (async function* () {
        yield { type: 'result', subtype: 'success', is_error: false, result: 'Hi', total_cost_usd: 0, usage: {} };
      })();
    };
    const cc = createClaudeCodeProvider({ config: t.config, usage, queryFn, taskFor });
    const tool = { name: 'echo', description: 'e', schema: { shape: {} }, run: async () => '' };
    await cc.agent({ task: 'qa', purpose: 'qa', system: 's', prompt: 'q', tools: [tool], limits: { maxToolCalls: 1, maxCostUsd: 1 }, campaignId: t.campaign.id });
    assert.deepEqual([calls[0].model, calls[0].effort], ['claude-haiku-4-5', 'max']);
    await cc.research({ task: 'walls', purpose: 'p', system: 's', prompt: 'q', campaignId: t.campaign.id });
    assert.equal(calls[1].effort, 'low');
    await cc.research({ task: 'qa', purpose: 'p', system: 's', prompt: 'q' });
    assert.deepEqual([calls[2].model, calls[2].effort], [t.config.llm.tasks.qa.model, t.config.llm.tasks.qa.effort], 'no campaign: the default');

    const requests = [];
    const client = {
      beta: {
        messages: {
          stream: (req) => {
            requests.push(req);
            return { on() {}, finalMessage: async () => ({ content: [{ type: 'text', text: '{}' }], usage: {}, stop_reason: 'end_turn' }) };
          },
        },
      },
    };
    const { z } = await import('zod');
    const api = createApiProvider({ config: t.config, usage, client, taskFor });
    await api.structured({ task: 'walls', purpose: 'map:walls', system: 's', prompt: 'p', schema: z.object({}), campaignId: t.campaign.id });
    assert.equal(requests[0].output_config.effort, 'low');
    await api.structured({ task: 'walls', purpose: 'map:walls', system: 's', prompt: 'p', schema: z.object({}), campaignId: t.campaign.id, effort: 'high' });
    assert.equal(requests[1].output_config.effort, 'high', "the DM's pick for this run");
  } finally {
    await t.cleanup();
  }
});

test('normalizeAiSettings keeps only known tasks and valid values', () => {
  const tasks = { qa: {}, walls: {} };
  assert.deepEqual(
    normalizeAiSettings({ qa: { model: ' claude-opus-5-5[1m] ', effort: 'nope' }, walls: { effort: 'xhigh' }, gone: { effort: 'low' }, bad: 3 }, tasks),
    { qa: { model: 'claude-opus-5-5[1m]' }, walls: { effort: 'xhigh' } },
  );
  assert.deepEqual(normalizeAiSettings(null, tasks), {});
});
