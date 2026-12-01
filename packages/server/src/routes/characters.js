/**
 * Players' character sheets (private to their player; the DM has Creatures instead) and pictures of
 * their characters (the token is seen by the campaign; the full picture is private).
 */
import { SHEET_FORMAT, computeSheet, normalizeSheet } from '@dndapp/shared/sheet.js';
import { ARMOR, WEAPONS, carriedWeight, itemStats, magicName, newUnownedWeaponAttacks } from '@dndapp/shared/gear.js';
import { knownItem } from '@dndapp/shared/item-actions.js';
import { gearRolls } from '@dndapp/shared/rolls.js';
import { featureRows } from '@dndapp/shared/class-features.js';
import { activeForm } from '@dndapp/shared/wild-shape.js';
import { z } from 'zod';
import { AuthError } from '../auth.js';
import { BadRequestError, NotFoundError } from '../store.js';
import { MAX_PICTURE_BYTES } from '../images.js';
import { PICTURE_KINDS } from '../sheets/pictures.js';
import { pictureKey } from '../library.js';
import { RateLimitError } from '../qa/agent.js';
import { SheetConflictError } from '../sheets/store.js';
import { characterBuffs } from '../maps/buffs.js';
import { sheetInPlay } from '@dndapp/shared/buffs.js';
import { SpendingCapError } from '../llm/index.js';

