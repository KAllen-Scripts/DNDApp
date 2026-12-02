/**
 * Rolls the DM calls for (table/roll-calls.js): the DM asks chosen players or everyone for a check, skill
 * check or save, with a DC shown, hidden or left out; each player rolls it from their sheet with one tap
 * (the server works out the roll from the sheet, as the sheet's own button would); results come back to
 * the DM in one list, live.
 */
import { z } from 'zod';
import { ROLL_MODES } from '@dndapp/shared/dice.js';
import { ABILITIES, SKILLS, computeSheet } from '@dndapp/shared/sheet.js';
import { CALL_KINDS, callTest, combineModes, validCall } from '@dndapp/shared/roll-calls.js';
import { AuthError } from '../auth.js';
import { BadRequestError } from '../store.js';
import { rollTest } from './table.js';

export function registerRollCalls(app, r) {
  const { access, editions, rollCalls, sheets, store } = r;
  if (!rollCalls) return;

  /** The latest roll calls you may see (the DM: every one; a player: the ones they were asked for), newest first. */
  app.get('/campaigns/:cid/roll-calls', async (request) => {
    const a = access(request);
    return { calls: rollCalls.list(a.cid, a).map((c) => rollCalls.view(c, a)) };
  });

  /**
   * Call for a roll (DM): { kind: check | save | skill, ability (check, save), skill (skill), dc?, hide_dc?,
   * mode? (advantage or disadvantage for everyone), visibility? (party, or dm: only the DM sees the rolls),
   * to: "everyone" | [player ids] }. The players asked get a prompt live.
   */
  app.post('/campaigns/:cid/roll-calls', async (request, reply) => {
    const a = access(request, { dm: true });
    const body = z
      .object({
        kind: z.enum(CALL_KINDS),
        ability: z.enum(ABILITIES).optional(),
        skill: z.enum(Object.keys(SKILLS)).optional(),
        dc: z.number().int().min(1).max(40).nullable().default(null),
        hide_dc: z.boolean().default(false),
        mode: z.enum(ROLL_MODES).default('normal'),
        visibility: z.enum(['party', 'dm']).default('party'),
        to: z.union([z.literal('everyone'), z.array(z.number().int()).max(100)]).default('everyone'),
      })
      .parse(request.body ?? {});
    if (!validCall(body)) throw new BadRequestError(body.kind === 'skill' ? 'Pick a skill.' : 'Pick an ability.');
    const test = body.kind === 'skill' ? { ability: null } : { skill: null };
    const call = rollCalls.create(a.cid, { ...body, ...test, by: request.user.id });
    reply.status(201);
    return rollCalls.view(call, a);
  });

  /** Put a call away (DM): players' prompts go; the results stay in the list. */
  app.post('/campaigns/:cid/roll-calls/:id/close', async (request) => {
    const a = access(request, { dm: true });
    return rollCalls.view(rollCalls.close(a.cid, request.params.id), a);
  });

  /**
   * Roll for a call you were asked for: { mode? } (your own advantage or disadvantage, Shift- or Alt-click
   * or the Next d20 buttons). The server rolls what your sheet would (its bonus, Reliable Talent,
   * exhaustion, advantage and disadvantage from the sheet, the DM's for everyone; any of each cancel out),
   * shared as the DM chose, and campaign modules hear it as a check. Returns what POST /roll returns, plus
   * `call` (the call as you see it now).
   */
  app.post('/campaigns/:cid/roll-calls/:id/roll', async (request) => {
    const a = access(request);
    if (a.membership?.role !== 'player') throw new AuthError('Only players roll for a roll call', 403);
    const { mode } = z.object({ mode: z.enum(ROLL_MODES).optional() }).parse(request.body ?? {});
    const call = rollCalls.get(a.cid, request.params.id);
    rollCalls.canAnswer(call, a.userId);
    const { sheet, version } = sheets.get(a.cid, a.userId);
    const edition = await editions.of(a.cid);
    const calc = computeSheet(sheet, { ...store.getSettings(a.cid), edition });
    const t = callTest(calc, sheet, call);
    const combined = combineModes({
      advantage: [t.advantage, call.mode === 'advantage' && 'the DM', mode === 'advantage' && 'you'],
      disadvantage: [t.disadvantage, call.mode === 'disadvantage' && 'the DM', mode === 'disadvantage' && 'you'],
    });
    const label = [t.label, combined.note && `(${combined.note})`, !version && '(no character sheet yet)'].filter(Boolean).join(' ');
    const { result, notes } = rollTest(r, a, { notation: t.notation, mode: combined.mode, label, visibility: call.visibility, test: t.test, edition });
    const answered = rollCalls.answer(a.cid, call.id, a.userId, result);
    return { ...result, call: rollCalls.view(answered, a), ...(notes.length && { modules: notes }) };
  });
}
