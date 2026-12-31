/**
 * Flying from a character sheet (owner, 2026-11-28: "races that vary, and
 * items that give flying"): what can give a character a flying speed, and
 * the one the player has switched on (`sheet.flying`, a source's id, '' for
 * none). Checked against the books in the folder:
 *
 * - Races that always fly: aarakocra and fairy (Monsters of the Multiverse:
 *   a flying speed equal to the walking speed, not in medium or heavy armour),
 *   owlin (the same, from Strixhaven, not in the folder).
 * - Wings that come and go, switched on by the player when they use the
 *   feature: the aasimar's Heavenly Wings (Celestial Revelation, MotM and
 *   PHB 2024: walking speed, 1 minute), the 2024 dragonborn's Draconic Flight
 *   (level 5, walking speed, 10 minutes), the gem dragonborn's Gem Flight
 *   (Fizban's, level 5, walking speed and hover, 1 minute), and the winged
 *   tiefling (the Sword Coast guide's variant, 30 ft, instead of Infernal
 *   Legacy: not in the folder; a choice for any tiefling).
 * - Items (DMG 2014; the 2024 DMG's are the same): Winged Boots (attuned,
 *   the walking speed, 4 hours a day), Wings of Flying (attuned, 60 ft for
 *   an hour), Cloak of the Bat (attuned, 40 ft in dim light or darkness),
 *   Broom of Flying (50 ft, 30 ft carrying over 200 lb), Carpet of Flying
 *   (80, 60, 40 or 30 ft by its size; a number in its name wins).
 *   Boots of Levitation cast Levitate (straight up and down, 20 ft): no
 *   flying speed, so they aren't here.
 * - The Fly spell (60 ft, 10 minutes), for anyone it's cast on.
 *
 * Also what else gets a character off the ground, without magic that's switched on: how high they
 * jump (jumpHeight) and what lets them climb at no extra cost (climbsBy).
 *
 * Plain JS, used by the sheet (computeSheet) and the map (a token's flying speed, jump and climbing).
 */
import { racesOf } from './race-features.js';

/** Flying items: how to know one in the inventory, its speed ('walk': the walking speed), and what it needs to work. */
export const FLY_ITEMS = [
  { key: 'winged_boots', name: 'Winged Boots', match: /winged\s+boots|boots\s+of\s+(?:flight|flying)/i, speed: 'walk', attune: true, note: 'up to 4 hours a day' },
  { key: 'wings_of_flying', name: 'Wings of Flying', match: /wings\s+of\s+flying/i, speed: 60, attune: true, note: 'an hour, then not for 1d12 hours' },
  { key: 'cloak_of_the_bat', name: 'Cloak of the Bat', match: /cloak\s+of\s+the\s+bat/i, speed: 40, attune: true, note: 'only in dim light or darkness' },
  { key: 'broom_of_flying', name: 'Broom of Flying', match: /broom\s+of\s+flying/i, speed: 50, hover: true, note: '30 ft carrying over 200 lb' },
  { key: 'carpet_of_flying', name: 'Carpet of Flying', match: /carpet\s+of\s+flying/i, speed: 60, hover: true, note: '80, 60, 40 or 30 ft by its size' },
];

/** Races that always fly (but not in medium or heavy armour). */
const ALWAYS = ['aarakocra', 'fairy', 'owlin'];

/**
 * Everything that could give this sheet a flying speed:
 * [{ id, name, speed (feet), hover, always (on without being switched on), note }].
 * `walk`: the walking speed; `edition`: '2014' or '2024'; `level`: the character's level;
 * `armour`: the body armour worn ('light', 'medium', 'heavy' or null).
 */
