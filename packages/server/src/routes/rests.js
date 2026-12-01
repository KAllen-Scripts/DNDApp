/**
 * Rests and hit dice: players spend hit dice and take short rests on their own sheet; the DM calls short and
 * long rests for the party. The rules are in shared/sheet.js, the work in rests.js.
 */
import { z } from 'zod';
import { AuthError } from '../auth.js';
import { BadRequestError } from '../store.js';
import { HIT_DIE_SIZES } from '@dndapp/shared/sheet.js';
import { ROLL_MODES } from '@dndapp/shared/dice.js';
import { ROLL_VISIBILITY } from '../table/rolls.js';
import { REST_KINDS } from '../sheets/rests.js';
import { characterFacts, spellFacts } from '../modules/facts.js';

export function registerRests(app, r) {
  const { access, modules, rests, sheets, store } = r;

  /** Campaign modules hear a rest once for each character in it (hero points back on a long rest, slow healing…). */
  const restModules = (cid, kind, userIds, { by, byDm }) => {
    if (!modules) return;
    for (const uid of userIds) {
      try {
        modules.emit(cid, kind === 'long' ? 'rest.long' : 'rest.short', { creature: characterFacts({ sheets, store }, cid, uid), rest: { kind, by_dm: byDm } }, { by });
      } catch (err) {
        if (err?.problems) continue;
        throw err;
      }
    }
  };

  /** Players only: the DM has no sheet. */
  function player(request) {
    const a = access(request);
    if (a.membership?.role !== 'player') throw new AuthError('Only players have hit dice to spend', 403);
    return a;
  }

  /**
   * Spend one of your hit dice: { die: 8, visibility? }. The server rolls the
   * die plus your Constitution modifier (shared like any roll, so the page
   * shows the dice), adds the hit points (up to your maximum) and marks the
   * die spent. Returns the roll as POST /roll does, plus { healed, sheet,
   * version, updated_at }.
   */
  app.post('/campaigns/:cid/sheet/hit-dice', async (request) => {
    const { cid } = player(request);
    const { die, visibility } = z
      .object({ die: z.number().int().refine((d) => HIT_DIE_SIZES.includes(d), 'not a hit die size'), visibility: z.enum(ROLL_VISIBILITY).default('party') })
      .parse(request.body);
    return rests.spendHitDie(cid, request.user.id, die, { visibility });
  });

  /**
   * Roll a death save at 0 hit points: { mode?, visibility? }. The server rolls the d20, ticks the
   * successes or failures (a natural 1 is two failures; a natural 20 brings you back up with 1 hit point)
   * and saves your sheet. Returns the roll as POST /roll does, plus { death_save: { result, words }, sheet,
   * version, updated_at } (death_save null when the DM switched the dying rules off: it's only a roll).
   */
  app.post('/campaigns/:cid/sheet/death-save', async (request) => {
    const { cid } = player(request);
    const { mode, visibility } = z.object({ mode: z.enum(ROLL_MODES).default('normal'), visibility: z.enum(ROLL_VISIBILITY).default('party') }).parse(request.body ?? {});
    return rests.deathSave(cid, request.user.id, { mode, visibility });
  });

  /**
   * Use a class feature the server rolls for: { id: 'second_wind', visibility?,
   * slot? }. Healing ones spend a use (or a spell slot of level `slot`, for
   * Combat Wild Shape), roll their dice (shared like any roll) and add the
   * hit points; Portent rolls its d20s and keeps them on the sheet. Returns
   * what the hit dice route returns.
   */
  app.post('/campaigns/:cid/sheet/features/use', async (request) => {
    const { cid } = player(request);
    const { id, visibility, slot } = z.object({ id: z.string().min(1).max(64), visibility: z.enum(ROLL_VISIBILITY).default('party'), slot: z.number().int().min(1).max(9).optional() }).parse(request.body);
    return rests.useFeature(cid, request.user.id, id, { visibility, slot });
  });

  /**
   * Cast a spell from your sheet: { id (the spell on the sheet), slot? (the
   * slot level; the spell's own if not given) }. Spends the slot (Pact Magic
   * if no ordinary one of that level is left); refused when none is. The page
   * rolls the spell's dice itself. Returns { level, used, sheet, version, updated_at }.
   */
  app.post('/campaigns/:cid/sheet/spells/cast', async (request) => {
    const { cid } = player(request);
    const { id, slot } = z.object({ id: z.string().min(1).max(64), slot: z.number().int().min(1).max(9).optional() }).parse(request.body);
    const cast = await rests.castSpell(cid, request.user.id, id, { slot });
    const spell = (cast.sheet?.spells ?? []).find((s) => s.id === id);
    if (modules && spell) modules.emit(cid, 'spell.cast', { creature: characterFacts({ sheets, store }, cid, request.user.id), spell: spellFacts(spell, cast.level, 'sheet'), map: null }, { by: request.user.id });
    return cast;
  });

  /**
   * Cast a cantrip from your sheet: { id }. It spends nothing; campaign modules hear it (spell.cast). 400 for a
   * spell of 1st level or higher (that's /sheet/spells/cast). Returns { level: 0 }.
   */
  app.post('/campaigns/:cid/sheet/spells/cantrip', async (request) => {
    const { cid } = player(request);
    const { id } = z.object({ id: z.string().min(1).max(64) }).parse(request.body);
    const spell = (sheets.get(cid, request.user.id).sheet.spells ?? []).find((s) => s.id === id);
    if (!spell) throw new BadRequestError("That spell isn't on your sheet any more.");
    if (Number(spell.level) >= 1) throw new BadRequestError(`${spell.name} isn't a cantrip: cast it with a slot.`);
    if (modules) modules.emit(cid, 'spell.cast', { creature: characterFacts({ sheets, store }, cid, request.user.id), spell: spellFacts(spell, 0, 'sheet'), map: null }, { by: request.user.id });
    return { level: 0 };
  });

  /**
   * Drink a potion that heals from your inventory: { id (the inventory line),
   * visibility? }. The server rolls what it heals (shared like any roll), adds
   * the hit points and takes one away. Returns what the hit dice route returns.
   */
  app.post('/campaigns/:cid/sheet/gear/drink', async (request) => {
    const { cid } = player(request);
    const { id, visibility } = z.object({ id: z.string().min(1).max(64), visibility: z.enum(ROLL_VISIBILITY).default('party') }).parse(request.body);
    return rests.drink(cid, request.user.id, id, { visibility });
  });

  /** Take a short rest on your own sheet (Pact Magic slots come back). Returns { sheet, version, updated_at }. */
  app.post('/campaigns/:cid/sheet/short-rest', async (request) => {
    const { cid } = player(request);
    const out = await rests.shortRest(cid, request.user.id);
    restModules(cid, 'short', [request.user.id], { by: request.user.id, byDm: false });
    return out;
  });

  /** The rests the DM called (newest first) and which rules long rests follow (2014 or 2024). */
  app.get('/campaigns/:cid/rests', async (request) => {
    const a = access(request);
    return { edition: await rests.edition(a.cid), rests: rests.list(a.cid).map((rest) => rests.view(rest, a)) };
  });

  /**
   * Call a rest for the party (DM): { kind: short | long, to?: "everyone" | [player ids], clock?: true }.
   * Every sheet in it is changed, and the players hear about it live. With clock, the in-game clock moves
   * on by the rest (an hour for a short rest, 8 hours for a long one), and journeys with it; then the reply
   * has { clock, notes } (what happened on the road meanwhile).
   */
  app.post('/campaigns/:cid/rests', async (request, reply) => {
    const a = access(request, { dm: true });
    const { kind, to, clock } = z
      .object({ kind: z.enum(REST_KINDS), to: z.union([z.literal('everyone'), z.array(z.number().int()).min(1).max(100)]).default('everyone'), clock: z.boolean().default(false) })
      .parse(request.body);
    const rest = await rests.call(a.cid, { kind, to, by: request.user.id });
    restModules(a.cid, kind, rest.user_ids.filter((id) => !rest.skipped.includes(id)), { by: request.user.id, byDm: true });
    // What happened meanwhile on the road (random encounters stop the clock there), for the DM.
    const moved = clock ? r.moveClock(a.cid, r.store.getSettings(a.cid).clock + (kind === 'long' ? 8 * 60 : 60), request.user.id) : null;
    reply.status(201);
    return { ...rests.view(rest, a), ...(moved && { clock: moved.clock, notes: moved.notes }) };
  });
}
