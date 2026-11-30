import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
// A phone (Termux): some programs differ there (docs/hosting.md, scripts/termux/). Settings in .env still win.
const isAndroid = process.platform === 'android';
const termuxHome = process.env.HOME || '';

// Load .env from the repo root if present (Node's built-in loader).
try {
  process.loadEnvFile(path.join(repoRoot, '.env'));
} catch {
  // no .env file - rely on real environment variables
}

const env = process.env;
const num = (v, d) => (v === undefined || v === '' ? d : Number(v));

/**
 * Bump this whenever chunking, prompts, schemas or the memory design change.
 * Every generated output is tagged with it so we know which approach made it.
 */
export const PIPELINE_VERSION = 43;

const DATA_SET = env.DATA_SET === 'example' ? 'example' : 'real';

const DEFAULT_MODEL = env.MODEL || 'claude-opus-5-5';
const QA_MODEL = env.MODEL_QA || DEFAULT_MODEL;
// Ask's faster model (null: turned off, MODEL_QA_FAST=off); see config.qa.fastModel.
const QA_FAST_MODEL = env.MODEL_QA_FAST === 'off' ? null : env.MODEL_QA_FAST || 'claude-sonnet-5-5';

export const config = {
  // The address players open in their browser. THE one place the public URL is set
  // (Cloudflare Tunnel brings it to this PC, docs/hosting.md "The public address"). The web page
  // itself uses relative paths, so it works at whatever address the server is reached on.
  publicUrl: env.PUBLIC_URL || 'https://thepartyledger.fyi',
  host: env.HOST || '127.0.0.1',
  port: num(env.PORT, 4400),
  // Which data the server runs on (owner, 2026-10-28: "a toggle ... that switches between the example data and real
  // data"): 'real' (data/, the default) or 'example' (data-example/, the made-up test campaign in example/, seeded
  // there by itself the first time). Each is a whole data folder of its own, so the two never mix: DATA_DIR names the real
  // one and EXAMPLE_DATA_DIR the example one, so a .env that sets DATA_DIR=data can't send the example data there.
  dataSet: DATA_SET,
  dataDir: path.resolve(repoRoot, DATA_SET === 'example' ? env.EXAMPLE_DATA_DIR || 'data-example' : env.DATA_DIR || 'data'),
  // The player web page, served by this server at "/".
  webDir: path.resolve(repoRoot, env.WEB_DIR || 'packages/web/public'),
  // Largest upload (transcripts, sheet files, maps). Other requests are limited to 1 MB.
  maxUploadBytes: num(env.MAX_UPLOAD_MB, 50) * 1024 * 1024,
  // Which proxies to believe about the caller's real address (X-Forwarded-For), for
  // limiting password guesses. 'loopback' suits a tunnel or reverse proxy running on
  // this machine; it can't be faked by anyone connecting from outside.
  trustProxy: env.TRUST_PROXY || 'loopback',
  // Live streams (map moves, job progress) one account may have open at once.
  maxStreamsPerUser: num(env.MAX_STREAMS_PER_USER, 20),
  // Campaign modules (SPEC §6.13): MODULES=off stops every campaign's modules running (a safe mode for the host,
  // if one goes wrong mid-game); the DM's screen says so.
  modules: { off: env.MODULES === 'off', autoRepair: env.MODULES_AUTO_REPAIR !== 'off' },
  // The group's rulebooks (PDFs), used to look up spells for character sheets.
  // Next to the repo by default: Desktop/Code/DND books.
  booksDir: path.resolve(repoRoot, env.BOOKS_DIR || '../DND books'),

  auth: {
    // A login ends after this many days without being used.
    loginDays: num(env.LOGIN_DAYS, 30),
    // Failed logins allowed per name in 15 minutes.
    maxFailedLogins: num(env.MAX_FAILED_LOGINS, 10),
    // Failed logins allowed from one network address (whatever the names) in 15 minutes.
    maxFailedLoginsPerAddress: num(env.MAX_FAILED_LOGINS_PER_ADDRESS, 30),
  },

  llm: {
    // 'claude-code' (your Claude subscription, via Claude Code on this machine) or 'api' (ANTHROPIC_API_KEY).
    provider: env.LLM_PROVIDER || 'claude-code',
    // Claude Code only: start each run without its telemetry, error reports and update checks
    // (CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC). Measured 2026-10-21: ~2.9 s -> ~0.65 s to start
    // (docs/notes/ask-speed.md). CLAUDE_CODE_QUIET_START=off to turn it off.
    quietStart: env.CLAUDE_CODE_QUIET_START !== 'off',
    // Claude Code only: the program to run, where the SDK has no build of its own. On Android, Claude Code in Debian (scripts/termux/claude.sh).
    claudeCodePath: env.CLAUDE_CODE_PATH || (isAndroid ? path.join(repoRoot, 'scripts/termux/claude.sh') : ''),
    // Per-task model + effort: these are the defaults. The admin can change any of them for one campaign on the
    // admin screen (llm/settings.js; owner, 2026-11-30: "Anything at all that uses the AI should have a setting in
    // the admin panel to set, per campaign, the model and effort level"). The admin screen lists every task here,
    // so a new AI task only needs its line, with a `label` and `about` for that screen.
    tasks: {
      archivist: { label: 'Archivist', about: 'Reads each session and keeps the campaign\'s records.', model: env.MODEL_ARCHIVIST || DEFAULT_MODEL, effort: env.EFFORT_ARCHIVIST || 'high' },
      qa: { label: 'Ask: digging', about: 'Campaign questions that need looking up, and "Look it up properly".', model: QA_MODEL, effort: env.EFFORT_QA || 'medium' },
      // Ask's quick way, and questions the records already answer (qa/route.js pickModel; off with MODEL_QA_FAST=off).
      qa_fast: { label: 'Ask: already in the records', about: 'Campaign questions the records found already answer.', model: QA_FAST_MODEL || QA_MODEL, effort: env.EFFORT_QA || 'medium' },
      qa_quick: { label: 'Ask: quick rules lookups', about: 'General D&D questions (a rule, spell, item or creature).', model: QA_FAST_MODEL || QA_MODEL, effort: env.EFFORT_QA_QUICK || 'low' },
      // Character sheets: reading an uploaded sheet, and tidying a spell from a book.
      import: { label: 'Reading uploads', about: 'Uploaded character sheets, and describing character and handout pictures.', model: env.MODEL_IMPORT || DEFAULT_MODEL, effort: env.EFFORT_IMPORT || 'medium' },
      spells: { label: 'Sheets: spells and features', about: 'Spells and class features from the books (or from memory).', model: env.MODEL_SPELLS || DEFAULT_MODEL, effort: env.EFFORT_SPELLS || 'low' },
      // Character sheets: reviewing a sheet against the books (and the web when they don't cover it), on the player's button.
      review: { label: 'Sheets: Review sheet', about: 'Checking a sheet against the books, on the player\'s button.', model: env.MODEL_REVIEW || DEFAULT_MODEL, effort: env.EFFORT_REVIEW || 'medium' },
      // Maps: reading an imported map (kind, grid, scale).
      maps: { label: 'Maps, creatures and items', about: 'Reading imported maps and stat blocks; finding creatures and items.', model: env.MODEL_MAPS || DEFAULT_MODEL, effort: env.EFFORT_MAPS || 'medium' },
      // Maps: drafting walls and doors (two looks: a draft, then checking it). One level below the most (owner, 2026-10-10: max used about 30% of a session's tokens): a map is set up once, and closing every room takes care.
      walls: { label: 'Maps: AI walls', about: 'Drafting walls and doors (the DM can still pick an effort each time).', model: env.MODEL_WALLS || env.MODEL_MAPS || DEFAULT_MODEL, effort: env.EFFORT_WALLS || 'xhigh' },
      // Maps: planning a whole map in the map creator from the DM's description (and sketch).
      design: { label: 'Maps: map creator', about: 'Planning a whole map from the DM\'s description.', model: env.MODEL_DESIGN || env.MODEL_MAPS || DEFAULT_MODEL, effort: env.EFFORT_DESIGN || 'high' },
      // The DM's wiki: proposing pages and changes from what the archivist recorded (waits for the DM's approval).
      wiki: { label: 'Wiki: after sessions', about: 'Proposing wiki pages and changes from the records.', model: env.MODEL_WIKI || DEFAULT_MODEL, effort: env.EFFORT_WIKI || 'medium' },
      // The DM's wiki: the AI as a writing partner on the DM's button (Draft from the records, Expand, Tidy, Make up).
      wiki_draft: { label: 'Wiki: writing help', about: 'Draft, Expand, Tidy and Make up on the DM\'s button.', model: env.MODEL_WIKI_DRAFT || env.MODEL_WIKI || DEFAULT_MODEL, effort: env.EFFORT_WIKI_DRAFT || 'medium' },
      // The DM's wiki: making a list from the DM's words ("hostile NPCs in Millbrook").
      // Campaign modules: the module builder, writing a module from the DM's words (and trying its examples).
      modules: { label: 'Module builder', about: 'Writing a campaign module (a house rule) from the DM\'s words.', model: env.MODEL_MODULES || DEFAULT_MODEL, effort: env.EFFORT_MODULES || 'medium' },
      modules_play: { label: 'Modules in play', about: 'A campaign module asking the AI for a few words at the table (ask_ai: a narrated crit, an NPC\'s reaction).', model: env.MODEL_MODULES_PLAY || QA_FAST_MODEL || DEFAULT_MODEL, effort: env.EFFORT_MODULES_PLAY || 'low' },
      wiki_list: { label: 'Wiki: make a list', about: 'Making a list of pages from the DM\'s words.', model: QA_MODEL, effort: env.EFFORT_QA_QUICK || 'low' },
    },
    // API provider only: re-run refused requests on Anthropic's recommended fallback model.
    fallbacks: env.LLM_FALLBACKS !== 'off',
    // USD per million tokens (API provider). Used for cost logging and the spending cap.
    pricing: {
      'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
      'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
      'claude-haiku-4-5': { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
    },
  },

  pipeline: {
    chunkTargetTokens: num(env.CHUNK_TARGET_TOKENS, 1200),
    chunkOverlapUtterances: num(env.CHUNK_OVERLAP_UTTERANCES, 2),
  },

  archivist: {
    // Generous: processing time doesn't matter, thoroughness does (owner, 2026-10-14: archive everything, nothing shortened).
    maxToolCalls: num(env.ARCHIVIST_MAX_TOOL_CALLS, 500),
    maxCostUsd: num(env.ARCHIVIST_MAX_COST_USD, 50),
    // A reply is built from whole records and lines up to this size; what doesn't fit is named, never cut (fit.js).
    // Under Claude Code's limit on one tool result (raised in llm/claude-code.js too).
    maxToolResultTokens: num(env.ARCHIVIST_MAX_TOOL_RESULT_TOKENS, 24_000),
    // Transcripts up to this size are given in full; longer ones are read in parts.
    inlineTranscriptTokens: num(env.ARCHIVIST_INLINE_TRANSCRIPT_TOKENS, 200_000),
    // Sheet changes, late note edits and handouts reach the archivist this long after the last one (a quiet spell).
    updatesDelayMinutes: num(env.ARCHIVIST_UPDATES_DELAY_MINUTES, 10),
  },

  kb: {
    // Pinned records are shown with every question, so they share a budget.
    pinnedTokens: num(env.KB_PINNED_TOKENS, 6000),
    // Past this the archivist splits a record into several (it's told never to shorten one).
    maxRecordTokens: num(env.KB_MAX_RECORD_TOKENS, 8000),
  },

  wiki: {
    // After each archivist run, the AI proposes wiki changes from what it recorded (WIKI_AUTO=off: only when the DM asks).
    auto: env.WIKI_AUTO !== 'off',
    // Records the AI reads in one go; more are read in several goes.
    recordsPerCall: num(env.WIKI_RECORDS_PER_CALL, 25),
  },
  notes: {
    // Notes written before this hour count towards the previous day's session.
    rolloverHour: num(env.NOTES_ROLLOVER_HOUR, 6),
  },

  embeddings: {
    // 'local' (transformers.js, runs on this machine) or 'none' (keyword search only).
    provider: env.EMBEDDINGS || 'local',
    model: env.EMBEDDING_MODEL || 'Xenova/all-MiniLM-L6-v2',
  },

  qa: {
    maxToolCalls: num(env.QA_MAX_TOOL_CALLS, 12),
    // The quick way (qa/route.js: a general D&D lookup, nothing about the campaign): the qa_quick task (lower
    // effort), fewer lookups, and only the records and wiki searched beforehand (owner, 2026-10-21: "Ask is way too slow").
    // A faster model for the quick way and for campaign questions the records already answer (owner,
    // 2026-10-28: "a fast model if we have it, or more intelligent model if we don't"); everything else
    // stays on MODEL_QA. "Look it up properly" asks again on MODEL_QA. MODEL_QA_FAST=off: MODEL_QA for all.
    // Whether Ask picks its faster tasks at all (null: everything on the qa task). The models themselves are the
    // qa_fast and qa_quick tasks' (above), which the admin can change per campaign.
    fastModel: QA_FAST_MODEL,
    quickMaxToolCalls: num(env.QA_QUICK_MAX_TOOL_CALLS, 4),
    quickPreSearchTokens: num(env.QA_QUICK_PRESEARCH_TOKENS, 1500),
    // Replies are whole records, chunks and lines up to this size; the first always comes whole (fit.js).
    maxToolResultTokens: num(env.QA_MAX_TOOL_RESULT_TOKENS, 5000),
    // Search results included with the question before the model is called (0 to disable). Whole pieces, as above.
    preSearchTokens: num(env.QA_PRESEARCH_TOKENS, 5000),
    maxCostUsd: num(env.QA_MAX_COST_USD, 0.5),
    historyTurns: num(env.QA_HISTORY_TURNS, 3),
    questionsPerUserPerHour: num(env.QA_RATE_PER_HOUR, 30),
  },

  sheets: {
    // AI calls (sheet uploads, spell lookups outside the SRD) per player per hour.
    aiPerHour: num(env.SHEET_AI_PER_HOUR, 60),
    // Reviewing a sheet (the Review sheet button): tool calls (book lookups) and web lookups per review, and a cost limit.
    reviewMaxToolCalls: num(env.SHEET_REVIEW_MAX_TOOL_CALLS, 16),
    reviewWebLookups: num(env.SHEET_REVIEW_WEB_LOOKUPS, 3),
    reviewMaxCostUsd: num(env.SHEET_REVIEW_MAX_COST_USD, 1),
    // The rules edition (2014 or 2024) for a campaign whose DM hasn't picked one in its settings (editions.js).
    // Empty: the edition of the group's Player's Handbook in BOOKS_DIR, else 2014.
    restRules: ['2014', '2024'].includes(env.REST_RULES) ? env.REST_RULES : '',
  },

  maps: {
    // AI reads of imported maps per DM per hour.
    aiPerHour: num(env.MAP_AI_PER_HOUR, 20),
  },

  dice: {
    // How rolled dice are shown on everyone's page (each player can still pick the other in the dice tray):
    // deluxe (glossy, metal and see-through dice with reflections and sounds, ~1.7 s) or classic (the
    // original 3D dice with physics and shadows, ~3.5 s). Without WebGL the result just appears.
    roller: env.DICE_ROLLER || 'deluxe',
  },

  // The Discord bots that record sessions (src/recording/). Each campaign's DM can give their own bot key on the
  // Sessions tab (owner, 2026-11-02); this one is for campaigns that haven't.
  discord: {
    token: env.DISCORD_BOT_TOKEN || '',
    // A pause this long ends someone's burst of speech (one clip, one or more transcript lines).
    silenceMs: num(env.DISCORD_SILENCE_MS, 1000),
  },

  // Speech-to-text for those recordings (src/recording/engines.js). Separate from the campaign's AI (Claude).
  transcribe: {
    // Always on this PC (owner, 2026-10-29: "We won't take it off server"): 'local' (Whisper through
    // transformers.js, nothing to set up) or 'whisper-cpp' (whisper.cpp's program: much faster with an NVIDIA card).
    // On Android, whisper.cpp built by scripts/termux/whisper.sh: 'local' is far too slow and big for a phone.
    engine: env.TRANSCRIBE_ENGINE || (isAndroid ? 'whisper-cpp' : 'local'),
    language: env.TRANSCRIBE_LANGUAGE || 'en',
    localModel: env.TRANSCRIBE_LOCAL_MODEL || 'onnx-community/whisper-large-v3-turbo',
    localDtype: env.TRANSCRIBE_LOCAL_DTYPE || 'q8',
    // 'cpu', or 'dml' for the graphics card through DirectX on Windows, 'cuda' on Linux.
    localDevice: env.TRANSCRIBE_LOCAL_DEVICE || 'cpu',
    whisperCppBin: env.WHISPER_CPP_BIN || (isAndroid ? path.join(termuxHome, 'whisper.cpp/build/bin/whisper-cli') : ''),
    whisperCppModel: env.WHISPER_CPP_MODEL || (isAndroid ? path.join(termuxHome, 'whisper.cpp/models/ggml-base.en.bin') : ''),
    // 0: whisper.cpp's own choice (4). On Android, 6 of the phone's 8 cores (measured on a Galaxy A20e: 1.38 s per
    // second of speech, against 1.84 with 4 and 1.28 with 8), leaving some for the site.
    threads: num(env.TRANSCRIBE_THREADS, isAndroid ? 6 : 0),
  },

  // Applies to the API provider only (Claude Code runs on the subscription).
  monthlySpendCapUsd: num(env.MONTHLY_SPEND_CAP_USD, 50),
};

export const paths = {
  archive: path.join(config.dataDir, 'archive'),
  db: path.join(config.dataDir, 'dndapp.sqlite'),
  // Discord recordings waiting to become transcripts (src/recording/recordings.js).
  recordings: path.join(config.dataDir, 'recordings'),
  // The embedding model is the same whichever data set runs, so both share the real folder's copy.
  models: path.join(path.resolve(repoRoot, env.DATA_DIR || 'data'), 'models'),
};

/** Rough token estimate (~4 chars per token for English). */
export function estimateTokens(text) {
  return Math.ceil((text?.length ?? 0) / 4);
}
