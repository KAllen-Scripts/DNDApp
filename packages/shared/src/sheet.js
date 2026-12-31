/**
 * Character sheet rules (D&D 5e, 2014 Player's Handbook).
 *
 * Plain JS (it imports only gear.js, the inventory rules, wild-shape.js, companions.js and class-features.js): the server uses it, and the web page loads the
 * same file from /shared/sheet.js so automatic values update as the player
 * types. The server stays the authority on what is saved.
 *
 * A sheet holds what the player entered. Values the rules can work out
 * (modifiers, saves, skills, AC, HP, spell DC, spell slots...) are "derived":
 * the automatic value is shown unless the player typed their own. A typed
 * value is kept in sheet.overrides[key] and always wins until they reset it.
 */

import { WEAPONS, activeEffects, armorClass, attunementLimit, carriedWeight, encumbrance, normalizeInventory } from './gear.js';
import { normalizeWildShape } from './wild-shape.js';
import { normalizeClassFeatures, restClassFeatures } from './class-features.js';
import { normalizeCombat } from './attack-extras.js';
import { subclassOf } from './subclass-features.js';
import { normalizeCompanions } from './companions.js';
import { d20Rule, featsOf } from './feats.js';
import { str, int, newId } from './clean.js';
import { conditionEffects, normalizeConditions } from './conditions.js';
import { normalizeDowntime } from './downtime.js';
import { climbsBy, isAthlete, jumpHeight, sheetFlight } from './flight.js';
import { moduleSheetEffects } from './module-sheet.js';
import { normalizeLanguages, normalizeTools } from './tools.js';
import { normalizeTimers } from './durations.js';

export { WEAPONS };

export const SHEET_FORMAT = 'dndapp-sheet';

export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
export const ABILITY_NAMES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };

export const SKILLS = {
  acrobatics: { name: 'Acrobatics', ability: 'dex' },
  animal_handling: { name: 'Animal Handling', ability: 'wis' },
  arcana: { name: 'Arcana', ability: 'int' },
  athletics: { name: 'Athletics', ability: 'str' },
  deception: { name: 'Deception', ability: 'cha' },
  history: { name: 'History', ability: 'int' },
  insight: { name: 'Insight', ability: 'wis' },
  intimidation: { name: 'Intimidation', ability: 'cha' },
  investigation: { name: 'Investigation', ability: 'int' },
  medicine: { name: 'Medicine', ability: 'wis' },
  nature: { name: 'Nature', ability: 'int' },
  perception: { name: 'Perception', ability: 'wis' },
  performance: { name: 'Performance', ability: 'cha' },
  persuasion: { name: 'Persuasion', ability: 'cha' },
  religion: { name: 'Religion', ability: 'int' },
  sleight_of_hand: { name: 'Sleight of Hand', ability: 'dex' },
  stealth: { name: 'Stealth', ability: 'dex' },
  survival: { name: 'Survival', ability: 'wis' },
};

/** caster: full | half (from 2nd level) | third (subclass only) | pact (warlock) | artificer (half, rounded up). */
export const CLASSES = {
  artificer: { name: 'Artificer', hitDie: 8, saves: ['con', 'int'], caster: 'artificer', ability: 'int' },
  barbarian: { name: 'Barbarian', hitDie: 12, saves: ['str', 'con'], caster: null },
  bard: { name: 'Bard', hitDie: 8, saves: ['dex', 'cha'], caster: 'full', ability: 'cha' },
  cleric: { name: 'Cleric', hitDie: 8, saves: ['wis', 'cha'], caster: 'full', ability: 'wis' },
  druid: { name: 'Druid', hitDie: 8, saves: ['int', 'wis'], caster: 'full', ability: 'wis' },
  fighter: { name: 'Fighter', hitDie: 10, saves: ['str', 'con'], caster: null, third: /eldritch\s*knight/i },
  monk: { name: 'Monk', hitDie: 8, saves: ['str', 'dex'], caster: null },
  paladin: { name: 'Paladin', hitDie: 10, saves: ['wis', 'cha'], caster: 'half', ability: 'cha' },
  ranger: { name: 'Ranger', hitDie: 10, saves: ['str', 'dex'], caster: 'half', ability: 'wis' },
  rogue: { name: 'Rogue', hitDie: 8, saves: ['dex', 'int'], caster: null, third: /arcane\s*trickster/i },
  sorcerer: { name: 'Sorcerer', hitDie: 6, saves: ['con', 'cha'], caster: 'full', ability: 'cha' },
  warlock: { name: 'Warlock', hitDie: 8, saves: ['wis', 'cha'], caster: 'pact', ability: 'cha' },
  wizard: { name: 'Wizard', hitDie: 6, saves: ['int', 'wis'], caster: 'full', ability: 'int' },
};

// Suggestions for the page's free-text fields (anything can be typed).
export const RACES = [
  'Dragonborn', 'Hill Dwarf', 'Mountain Dwarf', 'High Elf', 'Wood Elf', 'Dark Elf (Drow)', 'Forest Gnome', 'Rock Gnome',
  'Half-Elf', 'Half-Orc', 'Lightfoot Halfling', 'Stout Halfling', 'Human', 'Variant Human', 'Tiefling',
];
export const ALIGNMENTS = [
  'Lawful Good', 'Neutral Good', 'Chaotic Good', 'Lawful Neutral', 'True Neutral', 'Chaotic Neutral', 'Lawful Evil', 'Neutral Evil', 'Chaotic Evil',
];
export const SCHOOLS = ['Abjuration', 'Conjuration', 'Divination', 'Enchantment', 'Evocation', 'Illusion', 'Necromancy', 'Transmutation'];

