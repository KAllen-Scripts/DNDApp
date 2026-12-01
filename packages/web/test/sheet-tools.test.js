/**
 * The sheet's Tools & languages box (sheet/tools.js): tools roll checks with proficiency (or expertise),
 * languages as chips, and names in the proficiencies text offered to add.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage } from './helpers.js';
import { emptySheet } from '@dndapp/shared/sheet.js';

const NO_3D = { 'dndapp.dice': JSON.stringify({ threeD: false, sound: false }) };
const byLabel = (page, label) => page.el(`#sheet [aria-label="${label}"]`);

test('sheet tools: a tool from the notes is added, rolls Dex + proficiency, doubled with expertise; languages are chips', async () => {
  await withPage({
    before: async (t) => {
      t.sheets.save(t.campaign.id, t.sam.id, {
        ...emptySheet({ name: 'Vex' }), classes: [{ name: 'Rogue', level: 1 }], abilities: { str: 10, dex: 16, con: 10, int: 10, wis: 10, cha: 10 },
        proficiencies_languages: "Thieves' tools, Elvish, light armour",
      });
    },
    page: (t) => ({ as: t.sam, storage: NO_3D }),
  }, async (page, t) => {
    page.click('[data-tab=sheet]');
    assert.match(page.text('#sheet .found-profs'), /Thieves' tools/);
    page.click(byLabel(page, "Add the tool Thieves' tools"));
    page.click(byLabel(page, 'Add the language Elvish'));
    assert.equal(page.el('#sheet .found-profs').hidden, true);
    assert.equal(page.text('#sheet .tool-row .tool-bonus'), '+5');
    page.click(byLabel(page, "Roll Thieves' tools"));
    await page.settle();
    let sent = page.requests.filter((r) => r.path.endsWith('/roll')).at(-1).body;
    assert.equal(sent.notation, '1d20+5');
    assert.match(sent.label, /Thieves' tools check/);

    page.type(byLabel(page, "Thieves' tools: expertise"), true);
    assert.equal(page.text('#sheet .tool-row .tool-bonus'), '+7');

    page.type(byLabel(page, 'Add a language'), 'Draconic');
    byLabel(page, 'Add a language').dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert.match(page.text('#sheet .lang-list'), /Elvish.*Draconic/);
    await page.waitFor(() => page.text('#sheet-status') === 'Saved', { what: 'the save' });
    const { sheet } = t.sheets.get(t.campaign.id, t.sam.id);
    assert.deepEqual(sheet.tools, [{ name: "Thieves' tools", ability: 'dex', expertise: true }]);
    assert.deepEqual(sheet.languages, ['Elvish', 'Draconic']);
  });
});
