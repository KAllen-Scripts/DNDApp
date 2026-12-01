/**
 * The DM's Sessions tab: who's who in the transcripts and name spellings,
 * edited on the page (campaign/speakers.js).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPage, addDm } from './helpers.js';

const button = (page, scope, text) => page.$$(`${scope} button`).find((b) => b.textContent.trim() === text);

test("speakers: the DM links a transcript name to an account and adds a spelling; both are saved", async () => {
  await withPage({
    before: async (t) => {
      const dana = await addDm(t);
      await t.request('PUT', `/campaigns/${t.campaign.id}/glossary`, { as: dana.token, body: [{ term: 'Vexmoor', variants: ['Vex Moor'] }] });
      return { dana };
    },
    page: (t, { dana }) => ({ as: dana }),
  }, async (page, t) => {
    page.click('[data-tab=sessions]');
    await page.waitFor(() => page.$('#speakers-box'));
    const box = page.$('#speakers-box');
    box.open = true;
    box.dispatchEvent(new page.window.Event('toggle'));
    await page.waitFor(() => page.$('#speakers-box .glossary-row'));
    const rows = () => page.$$('#speakers-box .speaker-edit-row');
    const before = rows().length;
    assert.equal(page.$('#speakers-box .glossary-row input').value, 'Vexmoor');
    assert.equal(page.$$('#speakers-box .glossary-row input')[1].value, 'Vex Moor');

    page.click(button(page, '#speakers-box', 'Add a name'));
    const row = rows().at(-1);
    page.type(row.querySelector('input[aria-label="Name in the transcript"]'), 'Samwise99');
    const select = row.querySelector('select');
    select.value = String(t.sam.id);
    select.dispatchEvent(new page.window.Event('change'));
    page.click(button(page, '#speakers-box', 'Save who’s who'));
    await page.waitFor(() => page.text('#speakers-box .speaker-edit').includes('Saved'));
    const speakers = t.store.getSpeakers(t.campaign.id);
    assert.equal(speakers.length, before + 1);
    const added = speakers.find((s) => s.speaker === 'Samwise99');
    assert.equal(added.user_id, t.sam.id);
    assert.equal(added.display_name, 'Samwise99', 'shown as its own name when left blank');

    page.click(button(page, '#speakers-box', 'Add a spelling'));
    const g = page.$$('#speakers-box .glossary-row').at(-1).querySelectorAll('input');
    page.type(g[0], 'Brother Hal');
    page.type(g[1], 'Brother Howl, Bro Hal');
    page.click(button(page, '#speakers-box', 'Save spellings'));
    await page.waitFor(() => page.text('#speakers-box .glossary-edit').includes('Saved'));
    const glossary = t.store.getGlossary(t.campaign.id);
    assert.deepEqual(glossary.find((x) => x.term === 'Brother Hal').variants, ['Brother Howl', 'Bro Hal']);
  });
});