// Spell slots by caster level (PHB Multiclass Spellcaster table; also the full casters' own table).
const FULL_SLOTS = [
  [], [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
];
// Warlock Pact Magic: [slots, slot level] by warlock level.
const PACT = [[0, 0], [1, 1], [2, 1], [2, 2], [2, 2], [2, 3], [2, 3], [2, 4], [2, 4], [2, 5], [2, 5], [3, 5], [3, 5], [3, 5], [3, 5], [3, 5], [3, 5], [4, 5], [4, 5], [4, 5], [4, 5]];

/**
 * Every derived value the page shows, with its type. Each can be overridden
 * by the player (sheet.overrides[key]).
 */
export const DERIVED = {
  proficiency_bonus: 'int',
  ...Object.fromEntries(ABILITIES.map((a) => [`mod.${a}`, 'int'])),
  ...Object.fromEntries(ABILITIES.map((a) => [`save_prof.${a}`, 'bool'])),
  ...Object.fromEntries(ABILITIES.map((a) => [`save.${a}`, 'int'])),
  ...Object.fromEntries(Object.keys(SKILLS).map((s) => [`skill.${s}`, 'int'])),
  jack_of_all_trades: 'bool',
  passive_perception: 'int',
  initiative: 'int',
  ac: 'int',
  speed: 'int',
  fly_speed: 'int',
  hp_max: 'int',
  hit_dice: 'text',
  spell_ability: 'ability',
  spell_dc: 'int',
  spell_attack: 'int',
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`slots.${n}`, 'int'])),
  pact_slots: 'int',
  pact_level: 'int',
};

export const TEXT_FIELDS = {
  name: 100, player_name: 100, race: 100, background: 100, alignment: 60, xp: 30,
  equipment: 20_000, proficiencies_languages: 10_000, features: 40_000, defenses: 2000,
  personality: 5000, ideals: 5000, bonds: 5000, flaws: 5000,
  age: 30, height: 30, weight: 30, eyes: 30, skin: 30, hair: 30,
  appearance: 10_000, allies: 20_000, backstory: 40_000, treasure: 10_000, additional_features: 40_000,
};

const COINS = ['cp', 'sp', 'ep', 'gp', 'pp'];

/**
 * What an attack adds to hit and to damage: '' = nothing (the bonus and
 * damage are as written, as on sheets from before 2026-10-09 and uploads),
 * an ability, finesse (the better of Strength and Dexterity) or spell (the
 * spellcasting ability).
 */
export const ATTACK_ABILITIES = ['', ...ABILITIES, 'finesse', 'spell'];
export const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];

/** A new attack: proficient, Strength, nothing written yet. */
export const newAttack = () => ({ name: '', kind: 'attack', ability: 'str', proficient: true, magic: 0, bonus: '', save: '', dc: '', damage: '', notes: '' });
// Where a spell's details came from; custom: the player's own (homebrew, or one nobody else knows), never looked up.
const SPELL_SOURCES = ['srd', 'book', 'ai', 'import', 'manual', 'custom'];

// ---------- helpers ----------

export const abilityMod = (score) => Math.floor((Number(score) - 10) / 2);
export const formatBonus = (n) => (n == null || Number.isNaN(n) ? '' : n >= 0 ? `+${n}` : `${n}`);

/** "Wizard", "wizard (evoker)" -> "wizard"; null if it isn't a PHB class. */
export function classKey(name) {
  const word = String(name ?? '').toLowerCase().match(/[a-z]+/)?.[0];
  return word && CLASSES[word] ? word : null;
}

/**
 * Normal walking speed for a race name (30 ft. if unknown). 2014 rules: wood
 * elves 35, dwarves, halflings and gnomes 25. 2024 rules: wood elves and
 * goliaths 35, the rest 30.
 */
export function raceSpeed(race, edition = '2014') {
  const r = String(race ?? '').toLowerCase();
  if (/wood\s*elf/.test(r)) return 35;
  if (edition === '2024') return /goliath/.test(r) ? 35 : 30;
  if (/dwarf|halfling|gnome/.test(r)) return 25;
  return 30;
}

const bool = (v) => v === true || v === 'true' || v === 1;

// ---------- the sheet ----------

/** The point buy calculator's rules (point-buy.js has the rest). */
export const POINT_BUY_RULES = ['2014', '2024'];

/** The sheet's point buy settings, cleaned up: { on, rules: '' | '2014' | '2024', choice: { 2014: {a: n}, 2024: {a: n} } }. */
export function normalizePointBuy(p = {}) {
  const out = { on: p?.on === true, rules: POINT_BUY_RULES.includes(p?.rules) ? p.rules : '', choice: { 2014: {}, 2024: {} } };
  for (const rules of POINT_BUY_RULES) {
    for (const a of ABILITIES) {
      const n = Math.trunc(Number(p?.choice?.[rules]?.[a]));
      if (n >= 1 && n <= 2) out.choice[rules][a] = n;
    }
  }
  return out;
}


export function emptySheet({ name = '', player_name = '' } = {}) {
  return {
    ...Object.fromEntries(Object.keys(TEXT_FIELDS).map((k) => [k, ''])),
    name,
    player_name,
    classes: [{ name: '', subclass: '', level: 1 }],
    abilities: Object.fromEntries(ABILITIES.map((a) => [a, 10])),
    inspiration: false,
    skills: {}, // skill key -> 'proficient' | 'expertise'
    tools: [], // tools proficient with, each rolling a check: { name, ability, expertise } (tools.js)
    languages: [], // languages spoken (tools.js)
    hp: { current: null, temp: null },
    hit_dice_spent: {}, // die size -> how many of those hit dice are spent, e.g. { 10: 2, 6: 1 }
    death_saves: { successes: 0, failures: 0 },
    attacks: [], // see newAttack() and normalizeAttack()
    inventory: [], // gear carried and equipped (gear.js)
    coins: Object.fromEntries(COINS.map((c) => [c, 0])),
    spellcasting: { class: '', slots_used: {}, pact_used: 0 },
    spells: [],
    wild_shape: { forms: [], active: null }, // druids: Wild Shape forms (wild-shape.js)
    companions: [], // familiars, pets, mounts, summons and animal companions, each with its stat block (companions.js)
    class_features: { spent: {}, max: {}, custom: [], rolled: {} }, // Rage, Ki, Wild Shape uses... and the player's own rows (class-features.js)
    combat: normalizeCombat(), // weapons with mastery, fighting styles and other choices, raging / Hunter's Mark / Hex now (attack-extras.js)
    point_buy: normalizePointBuy(), // the point buy calculator (point-buy.js): off until the player turns it on
    levels_granted: 0, // levels the DM has given that the player hasn't taken yet (level-up.js); only the server changes it
    conditions: [], // conditions the character has now (conditions.js SHEET_CONDITIONS)
    downtime: { days: 0, projects: [] }, // downtime days banked and the projects spent on (downtime.js)
    exhaustion: 0, // exhaustion level, 0 to 6
    concentration: '', // the spell the character is concentrating on, '' for none
    flying: '', // what they're flying by now (flight.js: a source's id, e.g. 'wings_of_flying'), '' for none
    timers: [], // what runs out on the campaign clock: a spell, a Wild Shape form, a companion (durations.js); only the server sets them
    level_log: [], // each level up taken with Level up: { class, level, die, hp (the die rolled, null: the average), asi, feat, at } (level-up.js)
    overrides: {},
  };
}

