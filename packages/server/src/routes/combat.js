/**
 * On a map in play: the fight (initiative and turns) and spell templates (areas of effect anyone can place).
 */
import crypto from 'node:crypto';
import { LAIR_TURN, MAX_TEMPLATES, MAX_TOKENS, TEMPLATE_SHAPES, dexModifier, stepTurn } from '@dndapp/shared/map.js';
import { computeSheet } from '@dndapp/shared/sheet.js';
import { endMapSpell, expireMapSpells } from '@dndapp/shared/spell-effects.js';
import { creatureActions } from '@dndapp/shared/attacks.js';
import { fightStartUses, monsterFeatures, turnStartUses } from '@dndapp/shared/monster-actions.js';
import { z } from 'zod';
import { AuthError } from '../auth.js';
import { BadRequestError, NotFoundError } from '../store.js';
import { newTokenId } from '../maps/store.js';
import { mapFacts, tokenFacts } from '../modules/facts.js';
import { applyToMap } from '../modules/apply.js';

/** A player character's initiative from their sheet (their own number if they typed one); 0 without a sheet. */
export function sheetInitiative(sheets, cid, userId) {
  const { sheet, version } = sheets.get(cid, userId);
  return version ? (Number(computeSheet(sheet).values.initiative) || 0) : 0;
}

