/**
 * Inline rolls: [[2d6+3]] in Markdown (the wiki, handouts, stat blocks…) is a
 * button that rolls on the server; dice in brackets aren't a wiki link.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm } from './helpers.js';
import { wikiLinks } from '../../shared/src/wiki.js';

test('inline rolls: dice in double brackets are not wiki links; names are', () => {
  assert.deepEqual(wikiLinks('[[2d6]] [[1d20+5|Sword]] [[d8 + 2]] [[Brother Hal]] [[d20 Club]] [[2d6 fire]]'), ['Brother Hal', 'd20 Club', '2d6 fire']);
});

test("inline rolls: a wiki page's [[2d6+3]] is a button a player clicks to roll; code and non-dice stay as text", async () => {
  await withPage({
    before: async (t) => {
      const dana = await addDm(t);
      await t.request('POST', `/campaigns/${t.campaign.id}/wiki`, { as: dana.token, body: { title: 'Trap', kind: 'lore', available: 'all', sections: [
        { heading: '', text: 'The blade does [[2d6+3]] slashing. Spot it: [[1d20+4|Perception]]. Not dice: `[[1d4]]` and [[ten]].', available: 'all' },
      ] } });
    },
    page: (t) => ({ as: t.sam, storage: { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false }) } }),
  }, async (page) => {
    page.click('[data-tab=wiki]');
    await page.waitFor(() => page.$$('#wiki-list button').some((b) => b.textContent.includes('Trap')));
    page.click(page.$$('#wiki-list button').find((b) => b.textContent.includes('Trap')));
    await page.waitFor(() => page.$('#wiki-main .inline-roll'));
    const rolls = page.$$('#wiki-main .inline-roll');
    assert.deepEqual(rolls.map((b) => b.textContent), ['2d6+3', 'Perception (1d20+4)']);
    assert.ok(page.text('#wiki-main code').includes('[[1d4]]'), 'code stays as typed');

    page.click(rolls[1]);
    await page.settle();
    const req = page.requests.findLast((r) => r.path.endsWith('/roll'));
    assert.equal(req.body.notation, '1d20+4');
    assert.equal(req.body.label, 'Perception');
    assert.ok(page.visible('#dice-result'));
  });
});
