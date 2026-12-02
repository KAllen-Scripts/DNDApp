/**
 * Attacks and area spells from the map (owner, 2026-10-21; SPEC §6.6 "Attacks from the map"). A player picks
 * one of their tokens' actions (the character sheet's attacks and spells, or a companion's stat block) and a
 * target they can see, or places the spell's template; the DM does the same for any token. The server rolls
 * to hit against AC, the saves, the damage (doubled dice on a critical hit), applies resistances and the hit
 * points, keeps a card in the map's attack log (`attacks`, filtered per viewer by maps.view), and lets the
 * DM apply waiting damage or undo an attack.
 */
import { z } from 'zod';
import { ROLL_MODES, parseRoll, rollDice } from '@dndapp/shared/dice.js';
import { PLAYER_KINDS, fallDamage, ownToken, snapToken, squarePx, tokensInTemplate } from '@dndapp/shared/map.js';
import { MANOEUVRES, creatureGrapple, pushedTo, resolveManoeuvre, sheetGrapple } from '@dndapp/shared/manoeuvres.js';
import { computeSheet } from '@dndapp/shared/sheet.js';
import { conditionsAtHp, damageCharacter } from '@dndapp/shared/dying.js';
import { spendForAttack } from '@dndapp/shared/attack-extras.js';
import { COVER, COVER_LEVELS, coverFrom } from '@dndapp/shared/cover.js';
import { ammoFor, refundAmmo, spendAmmo, unbundle } from '@dndapp/shared/gear.js';
import { activeForm, formHasHp, setFormHp } from '@dndapp/shared/wild-shape.js';
import {
  AREA_SHAPES, CUSTOM_KINDS, attackRiders, attackSituation, castLevels, concentrationDc, creatureActions, creatureDefenses, creatureSpellList,
  creatureSpells, customAction, refundSlot, resolveAttack, rollToEnd, sheetActions, sheetDefenses, slotsLeft, spendSlot, tokenGap,
} from '@dndapp/shared/attacks.js';
import { ABILITY_NAMES } from '@dndapp/shared/sheet.js';
import { SPELL_CONDITIONS, endConcentration, endMapSpell } from '@dndapp/shared/spell-effects.js';
import { buffRoll, buffedAc } from '@dndapp/shared/buffs.js';
import { mapBuffs } from '../maps/buffs.js';
import { baseName, monsterFeatures, refundUses, spendUses, useCheck, useKey, usesLeft } from '@dndapp/shared/monster-actions.js';
import { TIMED_PRESETS, addTimed, untilLeft } from '@dndapp/shared/turn-effects.js';
import { AuthError } from '../auth.js';
import { BadRequestError, NotFoundError } from '../store.js';
import { newTokenId } from '../maps/store.js';
import { ROLL_VISIBILITY } from '../table/rolls.js';
import { markOnce, onceUsed } from '@dndapp/shared/attack-riders.js';
import { perceives } from '@dndapp/shared/senses.js';
import { flanking, mapFacts, spellFacts, tokenFacts } from '../modules/facts.js';

/**
 * Invisible on either side of an attack (senses.js): `perceived` when the attacker perceives an invisible target
 * (no disadvantage for it), `sees_attacker` when the target perceives an invisible attacker (no advantage for it).
 */
const seeing = (map, attacker, target, gap) => ({
  perceived: (target.conditions ?? []).includes('invisible') && perceives(map, attacker, target, gap).sees,
  sees_attacker: (attacker.conditions ?? []).includes('invisible') && perceives(map, target, attacker, gap).sees,
});

/** Which side a token is on, for "an ally within 5 ft" (Sneak Attack): the party, the enemies, or nobody's. */
const side = (t) => (PLAYER_KINDS.includes(t.kind) ? 'party' : t.kind === 'enemy' ? 'enemy' : null);
const OUT_OF_IT = ['incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious'];

/** What an action is, for the page's picker and the card: no stat block text, nothing the viewer shouldn't have. */
const actionView = (x) => ({
  id: x.id, name: x.name, source: x.source, kind: x.kind, bonus: x.bonus, dc: x.dc, save: x.save,
  damage: x.damage.map((p) => `${p.dice}${p.type ? ` ${p.type}` : ''}`).join(' + '),
  damage2: x.damage2 ? x.damage2.map((p) => `${p.dice}${p.type ? ` ${p.type}` : ''}`).join(' + ') : null,
  area: x.area, half: x.half, ranged: !!x.ranged, level: x.level, slot: x.slot ?? null, upcast: !!x.upcast, prepared: !!x.prepared,
  // What a spell does besides damage: the conditions it gives, how long it lasts, difficult terrain, how many it targets.
  conditions: x.conditions ?? [], lasting: x.lasting ?? null, difficult: !!x.difficult, targets_max: x.targets_max ?? null, self: !!x.self, duration: x.duration ?? '',
  // An aura (Spirit Guardians): its area goes on the caster and follows them.
  ...(x.aura && { aura: true }),
  // A stat block's spell: how often it can cast it ("1/day each", "3rd level (3 slots)").
  ...(x.uses && { uses: x.uses }),
  // Monster turns: Recharge 5-6, N/Day, a legendary option's cost (monster-actions.js).
  ...(x.recharge && { recharge: x.recharge }),
  ...(x.per_day && { per_day: x.per_day }),
  ...(x.section === 'legendary' && { legendary_cost: x.legendary_cost ?? 1 }),
  // Darts, rays or beams to share out (Magic Missile's 3); what it takes on the turn; whether it shoots ammunition.
  beams: x.beams ?? null, takes: x.takes ?? 'action', ammo: !!x.ammo,
});

/** What a cover level does, for the picker and the card. */
const coverOf = (level) => ({ level, bonus: COVER[level].bonus, reason: 'picked' });

/**
 * Each target with its cover ({ ...token, cover }): from the attacker's space, or an area spell's point of
 * origin (a template's x, y), worked out from the walls and creatures in between (shared/cover.js), unless
 * the attacker picked one (`chosen`: the table's call). Nobody has cover from themselves.
 */
const withCover = (map, from, list, chosen) => list.map((t) => ({
  ...t,
  cover: !from || from.id === t.id ? null : chosen ? coverOf(chosen) : coverFrom(map, from, t),
}));

/**
 * The DM's own attack, spell or effect (customAction in shared/attacks.js): what the custom form sends. `from`
 * names where it comes from when no token does it ("Pit trap"; default "The DM").
 */
const CUSTOM = z.object({
  name: z.string().trim().min(1).max(80),
  from: z.string().trim().max(60).default(''),
  kind: z.enum(CUSTOM_KINDS),
  bonus: z.number().int().min(-10).max(30).default(0),
  dc: z.number().int().min(1).max(40).default(10),
  save: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('dex'),
  damage: z.string().max(100).default(''),
  half: z.boolean().default(false),
  conditions: z.array(z.enum(SPELL_CONDITIONS)).max(6).default([]),
  magical: z.boolean().default(true),
  ranged: z.boolean().default(false),
  area: z.object({ shape: z.enum(AREA_SHAPES), size: z.number().min(1).max(1000), width: z.number().min(1).max(100).optional() }).nullable().default(null),
  lasts: z.boolean().default(false),
  rounds: z.number().int().min(0).max(14400).default(0),
  concentration: z.boolean().default(false),
  difficult: z.boolean().default(false),
});

