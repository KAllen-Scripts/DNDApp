/**
 * At the table: dice rolls shared live (party, the DM, or only you), handouts the DM gives players, and the
 * live stream that carries them (and the rests the DM calls, routes/rests.js).
 */
import { ROLL_MODES, d20Plus } from '@dndapp/shared/dice.js';
import { z } from 'zod';
import { BadRequestError, NotFoundError } from '../store.js';
import { MAX_HANDOUT_TEXT, canSeeHandout } from '../table/handouts.js';
import { MAX_PICTURE_BYTES } from '../images.js';
import { ROLL_VISIBILITY, canSeeRoll } from '../table/rolls.js';
import { canHearRest } from '../sheets/rests.js';
import { canHearCall } from '../table/roll-calls.js';
import { MAX_CHAT_TEXT, canSeeChat } from '../table/chat.js';
import { sheetInitiative } from './combat.js';
import { characterFacts } from '../modules/facts.js';
import { characterBuffs } from '../maps/buffs.js';
import { buffRoll, combineModes } from '@dndapp/shared/buffs.js';
import { endMapSpell } from '@dndapp/shared/spell-effects.js';

/**
 * What modules said before a check: { mode, add: [amounts for the notation], notes }. Advantage and disadvantage
 * join the roller's own (one of each cancels, 5e's rule), as on an attack.
 */
export function checkBefore(res, mode) {
  let adv = 0;
  let dis = 0;
  const add = [];
  const notes = [];
  for (const x of res.actions) {
    const why = x.reason || x.name;
    if (x.kind === 'advantage') { adv++; notes.push(`${why}: advantage`); }
    if (x.kind === 'disadvantage') { dis++; notes.push(`${why}: disadvantage`); }
    if (x.kind === 'add_to_roll' && x.amount !== 0 && x.amount !== '') {
      add.push(x.amount);
      notes.push(`${why}: ${String(x.amount).startsWith('-') ? '' : '+'}${x.amount}`);
    }
  }
  for (const n of res.notes) if (n.to === 'table' || n.to == null) notes.push(`${n.name}: ${n.text}`);
  const chosen = mode === 'advantage' ? 1 : mode === 'disadvantage' ? -1 : 0;
  const sum = (adv ? 1 : 0) - (dis ? 1 : 0);
  return { mode: sum && chosen !== sum ? (chosen ? 'normal' : sum > 0 ? 'advantage' : 'disadvantage') : mode, add, notes };
}

/**
 * Roll for someone in the campaign (`a`, from access()) and let campaign modules hear it: a roll the party
 * sees is roll.made, and a check, skill check or save (`test`: { kind, ability, skill }) is check.before
 * (advantage, disadvantage, a bonus) and check.made too. A secret or private roll stays out of their reach.
 * Returns { result (what rolls.roll returns), notes (what modules did, for the result card) }.
 */
