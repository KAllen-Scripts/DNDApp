/**
 * A character's gear (the sheet's `inventory`): items they carry, which are
 * equipped, and whether they're proficient with each. Equipped weapons become
 * attacks (rolls.js) and equipped armour and a shield set the armour class
 * (sheet.js). The PHB weapon and armour tables (SRD) give the numbers for
 * mundane gear by name; anything else is read from the item's description.
 *
 * Plain JS, like sheet.js: the server and the page use it. What an item lets you
 * do (summon, cast, attack, heal) is in item-actions.js.
 */
import { itemActions, knownItem, normalizeActions } from './item-actions.js';
import { str, int, newId } from './clean.js';

/** Weapons: damage, the ability it uses (finesse = the better of Str and Dex), simple or martial, properties. */
const WEAPON_ROWS = [
  // Simple melee
  ['Club', '1d4 bludgeoning', 'str', 'simple', ['light']],
  ['Dagger', '1d4 piercing', 'finesse', 'simple', ['finesse', 'light', 'thrown']],
  ['Greatclub', '1d8 bludgeoning', 'str', 'simple', ['two-handed']],
  ['Handaxe', '1d6 slashing', 'str', 'simple', ['light', 'thrown']],
  ['Javelin', '1d6 piercing', 'str', 'simple', ['thrown']],
  ['Light hammer', '1d4 bludgeoning', 'str', 'simple', ['light', 'thrown']],
  ['Mace', '1d6 bludgeoning', 'str', 'simple', []],
  ['Quarterstaff', '1d6 bludgeoning', 'str', 'simple', ['versatile']],
  ['Sickle', '1d4 slashing', 'str', 'simple', ['light']],
  ['Spear', '1d6 piercing', 'str', 'simple', ['thrown', 'versatile']],
  // Simple ranged
  ['Light crossbow', '1d8 piercing', 'dex', 'simple', ['ammunition', 'loading', 'two-handed']],
  ['Dart', '1d4 piercing', 'finesse', 'simple', ['finesse', 'thrown']],
  ['Shortbow', '1d6 piercing', 'dex', 'simple', ['ammunition', 'two-handed']],
  ['Sling', '1d4 bludgeoning', 'dex', 'simple', ['ammunition']],
  // Martial melee
  ['Battleaxe', '1d8 slashing', 'str', 'martial', ['versatile']],
  ['Flail', '1d8 bludgeoning', 'str', 'martial', []],
  ['Glaive', '1d10 slashing', 'str', 'martial', ['heavy', 'reach', 'two-handed']],
  ['Greataxe', '1d12 slashing', 'str', 'martial', ['heavy', 'two-handed']],
  ['Greatsword', '2d6 slashing', 'str', 'martial', ['heavy', 'two-handed']],
  ['Halberd', '1d10 slashing', 'str', 'martial', ['heavy', 'reach', 'two-handed']],
  ['Lance', '1d12 piercing', 'str', 'martial', ['reach']],
  ['Longsword', '1d8 slashing', 'str', 'martial', ['versatile']],
  ['Maul', '2d6 bludgeoning', 'str', 'martial', ['heavy', 'two-handed']],
  ['Morningstar', '1d8 piercing', 'str', 'martial', []],
  ['Pike', '1d10 piercing', 'str', 'martial', ['heavy', 'reach', 'two-handed']],
  ['Rapier', '1d8 piercing', 'finesse', 'martial', ['finesse']],
  ['Scimitar', '1d6 slashing', 'finesse', 'martial', ['finesse', 'light']],
  ['Shortsword', '1d6 piercing', 'finesse', 'martial', ['finesse', 'light']],
  ['Trident', '1d6 piercing', 'str', 'martial', ['thrown', 'versatile']],
  ['War pick', '1d8 piercing', 'str', 'martial', []],
  ['Warhammer', '1d8 bludgeoning', 'str', 'martial', ['versatile']],
  ['Whip', '1d4 slashing', 'finesse', 'martial', ['finesse', 'reach']],
  // Martial ranged
  ['Blowgun', '1 piercing', 'dex', 'martial', ['ammunition', 'loading']],
  ['Hand crossbow', '1d6 piercing', 'dex', 'martial', ['ammunition', 'light', 'loading']],
  ['Heavy crossbow', '1d10 piercing', 'dex', 'martial', ['ammunition', 'heavy', 'loading', 'two-handed']],
  ['Longbow', '1d8 piercing', 'dex', 'martial', ['ammunition', 'heavy', 'two-handed']],
  ['Net', '', 'dex', 'martial', ['thrown']],
];
export const WEAPONS = Object.fromEntries(WEAPON_ROWS.map(([name, damage, ability, category, properties]) => [name.toLowerCase(), { name, damage, ability, category, properties }]));

/** Weapons' weights in pounds (PHB). */
const WEAPON_WEIGHTS = {
  club: 2, dagger: 1, greatclub: 10, handaxe: 2, javelin: 2, 'light hammer': 2, mace: 4, quarterstaff: 4, sickle: 2, spear: 3,
  'light crossbow': 5, dart: 0.25, shortbow: 2, sling: 0,
  battleaxe: 4, flail: 2, glaive: 6, greataxe: 7, greatsword: 6, halberd: 6, lance: 6, longsword: 3, maul: 10, morningstar: 4, pike: 18,
  rapier: 2, scimitar: 3, shortsword: 2, trident: 4, 'war pick': 2, warhammer: 2, whip: 3,
  blowgun: 1, 'hand crossbow': 3, 'heavy crossbow': 18, longbow: 2, net: 3,
};
for (const w of Object.values(WEAPONS)) w.weight = WEAPON_WEIGHTS[w.name.toLowerCase()] ?? null;