/** Coerce a value to a derived key's type; undefined if it can't be. */
export function coerceDerived(key, v) {
  switch (DERIVED[key]) {
    case 'int': return int(v) ?? undefined;
    case 'bool': return typeof v === 'boolean' ? v : undefined;
    case 'text': return v == null ? undefined : str(v, 100);
    case 'ability': return v === '' || ABILITIES.includes(v) ? v : undefined;
    default: return undefined;
  }
}

/**
 * An attack or other action on the sheet. kind: attack (a d20 to hit, then
 * damage) or save (the target saves against a DC; damage only). bonus and dc
 * are the player's own numbers (blank: worked out); damage is dice and a
 * type, "1d8 slashing", plus anything extra the player adds ("1d8+1d6 slashing").
 */
export function normalizeAttack(a = {}) {
  return {
    name: str(a.name, 100),
    kind: a.kind === 'save' ? 'save' : 'attack',
    // Attacks saved before abilities existed keep their numbers exactly as written.
    ability: ATTACK_ABILITIES.includes(a.ability) ? a.ability : '',
    proficient: a.proficient === undefined ? true : bool(a.proficient),
    magic: int(a.magic, { min: -10, max: 10, fallback: 0 }),
    bonus: str(a.bonus, 20),
    save: ABILITIES.includes(a.save) ? a.save : '',
    dc: str(a.dc, 20),
    damage: str(a.damage, 100),
    notes: str(a.notes, 500),
  };
}

const ABILITY_WORDS = Object.fromEntries(ABILITIES.map((a) => [ABILITY_NAMES[a].toLowerCase(), a]));
const DICE = String.raw`\d+\s*d\s*\d+(?:\s*\+\s*\d+(?!\s*d))?`;

/**
 * How a spell rolls, read from its description: { attack: '' | 'attack' |
 * 'save', save: ability, damage: "8d6 fire" | "1d8 healing", damage_mod: add
 * the spellcasting modifier, higher_damage: dice added per slot level above
 * the spell's (a cantrip: at 5th, 11th and 17th level) }. A guess the player
 * can change on the sheet.
 */
export function guessSpellRolls({ description = '', higher_levels = '', level = null } = {}) {
  const text = String(description);
  const out = { attack: '', save: '', damage: '', damage_mod: false, higher_damage: '' };
  const attack = /\bmake (?:a|an|one) (?:melee|ranged) spell attack/i.exec(text);
  const save = /\b(strength|dexterity|constitution|intelligence|wisdom|charisma) saving throw/i.exec(text);
  if (attack && (!save || attack.index < save.index)) out.attack = 'attack';
  else if (save) Object.assign(out, { attack: 'save', save: ABILITY_WORDS[save[1].toLowerCase()] });
  const damage = new RegExp(`(${DICE})\\s+(${DAMAGE_TYPES.join('|')})\\s+damage`, 'i').exec(text);
  const heal = new RegExp(`regains?\\s+(?:a\\s+number\\s+of\\s+)?hit\\s+points\\s+equal\\s+to\\s+(${DICE})`, 'i').exec(text);
  const first = [damage, heal].filter(Boolean).sort((x, y) => x.index - y.index)[0];
  if (first) {
    out.damage = `${first[1].replace(/\s+/g, '')} ${first === damage ? damage[2].toLowerCase() : 'healing'}`;
    out.damage_mod = /^\s*\+\s*your spellcasting ability modifier/i.test(text.slice(first.index + first[0].length));
  }
  const more = /\b(?:damage|healing)\s+increases\s+by\s+(\d+d\d+)/i.exec(level === 0 ? text : higher_levels);
  if (more && out.damage) out.higher_damage = more[1];
  return out;
}

export function normalizeSpell(s = {}) {
  // A spell from before rolls existed (or a new one): read how it rolls from its text.
  const rolls = s.attack === undefined ? guessSpellRolls({ description: str(s.description, 20_000), higher_levels: str(s.higher_levels, 5000), level: int(s.level, { min: 0, max: 9 }) }) : s;
  return {
    id: str(s.id, 64) || newId(),
    name: str(s.name, 120).trim(),
    level: int(s.level, { min: 0, max: 9 }),
    school: str(s.school, 40).replace(/^\w/, (c) => c.toUpperCase()),
    casting_time: str(s.casting_time, 120),
    range: str(s.range, 120),
    components: str(s.components, 60),
    material: str(s.material, 500),
    duration: str(s.duration, 120),
    concentration: bool(s.concentration),
    ritual: bool(s.ritual),
    description: str(s.description, 20_000),
    higher_levels: str(s.higher_levels, 5000),
    attack: ['attack', 'save'].includes(rolls.attack) ? rolls.attack : '',
    save: ABILITIES.includes(rolls.save) ? rolls.save : '',
    damage: str(rolls.damage, 100),
    damage_mod: bool(rolls.damage_mod),
    higher_damage: str(rolls.higher_damage, 40),
    prepared: bool(s.prepared),
    source: SPELL_SOURCES.includes(s.source) ? s.source : 'manual',
    source_note: str(s.source_note, 300),
  };
}

/**
 * A clean, complete sheet from anything (a saved sheet, the page's edits, an
 * import). Unknown fields are dropped, types fixed, sizes limited.
 */
