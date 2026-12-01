/**
 * Start and end of turn in a fight (SPEC docs/spec/map-combat.md "Start and end of turn"): timed effects put on
 * tokens by hand (Dodge, Shield, burning…) or by an attack (Vex, Sap, Slow, Acid Arrow), and what happens on a
 * creature's turn: the save again (Hold Person), damage (Phantasmal Killer, burning), effects running out. The
 * turn order's Next turn calls r.turnMoments (routes/combat.js); the server rolls everything, and each roll
 * leaves a card in the map's attack log.
 */
import { z } from 'zod';
import { parseRoll, rollDice } from '@dndapp/shared/dice.js';
import { CONDITIONS, ownToken } from '@dndapp/shared/map.js';
import { ABILITY_NAMES } from '@dndapp/shared/sheet.js';
import { afterDefenses, rollToEnd } from '@dndapp/shared/attacks.js';
import { leaveMapSpell } from '@dndapp/shared/spell-effects.js';
import { TIMED_PRESETS, addTimed, countDown, endTimed, turnMoment, untilLeft } from '@dndapp/shared/turn-effects.js';
import { AuthError } from '../auth.js';
import { BadRequestError, NotFoundError } from '../store.js';
import { newTokenId } from '../maps/store.js';

const ABILITY = z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']);
const AT = z.enum(['start', 'end']);
const TIMED = z.object({
  on: z.string().max(20),
  by: z.string().max(20).nullable().optional(),
  preset: z.enum(Object.keys(TIMED_PRESETS)).optional(),
  name: z.string().trim().max(60).optional(),
  note: z.string().trim().max(200).optional(),
  condition: z.enum(['', ...CONDITIONS.filter((c) => c !== 'concentrating')]).optional(),
  // Lasts until the start or end of `of`'s turn (default: whoever it's by), `turns` of them; null: until saved off or ended.
  until: z.object({ at: AT, of: z.string().max(20).nullable().optional(), turns: z.number().int().min(1).max(100).default(1) }).nullable().optional(),
  save: z.object({ at: AT, ability: ABILITY, dc: z.number().int().min(1).max(40) }).nullable().optional(),
  damage: z.object({ at: AT, dice: z.string().trim().regex(/^\d{1,2}d\d{1,3}(?:[+-]\d{1,3})?$|^\d{1,3}$/), type: z.string().trim().max(20).default(''), save: z.union([ABILITY, z.literal('')]).default(''), dc: z.number().int().min(1).max(40).optional() }).nullable().optional(),
});

