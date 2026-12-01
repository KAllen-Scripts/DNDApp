/**
 * The encounter builder in the DM's Bestiary (creatures/encounter.js): the party's levels from their sheets,
 * creatures and how many, how hard it is by the DMG, and putting them all on the map.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm, importMap, mapReading, createFakeLLM } from './helpers.js';
import { emptySheet } from '@dndapp/shared/sheet.js';

const llm = () => createFakeLLM({ structured: () => mapReading() });

test('encounter builder: party levels from sheets, goblins and an ogre rated by the 2014 DMG, then placed on the map', async () => {
  await withPage({
    setup: { llm: llm() },
    before: async (t) => {
      const dana = await addDm(t);
      const map = await importMap(t, { patch: { shown: true, grid: { size: 35, x: 0, y: 0 } } });
      await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { edition: '2014' } });
      t.sheets.save(t.campaign.id, t.sam.id, { ...emptySheet(), name: 'Thorin', classes: [{ name: 'Fighter', subclass: '', level: 3 }] });
      const make = async (name, challenge) => (await t.request('POST', `/campaigns/${t.campaign.id}/creatures`, { body: { name, kind: 'enemy', stats: { text: `**${name}**`, challenge } }, as: dana.token })).json();
      return { dana, map, goblin: await make('Goblin', '1/4 (50 XP)'), ogre: await make('Ogre', '2 (450 XP)') };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t, { map, goblin, ogre }) => {
    page.click('[data-tab=map]');
    await page.settle();
    page.click('[data-tab=creatures]');
    await page.settle();
    page.click('#creature-encounter');
    await page.waitFor(() => page.$('#creature-dialog').open && page.$('#creature-dialog .encounter-party'));
    const dialog = page.$('#creature-dialog');
    assert.match(page.text('#creature-dialog .encounter-party'), /Thorin level/);
    // Only Thorin counts (Alex has no sheet: untick them).
    const alex = [...dialog.querySelectorAll('.encounter-party label')].find((l) => /no sheet yet/.test(l.textContent));
    page.type(alex.querySelector('input[type=checkbox]'), false);
    const pick = dialog.querySelector('.encounter-add select');
    page.type(pick, String(goblin.creature?.id ?? goblin.id));
    page.type(dialog.querySelector('.encounter-add select'), String(goblin.creature?.id ?? goblin.id));
    // Two goblins against one level 3 character: 100 XP × 2 (×1.5 stepped up for a party under 3) = 200: medium (150) for him.
    assert.match(page.text('#creature-dialog .encounter-result'), /Medium · 100 XP × 2 for 2 = 200/);
    page.type(dialog.querySelector('.encounter-add select'), String(ogre.creature?.id ?? ogre.id));
    assert.match(page.text('#creature-dialog .encounter-result'), /^Deadly/);

    page.click([...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Place on map'));
    await page.waitFor(() => t.maps.get(t.campaign.id, map.id).tokens.length === 3);
    assert.deepEqual(t.maps.get(t.campaign.id, map.id).tokens.map((x) => x.name).sort(), ['Goblin 1', 'Goblin 2', 'Ogre']);
  });
});