export function registerAttacks(app, r) {
  const { access, editions, maps, modules, rolls, sheets, spells, store, viewableMap } = r;
  const random = r.random;

  /**
   * The dice of an attack, a spell, a fall or a grapple go in the campaign's roll log too (the gaps list,
   * 2026-11-30), as whoever made it, shared as their tray's "Who sees my rolls" says (`visibility` in the
   * body, else everyone). A hidden attacker's, or on a map not every player is shown, go only to the DM (and
   * whoever rolled). Rolls for someone else's token are named for it ("Goblin 2: Scimitar vs Thorin: to hit").
   * Returns `out` unchanged.
   */
  const toRollLog = (request, a, map, actor, out) => {
    const list = (out?.rolls ?? []).filter((x) => x?.result?.terms);
    if (!rolls || !list.length) return out;
    const asked = ROLL_VISIBILITY.includes(request.body?.visibility) ? request.body.visibility : 'party';
    const unseen = !map.shown || (map.shown_to && map.shown_to.length) || actor?.hidden || actor?.hidden_from?.length;
    const visibility = unseen && asked === 'party' ? 'dm' : asked;
    const who = actor && actor.kind !== 'pc' ? `${actor.name}: ` : '';
    for (const x of list) rolls.record(a.cid, a.userId, { label: `${who}${x.label ?? ''}`, result: x.result, visibility });
    return out;
  };

  const attackSettings = (cid) => store.getSettings(cid).attacks;
  const mustBeOn = (cid) => {
    if (!attackSettings(cid).on) throw new BadRequestError('Attacks from the map are switched off in Campaign settings.');
  };

  /** A player character's saved sheet, worked out; null without one. */
  const sheetOf = (cid, token, edition = null) => {
    if (token.kind !== 'pc' || token.user_id == null) return null;
    const { sheet, version } = sheets.get(cid, token.user_id);
    const settings = store.getSettings(cid);
    return version ? { sheet, calc: computeSheet(sheet, { ...settings, edition: edition ?? settings.edition }), version } : null;
  };

  /**
   * A stat block's spells, looked up by name like the sheet's (the SRD, then the group's books, then the AI's
   * memory; each found one is remembered by the lookup, a name not found here until the server restarts).
   */
  const missing = new Set();
  const knownSpells = async (cid, list) => {
    const known = new Map();
    for (const name of new Set((list?.spells ?? []).map((x) => x.name.toLowerCase()))) {
      if (missing.has(name) || !spells) continue;
      const sp = await spells.lookup(name, { campaignId: cid }).catch(() => null);
      if (sp) known.set(name, sp);
      else missing.add(name);
    }
    return known;
  };

  /** The token's actions: a character's from their sheet, anyone else's from its stat block (its attacks, then its spells). */
  const actionsOf = async (cid, token, slots = {}, edition = '2014') => {
    if (token.kind === 'pc') {
      const s = sheetOf(cid, token, edition);
      if (!s) throw new BadRequestError(`${token.name} has no saved character sheet to attack from.`);
      return { list: sheetActions(s.sheet, s.calc, { slots, edition }), sheet: s };
    }
    const list = creatureSpellList(token.stats?.text);
    return { list: [...creatureActions(token.stats?.text), ...creatureSpells(list, await knownSpells(cid, list), { slots })], sheet: null };
  };

  /** The token picked to act with: one this viewer controls (the DM: any). */
  const actorOf = (request, a, map, view, id) => {
    const dm = a.role === 'dm';
    const token = (dm ? map.tokens : view.tokens).find((t) => t.id === id);
    if (!token) throw new NotFoundError('No such token');
    if (!dm && !ownToken(token, a.userId)) throw new AuthError('You can only attack with your own character or companions.', 403);
    return token;
  };

  /** What spells in play and auras do to a token on this map (maps/buffs.js). */
  const buffsOf = (cid, map, token, edition) => mapBuffs({ sheets, store }, cid, map, token, edition);

  /**
   * How a target defends: AC, saves, resistances (and the sheet's reasons for disadvantage on a save). With the map:
   * what spells in play and auras do too (Shield of Faith's AC, Bless on its saves, Faerie Fire), and `once`: the
   * spells a save uses up (2014 Resistance).
   */
  const defensesOf = (cid, token, edition, map = null) => {
    const s = sheetOf(cid, token);
    const d = s ? (({ disadvantage, ...rest }) => ({ ...rest, disadvantage, sheetSave: disadvantage }))(sheetDefenses(s.sheet, s.calc, edition)) : creatureDefenses(token.stats);
    if (!map) return d;
    const b = buffsOf(cid, map, token, edition);
    if (!b.list.length) return d;
    const ac = buffedAc(d.ac, b);
    return {
      ...d,
      ac,
      ...(ac !== d.ac && { acNote: `AC ${ac} with ${b.list.filter((x) => /AC/.test(x.text)).map((x) => x.name).join(', ')}` }),
      attacked: b.attacked,
      saveBuff: (ability) => buffRoll(b, 'save', ability),
      once: b.once.save,
    };
  };

  /**
   * Who an area catches: everyone in it, but not its caster in a cone or line from them. An aura that harms
   * (Spirit Guardians: a save or damage) catches only creatures not on its caster's side, and never the caster.
   */
  const inArea = (map, template, caster, action) => tokensInTemplate(map, template, map.tokens).filter((t) => {
    if (t.id === caster?.id) return !['cone', 'line'].includes(template.shape) && !(action.aura && action.kind !== 'effect');
    if (action.aura && caster && ['save', 'auto', 'attack'].includes(action.kind) && side(caster) && side(t) === side(caster)) return false;
    return true;
  });

  /** Someone on the same side within 5 ft of the target (not the attacker, not knocked out). */
  const allyNear = (map, attacker, target) =>
    map.tokens.some((t) => t.id !== attacker.id && t.id !== target.id && side(t) && side(t) === side(attacker) && !t.conditions.some((c) => OUT_OF_IT.includes(c)) && tokenGap(map, t, target) <= 5);

  /**
   * What a token can do, for the attack picker: GET ?target=<token> adds, per
   * action, what the conditions do to it ({ mode, reasons }) and how far away
   * the target is. { attacker, target, gap, actions, riders: { action id:
   * [{ id, name, note, dice, checked, options?, picked? }] }, slots }. options: Divine Smite's slots
   * ([{ value, label, dice }]), the player's pick sent back as rider_options.
   */
  app.get('/campaigns/:cid/maps/:mid/tokens/:tid/actions', async (request) => {
    const a = access(request);
    mustBeOn(a.cid);
    const { map, view } = viewableMap(request);
    const token = actorOf(request, a, map, view, request.params.tid);
    const edition = await editions.of(a.cid);
    const { list, sheet } = await actionsOf(a.cid, token, {}, edition);
    // A creature's turn (monster-actions.js): its Multiattack, legendary actions and what it has left.
    const features = sheet ? null : monsterFeatures(token.stats?.text, list);
    const tid = typeof request.query?.target === 'string' ? request.query.target : '';
    const seen = tid ? (a.role === 'dm' ? map.tokens : view.tokens).find((t) => t.id === tid) : null;
    const target = seen ? map.tokens.find((t) => t.id === seen.id) : null;
    const gap = target ? tokenGap(map, token, target) : null;
    const sensed = target ? seeing(map, token, target, gap) : {};
    const riders = {};
    const actions = list.map((x) => {
      const sit = target && x.kind === 'attack' ? attackSituation({ attacker: token, target: { ...target, ...sensed }, ranged: x.ranged, gap, more: buffsOf(a.cid, map, target, edition).attacked }) : null;
      if (sheet) {
        const near = target ? allyNear(map, token, target) : false;
        const rs = attackRiders(sheet.sheet, sheet.calc.values, x, { edition });
        // Once a turn: one already landed this turn is offered unticked, and said so.
        const spent = onceUsed(map.combat, token.id);
        if (rs.length) riders[x.id] = rs.map((rd) => ({ id: rd.id, name: rd.name, note: rd.note, dice: rd.dice, ...(rd.hit && { hit: rd.hit }), checked: !(rd.once && spent.includes(rd.id)) && rd.suggest(sit?.mode ?? 'normal', near), ...(rd.once && spent.includes(rd.id) && { used: true }), ...(rd.options && { options: rd.options, picked: rd.picked }) }));
      }
      // A creature's Recharge ability not back yet, a use a day or a slot used up: why it can't now.
      const blocked = !sheet ? useCheck(x, token.spent, features).why : '';
      return { ...actionView(x), ...(sit && { situation: { mode: sit.mode, reasons: sit.reasons } }), ...(blocked && { blocked }) };
    });
    // Ammunition each weapon would shoot, and how many are left ({ action id: { name, left } }).
    const ammo = {};
    for (const x of list) {
      if (!x.ammo || !sheet) continue;
      const g = sheet.sheet.inventory.find((y) => y.id === x.gear);
      const line = g && ammoFor(g, sheet.sheet.inventory);
      // "Arrows (20)" ×1 counts as twenty.
      ammo[x.id] = line ? { name: unbundle(line).name, left: unbundle(line).qty } : null;
    }
    return {
      attacker: { id: token.id, name: token.name },
      target: target && { id: target.id, name: target.name },
      // The cover the target has from the attacker, worked out from the walls and creatures between them.
      cover: target && target.id !== token.id ? coverFrom(map, token, target) : null,
      ammo,
      gap,
      unit: map.scale?.unit ?? 'ft',
      actions,
      riders,
      slots: sheet ? slotsLeft(sheet.sheet, sheet.calc) : null,
      monster: features && {
        multiattack: features.multiattack,
        legendary: features.legendary,
        lair: features.lair,
        left: usesLeft(token.spent, features, list),
      },
    };
  });

  /**
   * Change hit points for an attack, now. A character with a saved sheet: the sheet (temporary hit points
   * first; a 2014 Wild Shape form's own hit points while in one), saved afterwards (`later`). Anyone else: the
   * token's hit points (to 0 at the lowest; up to the maximum when healed). Returns { change, before, after, note }:
   * change is what to take back on Undo.
   */
  const applyHp = (cid, m, token, amount, { heal = false, crit = false, later, reason, by }) => {
    const s = sheetOf(cid, token);
    if (s) {
      // The attacker's own sheet may already be changing in this attack (a spell slot): build on that.
      const sheet = structuredClone(later.findLast((l) => l.user_id === token.user_id)?.sheet ?? s.sheet);
      const max = s.calc.values.hp_max == null ? null : Number(s.calc.values.hp_max) || null;
      if (formHasHp(sheet)) {
        const form = activeForm(sheet);
        const now = sheet.wild_shape.active.hp;
        const res = setFormHp(sheet, heal ? Math.min(form.hp_max, now + amount) : now - amount, max);
        later.push({ user_id: token.user_id, sheet: res.sheet, reason: `${reason}${res.reverted ? `: ${form.name} (Wild Shape) dropped to 0 and changed back${res.carried ? `, ${res.carried} damage carried over` : ''}` : ''}`, by });
        return { change: null, before: { current: now }, after: { current: res.reverted ? res.sheet.hp.current : res.sheet.wild_shape.active.hp }, note: res.reverted ? `dropped out of ${form.name}` : `${form.name} (Wild Shape)` };
      }
      const current = sheet.hp.current ?? max ?? 0;
      const temp = sheet.hp.temp ?? 0;
      const savesBefore = { successes: sheet.death_saves?.successes ?? 0, failures: sheet.death_saves?.failures ?? 0 };
      let next = current;
      let nextTemp = temp;
      let note = '';
      if (heal) {
        next = Math.min(max ?? Infinity, Math.max(0, current) + amount);
        if (next > 0) sheet.death_saves = { successes: 0, failures: 0 };
      } else {
        // The dying rules (shared/dying.js): failed death saves at 0 (a critical hit, two), massive damage.
        const d = damageCharacter({ current, temp, max, death_saves: sheet.death_saves }, amount, { crit, rules: store.getSettings(cid).dying });
        next = d.current;
        nextTemp = d.temp;
        sheet.death_saves = d.death_saves;
        note = d.massive ? 'dead (massive damage)' : d.dead ? 'dead (three failed death saves)' : d.failed ? `${d.failed} failed death save${d.failed === 2 ? 's' : ''}` : d.down ? 'down' : '';
      }
      sheet.hp = { ...sheet.hp, current: next, temp: nextTemp };
      later.push({ user_id: token.user_id, sheet, reason, by });
      return { change: { hp: next - current, temp: nextTemp - temp, sheet: true, saves: savesBefore }, before: { current, temp, max }, after: { current: next, temp: nextTemp, max }, note };
    }
    const t = m.tokens.find((x) => x.id === token.id);
    if (!t?.hp || (t.hp.current == null && t.hp.max == null)) return { change: null, before: null, after: null, note: 'no hit points on its token' };
    const current = t.hp.current ?? t.hp.max;
    const next = heal ? Math.min(t.hp.max ?? Infinity, Math.max(0, current) + amount) : Math.max(0, current - amount);
    t.hp = { ...t.hp, current: next };
    return { change: { hp: next - current }, before: { current, max: t.hp.max }, after: { current: next, max: t.hp.max }, note: !heal && next === 0 && current > 0 ? 'down' : '' };
  };

  /** Take an attack's hit points back (Undo): what it took off goes back on (or what it healed comes off). */
  const undoHp = (cid, m, target, later, by) => {
    const c = target.change;
    if (!c) return false;
    const token = m.tokens.find((x) => x.id === target.id);
    if (c.sheet) {
      if (!token || token.user_id == null) return false;
      const got = sheets.get(cid, token.user_id);
      if (!got.version) return false;
      const sheet = later.findLast((l) => l.user_id === token.user_id)?.sheet ?? got.sheet;
      const max = computeSheet(sheet, store.getSettings(cid)).values.hp_max;
      const current = sheet.hp.current ?? max ?? 0;
      later.push({ user_id: token.user_id, sheet: { ...sheet, ...(c.saves && { death_saves: c.saves }), hp: { ...sheet.hp, current: Math.min(max ?? Infinity, current - c.hp), temp: Math.max(0, (sheet.hp.temp ?? 0) - (c.temp ?? 0)) } }, reason: 'an attack on the map was undone (by the DM)', by });
      return true;
    }
    if (!token?.hp) return false;
    token.hp = { ...token.hp, current: Math.min(token.hp.max ?? Infinity, (token.hp.current ?? token.hp.max ?? 0) - c.hp) };
    return true;
  };

  /**
   * Save the sheets an attack changed: each once, with every reason. Their conditions are the sheet's as it
   * is now: the map's change (a spell's restrained, the caster's concentration) went on it already.
   */
  const saveSheets = (cid, later) => {
    for (const uid of new Set(later.map((l) => l.user_id))) {
      const mine = later.filter((l) => l.user_id === uid);
      const { sheet: now } = sheets.get(cid, uid);
      const { exhaustion } = now;
      const last = mine.at(-1).sheet;
      // Dropping to 0 puts on unconscious and prone (and ends concentration); back above 0 takes unconscious off.
      const on = store.getSettings(cid).dying.on;
      const before = now.hp.current;
      const after = last.hp.current;
      const conditions = conditionsAtHp(now.conditions, before, after, on);
      const concentration = on && before != null && before > 0 && after != null && after <= 0 ? '' : now.concentration;
      sheets.save(cid, uid, { ...last, conditions, exhaustion, concentration }, { by: mine[0].by, reason: mine.map((l) => l.reason).join('; ') });
    }
  };

  /** A creature that's concentrating and took damage rolls its Constitution save (characters are told the DC). */
  const concentration = (m, token, defenses, damage, isPc) => {
    if (damage <= 0 || !token.conditions.includes('concentrating')) return null;
    const dc = concentrationDc(damage);
    if (isPc) return { dc, rolled: null };
    const bonus = defenses.saves?.con ?? 0;
    const d20 = random(20);
    const kept = d20 + bonus >= dc;
    let ended = [];
    if (!kept) {
      const t = m.tokens.find((x) => x.id === token.id);
      if (t) t.conditions = t.conditions.filter((c) => c !== 'concentrating');
      // Its spell ends: the area goes, whoever it held is free.
      ended = endConcentration(m, token.id).map((x) => x.name);
    }
    return { dc, rolled: d20 + bonus, kept, ...(ended.length && { ended }) };
  };

  /** A creature's facts for modules: its token, sheet and AC (shared/modules.js FACTS). */
  const creatureFacts = (cid, map, token, ac = null) => (token?.id ? tokenFacts(map, token, { sheetOf: (tok) => sheetOf(cid, tok), ac }) : token ? { key: null, user_id: null, name: token.name, kind: 'dm', side: null, is_pc: false, hp: null, hp_max: null, hp_ratio: null, bloodied: false, down: false, conditions: [], ac: null, level: null } : null);
  const attackFacts = (map, action, attacker, target, mode) => ({
    name: action.name, kind: action.kind, melee: action.kind === 'attack' && !action.ranged, ranged: !!action.ranged, spell: action.source === 'spell',
    source: action.source ?? '', mode, crit_on: action.crit_on ?? 20,
    gap: attacker?.id && target ? tokenGap(map, attacker, target) : null,
    ...(attacker?.id && target ? flanking(map, attacker, target) : { flanking: false, ally_near: false }),
  });

  /**
   * attack.before: the enabled modules' say on an attack, before it's rolled (with its first target). Returns
   * { action (with a bonus or critical range added), mode (with advantage or disadvantage), riders (extra damage),
   * notes (for the card) }. A module's cancel stops it with its reason.
   */
  const modulesBefore = ({ a, map, from, attacker, picked, targets, body }) => {
    const out = { action: picked, mode: body.mode, riders: [], notes: [] };
    if (!modules) return out;
    const target = targets[0] ?? null;
    const facts = { attacker: creatureFacts(a.cid, map, attacker ?? from), target: creatureFacts(a.cid, map, target), attack: attackFacts(map, picked, attacker, target, body.mode), map: mapFacts(map) };
    const res = modules.emit(a.cid, 'attack.before', facts, { by: a.userId });
    let adv = 0;
    let dis = 0;
    for (const x of res.actions) {
      const why = x.reason || x.name;
      if (x.kind === 'cancel') throw new BadRequestError(`${x.name}: ${x.reason || 'not allowed'}.`);
      if (x.kind === 'advantage') { adv++; out.notes.push(`${why}: advantage`); }
      if (x.kind === 'disadvantage') { dis++; out.notes.push(`${why}: disadvantage`); }
      if (x.kind === 'add_to_hit' && picked.kind === 'attack') {
        out.action = { ...out.action, bonus: (out.action.bonus ?? 0) + x.amount };
        out.notes.push(`${why}: ${x.amount >= 0 ? '+' : ''}${x.amount} to hit`);
      }
      if (x.kind === 'add_damage') out.riders.push({ id: `module_${x.module}`, name: why, note: '', dice: x.dice, type: x.type || '', hit: 0 });
      if (x.kind === 'crit_on' && picked.kind === 'attack') {
        out.action = { ...out.action, crit_on: Math.min(out.action.crit_on ?? 20, x.at) };
        out.notes.push(`${x.name}: a critical hit on ${x.at} or more`);
      }
    }
    for (const n of res.notes) if (n.to === 'table' || n.to == null) out.notes.push(`${n.name}: ${n.text}`);
    // Advantage and disadvantage from modules join the roller's own: one of each cancels out (5e's rule).
    const chosen = body.mode === 'advantage' ? 1 : body.mode === 'disadvantage' ? -1 : 0;
    const sum = (adv ? 1 : 0) - (dis ? 1 : 0);
    if (sum && chosen !== sum) out.mode = chosen ? 'normal' : sum > 0 ? 'advantage' : 'disadvantage';
    return out;
  };

  /** Do what modules said to a creature on the map: a condition, hit points. */
  const doModuleActions = ({ a, m, actions, fx, later }) => {
    const notes = [];
    for (const x of actions) {
      const who = fx[x.who];
      const token = who?.token_id ? m.tokens.find((tk) => tk.id === who.token_id) : null;
      if (!token) continue;
      if (x.kind === 'add_condition' && !token.conditions.includes(x.condition)) {
        token.conditions = [...token.conditions, x.condition];
        notes.push(`${x.name}: ${token.name} is ${x.condition}`);
      } else if (x.kind === 'remove_condition' && token.conditions.includes(x.condition)) {
        token.conditions = token.conditions.filter((c) => c !== x.condition);
        notes.push(`${x.name}: ${token.name} is no longer ${x.condition}`);
      } else if (x.kind === 'change_hp') {
        const amount = typeof x.amount === 'number' ? x.amount : rollTotal(x.amount);
        if (amount > 0) {
          applyHp(a.cid, m, token, amount, { heal: x.heal, later, reason: `${x.heal ? 'healed' : 'took'} ${amount} from ${x.name} (a campaign module)`, by: a.userId });
          notes.push(`${x.name}: ${token.name} ${x.heal ? 'heals' : 'takes'} ${amount}`);
        }
      }
    }
    return notes;
  };
  const rollTotal = (dice) => rollDice(parseRoll(String(dice)), { mode: 'normal', random }).total;

  /** attack.after for one target, then creature.down when it dropped to 0; their changes go on the card's notes. */
  const modulesAfter = ({ a, m, from, attacker, action, token, res, t, down, later }) => {
    if (!modules) return;
    const atk = attacker ? m.tokens.find((x) => x.id === attacker.id) ?? attacker : from;
    const fx = {
      attacker: creatureFacts(a.cid, m, atk), target: creatureFacts(a.cid, m, token),
      attack: attackFacts(m, action, attacker, token, res.attack?.mode ?? 'normal'),
      result: { hit: res.hit === true, miss: res.hit === false, critical: !!res.crit, natural: res.attack?.natural ?? null, total: res.attack?.total ?? res.save?.total ?? null, saved: res.save?.success ?? null, damage: t.status === 'applied' && !res.heal ? res.amount : 0, down },
      map: mapFacts(m),
    };
    const after = modules.emit(a.cid, 'attack.after', fx, { by: a.userId });
    t.notes = [...t.notes, ...after.notes.filter((n) => n.to === 'table' || n.to == null).map((n) => `${n.name}: ${n.text}`), ...doModuleActions({ a, m, actions: after.actions, fx, later })];
    if (down) {
      const dfx = { creature: creatureFacts(a.cid, m, token), map: mapFacts(m) };
      const d = modules.emit(a.cid, 'creature.down', dfx, { by: a.userId });
      t.notes = [...t.notes, ...d.notes.filter((n) => n.to === 'table' || n.to == null).map((n) => `${n.name}: ${n.text}`), ...doModuleActions({ a, m, actions: d.actions, fx: dfx, later })];
    }
  };

  const ATTACK = z.object({
    // The DM's own (custom) may have no attacker: a trap, the room, the DM.
    attacker: z.string().max(20).optional(),
    action: z.string().max(80).default(''),
    custom: CUSTOM.optional(),
    target: z.string().max(20).optional(),
    targets: z.array(z.string().max(20)).min(1).max(12).optional(),
    template: z.string().max(20).optional(),
    mode: z.enum(ROLL_MODES).default('normal'),
    slot: z.number().int().min(1).max(9).optional(),
    use_slot: z.boolean().default(true),
    riders: z.array(z.string().max(40)).max(10).default([]),
    // A rider's choice: { divine_smite: 3 } (the slot level, or 'free' for 2024 Paladin's Smite).
    rider_options: z.record(z.string().max(40), z.union([z.number().int().min(1).max(9), z.literal('free')])).default({}),
    two_hands: z.boolean().default(false),
    // Monster turns: the whole Multiattack at one target; a legendary option (its index in the stat block's list).
    multiattack: z.boolean().default(false),
    legendary: z.number().int().min(0).max(7).optional(),
    // The target's cover, when the attacker (or the DM) picks it; otherwise it's worked out (shared/cover.js).
    cover: z.enum(COVER_LEVELS).optional(),
    // Shoot an arrow (or bolt…) from the Inventory: untick for a free shot (picked up, found, the DM says so).
    use_ammo: z.boolean().default(true),
    // Darts, rays or beams (Magic Missile): one target id per dart, the same one as often as wanted.
    beams: z.array(z.string().max(20)).min(1).max(12).optional(),
  });

  /**
   * Work out an action and put it on the map: spend the slot (and what riders use), roll, change hit points,
   * put conditions on, keep the card in the attack log and, for a lasting spell, put it in play (`spells`:
   * its area, who's under it, the caster's concentration). `again`: a spell in play rolled again for whoever
   * is in its area now (no slot; new ones join it). Returns { map, attack, rolls }.
   */
  const perform = ({ a, map, dm, body, attacker, pre, action: picked, targets, template, edition, again = null, uses = null, label = '' }) => {
    // The DM's own effect may come from no token at all (a trap, the room): it's named, and has no conditions or place.
    const from = attacker ?? { id: null, name: body.custom?.from || again?.caster_name || 'The DM', kind: 'dm', conditions: [] };
    // Campaign modules (modules/store.js) can change it before it's rolled: advantage, a bonus, extra damage, a wider critical range, or stop it.
    const mods = modulesBefore({ a, map, from, attacker, picked, targets, body });
    const action = mods.action;
    const gapTo = (t) => (attacker ? tokenGap(map, attacker, t) : action.ranged ? 30 : 5);
    // A spell of 1st level or higher uses a slot (unless the player says not: a scroll, an item, a free cast).
    let sheetAfterSlot = null;
    let used = null;
    // No level picked: the lowest slot left that can cast it (a warlock's 1st-level spell takes their pact slot).
    const slotLevel = action.source === 'spell' && action.level >= 1 ? Math.max(action.level, body.slot ?? (pre.sheet ? castLevels(pre.sheet.sheet, pre.sheet.calc, action.level).first : action.level)) : null;
    if (slotLevel && body.use_slot && pre.sheet) {
      const spent = spendSlot(pre.sheet.sheet, pre.sheet.calc, slotLevel);
      if (!spent) throw new BadRequestError(`${attacker.name} has no ${ordinal(slotLevel)}-level spell slots left. Untick "Use a spell slot" to cast it anyway.`);
      sheetAfterSlot = spent.sheet;
      used = spent.used;
    }

    // A bow's arrow (a crossbow's bolt…): one off the Inventory's line a shot; none left is refused, no line at all isn't counted.
    let sheetAfterAmmo = null;
    let ammo = null;
    if (action.ammo && body.use_ammo && pre.sheet) {
      const shots = Math.max(1, targets.length);
      const spent = spendAmmo((sheetAfterSlot ?? pre.sheet.sheet).inventory, action.gear, shots);
      if (spent.none === 'empty') throw new BadRequestError(`${attacker.name} has no ${spent.name.toLowerCase()} left. Untick "Use ammunition" to shoot anyway.`);
      if (spent.inventory) {
        sheetAfterAmmo = { ...(sheetAfterSlot ?? pre.sheet.sheet), inventory: spent.inventory };
        ammo = { line: spent.line.id, name: spent.line.name, n: shots, left: spent.left };
      }
    }

    const defenses = new Map(targets.map((t) => [t.id, defensesOf(a.cid, t, edition, map)]));
    // The attacker's own buffs on its roll to hit (Bless's d4, Bane's d4 off).
    const hitBuff = attacker && action.kind === 'attack' ? buffRoll(buffsOf(a.cid, map, attacker, edition), 'attack') : null;
    const riders = [...(pre.sheet ? attackRiders(pre.sheet.sheet, pre.sheet.calc.values, action, { edition, picks: body.rider_options }).filter((rd) => body.riders.includes(rd.id)) : []), ...mods.riders];
    // What the riders use up (Divine Smite's slot, a superiority die...): refused now if there's none left, spent below on a hit.
    // Once a turn (Sneak Attack, Colossus Slayer…): a player can't add one that already landed this turn; the DM can.
    const again2 = riders.filter((rd) => rd.once && onceUsed(map.combat, attacker?.id).includes(rd.id));
    if (again2.length && !dm) throw new BadRequestError(`${again2.map((rd) => rd.name).join(' and ')} ${again2.length > 1 ? 'are' : 'is'} once a turn and already landed this turn. Untick ${again2.length > 1 ? 'them' : 'it'} to attack.`);
    const spends = riders.filter((rd) => rd.spend).map((rd) => ({ ...rd.spend, name: rd.name }));
    let sheetAfterSpends = null;
    if (spends.length && pre.sheet) {
      try {
        sheetAfterSpends = spendForAttack(sheetAfterAmmo ?? sheetAfterSlot ?? pre.sheet.sheet, spends, { edition, values: pre.sheet.calc.values });
      } catch (err) {
        throw new BadRequestError(`${err.message} Untick ${spends.map((x) => x.name).join(' and ')} to attack without it.`);
      }
    }
    const result = resolveAttack({
      action,
      attacker,
      targets: targets.map((t) => ({ id: t.id, name: t.name, conditions: t.conditions, gap: gapTo(t), ...(attacker && seeing(map, attacker, t, gapTo(t) ?? 5)), ...defenses.get(t.id), cover: t.cover ?? null, beam: t.beam ?? null })),
      mode: mods.mode,
      riders,
      twoHands: body.two_hands,
      random,
      hitBuff,
    });
    // A spell used up by the roll it helped (2014 Resistance on a save) ends.
    const usedUp = action.kind === 'save' ? [...new Set(targets.flatMap((t) => defenses.get(t.id).once ?? []))] : [];

    const waits = !dm && attackSettings(a.cid).damage === 'dm';
    const later = [];
    if (sheetAfterSlot) later.push({ user_id: attacker.user_id, sheet: sheetAfterSlot, reason: `cast ${action.name} on the map (${ordinal(slotLevel)}-level ${used === 'pact' ? 'Pact Magic ' : ''}slot)`, by: a.userId });
    if (sheetAfterAmmo) later.push({ user_id: attacker.user_id, sheet: sheetAfterAmmo, reason: `shot ${ammo.n === 1 ? 'one' : ammo.n} of the ${ammo.name} with ${action.name} on the map (${ammo.left} left)`, by: a.userId });
    if (sheetAfterSpends && result.targets.some((t) => t.hit === true)) later.push({ user_id: attacker.user_id, sheet: sheetAfterSpends, reason: `${spends.map((x) => x.name).join(' and ')} with ${action.name} on the map`, by: a.userId });
    // A spell that lasts (not instantaneous) stays in play: its area, who's under it, the caster's concentration.
    const lasting = (action.source === 'spell' || action.source === 'custom') && action.lasting && action.lasting.rounds !== 0 ? action.lasting : null;
    const id = newTokenId();
    const saved = maps.change(a.cid, map.id, (m) => {
      const entry = {
        id,
        at: new Date().toISOString(),
        by: a.userId,
        status: 'done',
        attacker: { id: from.id, name: from.name, kind: from.kind },
        action: {
          ...(action.source === 'custom' && { custom: true }),
          name: action.name, kind: action.kind, dc: action.dc, save: action.save, half: action.half, slot: slotLevel, used,
          dice: action.damage.map((p) => p.dice).join(' + '), riders: riders.map((rd) => rd.name), two_hands: body.two_hands && !!action.damage2,
          ...(lasting && { lasting: { concentration: lasting.concentration, rounds: lasting.rounds, duration: action.duration ?? '' } }),
          ...(again && { again: true }),
          // What it used of the creature's (a Recharge, a use a day, a slot, legendary actions): Undo gives it back.
          ...(uses && Object.keys(uses).length && { uses }),
          ...(label && { label }),
          ...(ammo && { ammo }),
          ...(action.beams && { beams: { word: action.beams.word, count: targets.length } }),
        },
        template: template?.id ?? null,
        targets: [],
      };
      // In a fight, it uses the attacker's action (or bonus action) on their turn, their reaction off it (the turn order shows it).
      const fighter = attacker && !again && action.source !== 'custom' && m.combat?.entries.find((e) => e.id === attacker.id);
      if (fighter) {
        const use = m.combat.turn === attacker.id ? (action.takes === 'bonus' ? 'bonus' : action.takes === 'reaction' ? 'reaction' : 'action') : 'reaction';
        if (!(fighter.used ?? []).includes(use)) {
          fighter.used = [...(fighter.used ?? []), use];
          entry.action.turn_use = use;
        }
      }
      // Once-a-turn riders that landed (on a hit) count for this turn.
      const onceIds = riders.filter((rd) => rd.once).map((rd) => rd.id);
      if (attacker && onceIds.length && result.targets.some((x) => x.hit === true)) {
        const marked = markOnce(m.combat, attacker.id, onceIds);
        if (marked) entry.action.once = marked;
      }
      const under = [];
      for (const res of result.targets) {
        const token = m.tokens.find((t) => t.id === res.id);
        const t = { ...res, kind: token?.kind ?? '', status: 'none', change: null, before: null, after: null, concentration: null };
        if (token && res.amount > 0) {
          if (waits) {
            t.status = 'pending';
            entry.status = 'pending';
          } else {
            const reason = res.heal ? `healed ${res.amount} by ${from.name}'s ${action.name} on the map` : `took ${res.amount} damage from ${from.name}'s ${action.name} on the map`;
            Object.assign(t, applyHp(a.cid, m, token, res.amount, { heal: !!res.heal, crit: !!res.crit, later, reason, by: a.userId }), { status: 'applied' });
            if (!res.heal) t.concentration = concentration(m, token, defenses.get(token.id), res.amount, !!sheetOf(a.cid, token));
          }
        }
        // Topple (Weapon Mastery): the condition goes on the token straight away (Undo takes it off).
        if (token && res.condition && !token.conditions.includes(res.condition)) {
          token.conditions = [...token.conditions, res.condition];
          t.condition_added = res.condition;
        }
        // In a fight, a weapon's mastery that lasts to a turn (Vex, Sap, Slow) and a spell's damage at the end of
        // its next turn (Acid Arrow) become timed effects, ended on the right turn (shared/turn-effects.js).
        if (token && m.combat) {
          const dealt = res.amount > 0;
          const mastery = attacker && res.hit === true && (res.mastery === 'sap' || ((res.mastery === 'vex' || res.mastery === 'slow') && dealt)) ? TIMED_PRESETS[res.mastery] : null;
          if (mastery) {
            addTimed(m, {
              id: newTokenId(), name: mastery.name, note: mastery.note, on: token.id, by: attacker.id, user_id: a.userId, condition: '',
              until: { at: mastery.until, of: attacker.id, left: untilLeft({ at: mastery.until, of: attacker.id }, m.combat) }, save: null, damage: null, spell: null,
            });
          }
          const later1 = action.turns?.ongoing?.once ? action.turns.ongoing : null;
          if (later1 && (res.hit === true || res.save?.success === false || (action.kind !== 'attack' && action.kind !== 'save'))) {
            addTimed(m, {
              id: newTokenId(), name: action.name, note: `${later1.dice} ${later1.type} damage at the ${later1.at} of its next turn.`, on: token.id, by: token.id, user_id: a.userId, condition: '',
              until: { at: later1.at, of: token.id, left: untilLeft({ at: later1.at, of: token.id }, m.combat) }, save: null,
              damage: { ...later1, dc: action.dc ?? null }, spell: null,
            });
          }
        }
        // A spell's conditions (Entangle's restrained on a failed save, Invisibility's invisible): on straight away too.
        if (token && res.conditions?.length) {
          t.conditions_added = res.conditions.filter((c) => !token.conditions.includes(c));
          token.conditions = [...token.conditions, ...t.conditions_added];
        }
        // Under a lasting spell: a failed save, a hit, or a spell with no roll.
        if (token && (res.effect || res.save?.success === false || res.hit === true || res.heal)) under.push({ id: token.id, conditions: res.conditions ?? [] });
        const down = !!token && (t.note === 'down' || (t.before?.current > 0 && t.after?.current === 0));
        delete t.condition;
        if (t.note) t.notes = [...t.notes, t.note];
        delete t.note;
        if (mods.notes.length) t.notes = [...t.notes, ...mods.notes];
        // Campaign modules after it lands: for this target, then for a creature it dropped to 0.
        if (token) modulesAfter({ a, m, from, attacker, action, token, res, t, down, later });
        entry.targets.push(t);
      }
      if (again) {
        // Rolled again for who's in its area now: anyone newly under it joins the spell.
        const sp = m.spells.find((x) => x.id === again.id);
        if (sp) for (const u of under) if (!sp.affected.some((x) => x.id === u.id)) sp.affected.push(u);
        // Whoever walked in has had their roll now.
        if (sp?.entered) sp.entered = sp.entered.filter((x) => !result.targets.some((r) => r.id === x));
        entry.spell = again.id;
      } else if (lasting && (template || under.length)) {
        // Concentrating on a new spell ends the one before.
        if (lasting.concentration && attacker) {
          const ended = endConcentration(m, attacker.id);
          if (ended.length) entry.ended = ended.map((x) => x.name);
          const caster = m.tokens.find((t) => t.id === attacker.id);
          if (caster && !caster.conditions.includes('concentrating')) caster.conditions = [...caster.conditions, 'concentrating'];
        }
        const spellId = newTokenId();
        const fight = m.combat && lasting.rounds ? m.combat : null;
        m.spells.push({
          id: spellId, name: action.name, caster: from.id, caster_name: from.name, user_id: a.userId, action: action.id, slot: slotLevel,
          concentration: lasting.concentration && !!attacker, rounds: lasting.rounds,
          ends: fight ? { round: fight.round + lasting.rounds, turn: attacker && fight.entries.some((e) => e.id === attacker.id) ? attacker.id : fight.turn } : null,
          ...(action.source === 'custom' && { custom: body.custom }),
          template: template?.id ?? null, save: action.save || '', dc: action.dc ?? null, check: action.check ?? '',
          affected: under, attack: id, at: entry.at,
          // On the turns of whoever is under it: the save again (Hold Person), damage (Phantasmal Killer).
          repeat: action.turns?.repeat ?? null, ongoing: action.turns?.ongoing && !action.turns.ongoing.once ? action.turns.ongoing : null,
        });
        const area = template && m.templates.find((t) => t.id === template.id);
        if (area) Object.assign(area, { spell: spellId, ...(action.difficult && { difficult: true }) });
        // An aura (Spirit Guardians) is centred on its caster and goes where they go (map-tokens.js moves it).
        if (area && action.aura && attacker) Object.assign(area, { x: attacker.x, y: attacker.y, follows: attacker.id });
        entry.spell = spellId;
      }
      for (const sid of usedUp) {
        const gone = endMapSpell(m, sid);
        if (gone) entry.ended = [...(entry.ended ?? []), `${gone.name} (used up)`];
      }
      if (uses && Object.keys(uses).length && attacker) {
        const me = m.tokens.find((t) => t.id === attacker.id);
        if (me) me.spent = spendUses(me.spent, uses);
      }
      m.attacks = [...(m.attacks ?? []), entry];
    }, { by: a.userId, reason: `${action.source === 'spell' ? 'spell' : action.source === 'custom' ? 'the DM\'s own' : 'attack'}: ${from.name}, ${action.name}${again ? ' (again)' : ''}` });
    saveSheets(a.cid, later);
    const fresh = later.length ? maps.get(a.cid, map.id) : saved;
    // Campaign modules hear a spell cast on the map (spell.cast), after it's done.
    if (modules && action.source === 'spell') modules.emit(a.cid, 'spell.cast', { creature: creatureFacts(a.cid, fresh, attacker ?? from), spell: spellFacts(action, action.slot ?? action.level, 'map'), map: mapFacts(fresh) }, { by: a.userId });
    const out = maps.view(fresh, a);
    return { map: out, attack: out.attacks.find((e) => e.id === id) ?? null, rolls: result.rolls };
  };

  /**
   * Attack (or cast) from the map: { attacker, action, target? | targets? | template?, mode?, slot?, use_slot?,
   * riders?, two_hands? }. A player attacks with their own tokens, at tokens they can see (a spell: as many as
   * it says, Bless's three), or with their own template (an area spell: everyone in it, seen or not, is caught;
   * the caster isn't, for a cone or line from them). A spell with no roll (Bless, Mage Armor) can be cast at
   * nobody. Returns { map, attack (the card, as this viewer sees it), rolls: [{ label, result }] (the dice, to
   * show them) }.
   */
  app.post('/campaigns/:cid/maps/:mid/attack', async (request) => {
    const a = access(request);
    mustBeOn(a.cid);
    const { map, view } = viewableMap(request);
    const dm = a.role === 'dm';
    const body = ATTACK.parse(request.body ?? {});
    if (body.custom && !dm) throw new AuthError('Only the DM can make up their own attacks and effects.', 403);
    if (!body.custom && !body.attacker) throw new BadRequestError('Pick who attacks.');
    const attacker = body.attacker ? actorOf(request, a, map, view, body.attacker) : null;
    const edition = await editions.of(a.cid);
    let pre;
    let action;
    let uses = null;
    let label = '';
    if (body.multiattack && !body.custom) return toRollLog(request, a, map, attacker, await multiattack({ request, a, map, view, dm, body, attacker, edition }));
    if (body.custom) {
      // The DM's own: anything, from any token or none; nothing spent, no riders.
      pre = { list: [], sheet: null };
      action = customAction(body.custom);
      Object.assign(body, { riders: [], use_slot: false, two_hands: false });
    } else {
      pre = await actionsOf(a.cid, attacker, {}, edition);
      const picked = pre.list.find((x) => x.id === body.action);
      if (!picked) throw new NotFoundError(`${attacker.name} has no such attack.`);
      // A spell cast higher: its damage (and how many it can target) at that slot.
      action = body.slot && picked.source === 'spell' ? (await actionsOf(a.cid, attacker, { [picked.id.slice(6)]: body.slot }, edition)).list.find((x) => x.id === body.action) : picked;
      // A creature's Recharge ability, uses a day, spell slots and legendary actions (monster-actions.js).
      if (!pre.sheet) {
        const features = monsterFeatures(attacker.stats?.text, pre.list);
        const option = body.legendary != null ? features.legendary?.options[body.legendary] : null;
        if (body.legendary != null && !option) throw new BadRequestError(`${attacker.name} has no such legendary action.`);
        if (option && option.action !== action.id) throw new BadRequestError(`${option.name} isn't ${action.name}.`);
        const check = useCheck(action, attacker.spent, features, { legendary: option?.cost ?? null, slot: body.slot ?? null });
        if (!check.ok) throw new BadRequestError(check.why);
        uses = check.spend;
        if (option || action.section === 'legendary') label = 'legendary action';
      }
    }

    let targets;
    let template = null;
    // Darts, rays or beams: one id each (the same target as often as wanted); a plain target gets them all.
    const beams = action.beams ? body.beams ?? (body.target ? Array(action.beams.count).fill(body.target) : body.targets ?? null) : null;
    const ids = [...new Set(body.targets ?? (body.target ? [body.target] : []))];
    const seenToken = (tid) => {
      const seen = (dm ? map.tokens : view.tokens).find((t) => t.id === tid);
      if (!seen) throw new NotFoundError('No such target');
      // The whole token (a player's copy has no stat block, which its AC and saves come from).
      return map.tokens.find((t) => t.id === seen.id);
    };
    if (beams && !body.template) {
      if (!dm && beams.length > action.beams.count) throw new BadRequestError(`${action.name} has ${action.beams.count} ${action.beams.word}${action.beams.count === 1 ? '' : 's'}${body.slot ? ' with that slot' : ''}.`);
      targets = withCover(map, attacker, beams.map((tid, i) => ({ ...seenToken(tid), beam: i + 1 })), body.cover);
    } else if (body.template) {
      template = map.templates.find((t) => t.id === body.template);
      if (!template || (!dm && template.user_id !== a.userId)) throw new NotFoundError('No such template');
      if (action.aura && attacker) template = { ...template, x: attacker.x, y: attacker.y };
      targets = inArea(map, template, attacker, action);
      // Cover from the area's point of origin (a sphere's middle, where a cone or line starts).
      targets = withCover(map, { id: null, x: template.x, y: template.y }, targets, body.cover);
    } else if (ids.length) {
      if (ids.length > 1 && action.kind === 'attack' && action.source !== 'custom') throw new BadRequestError(`${action.name} attacks one target at a time.`);
      if (!dm && action.targets_max && ids.length > action.targets_max) throw new BadRequestError(`${action.name} can target ${action.targets_max === 1 ? 'one creature' : `up to ${action.targets_max} creatures`}${body.slot ? ' with that slot' : ''}.`);
      targets = withCover(map, attacker, ids.map(seenToken), body.cover);
    } else if (action.kind === 'effect') {
      targets = [];
    } else {
      throw new BadRequestError(action.area ? `Place ${action.name}'s area on the map first.` : 'Pick who to attack.');
    }
    return toRollLog(request, a, map, attacker, perform({ a, map, dm, body, attacker, pre, action, targets, template, edition, uses, label }));
  });

  /**
   * A creature's Multiattack in one go (monster-actions.js multiattackOf): each attack it makes, in order, at
   * one target, a card each. A target that drops to 0 isn't attacked again: the rest are listed as `skipped`
   * for the DM to aim elsewhere. Returns { map, attack (the last card), attacks, rolls, skipped }.
   */
  const multiattack = async ({ request, a, map, view, dm, body, attacker, edition }) => {
    if (attacker.kind === 'pc') throw new BadRequestError('Multiattack is for creatures with a stat block.');
    const pre = await actionsOf(a.cid, attacker, {}, edition);
    const multi = monsterFeatures(attacker.stats?.text, pre.list).multiattack;
    if (!multi) throw new BadRequestError(`${attacker.name}'s stat block has no Multiattack the app can read. Attack one at a time.`);
    const tid = body.target ?? body.targets?.[0];
    if (!tid) throw new BadRequestError('Pick who to attack.');
    const seen = (dm ? map.tokens : view.tokens).find((t) => t.id === tid);
    if (!seen) throw new NotFoundError('No such target');
    const steps = multi.steps.flatMap((st) => Array.from({ length: st.count }, () => pre.list.find((x) => x.id === st.id)).filter(Boolean));
    const attacks = [];
    const rolls = [];
    const skipped = [];
    let out = null;
    let now = map;
    for (const [i, action] of steps.entries()) {
      const target = now.tokens.find((t) => t.id === seen.id);
      const down = !target || (target.kind !== 'pc' && target.hp?.max != null && (target.hp.current ?? target.hp.max) <= 0);
      if (down) {
        skipped.push(...steps.slice(i).map((x) => baseName(x.name)));
        break;
      }
      const me = now.tokens.find((t) => t.id === attacker.id);
      if (!me) break;
      const res = perform({ a, map: now, dm, body: { ...body, multiattack: false, riders: [], use_slot: false }, attacker: me, pre, action, targets: [target], template: null, edition, label: `Multiattack ${i + 1} of ${steps.length}` });
      out = res;
      if (res.attack) attacks.push(res.attack);
      rolls.push(...res.rolls);
      now = maps.get(a.cid, map.id);
      // A player character at 0 on their sheet: no more at them either.
      if (res.attack?.targets?.[0]?.after?.current === 0) {
        skipped.push(...steps.slice(i + 1).map((x) => baseName(x.name)));
        break;
      }
    }
    return { map: out?.map ?? maps.view(now, a), attack: out?.attack ?? null, attacks, rolls, skipped, also: multi.also };
  };

  /**
   * A token falls (the gaps list, 2026-11-30: "falls!" showed, but nothing happened): from its height above the
   * ground under it to the ground, taking 1d6 bludgeoning for every full 10 feet (at most 20d6) and landing
   * prone when it takes any (fallDamage). The DM, or whoever controls the token. The damage is rolled like the
   * DM's own effect from "The ground" (a card in the Attack log, resistances, concentration, the sheet's hit
   * points; a player's waits for the DM when the campaign says so). Returns { map, attack?, rolls, feet }.
   */
  app.post('/campaigns/:cid/maps/:mid/tokens/:tid/fall', async (request) => {
    const a = access(request);
    const { map, view } = viewableMap(request);
    const dm = a.role === 'dm';
    const seen = (dm ? map.tokens : view.tokens).find((t) => t.id === request.params.tid);
    if (!seen) throw new NotFoundError('No such token');
    if (!dm && !ownToken(seen, a.userId)) throw new AuthError('You can only make your own character or companions fall.', 403);
    const token = map.tokens.find((t) => t.id === seen.id);
    const feet = Math.round((token.elevation ?? 0) * 10) / 10;
    if (feet <= 0) throw new BadRequestError(`${token.name} is on the ground already.`);
    const { notation } = fallDamage(feet);
    let out = { map: null, attack: null, rolls: [] };
    if (notation) {
      const custom = { name: `Fall (${feet} ft)`, from: 'The ground', kind: 'auto', bonus: 0, dc: 10, save: 'dex', damage: `${notation} bludgeoning`, half: false, conditions: ['prone'], magical: false, ranged: false, area: null, lasts: false, rounds: 0, concentration: false, difficult: false };
      const body = { custom, mode: 'normal', use_slot: false, riders: [], rider_options: {}, two_hands: false };
      out = perform({ a, map, dm, body, attacker: null, pre: { list: [], sheet: null }, action: customAction(custom), targets: [token], template: null, edition: await editions.of(a.cid) });
    }
    const after = maps.change(a.cid, map.id, (m) => {
      const t = m.tokens.find((x) => x.id === token.id);
      if (t) t.elevation = 0;
    }, { by: a.userId, reason: `${token.name} fell ${feet} ft` });
    return toRollLog(request, a, map, null, { ...out, map: maps.view(after, a), feet });
  });

  /**
   * Grapple or shove (shared/manoeuvres.js): { attacker, target, kind: grapple | shove, push? }. A player with their
   * own token, at a creature they can see within 5 ft (the DM: any, anywhere). 2014: Athletics against the target's
   * better of Athletics or Acrobatics; 2024: the target's better of a Strength or Dexterity save against DC 8 + Str
   * + proficiency. A win gives Grappled, or Prone, or pushes the target 5 ft away. It goes in the Attack log as a
   * card (Undo takes the condition off) and, in a fight, uses the attacker's action on their turn. Returns
   * { map, attack, rolls }.
   */
  app.post('/campaigns/:cid/maps/:mid/manoeuvre', async (request) => {
    const a = access(request);
    mustBeOn(a.cid);
    const { map, view } = viewableMap(request);
    const dm = a.role === 'dm';
    const body = z.object({ attacker: z.string().max(20), target: z.string().max(20), kind: z.enum(Object.keys(MANOEUVRES)), push: z.boolean().default(false) }).parse(request.body ?? {});
    const attacker = actorOf(request, a, map, view, body.attacker);
    const seen = (dm ? map.tokens : view.tokens).find((t) => t.id === body.target);
    if (!seen || seen.id === attacker.id) throw new NotFoundError('No such target');
    const target = map.tokens.find((t) => t.id === seen.id);
    if (!dm && tokenGap(map, attacker, target) > 5) throw new BadRequestError(`${target.name} is too far away: you have to be next to them.`);
    const edition = await editions.of(a.cid);
    const numbers = (t) => {
      const s = sheetOf(a.cid, t, edition);
      return { name: t.name, size: t.size, conditions: t.conditions, ...(s ? sheetGrapple(s.calc.values) : creatureGrapple(t.stats)) };
    };
    const defenses = defensesOf(a.cid, target, edition);
    const res = resolveManoeuvre({ kind: body.kind, push: body.push, edition: edition === '2024' ? '2024' : '2014', attacker: numbers(attacker), target: { ...numbers(target), saves: defenses.saves, sheetSave: defenses.sheetSave }, random });
    if (!res.ok) throw new BadRequestError(res.why);
    const id = newTokenId();
    const what = body.kind === 'grapple' ? 'Grapple' : body.push ? 'Shove (push 5 ft)' : 'Shove (knock prone)';
    const saved = maps.change(a.cid, map.id, (m) => {
      const t = m.tokens.find((x) => x.id === target.id);
      const entry = {
        id, at: new Date().toISOString(), by: a.userId, status: 'done',
        attacker: { id: attacker.id, name: attacker.name, kind: attacker.kind },
        action: { name: res.by ? `${what} · Athletics ${res.by.total}` : `${what} · DC ${res.dc}`, kind: 'save', manoeuvre: body.kind, dc: res.dc, save: res.save.ability, half: false, slot: null, used: null, dice: '', riders: [], two_hands: false },
        template: null, targets: [],
      };
      const fighter = m.combat?.entries.find((e) => e.id === attacker.id);
      if (fighter) {
        const use = m.combat.turn === attacker.id ? 'action' : 'reaction';
        if (!(fighter.used ?? []).includes(use)) {
          fighter.used = [...(fighter.used ?? []), use];
          entry.action.turn_use = use;
        }
      }
      const line = { id: target.id, name: target.name, kind: target.kind, status: 'none', save: res.save, rolled: [], amount: 0, conditions: [], notes: [], change: null, before: null, after: null, concentration: null };
      if (t && res.condition) {
        line.conditions = [res.condition];
        line.conditions_added = t.conditions.includes(res.condition) ? [] : [res.condition];
        t.conditions = [...new Set([...t.conditions, res.condition])];
      }
      if (t && res.push) {
        Object.assign(t, snapToken(m, t, ...Object.values(pushedTo(m, attacker, t, squarePx(m)))));
        line.notes.push('pushed 5 ft away');
      }
      if (!res.success) line.notes.push(body.kind === 'grapple' ? 'breaks the hold' : 'stands firm');
      entry.targets.push(line);
      m.attacks = [...(m.attacks ?? []), entry];
    }, { by: a.userId, reason: `${body.kind}: ${attacker.name} → ${target.name}` });
    const out = maps.view(saved, a);
    return toRollLog(request, a, map, attacker, { map: out, attack: out.attacks.find((e) => e.id === id) ?? null, rolls: res.rolls });
  });

  /**
   * A spell in play: { do: end | again | break, target? }. end: it ends (its area goes, the conditions it
   * gave come off, the caster stops concentrating); the DM, or whoever controls the caster. again: rolled
   * again for whoever is in its area now (a creature that walks into Entangle; Spirit Guardians' damage on a
   * new turn), without a slot; the same people. break: one creature under it tries to shake it off (the save
   * again, or Entangle's Strength check): the DM, or whoever controls that creature; on a success its
   * conditions from the spell come off (and a spell with no area and nobody left under it ends).
   * Returns { map, attack?, rolls, ended? }.
   */
  app.post('/campaigns/:cid/maps/:mid/spells/:sid', async (request) => {
    const a = access(request);
    mustBeOn(a.cid);
    const { map, view } = viewableMap(request);
    const dm = a.role === 'dm';
    const body = z.object({ do: z.enum(['end', 'again', 'break']), target: z.string().max(20).optional(), entered: z.boolean().default(false) }).parse(request.body ?? {});
    const sp = (dm ? map.spells : view.spells).find((x) => x.id === request.params.sid) && map.spells.find((x) => x.id === request.params.sid);
    if (!sp) throw new NotFoundError('No such spell in play');
    const caster = map.tokens.find((t) => t.id === sp.caster);
    const runsCaster = dm || sp.user_id === a.userId || (caster && ownToken(caster, a.userId));
    if (body.do === 'end') {
      if (!runsCaster) throw new AuthError('Only whoever cast it (or the DM) can end it.', 403);
      const saved = maps.change(a.cid, map.id, (m) => { endMapSpell(m, sp.id); }, { by: a.userId, reason: `spell ended: ${sp.name}` });
      return { map: maps.view(saved, a), rolls: [], ended: sp.name };
    }
    if (body.do === 'again') {
      if (!runsCaster) throw new AuthError('Only whoever cast it (or the DM) can do that.', 403);
      // The DM's own effect, kept with it: it needs no caster (a trap's).
      const custom = sp.action === 'custom' ? CUSTOM.safeParse(sp.custom ?? {}) : null;
      if (custom && !custom.success) throw new BadRequestError(`${sp.name} can't be rolled again: make it again instead.`);
      if (!caster && !(custom && sp.caster == null)) throw new BadRequestError(`Whoever cast ${sp.name} isn't on this map any more.`);
      const template = map.templates.find((t) => t.id === sp.template);
      if (!template) throw new BadRequestError(`${sp.name} has no area on the map to roll for.`);
      const edition = await editions.of(a.cid);
      const pre = custom ? { list: [customAction(custom.data)], sheet: null } : await actionsOf(a.cid, caster, sp.slot ? { [sp.action.slice(6)]: sp.slot } : {}, edition);
      const action = pre.list.find((x) => x.id === sp.action);
      if (!action) throw new BadRequestError(`${sp.name} isn't on ${caster.name}'s sheet any more.`);
      // A spell that holds people (Entangle) isn't rolled again for whoever it already holds; one that hurts is.
      const holds = (action.conditions ?? []).length > 0 && !action.damage.length;
      const targets = inArea(map, template, caster, action)
        .filter((t) => !holds || !sp.affected.some((x) => x.id === t.id))
        // Only who walked into it since (the spell's `entered`), when asked.
        .filter((t) => !body.entered || (sp.entered ?? []).includes(t.id))
        .map((t) => ({ ...t, cover: coverFrom(map, { id: null, x: template.x, y: template.y }, t) }));
      const noRiders = { mode: 'normal', use_slot: false, riders: [], rider_options: {}, two_hands: false, slot: sp.slot ?? undefined, ...(custom && { custom: custom.data }) };
      return toRollLog(request, a, map, caster, perform({ a, map, dm, body: noRiders, attacker: caster ?? null, pre, action, targets, template, edition, again: sp }));
    }
    // break
    const under = sp.affected.find((x) => x.id === body.target);
    const token = under && (dm ? map.tokens : view.tokens).find((t) => t.id === under.id);
    if (!token) throw new NotFoundError(`Nobody like that is under ${sp.name}.`);
    if (!dm && !ownToken(token, a.userId)) throw new AuthError('Only the DM, or whoever controls them, rolls for that.', 403);
    if (sp.dc == null || !(sp.check || sp.save)) throw new BadRequestError(`${sp.name} has no save to roll again: end it instead.`);
    const full = map.tokens.find((t) => t.id === token.id);
    const roll = rollToEnd({ target: { name: full.name, conditions: full.conditions, ...defensesOf(a.cid, full, await editions.of(a.cid), map) }, ability: sp.save, check: sp.check, dc: sp.dc, random });
    const id = newTokenId();
    let ended = null;
    const saved = maps.change(a.cid, map.id, (m) => {
      const s = m.spells.find((x) => x.id === sp.id);
      if (roll.success && s) {
        const gone = s.affected.find((x) => x.id === full.id);
        s.affected = s.affected.filter((x) => x.id !== full.id);
        const t = m.tokens.find((x) => x.id === full.id);
        const still = new Set(m.spells.flatMap((x) => x.affected.filter((y) => y.id === full.id).flatMap((y) => y.conditions)));
        if (t && gone) t.conditions = t.conditions.filter((c) => !gone.conditions.includes(c) || still.has(c));
        if (!s.affected.length && !s.template) ended = endMapSpell(m, s.id)?.name ?? null;
      }
      m.attacks = [...(m.attacks ?? []), {
        id, at: new Date().toISOString(), by: a.userId, status: 'done',
        attacker: { id: full.id, name: full.name, kind: full.kind },
        action: { name: `${sp.name}: ${roll.kind === 'check' ? 'breaking free' : 'saving again'}`, kind: 'break', dc: sp.dc, save: roll.ability, slot: null, used: null, dice: '', riders: [] },
        template: null,
        spell: sp.id,
        targets: [{
          id: full.id, name: full.name, kind: full.kind, ac: null, hit: null, crit: false, rolled: [], amount: 0, status: 'none', change: null, before: null, after: null, concentration: null,
          save: { ability: roll.ability, d20: roll.d20, bonus: roll.bonus, total: roll.total, dc: sp.dc, success: roll.success, auto_fail: roll.auto_fail, check: roll.kind === 'check' },
          notes: [roll.success ? `free of ${sp.name}` : `still under ${sp.name}`, ...(ended ? [`${sp.name} ends`] : [])],
        }],
      }];
    }, { by: a.userId, reason: `${full.name} rolls against ${sp.name}` });
    const out = maps.view(saved, a);
    return toRollLog(request, a, map, null, { map: out, attack: out.attacks.find((e) => e.id === id) ?? null, rolls: [{ label: `${full.name}: ${ABILITY_NAMES[roll.ability]} ${roll.kind}`, result: roll.result }], ended });
  });

  /**
   * Legendary Resistance (monster-actions.js): a creature that failed a save on this card succeeds instead. Its
   * damage becomes half (a spell that halves) or none, the conditions it got come off, and one use a day is spent.
   */
  const resist = (a, m, e, id, later) => {
    const t = e.targets.find((x) => x.id === id);
    const token = m.tokens.find((x) => x.id === id);
    const amount = e.action.half ? Math.floor(t.amount / 2) : 0;
    if (t.status === 'applied') {
      undoHp(a.cid, m, t, later, a.userId);
      if (amount > 0) {
        const res = applyHp(a.cid, m, token, amount, { heal: false, later, reason: `took ${amount} damage from ${e.attacker.name}'s ${e.action.name} on the map (Legendary Resistance)`, by: a.userId });
        Object.assign(t, { change: res.change, before: res.before, after: res.after });
      } else {
        Object.assign(t, { change: null, after: t.before });
      }
    }
    t.amount = amount;
    if (t.status === 'pending' && amount === 0) t.status = 'skipped';
    for (const c of [t.condition_added, ...(t.conditions_added ?? [])].filter(Boolean)) {
      for (const sp of m.spells.filter((x) => x.id === e.spell)) sp.affected = sp.affected.filter((y) => y.id !== t.id);
      const still = new Set(m.spells.flatMap((x) => x.affected.filter((y) => y.id === t.id).flatMap((y) => y.conditions)));
      if (!still.has(c)) token.conditions = token.conditions.filter((x) => x !== c);
    }
    delete t.condition_added;
    delete t.conditions_added;
    t.conditions = [];
    t.save = { ...t.save, success: true, legendary: true };
    t.resisted = true;
    t.notes = [...(t.notes ?? []), 'Legendary Resistance: succeeds instead'];
    token.spent = spendUses(token.spent, { resistance: 1 });
    if (!e.targets.some((x) => x.status === 'pending')) e.status = 'done';
  };

  /**
   * What a creature has used, set by the DM: { do: legendary (cost: a legendary action with nothing to roll,
   * Detect), ready (name: a Recharge ability back now), rest (a new day: everything back), fight (Recharge and
   * legendary actions back) }. Returns { map }.
   */
  app.post('/campaigns/:cid/maps/:mid/tokens/:tid/uses', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const token = map.tokens.find((t) => t.id === request.params.tid);
    if (!token) throw new NotFoundError('No such token');
    if (token.kind === 'pc') throw new BadRequestError('A character keeps their uses on their sheet.');
    const body = z.object({ do: z.enum(['legendary', 'ready', 'rest', 'fight']), cost: z.number().int().min(1).max(3).default(1), name: z.string().max(80).default('') }).parse(request.body ?? {});
    const list = creatureActions(token.stats?.text);
    const features = monsterFeatures(token.stats?.text, list);
    if (body.do === 'legendary') {
      const left = usesLeft(token.spent, features, list).legendary;
      if (!left) throw new BadRequestError(`${token.name}'s stat block has no legendary actions.`);
      if (left.left < body.cost) throw new BadRequestError(`${token.name} has ${left.left} of ${left.of} legendary actions left.`);
    }
    const saved = maps.change(a.cid, map.id, (m) => {
      const t = m.tokens.find((x) => x.id === token.id);
      if (!t) return;
      const s = t.spent ?? { recharge: [], daily: {}, slots: {}, legendary: 0, resistance: 0, rolled: {} };
      if (body.do === 'legendary') t.spent = spendUses(s, { legendary: body.cost });
      else if (body.do === 'ready') t.spent = { ...s, recharge: s.recharge.filter((k) => k !== useKey(body.name)) };
      else if (body.do === 'rest') t.spent = null;
      else t.spent = { ...s, recharge: [], legendary: 0, rolled: {} };
    }, { by: a.userId, reason: `${token.name}: ${body.do === 'legendary' ? 'legendary action' : body.do === 'ready' ? `${body.name} recharged` : body.do === 'rest' ? 'uses back (a new day)' : 'recharged'}` });
    return { map: maps.view(saved, a) };
  });

  /**
   * The DM settles an attack: { do: apply | half | skip | undo, target? }. apply, half and skip are for
   * damage waiting for the DM (one target, or all of them); undo puts the hit points back (and the spell slot).
   */
  app.post('/campaigns/:cid/maps/:mid/attacks/:aid', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const body = z.object({ do: z.enum(['apply', 'half', 'skip', 'undo', 'resist']), target: z.string().max(20).optional() }).parse(request.body ?? {});
    const entry = (map.attacks ?? []).find((e) => e.id === request.params.aid);
    if (!entry) throw new NotFoundError('No such attack');
    if (entry.status === 'undone') throw new BadRequestError('That attack was already undone.');
    if (body.do === 'resist') {
      const t = entry.targets.find((x) => x.id === body.target);
      const token = t && map.tokens.find((x) => x.id === t.id);
      if (!t || !token) throw new NotFoundError('Who uses Legendary Resistance?');
      if (!t.save || t.save.success) throw new BadRequestError(`${t.name} didn't fail a saving throw there.`);
      const of = monsterFeatures(token.stats?.text, []).resistance;
      if (!of) throw new BadRequestError(`${token.name}'s stat block has no Legendary Resistance.`);
      if ((token.spent?.resistance ?? 0) >= of) throw new BadRequestError(`${token.name} has no Legendary Resistance left today (${of}/day).`);
    }
    if (entry.action.kind === 'break' && body.do === 'undo') throw new BadRequestError('A roll to break free can’t be undone: change the token’s conditions instead.');
    const later = [];
    const saved = maps.change(a.cid, map.id, (m) => {
      const e = m.attacks.find((x) => x.id === entry.id);
      const which = e.targets.filter((t) => !body.target || t.id === body.target);
      if (body.do === 'undo') {
        for (const t of e.targets) {
          if (t.status === 'applied' && undoHp(a.cid, m, t, later, a.userId)) t.status = 'undone';
          else if (t.status === 'pending') t.status = 'skipped';
          if (t.condition_added) {
            const token = m.tokens.find((x) => x.id === t.id);
            if (token) token.conditions = token.conditions.filter((c) => c !== t.condition_added);
            delete t.condition_added;
            if (t.status === 'none') t.status = 'undone';
          }
        }
        // A spell put in play by it ends (its area, the caster's concentration); then the conditions it put on come off.
        if (e.spell && !e.action.again) endMapSpell(m, e.spell);
        for (const t of e.targets) {
          if (!t.conditions_added?.length) continue;
          const token = m.tokens.find((x) => x.id === t.id);
          const still = new Set(m.spells.flatMap((x) => x.affected.filter((y) => y.id === t.id).flatMap((y) => y.conditions)));
          if (token) token.conditions = token.conditions.filter((c) => !t.conditions_added.includes(c) || still.has(c));
          // Rolled again: whoever joined the spell then leaves it.
          if (e.action.again) for (const sp of m.spells.filter((x) => x.id === e.spell)) sp.affected = sp.affected.filter((y) => y.id !== t.id || !t.conditions_added.length);
          delete t.conditions_added;
          if (t.status === 'none') t.status = 'undone';
        }
        // The arrows come back, and the action (or reaction) it used.
        if (e.action.ammo) {
          const attacker = m.tokens.find((t) => t.id === e.attacker.id);
          const s = attacker && sheetOf(a.cid, attacker);
          if (s) {
            const base = later.findLast((l) => l.user_id === attacker.user_id)?.sheet ?? s.sheet;
            later.push({ user_id: attacker.user_id, sheet: { ...base, inventory: refundAmmo(base.inventory, e.action.ammo.line, e.action.ammo.n) }, reason: `${e.action.name} on the map was undone: the ${e.action.ammo.name} are back (by the DM)`, by: a.userId });
          }
        }
        const fighter = e.action.turn_use && m.combat?.entries.find((x) => x.id === e.attacker.id);
        if (fighter) fighter.used = (fighter.used ?? []).filter((u) => u !== e.action.turn_use);
        // Its once-a-turn riders can be used again this turn.
        const onceEntry = e.action.once && m.combat?.entries.find((x) => x.id === e.attacker.id);
        if (onceEntry && onceEntry.once?.at === e.action.once.at) onceEntry.once.ids = onceEntry.once.ids.filter((x) => !e.action.once.ids.includes(x));
        if (e.action.used && e.action.slot) {
          const attacker = m.tokens.find((t) => t.id === e.attacker.id);
          const s = attacker && sheetOf(a.cid, attacker);
          if (s) later.push({ user_id: attacker.user_id, sheet: refundSlot(later.findLast((l) => l.user_id === attacker.user_id)?.sheet ?? s.sheet, e.action.slot, e.action.used), reason: `${e.action.name} on the map was undone: the spell slot is back (by the DM)`, by: a.userId });
        }
        // A creature gets back what it used (a Recharge, a use a day, legendary actions) and any legendary resistance.
        if (e.action.uses) {
          const attacker = m.tokens.find((t) => t.id === e.attacker.id);
          if (attacker) attacker.spent = refundUses(attacker.spent, e.action.uses);
        }
        for (const t of e.targets.filter((x) => x.resisted)) {
          const token = m.tokens.find((x) => x.id === t.id);
          if (token) token.spent = refundUses(token.spent, { resistance: 1 });
        }
        e.status = 'undone';
        return;
      }
      if (body.do === 'resist') return resist(a, m, e, body.target, later);
      for (const t of which) {
        if (t.status !== 'pending') continue;
        const token = m.tokens.find((x) => x.id === t.id);
        if (body.do === 'skip' || !token) {
          t.status = 'skipped';
          continue;
        }
        const amount = body.do === 'half' ? Math.floor(t.amount / 2) : t.amount;
        const reason = t.heal ? `healed ${amount} by ${e.attacker.name}'s ${e.action.name} on the map` : `took ${amount} damage from ${e.attacker.name}'s ${e.action.name} on the map`;
        const res = applyHp(a.cid, m, token, amount, { heal: !!t.heal, crit: !!t.crit, later, reason, by: a.userId });
        Object.assign(t, { change: res.change, before: res.before, after: res.after, status: 'applied', amount });
        if (res.note) t.notes = [...(t.notes ?? []), res.note];
        if (!t.heal) t.concentration = concentration(m, token, defensesOf(a.cid, token, '2014'), amount, !!sheetOf(a.cid, token));
      }
      if (!e.targets.some((t) => t.status === 'pending')) e.status = 'done';
    }, { by: a.userId, reason: `attack ${body.do}` });
    saveSheets(a.cid, later);
    const fresh = later.length ? maps.get(a.cid, map.id) : saved;
    const out = maps.view(fresh, a);
    return { map: out, attack: out.attacks.find((x) => x.id === entry.id) ?? null };
  });

  // For the start and end of turns (routes/turns.js): the same hit points, sheets and saves as an attack's.
  r.attackHelpers = { sheetOf, defensesOf, applyHp, saveSheets, concentration };
}

const ordinal = (n) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
