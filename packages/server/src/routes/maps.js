/**
 * Maps: the DM imports them and sets them up (grid, scale, fog, walls, lights, terrain, variants, links,
 * tokens and their pictures); players see shown maps, move their own token and keep private pins.
 */

import fs from 'node:fs';
import { MAX_CLOCK } from '@dndapp/shared/settings.js';
import { WEATHER, MAP_KINDS, PACES, TRAVEL_BY, MAX_ENCOUNTER_LINES, MAX_ROADS, ROAD_KINDS, journeyAt, CLIMB_KINDS, EFFORTS, FOG_MAP, FOG_OPS, MAX_FOG_SHAPES, MAX_CLIMBS, MAX_LIGHTS, MAX_LINKS, MAX_PLACES, MAX_PLACE_POINTS, placeProblem, shownTo, arrivalSpots, followGroup, nearPlace, parentOf, MAX_RAISED, MAX_ROOFS, ROOF_MATERIALS, MAX_TERRAIN, MAX_HEIGHT_FT, MAX_TOKENS, MAX_VARIANTS, MAX_WALLS, PERSON_KIND, arcThrough, circlePoints, SCALE_PER, UNITS, WALL_KINDS, canSee, distanceToWall, doorReach, nearLink, ownToken, snapToken, stepTurn } from '@dndapp/shared/map.js';
import { LANDS, SKIES } from '@dndapp/shared/map-sky.js';
import { expireAtDawn, passedDawn } from '@dndapp/shared/companions.js';
import { expireTimers } from '@dndapp/shared/durations.js';
import sharp from 'sharp';
import { z } from 'zod';
import { AuthError } from '../auth.js';
import { BadRequestError, NotFoundError } from '../store.js';
import { inspectMapImage } from '../images.js';
import { RateLimitError } from '../qa/agent.js';
import { isMapId, newTokenId } from '../maps/store.js';
import { mapCrop } from '../wiki/pictures.js';
import { isPdf, renderPdfPage } from '../maps/pdf.js';
import { onTheWay, planJourney } from '../maps/travel.js';
import { taskSetting } from '../llm/settings.js';
import { characterFacts, mapFacts, sheetsFor, tokenFacts } from '../modules/facts.js';
import { applyToMap } from '../modules/apply.js';
import { moduleStartFight } from '../maps/fight.js';

/** The clock as campaign modules see it (time.passed, day.started): before and after, in minutes since day 1 began. */
export function clockFacts(before, after) {
  const day = (m) => Math.floor(m / 1440);
  return {
    minutes_passed: after - before,
    day: day(after) + 1,
    hour: Math.floor((after % 1440) / 60),
    minute: after % 60,
    days_passed: day(after) - day(before),
    dawn: passedDawn(before, after),
  };
}
import { isUvtt, readUvtt, toUvtt, uvttImage, uvttContents } from '../maps/uvtt.js';
import { lastUndoable, undoInto } from '../maps/undo.js';

/** A light's radii in the map's unit (lights, and a token's own light). */
export const RADII = { bright: z.number().min(0).max(10_000), dim: z.number().min(0).max(10_000) };

