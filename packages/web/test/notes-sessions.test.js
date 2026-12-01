/**
 * Sessions built from players' notes, for a game nobody recorded: a player sends
 * their notes from the Notes tab; the DM builds one from the Sessions tab.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm } from './helpers.js';

const button = (page, scope, text) => page.$$(`${scope} button`).find((b) => b.textContent.trim() === text);

test('notes-only session: a player sends a day\'s notes to the archivist from the Notes tab', async () => {
  await withPage({
    before: async (t) => {
      await t.request('POST', `/campaigns/${t.campaign.id}/notes`, { as: t.sam.token, body: { text: 'Odo the hermit at the bridge', session_date: '2026-10-08' } });
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t) => {
    page.click('[data-tab=notes]');
    await page.waitFor(() => button(page, '#notes', 'Send my notes to the archivist'));
    page.click(button(page, '#notes', 'Send my notes to the archivist'));
    await page.waitFor(() => /Session 1: the archivist is reading/.test(page.text('#notes .notes-from')));
    await t.jobs.idle();
    const [s] = (await t.request('GET', `/campaigns/${t.campaign.id}/sessions`, { as: t.sam.token })).json();
    assert.deepEqual([s.number, s.played_on], [1, '2026-10-08']);
  });
});

test('notes-only session: the DM builds a waiting day from notes on the Sessions tab', async () => {
  await withPage({
    before: async (t) => {
      await t.request('POST', `/campaigns/${t.campaign.id}/notes`, { as: t.sam.token, body: { text: 'A note', session_date: '2026-10-08' } });
      return { dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana, campaign: t.campaign }),
  }, async (page, t) => {
    page.click('[data-tab=sessions]');
    await page.waitFor(() => button(page, '#sessions .notice', 'Build from notes'));
    page.click(button(page, '#sessions .notice', 'Build from notes'));
    await page.waitFor(() => /From notes \(no transcript\)/.test(page.text('#sessions .sessions-list')));
    await t.jobs.idle();
  });
});
