/**
 * Spells that don't just deal damage, cast from the map (owner, 2026-10-28: "I saw no way to cast spells
 * such as 'Entangle', that aren't an attack… how do such spells interact with the map? If they don't, then
 * they should. Look at how other softwares do this"; research: docs/notes/map-spells-research.md).
 * SPEC §6.6 "Spells that aren't attacks".
 *
 * Read from a spell's text: the conditions it gives (on a failed save, or to whoever it's cast on), how long
 * it lasts, whether its area is difficult terrain, how many creatures it can target. And the map's
 * **spells in play** (`spells` on the map): a lasting spell's record, linking its caster, its area and
 * the conditions it gave, so ending it (by hand, losing concentration, or its time running out in a
 * fight) takes all of that off again.
 */
import { CONDITIONS, PLAYER_KINDS, tokensInTemplate } from './map.js';

/** Conditions a spell can give (not exhaustion, which comes in levels, nor the caster's own concentrating). */
export const SPELL_CONDITIONS = CONDITIONS.filter((c) => c !== 'exhaustion' && c !== 'concentrating');

/**
 * The conditions a spell (or a stat block's action) gives, read from its text: "must succeed on a Strength
 * saving throw or be restrained" (Entangle), "or be paralyzed for the duration" (Hold Person), "falls prone",
 * "has the Restrained condition" (2024), "becomes invisible" (Invisibility). Not ones it can't give ("can't be
 * charmed") or only mentions ("a creature restrained by the plants").
 */
export function spellConditions(text) {
  const s = String(text ?? '').replace(/\s+/g, ' ');
  const out = [];
  for (const c of SPELL_CONDITIONS) {
    const word = c === 'prone' ? '(?:falls?|knocked|knocks? (?:it|the target|them)|is|be|lands?) prone' : null;
    const re = word
      ? new RegExp(`\\b${word}\\b`, 'i')
      : new RegExp(`(?<!(?:can't|cannot|can’t|not|immune to being|n't) )\\b(?:is|be|becomes?|becoming|falls?|are|has the|have the|gains? the|is also|be also)\\s+(?:\\w+\\s+){0,2}?${c}\\b`, 'i');
    if (re.test(s)) out.push(c);
  }
  // "be blinded or deafened" (the caster's choice): the first, the DM can change it.
  for (const m of s.matchAll(new RegExp(`\\b(${SPELL_CONDITIONS.join('|')}) or (${SPELL_CONDITIONS.join('|')})\\b`, 'gi'))) {
    const i = out.indexOf(m[2].toLowerCase());
    if (i >= 0 && out.includes(m[1].toLowerCase())) out.splice(i, 1);
  }
  // Falling asleep or unconscious knocks you prone too, but the spell's own words are what count.
  return out.slice(0, 4);
}

/**
 * How long a spell lasts, from its duration ("Concentration, up to 1 minute", "1 hour", "Instantaneous"):
 * { concentration, rounds: 10 for a minute, 0 for instantaneous, null for longer than a fight or
 * "until dispelled" }.
 */
export function spellLasting({ duration = '', concentration = false } = {}) {
  const d = String(duration ?? '');
  const conc = !!concentration || /concentration/i.test(d);
  if (/instantaneous/i.test(d)) return { concentration: conc, rounds: 0 };
  const n = (re) => Number(d.match(re)?.[1]);
  const words = { one: 1, two: 2, three: 3, ten: 10 };
  const num = (v) => Number(v) || words[String(v).toLowerCase()] || 1;
  const r = d.match(/(\d+|one|two|three|ten)\s*rounds?/i);
  if (r) return { concentration: conc, rounds: num(r[1]) };
  const m = d.match(/(\d+|one|two|three|ten)\s*minutes?/i);
  if (m) return { concentration: conc, rounds: num(m[1]) * 10 };
  const h = n(/(\d+)\s*hours?/i);
  if (h || /\bhour\b/i.test(d)) return { concentration: conc, rounds: (h || 1) * 600 };
  // Days, "until dispelled", "special", or nothing written: it outlasts any fight.
  return { concentration: conc, rounds: d.trim() || conc ? null : 0 };
}

/** The spell's area makes the ground difficult terrain (Entangle, Web, Spike Growth, Plant Growth, Grease). */
export const makesDifficult = (text) => /\b(?:is|are|becomes?|turns? [^.]{0,40}?into|count as|is considered)\s+difficult terrain\b|\bdifficult terrain (?:for|in|within)\b/i.test(String(text ?? ''));

const COUNT = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };

