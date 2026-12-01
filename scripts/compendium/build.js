/**
 * Builds packages/server/src/compendium/srd-compendium.json (the players'
 * compendium: SRD 5.1 monsters, magic items, equipment, conditions and rules)
 * from the 5e-bits/5e-database JSON files (MIT; the SRD text is CC BY 4.0).
 * Spells aren't here: the compendium reads server/src/sheets/srd-spells.json.
 *
 *   node scripts/compendium/build.js <folder with 5e-SRD-*.json, named Monsters.json, Magic-Items.json, Equipment.json, Conditions.json, Rule-Sections.json>
 *
 * Get them from https://raw.githubusercontent.com/5e-bits/5e-database/main/src/2014/en/5e-SRD-<name>.json.
 * Each entry becomes { name, line (a short summary for the list), md (Markdown) }. Dice in
 * monsters' attacks become inline rolls ([[1d20+9|to hit]], [[2d6+5]]).
 */
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
if (!dir) throw new Error('Give the folder with the downloaded JSON files.');
const read = (name) => JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
const out = new URL('../../packages/server/src/compendium/srd-compendium.json', import.meta.url);

const mod = (n) => { const m = Math.floor((n - 10) / 2); return m >= 0 ? `+${m}` : String(m); };
const crText = (cr) => (cr === 0.125 ? '1/8' : cr === 0.25 ? '1/4' : cr === 0.5 ? '1/2' : String(cr));
const join = (list) => list.filter(Boolean).join(', ');
const paras = (desc) => (Array.isArray(desc) ? desc.join('\n\n') : String(desc ?? ''));

/** Dice in a stat block's text as inline rolls: "+9 to hit" and "(2d6 + 5)". */
const rolls = (text) => String(text ?? '')
  .replace(/([+-]\d+) to hit/g, (_, b) => `[[1d20${b}|${b} to hit]]`)
  .replace(/\((\d+d\d+(?:\s*[+-]\s*\d+)?)\)/g, (_, d) => `([[${d.replace(/\s+/g, '')}]])`);