export function normalizeSheet(input = {}) {
  const s = input && typeof input === 'object' ? input : {};
  const out = emptySheet();
  for (const [k, max] of Object.entries(TEXT_FIELDS)) out[k] = str(s[k], max);
  if (Array.isArray(s.classes) && s.classes.length) {
    out.classes = s.classes.slice(0, 12).map((c) => ({
      name: str(c?.name, 60),
      subclass: str(c?.subclass, 80),
      level: int(c?.level, { min: 1, max: 20, fallback: 1 }),
    }));
  }
  for (const a of ABILITIES) out.abilities[a] = int(s.abilities?.[a], { min: 1, max: 30, fallback: 10 });
  out.inspiration = bool(s.inspiration);
  for (const [k, v] of Object.entries(s.skills ?? {})) {
    if (SKILLS[k] && (v === 'proficient' || v === 'expertise')) out.skills[k] = v;
  }
  out.tools = normalizeTools(s.tools);
  out.languages = normalizeLanguages(s.languages);
  out.hp = { current: int(s.hp?.current, { min: -999, max: 9999 }), temp: int(s.hp?.temp, { min: 0, max: 9999 }) };
  for (const [die, n] of Object.entries(s.hit_dice_spent ?? {})) {
    const used = int(n, { min: 0, max: 40, fallback: 0 });
    if (HIT_DIE_SIZES.includes(Number(die)) && used) out.hit_dice_spent[die] = used;
  }
  out.death_saves = {
    successes: int(s.death_saves?.successes, { min: 0, max: 3, fallback: 0 }),
    failures: int(s.death_saves?.failures, { min: 0, max: 3, fallback: 0 }),
  };
  out.attacks = (Array.isArray(s.attacks) ? s.attacks : []).slice(0, 50).map((a) => normalizeAttack(a ?? {}));
  const artificer = (out.classes ?? []).filter((c) => classKey(c.name) === 'artificer').reduce((n, c) => n + (c.level || 0), 0);
  out.inventory = normalizeInventory(s.inventory, { attuneMax: attunementLimit(artificer) });
  for (const c of COINS) out.coins[c] = int(s.coins?.[c], { min: 0, max: 99_999_999, fallback: 0 });
  out.spellcasting.class = str(s.spellcasting?.class, 60);
  for (let n = 1; n <= 9; n++) {
    const used = int(s.spellcasting?.slots_used?.[n], { min: 0, max: 20, fallback: 0 });
    if (used) out.spellcasting.slots_used[n] = used;
  }
  out.spellcasting.pact_used = int(s.spellcasting?.pact_used, { min: 0, max: 10, fallback: 0 });
  out.point_buy = normalizePointBuy(s.point_buy);
  out.levels_granted = int(s.levels_granted, { min: 0, max: 20, fallback: 0 });
  out.level_log = (Array.isArray(s.level_log) ? s.level_log : []).slice(-40).map(normalizeLevelEntry).filter(Boolean);
  out.spells = (Array.isArray(s.spells) ? s.spells : []).slice(0, 400).map(normalizeSpell).filter((sp) => sp.name);
  out.wild_shape = normalizeWildShape(s.wild_shape);
  out.companions = normalizeCompanions(s.companions);
  out.class_features = normalizeClassFeatures(s.class_features);
  out.combat = normalizeCombat(s.combat);
  Object.assign(out, normalizeConditions(s));
  out.downtime = normalizeDowntime(s.downtime);
  out.flying = /^[a-z_]{1,40}$/.test(String(s.flying ?? '')) ? String(s.flying) : '';
  out.timers = normalizeTimers(s.timers);
  // Sheets from before the class features box kept Wild Shape uses spent with the forms.
  const oldUses = int(s.wild_shape?.uses_spent, { min: 0, max: 20, fallback: 0 });
  if (oldUses && s.class_features?.spent?.wild_shape == null) out.class_features.spent.wild_shape = oldUses;
  for (const [k, v] of Object.entries(s.overrides ?? {})) {
    const c = coerceDerived(k, v);
    if (c !== undefined) out.overrides[k] = c;
  }
  // Sheets from before hit dice were kept per die size had one number: count those from the biggest die down.
  const legacy = int(s.hit_dice_used, { min: 0, max: 40, fallback: 0 });
  if (legacy && s.hit_dice_spent == null) out.hit_dice_spent = spendFromBiggest(hitDicePool(computeSheet(out).values.hit_dice), {}, legacy);
  return out;
}

/** How sheet.level_log names a class: its PHB key ("wizard" for "Wizard (evoker)"), else the name as typed, lower case. */
export const levelClass = (name) => classKey(name) ?? String(name ?? '').trim().toLowerCase();

/** One level up from sheet.level_log, cleaned up (null if it makes no sense). */
export function normalizeLevelEntry(e = {}) {
  const level = int(e?.level, { min: 1, max: 20 });
  const die = int(e?.die, { min: 4, max: 20 });
  if (!level || !HIT_DIE_SIZES.includes(die)) return null;
  const asi = {};
  for (const a of ABILITIES) {
    const n = int(e.asi?.[a], { min: 0, max: 2, fallback: 0 });
    if (n) asi[a] = n;
  }
  return {
    class: str(e.class, 60).trim().toLowerCase(),
    level,
    die,
    hp: int(e.hp, { min: 1, max: die }),
    asi,
    feat: str(e.feat, 100).trim(),
    at: str(e.at, 40),
  };
}

// ---------- hit dice and rests ----------

/** Hit dice come in these sizes (a typed-in "3d20" is ignored). */
export const HIT_DIE_SIZES = [4, 6, 8, 10, 12, 20];

/** "4d10 + 3d6" -> { 10: 4, 6: 3 }. Reads whatever is in the Hit dice box, typed or automatic. */
export function hitDicePool(text) {
  const pool = {};
  for (const [, n, die] of String(text ?? '').matchAll(/(\d+)\s*d\s*(\d+)/gi)) {
    if (HIT_DIE_SIZES.includes(Number(die))) pool[die] = Math.min(40, (pool[die] ?? 0) + Number(n));
  }
  return pool;
}

