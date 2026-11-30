import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, createFakeLLM } from './helpers.js';
import { planUsageView } from '../src/llm/common.js';
import { createClaudeCodeProvider } from '../src/llm/claude-code.js';

/** What the SDK's /usage call answers on a Max plan. */
const SDK_USAGE = {
  session: {},
  subscription_type: 'max',
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 41.6, resets_at: '2026-11-30T15:00:00Z' },
    seven_day: { utilization: 12, resets_at: '2026-12-04T09:00:00Z' },
    seven_day_opus: null,
    model_scoped: [{ display_name: 'Fable', utilization: 3, resets_at: '2026-12-04T09:00:00Z' }],
    extra_usage: { is_enabled: false },
  },
  behaviors: null,
};

test('planUsageView: the plan\'s windows in /usage\'s order, rounded, with per-model ones after', () => {
  const v = planUsageView(SDK_USAGE);
  assert.equal(v.available, true);
  assert.equal(v.subscription, 'max');
  assert.deepEqual(v.windows.map((w) => [w.id, w.used]), [['five_hour', 42], ['seven_day', 12], ['model:Fable', 3]]);
  assert.equal(v.windows[0].resets_at, '2026-11-30T15:00:00Z');
  assert.equal(v.extra, null);
  // API key or no plan: nothing available.
  assert.deepEqual(planUsageView({ rate_limits_available: false, rate_limits: null }), { available: false, subscription: null, windows: [], extra: null });
});

test('the Claude Code provider asks the SDK for /usage without sending a prompt, then closes it', async () => {
  let closed = false;
  let opts = null;
  const queryFn = ({ prompt, options }) => {
    opts = options;
    const q = (async function* () { for await (const m of prompt) yield m; })();
    q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET = async ({ skipBehaviors }) => {
      assert.equal(skipBehaviors, true);
      return SDK_USAGE;
    };
    q.close = () => { closed = true; };
    return q;
  };
  const provider = createClaudeCodeProvider({ config: { llm: { tasks: {} } }, usage: { record() {} }, queryFn });
  const plan = await provider.planUsage();
  assert.equal(plan.windows[0].used, 42);
  assert.equal(closed, true);
  assert.deepEqual(opts.tools, [], 'locked down like every other run');
  assert.equal(opts.env.ANTHROPIC_API_KEY, undefined);
});

test('GET /usage/plan: the admin and DMs see the plan\'s limits, asked at most once a minute; players are refused', async (t) => {
  let asked = 0;
  const llm = { ...createFakeLLM(), planUsage: async () => { asked++; return planUsageView(SDK_USAGE); } };
  const ctx = await setup({ llm });
  t.after(ctx.cleanup);
  const { request, sam, alex, auth, store } = ctx;

  const res = await request('GET', '/usage/plan');
  assert.equal(res.statusCode, 200);
  const plan = res.json();
  assert.equal(plan.available, true);
  assert.equal(plan.windows[0].used, 42);
  assert.ok(plan.checked_at);

  // A player who's no DM anywhere can't see it.
  assert.equal((await request('GET', '/usage/plan', { as: alex.token })).statusCode, 403);
  // A DM of another campaign (not the admin) can.
  const other = store.createCampaign('Sam runs this');
  auth.addMember(other.id, sam.id, 'dm');
  assert.equal((await request('GET', '/usage/plan', { as: sam.token })).statusCode, 200);

  // Cached: Claude Code was started once for all three.
  assert.equal(asked, 1);
  // fresh=1 only asks again once the answer is 10 seconds old.
  await request('GET', '/usage/plan?fresh=1');
  assert.equal(asked, 1);
});

test('GET /usage/plan: a failure to ask is shown, not thrown', async (t) => {
  const llm = { ...createFakeLLM(), planUsage: async () => { throw new Error('not logged in'); } };
  const ctx = await setup({ llm });
  t.after(ctx.cleanup);
  const res = await ctx.request('GET', '/usage/plan');
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().available, false);
  assert.match(res.json().error, /not logged in/);
});
