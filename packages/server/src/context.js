/** Wires the server's parts together. Tests pass fakes for llm/embedder. */
import { config as defaultConfig, paths as defaultPaths } from './config.js';
import { openDb } from './db/index.js';
import { createArchive } from './archive.js';
import { createStore } from './store.js';
import { createAuth } from './auth.js';
import { createLLM } from './llm/index.js';
import { createEmbedder } from './kb/embeddings.js';
import { createSearch } from './kb/search.js';
import { createKB } from './kb/store.js';
import { createArchivist } from './kb/archivist.js';
import { createUpdates } from './kb/updates.js';
import { createHandouts } from './table/handouts.js';
import { createWiki } from './wiki/store.js';
import { createWikiEmbeds } from './wiki/embeds.js';
import { createWikiBoards } from './wiki/boards.js';
import { createWikiAsOf } from './wiki/asof.js';
import { createWikiAI } from './wiki/ai.js';
import { createWikiPictures } from './wiki/pictures.js';
import { linkWikiToMaps } from './wiki/maps.js';
import { createRolls } from './table/rolls.js';
import { createRollCalls } from './table/roll-calls.js';
import { createRests } from './sheets/rests.js';
import { createEditions } from './sheets/editions.js';
import { createCreatures } from './creatures/store.js';
import { createCreatureFinder } from './creatures/find.js';
import { createItems } from './items/store.js';
import { createItemFinder } from './items/find.js';
import { createMerchants } from './items/merchants.js';
import { createStashes } from './items/stash.js';
import { createMapAssets } from './maps/assets.js';
import { createMapStamps } from './maps/stamps.js';
import { createModules } from './modules/store.js';
import { createWatcher } from './modules/watch.js';
import { createGiving } from './modules/give.js';
import { createModuleAi } from './modules/play.js';
import { createModuleRepair } from './modules/repair.js';
import { createModuleBuilder } from './modules/builder.js';
import { createPipeline } from './pipeline/ingest.js';
import { createJobs } from './jobs.js';
import { createQA } from './qa/agent.js';
import { createBooks } from './sheets/books.js';
import { createSpells } from './sheets/spells.js';
import { createForms } from './sheets/forms.js';
import { createSheetReview } from './sheets/review.js';
import { createSheets } from './sheets/store.js';
import { createSheetImport } from './sheets/import.js';
import { createMaps } from './maps/store.js';
import { createMapReader } from './maps/read.js';
import { createDesignDrafter } from './maps/design-draft.js';
import { createStatBlocks } from './maps/stats.js';
import { createPictures, createPictureDescriber } from './sheets/pictures.js';
import { createRecordings } from './recording/recordings.js';
import { createEngine } from './recording/engines.js';
import path from 'node:path';