/** Spend `n` more hit dice, the biggest first, as far as the pool goes. */
function spendFromBiggest(pool, spent, n) {
  const out = { ...spent };
  const sizes = Object.keys(pool).map(Number).sort((a, b) => b - a);
  for (const die of sizes) {
    const take = Math.min(n, pool[die] - (out[die] ?? 0));
    if (take > 0) {
      out[die] = (out[die] ?? 0) + take;
      n -= take;
    }
  }
  return out;
}

/** Per die size: { die, total, spent, left }, biggest first. */
export function hitDice(sheet, values = computeSheet(sheet).values) {
  const pool = hitDicePool(values.hit_dice);
  return Object.keys(pool).map(Number).sort((a, b) => b - a)
    .map((die) => {
      const spent = Math.min(pool[die], sheet.hit_dice_spent?.[die] ?? 0);
      return { die, total: pool[die], spent, left: pool[die] - spent };
    });
}

/**
 * Spend one hit die: `total` is what was rolled (the die plus the Constitution modifier).
 * You regain that many hit points (never fewer than none), up to your maximum.
 * @returns {{ sheet, healed }} a new sheet; healed is how many hit points it gave back.
 */
export function spendHitDie(sheet, die, total) {
  const { values } = computeSheet(sheet);
  const row = hitDice(sheet, values).find((d) => d.die === die);
  if (!row?.left) throw new Error(row ? `You have no d${die} hit dice left.` : `Your hit dice have no d${die}.`);
  const out = structuredClone(sheet);
  out.hit_dice_spent[die] = row.spent + 1;
  const max = values.hp_max;
  const now = out.hp.current ?? max ?? 0;
  const after = max == null ? now + Math.max(0, total) : Math.max(now, Math.min(max, now + Math.max(0, total)));
  out.hp.current = after;
  return { sheet: out, healed: after - now };
}

/**
 * A short rest: warlocks get their Pact Magic slots back; class features
 * that come back on a short rest do (Wild Shape, Action Surge, Ki...: all of
 * them, or one for some by the 2024 rules; class-features.js). (Hit dice are
 * spent one at a time, with spendHitDie.)
 */
export function shortRest(sheet, { edition = '2014' } = {}) {
  const out = restClassFeatures(sheet, 'short', edition, computeSheet(sheet, { edition }).values);
  out.spellcasting.pact_used = 0;
  // An hour's rest: a rage (a minute), Hunter's Mark and Hex (an hour, concentration) are over.
  if (out.combat) out.combat.on = {};
  return out;
}

/**
 * A long rest. Both editions: all hit points back, temporary hit points gone,
 * every spell slot and class feature use back, death saves cleared. Spent hit dice: the 2014 rules
 * give back up to half your total (at least one), the biggest first; the 2024
 * rules give them all back. In 2014 a character at 0 hit points gets nothing
 * from it (you need at least 1 hit point when it starts).
 * @returns {{ sheet, rested: boolean, regained: { hp, hit_dice } }}
 */
export function longRest(sheet, { edition = '2014' } = {}) {
  const { values } = computeSheet(sheet, { edition });
  if (edition !== '2024' && sheet.hp.current != null && sheet.hp.current <= 0) return { sheet, rested: false, regained: { hp: 0, hit_dice: 0 } };
  const out = restClassFeatures(sheet, 'long', edition, values);
  if (out.combat) out.combat.on = {};
  const before = out.hp.current ?? values.hp_max ?? 0;
  if (values.hp_max != null) out.hp.current = values.hp_max;
  out.hp.temp = null;
  out.death_saves = { successes: 0, failures: 0 };
  out.spellcasting.slots_used = {};
  out.spellcasting.pact_used = 0;
  const dice = hitDice(sheet, values);
  const all = dice.reduce((sum, d) => sum + d.total, 0);
  let back = edition === '2024' ? all : Math.max(1, Math.floor(all / 2));
  const spent = {};
  let regained = 0;
  for (const d of dice) {
    const take = Math.min(back, d.spent);
    back -= take;
    regained += take;
    if (d.spent - take) spent[d.die] = d.spent - take;
  }
  out.hit_dice_spent = spent;
  // A long rest takes away one level of exhaustion (both editions; the DM decides about food and water).
  out.exhaustion = Math.max(0, (out.exhaustion ?? 0) - 1);
  return { sheet: out, rested: true, regained: { hp: (out.hp.current ?? before) - before, hit_dice: regained } };
}

/** The sheet's classes with their rules (null rules for classes outside the PHB). */
function classList(sheet) {
  return (sheet.classes ?? [])
    .filter((c) => c.name?.trim())
    .map((c) => {
      const key = classKey(c.name);
      const rules = key ? CLASSES[key] : null;
      const caster = rules?.caster ?? (rules?.third?.test(c.subclass ?? '') ? 'third' : null);
      return { ...c, level: c.level || 1, key, rules, caster, ability: rules?.ability ?? (caster === 'third' ? 'int' : null) };
    });
}

function slotsFor(casters) {
  const nonPact = casters.filter((c) => c.caster !== 'pact');
  if (!nonPact.length) return [];
  if (nonPact.length === 1) {
    const { caster, level: L } = nonPact[0];
    if (caster === 'full') return FULL_SLOTS[L];
    if (caster === 'artificer') return FULL_SLOTS[Math.ceil(L / 2)];
    if (caster === 'half') return L >= 2 ? FULL_SLOTS[Math.ceil(L / 2)] : [];
    if (caster === 'third') return L >= 3 ? FULL_SLOTS[Math.ceil(L / 3)] : [];
    return [];
  }
  const level = nonPact.reduce((sum, { caster, level: L }) => sum + (
    caster === 'full' ? L : caster === 'artificer' ? Math.ceil(L / 2) : caster === 'half' ? Math.floor(L / 2) : Math.floor(L / 3)
  ), 0);
  return FULL_SLOTS[Math.min(20, level)];
}

/**
 * Work out every derived value.
 * @returns {{ auto: Record<string, any>, values: Record<string, any>, overridden: Set<string>, level: number, casters: object[] }}
 *   auto: what the rules give; values: what to show and use (the player's override if there is one).
 */