export function registerMaps(app, r) {
  const { access, auth, config, db, kb, mapReader, maps, merchants, modules, openLiveStream, publicMessage, sheets, store, upload, wiki } = r;

  /**
   * Campaign modules hear creatures arriving (token.arrived): `how` link, place, leave, party or journey. A
   * condition or hit points they give go on the map. Returns whether any module heard it.
   */
  function arrivedModules(cid, mapId, tokenIds, arrival, by) {
    if (!modules?.listens(cid, 'token.arrived') || !tokenIds.length) return false;
    const now = maps.get(cid, mapId);
    const sheetOf = sheetsFor({ sheets, store }, cid);
    for (const id of tokenIds) {
      const tok = now.tokens.find((x) => x.id === id);
      if (!tok) continue;
      const fx = { creature: tokenFacts(now, tok, { sheetOf }), arrival, map: mapFacts(now) };
      const res = modules.emit(cid, 'token.arrived', fx, { by });
      applyToMap({ maps, cid, mapId, actions: res.actions, fx, by });
      moduleStartFight({ maps, sheets, store, modules }, cid, mapId, res.actions, by);
    }
    return true;
  }

  // ---------- maps (the DM imports them; players see shown maps and move their own token) ----------

  /** Random encounters on the way (shared/map.js normalizeEncounters): a chance in 100 every so many hours, from a table. */
  const ENCOUNTERS = z.object({ chance: z.number().int().min(0).max(100), every: z.number().int().min(1).max(24), table: z.array(z.string().trim().max(200)).max(MAX_ENCOUNTER_LINES) });

  /**
   * Take a token to a spot on another map (`at`, or null for the middle), with everyone following it
   * (the world: characters travel together or apart, owner 2026-10-18). They arrive round the spot,
   * still following. A player character is on one map at a time: their token anywhere else goes.
   * `apply`: changes to the leader on the way (the DM's Add token). Returns the map they arrived on
   * and the leader's id there.
   */
  function moveGroup(cid, from, leaderId, target, at, { by, apply = {}, how = 'link' }) {
    const group = followGroup(from.tokens, leaderId);
    const moving = new Set(group.map((t) => t.id));
    if (target.tokens.filter((t) => !moving.has(t.id)).length + group.length > MAX_TOKENS) throw new BadRequestError(`${target.name} is full.`);
    const spots = arrivalSpots(target, group, at ?? { x: target.image.width / 2, y: target.image.height / 2 });
    maps.change(cid, from.id, (m) => {
      if (m.combat?.turn && moving.has(m.combat.turn)) Object.assign(m.combat, stepTurn(m.combat, 1));
      m.tokens = m.tokens.filter((t) => !moving.has(t.id));
    }, { by, reason: `left for ${target.id}` });
    // Ids stay the same unless one is taken there; whoever follows follows the new one.
    const ids = new Map(group.map((t) => [t.id, target.tokens.some((x) => x.id === t.id) ? newTokenId() : t.id]));
    const characters = new Set(group.filter((t) => t.kind === 'pc' && t.user_id != null).map((t) => t.user_id));
    const arrived = maps.change(cid, target.id, (m) => {
      // One map per character: an old token of theirs here goes.
      m.tokens = m.tokens.filter((t) => !(t.kind === 'pc' && characters.has(t.user_id)));
      group.forEach((t, i) => {
        const token = { ...t, ...(i === 0 ? apply : {}), journey: null, id: ids.get(t.id), follows: t.follows && ids.has(t.follows) ? ids.get(t.follows) : i === 0 ? null : t.follows };
        m.tokens.push({ ...token, ...snapToken(m, token, spots[i].x, spots[i].y) });
      });
    }, { by, reason: `arrived from ${from.id}` });
    for (const user of characters) clearCharacter(cid, user, [from.id, target.id], by);
    const heard = arrivedModules(cid, target.id, group.map((t) => ids.get(t.id)), { how, from_map: from.name }, by);
    return { arrived: heard ? maps.get(cid, target.id) : arrived, id: ids.get(leaderId) };
  }


  // ---------- travel and time (the world, third stage) ----------

  /**
   * Move the campaign's clock to `now` (minutes since day 1 began): everyone on a journey moves along
   * it, and whoever's journey is over arrives; merchants that restock by days do. Going forward, what
   * happens on the way (random encounters, forced marches, as the campaign's travel settings have them)
   * is noted for the DM, and with `stop` the first encounter stops the clock there. Returns { clock, notes }.
   */
  function moveClock(cid, now, by, { stop = true } = {}) {
    const before = store.getSettings(cid);
    let notes = [];
    if (now > before.clock) {
      const way = onTheWay(maps.list(cid), before.clock, now, { random: r.random, stop, encounters: before.travel.encounters, marches: before.travel.marches });
      ({ until: now, notes } = way);
    }
    const settings = store.setSettings(cid, { clock: now });
    const ended = [];
    for (const map of maps.list(cid)) {
      if (!map.tokens.some((t) => t.journey)) continue;
      maps.change(cid, map.id, (m) => {
        for (const t of m.tokens) {
          if (!t.journey) continue;
          const at = journeyAt(t.journey, now);
          Object.assign(t, snapToken(m, t, at.x, at.y));
          if (at.done) { t.journey = null; ended.push({ map: m.id, name: m.name, id: t.id }); }
          else t.journey.noted = Math.max(t.journey.noted, Math.min(now, t.journey.arrives));
        }
      }, { by, reason: 'clock' });
    }
    for (const e of ended) arrivedModules(cid, e.map, [e.id], { how: 'journey', from_map: e.name }, by);
    for (const m of merchants?.clockMoved(cid, now) ?? []) notes.push({ kind: 'restock', at: now, text: `${m.name} restocked.` });
    // Dawn came: summons that last until the next dawn (2024 Bag of Tricks) go from their sheets, and so from the maps.
    if (passedDawn(before.clock, settings.clock)) {
      const players = db.prepare("SELECT user_id FROM memberships WHERE campaign_id = ? AND role = 'player'").all(cid);
      for (const { user_id } of players) {
        const current = sheets.get(cid, user_id);
        if (!current.version) continue;
        const { sheet, gone } = expireAtDawn(current.sheet);
        if (!gone.length) continue;
        sheets.save(cid, user_id, sheet, { by, reason: `dawn: ${gone.join(', ')} vanished` });
        notes.push({ kind: 'dawn', at: now, text: `Dawn: ${gone.join(', ')} vanished (${current.sheet.name || 'a player'}'s).` });
      }
    }
    // What lasts a while (durations.js) runs out: a spell's concentration, a Wild Shape form, a companion.
    if (settings.clock > before.clock) {
      const players = db.prepare("SELECT user_id FROM memberships WHERE campaign_id = ? AND role = 'player'").all(cid);
      for (const { user_id } of players) {
        const current = sheets.get(cid, user_id);
        if (!current.version || !current.sheet.timers?.length) continue;
        const { sheet, ended: over } = expireTimers(current.sheet, settings.clock);
        if (!over.length) continue;
        sheets.save(cid, user_id, sheet, { by, reason: `time ran out: ${over.join(', ')}`, timers: true });
        notes.push({ kind: 'ended', at: now, text: `${over.join(', ')} ended (${current.sheet.name || 'a player'}'s).` });
      }
    }
    // Campaign modules hear the clock going forward (time.passed), and each dawn once for each character (day.started).
    if (modules && settings.clock > before.clock) {
      const clock = clockFacts(before.clock, settings.clock);
      for (const n of modules.emit(cid, 'time.passed', { clock }, { by }).notes) if (n.to !== 'owner') notes.push({ kind: 'module', at: now, text: `${n.name}: ${n.text}` });
      if (clock.dawn) {
        const players = db.prepare("SELECT user_id FROM memberships WHERE campaign_id = ? AND role = 'player'").all(cid);
        for (const { user_id } of players) modules.emit(cid, 'day.started', { creature: characterFacts({ sheets, store }, cid, user_id), clock }, { by });
      }
    }
    return { clock: settings.clock, notes };
  }

  /** The clock (anyone in the campaign): { clock } (minutes since day 1 began). */
  app.get('/campaigns/:cid/clock', async (request) => {
    const { clock, calendar } = store.getSettings(access(request).cid);
    return { clock, calendar };
  });

  /**
   * Move the in-game clock (DM): { add?: minutes (negative goes back), set?: minutes, next_arrival?: true (to
   * when the next journey ends), stop?: false (don't stop for random encounters) }. Journeys move along with
   * it. Returns { clock, notes: what happened on the way, for the DM to run }.
   */
  app.post('/campaigns/:cid/clock', async (request) => {
    const a = access(request, { dm: true });
    const body = z.object({ add: z.number().int().min(-1440 * 3650).max(1440 * 3650).optional(), set: z.number().int().min(0).max(MAX_CLOCK).optional(), next_arrival: z.literal(true).optional(), stop: z.boolean().default(true) }).strict().parse(request.body ?? {});
    let now = store.getSettings(a.cid).clock;
    if (body.set !== undefined) now = body.set;
    if (body.add !== undefined) now += body.add;
    if (body.next_arrival) {
      const next = Math.min(...maps.list(a.cid).flatMap((m) => m.tokens.filter((t) => t.journey && t.journey.arrives > now).map((t) => t.journey.arrives)));
      if (!Number.isFinite(next)) throw new BadRequestError('Nobody is on the road.');
      now = next;
    }
    return moveClock(a.cid, Math.max(0, Math.min(MAX_CLOCK, now)), request.user.id, { stop: body.stop });
  });

  /** The way a journey would go and how long it takes, as the campaign's travel settings have it. */
  function plan(map, from, to, { by, pace, hours }, travel) {
    const flat = { ...map, roads: travel.roads ? map.roads : [], terrain: travel.terrain ? map.terrain : [] };
    return planJourney(flat, from, to, { by: travel.vehicles ? by : 'foot', pace, hours });
  }

  /**
   * Send a token on a journey across this map (the world's travel): { x, y, place?, pace?, by? (how they
   * travel: TRAVEL_BY), hours? (on the road a day; past 8 is a forced march), minutes? }. It and whoever
   * follows it set off now by the clock and arrive at (x, y) (or the place) when the clock gets there; the
   * way and the time come from the map's scale, roads, rivers and difficult terrain; `minutes` (DM only)
   * says how long instead. With the campaign's travel time off they get there at once ('skip': the clock
   * jumps on by the journey). { preview: true } only says what it would be: { plan }. { stop: true } ends
   * it where they are now; { arrive: true } (DM) puts them there now. Players: their own token, to a place
   * revealed to them if a place.
   */
  app.post('/campaigns/:cid/maps/:mid/tokens/:tid/journey', async (request) => {
    const a = access(request);
    const { map, view } = viewableMap(request);
    const dm = a.role === 'dm';
    const token = (dm ? map.tokens : view.tokens).find((t) => t.id === request.params.tid);
    if (!token) throw new NotFoundError('No such token');
    if (!dm && !ownToken(token, a.userId)) throw new AuthError('You can only send your own character and companions.', 403);
    const body = z.object({
      x: z.number().optional(),
      y: z.number().optional(),
      place: z.string().optional(),
      pace: z.enum(Object.keys(PACES)).default('normal'),
      by: z.enum(Object.keys(TRAVEL_BY)).default('foot'),
      hours: z.number().int().min(1).max(24).optional(),
      minutes: z.number().int().min(0).max(1440 * 3650).optional(),
      preview: z.literal(true).optional(),
      stop: z.literal(true).optional(),
      arrive: z.literal(true).optional(),
    }).strict().parse(request.body ?? {});
    if (body.minutes !== undefined && !dm) throw new AuthError('Only the DM can say how long it takes', 403);
    if (body.arrive && !dm) throw new AuthError('Only the DM can make them arrive now', 403);
    const group = followGroup(map.tokens, token.id);
    const settings = store.getSettings(a.cid);
    const travel = settings.travel;
    let now = settings.clock;
    let journey = null;
    let skip = 0;
    if (body.stop || body.arrive) {
      if (!token.journey) throw new BadRequestError(`${token.name} isn't on the road.`);
    } else {
      let to;
      let toName = '';
      if (body.place) {
        const place = view.places.find((p) => p.id === body.place);
        if (!place) throw new NotFoundError('No such place');
        to = { x: place.x, y: place.y };
        toName = place.name;
      } else {
        if (body.x == null || body.y == null) throw new BadRequestError('Where to?');
        to = { x: Math.min(map.image.width, Math.max(0, body.x)), y: Math.min(map.image.height, Math.max(0, body.y)) };
      }
      const from = { x: token.x, y: token.y };
      const by = travel.vehicles ? body.by : 'foot';
      const hours = body.hours ?? TRAVEL_BY[by].hours;
      const way = plan(map, from, to, { by, pace: body.pace, hours }, travel);
      const minutes = body.minutes ?? way.minutes;
      if (body.preview) return { plan: { ...way, minutes, by, hours, time: travel.time, arrives: minutes == null ? null : now + (travel.time === 'clock' ? minutes : travel.time === 'skip' ? minutes : 0) } };
      if (minutes == null) throw new BadRequestError(dm ? "This map has no scale: set one in Map settings, or say how long it takes." : "This map has no scale yet, so there's no telling how long that takes. Ask your DM.");
      if (travel.time !== 'clock') skip = travel.time === 'skip' ? minutes : 0;
      journey = { from, to, leaves: now, arrives: now + (travel.time === 'clock' ? minutes : 0), pace: body.pace, by, hours, miles: way.miles, road_miles: way.road_miles, rough_miles: way.rough_miles, route: way.route, lead: token.id, noted: now, to_name: toName };
    }
    const ids = new Set(group.map((t) => t.id));
    const saved = maps.change(a.cid, map.id, (m) => {
      for (const t of m.tokens) {
        if (!ids.has(t.id)) continue;
        if (journey) {
          // Followers keep their place round the leader all the way.
          const dx = t.x - token.x;
          const dy = t.y - token.y;
          const off = (p) => ({ x: Math.min(m.image.width, Math.max(0, p.x + dx)), y: Math.min(m.image.height, Math.max(0, p.y + dy)) });
          const route = journey.route && journey.route.map(([x, y, f]) => { const p = off({ x, y }); return [p.x, p.y, f]; });
          t.journey = { ...journey, from: { x: t.x, y: t.y }, to: off(journey.to), route };
          if (journey.arrives <= now) {
            Object.assign(t, snapToken(m, t, t.journey.to.x, t.journey.to.y));
            t.journey = null;
          }
        } else if (t.journey) {
          const at = body.arrive ? { ...t.journey.to } : journeyAt(t.journey, now);
          Object.assign(t, snapToken(m, t, at.x, at.y));
          t.journey = null;
        }
      }
    }, { by: request.user.id, reason: journey ? 'journey' : body.arrive ? 'arrived' : 'journey stopped' });
    // Skipping past the journey: the clock jumps on by it (and everyone else on the road moves along).
    let notes = [];
    if (skip) ({ clock: now, notes } = moveClock(a.cid, Math.min(MAX_CLOCK, now + skip), request.user.id, { stop: false }));
    const out = maps.view(skip ? maps.get(a.cid, map.id) : saved, a);
    return { map: out, token: out.tokens.find((t) => t.id === token.id) ?? null, clock: now, ...(dm && { notes }) };
  });

  /** A player character's token on any map but these goes (one map per character). */
  function clearCharacter(cid, userId, except, by) {
    for (const m of maps.list(cid)) {
      if (except.includes(m.id) || !m.tokens.some((t) => t.kind === 'pc' && t.user_id === userId)) continue;
      maps.change(cid, m.id, (doc) => {
        const gone = new Set(doc.tokens.filter((t) => t.kind === 'pc' && t.user_id === userId).map((t) => t.id));
        if (doc.combat?.turn && gone.has(doc.combat.turn)) Object.assign(doc.combat, stepTurn(doc.combat, 1));
        doc.tokens = doc.tokens.filter((t) => !gone.has(t.id));
      }, { by, reason: 'character went elsewhere' });
    }
  }

  // AI reads of imported maps per person per hour.
  const mapAiCalls = new Map();
  const mapAiAllowed = (userId) => {
    const hourAgo = Date.now() - 3600_000;
    const recent = (mapAiCalls.get(userId) ?? []).filter((t) => t > hourAgo);
    if (recent.length >= config.maps.aiPerHour) throw new RateLimitError("That's a lot of map reading in the last hour. Please wait a bit, or set the grid by hand.");
    recent.push(Date.now());
    mapAiCalls.set(userId, recent);
  };

  /** A map this viewer may see (players: only shown ones; 404 either way, so hidden maps don't show they exist). */
  function viewableMap(request) {
    const a = access(request);
    if (!isMapId(request.params.mid)) throw new NotFoundError('No such map');
    const map = maps.get(a.cid, request.params.mid);
    const view = maps.view(map, a);
    if (!view) throw new NotFoundError('No such map');
    return { ...a, map, view };
  }

  /**
   * Read a map with the AI in the background. Fields the DM changed while it
   * was reading are left alone, and the AI's name only replaces the file
   * name (never a name the DM typed).
   */
  function readMapInBackground(cid, map, userId, { keepGrid = false } = {}) {
    const before = { grid: JSON.stringify(map.grid), scale: JSON.stringify(map.scale) };
    maps.change(cid, map.id, (m) => {
      m.reading = { status: 'pending', error: '', notes: '' };
    }, { by: userId, reason: 'reading' });
    const buf = fs.readFileSync(maps.imagePath(cid, map.id, { base: true }).path);
    return mapReader
      .read({ buf, width: map.image.width, height: map.image.height, campaignId: cid, userId })
      .then((r) =>
        maps.change(cid, map.id, (m) => {
          if (r.name && !m.named) m.name = r.name;
          if (!keepGrid && JSON.stringify(m.grid) === before.grid) m.grid = r.grid;
          if (!keepGrid && JSON.stringify(m.scale) === before.scale) m.scale = r.scale;
          if (!m.kind_set) m.kind = r.kind;
          m.description = r.description;
          m.reading = { status: 'done', error: '', notes: r.notes };
        }, { reason: 'read by the AI' }),
      )
      .catch((err) => {
        app.log.warn(err);
        try {
          maps.change(cid, map.id, (m) => {
            m.reading = { status: 'failed', error: `The AI couldn't read this map: ${publicMessage(err)}`, notes: '' };
          }, { reason: 'read failed' });
        } catch {
          // removed while it was being read
        }
      });
  }

  /**
   * Put the walls, doors and lights from a Universal VTT file (.dd2vtt, .uvtt)
   * on a map document, replacing any from an earlier file (`source: 'file'`).
   * With `grid`, the file's grid (exact) and 5 ft squares too. Returns notes for the DM.
   */
  function applyUvtt(m, doc, { grid = false } = {}) {
    const perSquare = m.scale?.per === 'square' ? m.scale.distance : 5;
    const c = uvttContents(doc, { width: m.image.width, height: m.image.height, feetPerSquare: grid ? 5 : perSquare });
    const own = m.walls.filter((w) => w.source !== 'file');
    m.walls = [...own, ...c.walls.slice(0, MAX_WALLS - own.length).map((w) => ({ ...w, id: newTokenId(), source: 'file' }))];
    const ownLights = m.lights.filter((l) => l.source !== 'file');
    m.lights = [...ownLights, ...c.lights.slice(0, MAX_LIGHTS - ownLights.length).map((l) => ({ ...l, id: newTokenId(), source: 'file' }))];
    // Heights, stairs and ladders, and difficult terrain come only in our own files; a file without them leaves the map's be.
    const fromFile = (list, mine, max) => [...mine, ...list.slice(0, max - mine.length).map((x) => ({ ...x, id: newTokenId(), source: 'file' }))];
    if (c.raised.length) m.raised = fromFile(c.raised, m.raised.filter((x) => x.source !== 'file'), MAX_RAISED);
    if (c.climbs.length) m.climbs = fromFile(c.climbs, m.climbs.filter((x) => x.source !== 'file'), MAX_CLIMBS);
    if (c.terrain.length) m.terrain = fromFile(c.terrain, m.terrain.filter((x) => x.source !== 'file'), MAX_TERRAIN);
    if (grid) {
      m.grid = c.grid;
      m.scale = { distance: 5, unit: 'ft', per: 'square' };
    }
    return c.notes;
  }

  /** Put the AI's tracing on the map in place of its earlier one; the DM's own walls, lights, terrain, climbs and accepted heights stay. */
  function applyWallDraft(m, r) {
    const own = m.walls.filter((w) => w.source !== 'ai');
    const groups = new Map();
    const group = (g) => g && (groups.get(g) ?? groups.set(g, newTokenId()).get(g));
    m.walls = [...own, ...r.walls.slice(0, MAX_WALLS - own.length).map((w) => ({ ...w, id: newTokenId(), open: false, source: 'ai', group: group(w.group) }))];
    // Lights the AI saw on the picture (torches, braziers, fires) replace its earlier ones too.
    const ownLights = m.lights.filter((l) => l.source !== 'ai');
    m.lights = [...ownLights, ...(r.lights ?? []).slice(0, MAX_LIGHTS - ownLights.length).map((l) => ({ ...l, id: newTokenId(), source: 'ai' }))];
    // And difficult terrain (water, rubble, undergrowth).
    const ownTerrain = m.terrain.filter((t) => t.source !== 'ai');
    m.terrain = [...ownTerrain, ...(r.terrain ?? []).slice(0, MAX_TERRAIN - ownTerrain.length).map((t) => ({ ...t, id: newTokenId(), source: 'ai' }))];
    // And stairs and ladders.
    const ownClimbs = m.climbs.filter((c) => c.source !== 'ai');
    m.climbs = [...ownClimbs, ...(r.climbs ?? []).slice(0, MAX_CLIMBS - ownClimbs.length).map((c) => ({ ...c, id: newTokenId(), source: 'ai' }))];
    // And raised areas with its guess at their heights, for the DM to accept or correct; ones they accepted stay.
    const ownRaised = m.raised.filter((x) => x.source !== 'ai');
    m.raised = [...ownRaised, ...(r.raised ?? []).slice(0, MAX_RAISED - ownRaised.length).map((x) => ({ ...x, id: newTokenId(), source: 'ai' }))];
  }

  /** Draft walls with the AI in the background. The new draft replaces the AI's old one; the DM's own walls stay. */
  function draftWallsInBackground(cid, map, userId, effort = null) {
    const started_at = new Date().toISOString();
    maps.change(cid, map.id, (m) => {
      m.wall_draft = { status: 'pending', error: '', notes: '', step: 'tracing', parts: 0, parts_done: 0, started_at, effort: effort || taskSetting({ db, config }, 'walls', cid).effort, finished_at: '', found: null };
    }, { by: userId, reason: 'drafting walls' });
    // How far it has got, live to the DM, so they can see it working.
    // The tracing so far goes on the map too, so the DM watches it draw (owner, 2026-10-16: "not hanging").
    const onProgress = ({ step, parts = 0, parts_done = 0, preview = null }) => {
      try {
        maps.change(cid, map.id, (m) => {
          if (m.wall_draft.status !== 'pending') return;
          Object.assign(m.wall_draft, { step, parts, parts_done });
          if (preview) applyWallDraft(m, preview);
        }, { reason: 'drafting walls' });
      } catch {
        // removed meanwhile
      }
    };
    const buf = fs.readFileSync(maps.imagePath(cid, map.id, { base: true }).path);
    return mapReader
      .walls({ buf, width: map.image.width, height: map.image.height, grid: map.grid, campaignId: cid, userId, effort, onProgress })
      .then((r) =>
        maps.change(cid, map.id, (m) => {
          applyWallDraft(m, r);
          // What it found (what was kept), for the DM's "done" message.
          const ai = m.walls.filter((w) => w.source === 'ai');
          const found = {
            walls: ai.filter((w) => !w.door && w.kind !== 'low').length,
            obstacles: ai.filter((w) => !w.door && w.kind === 'low').length,
            doors: ai.filter((w) => w.door).length,
            lights: m.lights.filter((l) => l.source === 'ai').length,
            terrain: m.terrain.filter((t) => t.source === 'ai').length,
            climbs: m.climbs.filter((c) => c.source === 'ai').length,
            raised: m.raised.filter((x) => x.source === 'ai').length,
          };
          m.wall_draft = { ...m.wall_draft, status: 'done', error: '', notes: r.notes, step: '', finished_at: new Date().toISOString(), found };
        }, { reason: 'walls drafted by the AI' }),
      )
      .catch((err) => {
        app.log.warn(err);
        try {
          maps.change(cid, map.id, (m) => {
            m.wall_draft = { ...m.wall_draft, status: 'failed', error: `The AI couldn't draft walls: ${publicMessage(err)}`, notes: '', step: '', finished_at: new Date().toISOString(), found: null };
          }, { reason: 'wall draft failed' });
        } catch {
          // removed meanwhile
        }
      });
  }

  /** Maps this viewer can see. can_edit: whether they're the DM here. */
  app.get('/campaigns/:cid/maps', async (request) => {
    const a = access(request);
    const dm = a.role === 'dm';
    // The DM also gets the AI walls effort used when they don't pick one (EFFORT_WALLS).
    // The DM also gets the players, for View as.
    const players = dm ? store.roster(a.cid).filter((m) => m.role === 'player').map(({ user_id, name, character_name }) => ({ id: user_id, name, character_name })) : undefined;
    return { can_edit: dm, clock: store.getSettings(a.cid).clock, ...(dm && { walls_effort: taskSetting({ db, config }, 'walls', a.cid).effort, players }), maps: maps.list(a.cid).map((m) => maps.view(m, a)).filter(Boolean) };
  });

  /**
   * Import a map (DM): { filename, data (base64), name?, page?, read? }. The
   * image is archived as uploaded; with `read` the AI reads it in the
   * background (otherwise not until the DM asks). The map starts hidden from players.
   */
  app.post('/campaigns/:cid/maps', upload, async (request, reply) => {
    const a = access(request, { dm: true });
    const { filename, data, name, page, read } = z
      .object({ filename: z.string().max(200).default('map'), data: z.string().min(1), name: z.string().trim().max(100).optional(), page: z.number().int().positive().optional(), read: z.boolean().default(false) })
      .parse(request.body);
    let buf = Buffer.from(data, 'base64');
    if (!buf.length) throw new BadRequestError('The file is empty.');
    // A Universal VTT file (.dd2vtt, .uvtt): its picture is the map; its grid, walls, doors and lights come with it.
    let uvtt = null;
    if (isUvtt(buf)) {
      uvtt = readUvtt(buf);
      buf = uvttImage(uvtt);
      if (!buf) throw new BadRequestError("That file has no picture of the map in it. Import the map's picture, then add the file's walls in Edit map (Walls from file).");
    }
    // A PDF: draw the page asked for (default the first) and use that as the image.
    let pdf = null;
    let pages = 1;
    if (isPdf(buf)) {
      const rendered = await renderPdfPage(buf, page ?? 1);
      pdf = { buf, page: page ?? 1 };
      pages = rendered.pages;
      buf = rendered.png;
    }
    const image = await inspectMapImage(buf);
    if (read) mapAiAllowed(request.user.id);
    let fromFile = filename.replace(/\.[^.]*$/, '').replace(/[_-]+/g, ' ').trim();
    if (pdf && pages > 1) fromFile = `${fromFile || 'Map'}, page ${pdf.page}`;
    let map = maps.create(a.cid, { name: name || fromFile || 'Map', named: !!name, buf, ...image, pdf, by: request.user.id });
    if (uvtt) map = maps.change(a.cid, map.id, (m) => applyUvtt(m, uvtt, { grid: true }), { by: request.user.id, reason: 'walls from the file' });
    // The AI reads it (name, grid, scale) only when asked (owner, 2026-10-16: "That shouldn't be automatic"); Map settings has Read with the AI.
    if (read) readMapInBackground(a.cid, map, request.user.id, { keepGrid: !!uvtt });
    else map = maps.change(a.cid, map.id, (m) => { m.reading = { status: 'none', error: '', notes: '' }; }, { by: request.user.id, reason: 'not read' });
    reply.status(201);
    return maps.view(maps.get(a.cid, map.id), a);
  });

  /**
   * The campaign's records, for putting someone from them on a map (DM):
   * { records: [{ id, kind, title, status, person }] }, people first. The
   * archivist names its kinds freely, so `person` is only a guess from the kind.
   */
  app.get('/campaigns/:cid/maps/records', async (request) => {
    const a = access(request, { dm: true });
    const records = kb.list(a.cid).map((r) => ({ id: r.id, kind: r.kind, title: r.title, status: r.status, person: PERSON_KIND.test(r.kind) }));
    records.sort((x, y) => Number(y.person) - Number(x.person) || x.kind.localeCompare(y.kind) || x.title.localeCompare(y.title));
    return { records };
  });

  /**
   * One record (DM), for a token linked to it. Record ids can change when the
   * knowledge base is rebuilt, so ?title= finds it by title if the id is gone.
   */
  app.get('/campaigns/:cid/maps/records/:rid', async (request) => {
    const a = access(request, { dm: true });
    const { title } = z.object({ title: z.string().max(200).optional() }).parse(request.query ?? {});
    let [r] = /^\d+$/.test(request.params.rid) ? kb.getMany(a.cid, [Number(request.params.rid)]) : [];
    if ((!r || (title && r.title !== title)) && title) r = kb.list(a.cid).find((x) => x.title === title) ?? r;
    if (!r) throw new NotFoundError('That record is gone. The archivist may have merged or renamed it.');
    return { id: r.id, kind: r.kind, title: r.title, status: r.status, body: r.body, data: r.data, tags: r.tags };
  });

  /** Live changes to the maps this viewer can see (SSE): map {map} | gone {id}. */
  app.get('/campaigns/:cid/maps/events', async (request, reply) => {
    const { cid } = access(request);
    const { sse, current } = openLiveStream(request, reply, { cid, userId: request.user.id });
    const listener = (map) => {
      if (map.campaign_id !== cid) return;
      const a = current();
      if (!a) return sse.end();
      const view = maps.view(map, a);
      if (view) sse.send('map', view);
      else sse.send('gone', { id: map.id });
    };
    // Pings and quick drawings: to everyone who can see the map; a player gets other players' only where they can see them.
    const signal = (sig) => {
      if (sig.campaign_id !== cid) return;
      const a = current();
      if (!a) return sse.end();
      let map;
      try {
        map = maps.get(cid, sig.map_id);
      } catch {
        return;
      }
      const view = maps.view(map, a);
      if (!view) return;
      if (a.role !== 'dm' && !sig.from_dm && sig.by !== request.user.id) {
        const { polygons } = maps.sightFor(map, request.user.id);
        if (!sig.points.some(([x, y]) => canSee(map, polygons, x, y))) return;
      }
      const { campaign_id: _c, from_dm: _d, ...out } = sig;
      sse.send(sig.kind, out);
    };
    // The in-game clock, when the DM moves it.
    const clock = ({ campaign_id, settings }) => {
      if (campaign_id !== cid) return;
      if (!current()) return sse.end();
      sse.send('clock', { clock: settings.clock });
    };
    maps.events.on('update', listener);
    maps.events.on('signal', signal);
    store.events.on('settings', clock);
    sse.onClose(() => {
      maps.events.off('update', listener);
      maps.events.off('signal', signal);
      store.events.off('settings', clock);
    });
  });

  // Pings and drawings per person: at most SIGNALS_PER_WINDOW in SIGNAL_WINDOW ms.
  const SIGNAL_WINDOW = 10_000;
  const SIGNALS_PER_WINDOW = 20;
  const signalTimes = new Map();
  const signalAllowed = (userId) => {
    const since = Date.now() - SIGNAL_WINDOW;
    const recent = (signalTimes.get(userId) ?? []).filter((t) => t > since);
    if (recent.length >= SIGNALS_PER_WINDOW) throw new RateLimitError('Slow down a little with the pings.');
    recent.push(Date.now());
    signalTimes.set(userId, recent);
  };

  /** Send a ping or a drawing to everyone looking at the map (not saved). Its colour: the sender's token, or gold for the DM. */
  function sendSignal(request, kind, points) {
    const a = access(request);
    const { map } = viewableMap(request);
    signalAllowed(request.user.id);
    const own = map.tokens.find((t) => t.kind === 'pc' && t.user_id === request.user.id);
    maps.events.emit('signal', {
      kind,
      campaign_id: a.cid,
      map_id: map.id,
      by: request.user.id,
      name: own?.name ?? request.user.name,
      color: a.role === 'dm' ? '#ffd54a' : own?.color ?? '#4fc3f7',
      from_dm: a.role === 'dm',
      points: points.map(([x, y]) => [Math.round(Math.min(map.image.width, Math.max(0, x)) * 10) / 10, Math.round(Math.min(map.image.height, Math.max(0, y)) * 10) / 10]),
    });
    return { ok: true };
  }

  /** Ping a spot on the map: { x, y }. Everyone looking sees it for a moment (players: the DM's, and other players' where they can see). */
  app.post('/campaigns/:cid/maps/:mid/ping', async (request) => {
    const { x, y } = z.object({ x: z.number(), y: z.number() }).parse(request.body ?? {});
    return sendSignal(request, 'ping', [[x, y]]);
  });

  /** A quick drawing: { points: [[x, y], ...] } (up to 500). It fades after a while on everyone's screen; nothing is saved. */
  app.post('/campaigns/:cid/maps/:mid/draw', async (request) => {
    const { points } = z.object({ points: z.array(z.tuple([z.number(), z.number()])).min(2).max(500) }).parse(request.body ?? {});
    return sendSignal(request, 'draw', points);
  });

  /**
   * A map as this viewer gets it. The DM can add ?as=<player id> to get it exactly as that player
   * does (View as: their fog, tokens, doors and places), or { not_shown: true } if it isn't shown to them.
   */
  app.get('/campaigns/:cid/maps/:mid', async (request) => {
    const { view, map, role, cid } = viewableMap(request);
    if (role !== 'dm' || request.query?.as == null) return view;
    const { as } = z.object({ as: z.coerce.number().int() }).parse(request.query);
    if (auth.membership(cid, as)?.role !== 'player') throw new BadRequestError("That isn't a player in this campaign.");
    return maps.view(map, { role: 'player', userId: as }) ?? { id: map.id, name: map.name, not_shown: true };
  });

  /**
   * The map's image (the picture showing now). Players get it as it is too: their page draws the fog over it.
   * The DM can ask for a part of it, made small (?crop=x,y,w,h in the map's pixels, &size= up to 2400), for a wiki page's view of a room.
   */
  app.get('/campaigns/:cid/maps/:mid/image', async (request, reply) => {
    const { cid, map, role } = viewableMap(request);
    const { path: file, type } = maps.imagePath(cid, map.id);
    const q = z.object({ crop: z.string().regex(/^\d+(\.\d+)?(,\d+(\.\d+)?){3}$/).optional(), size: z.coerce.number().int().min(32).max(2400).default(480) }).parse(request.query ?? {});
    if (q.crop) {
      if (role !== 'dm') throw new AuthError('Only the DM can do that.', 403);
      const [x, y, w, h] = q.crop.split(',').map(Number);
      if (!w || !h) throw new BadRequestError('A crop needs a width and a height.');
      const buf = await mapCrop(fs.readFileSync(file), { x, y, w, h }, q.size);
      return reply.type('image/webp').header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'private, max-age=300').send(buf);
    }
    // The file behind a key never changes (a new picture gets a new key), so the browser can keep it.
    return reply.type(type).header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'private, max-age=31536000, immutable').send(fs.createReadStream(file));
  });

  const GRID = z.object({ size: z.number().positive(), x: z.number(), y: z.number() }).nullable();
  const SCALE = z.object({ distance: z.number().positive(), unit: z.enum(UNITS), per: z.enum(SCALE_PER) }).nullable();

  /** Who a map or a place is shown to: null for every player, or a list of the campaign's players. */
  const WHO = z.array(z.number().int().positive()).max(100).nullable();
  const checkPlayers = (cid, ids) => {
    for (const id of ids ?? []) {
      if (auth.membership(cid, id)?.role !== 'player') throw new BadRequestError("That player isn't in this campaign.");
    }
  };

  /**
   * Change a map (DM): { name?, shown?, shown_to?, grid?, scale?, variant? }. grid/scale null removes them; variant: which
   * picture everyone sees (null: the original); shown_to: only these players see it when it's shown (null: every player).
   */
  app.patch('/campaigns/:cid/maps/:mid', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const body = z
      .object({ encounters: ENCOUNTERS.nullable().optional(), name: z.string().trim().min(1).max(100).optional(), kind: z.enum(MAP_KINDS).optional(), shown: z.boolean().optional(), shown_to: WHO.optional(), grid: GRID.optional(), scale: SCALE.optional(), variant: z.string().nullable().optional(), wall_height: z.number().min(1).max(MAX_HEIGHT_FT).nullable().optional(), ceiling: z.number().min(1).max(MAX_HEIGHT_FT).nullable().optional(), weather: z.enum(WEATHER).optional(), outside: z.object({ sky: z.enum(Object.keys(SKIES)).nullable(), land: z.enum(Object.keys(LANDS)).nullable() }).partial().optional() })
      .parse(request.body ?? {});
    if (body.variant != null && !map.variants.some((v) => v.id === body.variant)) throw new NotFoundError('No such variant');
    checkPlayers(a.cid, body.shown_to);
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.name !== undefined) {
        m.name = body.name;
        m.named = true;
      }
      if (body.kind !== undefined && body.kind !== m.kind) Object.assign(m, { kind: body.kind, kind_set: true });
      if (body.shown !== undefined) m.shown = body.shown;
      if (body.shown_to !== undefined) m.shown_to = body.shown_to;
      if (body.grid !== undefined) m.grid = body.grid;
      if (body.scale !== undefined) m.scale = body.scale;
      if (body.variant !== undefined) m.variant = body.variant;
      if (body.encounters !== undefined) m.encounters = body.encounters;
      // How tall its walls are for flyers, and a ceiling over the whole map (null: open sky).
      if (body.wall_height !== undefined) m.wall_height = body.wall_height;
      if (body.ceiling !== undefined) m.ceiling = body.ceiling;
      if (body.weather !== undefined) m.weather = body.weather;
      // The sky over it and the land round it in 3D (null: Automatic).
      if (body.outside !== undefined) m.outside = { ...m.outside, ...body.outside };
    }, { by: request.user.id });
    return maps.view(saved, a);
  });

  /**
   * Bring the players here (DM): shows the map if it was hidden and makes it the players' map
   * (playersMap), so every player's page switches to it live and opens on it.
   */
  app.post('/campaigns/:cid/maps/:mid/bring', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const saved = maps.change(a.cid, map.id, (m) => {
      m.shown = true;
      m.brought_at = new Date().toISOString();
    }, { by: request.user.id, reason: 'players brought here' });
    if (!modules) return maps.view(saved, a);
    const res = modules.emit(a.cid, 'map.brought', { map: mapFacts(saved) }, { by: request.user.id });
    // A module may start a fight as they arrive (an ambush).
    moduleStartFight({ maps, sheets, store, modules }, a.cid, map.id, res.actions, request.user.id);
    return maps.view(maps.get(a.cid, map.id), a);
  });

  /**
   * Another picture of the same map (DM): { filename, data (base64), name? }, e.g. the same room at night.
   * It's stretched to the map's size so everything on the map stays in place; the upload is archived as it came.
   */
  app.post('/campaigns/:cid/maps/:mid/variants', upload, async (request, reply) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const { filename, data, name } = z
      .object({ filename: z.string().max(200).default('variant'), data: z.string().min(1), name: z.string().trim().max(60).optional() })
      .parse(request.body);
    if (map.variants.length >= MAX_VARIANTS) throw new BadRequestError(`A map can have up to ${MAX_VARIANTS} other pictures.`);
    const buf = Buffer.from(data, 'base64');
    if (!buf.length) throw new BadRequestError('The file is empty.');
    if (isPdf(buf)) throw new BadRequestError('Upload the other picture as a PNG, JPEG or WebP image.');
    const image = await inspectMapImage(buf);
    let fitted = sharp(buf).rotate().resize(map.image.width, map.image.height, { fit: 'fill' });
    fitted = image.type === 'image/png' ? fitted.png() : image.type === 'image/webp' ? fitted.webp({ quality: 90 }) : fitted.jpeg({ quality: 90 });
    const fromFile = filename.replace(/\.[^.]*$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 60);
    const saved = maps.addVariant(a.cid, map.id, { name: name || fromFile || 'Variant', original: buf, ext: image.ext, fitted: await fitted.toBuffer(), type: image.type, by: request.user.id });
    reply.status(201);
    return { map: maps.view(saved, a), variant: saved.variants.at(-1) };
  });

  /** Remove one of a map's other pictures (DM). Its files stay in the archive. If it was showing, the original comes back. */
  app.delete('/campaigns/:cid/maps/:mid/variants/:vid', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    if (!map.variants.some((v) => v.id === request.params.vid)) throw new NotFoundError('No such variant');
    const saved = maps.change(a.cid, map.id, (m) => {
      m.variants = m.variants.filter((v) => v.id !== request.params.vid);
      if (m.variant === request.params.vid) m.variant = null;
    }, { by: request.user.id, reason: 'variant removed' });
    return maps.view(saved, a);
  });

  /** Links to other maps (DM): { add?: { x, y, to, label? }, move?: { id, x, y }, remove?: id }. `to` is the map it leads to. */
  app.patch('/campaigns/:cid/maps/:mid/links', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const body = z
      .object({
        add: z.object({ x: z.number(), y: z.number(), to: z.string(), label: z.string().trim().max(60).optional() }).optional(),
        move: z.object({ id: z.string(), x: z.number(), y: z.number() }).optional(),
        remove: z.string().optional(),
      })
      .parse(request.body ?? {});
    if (body.add) {
      if (body.add.to === map.id) throw new BadRequestError('A link has to lead to another map.');
      maps.get(a.cid, body.add.to);
      if (map.links.length >= MAX_LINKS) throw new BadRequestError(`A map can have up to ${MAX_LINKS} links.`);
    }
    if (body.move && !map.links.some((l) => l.id === body.move.id)) throw new NotFoundError('No such link');
    if (body.remove && !map.links.some((l) => l.id === body.remove)) throw new NotFoundError('No such link');
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.add) m.links.push({ id: newTokenId(), x: body.add.x, y: body.add.y, to: body.add.to, label: body.add.label ?? '' });
      if (body.move) Object.assign(m.links.find((l) => l.id === body.move.id), { x: body.move.x, y: body.move.y });
      if (body.remove) m.links = m.links.filter((l) => l.id !== body.remove);
    }, { by: request.user.id, reason: 'links' });
    return maps.view(saved, a);
  });

  /**
   * Places on the map (DM; the world's atlas): { add?: place, set?: { id, ...place }, move?: { id, x, y }, remove?: id }.
   * A place: { name, x, y, points? (an area), group?, to? (a smaller map it opens, or null), record? ({ id } of the
   * archivist's), revealed?, revealed_to? (null: every player it's revealed to; else these players) }. Each map is a place
   * on one map only, and never inside itself.
   */
  app.patch('/campaigns/:cid/maps/:mid/places', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const PLACE = z.object({
      name: z.string().trim().min(1).max(80),
      x: z.number(),
      y: z.number(),
      points: z.array(z.tuple([z.number(), z.number()])).min(3).max(MAX_PLACE_POINTS).nullable(),
      group: z.string().trim().max(40),
      to: z.string().nullable(),
      record: z.object({ id: z.string() }).nullable(),
      page: z.object({ id: z.string() }).nullable(),
      revealed: z.boolean(),
      revealed_to: WHO,
      encounters: ENCOUNTERS.nullable(),
    });
    const body = z
      .object({
        add: PLACE.partial().required({ name: true, x: true, y: true }).optional(),
        set: PLACE.partial().extend({ id: z.string() }).optional(),
        move: z.object({ id: z.string(), x: z.number(), y: z.number() }).optional(),
        remove: z.string().optional(),
      })
      .parse(request.body ?? {});
    const known = (id) => {
      if (!map.places.some((p) => p.id === id)) throw new NotFoundError('No such place');
    };
    for (const id of [body.set?.id, body.move?.id, body.remove].filter(Boolean)) known(id);
    if (body.add && map.places.length >= MAX_PLACES) throw new BadRequestError(`A map can have up to ${MAX_PLACES} places.`);
    const all = maps.list(a.cid);
    for (const [place, except] of [[body.add, null], [body.set, body.set?.id]]) {
      if (!place) continue;
      if (place.to) {
        if (!isMapId(place.to)) throw new NotFoundError('No such map');
        maps.get(a.cid, place.to);
        const problem = placeProblem(all, map.id, place.to, except);
        if (problem) throw new BadRequestError(problem);
      }
      checkPlayers(a.cid, place.revealed_to);
      linkRecord(a.cid, place);
      linkPage(a.cid, place);
    }
    const clean = ({ points, ...p }) => ({ ...p, ...(points !== undefined && { points: points ?? undefined }) });
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.add) m.places.push({ group: '', to: null, record: null, page: null, revealed: false, revealed_to: null, ...clean(body.add), id: newTokenId() });
      if (body.set) {
        const p = m.places.find((x) => x.id === body.set.id);
        Object.assign(p, clean(body.set));
        if (p.points === undefined) delete p.points;
        if (p.encounters === null) delete p.encounters;
      }
      if (body.move) {
        const p = m.places.find((x) => x.id === body.move.id);
        // An area moves as a whole.
        const dx = body.move.x - p.x;
        const dy = body.move.y - p.y;
        if (p.points) p.points = p.points.map(([x, y]) => [x + dx, y + dy]);
        Object.assign(p, { x: body.move.x, y: body.move.y });
      }
      if (body.remove) m.places = m.places.filter((p) => p.id !== body.remove);
    }, { by: request.user.id, reason: 'places' });
    return maps.view(saved, a);
  });

  /**
   * Take a token through a link to the other map: { token }. Players move their own character, standing
   * next to a link they can see, to a map the DM has shown; the DM can send any token. It arrives at the
   * link on the other map that leads back here, or the middle of that map. Between levels of the same
   * building (the same size), it arrives where it was: at the way back nearest the link it took, or the
   * same spot if there's none.
   */
  app.post('/campaigns/:cid/maps/:mid/links/:lid/use', async (request) => {
    const a = access(request);
    const { map, view } = viewableMap(request);
    const { token: tid } = z.object({ token: z.string() }).parse(request.body ?? {});
    const link = view.links.find((l) => l.id === request.params.lid);
    if (!link) throw new NotFoundError('No such link');
    const token = map.tokens.find((t) => t.id === tid);
    if (!token) throw new NotFoundError('No such token');
    const dm = a.role === 'dm';
    if (!dm && !ownToken(token, request.user.id)) throw new AuthError('You can only move your own character and companions.', 403);
    if (!dm && !nearLink(map, link, token.x, token.y)) throw new BadRequestError(`Move ${token.name} next to it first.`);
    const target = maps.get(a.cid, link.to);
    if (!dm && !shownTo(target, a.userId)) throw new NotFoundError('No such map');
    const levels = map.level && target.level?.group === map.level.group && target.image.width === map.image.width && target.image.height === map.image.height;
    const backs = target.links.filter((l) => l.to === map.id);
    const back = levels ? backs.sort((p, q) => Math.hypot(p.x - link.x, p.y - link.y) - Math.hypot(q.x - link.x, q.y - link.y))[0] ?? { x: link.x, y: link.y } : backs[0];
    const { arrived, id } = moveGroup(a.cid, map, token.id, target, back ?? null, { by: request.user.id });
    return { map: maps.view(arrived, a), token: id };
  });

  /**
   * Go into a place (the world): { token }. The token, and whoever follows it, goes to the map the place
   * opens, arriving at that map's way back out (a link to this map) or its middle. Players take their own
   * character or companion, standing at a place revealed to them that opens a map they're shown.
   */
  app.post('/campaigns/:cid/maps/:mid/places/:pid/enter', async (request) => {
    const a = access(request);
    const { map, view } = viewableMap(request);
    const { token: tid } = z.object({ token: z.string() }).parse(request.body ?? {});
    const place = view.places.find((p) => p.id === request.params.pid);
    if (!place?.to) throw new NotFoundError('No such place');
    const token = map.tokens.find((t) => t.id === tid);
    if (!token) throw new NotFoundError('No such token');
    const dm = a.role === 'dm';
    if (!dm && !ownToken(token, a.userId)) throw new AuthError('You can only move your own character and companions.', 403);
    if (!dm && !nearPlace(map, place, token.x, token.y)) throw new BadRequestError(`Move ${token.name} to ${place.name} first.`);
    const target = maps.get(a.cid, place.to);
    if (target.removed || (!dm && !shownTo(target, a.userId))) throw new NotFoundError('No such map');
    const way = target.links.find((l) => l.to === map.id);
    const { arrived, id } = moveGroup(a.cid, map, token.id, target, way ?? null, { by: request.user.id, how: 'place' });
    return { map: maps.view(arrived, a), token: id };
  });

  /**
   * Leave this map for the map around it (the world): { token }. The token and whoever follows it arrive
   * at this map's place there. Players take their own; where this map has ways back out (links to the map
   * around it) they can see, they have to stand at one.
   */
  app.post('/campaigns/:cid/maps/:mid/leave', async (request) => {
    const a = access(request);
    const { map, view } = viewableMap(request);
    const { token: tid } = z.object({ token: z.string() }).parse(request.body ?? {});
    const token = map.tokens.find((t) => t.id === tid);
    if (!token) throw new NotFoundError('No such token');
    const up = parentOf(maps.list(a.cid), map.id);
    if (!up) throw new BadRequestError(`${map.name} isn't inside another map.`);
    const dm = a.role === 'dm';
    if (!dm) {
      if (!ownToken(token, a.userId)) throw new AuthError('You can only move your own character and companions.', 403);
      if (!shownTo(up.map, a.userId)) throw new BadRequestError(`${map.name} isn't inside another map you can see.`);
      const ways = view.links.filter((l) => l.to === up.map.id);
      if (ways.length && !ways.some((l) => nearLink(map, l, token.x, token.y))) throw new BadRequestError(`Move ${token.name} to the way out first.`);
    }
    const { arrived, id } = moveGroup(a.cid, map, token.id, up.map, up.place, { by: request.user.id, how: 'leave' });
    return { map: maps.view(arrived, a), token: id };
  });

  /**
   * Undo (DM): takes back their last change to the map's set-up, or a token they added or removed
   * (maps/undo.js). Returns { map, undid } (what it took back), or 400 when there's nothing to undo.
   */
  app.post('/campaigns/:cid/maps/:mid/undo', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    // A change already put back by hand changes nothing (no change line is written), so the one before it goes instead.
    const history = maps.history(a.cid, map.id);
    const skip = new Set();
    for (;;) {
      const step = lastUndoable(history, a.userId, skip);
      if (!step) throw new BadRequestError('Nothing to undo on this map.');
      const saved = maps.change(a.cid, map.id, (m) => undoInto(m, step), { by: a.userId, reason: `undo ${step.entry.version}` });
      if (saved.version !== map.version) return { map: maps.view(saved, a), undid: step.label };
      skip.add(step.entry.version);
    }
  });

  /**
   * Fog of war (DM): { enabled?, sight?, map?: dark | shown, memory?, dark?, add?: {op: reveal | cover, x, y, w, h}, undo?, reset?: cover | reveal, forget? }.
   * map: what players get outside their sight and the reveals (dark, or the map with no tokens). memory: keep a dim view of where they've been.
   * reset: cover hides the whole map again, reveal shows all of it; undo takes back the last rectangle.
   * sight: players also see what their own token can see past the walls. forget: players lose the dim view of places they saw before.
   * dark: darkness; with sight, players only see lit places and what their darkvision reaches.
   */
  app.patch('/campaigns/:cid/maps/:mid/fog', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const body = z
      .object({
        enabled: z.boolean().optional(),
        sight: z.boolean().optional(),
        map: z.enum(FOG_MAP).optional(),
        memory: z.boolean().optional(),
        dark: z.boolean().optional(),
        forget: z.boolean().optional(),
        add: z.object({ op: z.enum(FOG_OPS), x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() }).optional(),
        undo: z.boolean().optional(),
        reset: z.enum(['cover', 'reveal']).optional(),
      })
      .parse(request.body ?? {});
    if (body.add && map.fog.shapes.length >= MAX_FOG_SHAPES) throw new BadRequestError('That map has too many fog changes. Use "Cover all" or "Reveal all" to start again.');
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.enabled !== undefined) m.fog.enabled = body.enabled;
      if (body.sight !== undefined) m.fog.sight = body.sight;
      if (body.map !== undefined) m.fog.map = body.map;
      if (body.memory !== undefined) m.fog.memory = body.memory;
      if (body.dark !== undefined) m.fog.dark = body.dark;
      if (body.reset === 'cover') m.fog.shapes = [];
      if (body.reset === 'reveal') m.fog.shapes = [{ op: 'reveal', x: 0, y: 0, w: m.image.width, h: m.image.height }];
      if (body.undo) m.fog.shapes.pop();
      if (body.add) m.fog.shapes.push(body.add);
    }, { by: request.user.id, reason: 'fog' });
    if (body.forget) maps.forgetExplored(a.cid, map.id);
    return maps.view(saved, a);
  });

  const POINT = z.number().min(0).max(100_000);
  const WALL = z.object({ x1: POINT, y1: POINT, x2: POINT, y2: POINT, door: z.boolean().default(false), kind: z.enum(WALL_KINDS).default('wall'), one_way: z.boolean().default(false) });
  // A curved wall: from (x1, y1) through (mx, my) to (x2, y2). A round one: centre and radius.
  const CURVE = z.object({ x1: POINT, y1: POINT, mx: POINT, my: POINT, x2: POINT, y2: POINT, kind: z.enum(WALL_KINDS).default('wall') });
  const CIRCLE = z.object({ x: POINT, y: POINT, r: z.number().positive().max(100_000), kind: z.enum(WALL_KINDS).default('wall') });

  /**
   * Walls and doors (DM): { add?: {x1, y1, x2, y2, door?, kind?: wall | low, one_way?}, flip?: id (a one-way wall's blind side swaps), sheer?: id (an obstacle can't be climbed, or can again), curve?: {x1, y1, mx, my, x2, y2, kind?}
   * (a curved wall through the middle point), circle?: {x, y, r, kind?} (a round wall), remove?: id (with the rest of
   * its curve), toggle?: id (open or close a door), lock?: id (lock or unlock a door), secret?: id (make a door a
   * secret door, or an ordinary one again), reveal?: id (a secret door found, or hidden again and shut), clear?: ai |
   * all }. Curves are stored as short straight pieces sharing a `group`. Walls block line of sight and players' tokens,
   * obstacles ('low') only what climbs over them (or tokens too, when they're `sheer`). Players never get walls, only the doors they can see (not secret doors they haven't
   * found; opening one finds it).
   */
  app.patch('/campaigns/:cid/maps/:mid/walls', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const body = z
      .object({
        add: WALL.optional(), curve: CURVE.optional(), circle: CIRCLE.optional(), remove: z.string().max(20).optional(), toggle: z.string().max(20).optional(),
        lock: z.string().max(20).optional(), secret: z.string().max(20).optional(), reveal: z.string().max(20).optional(), clear: z.enum(['ai', 'all']).optional(),
        flip: z.string().max(20).optional(), sheer: z.string().max(20).optional(),
      })
      .parse(request.body ?? {});
    // A curve or circle, as its pieces.
    let pieces = null;
    if (body.curve) {
      const c = body.curve;
      pieces = arcThrough({ x: c.x1, y: c.y1 }, { x: c.mx, y: c.my }, { x: c.x2, y: c.y2 });
    } else if (body.circle) {
      pieces = circlePoints(body.circle, body.circle.r).map((p) => ({ x: Math.max(0, p.x), y: Math.max(0, p.y) }));
    }
    const adding = body.add ? 1 : pieces ? pieces.length - 1 : 0;
    if (adding && map.walls.length + adding > MAX_WALLS) throw new BadRequestError(`A map can have at most ${MAX_WALLS} walls.`);
    for (const id of [body.remove, body.toggle, body.lock, body.secret, body.reveal, body.flip, body.sheer]) {
      if (id !== undefined && !map.walls.some((w) => w.id === id)) throw new NotFoundError('No such wall');
    }
    for (const id of [body.toggle, body.lock, body.secret, body.reveal]) {
      if (id && !map.walls.find((w) => w.id === id).door) throw new BadRequestError("That's a wall, not a door.");
    }
    if (body.reveal && !map.walls.find((w) => w.id === body.reveal).secret) throw new BadRequestError("That isn't a secret door.");
    if (body.flip && !map.walls.find((w) => w.id === body.flip).one_way) throw new BadRequestError("That isn't a one-way wall.");
    if (body.sheer && map.walls.find((w) => w.id === body.sheer).kind !== 'low') throw new BadRequestError("That isn't an obstacle.");
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.clear === 'all') m.walls = [];
      if (body.clear === 'ai') m.walls = m.walls.filter((w) => w.source !== 'ai');
      if (body.remove) {
        const group = m.walls.find((w) => w.id === body.remove).group;
        m.walls = m.walls.filter((w) => w.id !== body.remove && !(group && w.group === group));
      }
      if (body.toggle) {
        const door = m.walls.find((w) => w.id === body.toggle);
        door.open = !door.open;
        if (door.open) door.locked = false;
      }
      if (body.lock) {
        const door = m.walls.find((w) => w.id === body.lock);
        door.locked = !door.locked;
        if (door.locked) door.open = false;
      }
      if (body.secret) {
        const door = m.walls.find((w) => w.id === body.secret);
        door.secret = !door.secret;
        door.revealed = false;
      }
      if (body.reveal) {
        // Found (players see it as a door from now on), or hidden again: shut, and wall to them once more.
        const door = m.walls.find((w) => w.id === body.reveal);
        door.revealed = !door.revealed;
        if (!door.revealed) door.open = false;
      }
      if (body.flip) {
        // The other side becomes the blind one: the same wall drawn the other way.
        const w = m.walls.find((x) => x.id === body.flip);
        [w.x1, w.y1, w.x2, w.y2] = [w.x2, w.y2, w.x1, w.y1];
      }
      if (body.sheer) {
        // All of it: every side of a crate, every piece of a curve.
        const one = m.walls.find((w) => w.id === body.sheer);
        const sheer = !one.sheer;
        for (const w of m.walls) if (w === one || (one.group && w.group === one.group)) w.sheer = sheer;
      }
      if (body.add) m.walls.push({ ...body.add, id: newTokenId(), open: false, source: 'dm' });
      if (pieces) {
        const group = newTokenId();
        const kind = (body.curve ?? body.circle).kind;
        for (let i = 1; i < pieces.length; i++) {
          m.walls.push({ x1: pieces[i - 1].x, y1: pieces[i - 1].y, x2: pieces[i].x, y2: pieces[i].y, door: false, kind, id: newTokenId(), open: false, source: 'dm', group });
        }
      }
    }, { by: request.user.id, reason: body.toggle || body.reveal ? 'door' : 'walls' });
    return maps.view(saved, a);
  });

  /**
   * Open or close a door. The DM can any; a player only a door they can see,
   * that isn't locked, within reach (a square and a half) of one of their tokens.
   */
  app.post('/campaigns/:cid/maps/:mid/doors/:wid/toggle', async (request) => {
    const a = access(request);
    const { map, view } = viewableMap(request);
    const door = (a.role === 'dm' ? map.walls : view.doors).find((w) => w.id === request.params.wid && (a.role !== 'dm' || w.door));
    if (!door) throw new NotFoundError('No such door');
    if (a.role !== 'dm') {
      if (door.locked) throw new BadRequestError("It's locked.");
      const near = map.tokens.some((t) => ownToken(t, request.user.id) && distanceToWall(t, door) <= doorReach(map));
      if (!near) throw new BadRequestError('Your character is too far away to reach that door.');
    }
    const saved = maps.change(a.cid, map.id, (m) => {
      const d = m.walls.find((w) => w.id === door.id);
      if (d && !(a.role !== 'dm' && d.locked)) {
        d.open = !d.open;
        if (d.open) d.locked = false; // an open door isn't locked
      }
    }, { by: request.user.id, reason: 'door' });
    return maps.view(saved, a);
  });

  /**
   * Light sources (DM): { add?: {x, y, bright, dim}, move?: {id, x, y}, remove?: id, clear?: ai | all }.
   * Radii are in the map's unit (a torch: 20 bright, 20 dim). Lights matter in darkness (fog.dark).
   */
  app.patch('/campaigns/:cid/maps/:mid/lights', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const body = z
      .object({
        add: z.object({ x: POINT, y: POINT, ...RADII }).optional(),
        move: z.object({ id: z.string().max(20), x: POINT, y: POINT }).optional(),
        remove: z.string().max(20).optional(),
        clear: z.enum(['ai', 'all']).optional(),
      })
      .parse(request.body ?? {});
    if (body.add && map.lights.length >= MAX_LIGHTS) throw new BadRequestError(`A map can have at most ${MAX_LIGHTS} lights.`);
    if (body.add && body.add.bright + body.add.dim <= 0) throw new BadRequestError('A light needs some reach.');
    for (const id of [body.remove, body.move?.id]) {
      if (id !== undefined && !map.lights.some((l) => l.id === id)) throw new NotFoundError('No such light');
    }
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.clear === 'all') m.lights = [];
      if (body.clear === 'ai') m.lights = m.lights.filter((l) => l.source !== 'ai');
      if (body.remove) m.lights = m.lights.filter((l) => l.id !== body.remove);
      if (body.move) Object.assign(m.lights.find((l) => l.id === body.move.id), { x: body.move.x, y: body.move.y });
      if (body.add) m.lights.push({ ...body.add, id: newTokenId(), source: 'dm' });
    }, { by: request.user.id, reason: 'lights' });
    return maps.view(saved, a);
  });

  /**
   * Roads and rivers (DM): { add?: { kind: road | river, x1, y1, x2, y2 }, remove?: id, clear?: all }. Drawn a
   * stretch at a time, end to end; journeys keep to them where that's quicker.
   */
  app.patch('/campaigns/:cid/maps/:mid/roads', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const body = z
      .object({ add: z.object({ kind: z.enum(ROAD_KINDS), x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number() }).optional(), remove: z.string().max(20).optional(), clear: z.literal('all').optional() })
      .parse(request.body ?? {});
    if (body.add && map.roads.length >= MAX_ROADS) throw new BadRequestError(`A map can have at most ${MAX_ROADS} stretches of road and river.`);
    if (body.remove && !map.roads.some((x) => x.id === body.remove)) throw new NotFoundError('No such road');
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.clear) m.roads = [];
      if (body.remove) m.roads = m.roads.filter((x) => x.id !== body.remove);
      if (body.add) m.roads.push({ ...body.add, id: newTokenId() });
    }, { by: request.user.id, reason: 'roads' });
    return maps.view(saved, a);
  });

  /** Difficult terrain (DM): { add?: {points: [[x, y], ...]}, remove?: id, clear?: ai | all }. Moving through it costs double. */
  app.patch('/campaigns/:cid/maps/:mid/terrain', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const body = z
      .object({
        add: z.object({ points: z.array(z.tuple([POINT, POINT])).min(3).max(200), water: z.boolean().optional() }).optional(),
        remove: z.string().max(20).optional(),
        clear: z.enum(['ai', 'all']).optional(),
      })
      .parse(request.body ?? {});
    if (body.add && map.terrain.length >= MAX_TERRAIN) throw new BadRequestError(`A map can have at most ${MAX_TERRAIN} areas of difficult terrain.`);
    if (body.remove && !map.terrain.some((t) => t.id === body.remove)) throw new NotFoundError('No such area');
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.clear === 'all') m.terrain = [];
      if (body.clear === 'ai') m.terrain = m.terrain.filter((t) => t.source !== 'ai');
      if (body.remove) m.terrain = m.terrain.filter((t) => t.id !== body.remove);
      if (body.add) m.terrain.push({ id: newTokenId(), points: body.add.points, ...(body.add.water && { water: true }), source: 'dm' });
    }, { by: request.user.id, reason: 'terrain' });
    return maps.view(saved, a);
  });

  /**
   * Raised areas (DM): { add?: {points: [[x, y], ...], height, bridge?}, set?: {id, height?, points?, bridge?}, accept?: id | all, remove?: id, clear?: ai | all }.
   * The AI's guesses (source ai) become the DM's when accepted or corrected (a new height, shape or bridge).
   * Roofs, wall-walks, cliffs: flat-topped parts of the map higher (or lower) than the ground, in feet.
   * Tokens standing in one are that high; players' sight goes over them only if the line clears their edges.
   */
  app.patch('/campaigns/:cid/maps/:mid/raised', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const HEIGHT = z.number().min(-MAX_HEIGHT_FT).max(MAX_HEIGHT_FT);
    const body = z
      .object({
        add: z.object({ points: z.array(z.tuple([POINT, POINT])).min(3).max(200), height: HEIGHT, bridge: z.boolean().optional(), sheer: z.boolean().optional() }).optional(),
        set: z.object({ id: z.string().max(20), height: HEIGHT.optional(), points: z.array(z.tuple([POINT, POINT])).min(3).max(200).optional(), bridge: z.boolean().optional(), sheer: z.boolean().optional() }).optional(),
        accept: z.string().max(20).optional(),
        remove: z.string().max(20).optional(),
        clear: z.enum(['ai', 'all']).optional(),
      })
      .parse(request.body ?? {});
    if (body.add && map.raised.length >= MAX_RAISED) throw new BadRequestError(`A map can have at most ${MAX_RAISED} raised areas.`);
    for (const id of [body.remove, body.set?.id, body.accept === 'all' ? null : body.accept]) if (id && !map.raised.some((r) => r.id === id)) throw new NotFoundError('No such area');
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.clear === 'all') m.raised = [];
      if (body.clear === 'ai') m.raised = m.raised.filter((r) => r.source !== 'ai');
      if (body.remove) m.raised = m.raised.filter((r) => r.id !== body.remove);
      // The AI's guesses: accepted as they are (one, or 'all'), or corrected (a height set), they become the DM's and stay through the next AI draft.
      const own = (r) => { if (r.source === 'ai') r.source = 'dm'; };
      if (body.accept) for (const r of m.raised) if (body.accept === 'all' || r.id === body.accept) own(r);
      if (body.set) {
        const r = m.raised.find((x) => x.id === body.set.id);
        if (body.set.height !== undefined) r.height = body.set.height;
        if (body.set.points) r.points = body.set.points;
        if (body.set.bridge !== undefined) r.bridge = body.set.bridge;
        if (body.set.sheer !== undefined) r.sheer = body.set.sheer;
        own(r);
      }
      if (body.add) m.raised.push({ id: newTokenId(), points: body.add.points, height: body.add.height, bridge: !!body.add.bridge, sheer: !!body.add.sheer, source: 'dm' });
    }, { by: request.user.id, reason: 'raised areas' });
    return maps.view(saved, a);
  });

  /**
   * Roofs and ceilings (DM): { add?: {points: [[x, y], ...], height, material?}, set?: {id, height?, points?, material?}, remove?: id, clear?: all }.
   * `material` (ROOF_MATERIALS) is what the roof is drawn as in play.
   * `height` is the underside of the roof in feet above the map's ground: flyers under it can't go higher
   * or over the walls below it (moveBlocked).
   */
  app.patch('/campaigns/:cid/maps/:mid/roofs', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const HEIGHT = z.number().min(1).max(MAX_HEIGHT_FT);
    const SHAPE = z.array(z.tuple([POINT, POINT])).min(3).max(200);
    const body = z
      .object({
        add: z.object({ points: SHAPE, height: HEIGHT, material: z.enum(ROOF_MATERIALS).optional() }).optional(),
        set: z.object({ id: z.string().max(20), height: HEIGHT.optional(), points: SHAPE.optional(), material: z.enum(ROOF_MATERIALS).optional() }).optional(),
        remove: z.string().max(20).optional(),
        clear: z.enum(['all']).optional(),
      })
      .parse(request.body ?? {});
    if (body.add && map.roofs.length >= MAX_ROOFS) throw new BadRequestError(`A map can have at most ${MAX_ROOFS} roofs.`);
    for (const id of [body.remove, body.set?.id]) if (id && !map.roofs.some((r) => r.id === id)) throw new NotFoundError('No such roof');
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.clear === 'all') m.roofs = [];
      if (body.remove) m.roofs = m.roofs.filter((r) => r.id !== body.remove);
      if (body.set) {
        const r = m.roofs.find((x) => x.id === body.set.id);
        if (body.set.height !== undefined) r.height = body.set.height;
        if (body.set.points) r.points = body.set.points;
        if (body.set.material) r.material = body.set.material;
        if (r.source !== 'dm') r.source = 'dm';
      }
      if (body.add) m.roofs.push({ id: newTokenId(), points: body.add.points, height: body.add.height, source: 'dm', ...(body.add.material && { material: body.add.material }) });
    }, { by: request.user.id, reason: 'roofs' });
    return maps.view(saved, a);
  });

  /**
   * Stairs and ladders (DM): { add?: {kind, x1, y1, x2, y2}, remove?: id, clear?: ai | all }.
   * Each is a line up it from the bottom to the top. Going between heights by stairs costs no
   * extra movement; by a ladder it's climbing (see pathCost).
   */
  app.patch('/campaigns/:cid/maps/:mid/climbs', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const body = z
      .object({
        add: z.object({ kind: z.enum(CLIMB_KINDS), x1: POINT, y1: POINT, x2: POINT, y2: POINT }).optional(),
        remove: z.string().max(20).optional(),
        clear: z.enum(['ai', 'all']).optional(),
      })
      .parse(request.body ?? {});
    if (body.add && map.climbs.length >= MAX_CLIMBS) throw new BadRequestError(`A map can have at most ${MAX_CLIMBS} stairs and ladders.`);
    if (body.remove && !map.climbs.some((c) => c.id === body.remove)) throw new NotFoundError('No such stairs or ladder');
    const saved = maps.change(a.cid, map.id, (m) => {
      if (body.clear === 'all') m.climbs = [];
      if (body.clear === 'ai') m.climbs = m.climbs.filter((c) => c.source !== 'ai');
      if (body.remove) m.climbs = m.climbs.filter((c) => c.id !== body.remove);
      if (body.add) m.climbs.push({ id: newTokenId(), ...body.add, source: 'dm' });
    }, { by: request.user.id, reason: 'stairs and ladders' });
    return maps.view(saved, a);
  });

  /**
   * Draft the walls and doors with the AI (DM), in the background. Replaces the AI's earlier draft; walls the DM drew stay.
   * { effort? }: how hard the AI thinks (low to max); left out, the `walls` task's (EFFORT_WALLS).
   */
  app.post('/campaigns/:cid/maps/:mid/walls/draft', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const effort = request.body?.effort ?? null;
    if (effort !== null && !EFFORTS.includes(effort)) throw new BadRequestError(`Effort must be one of: ${EFFORTS.join(', ')}.`);
    if (map.wall_draft.status === 'pending') throw new BadRequestError('The AI is already drafting walls for this map.');
    mapAiAllowed(request.user.id);
    draftWallsInBackground(a.cid, map, request.user.id, effort);
    return maps.view(maps.get(a.cid, map.id), a);
  });

  /**
   * Walls, doors and lights from a map maker's Universal VTT file (.dd2vtt,
   * .uvtt) of this map (DM): { data: base64 }. Exact, no AI. Replaces those from
   * an earlier file; the DM's own and the AI's stay. The file is stretched to
   * fit the map's picture, so an export at another size still lines up.
   */
  app.post('/campaigns/:cid/maps/:mid/walls/file', upload, async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    const { data } = z.object({ data: z.string().min(1) }).parse(request.body);
    const buf = Buffer.from(data, 'base64');
    if (!isUvtt(buf)) throw new BadRequestError("That isn't a Universal VTT file. Export the map as .dd2vtt or .uvtt (Dungeondraft, Dungeon Alchemist and many map makers can).");
    const doc = readUvtt(buf);
    let notes = '';
    const saved = maps.change(a.cid, map.id, (m) => {
      notes = applyUvtt(m, doc);
    }, { by: request.user.id, reason: 'walls from a file' });
    return { ...maps.view(saved, a), file_notes: notes };
  });

  /**
   * The map as a Universal VTT file (DM), to use it in another VTT or map
   * maker: its picture (the one shown now), grid, walls, doors and lights.
   */
  app.get('/campaigns/:cid/maps/:mid/export.dd2vtt', async (request, reply) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    if (!map.grid) throw new BadRequestError('This map has no grid yet. Set its grid first: the file measures everything in squares.');
    const png = await sharp(maps.imagePath(a.cid, map.id).path).png().toBuffer();
    const name = map.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 80) || 'map';
    return reply
      .type('application/json')
      .header('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}.dd2vtt"; filename*=UTF-8''${encodeURIComponent(name)}.dd2vtt`)
      .header('Cache-Control', 'private, no-store')
      .send(JSON.stringify(toUvtt(map, png)));
  });

  /** Read the map with the AI again (DM). Its grid, scale and description are replaced. */
  app.post('/campaigns/:cid/maps/:mid/read', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    if (map.reading.status === 'pending') throw new BadRequestError('This map is already being read.');
    mapAiAllowed(request.user.id);
    readMapInBackground(a.cid, map, request.user.id);
    return maps.view(maps.get(a.cid, map.id), a);
  });

  /** Remove a map (DM). It's only marked removed; the archive keeps everything. */
  app.delete('/campaigns/:cid/maps/:mid', async (request) => {
    const a = access(request, { dm: true });
    const { map } = viewableMap(request);
    maps.change(a.cid, map.id, (m) => {
      m.removed = true;
    }, { by: request.user.id, reason: 'removed' });
    return { ok: true };
  });

  /** A token linked to a record gets that record's current title (the DM only sends the id). */
  const linkRecord = (cid, body) => {
    if (!body.record) return;
    const [r] = kb.getMany(cid, [body.record.id]);
    if (!r) throw new BadRequestError('No such record.');
    body.record = { id: r.id, title: r.title };
  };

  /** A place or token linked to a wiki page gets that page's current title (the DM only sends the id). */
  const linkPage = (cid, body) => {
    if (!body.page) return;
    const p = wiki.get(cid, body.page.id);
    body.page = { id: p.id, title: p.title };
  };

  Object.assign(r, { clearCharacter, linkPage, linkRecord, mapAiAllowed, moveClock, moveGroup, viewableMap });
}