function monster(m) {
  const ac = (m.armor_class ?? []).map((a) => `${a.value}${a.type && a.type !== 'dex' ? ` (${a.type})` : ''}`).join(', ');
  const speed = Object.entries(m.speed ?? {}).map(([k, v]) => (k === 'walk' ? v : `${k} ${v}`)).join(', ');
  const abil = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'];
  const saves = (m.proficiencies ?? []).filter((p) => p.proficiency.index.startsWith('saving-throw')).map((p) => `${p.proficiency.name.replace('Saving Throw: ', '')} +${p.value}`);
  const skills = (m.proficiencies ?? []).filter((p) => p.proficiency.index.startsWith('skill')).map((p) => `${p.proficiency.name.replace('Skill: ', '')} +${p.value}`);
  const senses = Object.entries(m.senses ?? {}).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`);
  const ci = (m.condition_immunities ?? []).map((c) => c.name);
  const block = (title, list) => (list?.length ? [`**${title}**`, ...list.map((a) => `***${a.name}.*** ${rolls(a.desc)}`)].join('\n\n') : '');
  const md = [
    `*${m.size} ${m.type}${m.subtype ? ` (${m.subtype})` : ''}, ${m.alignment}*`,
    [`**Armor Class** ${ac}`, `**Hit Points** ${m.hit_points} ([[${m.hit_points_roll ?? m.hit_dice}]])`, `**Speed** ${speed}`].join('  \n'),
    `| STR | DEX | CON | INT | WIS | CHA |\n|---|---|---|---|---|---|\n| ${abil.map((a) => `${m[a]} (${mod(m[a])})`).join(' | ')} |`,
    [
      saves.length && `**Saving Throws** ${join(saves)}`,
      skills.length && `**Skills** ${join(skills)}`,
      m.damage_vulnerabilities?.length && `**Damage Vulnerabilities** ${join(m.damage_vulnerabilities)}`,
      m.damage_resistances?.length && `**Damage Resistances** ${join(m.damage_resistances)}`,
      m.damage_immunities?.length && `**Damage Immunities** ${join(m.damage_immunities)}`,
      ci.length && `**Condition Immunities** ${join(ci)}`,
      `**Senses** ${join(senses)}`,
      `**Languages** ${m.languages || '—'}`,
      `**Challenge** ${crText(m.challenge_rating)} (${(m.xp ?? 0).toLocaleString('en')} XP)`,
    ].filter(Boolean).join('  \n'),
    (m.special_abilities ?? []).map((a) => `***${a.name}.*** ${rolls(a.desc)}`).join('\n\n'),
    block('Actions', m.actions),
    block('Reactions', m.reactions),
    m.legendary_actions?.length ? block('Legendary Actions', m.legendary_actions) : '',
  ].filter(Boolean).join('\n\n');
  return { name: m.name, line: `${m.size} ${m.type}, CR ${crText(m.challenge_rating)}`, cr: m.challenge_rating, type: m.type, md };
}

function magicItem(i) {
  const [first, ...rest] = i.desc ?? [];
  return { name: i.name, line: first ?? i.rarity?.name ?? '', rarity: i.rarity?.name ?? '', md: `*${first ?? ''}*\n\n${rest.join('\n\n')}` };
}

function equipment(e) {
  const cost = e.cost ? `${e.cost.quantity} ${e.cost.unit}` : '';
  const facts = [
    e.category_range || e.armor_category && `${e.armor_category} armor` || e.gear_category?.name || e.tool_category || e.vehicle_category || e.equipment_category?.name,
    cost && `**Cost** ${cost}`,
    e.weight != null && `**Weight** ${e.weight} lb.`,
    e.damage && `**Damage** [[${e.damage.damage_dice}]] ${e.damage.damage_type?.name?.toLowerCase() ?? ''}`,
    e.two_handed_damage && `**Two-handed** [[${e.two_handed_damage.damage_dice}]]`,
    e.range?.long && `**Range** ${e.range.normal}/${e.range.long} ft.`,
    e.properties?.length && `**Properties** ${e.properties.map((p) => p.name.toLowerCase()).join(', ')}`,
    e.armor_class && `**Armor Class** ${e.armor_class.base}${e.armor_class.dex_bonus ? ` + Dex${e.armor_class.max_bonus ? ` (max ${e.armor_class.max_bonus})` : ''}` : ''}`,
    e.str_minimum ? `**Strength** ${e.str_minimum}` : '',
    e.stealth_disadvantage && '**Stealth** disadvantage',
    e.speed && `**Speed** ${e.speed.quantity} ${e.speed.unit}`,
    e.capacity && `**Carrying capacity** ${e.capacity}`,
  ].filter(Boolean);
  const contents = e.contents?.length ? `\n\n**Contains:** ${e.contents.map((c) => `${c.item.name}${c.quantity > 1 ? ` ×${c.quantity}` : ''}`).join(', ')}` : '';
  return { name: e.name, line: join([e.equipment_category?.name, cost]), category: e.equipment_category?.name ?? '', md: `${facts.join('  \n')}${e.desc?.length ? `\n\n${paras(e.desc)}` : ''}${contents}` };
}

const conditions = read('Conditions').map((c) => ({ name: c.name, line: String(c.desc?.[0] ?? '').replace(/^[-*]\s*/, '').slice(0, 120), md: paras(c.desc) }));
const rules = read('Rule-Sections').map((r) => ({ name: r.name, line: '', md: paras(r.desc).replace(/^## .*\n+/, '') }));

const data = {
  _license: 'Text from the System Reference Document 5.1 (SRD 5.1) by Wizards of the Coast LLC, https://dnd.wizards.com/resources/systems-reference-document, licensed under the Creative Commons Attribution 4.0 International License, https://creativecommons.org/licenses/by/4.0/legalcode. Data prepared by the 5e-bits/5e-database project (MIT), https://github.com/5e-bits/5e-database.',
  monsters: read('Monsters').map(monster),
  items: read('Magic-Items').filter((i) => !i.variant).map(magicItem),
  equipment: read('Equipment').map(equipment),
  conditions,
  rules,
};
fs.writeFileSync(out, JSON.stringify(data));
console.log(Object.entries(data).filter(([k]) => k !== '_license').map(([k, v]) => `${k} ${v.length}`).join(', '), `${Math.round(fs.statSync(out).size / 1024)} KB`);