/** Races with Powerful Build (count as one size larger for carrying). */
const POWERFUL_BUILD = /goliath|firbolg|bugbear|loxodon|centaur|\borc\b/i;

/**
 * Everything worked out from the sheet. opts.weight is the campaign's weight
 * rule (settings.js: 'capacity', 'variant' or 'ignore'); opts.edition the
 * rules it plays by ('2014' when not given). Class features that are numbers
 * are in: Unarmored Defense, Fast Movement, Aura of Protection, Jack of All
 * Trades, Remarkable Athlete, Diamond Soul, Primal Champion, the Defense
 * fighting style... (docs/notes/class-features-audit.md has the list).
 */
export function computeSheet(sheet, { weight = 'capacity', edition = '2014', sheet_rules: sheetRules = null, in_play: inPlay = null } = {}) {
  const ed = edition === '2024' ? '2024' : '2014';
  const overrides = sheet.overrides ?? {};
  const auto = {};
  const values = {};
  const set = (key, v) => {
    auto[key] = v;
    values[key] = key in overrides ? overrides[key] : v;
    return values[key];
  };
  const classes = classList(sheet);
  const levelIn = (key) => classes.filter((c) => c.key === key).reduce((sum, c) => sum + c.level, 0);
  // The subclass key a class's typed subclass matches ("Champion" → champion), or null.
  const subOf = (key) => classes.filter((c) => c.key === key).map((c) => subclassOf(key, c.subclass)?.key).find(Boolean) ?? null;
  const combat = normalizeCombat(sheet.combat);
  const level = Math.min(20, Math.max(1, classes.reduce((sum, c) => sum + c.level, 0)));

  const pb = set('proficiency_bonus', 2 + Math.floor((level - 1) / 4));
  // Magic items equipped (and attuned) change the sheet: a score set (Gauntlets of Ogre Power) or raised, AC, saves...
  // …and the campaign's modules (shared/module-sheet.js: a house rule's +1 AC, say).
  // …and spells in play on the map (shared/buffs.js: Shield of Faith's +2 AC), which the server sends with the sheet.
  const effects = [...activeEffects(sheet.inventory), ...moduleSheetEffects(sheetRules, sheet, classes), ...(Array.isArray(inPlay) ? inPlay.filter((e) => e && typeof e.value === 'number') : [])];
  const sum = (target) => effects.filter((e) => e.target === target).reduce((n, e) => n + e.value, 0);
  const scores = {};
  // Capstones that raise scores past 20: Primal Champion (barbarian 20: Str and Con +4, to 24, 2024: 25), Body and Mind (2024 monk 20: Dex and Wis +4, to 25).
  const capstone = { str: 0, con: 0, dex: 0, wis: 0 };
  if (levelIn('barbarian') >= 20) capstone.str = capstone.con = 4;
  if (ed === '2024' && levelIn('monk') >= 20) capstone.dex = capstone.wis = 4;
  const capMax = ed === '2024' ? 25 : 24;
  for (const a of ABILITIES) {
    const typed = Number(sheet.abilities?.[a] ?? 10);
    const own = capstone[a] ? Math.max(typed, Math.min(capMax, typed + capstone[a])) : typed;
    const setTo = Math.max(own, ...effects.filter((e) => e.target === `score.${a}`).map((e) => e.value));
    scores[a] = Math.min(30, setTo + sum(`bonus.${a}`));
    set(`mod.${a}`, abilityMod(scores[a]));
  }
  const mod = (a) => values[`mod.${a}`];

  // Saving throw proficiencies come from your first class, and Diamond Soul / Disciplined Survivor (monk 14: all),
  // Slippery Mind (rogue 15: Wisdom; 2024 Wisdom and Charisma). Aura of Protection (paladin 6): + Charisma (at least +1).
  const first = classes[0]?.rules;
  const allSaves = levelIn('monk') >= 14;
  const slippery = levelIn('rogue') >= 15 ? (ed === '2024' ? ['wis', 'cha'] : ['wis']) : [];
  const aura = levelIn('paladin') >= 6 ? Math.max(1, mod('cha')) : 0;
  // Soul of Artifice (artificer 20): +1 to saves for each magic item attuned.
  const soul = levelIn('artificer') >= 20 ? (sheet.inventory ?? []).filter((g) => g.attuned).length : 0;
  for (const a of ABILITIES) {
    const prof = set(`save_prof.${a}`, !!first?.saves.includes(a) || allSaves || slippery.includes(a));
    set(`save.${a}`, mod(a) + (prof ? pb : 0) + aura + soul + sum('saves') + sum(`save.${a}`));
  }

  // Bards from 2nd level add half their proficiency bonus to checks they aren't proficient in.
  // Remarkable Athlete (2014 Champion 7): half, rounded up, to Strength, Dexterity and Constitution checks.
  const jack = set('jack_of_all_trades', levelIn('bard') >= 2);
  const half = jack ? Math.floor(pb / 2) : 0;
  const athlete = ed === '2014' && subOf('fighter') === 'champion' && levelIn('fighter') >= 7 ? Math.ceil(pb / 2) : 0;
  const unskilled = (ability) => Math.max(half, ['str', 'dex', 'con'].includes(ability) ? athlete : 0);
  for (const [k, { ability }] of Object.entries(SKILLS)) {
    const p = sheet.skills?.[k];
    const mult = p === 'expertise' ? 2 : p === 'proficient' ? 1 : 0;
    set(`skill.${k}`, mod(ability) + (mult ? mult * pb : unskilled(ability)));
  }
  // Feats named in Features & traits that are numbers (feats.js).
  const feats = new Set(featsOf(sheet, { edition: ed }).map((f) => f.id));
  const feat = (id) => feats.has(id);
  set('passive_perception', 10 + values['skill.perception'] + (feat('feat_observant') && ed === '2014' ? 5 : 0));
  // Initiative: Alert (2014 +5, 2024 + proficiency), Rakish Audacity (Xanathar's swashbuckler 3: + Cha), Dread Ambusher (gloom stalker 3: + Wis).
  const initiativeMore = (subOf('rogue') === 'swashbuckler' && levelIn('rogue') >= 3 ? mod('cha') : 0)
    + (subOf('ranger') === 'gloom_stalker' && levelIn('ranger') >= 3 ? mod('wis') : 0);
  const alert = feat('feat_alert') ? (ed === '2024' ? pb : 5) : 0;
  set('initiative', mod('dex') + unskilled('dex') + initiativeMore + alert + sum('initiative'));

  // AC from the armour and shield equipped in the inventory, else unarmoured (monk and barbarian
  // Unarmored Defense, Draconic Resilience), plus magic items (a Ring of Protection; Bracers of Defense
  // only with neither) and the Defense fighting style (+1 in armour).
  // Features that change AC some other way are typed in by the player.
  const worn = armorClass(sheet.inventory, mod('dex'));
  const shieldAc = worn?.shield ? worn.shield.armor.base + worn.shield.magic : 0;
  const ac = [worn?.armor ? worn.ac : 10 + mod('dex') + shieldAc];
  if (levelIn('monk') && !worn) ac.push(10 + mod('dex') + mod('wis'));
  if (levelIn('barbarian') && !worn?.armor) ac.push(10 + mod('dex') + mod('con') + shieldAc);
  // Draconic Resilience: 13 + Dex (2014), 10 + Dex + Cha (2024). Dazzling Footwork (2024 Dance bard): 10 + Dex + Cha, no shield.
  const draconic = subOf('sorcerer') === 'draconic' && levelIn('sorcerer') >= (ed === '2024' ? 3 : 1);
  if (draconic && !worn?.armor) ac.push((ed === '2024' ? 10 + mod('cha') : 13) + mod('dex') + shieldAc);
  if (ed === '2024' && subOf('bard') === 'dance' && levelIn('bard') >= 3 && !worn) ac.push(10 + mod('dex') + mod('cha'));
  const defense = combat.choices.includes('defense') && worn?.armor ? 1 : 0;
  // Bladesong (Tasha's bladesinger, while it's on, no medium or heavy armour or shield): + Int to AC (at least 1), +10 feet.
  const bladesong = combat.on.bladesong && subOf('wizard') === 'bladesinging' && !worn?.shield && !['medium', 'heavy'].includes(worn?.armor?.armor.type) ? Math.max(1, mod('int')) : 0;
  // Dual Wielder (2014): +1 with a melee weapon in each hand.
  const melee = (sheet.inventory ?? []).filter((g) => g.equipped && g.weapon && !(g.weapon.properties ?? []).some((x) => ['ammunition', 'two-handed'].includes(x))).reduce((n, g) => n + Math.max(1, Number(g.equipped) || 1), 0);
  const dualWielder = feat('feat_dual_wielder') && ed === '2014' && melee >= 2 ? 1 : 0;
  set('ac', Math.max(...ac) + defense + bladesong + dualWielder + sum('ac') + (worn ? 0 : sum('ac_unarmored')));

  // Speed: race, Unarmored Movement (monk 2: no armour or shield), Fast Movement (barbarian 5) and Roving
  // (2024 ranger 6) out of heavy armour, magic items, then heavy armour without the Strength for it (−10 ft) and weight.
  const monk = levelIn('monk');
  const monkSpeed = worn ? 0 : monk >= 18 ? 30 : monk >= 14 ? 25 : monk >= 10 ? 20 : monk >= 6 ? 15 : monk >= 2 ? 10 : 0;
  const heavy = worn?.armor?.armor.type === 'heavy';
  // Superior Mobility (Xanathar's scout 9): +10 feet. Bladesong: +10 feet.
  const fast = (levelIn('barbarian') >= 5 && !heavy ? 10 : 0) + (ed === '2024' && levelIn('ranger') >= 6 && !heavy ? 10 : 0)
    + (subOf('rogue') === 'scout' && levelIn('rogue') >= 9 ? 10 : 0) + (bladesong ? 10 : 0)
    + (feat('feat_mobile') || feat('feat_speedy') ? 10 : 0) + (feat('feat_squat_nimbleness') ? 5 : 0);
  const tooHeavy = worn?.armor && worn.armor.armor.strength > scores.str ? worn.armor : null;
  const load = encumbrance(carriedWeight(sheet.inventory, sheet.coins), scores.str, weight, { bigger: POWERFUL_BUILD.test(sheet.race ?? '') });
  let speed = raceSpeed(sheet.race, ed) + monkSpeed + fast + sum('speed') - (tooHeavy ? 10 : 0);
  if (load) speed = load.speed == null ? 5 : speed + load.speed;
  const walkSpeed = Math.max(0, speed);
  // Conditions and exhaustion (conditions.js): speed 0 (grappled, restrained...), halved, or less.
  const cond = conditionEffects(sheet, ed);
  if (cond.speed.zero) speed = 0;
  else if (cond.speed.half) speed = Math.floor(speed / 2);
  else if (cond.speed.minus) speed -= cond.speed.minus;
  set('speed', Math.max(0, speed));
  // Flying (flight.js): a race's wings, wings switched on, a flying item or the Fly spell; 0 while their speed is 0.
  const flight = sheetFlight(sheet, { walk: walkSpeed, edition: ed, level, armour: worn?.armor?.armor.type ?? null });
  set('fly_speed', flight.speed == null ? null : cond.speed.zero ? 0 : flight.speed);
  values.fly_hover = flight.hover;
  values.fly_from = flight.from;
  values.fly_sources = flight.sources;
  // Climbing at no extra cost, and jumping (flight.js). A 2024 Thief may jump with Dexterity.
  const secondStory = ed === '2024' && subOf('rogue') === 'thief' && levelIn('rogue') >= 3;
  values.climbs_by = climbsBy(sheet, { edition: ed, levelIn, subOf });
  values.jump = jumpHeight(secondStory ? Math.max(mod('str'), mod('dex')) : mod('str'), { from: isAthlete(sheet) ? 5 : 10 });

  // Rolls made with disadvantage: Stealth in noisy armour; Strength, Dexterity and Constitution when heavily encumbered.
  const disadvantage = [];
  const noisy = (sheet.inventory ?? []).find((g) => g.equipped && g.armor?.stealth);
  if (noisy) disadvantage.push({ why: noisy.name, skills: ['stealth'], abilities: [] });
  if (load?.disadvantage) disadvantage.push({ why: load.level === 'over' ? 'over your carrying capacity' : 'heavily encumbered', skills: [], abilities: ['str', 'dex', 'con'] });
  disadvantage.push(...cond.disadvantage);

  // HP: max hit die at 1st level, then the fixed average per level; Constitution each level; Dwarven
  // Toughness (2014 hill dwarves, 2024 all dwarves) and Draconic Resilience: 1 more each level.
  const hillDwarf = (ed === '2024' ? /dwarf/i.test(sheet.race ?? '') && !/duergar/i.test(sheet.race ?? '') : /hill\s*dwarf/i.test(sheet.race ?? '')) ? 1 : 0;
  let hp = 0;
  let firstLevel = true;
  const dice = new Map();
  for (const c of classes) {
    const die = c.rules?.hitDie ?? 8;
    dice.set(die, (dice.get(die) ?? 0) + c.level);
    for (let i = 0; i < c.level; i++) {
      hp += Math.max(1, (firstLevel ? die : die / 2 + 1) + mod('con') + hillDwarf);
      firstLevel = false;
    }
  }
  if (draconic) hp += levelIn('sorcerer');
  // Levels whose hit points were rolled at Level up (level-up.js) count the roll instead of the average, while
  // the class still has that level.
  for (const e of sheet.level_log ?? []) {
    const has = classes.filter((c) => levelClass(c.name) === e.class).reduce((n, c) => n + c.level, 0);
    if (e.hp == null || has < e.level) continue;
    const extra = mod('con') + hillDwarf;
    hp += Math.max(1, e.hp + extra) - Math.max(1, e.die / 2 + 1 + extra);
  }
  // Tough: 2 more each level.
  if (feat('feat_tough')) hp += 2 * Math.min(20, classes.reduce((n, c) => n + c.level, 0));
  // Exhaustion 4 (2014): the maximum is halved.
  hp += sum('hp_max');
  set('hp_max', classes.length ? (cond.hpMaxHalved ? Math.max(1, Math.floor(hp / 2)) : hp) : null);
  set('hit_dice', [...dice].sort((x, y) => y[0] - x[0]).map(([die, n]) => `${n}d${die}`).join(' + '));

  // Spellcasting: the chosen spellcasting class, else the first class that casts.
  const casters = classes.filter((c) => c.caster);
  const chosen = classKey(sheet.spellcasting?.class);
  const primary = casters.find((c) => c.key === chosen) ?? casters[0];
  const ability = set('spell_ability', primary?.ability ?? '');
  set('spell_dc', ability ? 8 + pb + mod(ability) + sum('spell_dc') : null);
  set('spell_attack', ability ? pb + mod(ability) + sum('spell_attack') : null);
  const slots = slotsFor(casters);
  for (let n = 1; n <= 9; n++) set(`slots.${n}`, slots[n - 1] ?? 0);
  const [pactSlots, pactLevel] = PACT[Math.min(20, levelIn('warlock'))];
  set('pact_slots', pactSlots);
  set('pact_level', pactLevel);

  // Rolls made with advantage from class features: Feral Instinct (barbarian 7) and 2024's Remarkable
  // Athlete (Champion 3: initiative and Athletics) and Assassin (initiative).
  const advantage = [];
  if (levelIn('barbarian') >= 7) advantage.push({ why: 'Feral Instinct', skills: [], abilities: [], initiative: true });
  if (ed === '2024' && subOf('fighter') === 'champion' && levelIn('fighter') >= 3) advantage.push({ why: 'Remarkable Athlete', skills: ['athletics'], abilities: [], initiative: true });
  if (ed === '2024' && subOf('rogue') === 'assassin' && levelIn('rogue') >= 3) advantage.push({ why: 'Assassinate', skills: [], abilities: [], initiative: true });
  // Reliable Talent (rogue 11; 2024 rogue 7): a d20 of 9 or lower counts as 10 on a check you're proficient in.
  const reliable = levelIn('rogue') >= (ed === '2024' ? 7 : 11);

  return { auto, values, overridden: new Set(Object.keys(overrides).filter((k) => k in auto)), level, casters, scores, effects, load, tooHeavy, disadvantage, advantage, reliable, edition: ed, feats: [...feats], d20: d20Rule(sheet), conditions: cond };
}