export async function createContext({ config = defaultConfig, paths = defaultPaths, llm, embedder, log, fetchImage } = {}) {
  const db = openDb(paths.db);
  const archive = createArchive(paths.archive);
  const store = createStore({ db, archive, config });
  const auth = createAuth({ db, archive, ...config.auth });
  llm ??= createLLM({ db, config });
  if (embedder === undefined) {
    embedder = await createEmbedder({ ...config.embeddings, cacheDir: paths.models });
  }
  const search = createSearch({ db, embedder });
  const kb = createKB({ db, search, config });
  // The DM's wiki: beside the knowledge base, not in it. Ask reads it, filtered to the asker.
  // Its pictures come from wikiPictures (made below, once creatures, items, maps and handouts exist).
  const wiki = createWiki({ db, archive, store, search, pictures: { has: (cid, id) => wikiPictures.has(cid, id) } });
  // A changed sheet reaches the archivist once the player stops editing for a while.
  // Making another character active (or renaming the active one) changes who the player plays.
  const sheets = createSheets({ db, archive, store, onSave: (cid) => jobs.scheduleUpdates(cid), onSwitch: (cid, uid, sheet) => auth.setCharacterName(cid, uid, sheet.name) });
  const pictures = createPictures({ db, archive, store });
  const maps = createMaps({ db, archive, store, pictures, sheets });
  maps.markObstacles({ log });
  // A character's token shows the sheet's hit points: maps with it are sent again when the sheet changes.
  sheets.events.on('save', ({ campaign_id, user_id }) => maps.sheetChanged(campaign_id, user_id));
  // Places and tokens linked to a wiki page follow its title, and lose the link when it's deleted.
  linkWikiToMaps({ wiki, maps });
  // What happened on the maps on a session's day goes to the archivist with the transcript.
  const archivist = createArchivist({ db, store, kb, search, llm, config, mapEvents: (cid, date) => sessionEvents(cid, date) });
  const handouts = createHandouts({ db, archive, store, llm });
  const creatures = createCreatures({ db, archive, store });
  const items = createItems({ db, archive, store });
  const merchants = createMerchants({ db, archive, store });
  const stashes = createStashes({ db, archive, store });
  const mapAssets = createMapAssets({ db, archive, store });
  const mapStamps = createMapStamps({ db, archive, store });
  // The wiki's pictures: uploaded, or copied from a creature, item, merchant, map, handout or token.
  const wikiPictures = createWikiPictures({ archive, store, creatures, items, merchants, maps, handouts, pictures });
  // Live embeds in pages (stage 9a): creatures, items, merchants, handouts and maps, per viewer.
  wiki.appEmbeds = createWikiEmbeds({ creatures, items, merchants, handouts, maps });
  handouts.events.on('update', ({ campaign_id }) => jobs.scheduleUpdates(campaign_id));
  // Sheet changes, late note edits and handouts reach the archivist between sessions.
  const updates = createUpdates({ db, store, archive, handoutsBetween: handouts.forArchivist });
  const pipeline = createPipeline({ db, store, archive, search, kb, archivist, updates, config });
  // The AI proposes wiki changes from what the archivist changed; the DM approves them.
  // Boards (stage 10a): the DM's and players' own.
  const wikiBoards = createWikiBoards({ db, archive, store, wiki });
  // The wiki and the maps as they were at a moment (stage 11), from the archive.
  const wikiAsOf = createWikiAsOf({ db, wiki, maps, archive, store, config });
  const wikiAI = createWikiAI({ db, archive, store, kb, wiki, wikiPictures, search, llm, config });
  const jobs = createJobs({ db, store, search, pipeline, wiki, wikiAI, config, log });
  const books = createBooks({ dir: config.booksDir, log });
  // The campaign's rules edition (2014 or 2024): rests, Ask and lookups in the books follow it.
  const editions = createEditions({ store, books, config });
  const rolls = createRolls({ db });
  const rollCalls = createRollCalls({ db });
  const modules = createModules({ db, archive, store, rolls, off: !!config.modules?.off });
  const moduleBuilder = createModuleBuilder({ llm, modules });
  modules.askAi = createModuleAi({ llm });
  // Modules hear damage, healing, conditions, levels, death saves and spells ending, however they changed.
  createWatcher({ maps, sheets, store, modules });
  // Modules give items and coins to characters (give_item, give_coins).
  modules.give = createGiving({ sheets, items, store });
  // After an update, index.js has every module checked again (and fixed by the AI where it broke).
  const moduleRepair = createModuleRepair({ modules, builder: moduleBuilder, archive, store, auto: config.modules?.autoRepair !== false });
  // What happened on the maps and what campaign modules said at the table, in order, for the archivist.
  const sessionEvents = (cid, date) => {
    const hour = config.notes.rolloverHour;
    const at = (line) => {
      const [, hh, mm] = /^\[(\d\d):(\d\d)\]/.exec(line) ?? [0, 0, 0];
      return ((Number(hh) - hour + 24) % 24) * 60 + Number(mm);
    };
    const said = modules.eventsOn(cid, date, hour).map((x) => x.line);
    if (!said.length) return maps.eventsOn(cid, date, hour);
    return [...maps.eventsOn(cid, date, hour), ...said].map((line, i) => ({ line, i })).sort((a, b) => at(a.line) - at(b.line) || a.i - b.i).map((x) => x.line);
  };
  const qa = createQA({ db, store, kb, search, books, creatures, editions, wiki, modules, llm, config });
  const rests = createRests({ db, archive, store, sheets, rolls, books, config, editions });
  // Each long rest the DM calls counts towards merchants restocking.
  rests.events.on('rest', (rest) => {
    if (rest.kind !== 'long') return;
    try {
      merchants.longRest(rest.campaign_id, { at: rest.at });
    } catch (err) {
      log?.error?.(err);
    }
  });
  const spells = createSpells({ books, llm, editions });
  const forms = createForms({ books, llm, editions });
  const sheetImport = createSheetImport({ llm });
  const sheetReview = createSheetReview({ books, llm, editions, config });
  const pictureDescriber = createPictureDescriber({ llm });
  const mapReader = createMapReader({ llm });
  const designDrafter = createDesignDrafter({ llm });
  const statBlocks = createStatBlocks({ llm, books, creatures, editions });
  const creatureFinder = createCreatureFinder({ llm, books, editions, ...(fetchImage && { fetchImage }) });
  const itemFinder = createItemFinder({ llm, books, items, editions, ...(fetchImage && { fetchImage }) });
  // Sessions recorded from Discord, transcribed on this PC (or by Groq). The bot itself starts with the server (index.js).
  const recordings = createRecordings({
    root: paths.recordings ?? path.join(path.dirname(paths.db), 'recordings'),
    store,
    config,
    engine: () => createEngine(config.transcribe, { cacheDir: paths.models }),
    log,
  });

  // If the database was lost or replaced, bring back accounts and campaigns from the archive.
  const restored = store.restoreFromArchive();
  for (const slug of restored) {
    const c = db.prepare('SELECT id FROM campaigns WHERE slug = ?').get(slug);
    await pipeline.reindexNotes(c.id);
    await wiki.reindex(c.id);
  }
  maps.failInterrupted();
  creatures.failInterrupted();
  items.failInterrupted();
  // Search docs embedded before long text was embedded in windows (only their opening) are embedded again, in the background.
  search.reembedStale().catch((err) => log?.error?.(err));
  // Changes made while the server was off (or before its last run finished) still reach the archivist.
  for (const { id } of db.prepare('SELECT id FROM campaigns').all()) if (updates.pendingSince(id)) jobs.scheduleUpdates(id);

  return { config, paths, db, archive, store, auth, llm, embedder, search, kb, archivist, updates, handouts, wiki, wikiAI, wikiPictures, wikiBoards, wikiAsOf, creatures, rolls, rollCalls, rests, modules, moduleBuilder, moduleRepair, sessionEvents, items, itemFinder, merchants, stashes, mapAssets, mapStamps, pipeline, jobs, qa, books, editions, spells, forms, sheets, sheetImport, sheetReview, maps, mapReader, designDrafter, statBlocks, creatureFinder, pictures, pictureDescriber, recordings, discordBots: null, restored };
}
