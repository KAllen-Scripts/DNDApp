/**
 * The encounter builder (the DM's Bestiary): pick creatures and how many, see how hard the fight is
 * for the party (2014: easy/medium/hard/deadly; 2024: low/moderate/high, shared/encounter.js), then
 * put them all on the map on screen. The party's levels come from their sheets and can be changed here.
 */
import { api } from '../page/api.js';
import { $, h } from '../page/dom.js';
import { challengeLabel } from '/shared/bestiary.js';
import { encounterDifficulty, xpForChallenge } from '/shared/encounter.js';

// Kept while the page is open, so closing the dialog doesn't lose the encounter.
const enc = { campaignId: null, lines: [], party: null, edition: '2014' };

const num = (n) => Number(n).toLocaleString('en-GB');
const challengeOf = (c) => c.stats?.challenge ?? '';

/**
 * Open the builder. `creatures()`: the bestiary; `place(lines)`: puts [{ creature, count }] on the map
 * on screen (resolves to a message); `fromMap()`: the enemies on the map on screen as [{ name, challenge, count }].
 */
export async function encounterDialog({ campaignId, creatures, place, fromMap, guarded }) {
  if (enc.campaignId !== campaignId) Object.assign(enc, { campaignId, lines: [], party: null });
  if (!enc.party) {
    const res = await guarded(() => api('GET', `/campaigns/${campaignId}/encounter/party`));
    if (!res) return;
    enc.edition = res.edition;
    enc.party = res.party.map((p) => ({ ...p, on: true, level: p.level ?? 1, guessed: p.level == null }));
  }
  const dialog = $('#creature-dialog');
  const result = h('div', { class: 'encounter-result', role: 'status' });
  const partyBox = h('div', { class: 'encounter-party' });
  const linesBox = h('div', { class: 'encounter-lines' });
  const list = creatures().filter((c) => c.group === 'creature' && !c.finding);
  const pick = h('select', { 'aria-label': 'Add a creature' },
    h('option', { value: '' }, list.length ? 'Add from your bestiary…' : 'Your bestiary is empty'),
    ...list.map((c) => h('option', { value: String(c.id) }, `${c.name}${challengeOf(c) ? ` (CR ${challengeLabel(challengeOf(c))})` : ''}`)));
  const note = h('p', { class: 'muted small', role: 'status' });

  const draw = () => {
    partyBox.replaceChildren(...(enc.party.length ? enc.party.map((p) => {
      const level = h('input', { type: 'number', min: '1', max: '20', step: '1', value: String(p.level), class: 'map-num', 'aria-label': `${p.character || p.name}'s level` });
      level.addEventListener('input', () => { p.level = Math.min(20, Math.max(1, Math.round(Number(level.value)) || 1)); p.guessed = false; score(); });
      const on = h('input', { type: 'checkbox', checked: p.on, 'aria-label': `${p.character || p.name} is in it` });
      on.addEventListener('change', () => { p.on = on.checked; score(); });
      return h('label', { class: 'encounter-row' }, on, h('span', { class: 'encounter-name' }, p.character || p.name), ' level ', level,
        p.guessed ? h('span', { class: 'muted small' }, ' (no sheet yet)') : null);
    }) : [h('p', { class: 'muted small' }, 'No players in this campaign yet.')]));
    linesBox.replaceChildren(...(enc.lines.length ? enc.lines.map((line, i) => {
      const count = h('input', { type: 'number', min: '1', max: '20', step: '1', value: String(line.count), class: 'map-num', 'aria-label': `How many ${line.name}` });
      count.addEventListener('input', () => { line.count = Math.min(20, Math.max(1, Math.round(Number(count.value)) || 1)); score(); });
      const xp = xpForChallenge(line.challenge);
      return h('div', { class: 'encounter-row', 'data-name': line.name }, count, ' × ', h('span', { class: 'encounter-name' }, line.name),
        h('span', { class: 'muted small' }, line.challenge ? ` CR ${challengeLabel(line.challenge)}${xp != null ? ` · ${num(xp)} XP each` : ''}` : ' no challenge rating (not counted)'),
        h('button', { type: 'button', class: 'ghost small', 'aria-label': `Take out ${line.name}`, onclick: () => { enc.lines.splice(i, 1); draw(); } }, '×'));
    }) : [h('p', { class: 'muted small' }, 'Add creatures from your bestiary, or the enemies on the map.')]));
    score();
  };

  const score = () => {
    const r = encounterDifficulty({ edition: enc.edition, levels: enc.party.filter((p) => p.on).map((p) => p.level), monsters: enc.lines });
    const bands = Object.entries(r.thresholds).map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)} ${num(v)}`).join(' · ');
    const total = r.edition === '2014' && r.multiplier !== 1 ? `${num(r.xp)} XP × ${r.multiplier} for ${r.count} = ${num(r.adjusted)}` : `${num(r.adjusted)} XP`;
    result.dataset.rating = r.rating;
    result.replaceChildren(...[
      h('strong', { class: 'encounter-rating' }, r.label),
      r.count ? h('span', {}, ` · ${total}`) : null,
      h('div', { class: 'muted small' }, `The party's ${r.edition} ${r.edition === '2024' ? 'budget' : 'thresholds'}: ${bands}`),
      r.unknown ? h('div', { class: 'muted small' }, `${r.unknown} without a challenge rating aren't counted.`) : null].filter(Boolean));
  };

  const add = () => {
    const c = list.find((x) => String(x.id) === pick.value);
    pick.value = '';
    if (!c) return;
    const line = enc.lines.find((l) => l.id === c.id);
    if (line) line.count = Math.min(20, line.count + 1);
    else enc.lines.push({ id: c.id, name: c.name, challenge: challengeOf(c), count: 1 });
    draw();
  };
  pick.addEventListener('change', add);

  const loadMap = () => {
    const found = fromMap();
    if (!found) return void (note.textContent = 'Open a map on the Map tab first.');
    if (!found.length) return void (note.textContent = 'No enemies on the map on screen.');
    enc.lines = found.map((f) => ({ id: list.find((c) => c.name.toLowerCase() === f.name.toLowerCase())?.id ?? null, ...f }));
    note.textContent = 'The enemies on the map on screen.';
    draw();
  };

  const placeAll = async () => {
    const lines = enc.lines.filter((l) => l.id != null).map((l) => ({ creature: list.find((c) => c.id === l.id), count: l.count })).filter((l) => l.creature);
    if (!lines.length) return void (note.textContent = 'Only creatures from your bestiary can be placed from here.');
    note.textContent = await place(lines);
  };

  dialog.replaceChildren(
    h('div', { class: 'map-dialog-inner encounter' },
      h('h2', {}, 'Encounter'),
      h('p', { class: 'muted small' }, `How hard a fight is for the party, by the ${enc.edition} Dungeon Master's Guide. Untick anyone who isn't there.`),
      h('h3', {}, 'The party'), partyBox,
      h('h3', {}, 'The creatures'), linesBox,
      h('div', { class: 'encounter-add' }, pick,
        h('button', { type: 'button', class: 'ghost', title: 'Count the enemies on the map open on the Map tab', onclick: loadMap }, 'Enemies on the map'),
        h('button', { type: 'button', class: 'ghost', onclick: () => { enc.lines = []; note.textContent = ''; draw(); } }, 'Clear')),
      result, note,
      h('div', { class: 'map-dialog-actions' },
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'ghost', onclick: () => dialog.close() }, 'Close'),
        h('button', { type: 'button', class: 'primary', title: 'Put them all on the map open on the Map tab', onclick: () => placeAll().catch((err) => { note.textContent = err.message; }) }, 'Place on map'))));
  draw();
  dialog.showModal();
}
