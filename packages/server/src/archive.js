/**
 * The archive: the permanent source of truth, stored as plain files.
 *
 *   <root>/_server/accounts.json       users (with password hashes) - so accounts and
 *                                       note ownership survive losing the database
 *   <root>/<campaign-slug>/
 *     campaign.json
 *     members.json                     memberships (user id, role, character)
 *     speakers.json                    current speaker map  (+ history/speakers-<ts>.json)
 *     settings.json                    the DM's campaign settings (+ history/settings-<ts>.json)
 *     ai.json                          the admin's AI model and effort per task for this campaign (+ history/ai-<ts>.json)
 *     glossary.json                    current glossary     (+ history/glossary-<ts>.json)
 *     corrections.jsonl                DM corrections, append-only
 *     player-notes/<YYYY-MM-DD>.jsonl  private player notes, append-only; an edit or a
 *                                       delete is a later line with the same id
 *     character-sheets/<user id>.jsonl each save's changes to a player's first character's sheet, append-only
 *     character-sheets/<user id>-<n>.jsonl  the same for their character number n (2, 3, ...)
 *     character-sheets/<user id>.characters.jsonl  which of their characters is active and which they deleted
 *                                       (the whole record each change, append-only)
 *     character-sheets/uploads/        sheets players uploaded, as uploaded
 *     maps/<map id>/image.<ext>        a map the DM imported, as uploaded
 *     maps/<map id>/changes.jsonl      each change to that map, append-only
 *     maps/<map id>/source.pdf         the PDF, when the map is a page of one
 *     maps/<map id>/pins/<user id>.jsonl  someone's private pins on it (the whole list each time)
 *     characters/<user id>/<kind>-<ts>.<ext>  a player's token or full picture of their character, as uploaded
 *     characters/<user id>/pictures.jsonl     which of them are in use (the whole record each time)
 *     characters/<user id>/pictures-<n>.jsonl the same for their character number n (2, 3, ...)
 *     handouts/<id>/<picture file>     a handout's picture, as uploaded
 *     handouts/<id>/changes.jsonl      the whole handout after each change, append-only
 *     maps/<map id>/tokens/<file>      a picture the DM gave a token (NPCs, enemies), as uploaded
 *     creatures/<id>/<picture file>    a picture for one of the DM's saved creatures, as uploaded
 *     creatures/<id>/changes.jsonl     the whole creature after each change, append-only
 *     items/<id>/<picture file>        a picture for one of the DM's saved items, as uploaded
 *     items/<id>/changes.jsonl         the whole item after each change, append-only
 *     merchants/<id>/<picture file>    a merchant's picture, as uploaded
 *     merchants/<id>/changes.jsonl     the whole merchant (stock, prices, sales) after each change, append-only
 *     stashes/<id>/changes.jsonl       the party stash (coins, items, who moved what) after each change, append-only
 *     map_assets/<id>/<picture file>   one of the DM's own assets for the map creator, as uploaded
 *     map_assets/<id>/changes.jsonl    the whole asset after each change, append-only
 *     rests.jsonl                      short and long rests the DM called, append-only
 *     chat.jsonl                       the table chat (table/chat.js), append-only
 *     module-messages.jsonl            what campaign modules said to the table or a player, append-only
 *     module-requests.jsonl            what the module builder couldn't do (for the owner), append-only
 *     wiki/<id>/changes.jsonl          the whole page of the DM's wiki after each save, append-only
 *     wiki/proposals.jsonl             what the AI proposed for the wiki, the whole proposal after each change (append-only)
 *     wiki/pictures/<id>.<ext>         a picture for the wiki, as uploaded (or copied from a creature, item, map, handout or token)
 *     wiki/pictures/pictures.jsonl     one line per wiki picture: its id, file, size and where it came from (append-only)
 *     sessions/0001/
 *       transcript.txt                 byte-for-byte as uploaded, read-only
 *       meta.json                      number, title, played_on, sha256
 *     outputs/v<pipeline>/<timestamp>-<run>/  knowledge-base snapshot + journal per run
 *     deleted.json                     only if the admin deleted the campaign: it is then
 *                                       skipped by restore, but every file is kept
 *
 * The app never modifies or deletes archived content (the "current"
 * speakers/glossary/members/accounts files are replaced, with history kept
 * for speakers and glossary). Back this folder up; the database can be
 * rebuilt from it.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PIPELINE_VERSION } from './config.js';

export class ArchiveConflictError extends Error {}

const pad = (n) => String(n).padStart(4, '0');
const mapDir = (id) => {
  if (!/^[a-f0-9]{10}$/.test(String(id))) throw new Error(`Bad map id: ${id}`);
  return String(id);
};
const userDir = (id) => {
  if (!Number.isInteger(Number(id)) || Number(id) <= 0) throw new Error(`Bad user id: ${id}`);
  return String(Number(id));
};
/** The archive folders the DM's items, merchants, and map creator assets and stamps live in. */
const LIBRARY_FOLDERS = ['items', 'merchants', 'stashes', 'map_assets', 'map_stamps', 'modules', 'module_data'];
const libraryDir = (folder) => {
  if (!LIBRARY_FOLDERS.includes(folder)) throw new Error(`Bad library folder: ${folder}`);
  return folder;
};
const characterNumber = (n) => {
  if (!Number.isInteger(Number(n)) || Number(n) <= 0) throw new Error(`Bad character number: ${n}`);
  return Number(n);
};
/** A character's sheet file: <user id>.jsonl for the first, <user id>-<n>.jsonl for the others. */
const sheetFile = (userId, number = 1) => (characterNumber(number) === 1 ? `${userDir(userId)}.jsonl` : `${userDir(userId)}-${characterNumber(number)}.jsonl`);
/** A character's pictures record: pictures.jsonl for the first, pictures-<n>.jsonl for the others. */
const picturesFile = (number = 1) => (characterNumber(number) === 1 ? 'pictures.jsonl' : `pictures-${characterNumber(number)}.jsonl`);
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export function createArchive(root) {
  const campaignDir = (slug) => path.join(root, slug);
  const sessionDir = (slug, n) => path.join(root, slug, 'sessions', pad(n));

  const writeJson = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  };
  const readJson = (file, fallback) => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return fallback;
      throw err;
    }
  };
  const appendLine = (file, obj) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(obj) + '\n');
  };
  const readLines = (file) =>
    fs.existsSync(file)
      ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
      : [];

  /** Replace a "current" file, keeping the previous version in history/. */
  const replaceWithHistory = (slug, name, data) => {
    const file = path.join(campaignDir(slug), `${name}.json`);
    if (fs.existsSync(file)) {
      const hist = path.join(campaignDir(slug), 'history', `${name}-${stamp()}.json`);
      fs.mkdirSync(path.dirname(hist), { recursive: true });
      fs.copyFileSync(file, hist);
    }
    writeJson(file, data);
  };

  return {
    root,

    saveAccounts: (users) => writeJson(path.join(root, '_server', 'accounts.json'), users),
    readAccounts: () => readJson(path.join(root, '_server', 'accounts.json'), []),

    saveCampaign(campaign) {
      const file = path.join(campaignDir(campaign.slug), 'campaign.json');
      if (!fs.existsSync(file)) writeJson(file, campaign);
    },

    /** True if a campaign folder already uses this slug (including deleted campaigns). */
    hasCampaign: (slug) => fs.existsSync(campaignDir(slug)),

    /** Mark a campaign deleted. Adds deleted.json; nothing in the folder is changed or removed. */
    markDeleted(slug, info) {
      const file = path.join(campaignDir(slug), 'deleted.json');
      if (!fs.existsSync(file)) writeJson(file, info);
    },

    saveMembers: (slug, members) => writeJson(path.join(campaignDir(slug), 'members.json'), members),

    /**
     * Store a transcript permanently. Uploading identical bytes again is a
     * no-op; different bytes for an existing session number is refused.
     * @returns {{ checksum: string, alreadyArchived: boolean }}
     */
    saveTranscript(slug, meta, transcriptBuf) {
      const dir = sessionDir(slug, meta.number);
      const file = path.join(dir, 'transcript.txt');
      const checksum = sha256(transcriptBuf);
      if (fs.existsSync(file)) {
        const existing = sha256(fs.readFileSync(file));
        if (existing !== checksum) {
          throw new ArchiveConflictError(
            `Session ${meta.number} already has a different transcript archived. Archived transcripts are never replaced.`,
          );
        }
        return { checksum, alreadyArchived: true };
      }
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, transcriptBuf, { flag: 'wx' });
      fs.chmodSync(file, 0o444);
      writeJson(path.join(dir, 'meta.json'), {
        number: meta.number,
        title: meta.title ?? null,
        played_on: meta.played_on,
        sha256: checksum,
        uploaded_at: new Date().toISOString(),
      });
      return { checksum, alreadyArchived: false };
    },

    /**
     * A session built from players' notes, with no transcript (yet): only its meta.json, sha256 null.
     * A transcript uploaded later is archived as usual and its meta.json replaces this one.
     */
    saveNotesSession(slug, meta) {
      const dir = sessionDir(slug, meta.number);
      if (fs.existsSync(path.join(dir, 'transcript.txt')) || fs.existsSync(path.join(dir, 'meta.json'))) return;
      writeJson(path.join(dir, 'meta.json'), { number: meta.number, title: meta.title ?? null, played_on: meta.played_on, sha256: null, source: 'notes', created_at: new Date().toISOString() });
    },

    readTranscript(slug, number) {
      return fs.readFileSync(path.join(sessionDir(slug, number), 'transcript.txt'), 'utf8');
    },

    saveSpeakers: (slug, speakers) => replaceWithHistory(slug, 'speakers', speakers),
    saveGlossary: (slug, glossary) => replaceWithHistory(slug, 'glossary', glossary),
    saveSettings: (slug, settings) => replaceWithHistory(slug, 'settings', settings),
    saveAiSettings: (slug, ai) => replaceWithHistory(slug, 'ai', ai),

    appendCorrection: (slug, correction) => appendLine(path.join(campaignDir(slug), 'corrections.jsonl'), correction),

    appendPlayerNote: (slug, note) =>
      appendLine(path.join(campaignDir(slug), 'player-notes', `${note.session_date}.jsonl`), note),

    /** Every line of one session date's notes file (notes, then any edits and deletes), oldest first. */
    readPlayerNotes: (slug, date) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error(`Bad date: ${date}`);
      return readLines(path.join(campaignDir(slug), 'player-notes', `${date}.jsonl`));
    },

    /** A save's changes to one of a player's characters (number 1, their first, keeps the file it always had). */
    appendSheetChanges: (slug, userId, entry, number = 1) =>
      appendLine(path.join(campaignDir(slug), 'character-sheets', sheetFile(userId, number)), entry),

    readSheetChanges: (slug, userId, number = 1) => readLines(path.join(campaignDir(slug), 'character-sheets', sheetFile(userId, number))),

    /** Which of a player's characters is active and which they deleted: { saved_at, by, active, deleted: [{ number, at }] }, the whole record each time. */
    appendCharacterList: (slug, userId, entry) =>
      appendLine(path.join(campaignDir(slug), 'character-sheets', `${userDir(userId)}.characters.jsonl`), entry),

    readCharacterList: (slug, userId) => readLines(path.join(campaignDir(slug), 'character-sheets', `${userDir(userId)}.characters.jsonl`)),

    /** Keep an uploaded sheet file exactly as uploaded. @returns {string} its file name */
    saveSheetUpload(slug, userId, filename, buf) {
      const safe = String(filename || 'sheet').replace(/[^\w.-]+/g, '_').slice(-80);
      const name = `${Number(userId)}-${stamp()}-${safe}`;
      const file = path.join(campaignDir(slug), 'character-sheets', 'uploads', name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, buf, { flag: 'wx' });
      return name;
    },

    /** Keep an imported map's image exactly as uploaded (never replaced). */
    saveMapImage(slug, mapId, file, buf) {
      const dest = path.join(campaignDir(slug), 'maps', mapDir(mapId), file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf, { flag: 'wx' });
    },

    mapImagePath: (slug, mapId, file) => path.join(campaignDir(slug), 'maps', mapDir(mapId), path.basename(file)),

    appendMapChanges: (slug, mapId, entry) => appendLine(path.join(campaignDir(slug), 'maps', mapDir(mapId), 'changes.jsonl'), entry),

    readMapChanges: (slug, mapId) => readLines(path.join(campaignDir(slug), 'maps', mapDir(mapId), 'changes.jsonl')),

    appendMapPins: (slug, mapId, userId, entry) => appendLine(path.join(campaignDir(slug), 'maps', mapDir(mapId), 'pins', `${Number(userId)}.jsonl`), entry),

    /** Keep a player's picture of their character exactly as uploaded (never replaced). */
    saveCharacterImage(slug, userId, file, buf) {
      const dest = path.join(campaignDir(slug), 'characters', userDir(userId), path.basename(file));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf, { flag: 'wx' });
    },

    characterImagePath: (slug, userId, file) => path.join(campaignDir(slug), 'characters', userDir(userId), path.basename(file)),

    appendCharacterPictures: (slug, userId, entry, number = 1) => appendLine(path.join(campaignDir(slug), 'characters', userDir(userId), picturesFile(number)), entry),

    /** Keep a handout's picture exactly as uploaded (never replaced). */
    saveHandoutImage(slug, id, file, buf) {
      const dest = path.join(campaignDir(slug), 'handouts', mapDir(id), path.basename(file));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf, { flag: 'wx' });
    },

    handoutImagePath: (slug, id, file) => path.join(campaignDir(slug), 'handouts', mapDir(id), path.basename(file)),

    appendHandout: (slug, id, entry) => appendLine(path.join(campaignDir(slug), 'handouts', mapDir(id), 'changes.jsonl'), entry),

    appendWikiPage: (slug, id, entry) => appendLine(path.join(campaignDir(slug), 'wiki', mapDir(id), 'changes.jsonl'), entry),

    /** What the AI proposed for the wiki: the whole proposal after each change (made, approved, rejected). */
    appendWikiProposal: (slug, entry) => appendLine(path.join(campaignDir(slug), 'wiki', 'proposals.jsonl'), entry),

    /** A board (wiki space stage 10a): the whole board after each save. */
    appendWikiBoard: (slug, id, entry) => appendLine(path.join(campaignDir(slug), 'wiki', 'boards', mapDir(id), 'changes.jsonl'), entry),
    readWikiBoard: (slug, id) => readLines(path.join(campaignDir(slug), 'wiki', 'boards', mapDir(id), 'changes.jsonl')),

    /** Every saved version of a wiki page, oldest first. */
    readWikiChanges: (slug, id) => readLines(path.join(campaignDir(slug), 'wiki', mapDir(id), 'changes.jsonl')),

    /** Keep a picture for the wiki exactly as uploaded, or as copied from elsewhere in the app (never replaced). */
    saveWikiPicture(slug, file, buf) {
      const dest = path.join(campaignDir(slug), 'wiki', 'pictures', path.basename(file));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf, { flag: 'wx' });
    },

    wikiPicturePath: (slug, file) => path.join(campaignDir(slug), 'wiki', 'pictures', path.basename(file)),

    /** The wiki's pictures: one line per picture when it's added. */
    appendWikiPicture: (slug, entry) => appendLine(path.join(campaignDir(slug), 'wiki', 'pictures', 'pictures.jsonl'), entry),

    readWikiPictures: (slug) => readLines(path.join(campaignDir(slug), 'wiki', 'pictures', 'pictures.jsonl')),

    /** Keep a token's picture (the DM's, for an NPC or enemy) exactly as uploaded (never replaced). */
    saveTokenImage(slug, mapId, file, buf) {
      const dest = path.join(campaignDir(slug), 'maps', mapDir(mapId), 'tokens', path.basename(file));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf, { flag: 'wx' });
    },

    tokenImagePath: (slug, mapId, file) => path.join(campaignDir(slug), 'maps', mapDir(mapId), 'tokens', path.basename(file)),

    /** Keep a picture for one of the DM's creatures exactly as uploaded (never replaced). */
    saveCreatureImage(slug, id, file, buf) {
      const dest = path.join(campaignDir(slug), 'creatures', mapDir(id), path.basename(file));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf, { flag: 'wx' });
    },

    creatureImagePath: (slug, id, file) => path.join(campaignDir(slug), 'creatures', mapDir(id), path.basename(file)),

    appendCreature: (slug, id, entry) => appendLine(path.join(campaignDir(slug), 'creatures', mapDir(id), 'changes.jsonl'), entry),

    /** Keep a picture for one of the DM's items or merchants exactly as uploaded (never replaced). */
    saveLibraryImage(slug, folder, id, file, buf) {
      const dest = path.join(campaignDir(slug), libraryDir(folder), mapDir(id), path.basename(file));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf, { flag: 'wx' });
    },

    libraryImagePath: (slug, folder, id, file) => path.join(campaignDir(slug), libraryDir(folder), mapDir(id), path.basename(file)),

    /** The whole item or merchant after a change. */
    appendLibrary: (slug, folder, id, entry) => appendLine(path.join(campaignDir(slug), libraryDir(folder), mapDir(id), 'changes.jsonl'), entry),
    /** Every line kept for one entry (its history: a module's versions). */
    libraryLines: (slug, folder, id) => readLines(path.join(campaignDir(slug), libraryDir(folder), mapDir(id), 'changes.jsonl')),
    appendRest: (slug, entry) => appendLine(path.join(campaignDir(slug), 'rests.jsonl'), entry),
    appendChat: (slug, entry) => appendLine(path.join(campaignDir(slug), 'chat.jsonl'), entry),
    /** What campaign modules said to the table (or one player), for the archivist's map events. */
    appendModuleSaid: (slug, entry) => appendLine(path.join(campaignDir(slug), 'module-messages.jsonl'), entry),
    readModuleSaid: (slug) => readLines(path.join(campaignDir(slug), 'module-messages.jsonl')),
    /** What the module builder couldn't do, for the app's owner (the admin screen). */
    appendModuleRequest: (slug, entry) => appendLine(path.join(campaignDir(slug), 'module-requests.jsonl'), entry),
    readModuleRequests: (slug) => readLines(path.join(campaignDir(slug), 'module-requests.jsonl')),

    /** Knowledge-base snapshot and journal after an archivist run. */
    saveRunOutput(slug, runLabel, files) {
      const dir = path.join(campaignDir(slug), 'outputs', `v${PIPELINE_VERSION}`, `${stamp()}-${runLabel.replace(/\W+/g, '-')}`);
      for (const [name, data] of Object.entries(files)) writeJson(path.join(dir, `${name}.json`), data);
    },

    /** Everything needed to restore the database's source tables. */
    *readAll() {
      if (!fs.existsSync(root)) return;
      for (const slug of fs.readdirSync(root)) {
        if (slug.startsWith('_')) continue;
        const campaign = readJson(path.join(campaignDir(slug), 'campaign.json'), null);
        if (!campaign || fs.existsSync(path.join(campaignDir(slug), 'deleted.json'))) continue;
        const sessionsDir = path.join(campaignDir(slug), 'sessions');
        const sessions = fs.existsSync(sessionsDir)
          ? fs
              .readdirSync(sessionsDir)
              .map((d) => readJson(path.join(sessionsDir, d, 'meta.json'), null))
              .filter(Boolean)
          : [];
        const notesDir = path.join(campaignDir(slug), 'player-notes');
        const playerNotes = fs.existsSync(notesDir)
          ? fs.readdirSync(notesDir).flatMap((f) => readLines(path.join(notesDir, f)))
          : [];
        const sheetsDir = path.join(campaignDir(slug), 'character-sheets');
        const sheets = fs.existsSync(sheetsDir)
          ? fs
              .readdirSync(sheetsDir)
              .map((f) => f.match(/^(\d+)(?:-(\d+))?\.jsonl$/))
              .filter(Boolean)
              .map((m) => ({ user_id: Number(m[1]), number: Number(m[2] ?? 1), entries: readLines(path.join(sheetsDir, m[0])) }))
          : [];
        // Which character each player has active and which they deleted (players with only one have no file).
        const characterLists = fs.existsSync(sheetsDir)
          ? fs
              .readdirSync(sheetsDir)
              .map((f) => f.match(/^(\d+)\.characters\.jsonl$/))
              .filter(Boolean)
              .map((m) => ({ user_id: Number(m[1]), entries: readLines(path.join(sheetsDir, m[0])) }))
          : [];
        const mapsDir = path.join(campaignDir(slug), 'maps');
        const maps = fs.existsSync(mapsDir)
          ? fs
              .readdirSync(mapsDir)
              .filter((d) => /^[a-f0-9]{10}$/.test(d))
              .map((id) => {
                const pinsDir = path.join(mapsDir, id, 'pins');
                const pins = fs.existsSync(pinsDir)
                  ? fs
                      .readdirSync(pinsDir)
                      .filter((f) => /^\d+\.jsonl$/.test(f))
                      .map((f) => ({ user_id: Number(f.split('.')[0]), entries: readLines(path.join(pinsDir, f)) }))
                  : [];
                return { id, entries: readLines(path.join(mapsDir, id, 'changes.jsonl')), pins };
              })
          : [];
        const charactersDir = path.join(campaignDir(slug), 'characters');
        const characters = fs.existsSync(charactersDir)
          ? fs
              .readdirSync(charactersDir)
              .filter((d) => /^\d+$/.test(d))
              .flatMap((d) => fs.readdirSync(path.join(charactersDir, d))
                .map((f) => f.match(/^pictures(?:-(\d+))?\.jsonl$/))
                .filter(Boolean)
                .map((m) => ({ user_id: Number(d), number: Number(m[1] ?? 1), entries: readLines(path.join(charactersDir, d, m[0])) })))
          : [];
        const handoutsDir = path.join(campaignDir(slug), 'handouts');
        const handouts = fs.existsSync(handoutsDir)
          ? fs
              .readdirSync(handoutsDir)
              .filter((d) => /^[a-f0-9]{10}$/.test(d))
              .map((id) => readLines(path.join(handoutsDir, id, 'changes.jsonl')).at(-1))
              .filter(Boolean)
          : [];
        const creaturesDir = path.join(campaignDir(slug), 'creatures');
        const creatures = fs.existsSync(creaturesDir)
          ? fs
              .readdirSync(creaturesDir)
              .filter((d) => /^[a-f0-9]{10}$/.test(d))
              .map((id) => readLines(path.join(creaturesDir, id, 'changes.jsonl')).at(-1))
              .filter(Boolean)
          : [];
        const lastOfEach = (folder) => {
          const dir = path.join(campaignDir(slug), folder);
          return fs.existsSync(dir)
            ? fs
                .readdirSync(dir)
                .filter((d) => /^[a-f0-9]{10}$/.test(d))
                .map((id) => readLines(path.join(dir, id, 'changes.jsonl')).at(-1))
                .filter(Boolean)
            : [];
        };
        yield {
          campaign,
          sessions,
          members: readJson(path.join(campaignDir(slug), 'members.json'), []),
          speakers: readJson(path.join(campaignDir(slug), 'speakers.json'), []),
          settings: readJson(path.join(campaignDir(slug), 'settings.json'), null),
          ai: readJson(path.join(campaignDir(slug), 'ai.json'), null),
          glossary: readJson(path.join(campaignDir(slug), 'glossary.json'), []),
          corrections: readLines(path.join(campaignDir(slug), 'corrections.jsonl')),
          playerNotes,
          sheets,
          characterLists,
          maps,
          characters,
          handouts,
          creatures,
          items: lastOfEach('items'),
          merchants: lastOfEach('merchants'),
          stashes: lastOfEach('stashes'),
          mapAssets: lastOfEach('map_assets'),
          mapStamps: lastOfEach('map_stamps'),
          modules: lastOfEach('modules'),
          moduleData: lastOfEach('module_data'),
          wiki: lastOfEach('wiki'),
          wikiBoards: lastOfEach(path.join('wiki', 'boards')),
          // The last line for each proposal is where it stands.
          wikiProposals: [...new Map(readLines(path.join(campaignDir(slug), 'wiki', 'proposals.jsonl')).map((p) => [p.id, p])).values()],
          rests: readLines(path.join(campaignDir(slug), 'rests.jsonl')),
          chat: readLines(path.join(campaignDir(slug), 'chat.jsonl')),
        };
      }
    },
  };
}
