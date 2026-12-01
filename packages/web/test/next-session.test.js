/**
 * The next session (campaign/next-session.js): the DM sets when the group
 * plays next; a player sees it in the top bar and says if they're coming.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm } from './helpers.js';

const button = (page, scope, text) => page.$$(`${scope} button`).find((b) => b.textContent.trim() === text);

test('next session: the DM sets the date; players have no button until then', async () => {
  await withPage({
    before: async (t) => ({ dana: await addDm(t) }),
    page: (t, { dana }) => ({ as: dana }),
  }, async (page) => {
    assert.ok(page.visible('#next-open'), 'the DM always has it');
    page.click('#next-open');
    await page.waitFor(() => page.$('#next-dialog form'));
    assert.match(page.text('#next-dialog'), /Not set yet/);
    page.type('#next-dialog input[aria-label="Date and time"]', '2099-12-05T19:00');
    page.type('#next-dialog input[aria-label="Where"]', 'Discord');
    page.submit('#next-dialog form');
    await page.waitFor(() => page.text('#next-dialog').includes('Who’s coming'));
    const req = page.requests.findLast((r) => r.path.endsWith('/settings'));
    assert.equal(req.body.next_session.where, 'Discord');
    assert.equal(new Date(req.body.next_session.at).getTime(), new Date('2099-12-05T19:00').getTime(), 'the DM\'s local time, sent as an ISO time');
    assert.match(page.text('#next-open'), /^📅Next: /);
    assert.match(page.text('#next-dialog'), /Not said yet/);
  });
});

test('next session: a player sees the date in the top bar and says they are coming', async () => {
  await withPage({
    before: async (t) => {
      const dana = await addDm(t);
      await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { as: dana.token, body: { next_session: { at: '2099-12-05T19:00:00Z', where: 'Sam’s flat' } } });
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t) => {
    assert.ok(page.visible('#next-open'));
    assert.ok(page.$('#next-open').classList.contains('needs-reply'));
    page.click('#next-open');
    await page.waitFor(() => button(page, '#next-dialog', 'Coming'));
    assert.match(page.text('#next-dialog'), /Sam’s flat/);
    assert.ok(!page.$('#next-dialog form'), 'no form for a player');
    page.click(button(page, '#next-dialog', 'Coming'));
    await page.waitFor(() => button(page, '#next-dialog', 'Coming')?.getAttribute('aria-pressed') === 'true');
    assert.ok(!page.$('#next-open').classList.contains('needs-reply'));
    assert.match(page.text('#next-dialog'), /1 coming/);
  });
});

test('next session: players have no button while none is set', async () => {
  await withPage({ page: (t) => ({ as: t.sam }) }, async (page) => {
    assert.ok(!page.visible('#next-open'));
  });
});