export function flySources(sheet, { walk = 30, edition = '2014', level = 1, armour = null } = {}) {
  const out = [];
  const race = String(sheet?.race ?? '');
  const keys = racesOf(race);
  const has = (k) => keys.includes(k) || new RegExp(`\\b${k}`, 'i').test(race);
  const armoured = armour === 'medium' || armour === 'heavy';
  for (const k of ALWAYS) {
    if (!has(k)) continue;
    out.push({ id: `race_${k}`, name: `Wings (${k[0].toUpperCase()}${k.slice(1)})`, speed: armoured ? 0 : walk, hover: false, always: true, note: armoured ? "not in medium or heavy armour" : '' });
  }
  if (has('aasimar') && level >= 3) out.push({ id: 'heavenly_wings', name: 'Heavenly Wings (Celestial Revelation)', speed: walk, hover: false, always: false, note: '1 minute' });
  if (keys.includes('dragonborn') && edition === '2024' && level >= 5) out.push({ id: 'draconic_flight', name: 'Draconic Flight', speed: walk, hover: false, always: false, note: '10 minutes' });
  if (keys.includes('gem_dragonborn') && level >= 5) out.push({ id: 'gem_flight', name: 'Gem Flight', speed: walk, hover: true, always: false, note: '1 minute' });
  if (has('tiefling')) out.push({ id: 'winged_tiefling', name: 'Winged tiefling (bat wings)', speed: 30, hover: false, always: /\bwing/i.test(race), note: "the Sword Coast guide's variant, in place of Infernal Legacy" });
  for (const g of sheet?.inventory ?? []) {
    const item = FLY_ITEMS.find((f) => f.match.test(g.name ?? ''));
    if (!item || out.some((s) => s.id === item.key)) continue;
    // Worn, and attuned if it needs it (as the sheet's other magic items); a broom or carpet only needs to be had.
    const ridden = item.key === 'broom_of_flying' || item.key === 'carpet_of_flying';
    if (!ridden && !(g.equipped && (!g.attunement || g.attuned))) continue;
    // A carpet's speed from its name ("Carpet of Flying, 5 ft. x 7 ft., 40 ft."): the biggest number of feet (its size's are smaller).
    const feet = [...String(g.name).matchAll(/(\d+)\s*(?:ft|feet)/gi)].map((m) => Number(m[1])).filter((n) => n >= 20);
    const sized = item.key === 'carpet_of_flying' && feet.length ? Math.max(...feet) : null;
    out.push({ id: item.key, name: item.name, speed: item.speed === 'walk' ? walk : sized ?? item.speed, hover: !!item.hover, always: false, note: item.note });
  }
  out.push({ id: 'fly_spell', name: 'Fly (the spell)', speed: 60, hover: false, always: false, note: '10 minutes, concentration' });
  return out;
}

/**
 * How high someone jumps, in feet (both PHBs: 3 + the Strength modifier after a run-up, half that standing,
 * rounded down): { run, stand, from (feet of run-up) }. Everyone's is worked out this way, whatever their race;
 * a harengon's Rabbit Hop is a feature of its own (race-features.js).
 */
export function jumpHeight(modifier, { from = 10 } = {}) {
  const run = Math.max(0, 3 + (Number(modifier) || 0));
  return { run, stand: Math.floor(run / 2), from };
}

// "Athlete" among the feats, not the Champion's Remarkable Athlete.
const ATHLETE = /(?<!remarkable\s)\bathlete\b/i;
/** Has the character the Athlete feat? It halves a jump's run-up, and climbs at no extra cost. */
export const isAthlete = (sheet) => ATHLETE.test(`${sheet?.features ?? ''}\n${sheet?.additional_features ?? ''}`);

/** Worn (and attuned) to climb at no extra cost: DMG 2014 pp. 158, 172, 200; 2024 pp. 244, 265, 304. */
const CLIMB_ITEMS = /slippers\s+of\s+spider\s*climb|cloak\s+of\s+arachnida|gloves\s+of\s+swimming\s+and\s+climbing/i;

/**
 * What lets this character climb at no extra cost, always on, or '': a tabaxi's claws (MotM), a level 3
 * Thief's Second-Story Work (both PHBs), a level 6 ranger's Roving (2024, or Tasha's when it's among their
 * features), Athlete, or an item. `levelIn`, `subOf`: by class (computeSheet's).
 */
export function climbsBy(sheet, { edition = '2014', levelIn = () => 0, subOf = () => '' } = {}) {
  if (racesOf(String(sheet?.race ?? '')).includes('tabaxi')) return "Cat's Claws";
  if (subOf('rogue') === 'thief' && levelIn('rogue') >= 3) return 'Second-Story Work';
  if (levelIn('ranger') >= 6 && (edition === '2024' || /\broving\b/i.test(`${sheet?.features ?? ''}\n${sheet?.additional_features ?? ''}`))) return 'Roving';
  if (isAthlete(sheet)) return 'Athlete';
  return (sheet?.inventory ?? []).find((g) => CLIMB_ITEMS.test(g.name ?? '') && g.equipped && (!g.attunement || g.attuned))?.name ?? '';
}

/** The sheet's flying speed now: { speed (feet, null: none), hover, from (the source's name), sources (flySources) }. */
export function sheetFlight(sheet, opts) {
  const list = flySources(sheet, opts);
  const on = list.filter((s) => s.speed > 0 && (s.always || s.id === sheet?.flying));
  if (!on.length) return { speed: null, hover: false, from: '', sources: list };
  const best = on.reduce((a, b) => (b.speed > a.speed ? b : a));
  return { speed: best.speed, hover: on.some((s) => s.hover), from: best.name, sources: list };
}