export function registerCombat(app, r) {
  const { access, maps, modules, sheets, store, viewableMap } = r;

  // ---------- initiative (a fight on a map) ----------

  /**
   * A token's initiative modifier: a player character's from their player's
   * sheet (their own number if they typed one), anyone else's Dexterity
   * modifier from their stat block (0 without one).
   */
  const initiativeMod = (cid, token) => {
    if (token.kind === 'pc' && token.user_id != null) return sheetInitiative(sheets, cid, token.user_id);
    return dexModifier(token.stats?.text) ?? 0;
  };
  const d20 = () => crypto.randomInt(1, 21);

  /**
   * The fight on a map: { action, ids?, id?, init? }.
   * DM: start (ids: who's in it, default every token; NPCs and enemies roll
   * straight away), end, next, prev, add (ids), remove (id), roll (id, or
   * every NPC and enemy not rolled yet), set (id, init: a number rolled at
   * the table). A player: roll or set their own token's initiative, and
   * next when it's their own turn (ending it).
   * Rolls are d20 + the token's initiative modifier, by the server.
   * Returns { map, rolls: [{ id, name, d20, mod, total }] }.
   */
  /** round.start and turn.start for modules; returns what they did, in words. */
  const turnModules = (a, map, roundBefore, by) => {
    const sheetOf = (tok) => {
      if (tok.user_id == null) return null;
      const { sheet, version } = sheets.get(a.cid, tok.user_id);
      return version ? { sheet, calc: computeSheet(sheet, store.getSettings(a.cid)) } : null;
    };
    const notes = [];
    const turnToken = map.tokens.find((t) => t.id === map.combat?.turn);
    const creature = turnToken ? tokenFacts(map, turnToken, { sheetOf }) : null;
    const combatFacts = { round: map.combat?.round ?? null, turn: creature };
    if (map.combat && map.combat.round > roundBefore) {
      const res = modules.emit(a.cid, 'round.start', { combat: combatFacts, map: mapFacts(map) }, { by });
      notes.push(...res.notes.filter((n) => n.to === 'table').map((n) => `${n.name}: ${n.text}`));
    }
    if (creature) {
      const fx = { creature, combat: combatFacts, map: mapFacts(map) };
      const res = modules.emit(a.cid, 'turn.start', fx, { by });
      notes.push(...res.notes.filter((n) => n.to === 'table').map((n) => `${n.name}: ${n.text}`));
      notes.push(...applyToMap({ maps, cid: a.cid, mapId: map.id, actions: res.actions, fx, by }));
    }
    return notes;
  };

  app.post('/campaigns/:cid/maps/:mid/combat', async (request) => {
    const a = access(request);
    const { map, view } = viewableMap(request);
    const body = z
      .object({
        action: z.enum(['start', 'end', 'next', 'prev', 'add', 'remove', 'roll', 'set', 'lair']),
        // lair: lair actions on initiative 20 on or off.
        on: z.boolean().optional(),
        ids: z.array(z.string().max(20)).max(MAX_TOKENS).optional(),
        id: z.string().max(20).optional(),
        init: z.number().int().min(-20).max(99).optional(),
      })
      .parse(request.body ?? {});
    const dm = a.role === 'dm';
    const combat = map.combat;
    if (body.action === 'lair' && !dm) throw new AuthError('Only the DM can do that', 403);
    const token = body.id !== undefined ? (dm ? map.tokens : view.tokens).find((t) => t.id === body.id) : null;
    if (body.id !== undefined && !token) throw new NotFoundError('No such token');
    if (body.action !== 'start' && !combat) throw new BadRequestError("There's no fight on this map. Start one first.");
    if (!dm) {
      const own = token && token.user_id === request.user.id;
      const ownTurn = body.action === 'next' && combat.turn != null && map.tokens.find((t) => t.id === combat.turn)?.user_id === request.user.id;
      if (!((body.action === 'roll' || body.action === 'set') && own) && !ownTurn) {
        throw new AuthError(body.action === 'next' ? "It isn't your turn." : 'Only the DM can do that', 403);
      }
    }
    if ((body.action === 'set' || body.action === 'remove') && !token) throw new BadRequestError('Which token?');
    if (body.action === 'set' && body.init === undefined) throw new BadRequestError('What did they roll?');
    if (token && ['roll', 'set', 'remove'].includes(body.action) && !combat.entries.some((e) => e.id === token.id)) {
      throw new BadRequestError(`${token.name} isn't in the fight.`);
    }
    if ((body.action === 'next' || body.action === 'prev') && !stepTurn(combat, 1)) throw new BadRequestError('Roll initiative first.');
    // Players roll once; the DM can roll again.
    if (!dm && body.action === 'roll' && combat.entries.find((e) => e.id === token.id)?.init != null) throw new BadRequestError('You already rolled initiative.');

    const rolls = [];
    const roll = (m, entry) => {
      const t = m.tokens.find((x) => x.id === entry.id);
      const mod = initiativeMod(a.cid, t);
      const die = d20();
      Object.assign(entry, { init: die + mod, mod });
      rolls.push({ id: t.id, name: t.name, d20: die, mod, total: die + mod });
    };
    const reasons = { start: 'fight started', end: 'fight ended', next: 'next turn', prev: 'previous turn', lair: 'lair actions' };
    // Recharge rolls at the start of a creature's turn (monster-actions.js), for the DM.
    const recharge = [];
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.action === 'start') {
        const ids = new Set(body.ids ?? m.tokens.map((t) => t.id));
        m.combat = { round: 1, turn: null, entries: m.tokens.filter((t) => ids.has(t.id)).map((t) => ({ id: t.id, init: null, mod: null })) };
        for (const e of m.combat.entries) if (m.tokens.find((t) => t.id === e.id).kind !== 'pc') roll(m, e);
        // Monsters start a fight with their Recharge abilities and legendary actions ready; one with lair actions
        // in its stat block gives the fight a lair turn on initiative 20.
        const fighting = m.tokens.filter((t) => ids.has(t.id));
        for (const t of fighting) if (t.spent) t.spent = fightStartUses(t.spent);
        m.combat.lair = fighting.some((t) => t.kind !== 'pc' && t.stats?.text && !!monsterFeatures(t.stats.text).lair);
      } else if (body.action === 'end') {
        m.combat = null;
      } else if (body.action === 'next' || body.action === 'prev') {
        Object.assign(m.combat, stepTurn(m.combat, body.action === 'next' ? 1 : -1));
        // A new turn: its token hasn't moved yet.
        if (body.action === 'next') for (const e of m.combat.entries) if (e.id === m.combat.turn) e.moved = 0;
        // Spells whose time is up end (Entangle's minute is 10 rounds), taking their areas and conditions with them.
        if (body.action === 'next') expireMapSpells(m);
        // A creature's turn starts: its legendary actions come back, its spent Recharge abilities roll a d6.
        const t = body.action === 'next' && m.tokens.find((x) => x.id === m.combat.turn);
        if (t?.spent) {
          const res = turnStartUses(t.spent, creatureActions(t.stats?.text), () => r.random(6));
          t.spent = res.spent;
          recharge.push(...res.rolls.map((r) => ({ ...r, token: t.name })));
        }
      } else if (body.action === 'lair') {
        const on = body.on ?? !m.combat.lair;
        if (!on && m.combat.turn === LAIR_TURN) Object.assign(m.combat, stepTurn(m.combat, 1));
        m.combat.lair = on;
      } else if (body.action === 'add') {
        for (const id of body.ids ?? []) {
          if (m.tokens.some((t) => t.id === id) && !m.combat.entries.some((e) => e.id === id)) m.combat.entries.push({ id, init: null, mod: null });
        }
      } else if (body.action === 'remove') {
        if (m.combat.turn === token.id) Object.assign(m.combat, stepTurn(m.combat, 1));
        m.combat.entries = m.combat.entries.filter((e) => e.id !== token.id);
      } else if (body.action === 'roll') {
        const kindOf = (e) => m.tokens.find((t) => t.id === e.id)?.kind;
        const which = token ? m.combat.entries.filter((e) => e.id === token.id) : m.combat.entries.filter((e) => e.init == null && kindOf(e) !== 'pc');
        for (const e of which) roll(m, e);
      } else if (body.action === 'set') {
        Object.assign(m.combat.entries.find((e) => e.id === token.id), { init: body.init, mod: initiativeMod(a.cid, token) });
      }
    }, { by: request.user.id, reason: reasons[body.action] ?? 'initiative' });
    // Campaign modules: a new round, then the new turn's creature (regeneration, ongoing damage, morale…).
    const notes = body.action === 'next' && modules ? turnModules(a, saved, combat.round, request.user.id) : [];
    const latest = notes.length ? maps.get(a.cid, map.id) : saved;
    return { map: maps.view(latest, a), rolls, ...(notes.length && { notes }), ...(dm && recharge.length && { recharge }) };
  });

  // ---------- spell templates (areas of effect anyone can place) ----------

  const TEMPLATE = z.object({
    shape: z.enum(TEMPLATE_SHAPES),
    x: z.number(),
    y: z.number(),
    angle: z.number().min(-1e6).max(1e6),
    size: z.number().positive().max(10_000),
    width: z.number().positive().max(10_000).nullable(),
    label: z.string().trim().max(80),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a colour like #e8743b'),
  });

  /** A template this viewer may change: their own, or any (DM). */
  const ownTemplate = (request, a) => {
    const { map, view } = viewableMap(request);
    const tpl = view.templates.find((t) => t.id === request.params.tid);
    if (!tpl) throw new NotFoundError('No such template');
    if (a.role !== 'dm' && tpl.user_id !== request.user.id) throw new AuthError('Only whoever placed it (or the DM) can change that', 403);
    return { map, tpl };
  };

  /** Place an area of effect (anyone who can see the map): { shape, x, y, angle?, size, width?, label?, color? }. */
  app.post('/campaigns/:cid/maps/:mid/templates', async (request, reply) => {
    const a = access(request);
    const { map } = viewableMap(request);
    const body = TEMPLATE.partial().required({ shape: true, x: true, y: true, size: true }).parse(request.body ?? {});
    if (map.templates.length >= MAX_TEMPLATES) throw new BadRequestError(`A map can have at most ${MAX_TEMPLATES} templates. Remove some first.`);
    const id = newTokenId();
    const saved = maps.change(a.cid, map.id, (m) => {
      m.templates.push({ ...body, id, user_id: request.user.id });
    }, { by: request.user.id, reason: 'template' });
    reply.status(201);
    return { map: maps.view(saved, a), template: saved.templates.find((t) => t.id === id) };
  });

  /** Move, turn, resize or relabel a template (whoever placed it, or the DM). */
  app.patch('/campaigns/:cid/maps/:mid/templates/:tid', async (request) => {
    const a = access(request);
    const { map, tpl } = ownTemplate(request, a);
    const body = TEMPLATE.partial().parse(request.body ?? {});
    const saved = maps.change(a.cid, map.id, (m) => {
      Object.assign(m.templates.find((t) => t.id === tpl.id) ?? {}, body);
    }, { by: request.user.id, reason: 'template' });
    return { map: maps.view(saved, a), template: saved.templates.find((t) => t.id === tpl.id) };
  });

  /** Remove a template (whoever placed it, or the DM). */
  app.delete('/campaigns/:cid/maps/:mid/templates/:tid', async (request) => {
    const a = access(request);
    const { map, tpl } = ownTemplate(request, a);
    const saved = maps.change(a.cid, map.id, (m) => {
      // A lasting spell's area: removing it ends the spell.
      if (tpl.spell) endMapSpell(m, tpl.spell);
      m.templates = m.templates.filter((t) => t.id !== tpl.id);
    }, { by: request.user.id, reason: 'template removed' });
    return { map: maps.view(saved, a) };
  });
}
