/**
 * The compendium (campaign/compendium.js): ⚙ → Compendium, pick a part,
 * search, open an entry; its dice roll.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage } from './helpers.js';

test('compendium: a player searches the monsters, opens the goblin and rolls its scimitar', async () => {
  await withPage({ page: (t) => ({ as: t.sam, storage: { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false }) } }) }, async (page) => {
    page.click('#compendium-open');
    await page.waitFor(() => page.$$('#compendium-dialog .compendium-row').length);
    assert.ok(page.text('#compendium-dialog .compendium-list').includes('Cantrips'), 'spells by level first');
    page.click(page.$$('#compendium-dialog .compendium-kinds button').find((b) => b.textContent.startsWith('Monsters')));
    await page.waitFor(() => page.$('#compendium-dialog .compendium-row[data-name="Aboleth"]'));
    page.type('#compendium-dialog input[type=search]', 'goblin');
    await page.waitFor(() => page.$$('#compendium-dialog .compendium-row').length === 2);
    assert.deepEqual(page.$$('#compendium-dialog .compendium-row').map((b) => b.dataset.name), ['Goblin', 'Hobgoblin']);
    page.click('#compendium-dialog .compendium-row[data-name="Goblin"]');
    await page.waitFor(() => page.$('#compendium-dialog .compendium-entry .inline-roll'));
    assert.equal(page.text('#compendium-dialog .compendium-entry h3'), 'Goblin');
    const hit = page.$$('#compendium-dialog .compendium-entry .inline-roll').find((b) => b.dataset.roll === '1d20+4');
    page.click(hit);
    await page.settle();
    assert.equal(page.requests.findLast((r) => r.path.endsWith('/roll')).body.notation, '1d20+4');
  });
});
