/**
 * The table chat (campaign/table-chat.js): send to everyone, whisper to the
 * DM; a message from someone else arrives live and counts on the button.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm } from './helpers.js';

test('table chat: a player messages the table, whispers to the DM, and hears another player live', async () => {
  await withPage({
    before: async (t) => ({ dana: await addDm(t) }),
    page: (t) => ({ as: t.sam }),
  }, async (page, t, { dana }) => {
    assert.ok(page.visible('#talk-open'));
    page.click('#talk-open');
    assert.ok(page.visible('#talk-panel'));
    assert.match(page.text('#talk-list'), /No messages yet/);
    await page.waitFor(() => page.$$('#talk-to option').length > 1);

    page.type('#talk-text', 'Hello all');
    page.submit('#talk-panel form');
    await page.waitFor(() => page.text('#talk-list').includes('Hello all'));

    const toDm = page.$$('#talk-to option').find((o) => o.textContent === 'Whisper to The DM');
    page.$('#talk-to').value = toDm.value;
    page.$('#talk-to').dispatchEvent(new page.window.Event('change'));
    page.type('#talk-text', 'I pocket the gem');
    page.submit('#talk-panel form');
    await page.waitFor(() => page.$$('#talk-list .talk-msg.whisper').length === 1);
    assert.match(page.text('#talk-list .whisper'), /You → the DM/);
    assert.equal(page.requests.findLast((r) => r.path.endsWith('/chat') && r.method === 'POST').body.to, dana.id ?? dana.user?.id ?? Number(toDm.value));

    // Shut, a message from Alex counts on the button.
    page.click('#talk-panel .icon-btn');
    await t.request('POST', `/campaigns/${t.campaign.id}/chat`, { as: t.alex.token, body: { text: 'Roll [[1d20+2]] for it' } });
    await page.waitFor(() => page.text('#talk-open .talk-unread') === '1');
    page.click('#talk-open');
    assert.ok(!page.visible('#talk-open .talk-unread'));
    assert.ok(page.$('#talk-list .inline-roll'), 'dice in a message roll');
  });
});
