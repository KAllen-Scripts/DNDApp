/**
 * Rests and hit dice: players spend hit dice and take short rests on their own sheet; the DM calls short and
 * long rests for the party. The rules are in shared/sheet.js, the work in rests.js.
 */
import { z } from 'zod';
import { AuthError } from '../auth.js';
import { BadRequestError } from '../store.js';
import { HIT_DIE_SIZES } from '@dndapp/shared/sheet.js';
import { ROLL_MODES } from '@dndapp/shared/dice.js';
import { scrollSpellName } from '@dndapp/shared/gear.js';
import { ROLL_VISIBILITY } from '../table/rolls.js';
import { REST_KINDS } from '../sheets/rests.js';
import { characterFacts, spellFacts } from '../modules/facts.js';
import { spendDays, normalizeDowntime, MAX_DOWNTIME_DAYS } from '@dndapp/shared/downtime.js';
import { payCoins, formatPrice } from '@dndapp/shared/coins.js';

export function registerRests(app, r) {
  const { access, modules, rests, sheets, spells, store } = r;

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
   * Cast a cantrip, or a ritual spell as a ritual, from your sheet: { id, ritual? }. It spends nothing; campaign
   * modules hear it (spell.cast). 400 for a spell of 1st level or higher unless `ritual` is true and the spell is
   * marked a ritual (otherwise that's /sheet/spells/cast). Returns { level, ritual }.
   */
  app.post('/campaigns/:cid/sheet/spells/cantrip', async (request) => {
    const { cid } = player(request);
    const { id, ritual } = z.object({ id: z.string().min(1).max(64), ritual: z.boolean().default(false) }).parse(request.body);
    const spell = (sheets.get(cid, request.user.id).sheet.spells ?? []).find((s) => s.id === id);
    if (!spell) throw new BadRequestError("That spell isn't on your sheet any more.");
    const level = Number(spell.level) || 0;
    if (level >= 1 && !(ritual && spell.ritual)) throw new BadRequestError(ritual ? `${spell.name} isn't a ritual: cast it with a slot.` : `${spell.name} isn't a cantrip: cast it with a slot.`);
    if (level >= 1) rests.spellCast(cid, request.user.id, spell);
    if (modules) modules.emit(cid, 'spell.cast', { creature: characterFacts({ sheets, store }, cid, request.user.id), spell: spellFacts(spell, level, 'sheet'), map: null }, { by: request.user.id });
    return { level, ritual: level >= 1 };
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

  /**
   * Read a spell scroll from your inventory: { id (the inventory line), visibility? }. The spell is read from
   * the line's name ("Spell Scroll (Fireball)") and looked up; above what you can cast, the server rolls the
   * ability check. The scroll is used up. Returns { spell, cast, check, dc, attack, sheet, version, updated_at };
   * the page rolls the spell with the scroll's DC and attack bonus.
   */
  app.post('/campaigns/:cid/sheet/gear/scroll', async (request) => {
    const { cid } = player(request);
    const { id, visibility } = z.object({ id: z.string().min(1).max(64), visibility: z.enum(ROLL_VISIBILITY).default('party') }).parse(request.body);
    const line = (sheets.get(cid, request.user.id).sheet.inventory ?? []).find((g) => g.id === id);
    if (!line) throw new BadRequestError("That item isn't in your inventory any more.");
    const name = scrollSpellName(line.name);
    if (!name) throw new BadRequestError(`Name the spell in the scroll's name, like "Spell Scroll (Fireball)".`);
    const spell = spells ? await spells.lookup(name, { campaignId: cid, userId: request.user.id }).catch(() => null) : null;
    if (!spell) throw new BadRequestError(`Couldn't find the spell ${name}. Check the scroll's name.`);
    const out = await rests.readScroll(cid, request.user.id, id, spell, { visibility });
    if (modules && out.cast) modules.emit(cid, 'spell.cast', { creature: characterFacts({ sheets, store }, cid, request.user.id), spell: spellFacts(spell, spell.level, 'sheet'), map: null }, { by: request.user.id });
    return out;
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

  // ---------- downtime (shared/downtime.js) ----------

  /**
   * Spend banked downtime days on one of your projects: { project (its id), days, pay?: true }. With pay, the
   * project's gold for those days comes out of your coins (400 if you can't pay). Returns { days, cost_gp,
   * paid, sheet, version, updated_at }.
   */
  app.post('/campaigns/:cid/sheet/downtime/spend', async (request) => {
    const { cid } = player(request);
    const { project, days, pay } = z.object({ project: z.string().min(1).max(16), days: z.number().int().min(1).max(MAX_DOWNTIME_DAYS), pay: z.boolean().default(true) }).strict().parse(request.body);
    const current = sheets.get(cid, request.user.id);
    const res = spendDays(current.sheet.downtime, project, days);
    if (res.error) throw new BadRequestError(res.error);
    let coins = current.sheet.coins;
    if (pay && res.cost_gp) {
      coins = payCoins(coins, res.cost_gp * 100);
      if (!coins) throw new BadRequestError(`That costs ${formatPrice(res.cost_gp * 100)}, more than you have. Untick paying from your coins to pay another way.`);
    }
    const name = res.downtime.projects.find((x) => x.id === project).name;
    const saved = sheets.save(cid, request.user.id, { ...current.sheet, downtime: res.downtime, coins }, { reason: `downtime: ${res.days} day${res.days === 1 ? '' : 's'} on ${name}${pay && res.cost_gp ? ` (paid ${res.cost_gp} gp)` : ''}` });
    return { days: res.days, cost_gp: res.cost_gp, paid: pay && res.cost_gp > 0, ...saved };
  });

  /**
   * The DM gives downtime days: { days, to?: "everyone" | [player ids], reason? }. Each player's sheet banks them
   * (saved with the reason); players with no sheet yet are skipped. Returns { given: [user ids], skipped }.
   */
  app.post('/campaigns/:cid/downtime', async (request) => {
    const a = access(request, { dm: true });
    const { days, to, reason } = z.object({
      days: z.number().int().min(1).max(3650),
      to: z.union([z.literal('everyone'), z.array(z.number().int()).min(1).max(100)]).default('everyone'),
      reason: z.string().max(200).default(''),
    }).strict().parse(request.body);
    const players = store.roster(a.cid).filter((m) => m.role === 'player').map((m) => m.user_id);
    const ids = to === 'everyone' ? players : [...new Set(to)];
    for (const id of ids) if (!players.includes(id)) throw new BadRequestError(`User ${id} isn't a player in this campaign.`);
    const given = [];
    const skipped = [];
    for (const uid of ids) {
      const current = sheets.get(a.cid, uid);
      if (!current.version) { skipped.push(uid); continue; }
      const downtime = normalizeDowntime(current.sheet.downtime);
      downtime.days = Math.min(MAX_DOWNTIME_DAYS, downtime.days + days);
      sheets.save(a.cid, uid, { ...current.sheet, downtime }, { by: request.user.id, reason: `${days} downtime day${days === 1 ? '' : 's'} from the DM${reason.trim() ? `: ${reason.trim()}` : ''}` });
      given.push(uid);
    }
    return { days, given, skipped };
  });
}