export function rollTest({ maps, modules, rolls, sheets, store }, a, { notation, mode = 'normal', label = '', visibility = 'party', test = null, attack = false, edition = null }) {
  const heard = modules && visibility === 'party';
  const creature = heard ? (a.role === 'player' ? characterFacts({ sheets, store }, a.cid, a.userId) : { key: null, user_id: a.userId, name: 'The DM', kind: 'dm', side: null, is_pc: false, conditions: [] }) : null;
  const check = test ? { kind: test.kind, ability: test.ability ?? null, skill: test.skill ?? null, label } : null;
  const notes = [];
  if (heard && check) {
    const before = checkBefore(modules.emit(a.cid, 'check.before', { creature, check }, { by: a.userId }), mode);
    mode = before.mode;
    for (const x of before.add) notation = `${notation}${String(x).startsWith('-') ? '' : '+'}${x}`;
    notes.push(...before.notes);
  }
  // Spells in play on the player's character (Bless, Bane, Guidance, a paladin's aura): their dice and advantage join a
  // check, save (`test`) or attack roll (`attack`; shared/buffs.js).
  const kind = attack ? 'attack' : test ? (test.kind === 'save' ? 'save' : 'check') : null;
  const on = kind && a.role === 'player' && maps ? characterBuffs({ maps, sheets, store }, a.cid, a.userId, edition ?? store.getSettings(a.cid).edition ?? '2014') : null;
  if (on?.buffs.list.length) {
    const b = buffRoll(on.buffs, kind, test?.ability ?? null);
    notation = `${notation}${b.add}`;
    if (b.mode) mode = combineModes(mode, b.mode);
    notes.push(...b.notes);
    // A cantrip used up by the roll (2014 Guidance, Resistance) ends.
    if (b.once.length) {
      const used = on.buffs.list.filter((x) => b.once.includes(x.spell)).map((x) => x.name).join(' and ');
      maps.change(a.cid, on.map.id, (m) => { for (const id of b.once) endMapSpell(m, id); }, { by: a.userId, reason: `${on.token.name} used ${used}` });
      notes.push(`${used} used up`);
    }
  }
  const result = rolls.roll(a.cid, a.userId, { notation, mode, label, visibility });
  if (heard) {
    // A natural 1 on the tray, a sanity check; a check from the sheet is check.made too.
    modules.emit(a.cid, 'roll.made', { creature, roll: { label: result.roll.label, notation: result.notation, total: result.total, natural: result.natural, d20: result.natural != null } }, { by: a.userId });
    if (check) modules.emit(a.cid, 'check.made', { creature, check: { ...check, total: result.total, natural: result.natural } }, { by: a.userId });
  }
  return { result, notes };
}

