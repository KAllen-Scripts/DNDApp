/**
 * What things are worth, for selling to a merchant: the Player's Handbook
 * price of weapons, armour and common gear (in copper pieces), and a base
 * price for a magic item by its rarity (the DMG's "Selling Magic Items").
 * The DM's own items and a merchant's own prices come first (server
 * routes/merchants.js); this is the fallback for what players typed in or
 * got from their starting equipment.
 */

/** PHB prices in copper, by lower-case name. */
export const LIST_PRICES = {
  // Simple melee weapons
  club: 10, dagger: 200, greatclub: 20, handaxe: 500, javelin: 50, 'light hammer': 200, mace: 500, quarterstaff: 20, sickle: 100, spear: 100,
  // Simple ranged
  'light crossbow': 2500, dart: 5, shortbow: 2500, sling: 10,
  // Martial melee
  battleaxe: 1000, flail: 1000, glaive: 2000, greataxe: 3000, greatsword: 5000, halberd: 2000, lance: 1000, longsword: 1500, maul: 1000,
  morningstar: 1500, pike: 500, rapier: 2500, scimitar: 2500, shortsword: 1000, trident: 500, 'war pick': 500, warhammer: 1500, whip: 200,
  // Martial ranged
  blowgun: 1000, 'hand crossbow': 7500, 'heavy crossbow': 5000, longbow: 5000, net: 100,
  // Armour
  padded: 500, 'padded armor': 500, leather: 1000, 'leather armor': 1000, 'studded leather': 4500, 'studded leather armor': 4500,
  hide: 1000, 'hide armor': 1000, 'chain shirt': 5000, 'scale mail': 5000, breastplate: 40000, 'half plate': 75000, 'half plate armor': 75000,
  'ring mail': 3000, 'chain mail': 7500, splint: 20000, 'splint armor': 20000, plate: 150000, 'plate armor': 150000, shield: 1000,
  // Ammunition (each; the PHB sells them in 20s)
  arrow: 5, arrows: 5, 'crossbow bolt': 5, 'crossbow bolts': 5, bolt: 5, bolts: 5, 'sling bullet': 0, 'sling bullets': 0, 'blowgun needle': 2, 'blowgun needles': 2,
  // Adventuring gear
  abacus: 200, 'acid (vial)': 2500, acid: 2500, "alchemist's fire": 5000, "alchemist's fire (flask)": 5000, 'antitoxin': 5000, 'antitoxin (vial)': 5000,
  backpack: 200, 'ball bearings': 100, barrel: 200, basket: 40, bedroll: 100, bell: 100, blanket: 50, 'block and tackle': 100, book: 2500,
  'glass bottle': 200, bucket: 5, caltrops: 100, candle: 1, 'case, crossbow bolt': 100, 'case, map or scroll': 100, chain: 500, 'chain (10 feet)': 500,
  chalk: 1, chest: 500, "climber's kit": 2500, 'common clothes': 50, 'costume clothes': 500, 'fine clothes': 1500, "traveler's clothes": 200, "traveller's clothes": 200,
  'component pouch': 2500, crowbar: 200, 'fishing tackle': 100, flask: 2, 'grappling hook': 200, hammer: 100, 'sledge hammer': 200,
  "healer's kit": 500, 'holy water': 2500, 'holy water (flask)': 2500, hourglass: 2500, 'hunting trap': 500, ink: 1000, 'ink (1 ounce bottle)': 1000, 'ink pen': 2,
  jug: 2, ladder: 10, 'ladder (10-foot)': 10, lamp: 50, 'bullseye lantern': 1000, 'hooded lantern': 500, lock: 1000, 'magnifying glass': 10000, manacles: 200,
  'mess kit': 20, 'steel mirror': 500, 'oil (flask)': 10, oil: 10, paper: 20, parchment: 10, perfume: 500, "miner's pick": 200, piton: 5, 'basic poison': 10000, 'poison, basic (vial)': 10000,
  pole: 5, '10-foot pole': 5, 'iron pot': 200, 'potion of healing': 5000, pouch: 50, 'quiver': 100, 'portable ram': 400, rations: 50, 'rations (1 day)': 50, robes: 100,
  'hempen rope': 100, 'rope, hempen (50 feet)': 100, 'silk rope': 1000, 'rope, silk (50 feet)': 1000, rope: 100, sack: 1, 'merchant\'s scale': 500, 'sealing wax': 50,
  shovel: 200, 'signal whistle': 5, 'signet ring': 500, soap: 2, spellbook: 5000, 'iron spikes': 100, spyglass: 100000, 'two-person tent': 200, tent: 200,
  tinderbox: 50, torch: 1, torches: 1, vial: 100, waterskin: 20, whetstone: 1,
  'arcane focus': 1000, crystal: 1000, orb: 2000, rod: 1000, staff: 500, wand: 1000, 'druidic focus': 100, 'sprig of mistletoe': 100, totem: 100, 'wooden staff': 500, 'yew wand': 1000,
  amulet: 500, emblem: 500, reliquary: 500, 'holy symbol': 500,
  // Packs
  "burglar's pack": 1600, "diplomat's pack": 3900, "dungeoneer's pack": 1200, "entertainer's pack": 4000, "explorer's pack": 1000, "priest's pack": 1900, "scholar's pack": 4000,
  // Tools
  "alchemist's supplies": 5000, "brewer's supplies": 2000, "calligrapher's supplies": 1000, "carpenter's tools": 800, "cartographer's tools": 1500, "cobbler's tools": 500,
  "cook's utensils": 100, "glassblower's tools": 3000, "jeweler's tools": 2500, "leatherworker's tools": 500, "mason's tools": 1000, "painter's supplies": 1000, "potter's tools": 1000,
  "smith's tools": 2000, "tinker's tools": 5000, "weaver's tools": 100, "woodcarver's tools": 100, 'disguise kit': 2500, 'forgery kit': 1500, 'dice set': 10, 'playing card set': 50,
  'herbalism kit': 500, "navigator's tools": 2500, "poisoner's kit": 5000, "thieves' tools": 2500,
  bagpipes: 3000, drum: 600, dulcimer: 2500, flute: 200, lute: 3500, lyre: 3000, horn: 300, 'pan flute': 1200, shawm: 200, viol: 3000,
};

