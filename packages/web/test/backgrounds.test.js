/**
 * Backgrounds (sheet/background.js): picked in the builder's Background step, one applies itself to the
 * sheet, and Undo takes it back; the DM's own (campaign/backgrounds.js) are offered there too. Typing in
 * the sheet's Background box only names it (owner 2026-12-02: the builder's is the one place).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm } from './helpers.js';
import { emptySheet } from '@dndapp/shared/sheet.js';

const NO_3D = { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false }) };
const byLabel = (page, label) => page.el(`#sheet [aria-label="${label}"]`);
const button = (el, text) => [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const chip = (page, text) => [...page.document.querySelectorAll('#sheet .builder .help-chip')].find((b) => b.textContent.replace('✓ ', '').trim() === text);
const backgroundStep = (page) => page.click(page.el('#sheet .builder [data-step="background"]'));
const suggested = (page) => [...page.document.querySelectorAll('#dl-backgrounds option')].map((o) => o.value);

test('backgrounds: picking Acolyte in the builder ticks its skills, adds its feature, fills only what is empty, and Undo puts it back', async () => {
  await withPage({
    before: async (t) => { t.sheets.save(t.campaign.id, t.sam.id, { ...emptySheet({ name: 'Thorin' }), equipment: 'My own pack', skills: { religion: 'expertise' } }); },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t) => {
    page.click('[data-tab=sheet]');
    assert.ok(suggested(page).includes('Acolyte'));
    assert.ok(!suggested(page).includes('Sage (2024)') && !suggested(page).includes('Farmer'), "2014 game: 2024's backgrounds aren't suggested");
    backgroundStep(page);
    assert.ok(!chip(page, 'Sage (2024)'));
    page.click(chip(page, 'Acolyte'));
    await page.waitFor(() => page.text('#sheet-status') === 'Saved' && t.sheets.get(t.campaign.id, t.sam.id).sheet.background === 'Acolyte');
    const { sheet } = t.sheets.get(t.campaign.id, t.sam.id);
    assert.equal(sheet.skills.insight, 'proficient');
    assert.equal(sheet.skills.religion, 'expertise', 'expertise is never lowered');
    assert.match(sheet.features, /Shelter of the Faithful/);
    assert.equal(sheet.equipment, 'My own pack', 'equipment already typed is kept');
    assert.match(page.text('#sheet .builder [data-background="Acolyte"]'), /Shelter of the Faithful/, 'what it gives');
    assert.equal(page.$('#sheet .bg-applied, #sheet .bg-gives'), null, 'no second copy under the Background box');

    page.click('#sheet .builder .build-undo');
    await page.waitFor(() => page.text('#sheet-status') === 'Saved' && !t.sheets.get(t.campaign.id, t.sam.id).sheet.skills.insight);
    const back = t.sheets.get(t.campaign.id, t.sam.id).sheet;
    assert.equal(back.background, '');
    assert.doesNotMatch(back.features, /Shelter/);
  });
});

test('backgrounds: typing a background in the sheet\'s box names it and applies nothing', async () => {
  await withPage({
    before: async (t) => { t.sheets.save(t.campaign.id, t.sam.id, { ...emptySheet({ name: 'Wren' }), classes: [{ name: 'Ranger', level: 1 }] }); },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t) => {
    page.click('[data-tab=sheet]');
    page.type(byLabel(page, 'Background'), 'Outlander');
    await page.waitFor(() => page.text('#sheet-status') === 'Saved' && t.sheets.get(t.campaign.id, t.sam.id).sheet.background === 'Outlander');
    assert.deepEqual(t.sheets.get(t.campaign.id, t.sam.id).sheet.skills, {});
  });
});

test("backgrounds: the DM makes one in Campaign settings; a player's builder offers it live and applies it", async () => {
  await withPage({ before: async (t) => ({ dana: await addDm(t) }), page: (t, { dana }) => ({ as: dana, storage: NO_3D }) }, async (page, t) => {
    page.click('#settings-open');
    page.click(button(page.el('#settings-dialog'), '+ New background'));
    page.type('#settings-dialog .bg-form [aria-label="Name"]', 'River Smuggler');
    page.click('#settings-dialog [data-bg="skills-stealth"]');
    page.click('#settings-dialog [data-bg="skills-deception"]');
    page.type('#settings-dialog [aria-label="Feature name"]', 'Quiet Water');
    page.click(button(page.el('#settings-dialog'), 'Save background'));
    await page.waitFor(() => /Saved River Smuggler/.test(page.text('#settings-dialog')), { what: 'the background to save' });
    assert.match(page.text('#settings-dialog .bg-list'), /River Smuggler/);
    const [b] = t.store.getSettings(t.campaign.id).backgrounds;
    assert.deepEqual([b.name, b.skills, b.feature.name], ['River Smuggler', ['stealth', 'deception'], 'Quiet Water']);
  });

  await withPage({
    before: async (t) => {
      t.sheets.save(t.campaign.id, t.sam.id, emptySheet({ name: 'Thorin' }));
    },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t) => {
    page.click('[data-tab=sheet]');
    assert.ok(!suggested(page).includes('Hill Bandit'));
    await t.request('PATCH', `/campaigns/${t.campaign.id}/settings`, { body: { backgrounds: [{ name: 'Hill Bandit', skills: ['stealth', 'survival'], feature: { name: 'Hideout', text: 'You know a cave.' } }] } });
    await page.waitFor(() => suggested(page).includes('Hill Bandit'), { what: "the DM's background to reach the sheet" });
    backgroundStep(page);
    page.click(chip(page, 'Hill Bandit'));
    await page.waitFor(() => page.text('#sheet-status') === 'Saved' && t.sheets.get(t.campaign.id, t.sam.id).sheet.background === 'Hill Bandit');
    const { sheet } = t.sheets.get(t.campaign.id, t.sam.id);
    assert.equal(sheet.skills.survival, 'proficient');
    assert.match(sheet.features, /Hideout/);
  });
});
