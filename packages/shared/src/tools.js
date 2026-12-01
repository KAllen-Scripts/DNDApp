/**
 * Tools the character is proficient with (each rolls a check: the ability's modifier + proficiency, doubled
 * with expertise) and the languages they speak, as lists on the sheet (`tools`, `languages`). The sheet's
 * "Other proficiencies & languages" text stays for anything else; names found in it are offered for the lists.
 */
import { str } from './clean.js';

const ABILITY_KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

// The PHB's tools, with the ability their checks most often use (the DM may call for another; the sheet can change it).
export const TOOLS = {
  "Alchemist's supplies": 'int', "Brewer's supplies": 'int', "Calligrapher's supplies": 'dex', "Carpenter's tools": 'str',
  "Cartographer's tools": 'int', "Cobbler's tools": 'dex', "Cook's utensils": 'wis', "Glassblower's tools": 'int',
  "Jeweler's tools": 'int', "Leatherworker's tools": 'dex', "Mason's tools": 'str', "Painter's supplies": 'wis',
  "Potter's tools": 'int', "Smith's tools": 'str', "Tinker's tools": 'dex', "Weaver's tools": 'dex', "Woodcarver's tools": 'dex',
  'Disguise kit': 'cha', 'Forgery kit': 'dex', 'Herbalism kit': 'wis', "Navigator's tools": 'wis', "Poisoner's kit": 'int',
  "Thieves' tools": 'dex', 'Dice set': 'wis', 'Dragonchess set': 'int', 'Playing card set': 'wis', 'Three-Dragon Ante set': 'wis',
  'Bagpipes': 'cha', 'Drum': 'cha', 'Dulcimer': 'cha', 'Flute': 'cha', 'Lute': 'cha', 'Lyre': 'cha', 'Horn': 'cha', 'Pan flute': 'cha',
  'Shawm': 'cha', 'Viol': 'cha', 'Vehicles (land)': 'dex', 'Vehicles (water)': 'wis',
};

export const LANGUAGES = [
  'Common', 'Dwarvish', 'Elvish', 'Giant', 'Gnomish', 'Goblin', 'Halfling', 'Orc', 'Abyssal', 'Celestial', 'Draconic', 'Deep Speech',
  'Infernal', 'Primordial', 'Sylvan', 'Undercommon', "Thieves' Cant", 'Druidic', 'Common Sign Language',
];

const MAX_TOOLS = 40;
const MAX_LANGUAGES = 40;

/** The sheet's tools, cleaned: [{ name, ability, expertise }], one per name. */
export function normalizeTools(list) {
  const seen = new Set();
  const out = [];
  for (const t of Array.isArray(list) ? list : []) {
    const name = str(t?.name, 80).trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push({ name, ability: ABILITY_KEYS.includes(t.ability) ? t.ability : toolAbility(name), expertise: !!t.expertise });
    if (out.length >= MAX_TOOLS) break;
  }
  return out;
}

/** The sheet's languages, cleaned: names, one each. */
export function normalizeLanguages(list) {
  const seen = new Set();
  const out = [];
  for (const l of Array.isArray(list) ? list : []) {
    const name = str(l, 60).trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
    if (out.length >= MAX_LANGUAGES) break;
  }
  return out;
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ').trim();

/** The usual ability for a tool's checks (its PHB name, matched loosely), else Intelligence. */
export function toolAbility(name) {
  const n = norm(name);
  const hit = Object.entries(TOOLS).find(([k]) => norm(k) === n || n.includes(norm(k).replace(/ (tools|supplies|kit|set|utensils)$/, '')));
  return hit ? hit[1] : 'int';
}

/** A tool's check bonus: the ability's modifier plus proficiency (twice with expertise). */
export function toolBonus(tool, calc) {
  const mod = Number(calc?.values?.[`mod.${tool.ability}`]) || 0;
  const pb = Number(calc?.values?.proficiency_bonus) || 0;
  return mod + pb * (tool.expertise ? 2 : 1);
}

/** Tools and languages named in a text (the sheet's proficiencies box) that the lists don't have yet. */
export function foundInText(text, { tools = [], languages = [] } = {}) {
  const t = ` ${norm(text).replace(/[^a-z0-9() -]+/g, ' ')} `;
  const has = (k) => t.includes(` ${norm(k).replace(/[^a-z0-9() -]+/g, ' ')} `) || t.includes(` ${norm(k)}s `);
  const haveT = new Set(tools.map((x) => norm(x.name)));
  const haveL = new Set(languages.map(norm));
  return {
    tools: Object.keys(TOOLS).filter((k) => has(k) && !haveT.has(norm(k))),
    languages: LANGUAGES.filter((k) => has(k) && !haveL.has(norm(k))),
  };
}