/**
 * Armour: base AC and type (light: + Dex; medium: + Dex up to 2; heavy: nothing; shield: + base), weight,
 * the Strength it needs (less: speed −10 ft) and whether it gives disadvantage on Stealth.
 */
const ARMOR_ROWS = [
  ['Padded armor', 11, 'light', 8, 0, true], ['Leather armor', 11, 'light', 10, 0, false], ['Studded leather armor', 12, 'light', 13, 0, false],
  ['Hide armor', 12, 'medium', 12, 0, false], ['Chain shirt', 13, 'medium', 20, 0, false], ['Scale mail', 14, 'medium', 45, 0, true], ['Breastplate', 14, 'medium', 20, 0, false], ['Half plate', 15, 'medium', 40, 0, true],
  ['Ring mail', 14, 'heavy', 40, 0, true], ['Chain mail', 16, 'heavy', 55, 13, true], ['Splint armor', 17, 'heavy', 60, 15, true], ['Plate armor', 18, 'heavy', 65, 15, true],
  ['Shield', 2, 'shield', 6, 0, false],
];
export const ARMOR = Object.fromEntries(ARMOR_ROWS.map(([name, base, type, weight, strength, stealth]) => [name.toLowerCase(), { name, base, type, weight, strength, stealth }]));
export const ARMOR_TYPES = ['light', 'medium', 'heavy', 'shield'];
export const ITEM_KINDS = ['weapon', 'armor', 'gear', 'tool', 'potion', 'scroll', 'magic', 'other'];
export const MAX_INVENTORY = 200;

/**
 * What a magic item can change while it's equipped (and attuned, if it needs it). value is a number;
 * "score.<ability>" sets the score to at least value (Gauntlets of Ogre Power: 19), "bonus.<ability>" adds to it.
 */
export const EFFECT_TARGETS = {
  ac: 'AC', ac_unarmored: 'AC (no armour or shield)', saves: 'All saving throws',
  'save.str': 'Strength saves', 'save.dex': 'Dexterity saves', 'save.con': 'Constitution saves', 'save.int': 'Intelligence saves', 'save.wis': 'Wisdom saves', 'save.cha': 'Charisma saves',
  'score.str': 'Strength becomes', 'score.dex': 'Dexterity becomes', 'score.con': 'Constitution becomes', 'score.int': 'Intelligence becomes', 'score.wis': 'Wisdom becomes', 'score.cha': 'Charisma becomes',
  'bonus.str': 'Strength +', 'bonus.dex': 'Dexterity +', 'bonus.con': 'Constitution +', 'bonus.int': 'Intelligence +', 'bonus.wis': 'Wisdom +', 'bonus.cha': 'Charisma +',
  speed: 'Speed (feet)', initiative: 'Initiative', spell_attack: 'Spell attacks', spell_dc: 'Spell save DC',
};
export const MAX_EFFECTS = 8;
/** How many magic items one character can be attuned to (PHB; artificers more from 10th level). */
export const attunementLimit = (artificerLevel = 0) => (artificerLevel >= 18 ? 6 : artificerLevel >= 14 ? 5 : artificerLevel >= 10 ? 4 : 3);

/** Healing potions (PHB): what each heals. Others are read from their description ("You regain 2d4 + 2 hit points"). */
export const POTION_HEALING = {
  'potion of healing': '2d4+2', 'potion of greater healing': '4d4+4', 'potion of superior healing': '8d4+8', 'potion of supreme healing': '10d4+20',
};
/** Dice or a number a potion heals ("2d4+2", "10"); anything else is dropped. */
const HEAL_RE = /^(\d{1,2}d\d{1,3}([+-]\d{1,3})?|\d{1,3})$/;
export const cleanHeal = (v) => {
  const t = String(v ?? '').replace(/\s+/g, '').toLowerCase();
  return HEAL_RE.test(t) ? t : '';
};