export function registerTable(app, r) {
  const { access, auth, chat, db, editions, handouts, maps, merchants, modules, stashes, sheets, openLiveStream, rolls, rollCalls, rests, store } = r;

  // ---------- dice ----------

  const ROLL_LOG = 50;

  /**
   * Your character's turn order in every fight waiting for it: the player
   * character tokens of yours, on maps you can see, that are in a fight and
   * haven't rolled initiative yet, get this total. Returns where it went.
   */
  function joinFights(cid, a, total, mod, by) {
    const joined = [];
    for (const map of maps.list(cid)) {
      if (!map.combat) continue;
      const view = maps.view(map, a);
      if (!view) continue;
      const waiting = (e) => e.init == null && view.tokens.some((t) => t.id === e.id && t.kind === 'pc' && t.user_id === a.userId);
      const ids = map.combat.entries.filter(waiting).map((e) => e.id);
      if (!ids.length) continue;
      maps.change(cid, map.id, (m) => {
        for (const e of m.combat?.entries ?? []) if (ids.includes(e.id)) Object.assign(e, { init: total, mod });
      }, { by, reason: 'initiative' });
      for (const id of ids) joined.push({ map_id: map.id, map: view.name, token_id: id, name: view.tokens.find((t) => t.id === id).name });
    }
    return joined;
  }

  /** One of your characters is waiting to roll initiative in a fight where it's surprised. */
  const waitingSurprised = (cid, a) => maps.list(cid).some((map) => map.combat?.entries.some((e) => e.init == null && e.surprised
    && map.tokens.some((t) => t.id === e.id && t.kind === 'pc' && t.user_id === a.userId)));

  /**
   * Roll dice: { notation: "1d20+5", mode: normal | advantage | disadvantage,
   * label?: "Stealth", visibility?: party | dm | self, initiative?: true }.
   * The server decides every roll (a secure random number); the page only
   * animates the dice landing on these numbers. The roll is kept in the
   * campaign's roll log and sent live to whoever may see it: the party
   * (default), only the DM (a secret roll, when the DM makes it), or only you.
   * An initiative roll (notation may be left out: d20 + the initiative on
   * your sheet) also goes into every fight on a map waiting for your
   * character to roll (`initiative: [{ map_id, map, token_id, name }]`).
   */
  app.post('/campaigns/:cid/roll', async (request) => {
    const a = access(request);
    const body = z
      .object({
        notation: z.string().max(100).optional(),
        mode: z.enum(ROLL_MODES).default('normal'),
        label: z.string().max(120).default(''),
        visibility: z.enum(ROLL_VISIBILITY).default('party'),
        initiative: z.boolean().default(false),
        // A check, skill check or save from the sheet: campaign modules hear it (check.before, check.made).
        test: z.object({ kind: z.enum(['check', 'save', 'skill']), ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(), skill: z.string().max(40).optional() }).optional(),
        // An attack roll from the sheet: spells in play on the character (Bless) add to it.
        attack: z.boolean().default(false),
      })
      .parse(request.body);
    const { initiative, visibility, test, notation: typed } = body;
    let { mode } = body;
    const label = body.label.trim() || (initiative ? 'Initiative' : '');
    if (typed === undefined && !initiative) throw new BadRequestError('Type some dice, like 1d20+5 or 2d6.');
    const notation = typed ?? d20Plus(sheetInitiative(sheets, a.cid, a.userId));
    // Surprised at the start of a fight, under 2024 rules: initiative with disadvantage.
    if (initiative && waitingSurprised(a.cid, a) && (await editions.of(a.cid)) === '2024') mode = mode === 'advantage' ? 'normal' : 'disadvantage';
    const { result, notes } = rollTest(r, a, { notation, mode, label, visibility, test, attack: body.attack, edition: await editions.of(a.cid) });
    // Only a plain d20 roll counts as initiative (the modifier is what's added to the die).
    const joined = initiative && result.natural != null && result.terms.length <= 2 ? joinFights(a.cid, a, result.total, result.total - result.natural, request.user.id) : undefined;
    return { ...result, ...(joined && { initiative: joined }), ...(notes.length && { modules: notes }) };
  });

  /** The latest rolls you may see in this campaign (newest first). */
  app.get('/campaigns/:cid/rolls', async (request) => {
    const a = access(request);
    const recent = db
      .prepare(
        `SELECT * FROM rolls WHERE campaign_id = @cid AND (user_id = @uid OR visibility = 'party' OR (visibility = 'dm' AND @dm = 1))
         ORDER BY id DESC LIMIT ${ROLL_LOG}`,
      )
      .all({ cid: a.cid, uid: a.userId, dm: a.role === 'dm' ? 1 : 0 });
    return { rolls: recent.map((r) => rolls.view(a.cid, r)) };
  });

  // ---------- handouts (the DM gives pictures and text to everyone or chosen players) ----------

  const handoutTo = z.union([z.literal('everyone'), z.array(z.number().int()).max(100)]);

  /** Handout recipients must be people in the campaign. */
  function checkRecipients(cid, to) {
    if (to === 'everyone') return to;
    for (const id of to) if (!auth.membership(cid, id)) throw new BadRequestError(`User ${id} isn't in this campaign.`);
    return [...new Set(to)];
  }

  /** The handouts given to you (the DM: every handout), newest first. */
  app.get('/campaigns/:cid/handouts', async (request) => {
    const a = access(request);
    return { can_edit: a.role === 'dm', handouts: handouts.list(a.cid, a).map((h) => handouts.view(h, a)) };
  });

  /**
   * Give a handout (DM): { title, text?, to: "everyone" | [user ids],
   * picture?: { filename, data (base64) } }. It shows up live for them.
   */
  app.post('/campaigns/:cid/handouts', { bodyLimit: Math.ceil(MAX_PICTURE_BYTES * 1.4) + 64 * 1024 }, async (request, reply) => {
    const a = access(request, { dm: true });
    const body = z
      .object({
        title: z.string().trim().min(1).max(200),
        text: z.string().max(MAX_HANDOUT_TEXT).default(''),
        to: handoutTo,
        picture: z.object({ filename: z.string().max(200).default(''), data: z.string().min(1) }).optional(),
      })
      .parse(request.body);
    if (!body.text.trim() && !body.picture) throw new BadRequestError('A handout needs some text or a picture.');
    const h = await handouts.create(a.cid, { title: body.title, text: body.text.trim(), to: checkRecipients(a.cid, body.to), picture: body.picture && Buffer.from(body.picture.data, 'base64') }, { by: request.user.id });
    reply.status(201);
    return handouts.view(h, a);
  });

  /** Change a handout (DM): { title?, text?, to? }. Giving it to more players shows it to them live. */
  app.patch('/campaigns/:cid/handouts/:hid', async (request) => {
    const a = access(request, { dm: true });
    const body = z.object({ title: z.string().trim().min(1).max(200).optional(), text: z.string().max(MAX_HANDOUT_TEXT).optional(), to: handoutTo.optional() }).parse(request.body ?? {});
    if (body.to) body.to = checkRecipients(a.cid, body.to);
    if (body.text != null) body.text = body.text.trim();
    return handouts.view(handouts.update(a.cid, request.params.hid, body), a);
  });

  /** Take a handout back (DM): nobody sees it any more; the archive keeps it. */
  app.delete('/campaigns/:cid/handouts/:hid', async (request) => {
    const a = access(request, { dm: true });
    handouts.remove(a.cid, request.params.hid);
    return { removed: request.params.hid };
  });

  /** A handout's picture, for whoever may see the handout. */
  app.get('/campaigns/:cid/handouts/:hid/image', async (request, reply) => {
    const a = access(request);
    const h = handouts.get(a.cid, request.params.hid);
    if (!canSeeHandout(h, a)) throw new NotFoundError('No such handout');
    const { buf, type } = await handouts.image(a.cid, h);
    return reply.type(type).header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'private, max-age=31536000, immutable').send(buf);
  });

  /**
   * Live news for the whole campaign (SSE): roll {roll} for rolls you may see;
   * handout {handout} when one is given to you or changed; handout-gone {id}
   * when one is taken back or no longer for you; rest {rest} when the DM calls
   * a short or long rest that includes you (the DM hears every one); roll-call
   * {call} when the DM calls for a roll you're asked for, someone rolls for it or
   * the DM puts it away (the DM hears every one); merchant
   * {id} when a merchant's stock, prices or shop changed (the page looks again
   * if it has that shop open; the shop itself checks who may see it); stash
   * {} when the party stash changed;
   * settings {settings} when the DM changes the campaign's settings; sheet
   * {version} to a player when their own sheet is saved (from the map's hit
   * points, a purchase, a rest, another window), so the page can load it;
   * gift {from, text, reason} to a player when the DM or another player gives
   * them something (their sheet event follows).
   */
  // ---------- the table chat (table/chat.js) ----------

  /** The last messages you may see (everyone's, and whispers from or to you; the DM sees every whisper), oldest first. */
  app.get('/campaigns/:cid/chat', async (request) => {
    const a = access(request);
    const people = store.roster(a.cid).filter((m) => m.user_id !== a.userId).map((m) => ({ id: m.user_id, name: m.role === 'dm' ? 'The DM' : m.character_name || m.name, role: m.role }));
    return { messages: chat.list(a.cid, a), people };
  });

  /** Send { text, to?: user id (a whisper) }. Sent live to whoever may see it. */
  app.post('/campaigns/:cid/chat', async (request) => {
    const a = access(request);
    const { text, to } = z.object({ text: z.string().max(MAX_CHAT_TEXT), to: z.number().int().nullish() }).strict().parse(request.body ?? {});
    return chat.send(a.cid, a.userId, { text, to: to ?? null });
  });

  app.get('/campaigns/:cid/live', async (request, reply) => {
    const { cid } = access(request);
    const { sse, current } = openLiveStream(request, reply, { cid, userId: request.user.id });
    const onRoll = (r) => {
      if (r.campaign_id !== cid) return;
      const a = current();
      if (!a) return sse.end();
      if (canSeeRoll(r, a)) sse.send('roll', rolls.view(cid, r));
    };
    const onHandout = ({ campaign_id, handout }) => {
      if (campaign_id !== cid) return;
      const a = current();
      if (!a) return sse.end();
      if (canSeeHandout(handout, a)) sse.send('handout', handouts.view(handout, a));
      else sse.send('handout-gone', { id: handout.id });
    };
    const onRest = (rest) => {
      if (rest.campaign_id !== cid) return;
      const a = current();
      if (!a) return sse.end();
      if (canHearRest(rest, a)) sse.send('rest', rests.view(rest, a));
    };
    const onCall = (call) => {
      if (call.campaign_id !== cid) return;
      const a = current();
      if (!a) return sse.end();
      if (canHearCall(call, a)) sse.send('roll-call', rollCalls.view(call, a));
    };
    const onMerchant = ({ campaign_id, merchant }) => {
      if (campaign_id !== cid) return;
      if (!current()) return sse.end();
      sse.send('merchant', { id: merchant.id });
    };
    const onStash = ({ campaign_id }) => {
      if (campaign_id !== cid) return;
      if (!current()) return sse.end();
      sse.send('stash', {});
    };
    const onSettings = ({ campaign_id, settings }) => {
      if (campaign_id !== cid) return;
      if (!current()) return sse.end();
      sse.send('settings', settings);
    };
    const onSheet = ({ campaign_id, user_id, version, number }) => {
      if (campaign_id !== cid || user_id !== request.user.id) return;
      if (!current()) return sse.end();
      sse.send('sheet', { version, number });
    };
    const onGift = ({ campaign_id, user_id, from, text, reason }) => {
      if (campaign_id !== cid || user_id !== request.user.id) return;
      if (!current()) return sse.end();
      sse.send('gift', { from, text, reason });
    };
    // Campaign modules: what one says (to everyone, the DM, or a creature's player and the DM), and its fields changing.
    const onModuleMessage = (msg) => {
      if (msg.campaign_id !== cid) return;
      const a = current();
      if (!a) return sse.end();
      if (msg.to === 'table' || a.role === 'dm' || (msg.to === 'owner' && msg.user_id === a.userId)) sse.send('module', { module: msg.module, module_id: msg.module_id ?? null, text: msg.text, to: msg.to });
    };
    const onModuleData = ({ campaign_id, module_id }) => {
      if (campaign_id !== cid) return;
      if (!current()) return sse.end();
      sse.send('module-data', { id: module_id });
    };
    // The table chat: a message to everyone, or a whisper to whoever may see it.
    const onChat = (m) => {
      if (m.campaign_id !== cid) return;
      const a = current();
      if (!a) return sse.end();
      if (canSeeChat(m, a)) sse.send('chat', chat.view(cid, m));
    };
    chat.events.on('message', onChat);
    modules?.events.on('message', onModuleMessage);
    modules?.events.on('data', onModuleData);
    rolls.events.on('roll', onRoll);
    store.events.on('settings', onSettings);
    sheets.events?.on('save', onSheet);
    r.gifts?.events.on('gift', onGift);
    handouts.events.on('update', onHandout);
    rests.events.on('rest', onRest);
    rollCalls?.events.on('call', onCall);
    merchants.events.on('update', onMerchant);
    stashes?.events.on('update', onStash);
    sse.onClose(() => {
      chat.events.off('message', onChat);
      modules?.events.off('message', onModuleMessage);
      modules?.events.off('data', onModuleData);
      rolls.events.off('roll', onRoll);
      handouts.events.off('update', onHandout);
      merchants.events.off('update', onMerchant);
      stashes?.events.off('update', onStash);
      rests.events.off('rest', onRest);
      rollCalls?.events.off('call', onCall);
      store.events.off('settings', onSettings);
      sheets.events?.off('save', onSheet);
      r.gifts?.events.off('gift', onGift);
    });
  });
}