export function registerTurns(app, r) {
  const { access, editions, maps, viewableMap } = r;
  const random = r.random;
  const rollTotal = (dice) => rollDice(parseRoll(String(dice)), { mode: 'normal', random }).total;

  /**
   * Put a timed effect on a token: { on, by?, preset?, name?, note?, condition?, until?, save?, damage? }. A
   * preset fills in what isn't given (Dodge lasts until the start of its own next turn). The DM: on anyone. A
   * player: on a token they see, when it or the one whose turns time it is theirs (Dodge on themselves, Sap on
   * the goblin they hit). Returns { map, timed }.
   */
  app.post('/campaigns/:cid/maps/:mid/timed', async (request) => {
    const a = access(request);
    const { map, view } = viewableMap(request);
    const dm = a.role === 'dm';
    const body = TIMED.parse(request.body ?? {});
    const tokens = dm ? map.tokens : view.tokens;
    const on = tokens.find((t) => t.id === body.on);
    if (!on) throw new NotFoundError('No such token');
    const preset = body.preset ? TIMED_PRESETS[body.preset] : null;
    const byId = body.by === undefined ? (preset?.self || !preset ? on.id : null) : body.by;
    const by = byId ? tokens.find((t) => t.id === byId) : null;
    if (byId && !by) throw new NotFoundError('No such token');
    if (!dm && !ownToken(on, a.userId) && !(by && ownToken(by, a.userId))) throw new AuthError('Only the DM, or whoever controls one of them, can do that.', 403);
    const name = body.name || preset?.name || '';
    if (!name) throw new BadRequestError('Name the effect.');
    let until = null;
    if (body.until !== null) {
      const u = body.until ?? (preset?.until ? { at: preset.until, of: by?.id ?? on.id, turns: 1 } : null);
      if (u) {
        const of = u.of === undefined ? by?.id ?? on.id : u.of;
        if (of && !tokens.some((t) => t.id === of)) throw new NotFoundError('No such token');
        until = { at: u.at, of: of ?? null, left: untilLeft({ at: u.at, of, turns: u.turns ?? 1, thisTurn: !!preset?.thisTurn }, map.combat) };
      }
    }
    const save = body.save === undefined ? (preset?.save ?? null) : body.save;
    const damage = body.damage === undefined ? (preset?.damage ?? null) : body.damage;
    if (!until && !save && !damage) throw new BadRequestError('Say how it ends: on someone’s turn, or with a save.');
    const id = newTokenId();
    const saved = maps.change(a.cid, map.id, (m) => {
      addTimed(m, { id, name, note: body.note ?? preset?.note ?? '', on: on.id, by: by?.id ?? null, user_id: a.userId, condition: body.condition ?? preset?.condition ?? '', until, save, damage, spell: null });
    }, { by: a.userId, reason: `timed effect: ${name} on ${on.name}` });
    const out = maps.view(saved, a);
    return { map: out, timed: (out.timed ?? []).find((x) => x.id === id) ?? null };
  });

  /** End a timed effect early: the DM, whoever put it on, or whoever controls the token it's on or whose turns time it. */
  app.delete('/campaigns/:cid/maps/:mid/timed/:id', async (request) => {
    const a = access(request);
    const { map, view } = viewableMap(request);
    const dm = a.role === 'dm';
    const x = (map.timed ?? []).find((e) => e.id === request.params.id);
    if (!x || (!dm && !(view.timed ?? []).some((e) => e.id === x.id))) throw new NotFoundError('No such effect');
    const mine = (id) => { const t = map.tokens.find((tk) => tk.id === id); return t && ownToken(t, a.userId); };
    if (!dm && x.user_id !== a.userId && !mine(x.on) && !mine(x.by)) throw new AuthError('Only the DM, or whoever it’s on, can end it.', 403);
    const saved = maps.change(a.cid, map.id, (m) => { endTimed(m, x.id); }, { by: a.userId, reason: `timed effect ended: ${x.name}` });
    return { map: maps.view(saved, a), ended: x.name };
  });

  /**
   * A turn passed (Next turn): the end of `from`'s turn, a new round when `roundUp`, then the start of `to`'s
   * turn. Saves and damage due then are rolled (cards in the attack log), and timed effects that run out end.
   * Returns notes, in words, for the table.
   */
  r.turnMoments = async ({ a, mapId, from, to, roundUp, by }) => {
    const h = r.attackHelpers;
    if (!h) return [];
    const edition = await editions.of(a.cid);
    const notes = [];
    const later = [];
    maps.change(a.cid, mapId, (m) => {
      const card = (token, action, target) => {
        m.attacks = [...(m.attacks ?? []), {
          id: newTokenId(), at: new Date().toISOString(), by, status: 'done',
          attacker: { id: token.id, name: token.name, kind: token.kind },
          action: { dice: '', riders: [], slot: null, used: null, dc: null, save: '', ...action },
          template: null, spell: null,
          targets: [{ id: token.id, name: token.name, kind: token.kind, ac: null, hit: null, crit: false, rolled: [], amount: 0, status: 'none', change: null, before: null, after: null, concentration: null, notes: [], ...target }],
        }];
      };
      const saveRoll = (token, ability, dc) => rollToEnd({ target: { name: token.name, conditions: token.conditions, ...h.defensesOf(a.cid, token, edition) }, ability, dc, random });
      const saveOf = (roll, dc) => ({ ability: roll.ability, d20: roll.d20, bonus: roll.bonus, total: roll.total, dc, success: roll.success, auto_fail: roll.auto_fail, check: false });

      const moment = (at, tokenId) => {
        const due = turnMoment(m, at, tokenId);
        const token = m.tokens.find((t) => t.id === tokenId);
        if (token) {
          // Damage first (burning at the start of its turn), then the save to shake it off.
          for (const d of due.damage) {
            const defenses = h.defensesOf(a.cid, token, edition);
            const roll = d.save && d.dc ? saveRoll(token, d.save, d.dc) : null;
            const rolled = roll?.success ? 0 : rollTotal(d.dice);
            const { amount, note } = afterDefenses(rolled, d.type, defenses, { magical: !!d.spell });
            const t = { amount, rolled: [], notes: [`${d.dice}${d.type ? ` ${d.type}` : ''} at the ${at} of its turn`, ...(note ? [note] : [])] };
            if (roll) t.save = saveOf(roll, d.dc);
            if (amount > 0) {
              Object.assign(t, h.applyHp(a.cid, m, token, amount, { later, reason: `took ${amount} damage from ${d.name} at the ${at} of their turn`, by }), { status: 'applied' });
              t.concentration = h.concentration(m, token, defenses, amount, !!h.sheetOf(a.cid, token));
              if (t.note) t.notes.push(t.note);
              delete t.note;
            }
            card(token, { name: `${d.name}: ${at} of turn`, kind: d.save ? 'save' : 'auto', dc: d.dc ?? null, save: d.save || '', dice: d.dice }, t);
            notes.push(roll?.success ? `${token.name} saves against ${d.name} (${roll.total} against DC ${d.dc}): no damage` : `${token.name} takes ${amount} ${d.type || ''} damage from ${d.name}`.replace(/\s+/g, ' '));
            if (d.once && d.timed) endTimed(m, d.timed);
          }
          for (const s of due.saves) {
            // Still under it (the damage above may have ended it)?
            if (s.spell && !(m.spells ?? []).some((sp) => sp.id === s.spell && sp.affected.some((x) => x.id === token.id))) continue;
            if (s.timed && !(m.timed ?? []).some((x) => x.id === s.timed)) continue;
            const roll = saveRoll(token, s.ability, s.dc);
            let ended = null;
            if (roll.success) ended = s.spell ? leaveMapSpell(m, s.spell, token.id) : (endTimed(m, s.timed), null);
            card(token, { name: `${s.name}: saving again`, kind: 'break', dc: s.dc, save: s.ability }, {
              save: saveOf(roll, s.dc),
              notes: [roll.success ? `free of ${s.name}` : `still under ${s.name}`, ...(ended ? [`${ended} ends`] : [])],
            });
            notes.push(`${token.name}: ${ABILITY_NAMES[s.ability]} save ${roll.total} against DC ${s.dc}, ${roll.success ? `free of ${s.name}` : `still under ${s.name}`}`);
          }
        }
        for (const x of countDown(m, at, tokenId)) notes.push(`${x.name} on ${m.tokens.find((t) => t.id === x.on)?.name ?? 'someone'} ends`);
      };

      if (from) moment('end', from);
      if (roundUp) for (const x of countDown(m, 'start', null, { roundUp: true })) notes.push(`${x.name} on ${m.tokens.find((t) => t.id === x.on)?.name ?? 'someone'} ends`);
      if (to) moment('start', to);
    }, { by, reason: 'the start and end of a turn' });
    h.saveSheets(a.cid, later);
    return notes;
  };
}
