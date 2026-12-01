/**
 * Downtime on the sheet (sheet/downtime.js) and the DM's days in the Rest dialog.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm } from './helpers.js';

const button = (page, scope, text) => page.$$(`${scope} button`).find((b) => b.textContent.trim() === text);

test('downtime: a player adds a crafting project and spends banked days on it, paying from their coins', async () => {
  await withPage({
    before: async (t) => {
      await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { name: 'Thorin', coins: { gp: 30 }, downtime: { days: 6 } }, version: 0 } });
    },
    page: (t) => ({ as: t.sam }),
  }, async (page, t) => {
    page.click('[data-tab=sheet]');
    await page.waitFor(() => page.$('#downtime-box'));
    page.click('#sheet-tab-features-button');
    assert.equal(page.$('#downtime-box input[aria-label="Downtime days to spend"]').value, '6');
    const add = page.$('#downtime-box .dt-add');
    const kind = add.querySelector('select');
    kind.value = 'crafting';
    kind.dispatchEvent(new page.window.Event('change'));
    page.type(add.querySelector('input[type=text]'), 'Craft a longsword');
    page.type(add.querySelector('input[type=number]'), '15');
    page.click(button(page, '#downtime-box', 'Add a project'));
    assert.match(page.text('#downtime-box [role=status]'), /3 days, 8 gp/);
    assert.equal(page.$('#downtime-box .dt-name').value, 'Craft a longsword');

    page.$('#downtime-box .dt-spend input[type=number]').value = '2';
    page.click(button(page, '#downtime-box', 'Spend'));
    await page.waitFor(() => /2 days on Craft a longsword, paid 6 gp/.test(page.text('#downtime-box [role=status]')));
    const saved = t.sheets.get(t.campaign.id, t.sam.id).sheet;
    assert.equal(saved.downtime.days, 4);
    assert.equal(saved.downtime.projects[0].done_days, 2);
    assert.equal(saved.coins.gp, 24);
  });
});

test('downtime: the DM gives the party days from the Rest dialog', async () => {
  await withPage({
    before: async (t) => {
      await t.request('PUT', `/campaigns/${t.campaign.id}/sheet`, { as: t.sam.token, body: { sheet: { name: 'Thorin' }, version: 0 } });
      return { dana: await addDm(t) };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t) => {
    page.click('#rest-open');
    await page.waitFor(() => page.$('#rest-dialog .rest-downtime'));
    page.$('#rest-dialog .rest-days').value = '10';
    page.click(button(page, '#rest-dialog', 'Give days'));
    await page.waitFor(() => /10 downtime days for/.test(page.text('#rest-dialog')));
    assert.equal(t.sheets.get(t.campaign.id, t.sam.id).sheet.downtime.days, 10);
  });
});
