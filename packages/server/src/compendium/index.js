/**
 * The players' compendium (gaps list, 2026-11-30): the SRD 5.1's spells,
 * monsters, magic items, equipment, conditions and rules, to browse without
 * asking Ask. Read-only, the same for everyone, no AI and no books. Spells come
 * from sheets/srd-spells.json; the rest from srd-compendium.json (built by
 * scripts/compendium/build.js). Each entry is { name, line, md }: md is
 * Markdown, with monsters' dice as inline rolls ([[2d6+5]]).
 */
import fs from 'node:fs';

const load = (file) => JSON.parse(fs.readFileSync(new URL(file, import.meta.url), 'utf8'));
const LEVELS = ['Cantrip', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

function spellEntry(s) {
  const kind = s.level ? `${LEVELS[s.level]}-level ${s.school.toLowerCase()}` : `${s.school} cantrip`;
  const md = [
    `*${kind}${s.ritual ? ' (ritual)' : ''}*`,
    [`**Casting Time** ${s.casting_time}`, `**Range** ${s.range}`, `**Components** ${s.components}${s.material ? ` (${s.material.replace(/\.$/, '')})` : ''}`,
      `**Duration** ${s.concentration ? 'Concentration, ' : ''}${s.duration}`, s.classes?.length ? `**Classes** ${s.classes.join(', ')}` : ''].filter(Boolean).join('  \n'),
    s.description,
    s.higher_levels ? `***At Higher Levels.*** ${s.higher_levels}` : '',
  ].filter(Boolean).join('\n\n');
  return { name: s.name, line: `${kind}${s.concentration ? ', concentration' : ''}`, level: s.level, md };
}

/** What each part is called, in the order the page shows them. */
export const COMPENDIUM_KINDS = { spells: 'Spells', monsters: 'Monsters', items: 'Magic items', equipment: 'Equipment', conditions: 'Conditions', rules: 'Rules' };
export const COMPENDIUM_SOURCE = 'SRD 5.1 (2014 rules), Creative Commons Attribution 4.0';

export function createCompendium() {
  let data = null;
  const all = () => {
    if (!data) {
      const rest = load('./srd-compendium.json');
      data = { spells: load('../sheets/srd-spells.json').spells.map(spellEntry), monsters: rest.monsters, items: rest.items, equipment: rest.equipment, conditions: rest.conditions, rules: rest.rules };
      for (const list of Object.values(data)) list.sort((a, b) => a.name.localeCompare(b.name));
    }
    return data;
  };
  const key = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return {
    /**
     * The entries of a kind whose name has the words searched for (or, with `text`, whose text has them),
     * names first. Each: { name, line }, plus level (spells) or cr (monsters) for grouping.
     */
    list(kind, { q = '', text = false, limit = 500 } = {}) {
      const words = key(q).split(' ').filter(Boolean);
      const has = (s) => { const k = key(s); return words.every((w) => k.includes(w)); };
      const named = [];
      const inText = [];
      for (const e of all()[kind] ?? []) {
        if (has(e.name)) named.push(e);
        else if (text && words.length && has(e.md)) inText.push(e);
      }
      return [...named, ...inText].slice(0, limit).map(({ name, line, level, cr }) => ({ name, line, ...(level != null && { level }), ...(cr != null && { cr }) }));
    },
    /** One entry by name, or null. */
    get(kind, name) {
      const k = key(name);
      return (all()[kind] ?? []).find((e) => key(e.name) === k) ?? null;
    },
    counts: () => Object.fromEntries(Object.keys(COMPENDIUM_KINDS).map((k) => [k, all()[k].length])),
  };
}
