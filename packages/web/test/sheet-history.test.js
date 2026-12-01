/**
 * ⋯ More → History (sheet/history.js, GET /sheet/history, POST /sheet/restore): earlier versions of the
 * active character, grouped autosaves, and Restore saving an old version as a new one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage } from './helpers.js';
import { emptySheet } from '@dndapp/shared/sheet.js';

const NO_3D = { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false }) };

test('sheet history: earlier versions listed newest first; Restore puts one back as a new version', async () => {
  await withPage({
    before: async (t) => {
      const cid = t.campaign.id;
      t.sheets.save(cid, t.sam.id, { ...emptySheet({ name: 'Thorin' }), classes: [{ name: 'Fighter', level: 1 }] }, { reason: 'made' });
      t.sheets.save(cid, t.sam.id, { ...emptySheet({ name: 'Thorin' }), classes: [{ name: 'Fighter', level: 2 }] }, { reason: 'level up' });
      t.sheets.save(cid, t.sam.id, { ...emptySheet({ name: 'Thorin the Mistaken' }), classes: [{ name: 'Wizard', level: 2 }] });
    },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t) => {
    page.click('[data-tab=sheet]');
    page.click('#sheet-history');
    await page.waitFor(() => !page.el('#sheet-history-list').hidden, { what: 'the history' });
    const rows = page.$$('#sheet-history-list .history-row');
    assert.equal(rows.length, 3);
    assert.match(page.text(rows[0]), /now/);
    assert.match(page.text(rows[1]), /level up · Thorin: .*Fighter 2/);

    page.answers.confirm = [true];
    page.click(page.el('#sheet-history-list [aria-label="Restore version 2"]'));
    await page.waitFor(() => /Restored the sheet/.test(page.text('#sheet-status')), { what: 'the restore' });
    const saved = t.sheets.get(t.campaign.id, t.sam.id);
    assert.equal(saved.version, 4);
    assert.equal(saved.sheet.name, 'Thorin');
    assert.equal(saved.sheet.classes[0].name, 'Fighter');
    assert.equal(page.el('#sheet-history-list').hidden, true);
    // The restore is in the history too, so it can be undone.
    assert.equal(t.sheets.history(t.campaign.id, t.sam.id)[0].reason, 'restored version 2');
  });
});

test('sheet history: a stale page can\'t restore over a newer save (409); no version, 404', async () => {
  await withPage({
    before: async (t) => {
      t.sheets.save(t.campaign.id, t.sam.id, { ...emptySheet({ name: 'A' }) }, { reason: 'one' });
      t.sheets.save(t.campaign.id, t.sam.id, { ...emptySheet({ name: 'B' }) }, { reason: 'two' });
    },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (_page, t) => {
    const post = (body) => t.request('POST', `/campaigns/${t.campaign.id}/sheet/restore`, { as: t.sam.token, body });
    assert.equal((await post({ version: 1, current: 1 })).statusCode, 409);
    assert.equal((await post({ version: 9 })).statusCode, 404);
    assert.equal((await post({ version: 1, current: 2 })).statusCode, 200);
  });
});
