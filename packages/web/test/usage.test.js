/**
 * AI usage (page/usage.js): the Claude plan's limits as /usage shows them, for the DM and the admin.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm, addAccount, createFakeLLM } from './helpers.js';

const plan = () => ({
  available: true,
  subscription: 'max',
  windows: [
    { id: 'five_hour', label: 'This 5-hour window', used: 42, resets_at: new Date(Date.now() + 3600_000).toISOString() },
    { id: 'seven_day', label: 'This week (all models)', used: 93, resets_at: new Date(Date.now() + 3 * 86_400_000).toISOString() },
  ],
  extra: null,
});

test('AI usage: the DM opens it from the account menu and sees the plan\'s limits and the campaign\'s month', async () => {
  await withPage({
    setup: { llm: { ...createFakeLLM(), planUsage: async () => plan() } },
    before: async (t) => {
      t.db.prepare("INSERT INTO llm_usage (provider, campaign_id, purpose, model, input_tokens, output_tokens, duration_ms) VALUES ('claude-code', ?, 'archivist:session', 'opus', 1000, 200, 60000)").run(t.campaign.id);
      return { dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page) => {
    assert.equal(page.$('#usage-open').hidden, false, 'the DM has AI usage in the menu');
    page.click('#usage-open');
    await page.settle();
    const dialog = page.$('#usage-dialog');
    assert.equal(dialog.open, true);
    const bars = [...dialog.querySelectorAll('.usage-window')];
    assert.equal(bars.length, 2);
    assert.match(page.text(bars[0]), /This 5-hour window.*42% used, resets (at|[A-Z][a-z]{2}) \d/); // the day instead, when it's past midnight
    assert.ok(bars[1].classList.contains('high'), 'nearly used up shows red');
    assert.match(page.text(dialog), /Plan: Max/);
    assert.match(page.text(dialog.querySelector('.usage-table')), /The archivist \(sessions\)\s*1\s*1,200/);
  });
});

test('AI usage: players don\'t get it', async () => {
  await withPage({
    before: async (t) => ({ pat: await addAccount(t, 'Pat', { role: 'player', character: 'Pip' }) }),
    page: (t, { pat }) => ({ as: pat }),
  }, async (page) => {
    assert.equal(page.$('#usage-open').hidden, true);
  });
});