/**
 * Why a roll has disadvantage from the sheet ('' if it doesn't): pass the
 * ability it uses (str, dex... for checks, saves and attacks) and the skill, if any.
 */
export function rollDisadvantage(calc, { ability = '', skill = '', kind = '', initiative = false } = {}) {
  // An entry with `kinds` (conditions) counts only for those rolls: check, save, attack, initiative (a check too).
  const fits = (d) => !d.kinds || d.kinds.includes(kind) || (initiative && (d.kinds.includes('initiative') || d.kinds.includes('check')));
  const hit = (calc?.disadvantage ?? []).find((d) => fits(d) && (d.skills.includes(skill) || d.abilities.includes(ability) || (d.all && (kind || initiative))));
  return hit ? hit.why : '';
}

/** Why a roll has advantage from the sheet's class features ('' if it doesn't): pass the skill, or initiative: true. */
export function rollAdvantage(calc, { ability = '', skill = '', initiative = false } = {}) {
  const hit = (calc?.advantage ?? []).find((d) => (initiative && d.initiative) || (skill && d.skills.includes(skill)) || (ability && d.abilities.includes(ability)));
  return hit ? hit.why : '';
}

/**
 * The d20 for a skill check: "1d20min10" with Reliable Talent when the
 * character is proficient in the skill, else "1d20". Add the bonus with
 * d20Plus's rule: checkNotation(calc, sheet, 'stealth', 7) → "1d20min10+7" for a proficient rogue of 11th level.
 */
export function checkNotation(calc, sheet, skill, bonus) {
  const die = calc?.reliable && sheet?.skills?.[skill] ? '1d20min10' : '1d20';
  const n = Number(bonus) || 0;
  return n ? `${die}${n > 0 ? '+' : ''}${n}` : die;
}
