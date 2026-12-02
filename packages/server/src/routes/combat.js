/**
 * On a map in play: the fight (initiative and turns) and spell templates (areas of effect anyone can place).
 */
import { LAIR_TURN, MAX_TEMPLATES, MAX_TOKENS, TEMPLATE_SHAPES, TURN_USES, actAfterTurn, nextTurnPastSurprise, ownToken, stepTurn, surpriseOver } from '@dndapp/shared/map.js';
import { outOfFight } from '@dndapp/shared/dying.js';
import { endMapSpell, expireMapSpells } from '@dndapp/shared/spell-effects.js';
import { endAllTimed } from '@dndapp/shared/turn-effects.js';
import { creatureActions } from '@dndapp/shared/attacks.js';
import { fightStartUses, monsterFeatures, turnStartUses } from '@dndapp/shared/monster-actions.js';
import { z } from 'zod';
import { AuthError } from '../auth.js';
import { BadRequestError, NotFoundError } from '../store.js';
import { newTokenId } from '../maps/store.js';
import { applyInitiative, beginFight, combatFacts as fightFacts, fightModules, initiativeMod, rollEntry, rollNpcs } from '../maps/fight.js';
import { mapFacts, sheetsFor, tokenFacts } from '../modules/facts.js';
import { applyToMap } from '../modules/apply.js';

export { sheetInitiative } from '../maps/fight.js';