/** A magic item's base price by rarity, in copper (DMG "Selling Magic Items"); legendary and artifacts have none. */
export const RARITY_PRICES = { common: 10000, uncommon: 50000, rare: 500000, 'very rare': 5000000 };

/** The usual price of something by name (PHB lists), or null. "Arrows (20)" and "2 daggers" read as one arrow and one dagger. */
export function listPrice(name) {
  const key = String(name ?? '').toLowerCase().replace(/\s*\(\d+\)\s*$/, '').replace(/^\d+\s*[x×]?\s*/, '').replace(/\s+/g, ' ').trim();
  if (key in LIST_PRICES) return LIST_PRICES[key];
  if (key.endsWith('s') && key.slice(0, -1) in LIST_PRICES) return LIST_PRICES[key.slice(0, -1)];
  return null;
}

/**
 * What one of an inventory line is worth, from what the app knows by itself: its PHB price by
 * name, else (a magic item) the base price for its rarity. null when nobody can say.
 */
export function gearValue(line = {}) {
  if (!line.rarity) return listPrice(line.name);
  return RARITY_PRICES[line.rarity] ?? null;
}

/** What a merchant pays for something worth `value` copper at `rate` percent (rounded down; never below 1 cp for something worth anything). */
export function offerFor(value, rate) {
  if (value == null || rate == null) return null;
  if (!value || !rate) return 0;
  return Math.max(1, Math.floor((value * rate) / 100));
}