export function registerCharacters(app, r) {
  const { access, archive, auth, config, db, editions, forms, itemFinder, items, maps, pictureDescriber, pictures, publicMessage, sheetImport, sheetReview, sheets, spells, store, upload } = r;

  // ---------- character sheets (private to their player) ----------

  // AI calls for sheets (uploads, spell lookups outside the SRD) per player per hour.
  const sheetAiCalls = new Map();
  const sheetAiAllowed = (userId) => () => {
    const hourAgo = Date.now() - 3600_000;
    const recent = (sheetAiCalls.get(userId) ?? []).filter((t) => t > hourAgo);
    if (recent.length >= config.sheets.aiPerHour) {
      throw new RateLimitError("That's a lot of sheet lookups in the last hour. Please wait a bit, or type the details in yourself.");
    }
    recent.push(Date.now());
    sheetAiCalls.set(userId, recent);
  };
  // Item actions (routes/item-actions.js) look up the creatures they summon under the same limit.
  r.sheetAiAllowed = sheetAiAllowed;

  /**
   * Sheets (and character pictures) belong to the players in the campaign: not the admin login, which only
   * manages, and not the DM, who has Creatures instead.
   */
  function sheetOwner(request) {
    const a = access(request);
    if (!a.membership) throw new AuthError('Only people in this campaign have character sheets', 403);
    if (a.membership.role === 'dm') throw new AuthError('The DM has Creatures instead of a character sheet', 403);
    return a;
  }

  /** What spells in play and auras on the map do to your character now (shared/buffs.js sheetInPlay). */
  const inPlay = (cid, userId, edition) => sheetInPlay(characterBuffs({ maps, sheets, store }, cid, userId, edition)?.buffs ?? null);

  /**
   * Your sheet in this campaign (a blank one, version 0, if you haven't saved one), with `in_play`: the spells
   * and auras working on your character on the map ({ list: [{ name, text }], effects }).
   */
  app.get('/campaigns/:cid/sheet', async (request) => {
    const { cid } = sheetOwner(request);
    // The rules edition the campaign plays by, for Wild Shape.
    const edition = await editions.of(cid);
    return { ...sheets.get(cid, request.user.id), edition, in_play: inPlay(cid, request.user.id, edition) };
  });

  /** Only `in_play` (the page asks again when a map changes). */
  app.get('/campaigns/:cid/sheet/in-play', async (request) => {
    const { cid } = sheetOwner(request);
    return inPlay(cid, request.user.id, await editions.of(cid));
  });

  /**
   * Save your whole sheet: { sheet, version } where version is the one you
   * loaded. 409 { error, current } if it was saved elsewhere since.
   */
  app.put('/campaigns/:cid/sheet', { bodyLimit: 5 * 1024 * 1024 }, async (request) => {
    const { cid } = sheetOwner(request);
    const body = z.object({ sheet: z.record(z.string(), z.unknown()), version: z.number().int().min(0), character: z.number().int().min(1).optional() }).parse(request.body);
    const current = sheets.get(cid, request.user.id);
    // The page says which character it has open: if another became active meanwhile, nothing is saved over it.
    if (body.character != null && body.character !== current.number) throw new SheetConflictError(current, { switched: true });
    // Weapon attacks come from the Inventory: a typed attack can't use a weapon the character doesn't have
    // (one the saved sheet already had stays, so old and uploaded sheets still save).
    if (current.version === body.version) {
      const missing = [...new Set(newUnownedWeaponAttacks(normalizeSheet(body.sheet), current.sheet).map((a) => a.weapon))];
      if (missing.length) throw new BadRequestError(`You don't have ${missing.length > 1 ? `these weapons: ${missing.join(', ')}` : `a ${missing[0]}`} in your Inventory. Add ${missing.length > 1 ? 'them' : 'it'} there (equipped weapons show in Attacks by themselves), or rename or remove the attack.`);
    }
    return sheets.save(cid, request.user.id, body.sheet, { baseVersion: body.version });
  });

  // ---------- a player's characters (several; one active, the one they play) ----------

  const characterList = (cid, userId) => ({ characters: sheets.list(cid, userId), active: sheets.activeNumber(cid, userId) });
  const characterNumber = (request) => {
    const n = Number(request.params.n);
    if (!Number.isInteger(n) || n < 1) throw new NotFoundError('There is no such character.');
    return n;
  };
  const CHARACTER_NAME = z.string().trim().min(1, 'Give the character a name.').max(100);

  /** Your characters here: { characters: [{ number, name, summary, active, version, updated_at }], active }. Only ever yours. */
  app.get('/campaigns/:cid/characters', async (request) => {
    const { cid } = sheetOwner(request);
    return characterList(cid, request.user.id);
  });

  /**
   * A new character: { name, active? (default true) }. A blank sheet with that
   * name, saved; it becomes the one you play unless active is false (the one
   * you played is kept). Returns the list and, when it's active, its sheet.
   */
  app.post('/campaigns/:cid/characters', async (request, reply) => {
    const { cid } = sheetOwner(request);
    const body = z.object({ name: CHARACTER_NAME, active: z.boolean().default(true) }).parse(request.body ?? {});
    const made = sheets.create(cid, request.user.id, body.name, { active: body.active });
    reply.status(201);
    return { ...characterList(cid, request.user.id), number: made.number, ...(made.number === sheets.activeNumber(cid, request.user.id) && { sheet: { ...sheets.get(cid, request.user.id), edition: await editions.of(cid) } }) };
  });

  /** Play another of your characters: it becomes the active one everywhere. Returns the list and its sheet. */
  app.post('/campaigns/:cid/characters/:n/active', async (request) => {
    const { cid } = sheetOwner(request);
    sheets.setActive(cid, request.user.id, characterNumber(request));
    return { ...characterList(cid, request.user.id), sheet: { ...sheets.get(cid, request.user.id), edition: await editions.of(cid) } };
  });

  /** Rename one of your characters: { name }. */
  app.patch('/campaigns/:cid/characters/:n', async (request) => {
    const { cid } = sheetOwner(request);
    const { name } = z.object({ name: CHARACTER_NAME }).parse(request.body ?? {});
    const n = characterNumber(request);
    // (Your blank first character, never saved, is saved by renaming it.)
    const saved = sheets.rename(cid, request.user.id, n, name);
    return { ...characterList(cid, request.user.id), ...(n === sheets.activeNumber(cid, request.user.id) && { sheet: { ...saved, edition: await editions.of(cid) } }) };
  });

  /** Delete one of your characters that isn't the active one (the archive keeps it). */
  app.delete('/campaigns/:cid/characters/:n', async (request) => {
    const { cid } = sheetOwner(request);
    sheets.remove(cid, request.user.id, characterNumber(request));
    return characterList(cid, request.user.id);
  });

  /**
   * Upload an existing sheet: { filename, data (base64) }. A PDF, photo, text
   * file or a sheet downloaded from here. The file is archived as uploaded,
   * read (by the AI unless it's one of ours) and saved as your sheet.
   */
  app.post('/campaigns/:cid/sheet/import', upload, async (request) => {
    const { cid, campaign } = sheetOwner(request);
    const { filename, data, version } = z
      .object({ filename: z.string().max(200).default('sheet'), data: z.string().min(1), version: z.number().int().min(0).optional() })
      .parse(request.body);
    const buf = Buffer.from(data, 'base64');
    if (!buf.length) throw new BadRequestError('The file is empty.');
    const current = sheets.get(cid, request.user.id);
    if (version != null && version !== current.version) throw new SheetConflictError(current);
    archive.saveSheetUpload(campaign.slug, request.user.id, filename, buf);
    const { sheet, notes } = await sheetImport.read({
      filename,
      buf,
      base: { name: current.sheet.name, player_name: current.sheet.player_name },
      campaignId: cid,
      userId: request.user.id,
      beforeAi: sheetAiAllowed(request.user.id),
    });
    const saved = sheets.save(cid, request.user.id, sheet, { reason: `uploaded ${filename}` });
    return { ...saved, notes };
  });

  /**
   * Review your saved sheet: is it valid for its level, classes and race?
   * Rules checks the server works out (free), then the AI against the group's
   * books (and the web for what they don't cover). Returns { edition,
   * summary, findings: [{ severity: problem|check, area, message, source }],
   * ai: whether the AI part ran, error?: why it didn't, lookups }. Nothing is saved.
   */
  app.post('/campaigns/:cid/sheet/review', async (request) => {
    const { cid } = sheetOwner(request);
    const { sheet, version } = sheets.get(cid, request.user.id);
    if (!version) throw new BadRequestError('Fill in your sheet first: there is nothing to review yet.');
    const checks = sheetReview.checks(sheet);
    const edition = await editions.of(cid);
    try {
      const ai = await sheetReview.ai(sheet, { campaignId: cid, userId: request.user.id, beforeAi: sheetAiAllowed(request.user.id) });
      return { edition, summary: ai.summary, findings: [...checks, ...ai.findings], ai: true, lookups: ai.lookups };
    } catch (err) {
      // The free checks still count; say why the rest didn't happen.
      if (!(err instanceof RateLimitError || err instanceof SpendingCapError)) request.log.warn(err);
      return { edition, summary: '', findings: checks, ai: false, error: `The AI couldn't review the rest of the sheet: ${publicMessage(err)}` };
    }
  });

  /**
   * Your active character's earlier versions (from the archive, newest first; runs of autosaves grouped):
   * { versions: [{ version, saved_at, by, reason, name, summary }] }.
   */
  app.get('/campaigns/:cid/sheet/history', async (request) => {
    const { cid } = sheetOwner(request);
    return { versions: sheets.history(cid, request.user.id) };
  });

  /**
   * Put an earlier version back: { version, current } (current: the version the page has, so nothing
   * saved elsewhere is lost unseen). Saved as a new version ("restored version N"), so it can be undone the
   * same way. Levels the DM has granted stay as they are now. Returns what PUT /sheet returns.
   */
  app.post('/campaigns/:cid/sheet/restore', async (request) => {
    const { cid } = sheetOwner(request);
    const { version, current } = z.object({ version: z.number().int().min(1), current: z.number().int().min(0).optional() }).parse(request.body);
    const old = sheets.atVersion(cid, request.user.id, version);
    if (!old) throw new NotFoundError('There is no such version of this sheet.');
    return sheets.save(cid, request.user.id, old, { baseVersion: current, reason: `restored version ${version}` });
  });

  /** The sheet as a file to keep or upload again later. */
  app.get('/campaigns/:cid/sheet/download', async (request, reply) => {
    const { sheet, version, updated_at } = sheets.get(sheetOwner(request).cid, request.user.id);
    const name = (sheet.name || 'character').replace(/[^\w -]+/g, '').trim() || 'character';
    reply.header('Content-Disposition', `attachment; filename="${name}.json"`);
    return { format: SHEET_FORMAT, version, saved_at: updated_at, sheet };
  });

  /** Spell names for suggestions while typing (SRD, plus spells found in the books). */
  app.get('/campaigns/:cid/spells', async (request) => {
    access(request);
    const { q } = z.object({ q: z.string().max(100).default('') }).parse(request.query);
    return spells.search(q);
  });

  /** The SRD spells a class can learn, cantrips up to `level`, with their details (the character builder's Spells step). */
  app.get('/campaigns/:cid/spells/class', async (request) => {
    const { cid } = access(request);
    const { name, level } = z.object({ name: z.string().trim().min(1).max(40), level: z.coerce.number().int().min(0).max(9).default(1) }).parse(request.query);
    return spells.forClass(name, level, await editions.of(cid));
  });

  /** A spell's details by name: the SRD, else the group's books, else the AI's memory. 404 if nobody knows it. */
  app.get('/campaigns/:cid/spells/lookup', async (request) => {
    const { cid } = access(request);
    const { name } = z.object({ name: z.string().trim().min(1).max(120) }).parse(request.query);
    const spell = await spells.lookup(name, { campaignId: cid, userId: request.user.id, beforeAi: sheetAiAllowed(request.user.id) });
    if (!spell) throw new NotFoundError(`No spell called "${name}" was found in the SRD, your books, or the AI's memory.`);
    return spell;
  });

  /** The SRD's Wild Shape forms (beasts, and the four elementals), for suggestions while typing. */
  app.get('/campaigns/:cid/forms', async (request) => {
    access(request);
    return forms.list();
  });

  /** A Wild Shape form by name: the SRD, else the group's books, else the AI's memory (never the DM's creatures). 404 if nobody knows it. */
  app.get('/campaigns/:cid/forms/lookup', async (request) => {
    const { cid } = access(request);
    const { name } = z.object({ name: z.string().trim().min(1).max(100) }).parse(request.query);
    const form = await forms.lookup(name, { campaignId: cid, userId: request.user.id, beforeAi: sheetAiAllowed(request.user.id) });
    if (!form) throw new NotFoundError(`No creature called "${name}" was found in the SRD, your books, or the AI's memory.`);
    return form;
  });

  // ---------- gear (the sheet's inventory: carried and equipped) ----------

  /** A table weapon or armour in words, for its description. */
  const tableText = (stats) => stats.weapon
    ? `${stats.weapon.category === 'martial' ? 'Martial' : 'Simple'} weapon. ${stats.weapon.damage || 'No damage'}.${stats.weapon.properties.length ? ` ${stats.weapon.properties.map((p) => p[0].toUpperCase() + p.slice(1)).join(', ')}.` : ''}`
    : stats.armor.type === 'shield' ? `Shield: +${stats.armor.base} AC.` : `${stats.armor.type[0].toUpperCase() + stats.armor.type.slice(1)} armour: AC ${stats.armor.base}${stats.armor.type === 'light' ? ' + Dex modifier' : stats.armor.type === 'medium' ? ' + Dex modifier (max 2)' : ''}.`;

  /**
   * Look up an item for your inventory (players): ?name=. Weapons and armour
   * from the PHB tables at once (a "+1" in the name is its magic bonus); else
   * the group's books, then the AI's knowledge (not the DM's own items, which
   * players only meet at merchants). Returns { item: an inventory line, not
   * saved: the page adds it to the sheet }, 404 if nobody knows it.
   */
  app.get('/campaigns/:cid/gear/lookup', async (request) => {
    const a = sheetOwner(request);
    const { name } = z.object({ name: z.string().trim().min(2).max(100) }).parse(request.query ?? {});
    const { base } = magicName(name);
    const table = WEAPONS[base] ?? ARMOR[base] ?? ARMOR[`${base} armor`];
    if (table) {
      const stats = itemStats({ name });
      const magic = stats.magic ? `+${stats.magic} ` : '';
      return { item: { name: `${magic}${table.name}`, kind: stats.kind, qty: 1, ...stats, text: tableText(stats), source: "Player's Handbook (SRD)" }, from: 'srd' };
    }
    const found = await itemFinder.lookup(name, { campaignId: a.cid, userId: request.user.id, own: false, beforeAi: sheetAiAllowed(request.user.id) });
    if (!found) throw new NotFoundError(`Neither the books nor the AI know an item called "${name}". Add it by hand instead.`);
    const f = found.fields;
    const edition = await editions.of(a.cid);
    const stats = itemStats({ name: f.name || name, kind: f.kind, text: f.text, edition });
    // What it lets you do: the rules the app knows by name, else the description's wording, else what the AI read (marked: check it).
    const known = knownItem(f.name || name, edition);
    const actions = known || stats.actions.length || !f.actions?.length ? stats.actions : f.actions;
    // Charges: the description's wording, with what comes back and when filled in from the AI's reading if it doesn't say.
    const charges = stats.charges
      ? { ...stats.charges, recharge: stats.charges.recharge || f.uses?.recharge || '', when: stats.charges.when || f.uses?.when || '' }
      : f.uses?.max ? { ...f.uses, used: 0 } : null;
    return {
      item: { name: f.name || name, kind: stats.kind, qty: 1, rarity: f.rarity || '', attunement: !!f.attunement, weight: f.weight ?? stats.weight, text: f.text, weapon: stats.weapon, armor: stats.armor, magic: stats.magic, charges, effects: stats.effects, heal: stats.heal, actions, source: f.source?.from || (found.from === 'ai' ? "the AI's memory: check it" : '') },
      from: found.from,
    };
  });

  /**
   * What each player has equipped (DM), so the DM can check it: { players:
   * [{ user_id, name, character, ac, gear: [{ name, kind, equipped, qty,
   * proficient, magic, attuned, attunement, armor, effects, to_hit, damage }],
   * carried, capacity, load, attuned, features: [{ id, name, kind, max,
   * left, recharge, custom }], wild_shape }] }. Only equipped gear, the AC
   * worked out from it, the attacks it makes, the total weight carried against
   * the campaign's limit, how many items they're attuned to, and their class
   * features' uses left (and the Wild Shape form they're in, if any); the rest
   * of the sheet (and what's only carried) stays private.
   */
  app.get('/campaigns/:cid/gear/equipped', async (request) => {
    const a = access(request, { dm: true });
    const members = db.prepare("SELECT u.id, u.name, m.character_name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.campaign_id = ? AND m.role != 'dm' ORDER BY u.name").all(a.cid);
    const owned = items.many(a.cid, members.flatMap((m) => sheets.get(a.cid, m.id).sheet.inventory.map((g) => g.item_id).filter(Boolean)));
    const edition = await editions.of(a.cid);
    return {
      players: members.map((m) => {
        const { sheet, version } = sheets.get(a.cid, m.id);
        if (!version) return { user_id: m.id, name: m.name, character: m.character_name ?? '', ac: null, gear: [], features: [], wild_shape: null };
        const calc = computeSheet(sheet, { ...store.getSettings(a.cid), edition });
        return {
          user_id: m.id,
          name: m.name,
          character: sheet.name || m.character_name || '',
          ac: calc.values.ac,
          ac_own: 'ac' in sheet.overrides,
          carried: carriedWeight(sheet.inventory, sheet.coins),
          capacity: calc.load?.capacity ?? null,
          load: calc.load?.level ?? null,
          attuned: sheet.inventory.filter((g) => g.attuned).length,
          features: featureRows(sheet, { edition, values: calc.values }).filter((f) => f.kind !== 'info')
            .map(({ id, name, kind, max, left, recharge, custom }) => ({ id, name, kind, max, left, recharge, custom })),
          wild_shape: activeForm(sheet)?.name ?? null,
          gear: sheet.inventory.filter((g) => g.equipped).map((g) => {
            const rolls = g.weapon ? gearRolls(g, calc) : null;
            // One of the DM's items (bought from a merchant): its picture, from the Items tab.
            const art = g.item_id ? owned.get(g.item_id)?.art : null;
            return { name: g.name, item_id: g.item_id, picture: art ? pictureKey(art) : null, kind: g.kind, equipped: g.equipped, qty: g.qty, proficient: g.proficient, magic: g.magic, attuned: g.attuned, attunement: g.attunement, armor: g.armor, effects: g.effects, to_hit: rolls?.bonus ?? null, damage: rolls?.damage ? `${rolls.damage}${rolls.type ? ` ${rolls.type}` : ''}` : null };
          }),
        };
      }),
    };
  });

  // ---------- pictures of characters (the token is seen by the campaign; the full picture is private) ----------

  /** Maps with this player's token on them get sent again, so everyone sees the new picture. */
  const resendMapsWithToken = (cid, userId) => {
    for (const map of maps.list(cid)) if (map.tokens.some((t) => t.kind === 'pc' && t.user_id === userId)) maps.events.emit('update', map);
  };

  const pictureKind = (request) => {
    if (!PICTURE_KINDS.includes(request.params.kind)) throw new NotFoundError('No such picture');
    return request.params.kind;
  };

  /**
   * Describe your full picture with the AI and put it on your sheet: the
   * Appearance box, and eyes, hair and skin where they're empty. Appearance
   * text you already have is only replaced if `replace` is set.
   */
  async function describePicture(cid, userId, replace) {
    sheetAiAllowed(userId)();
    const found = await pictureDescriber.describe(pictures.original(cid, userId, 'picture'), { campaignId: cid, userId });
    if (!found.appearance) return { description: found, applied: false };
    const current = sheets.get(cid, userId);
    const sheet = structuredClone(current.sheet);
    const applied = replace || !sheet.appearance.trim();
    if (applied) sheet.appearance = found.appearance;
    for (const k of ['eyes', 'hair', 'skin']) if (found[k] && !sheet[k].trim()) sheet[k] = found[k];
    const saved = sheets.save(cid, userId, sheet, { reason: 'described from their picture' });
    return { description: found, applied, sheet: saved };
  }

  /** Your pictures in this campaign: { token, picture }, each null or { key, width, height }. */
  app.get('/campaigns/:cid/character/pictures', async (request) => pictures.view(sheetOwner(request).cid, request.user.id));

  /**
   * Upload your token (the picture on your token on maps) or a full picture
   * of your character: { filename, data (base64) }. A full picture is
   * described by the AI for your sheet unless `describe` is false; the sheet's
   * Appearance is only replaced if it's empty or `replace` is set.
   * Returns { pictures, description?, applied?, sheet? }.
   */
  app.put('/campaigns/:cid/character/:kind', { bodyLimit: Math.ceil(MAX_PICTURE_BYTES * 1.4) }, async (request) => {
    const { cid } = sheetOwner(request);
    const kind = pictureKind(request);
    const body = z.object({ filename: z.string().max(200).default(''), data: z.string().min(1), describe: z.boolean().default(true), replace: z.boolean().default(false) }).parse(request.body);
    await pictures.save(cid, request.user.id, kind, Buffer.from(body.data, 'base64'));
    if (kind === 'token') {
      resendMapsWithToken(cid, request.user.id);
      return { pictures: pictures.view(cid, request.user.id) };
    }
    let described = {};
    if (body.describe) {
      try {
        described = await describePicture(cid, request.user.id, body.replace);
      } catch (err) {
        // The picture is saved either way; say why there's no description.
        if (!(err instanceof RateLimitError || err instanceof SpendingCapError)) request.log.warn(err);
        described = { error: `Your picture is saved, but the AI couldn't describe it: ${publicMessage(err)}` };
      }
    }
    return { pictures: pictures.view(cid, request.user.id), ...described };
  });

  /** Describe your full picture again: { replace? }. Returns { description, applied, sheet? }. */
  app.post('/campaigns/:cid/character/picture/describe', async (request) => {
    const { cid } = sheetOwner(request);
    const { replace } = z.object({ replace: z.boolean().default(false) }).parse(request.body ?? {});
    return describePicture(cid, request.user.id, replace);
  });

  /** Stop using your token or full picture (the archive keeps it). */
  app.delete('/campaigns/:cid/character/:kind', async (request) => {
    const { cid } = sheetOwner(request);
    const kind = pictureKind(request);
    pictures.remove(cid, request.user.id, kind);
    if (kind === 'token') resendMapsWithToken(cid, request.user.id);
    return { pictures: pictures.view(cid, request.user.id) };
  });

  const sendPicture = async (reply, cid, userId, kind) => {
    const { buf, type } = await pictures.image(cid, userId, kind);
    return reply.type(type).header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'private, max-age=31536000, immutable').send(buf);
  };

  /** Your full picture (only ever yours). ?v= is its key, so a new picture is a new address. */
  app.get('/campaigns/:cid/character/picture/image', async (request, reply) => {
    const { cid } = sheetOwner(request);
    return sendPicture(reply, cid, request.user.id, 'picture');
  });

  /** Someone's token picture, for anyone in the campaign (it's on the maps they're on). */
  app.get('/campaigns/:cid/members/:uid/token', async (request, reply) => {
    const { cid } = access(request);
    const uid = Number(request.params.uid);
    if (!Number.isInteger(uid) || !auth.membership(cid, uid)) throw new NotFoundError('No token picture');
    return sendPicture(reply, cid, uid, 'token');
  });
}