/** What a potion heals, from the PHB's table by name or read from its description; '' if it doesn't. */
export function itemHeal(name = '', text = '') {
  const known = POTION_HEALING[String(name).trim().toLowerCase()];
  if (known) return known;
  const m = /\bregains?\s+(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+hit points/i.exec(String(text));
  return m ? cleanHeal(m[1]) : '';
}

/** Every name the tables know (for suggestions). */
export const GEAR_NAMES = [...WEAPON_ROWS.map((w) => w[0]), ...ARMOR_ROWS.map((a) => a[0])];

/**
 * Which weapons and armour a class is proficient with (PHB). The page uses it
 * to tick Proficient when something is first equipped; the player can change it.
 */
const CLASS_GEAR = {
  artificer: { weapons: ['simple'], armor: ['light', 'medium', 'shield'] },
  barbarian: { weapons: ['simple', 'martial'], armor: ['light', 'medium', 'shield'] },
  bard: { weapons: ['simple', 'hand crossbow', 'longsword', 'rapier', 'shortsword'], armor: ['light'] },
  cleric: { weapons: ['simple'], armor: ['light', 'medium', 'shield'] },
  druid: { weapons: ['club', 'dagger', 'dart', 'javelin', 'mace', 'quarterstaff', 'scimitar', 'sickle', 'sling', 'spear'], armor: ['light', 'medium', 'shield'] },
  fighter: { weapons: ['simple', 'martial'], armor: ['light', 'medium', 'heavy', 'shield'] },
  monk: { weapons: ['simple', 'shortsword'], armor: [] },
  paladin: { weapons: ['simple', 'martial'], armor: ['light', 'medium', 'heavy', 'shield'] },
  ranger: { weapons: ['simple', 'martial'], armor: ['light', 'medium', 'shield'] },
  rogue: { weapons: ['simple', 'hand crossbow', 'longsword', 'rapier', 'shortsword'], armor: ['light'] },
  sorcerer: { weapons: ['dagger', 'dart', 'sling', 'quarterstaff', 'light crossbow'], armor: [] },
  warlock: { weapons: ['simple'], armor: ['light'] },
  wizard: { weapons: ['dagger', 'dart', 'sling', 'quarterstaff', 'light crossbow'], armor: [] },
};


/** "+1 Longsword", "Longsword +1", "Longsword, +1" → { base: "longsword", magic: 1 }. */
export function magicName(name) {
  const n = String(name ?? '').trim();
  const m = /^\+(\d)\s+(.+)$/.exec(n) ?? /^(.+?),?\s+\+(\d)$/.exec(n);
  if (!m) return { base: n.toLowerCase(), magic: 0 };
  return /^\+/.test(n) ? { base: m[2].toLowerCase(), magic: Number(m[1]) } : { base: m[1].toLowerCase(), magic: Number(m[2]) };
}

const DAMAGE_TYPES = 'acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder';

/**
 * What an item does when equipped, from the tables by name, else read from
 * its description: { kind, weapon: { damage, ability, category, properties }
 * | null, armor: { base, type } | null, magic }.
 */
export function itemStats({ name = '', kind = '', text = '', stats = null, edition = '2014' } = {}) {
  // What it lets you do (Bag of Tricks' summons, a wand's spell): the rules the app knows by name, else the description.
  const known = knownItem(name, edition);
  const actions = known?.actions ?? itemActions({ name, text, edition });
  // What the DM set on one of their items wins over what the tables and the description say.
  if (stats) return { kind: stats.weapon ? 'weapon' : stats.armor ? 'armor' : kind || 'other', weapon: stats.weapon, armor: stats.armor, magic: stats.magic, weight: readStats({ name }).weight ?? null, charges: stats.charges ?? known?.charges ?? null, effects: stats.effects, heal: stats.heal, actions };
  const read = readStats({ name, kind, text });
  const potion = read.kind === 'potion' || /\bpotion\b/i.test(name);
  return { ...read, charges: read.charges ?? (known?.charges ? { ...known.charges, used: 0 } : null), heal: potion ? itemHeal(name, text) : '', actions };
}

function readStats({ name = '', kind = '', text = '' } = {}) {
  const { base, magic } = magicName(name);
  const weapon = WEAPONS[base];
  const extra = { charges: itemCharges(text), effects: itemEffects(text) };
  if (weapon) return { kind: 'weapon', weapon: { damage: weapon.damage, ability: weapon.ability, category: weapon.category, properties: [...weapon.properties] }, armor: null, magic, weight: weapon.weight, ...extra };
  const armor = ARMOR[base] ?? ARMOR[`${base} armor`];
  if (armor) return { kind: 'armor', weapon: null, armor: { base: armor.base, type: armor.type, strength: armor.strength, stealth: armor.stealth }, magic, weight: armor.weight, ...extra };
  const t = String(text);
  // A weapon described in words ("Melee weapon … 1d8 slashing damage", "Damage: 1d6 piercing").
  const dmg = new RegExp(`(\\d+d\\d+)\\s*(?:\\+\\s*\\d+\\s*)?(${DAMAGE_TYPES})`, 'i').exec(t);
  if (kind === 'weapon' || (dmg && /\bweapon\b/i.test(t) && kind !== 'armor')) {
    const finesse = /\bfinesse\b/i.test(t);
    const ranged = /\b(ranged|ammunition)\b/i.test(t) && !/\bmelee\b/i.test(t);
    const properties = ['finesse', 'light', 'thrown', 'heavy', 'reach', 'two-handed', 'versatile', 'ammunition', 'loading'].filter((p) => new RegExp(`\\b${p}\\b`, 'i').test(t));
    return {
      kind: 'weapon',
      weapon: { damage: dmg ? `${dmg[1]} ${dmg[2].toLowerCase()}` : '', ability: finesse ? 'finesse' : ranged ? 'dex' : 'str', category: /\bmartial\b/i.test(t) ? 'martial' : 'simple', properties },
      armor: null,
      magic,
      weight: null,
      ...extra,
    };
  }
  if (kind === 'armor' || /\b(armou?r class|AC)\s*:?\s*\d+/i.test(t)) {
    const shield = /\bshield\b/i.test(name) || /^\s*\+\s*2\b/.test(t);
    const ac = /(?:armou?r class|AC)\s*:?\s*\+?\s*(\d+)/i.exec(t);
    const type = shield ? 'shield' : /\bheavy\b/i.test(t) ? 'heavy' : /\bmedium\b|\(max(?:imum)? 2\)/i.test(t) ? 'medium' : 'light';
    return { kind: 'armor', weapon: null, armor: { base: ac ? Number(ac[1]) : shield ? 2 : 10, type, strength: Number(/Strength\s*(?:score\s*(?:of\s*)?)?(\d{2})/i.exec(t)?.[1] ?? 0), stealth: /disadvantage on (?:Dexterity \()?Stealth/i.test(t) }, magic, weight: null, ...extra };
  }
  return { kind: kind || 'other', weapon: null, armor: null, magic, weight: null, ...extra };
}

/** "This wand has 7 charges… regains 1d6 + 1 expended charges daily at dawn" → { max, used: 0, recharge }; null if none. */
export function itemCharges(text = '') {
  const t = String(text);
  const n = /\b(?:has|with|holds|starts with)\s+(\d{1,3})\s+charges\b/i.exec(t) ?? /\b(\d{1,3})\s+charges\b/i.exec(t);
  if (!n) return null;
  const r = /regains?\s+(all(?:\s+of)?(?:\s+its)?|(\d+d\d+(?:\s*[+-]\s*\d+)?)|\d+)\s+(?:expended\s+)?charges?/i.exec(t);
  const recharge = !r ? '' : /^all/i.test(r[1]) ? 'all' : r[1].replace(/\s+/g, '');
  return { max: Math.min(999, Number(n[1])), used: 0, recharge, when: /\bdawn\b/i.test(t) ? 'dawn' : /\blong rest\b/i.test(t) ? 'long rest' : /\bshort rest\b/i.test(t) ? 'short rest' : '' };
}

const ABILITY_WORDS = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const ABILITY_RE = 'Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma';

/** What a magic item does to the sheet, read from its description (the common wordings); the player can change them. */
export function itemEffects(text = '') {
  const t = String(text).replace(/\s+/g, ' ');
  const out = [];
  const add = (target, value) => {
    if (Number.isFinite(value) && value && !out.some((e) => e.target === target)) out.push({ target, value });
  };
  const acSaves = /\+(\d) bonus to (?:AC|Armor Class|armour class) and (?:to )?saving throws/i.exec(t);
  if (acSaves) {
    add('ac', Number(acSaves[1]));
    add('saves', Number(acSaves[1]));
  }
  const ac = /\+(\d) bonus to (?:AC|Armor Class|armour class)/i.exec(t);
  if (ac && !acSaves) add(/no armou?r and (?:are )?(?:using|wielding) no shield|aren't wearing armou?r|wearing no armou?r/i.test(t) ? 'ac_unarmored' : 'ac', Number(ac[1]));
  const saves = /\+(\d) bonus to (?:all )?saving throws/i.exec(t);
  if (saves) add('saves', Number(saves[1]));
  for (const m of t.matchAll(new RegExp(`your (${ABILITY_RE}) score (?:is|becomes|changes to) (\\d{1,2})`, 'gi'))) add(`score.${ABILITY_WORDS[m[1].toLowerCase()]}`, Number(m[2]));
  for (const m of t.matchAll(new RegExp(`(?:increases? your|your) (${ABILITY_RE}) score (?:increases )?by (\\d)`, 'gi'))) add(`bonus.${ABILITY_WORDS[m[1].toLowerCase()]}`, Number(m[2]));
  const spell = /\+(\d) bonus to spell attack rolls(?:[^.]*?saving throw DCs?)?/i.exec(t);
  if (spell) {
    add('spell_attack', Number(spell[1]));
    if (/saving throw DCs?/i.test(spell[0])) add('spell_dc', Number(spell[1]));
  }
  const speed = /(?:walking )?speed (?:increases|is increased) by (\d+) feet/i.exec(t);
  if (speed) add('speed', Number(speed[1]));
  const init = /\+(\d) bonus to initiative/i.exec(t);
  if (init) add('initiative', Number(init[1]));
  return out;
}

/** Whether a sheet's first class is proficient with this gear (PHB); null when it can't tell. */
export function classProficient(classKeyName, entry) {
  const gear = CLASS_GEAR[classKeyName];
  if (!gear) return null;
  if (entry.armor) return gear.armor.includes(entry.armor.type);
  if (entry.weapon) {
    const base = magicName(entry.name).base;
    return gear.weapons.includes(entry.weapon.category) || gear.weapons.includes(base);
  }
  return null;
}

/** A clean inventory line. */
export function normalizeGear(g = {}) {
  // 0 is allowed: arrows that ran out stay on the list until more are bought or picked up.
  const qty = int(g.qty, { min: 0, max: 9999, fallback: 1 });
  const w = g.weapon && typeof g.weapon === 'object' ? g.weapon : null;
  const a = g.armor && typeof g.armor === 'object' ? g.armor : null;
  return {
    id: str(g.id, 64) || newId(),
    item_id: g.item_id == null ? null : str(g.item_id, 64),
    name: str(g.name, 80).trim() || 'Item',
    kind: ITEM_KINDS.includes(g.kind) ? g.kind : 'other',
    qty,
    // How many are equipped (two daggers: 2). Armour and shields: 0 or 1.
    equipped: Math.min(a ? 1 : qty, int(g.equipped === true ? 1 : g.equipped, { min: 0, max: 9999, fallback: 0 })),
    proficient: !!g.proficient,
    attuned: !!g.attuned,
    attunement: !!g.attunement,
    // Got unidentified (the DM's item, items/store.js giveItem): shown by its guise until identified.
    unidentified: !!g.unidentified,
    // How rare a magic item is ("uncommon"); '' for mundane gear or when nobody said.
    rarity: str(g.rarity, 20).trim().toLowerCase(),
    magic: int(g.magic, { min: -5, max: 5, fallback: 0 }),
    weapon: w ? {
      damage: str(w.damage, 60),
      ability: ['str', 'dex', 'finesse'].includes(w.ability) ? w.ability : 'str',
      category: w.category === 'martial' ? 'martial' : 'simple',
      properties: (Array.isArray(w.properties) ? w.properties : []).map((p) => str(p, 20)).filter(Boolean).slice(0, 12),
    } : null,
    armor: a ? {
      base: int(a.base, { min: 0, max: 30, fallback: 10 }),
      type: ARMOR_TYPES.includes(a.type) ? a.type : 'light',
      strength: int(a.strength, { min: 0, max: 30, fallback: 0 }),
      stealth: !!a.stealth,
    } : null,
    // Charges (a wand's 7): how many, how many used, and what comes back (dice, a number or "all") and when.
    charges: g.charges && typeof g.charges === 'object' && Number(g.charges.max) > 0 ? (() => {
      const max = int(g.charges.max, { min: 1, max: 999, fallback: 1 });
      return { max, used: int(g.charges.used, { min: 0, max, fallback: 0 }), recharge: str(g.charges.recharge, 20).replace(/\s+/g, ''), when: str(g.charges.when, 30) };
    })() : null,
    // What it does to the sheet while equipped (and attuned if it needs it): [{ target, value }].
    effects: (Array.isArray(g.effects) ? g.effects : [])
      .filter((e) => e && e.target in EFFECT_TARGETS)
      .map((e) => ({ target: e.target, value: int(e.value, { min: -30, max: 30, fallback: 0 }) }))
      .filter((e) => e.value)
      .slice(0, MAX_EFFECTS),
    // What drinking it heals (a potion): dice or a number; '' if nothing.
    heal: cleanHeal(g.heal),
    // What you can do with it (item-actions.js): summon, cast, attack, heal, from the item's rules, its description or the AI.
    actions: normalizeActions(g.actions),
    weight: g.weight == null || g.weight === '' || !Number.isFinite(Number(g.weight)) ? null : Math.max(0, Number(g.weight)),
    text: str(g.text, 8000),
    source: str(g.source, 200),
    // A weapon that fires ammunition: the inventory line it takes it from (null: found by name, ammoFor).
    ...(w && { ammo: g.ammo == null || g.ammo === '' ? null : str(g.ammo, 64) }),
    // Ammunition: how many were shot since the last time some were picked up again (half come back).
    ...(g.ammo_spent > 0 && { ammo_spent: int(g.ammo_spent, { min: 0, max: 9999, fallback: 0 }) }),
  };
}

// ---------- ammunition (a bow's arrows, a crossbow's bolts) ----------

/** Does this weapon line fire ammunition (a bow, a crossbow, a sling)? */
export const usesAmmo = (g) => !!g?.weapon?.properties?.includes('ammunition');

/** What a weapon shoots, by its name: arrows for bows, bolts for crossbows… (a pattern for the ammunition line's name). */
function ammoPattern(name) {
  const n = String(name ?? '').toLowerCase();
  if (/crossbow/.test(n)) return /\bbolts?\b/i;
  if (/\bbow\b|longbow|shortbow/.test(n)) return /\barrows?\b/i;
  if (/sling/.test(n)) return /\b(?:sling )?bullets?\b|\bstones?\b/i;
  if (/blowgun/.test(n)) return /\bneedles?\b/i;
  if (/pistol|musket|rifle|revolver|firearm|shotgun/.test(n)) return /\bbullets?\b|\brounds?\b|cartridges?/i;
  return /\b(?:arrows?|bolts?|bullets?|needles?|ammunition)\b/i;
}

/**
 * The inventory line a weapon takes its ammunition from: the one picked on the weapon (`ammo`), else the
 * first line whose name fits ("Arrows", "Arrows +1" for a longbow; "Crossbow bolts" for a crossbow). Null
 * for a weapon that needs none, or when there's no such line.
 */
export function ammoFor(g, inventory = []) {
  if (!usesAmmo(g)) return null;
  const others = (inventory ?? []).filter((x) => x.id !== g.id && !x.weapon && !x.armor);
  if (g.ammo) {
    const picked = others.find((x) => x.id === g.ammo);
    if (picked) return picked;
  }
  const re = ammoPattern(g.name);
  return others.find((x) => re.test(x.name) && x.qty > 0) ?? others.find((x) => re.test(x.name)) ?? null;
}

/**
 * Shoot one: the inventory with one less of the weapon's ammunition (and one more to pick up later).
 * Returns { inventory, line (the ammunition line after), left } or { none: 'no-line' | 'empty', name } when
 * there's nothing to shoot.
 */
export function spendAmmo(inventory, weaponId, n = 1) {
  const g = (inventory ?? []).find((x) => x.id === weaponId);
  const found = g && ammoFor(g, inventory);
  if (!found) return { none: 'no-line', name: '' };
  // "Arrows (20)" ×1 is twenty arrows: counted one by one from the first shot.
  const line = unbundle(found);
  inventory = inventory.map((x) => (x.id === line.id ? line : x));
  if (line.qty < n) return { none: 'empty', name: line.name };
  const out = inventory.map((x) => (x.id === line.id ? { ...x, qty: x.qty - n, ammo_spent: (x.ammo_spent ?? 0) + n } : x));
  const after = out.find((x) => x.id === line.id);
  return { inventory: out, line: after, left: after.qty };
}

/** A bundle line ("Arrows (20)" ×2) as single pieces ("Arrows" ×40, the weight per piece). Other lines as they are. */
export function unbundle(line) {
  const m = /^(.*?)\s*\((\d+)\)\s*$/.exec(line.name);
  const per = m ? Number(m[2]) : 1;
  if (per < 2) return line;
  return { ...line, name: m[1], qty: line.qty * per, ...(line.weight != null && { weight: Math.round((line.weight / per) * 1000) / 1000 }) };
}

/** Give ammunition back (Undo): n more on that line, n fewer to pick up. */
export function refundAmmo(inventory, lineId, n = 1) {
  return (inventory ?? []).map((x) => (x.id === lineId ? { ...x, qty: x.qty + n, ammo_spent: Math.max(0, (x.ammo_spent ?? 0) - n) } : x));
}

/** After the fight, pick up half of what was shot (PHB: "recover half your expended ammunition"). Returns { inventory, back }. */
export function recoverAmmo(inventory, lineId) {
  const line = (inventory ?? []).find((x) => x.id === lineId);
  const back = Math.floor((line?.ammo_spent ?? 0) / 2);
  return { inventory: (inventory ?? []).map((x) => (x.id === lineId ? { ...x, qty: x.qty + back, ammo_spent: 0 } : x)), back };
}

/**
 * The numbers the DM set on one of their items, by its kind (the Items
 * tab's form): a weapon's damage, ability, simple or martial and properties;
 * armour's type, AC, Strength and Stealth; a magic bonus; what a potion
 * heals; a magic item's charges and effects. Only those of `kind` are kept
 * (all of them without one). null when there are none, so the tables and
 * the description are read instead.
 */
export function normalizeItemStats(s, kind = null) {
  if (!s || typeof s !== 'object') return null;
  const g = normalizeGear({ ...s, name: 'x' });
  // Only what the item's kind has (a weapon has no AC).
  const has = (k) => !kind || kind === k;
  return { weapon: has('weapon') ? g.weapon : null, armor: has('armor') ? g.armor : null, magic: has('weapon') || has('armor') ? g.magic : 0, heal: has('potion') ? g.heal : '', charges: g.charges, effects: g.effects };
}

/**
 * The whole inventory, cleaned, with the equip rules: as many of a weapon
 * as you have, but one suit of armour and one shield at a time (the last
 * one equipped wins: pass the line just equipped as `latest`).
 */
export function normalizeInventory(list, { latest = null, attuneMax = 3 } = {}) {
  const out = (Array.isArray(list) ? list : []).slice(0, MAX_INVENTORY).map((g) => normalizeGear(g ?? {}));
  for (const slot of ['body', 'shield']) {
    const worn = out.filter((g) => g.equipped && g.armor && (g.armor.type === 'shield') === (slot === 'shield'));
    if (worn.length < 2) continue;
    const keep = worn.find((g) => g.id === latest) ?? worn[0];
    for (const g of worn) if (g !== keep) g.equipped = 0;
  }
  // Attuned only to items that need it, and to at most attuneMax (the one just attuned stays).
  for (const g of out) if (!g.attunement) g.attuned = false;
  const attuned = out.filter((g) => g.attuned);
  if (attuned.length > attuneMax) {
    const keep = new Set(attuned.filter((g) => g.id !== latest).slice(0, attuneMax - (attuned.some((g) => g.id === latest) ? 1 : 0)));
    for (const g of attuned) if (g.id !== latest && !keep.has(g)) g.attuned = false;
  }
  return out;
}

/** The effects of what's equipped (and attuned, for items that need it): [{ target, value, from }]. */
export function activeEffects(inventory) {
  return (inventory ?? [])
    .filter((g) => g.equipped && (!g.attunement || g.attuned))
    .flatMap((g) => (g.effects ?? []).map((e) => ({ ...e, from: g.name })));
}

/** Pounds carried: each line's weight × how many, and coins (50 to the pound). */
export function carriedWeight(inventory, coins = {}) {
  const items = (inventory ?? []).reduce((sum, g) => sum + (g.weight ?? 0) * g.qty, 0);
  const coinCount = ['cp', 'sp', 'ep', 'gp', 'pp'].reduce((sum, c) => sum + (Number(coins?.[c]) || 0), 0);
  return Math.round((items + coinCount / 50) * 100) / 100;
}

/**
 * Weight limits (PHB) by the campaign's setting: 'capacity' (carrying capacity Str × 15; more and your speed is 5 ft),
 * 'variant' (variant encumbrance: over Str × 5 speed −10 ft, over Str × 10 speed −20 ft and disadvantage on Str, Dex
 * and Con rolls, never over Str × 15) or 'ignore'. bigger doubles it (Powerful Build). Returns null when ignored.
 */
export function encumbrance(carried, strength, rule = 'capacity', { bigger = false } = {}) {
  if (rule === 'ignore') return null;
  const s = Math.max(1, strength) * (bigger ? 2 : 1);
  const capacity = s * 15;
  const over = carried > capacity;
  if (rule === 'variant') {
    const level = over ? 'over' : carried > s * 10 ? 'heavy' : carried > s * 5 ? 'encumbered' : 'none';
    return { rule, carried, capacity, encumbered: s * 5, heavy: s * 10, level, speed: { none: 0, encumbered: -10, heavy: -20, over: null }[level], disadvantage: level === 'heavy' || level === 'over' };
  }
  return { rule: 'capacity', carried, capacity, level: over ? 'over' : 'none', speed: over ? null : 0, disadvantage: false };
}

/** Armour class from what's equipped: { ac, armor, shield } or null when nothing worn. dexMod is the Dex modifier. */
export function armorClass(inventory, dexMod) {
  const worn = (inventory ?? []).filter((g) => g.equipped && g.armor);
  const body = worn.find((g) => g.armor.type !== 'shield');
  const shield = worn.find((g) => g.armor.type === 'shield');
  if (!body && !shield) return null;
  let ac = 10 + dexMod;
  if (body) {
    const { base, type } = body.armor;
    ac = base + (type === 'light' ? dexMod : type === 'medium' ? Math.min(2, dexMod) : 0) + body.magic;
  }
  if (shield) ac += shield.armor.base + shield.magic;
  return { ac, armor: body ?? null, shield: shield ?? null };
}

/**
 * The inventory with `qty` of an item added (bought at a merchant): more of
 * a line already there (the same item, or the same name), else a new line
 * with what the item does when equipped (itemStats), Proficient ticked if
 * the character's class (`classKey`, e.g. "fighter") is.
 */
export function addToInventory(inventory, { id = null, name, kind = 'other', text = '', weight = null, attunement = false, stats = null, actions = null, uses = null, rarity = '' }, qty = 1, { classKey = null, attuneMax = 3, edition = '2014' } = {}) {
  const list = (inventory ?? []).map((g) => ({ ...g }));
  const same = list.find((g) => (id != null && g.item_id === id) || g.name.toLowerCase() === String(name).toLowerCase());
  if (same) {
    same.qty += qty;
    return normalizeInventory(list, { attuneMax });
  }
  const st = itemStats({ name, kind, text, stats, edition });
  const line = { item_id: id, name, kind: st.kind === 'other' ? kind : st.kind, qty, text, rarity, weight: weight ?? st.weight, attunement, weapon: st.weapon, armor: st.armor, magic: st.magic, charges: st.charges ?? (uses?.max ? { ...uses, used: 0 } : null), effects: st.effects, heal: st.heal,
    // The rules the app knows for it by name win; then what the DM's item says (the AI's reading); then its description's wording.
    actions: !knownItem(name, edition) && actions?.length ? actions : st.actions };
  line.proficient = classProficient(classKey, line) ?? true;
  list.push(line);
  return normalizeInventory(list, { attuneMax });
}

/**
 * Drink a potion from the inventory: `total` hit points back (what the
 * server rolled for its heal), up to `hpMax` (no limit when null), and one
 * fewer of it (the line goes at none). Throws when the line isn't there or
 * doesn't heal. @returns {{ sheet, healed, name }}
 */
export function drinkPotion(sheet, lineId, total, hpMax = null) {
  const line = (sheet.inventory ?? []).find((g) => g.id === lineId);
  if (!line) throw new Error("That item isn't in your inventory.");
  if (!line.heal) throw new Error(`${line.name} doesn't heal. Set what it heals in its details.`);
  const inventory = sheet.inventory.flatMap((g) => (g !== line ? [g] : g.qty > 1 ? [{ ...g, qty: g.qty - 1, equipped: Math.min(g.equipped, g.qty - 1) }] : []));
  const now = sheet.hp?.current ?? hpMax ?? 0;
  const after = hpMax == null ? now + Math.max(0, total) : Math.max(now, Math.min(hpMax, now + Math.max(0, total)));
  return { sheet: { ...sheet, inventory, hp: { ...sheet.hp, current: after } }, healed: after - now, name: line.name };
}

// ---------- costly material components ----------

// Things a costly component is made of, as an inventory line might name them (singular).
const MATERIALS = ['diamond', 'ruby', 'pearl', 'agate', 'jacinth', 'onyx', 'sapphire', 'emerald', 'opal', 'jade', 'jewel', 'gem', 'incense',
  'gold dust', 'ink', 'platinum', 'ivory', 'holy water', 'silver', 'herb', 'oil', 'unguent', 'chalk', 'ointment', 'reliquary', 'circlet',
  'statuette', 'crystal ball', 'mirror', 'ring', 'bowl', 'rod', 'charcoal', 'marble', 'fleece'];

/**
 * A spell's material component with a gold cost (Revivify's "diamonds worth 300gp, which the spell consumes"),
 * or null: { text, gp, consumed, materials (the words an inventory line may name) }.
 */
export function costlyMaterial(spell) {
  const text = String(spell?.material ?? '').trim();
  const m = text.match(/(\d[\d,]*)\s*gp/i);
  if (!m) return null;
  const low = text.toLowerCase();
  const materials = MATERIALS.filter((w) => new RegExp(`\\b${w}`, 'i').test(low)).filter((w, _, all) => !all.some((o) => o !== w && o.includes(w)));
  return { text, gp: Number(m[1].replace(/,/g, '')), consumed: /consum/i.test(text), materials };
}

/** The inventory line that holds a spell's costly component (one naming a material it's made of), or null. */
export function materialLine(sheet, spell) {
  const c = costlyMaterial(spell);
  if (!c?.materials.length) return null;
  return (sheet.inventory ?? []).find((g) => g.qty > 0 && c.materials.some((w) => new RegExp(`\\b${w}`, 'i').test(g.name))) ?? null;
}

// ---------- spell scrolls ----------

/** The spell a scroll holds, from its name: "Spell Scroll (Fireball)", "Scroll of Fireball", "Spell scroll: Shield"; '' if none. */
export function scrollSpellName(name) {
  const n = String(name ?? '').trim();
  const m = n.match(/scroll\s*\(([^)]+)\)/i) ?? n.match(/scroll\s+of\s+(.+)$/i) ?? n.match(/scroll\s*[:\-–]\s*(.+)$/i);
  return m ? m[1].replace(/\s*\((?:\d|cantrip|level).*$/i, '').trim() : '';
}

/** A spell scroll's own save DC and attack bonus by spell level (DMG): cantrip and 1st 13/+5 … 9th 19/+11. */
export const SCROLL_NUMBERS = [[13, 5], [13, 5], [13, 5], [15, 7], [15, 7], [17, 9], [17, 9], [18, 10], [18, 10], [19, 11]];

/**
 * Reading a spell scroll: the highest spell level the character can cast now (their slots and Pact Magic);
 * a spell above it needs an ability check with the spellcasting ability, DC 10 + the spell's level.
 * @returns {{ highest, check: { dc, ability } | null, dc, attack }}
 */
export function scrollReading(spellLevel, calc) {
  const v = calc?.values ?? {};
  const levels = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => Number(v[`slots.${n}`]) > 0);
  const highest = Math.max(0, ...levels, Number(v.pact_slots) > 0 ? Number(v.pact_level) || 0 : 0);
  const level = Math.max(0, Math.min(9, Number(spellLevel) || 0));
  const [dc, attack] = SCROLL_NUMBERS[level];
  return { highest, check: level > highest ? { dc: 10 + level, ability: v.spell_ability || '' } : null, dc, attack };
}

/** The sheet with one of an inventory line used up (the line goes at none). */
export function useUpOne(sheet, lineId) {
  return { ...sheet, inventory: (sheet.inventory ?? []).flatMap((g) => (g.id !== lineId ? [g] : g.qty > 1 ? [{ ...g, qty: g.qty - 1, equipped: Math.min(g.equipped, g.qty - 1) }] : [])) };
}

// ---------- attacks come from weapons the character has ----------

const WEAPON_KEYS_LONGEST = Object.keys(WEAPONS).sort((a, b) => b.length - a.length);
const words = (text) => ` ${String(text ?? '').toLowerCase().replace(/[^a-z]+/g, ' ').trim()} `;
const hasWeaponWord = (text, key) => words(text).includes(` ${key} `) || words(text).includes(` ${key}s `);

/** The PHB weapon an attack's name is about ("Longsword", "+1 longsword", "Thrown daggers"), or null (Unarmed strike, Fire breath). */
export function attackWeapon(name) {
  const key = WEAPON_KEYS_LONGEST.find((k) => hasWeaponWord(name, k));
  return key ? WEAPONS[key].name : null;
}

/** Whether the inventory has that weapon (any line naming it: "Dagger", "+1 Longsword", "Dagger of Venom"). */
export function ownsWeapon(weapon, inventory) {
  const key = String(weapon ?? '').toLowerCase();
  return (inventory ?? []).some((g) => hasWeaponWord(g.name, key));
}

/**
 * A sheet's typed attacks that use a PHB weapon the character doesn't have in
 * their inventory: [{ index, name, weapon }]. Weapon attacks come from the
 * Inventory (equipped weapons show in Attacks by themselves); typed attacks
 * are for unarmed strikes, spells, features and natural weapons.
 */
export function unownedWeaponAttacks(sheet) {
  return (sheet?.attacks ?? []).flatMap((a, index) => {
    const weapon = attackWeapon(a.name);
    return weapon && !ownsWeapon(weapon, sheet.inventory) ? [{ index, name: a.name.trim(), weapon }] : [];
  });
}

/**
 * Typed attacks in `sheet` using weapons the character doesn't have, that
 * `before` (the saved sheet) didn't already have: sheets from before this
 * rule and uploaded sheets keep theirs (shown as not in the inventory, and
 * not rolled), but none can be added.
 */
export function newUnownedWeaponAttacks(sheet, before) {
  const had = new Set(unownedWeaponAttacks(before).map((a) => a.name.toLowerCase()));
  return unownedWeaponAttacks(sheet).filter((a) => !had.has(a.name.toLowerCase()));
}

// ---------- the Inventory, by kind ----------

/** The Inventory's groups, in the order it shows them. */
export const GEAR_GROUPS = [
  ['weapon', 'Weapons'], ['armor', 'Armour and shields'], ['magic', 'Magic items'], ['potion', 'Potions'],
  ['scroll', 'Scrolls'], ['gear', 'Adventuring gear'], ['tool', 'Tools'], ['other', 'Other'],
];

/** The group an inventory line goes in: what it does when equipped first (a weapon, armour), else its kind. */
export const gearGroup = (g) => (g.weapon ? 'weapon' : g.armor ? 'armor' : GEAR_GROUPS.some(([k]) => k === g.kind) ? g.kind : 'other');

/**
 * The inventory sorted by kind (weapons, armour and shields, magic items,
 * potions, scrolls, gear, tools, other), by name within each (a "+1" in front
 * doesn't count): [{ kind, label, items }], empty groups left out. The lines
 * are the inventory's own objects; the stored order doesn't change.
 */
export function inventoryGroups(inventory) {
  const sortName = (g) => magicName(g.name).base;
  return GEAR_GROUPS.map(([kind, label]) => ({
    kind,
    label,
    items: (inventory ?? []).filter((g) => gearGroup(g) === kind).sort((a, b) => sortName(a).localeCompare(sortName(b), undefined, { numeric: true, sensitivity: 'base' }) || a.name.localeCompare(b.name)),
  })).filter((grp) => grp.items.length);
}