/**
 * How many creatures a spell without an area can target, cast at `slot`: "up to three creatures" (Bless) is
 * 3, plus "one additional creature for each slot level above 1st"; otherwise one. Self (the range): the
 * caster, so `self` is true.
 */
export function spellTargets(spell, slot = null) {
  const text = `${spell?.description ?? ''} ${spell?.higher_levels ?? ''}`;
  const self = /^\s*self\b/i.test(String(spell?.range ?? '')) && !/\(/.test(String(spell?.range ?? ''));
  const up = text.match(/\bup to (\w+) (?:willing )?(?:creatures|targets|humanoids|beasts|allies)/i);
  let n = up ? Number(up[1]) || COUNT[up[1].toLowerCase()] || 1 : 1;
  if (spell?.level >= 1 && slot > spell.level && /\b(?:one|an) additional (?:creature|target|humanoid|beast)\b/i.test(text)) n += slot - spell.level;
  return { max: Math.min(12, n), self };
}

/** Spells known to split into several darts, rays or beams, in case a looked-up text words it differently. */
const BEAM_SPELLS = {
  'magic missile': { word: 'dart', base: 3 },
  'scorching ray': { word: 'ray', base: 3 },
  'eldritch blast': { word: 'beam', base: 1, by_level: [[17, 4], [11, 3], [5, 2]] },
};

/**
 * A spell made of several darts, rays or beams that can go at one target or several (Magic Missile's darts,
 * Scorching Ray's rays, Eldritch Blast's beams), cast at `slot` by a caster of character level `level`:
 * { word: 'dart' | 'ray' | 'beam', count }, or null for an ordinary spell. Read from its text ("You create
 * three glowing darts… one creature or several", "one more dart for each slot level above 1st", "two beams
 * at 5th level, three beams at 11th level"), or the three spells above by name.
 */
export function spellBeams(spell, { slot = null, level = 1 } = {}) {
  const text = `${spell?.description ?? ''} ${spell?.higher_levels ?? ''}`;
  const known = BEAM_SPELLS[String(spell?.name ?? '').trim().toLowerCase()];
  const split = /one (?:creature|target) or several|same target or (?:at )?different|one target or (?:more|several)|different (?:creatures|targets)/i.test(text);
  const said = text.match(/\b(a|an|one|two|three|four|five|six|\d+) (?:\w+ ){0,2}?(dart|ray|beam)s?\b/i);
  if (!known && !(split && said)) return null;
  const word = known?.word ?? said[2].toLowerCase();
  let count = known?.base ?? (Number(said[1]) || COUNT[said[1].toLowerCase()] || 1);
  // A cantrip's beams by character level ("two beams at 5th level").
  const steps = known?.by_level ?? [...text.matchAll(new RegExp(`\\b(\\w+) ${word}s? at (\\d+)(?:st|nd|rd|th) level`, 'gi'))].map((m) => [Number(m[2]), Number(m[1]) || COUNT[m[1].toLowerCase()] || 1]);
  for (const [at, n] of [...steps].sort((a, b) => b[0] - a[0])) if (level >= at) { count = Math.max(count, n); break; }
  // One more for each slot level above the spell's own.
  if (spell?.level >= 1 && slot > spell.level && (known || new RegExp(`\\b(?:one|an) (?:more|additional) ${word}\\b`, 'i').test(text))) count += slot - spell.level;
  return { word, count: Math.min(12, count) };
}

/**
 * What a spell does that isn't damage, for the map: { conditions, lasting, difficult, targets }. `kind` is
 * the action's: conditions come on a failed save for a save spell, and straight away for a spell with no
 * roll (Invisibility, a 2024 spell that just says the target "has the Charmed condition").
 */
export function spellEffects(spell, slot = null) {
  return {
    conditions: spellConditions(spell?.description),
    lasting: spellLasting(spell),
    difficult: makesDifficult(spell?.description),
    targets: spellTargets(spell, slot),
    turns: spellTurns(spell?.description),
  };
}

const ABILITY_WORD = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const DAMAGE_WORDS = 'acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder';

/**
 * What a spell does on the turns of the creatures under it, read from its text:
 * - repeat: the save again on each of their turns, ending it for them on a success ("At the end of each of its
 *   turns, the target can make another Wisdom saving throw": Hold Person, Hideous Laughter, Blindness/Deafness):
 *   { at: 'start' | 'end', ability: 'wis' | '' (the spell's own save) } or null.
 * - ongoing: damage on each of their turns ("At the start of each of the target's turns … must succeed on a
 *   Wisdom saving throw or take 4d10 psychic damage": Phantasmal Killer), or once at the end of its next turn
 *   (Acid Arrow): { at, dice, type, save: an ability to avoid it ('' none), once } or null.
 */
export function spellTurns(text) {
  const s = String(text ?? '').replace(/\s+/g, ' ');
  const sentences = s.split(/(?<=\.)\s+/);
  let repeat = null;
  let ongoing = null;
  for (const [i, line] of sentences.entries()) {
    const at = line.match(/\b(start|end) of (?:each of )?(?:its|their|the target's|the target’s|that creature's|the creature's) (?:turns?|next turn)\b/i);
    const atTurn = at ? at[1].toLowerCase() : null;
    const save = line.match(/\b(strength|dexterity|constitution|intelligence|wisdom|charisma) saving throw/i);
    // The damage it does then: the sentence starts with the turn ("At the start of each of its turns … takes
    // 2d6"), or the damage comes right before it ("and 2d4 acid damage at the end of its next turn").
    const dice = `(\\d+d\\d+(?:\\s*\\+\\s*\\d+)?) (${DAMAGE_WORDS}) damage`;
    const dmg = line.match(new RegExp(`${dice} at the (?:start|end) of (?:each of )?(?:its|their|the target's|the target’s) (?:turns?|next turn)`, 'i'))
      ?? (/^\W*at the (?:start|end)\b/i.test(line) ? line.match(new RegExp(dice, 'i')) : null);
    if (!atTurn) continue;
    if (dmg && !ongoing) {
      ongoing = { at: atTurn, dice: dmg[1].replace(/\s+/g, ''), type: dmg[2].toLowerCase(), save: save && /\bor take\b/i.test(line) ? ABILITY_WORD[save[1].toLowerCase()] : '', once: /\bnext turn\b/i.test(at[0]) };
    } else if (save && !dmg && !repeat && (/\beach of\b/i.test(at[0]) || /\banother\b/i.test(line))
      // A save that ends it: "another", "can make", or a success that ends it in the next sentence (not Bestow Curse's lost action).
      && (/\b(?:another|can make)\b/i.test(line) || /\bsuccess[^.]*\bends?\b/i.test(sentences[i + 1] ?? ''))) {
      repeat = { at: atTurn, ability: ABILITY_WORD[save[1].toLowerCase()] ?? '' };
    }
  }
  return { repeat, ongoing };
}

// ---------- spells in play on a map ----------

/**
 * End a spell in play on a map (changed in place): its area goes (when it was the spell's), the conditions it
 * gave come off (unless another spell in play gives the same one to the same token), and its caster stops
 * concentrating when it was their concentration spell. Returns the ended record, or null.
 */
export function endMapSpell(m, id) {
  const sp = (m.spells ?? []).find((x) => x.id === id);
  if (!sp) return null;
  m.spells = m.spells.filter((x) => x.id !== id);
  if (sp.template) m.templates = (m.templates ?? []).filter((t) => !(t.id === sp.template && t.spell === sp.id));
  for (const a of sp.affected ?? []) {
    const token = m.tokens.find((t) => t.id === a.id);
    if (!token) continue;
    const still = new Set(m.spells.flatMap((x) => (x.affected ?? []).filter((y) => y.id === a.id).flatMap((y) => y.conditions)));
    token.conditions = token.conditions.filter((c) => !a.conditions.includes(c) || still.has(c));
  }
  if (sp.concentration) {
    const caster = m.tokens.find((t) => t.id === sp.caster);
    if (caster && !m.spells.some((x) => x.caster === sp.caster && x.concentration)) caster.conditions = caster.conditions.filter((c) => c !== 'concentrating');
  }
  return sp;
}

/**
 * One creature is free of a spell in play (a save made at the end of its turn): it leaves `affected`, the
 * conditions it gave come off (unless another spell gives the same), and a spell with no area and nobody left
 * under it ends. Returns the spell's name when it ended, else null.
 */
export function leaveMapSpell(m, id, tokenId) {
  const s = (m.spells ?? []).find((x) => x.id === id);
  if (!s) return null;
  const gone = s.affected.find((x) => x.id === tokenId);
  s.affected = s.affected.filter((x) => x.id !== tokenId);
  const t = m.tokens.find((x) => x.id === tokenId);
  const still = new Set(m.spells.flatMap((x) => x.affected.filter((y) => y.id === tokenId).flatMap((y) => y.conditions)));
  if (t && gone) t.conditions = t.conditions.filter((c) => !gone.conditions.includes(c) || still.has(c));
  return !s.affected.length && !s.template ? endMapSpell(m, s.id)?.name ?? null : null;
}

/** The caster's concentration ended (a failed save, a new concentration spell): end the spell(s) it held. */
export function endConcentration(m, casterId) {
  return (m.spells ?? []).filter((x) => x.caster === casterId && x.concentration).map((x) => endMapSpell(m, x.id)).filter(Boolean);
}

// ---------- auras and walking into an area ----------

const sideOf = (t) => (PLAYER_KINDS.includes(t?.kind) ? 'party' : t?.kind === 'enemy' ? 'enemy' : null);

/**
 * Who stands in each spell in play's area that has something to roll (a save or a DC: Spirit Guardians, Moonbeam,
 * Cloud of Daggers): Map(spell id → Set of token ids). Not its caster; an aura (its area follows the caster) not
 * the caster's own side either.
 */
export function spellAreaOccupants(m) {
  const out = new Map();
  for (const sp of m.spells ?? []) {
    if (!sp.template || !(sp.save || sp.dc != null)) continue;
    const area = (m.templates ?? []).find((t) => t.id === sp.template);
    if (!area) continue;
    const caster = m.tokens.find((t) => t.id === sp.caster);
    const ids = tokensInTemplate(m, area, m.tokens)
      .filter((t) => t.id !== sp.caster && !(area.follows && caster && sideOf(caster) && sideOf(t) === sideOf(caster)))
      .map((t) => t.id);
    out.set(sp.id, new Set(ids));
  }
  return out;
}

/**
 * After tokens moved (changed in place): auras go where their caster is now (a template's `follows`), and in a
 * fight, anyone now in a spell's area who wasn't before (`before`: spellAreaOccupants from before the move) is
 * noted on the spell as `entered`, so its caster or the DM can roll it for them. Returns [{ spell, name, tokens }]
 * of who came in.
 */
export function afterTokensMoved(m, before) {
  for (const tpl of m.templates ?? []) {
    if (!tpl.follows) continue;
    const t = m.tokens.find((x) => x.id === tpl.follows);
    if (t) Object.assign(tpl, { x: t.x, y: t.y });
  }
  if (!m.combat || !before) return [];
  const now = spellAreaOccupants(m);
  const came = [];
  for (const sp of m.spells ?? []) {
    const was = before.get(sp.id);
    const is = now.get(sp.id);
    if (!was || !is) continue;
    const fresh = [...is].filter((id) => !was.has(id));
    if (!fresh.length) continue;
    sp.entered = [...new Set([...(sp.entered ?? []), ...fresh])];
    came.push({ spell: sp.id, name: sp.name, tokens: fresh });
  }
  return came;
}

/**
 * A turn passed in a fight: spells whose time is up end. A spell cast in round R lasting N rounds ends at
 * the start of its caster's turn in round R + N (or as that round starts, when the caster isn't in the
 * order). Returns the ended ones.
 */
export function expireMapSpells(m) {
  const c = m.combat;
  if (!c) return [];
  const inOrder = new Set(c.entries.map((e) => e.id));
  const due = (m.spells ?? []).filter((sp) => sp.ends && (c.round > sp.ends.round || (c.round === sp.ends.round && (!inOrder.has(sp.ends.turn) || c.turn === sp.ends.turn))));
  return due.map((sp) => endMapSpell(m, sp.id)).filter(Boolean);
}

/**
 * Spells in play as one viewer may see them. The DM: all. A player: ones they cast, or whose caster or an
 * affected token they can see, or whose area they get; the caster is "someone you can't see" when they
 * can't; only the affected tokens they can see; the save DC only on their own.
 */
export function mapSpellsFor(list, { dm, visible, own, templates }) {
  if (dm) return list ?? [];
  const areas = new Set((templates ?? []).map((t) => t.id));
  const out = [];
  for (const sp of list ?? []) {
    const mine = own.has(sp.caster);
    const seesCaster = mine || visible.has(sp.caster);
    // The DM's own effect from no token (a trap): its name is all there is to see.
    const free = sp.caster == null && sp.action === 'custom';
    const affected = (sp.affected ?? []).filter((a) => visible.has(a.id) || own.has(a.id));
    if (!seesCaster && !affected.length && !areas.has(sp.template)) continue;
    const { custom, ...rest } = sp;
    out.push({
      ...rest,
      caster: seesCaster ? sp.caster : null,
      caster_name: seesCaster || free ? sp.caster_name : 'Someone you can’t see',
      dc: mine ? sp.dc : null,
      affected,
      template: areas.has(sp.template) ? sp.template : null,
      ...(sp.entered && { entered: sp.entered.filter((x) => visible.has(x) || own.has(x)) }),
    });
  }
  return out;
}
