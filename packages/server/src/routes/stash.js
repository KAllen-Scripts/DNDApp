/**
 * The party stash (items/stash.js): everyone in the campaign sees it; players move things between their own
 * sheet and the stash; the DM adds the DM's items or coins and takes things away.
 */
import { z } from 'zod';
import { COINS, formatPrice, totalCp } from '@dndapp/shared/coins.js';
import { AuthError } from '../auth.js';
import { BadRequestError, NotFoundError } from '../store.js';
import { giveItem } from '../items/store.js';
import { addGear, cleanCoins, takeGear } from '../items/stash.js';

const COIN_BODY = z.object(Object.fromEntries(COINS.map((c) => [c, z.number().int().min(0).max(1e7).optional()])));
const MOVE = z.object({ line: z.string().min(1).max(64).optional(), qty: z.number().int().min(1).max(9999).default(1), coins: COIN_BODY.optional() });

/** "10 gp 5 sp" for coins moved as they are (no change made). */
const coinText = (c) => COINS.filter((k) => c[k]).reverse().map((k) => `${c[k].toLocaleString('en')} ${k}`).join(' ');

export function registerStash(app, r) {
  const { access, db, editions, items, sheets, stashes } = r;

  const view = (s) => ({ name: s.name, coins: s.coins, inventory: s.inventory, worth: formatPrice(totalCp(s.coins)), log: [...s.log].reverse().slice(0, 30), updated_at: s.updated_at || null });

  function player(request) {
    const a = access(request);
    if (a.membership?.role !== 'player') throw new AuthError('Only players move things between their sheet and the stash', 403);
    return a;
  }

  const whoIs = (cid, userId, sheet) => {
    const row = db.prepare('SELECT u.name, m.character_name FROM users u LEFT JOIN memberships m ON m.user_id = u.id AND m.campaign_id = ? WHERE u.id = ?').get(cid, userId);
    return sheet?.name || row?.character_name || row?.name || '';
  };

  /** What `body` asks to move, checked: a line and how many of it, and/or coins. */
  function parseMove(request) {
    const body = MOVE.parse(request.body ?? {});
    const coins = cleanCoins(body.coins ?? {});
    if (!body.line && !totalCp(coins)) throw new BadRequestError('Say what to move: a line, or some coins.');
    return { ...body, coins };
  }

  /** Take coins out of a purse as they are (no change made); null if it doesn't have them. */
  const minus = (purse, coins) => {
    const out = cleanCoins(purse);
    for (const c of COINS) {
      if (out[c] < coins[c]) return null;
      out[c] -= coins[c];
    }
    return out;
  };
  const plus = (purse, coins) => Object.fromEntries(COINS.map((c) => [c, cleanCoins(purse)[c] + coins[c]]));

  /** The stash (everyone in the campaign). */
  app.get('/campaigns/:cid/stash', async (request) => {
    const a = access(request);
    return view(stashes.get(a.cid));
  });

  /**
   * Put things in (players): { line? (one of your inventory's lines), qty?, coins? ({ gp: 10 }, as they are) }.
   * Off your sheet and into the stash, together. Returns { stash, sheet_version }.
   */
  app.post('/campaigns/:cid/stash/put', async (request) => {
    const a = player(request);
    const { line: lid, qty, coins } = parseMove(request);
    const current = sheets.get(a.cid, a.userId);
    let inventory = current.sheet.inventory ?? [];
    const line = lid ? inventory.find((g) => g.id === lid) : null;
    if (lid && !line) throw new NotFoundError("That isn't in your inventory any more.");
    if (line && line.qty < qty) throw new BadRequestError(`You only have ${line.qty} of ${line.name}.`);
    const purse = minus(current.sheet.coins, coins);
    if (!purse) throw new BadRequestError("You don't have those coins.");
    if (line) inventory = takeGear(inventory, line.id, qty);
    const what = [line && `${qty > 1 ? `${qty} × ` : ''}${line.name}`, coinText(coins)].filter(Boolean).join(' and ');
    const saved = sheets.save(a.cid, a.userId, { ...current.sheet, coins: purse, inventory }, { by: a.userId, reason: `put ${what} in the party stash` });
    const stash = stashes.change(a.cid, (s) => ({ ...s, coins: plus(s.coins, coins), inventory: line ? addGear(s.inventory, line, qty) : s.inventory }), {
      by: a.userId, log: [{ user_id: a.userId, who: whoIs(a.cid, a.userId, current.sheet), did: 'put', what }],
    });
    return { stash: view(stash), sheet_version: saved.version };
  });

  /** Take things out (players): { line? (a line of the stash), qty?, coins? }. Into your sheet. Returns { stash, sheet_version }. */
  app.post('/campaigns/:cid/stash/take', async (request) => {
    const a = player(request);
    const { line: lid, qty, coins } = parseMove(request);
    const stash = stashes.get(a.cid);
    const line = lid ? stash.inventory.find((g) => g.id === lid) : null;
    if (lid && !line) throw new NotFoundError('Someone already took that.');
    if (line && line.qty < qty) throw new BadRequestError(`The stash only has ${line.qty} of ${line.name}.`);
    const left = minus(stash.coins, coins);
    if (!left) throw new BadRequestError("The stash doesn't have those coins.");
    const current = sheets.get(a.cid, a.userId);
    const what = [line && `${qty > 1 ? `${qty} × ` : ''}${line.name}`, coinText(coins)].filter(Boolean).join(' and ');
    const saved = sheets.save(a.cid, a.userId, { ...current.sheet, coins: plus(current.sheet.coins, coins), inventory: line ? addGear(current.sheet.inventory, line, qty) : current.sheet.inventory }, {
      by: a.userId, reason: `took ${what} from the party stash`,
    });
    const after = stashes.change(a.cid, (s) => ({ ...s, coins: left, inventory: line ? takeGear(s.inventory, line.id, qty) : s.inventory }), {
      by: a.userId, log: [{ user_id: a.userId, who: whoIs(a.cid, a.userId, current.sheet), did: 'took', what }],
    });
    return { stash: view(after), sheet_version: saved.version };
  });

  /**
   * Add loot (DM): { item? (one of the DM's items, by id), qty?, coins? }. An item the DM marked unidentified
   * goes in as its guise (items/store.js giveItem). Returns the stash.
   */
  app.post('/campaigns/:cid/stash/add', async (request) => {
    const a = access(request, { dm: true });
    const body = z.object({ item: z.string().max(20).optional(), qty: z.number().int().min(1).max(9999).default(1), coins: COIN_BODY.optional() }).parse(request.body ?? {});
    const coins = cleanCoins(body.coins ?? {});
    const x = body.item ? items.get(a.cid, body.item) : null;
    if (!x && !totalCp(coins)) throw new BadRequestError('Say what to add: one of your items, or some coins.');
    const edition = await editions.of(a.cid);
    const what = [x && `${body.qty > 1 ? `${body.qty} × ` : ''}${x.name}${x.unidentified ? ' (unidentified)' : ''}`, coinText(coins)].filter(Boolean).join(' and ');
    const stash = stashes.change(a.cid, (s) => ({ ...s, coins: plus(s.coins, coins), inventory: x ? giveItem(s.inventory, x, body.qty, { edition }) : s.inventory }), {
      by: request.user.id, log: [{ user_id: null, who: 'The DM', did: 'added', what }],
    });
    return view(stash);
  });

  /** Take things away (DM): { line?, qty?, coins? }. Returns the stash. */
  app.post('/campaigns/:cid/stash/remove', async (request) => {
    const a = access(request, { dm: true });
    const { line: lid, qty, coins } = parseMove(request);
    const s = stashes.get(a.cid);
    const line = lid ? s.inventory.find((g) => g.id === lid) : null;
    if (lid && !line) throw new NotFoundError("That isn't in the stash any more.");
    const left = minus(s.coins, coins);
    if (!left) throw new BadRequestError("The stash doesn't have those coins.");
    const n = line ? Math.min(qty, line.qty) : 0;
    const what = [line && `${n > 1 ? `${n} × ` : ''}${line.name}`, coinText(coins)].filter(Boolean).join(' and ');
    return view(stashes.change(a.cid, (next) => ({ ...next, coins: left, inventory: line ? takeGear(next.inventory, line.id, n) : next.inventory }), {
      by: request.user.id, log: [{ user_id: null, who: 'The DM', did: 'removed', what }],
    }));
  });
}
