/**
 * Giving things (sheets/gifts.js): the DM gives items, coins and XP to players, one or split across the party; a
 * player hands items or coins to another player.
 */
import { z } from 'zod';
import { COINS } from '@dndapp/shared/coins.js';
import { AuthError } from '../auth.js';

const COINS_IN = z.object(Object.fromEntries(COINS.map((c) => [c, z.number().int().min(0).max(10_000_000).default(0)]))).partial().default({});
const REASON = z.string().trim().max(200).default('');

export function registerGifts(app, r) {
  const { access, gifts } = r;

  /** Who you can give to: the players (characters' names), you left out. */
  app.get('/campaigns/:cid/party', async (request) => {
    const a = access(request);
    return { players: gifts.party(a.cid, a) };
  });

  /**
   * The DM gives (DM): { to: [player ids] | "everyone", split?, coins?: { cp, sp, ep, gp, pp }, xp?, items?: [{ item
   * (the DM's item's id) | name, text?, qty? }], reason? }. Without split each player gets all of it; with split it's
   * shared out. Every sheet changes, saved with the reason; the players hear it live. Returns { given: [...] }.
   */
  app.post('/campaigns/:cid/gifts', async (request, reply) => {
    const a = access(request, { dm: true });
    const body = z
      .object({
        to: z.union([z.literal('everyone'), z.array(z.number().int()).min(1).max(100)]),
        split: z.boolean().default(false),
        coins: COINS_IN,
        xp: z.number().int().min(0).max(10_000_000).default(0),
        items: z.array(z.union([
          z.object({ item: z.string().min(1).max(64), qty: z.number().int().min(1).max(999).default(1) }),
          z.object({ name: z.string().trim().min(1).max(80), text: z.string().max(2000).default(''), qty: z.number().int().min(1).max(999).default(1) }),
        ])).max(50).default([]),
        reason: REASON,
      })
      .parse(request.body ?? {});
    const to = body.to === 'everyone' ? gifts.party(a.cid, { userId: null }).map((p) => p.id) : body.to;
    const out = await gifts.dmGive(a.cid, { ...body, to, by: request.user.id });
    reply.status(201);
    return out;
  });

  /**
   * Give to another player (players): { to (their id), coins?: exactly these coins, items?: [{ line (an inventory
   * line's id), qty? }], reason? }. Returns your sheet as saved ({ sheet, version, updated_at, number }), plus { to, text }.
   */
  app.post('/campaigns/:cid/sheet/give', async (request) => {
    const a = access(request);
    if (a.role !== 'player') throw new AuthError('Only players carry things to give. The DM gives from the Give button.', 403);
    const body = z
      .object({
        to: z.number().int(),
        coins: COINS_IN,
        items: z.array(z.object({ line: z.string().min(1).max(64), qty: z.number().int().min(1).max(9999).default(1) })).max(100).default([]),
        reason: REASON,
      })
      .parse(request.body ?? {});
    return gifts.playerGive(a.cid, request.user.id, body);
  });
}