export function registerCombat(app, r) {
  const { access, editions, maps, modules, sheets, store, viewableMap } = r;

  // ---------- initiative (a fight on a map) ----------


  /**
   * The fight on a map: { action, ids?, id?, init? }.
   * DM: start (ids: who's in it, default every token; NPCs and enemies roll
   * straight away), end, next, prev, add (ids), remove (id), roll (id, or
   * every NPC and enemy not rolled yet), set (id, init: a number rolled at
   * the table). A player: roll or set their own token's initiative, and
   * next when it's their own turn (ending it). use (id, use: { action?, bonus?, reaction? }): tick off or
   * give back what a token used this turn (the DM any, a player their own); a token gets them all back as
   * its turn starts (its reaction too). Attacks from the map tick them off by themselves (routes/attacks.js).
   * let-go (id, target?): the DM, or its player, passes on the opportunity attack a move gave that token.
   * Rolls are d20 + the token's initiative modifier, by the server.
   * Returns { map, rolls: [{ id, name, d20, mod, total }] }.
   */
  /**
   * turn.end (whose turn it was), round.start and turn.start for modules; returns what they did, in words.
   * `endedId`: the token whose turn just ended (null when none had started).
   */
  const turnModules = (a, map, roundBefore, endedId, by) => {
    const sheetOf = sheetsFor({ sheets, store }, a.cid);
    const notes = [];
    const table = (res) => notes.push(...res.notes.filter((n) => n.to === 'table').map((n) => `${n.name}: ${n.text}`));
    const doIt = (res, fx) => {
      notes.push(...applyToMap({ maps, cid: a.cid, mapId: map.id, actions: res.actions, fx, by }));
      notes.push(...applyInitiative({ maps }, a.cid, map.id, res.actions, fx, by));
    };
    const ended = endedId != null ? map.tokens.find((t) => t.id === endedId) : null;
    if (ended) {
      const fx = { creature: tokenFacts(map, ended, { sheetOf }), combat: fightFacts(map, sheetOf), map: mapFacts(map) };
      const res = modules.emit(a.cid, 'turn.end', fx, { by });
      table(res);
      doIt(res, fx);
      map = maps.get(a.cid, map.id);
    }
    const turnToken = map.tokens.find((t) => t.id === map.combat?.turn);
    const creature = turnToken ? tokenFacts(map, turnToken, { sheetOf }) : null;
    const combat = fightFacts(map, sheetOf);
    if (map.combat && map.combat.round > roundBefore) table(modules.emit(a.cid, 'round.start', { combat, map: mapFacts(map) }, { by }));
    if (creature) {
      const fx = { creature, combat, map: mapFacts(map) };
      const res = modules.emit(a.cid, 'turn.start', fx, { by });
      table(res);
      doIt(res, fx);
    }
    return notes;
  };

  app.post('/campaigns/:cid/maps/:mid/combat', async (request) => {
    const a = access(request);
    const { map, view } = viewableMap(request);
    const body = z
      .object({
        action: z.enum(['start', 'end', 'next', 'prev', 'add', 'remove', 'roll', 'set', 'surprise', 'use', 'delay', 'act', 'ready', 'lair', 'let-go']),
        // lair: lair actions on initiative 20 on or off.
        on: z.boolean().optional(),
        // let-go: the opportunity attack this token was offered on `target` (or all of them) isn't taken.
        target: z.string().max(20).optional(),
        // start: creatures of one kind share an initiative roll.
        group: z.boolean().optional(),
        // ready: what it's waiting for ("when the door opens, I shoot"); empty takes it off.
        text: z.string().max(120).optional(),
        ids: z.array(z.string().max(20)).max(MAX_TOKENS).optional(),
        // start: who's caught by surprise; surprise (the DM): this token is (true) or isn't (false).
        surprised: z.union([z.array(z.string().max(20)).max(MAX_TOKENS), z.boolean()]).optional(),
        id: z.string().max(20).optional(),
        init: z.number().int().min(-20).max(99).optional(),
        // use: tick (true) or untick what it has used this turn: { action: true, reaction: false }.
        use: z.object(Object.fromEntries(TURN_USES.map((u) => [u, z.boolean().optional()]))).optional(),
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
      // A player ticks off their own token's action, bonus action and reaction (their companions' too).
      const ownUse = ['use', 'let-go'].includes(body.action) && token && ownToken(token, request.user.id);
      // Delay and Ready on their own token's turn; Act for their own token that's holding its turn back.
      const onTurn = own && combat.turn === token.id;
      const ownMove = (['delay', 'ready'].includes(body.action) && onTurn) || (body.action === 'act' && own);
      if (!((body.action === 'roll' || body.action === 'set') && own) && !ownTurn && !ownUse && !ownMove) {
        throw new AuthError(body.action === 'next' ? "It isn't your turn." : 'Only the DM can do that', 403);
      }
    }
    if (['set', 'remove', 'surprise', 'use', 'delay', 'act', 'ready', 'let-go'].includes(body.action) && !token) throw new BadRequestError('Which token?');
    const entryOf = (id) => combat?.entries.find((e) => e.id === id);
    if (body.action === 'delay' && combat.turn !== token.id) throw new BadRequestError(`It isn't ${token.name}'s turn.`);
    if (body.action === 'act' && !entryOf(token.id)?.delayed) throw new BadRequestError(`${token.name} isn't holding its turn back.`);
    if (body.action === 'surprise' && combat.round > 1) throw new BadRequestError('Surprise only counts in the first round.');
    if (body.action === 'use' && !body.use) throw new BadRequestError('What did they use?');
    if (body.action === 'set' && body.init === undefined) throw new BadRequestError('What did they roll?');
    if (token && ['roll', 'set', 'remove', 'surprise', 'use', 'delay', 'act', 'ready'].includes(body.action) && !combat.entries.some((e) => e.id === token.id)) {
      throw new BadRequestError(`${token.name} isn't in the fight.`);
    }
    if ((body.action === 'next' || body.action === 'prev') && !stepTurn(combat, 1)) throw new BadRequestError('Roll initiative first.');
    // Players roll once; the DM can roll again.
    if (!dm && body.action === 'roll' && combat.entries.find((e) => e.id === token.id)?.init != null) throw new BadRequestError('You already rolled initiative.');

    // The edition only matters when someone is surprised (looking it up can wait on the books).
    const surprise = (Array.isArray(body.surprised) && body.surprised.length) || combat?.entries.some((e) => e.surprised);
    const edition = surprise ? await editions.of(a.cid) : '2014';
    const rolls = [];
    const roll = (m, entry) => rolls.push(rollEntry(sheets, a.cid, m, entry, edition));
    let skipped = [];
    let setOne = null;
    const reasons = { start: 'fight started', end: 'fight ended', next: 'next turn', prev: 'previous turn', use: 'turn: used', delay: 'turn held back', act: 'acts now', ready: 'readied', lair: 'lair actions', 'let-go': 'no opportunity attack' };
    // Recharge rolls at the start of a creature's turn (monster-actions.js), for the DM.
    const recharge = [];
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.action === 'start') {
        rolls.push(...beginFight(sheets, a.cid, m, body.ids ?? null, { surprised: Array.isArray(body.surprised) ? body.surprised : [], edition, grouped: !!body.group }));
      } else if (body.action === 'end') {
        // Timed effects last only as long as the fight (their conditions come off with them).
        endAllTimed(m);
        m.combat = null;
      } else if (body.action === 'next' || body.action === 'prev') {
        // Monsters and NPCs at 0 hit points are passed over (the DM can switch that off: settings → dying).
        const skip = store.getSettings(a.cid).dying.skip ? (id) => outOfFight(m.tokens.find((t) => t.id === id)) : null;
        if (body.action === 'prev') Object.assign(m.combat, stepTurn(m.combat, -1, skip));
        else {
          // Surprise: the turn that ends is over its surprise; under 2014 rules a surprised creature's first turn is passed over.
          const ending = m.combat.turn;
          const at = nextTurnPastSurprise(m.combat, edition, skip);
          skipped = at.skipped;
          Object.assign(m.combat, { round: at.round, turn: at.turn });
          surpriseOver(m.combat, [...(ending ? [ending] : []), ...skipped]);
          // A readied action lasts until the start of its next turn.
          const now = m.combat.entries.find((e) => e.id === m.combat.turn);
          if (now) delete now.ready;
        }
        // A new turn: its token hasn't moved yet, and has its action, bonus action and reaction back.
        if (body.action === 'next') for (const e of m.combat.entries) if (e.id === m.combat.turn) Object.assign(e, { moved: 0, used: [] });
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
        if (token) for (const e of which) roll(m, e);
        else rolls.push(...rollNpcs(sheets, a.cid, m, which, edition));
      } else if (body.action === 'delay') {
        // Holds its turn back: out of the order until it acts; the turn goes on (passing over surprised ones as Next does).
        const at = nextTurnPastSurprise(m.combat, edition);
        const e = m.combat.entries.find((x) => x.id === token.id);
        if (at.turn === token.id) {
          Object.assign(m.combat, { turn: null }); // alone in the fight: nobody's turn until it acts
        } else {
          Object.assign(m.combat, { round: at.round, turn: at.turn });
          surpriseOver(m.combat, [token.id, ...at.skipped]);
          const now = m.combat.entries.find((x) => x.id === m.combat.turn);
          if (now) delete now.ready;
          for (const x of m.combat.entries) if (x.id === m.combat.turn) Object.assign(x, { moved: 0, used: [] });
        }
        e.delayed = true;
      } else if (body.action === 'act') {
        // Its turn comes straight after the one now; it keeps that place in later rounds.
        const e = m.combat.entries.find((x) => x.id === token.id);
        Object.assign(e, actAfterTurn(m.combat, token.id));
        delete e.delayed;
        if (m.combat.turn == null) m.combat.turn = token.id;
      } else if (body.action === 'ready') {
        const e = m.combat.entries.find((x) => x.id === token.id);
        if (body.text?.trim()) e.ready = body.text.trim();
        else delete e.ready;
      } else if (body.action === 'let-go') {
        m.combat.provoked = (m.combat.provoked ?? []).filter((p) => p.by !== token.id || (body.target && p.target !== body.target));
      } else if (body.action === 'use') {
        const e = m.combat.entries.find((x) => x.id === token.id);
        const used = new Set(e.used ?? []);
        for (const [u, on] of Object.entries(body.use)) if (on === true) used.add(u); else if (on === false) used.delete(u);
        e.used = TURN_USES.filter((u) => used.has(u));
      } else if (body.action === 'surprise') {
        const e = m.combat.entries.find((x) => x.id === token.id);
        if (body.surprised === true) e.surprised = true;
        else delete e.surprised;
      } else if (body.action === 'set') {
        const mod = initiativeMod(sheets, a.cid, token);
        Object.assign(m.combat.entries.find((e) => e.id === token.id), { init: body.init, mod });
        setOne = { id: token.id, d20: null, mod, total: body.init, by: 'set' };
      }
    }, { by: request.user.id, reason: reasons[body.action] ?? 'initiative' });
    // Campaign modules: the turn that ended, a new round, then the new turn's creature (regeneration, ongoing
    // damage, morale…); a fight starting or ending, and initiative rolled or set.
    const notes = [];
    // First the end of the last turn and the start of the new one: saves again, ongoing damage, timed effects
    // running out (routes/turns.js).
    // Delay hands the turn on too: the new turn starts (the one held back hasn't ended a turn).
    const turned = body.action === 'next' || (body.action === 'delay' && saved.combat?.turn != null && saved.combat.turn !== combat.turn);
    const endedTurn = body.action === 'next' ? combat.turn ?? null : null;
    if (turned && r.turnMoments) {
      notes.push(...await r.turnMoments({ a, mapId: map.id, from: endedTurn, to: saved.combat?.turn ?? null, roundUp: (saved.combat?.round ?? 0) > combat.round, by: request.user.id }));
    }
    if (modules) {
      if (turned) notes.push(...turnModules(a, maps.get(a.cid, map.id), combat.round, endedTurn, request.user.id));
      const heard = { started: body.action === 'start', ended: body.action === 'end' ? { round: combat.round, turn: null, count: combat.entries.length } : null, rolls: [...rolls.map((x) => ({ ...x, by: 'roll' })), ...(setOne ? [setOne] : [])] };
      if (heard.started || heard.ended || heard.rolls.length) notes.push(...fightModules({ maps, sheets, store, modules }, a.cid, map.id, heard, request.user.id));
    }
    const latest = notes.length || turned ? maps.get(a.cid, map.id) : saved;
    // Passed over for surprise (2014): said in words, by the names this viewer sees.
    const view2 = maps.view(latest, a);
    const skippedNames = skipped.map((id) => view2.tokens.find((t) => t.id === id)?.name).filter(Boolean);
    if (skippedNames.length) notes.unshift(`Surprised, so no turn this round: ${skippedNames.join(', ')}`);
    return { map: view2, rolls, ...(notes.length && { notes }), ...(dm && recharge.length && { recharge }) };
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
