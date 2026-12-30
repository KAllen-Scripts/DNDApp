/**
 * HTTP API. Clients only display what these endpoints return and send what
 * players type; all processing happens on this server.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import Fastify from 'fastify';
import { z, ZodError } from 'zod';
import { AuthError } from './auth.js';
import { NotFoundError, BadRequestError } from './store.js';
import { ArchiveConflictError } from './archive.js';
import { SpendingCapError } from './llm/index.js';
import { RateLimitError } from './qa/agent.js';
import { SheetConflictError } from './sheets/store.js';
import { registerAccounts } from './routes/accounts.js';
import { registerCompendium } from './routes/compendium.js';
import { createChat } from './table/chat.js';
import { registerCampaign } from './routes/campaign.js';
import { registerCharacters } from './routes/characters.js';
import { registerTable } from './routes/table.js';
import { registerRollCalls } from './routes/roll-calls.js';
import { registerMaps } from './routes/maps.js';
import { registerMapTokens } from './routes/map-tokens.js';
import { registerCombat } from './routes/combat.js';
import { registerAttacks } from './routes/attacks.js';
import { registerTurns } from './routes/turns.js';
import { registerCreatures } from './routes/creatures.js';
import { registerItems } from './routes/items.js';
import { registerMerchants } from './routes/merchants.js';
import { registerStash } from './routes/stash.js';
import { registerMapCreator } from './routes/map-creator.js';
import { registerMapScene } from './routes/map-scene.js';
import { LABEL_FONT_FILES } from './maps/fonts.js';
import { registerRests } from './routes/rests.js';
import { registerGifts } from './routes/gifts.js';
import { createGifts } from './sheets/gifts.js';
import { registerLevelUp } from './routes/level-up.js';
import { registerCompanions } from './routes/companions.js';
import { registerItemActions } from './routes/item-actions.js';
import { registerWiki } from './routes/wiki.js';
import { registerWikiOverview } from './routes/wiki-overview.js';
import { registerWikiTransfer } from './routes/wiki-transfer.js';
import { registerWikiBoards } from './routes/wiki-boards.js';
import { registerRecordings } from './routes/recordings.js';
import { registerModules } from './routes/modules.js';
import { ModuleError } from '@dndapp/shared/modules.js';

/**
 * Open a Server-Sent Events stream on a request. `stillAllowed`, if given, is
 * checked with every keep-alive; the stream ends once it returns false (the
 * login ended, or the account was blocked or left the campaign).
 */
function openSse(request, reply, { stillAllowed } = {}) {
  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Content-Type-Options': 'nosniff',
  });
  // Send the headers now, so the page knows the stream is open before the first event.
  reply.raw.flushHeaders();
  let closed = false;
  const onClose = [];
  const end = () => {
    clearInterval(keepAlive);
    if (closed) return;
    closed = true;
    reply.raw.end();
  };
  const keepAlive = setInterval(() => {
    if (stillAllowed && !stillAllowed()) return end();
    if (!closed) reply.raw.write(': ping\n\n');
  }, 20_000);
  // The response's 'close' fires when the client disconnects. (The request's
  // 'close' fires as soon as the body has been read, so it can't be used here.)
  reply.raw.on('close', () => {
    closed = true;
    clearInterval(keepAlive);
    onClose.forEach((f) => f());
  });
  return {
    send(event, data) {
      if (!closed) reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end,
    onClose: (f) => onClose.push(f),
  };
}

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
};

// Modules the page imports from packages: every module of the shared rules (packages/shared/src, at
// /shared/<file>: the sheet rules, dice notation, map geometry... shared with the server, so the page can show
// automatic values as players type and snap while dragging), markdown + HTML sanitising, and the 3D dice
// (Three.js and the physics are bundled into that one file).
const SHARED_DIR = path.dirname(fileURLToPath(import.meta.resolve('@dndapp/shared')));
const WEB_MODULES = {
  ...Object.fromEntries(fs.readdirSync(SHARED_DIR).filter((f) => f.endsWith('.js')).sort().map((f) => [`/shared/${f}`, `@dndapp/shared/${f}`])),
  '/vendor/marked.js': 'marked',
  '/vendor/purify.js': 'dompurify',
  '/vendor/dice/dice-box.js': '@3d-dice/dice-box-threejs',
};
/**
 * A fingerprint of the page's files (the page itself and the modules it
 * imports), sent as X-Page-Version with every response. A page that was
 * loaded before the server was updated sees it change and reloads, so
 * nobody keeps running old page code against a new server (after the fog
 * moved into the page, an old tab showed players the whole map).
 */
export function pageVersion(dir) {
  const hash = crypto.createHash('sha1');
  const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((name) => path.join(dir, name)).sort() : [];
  for (const spec of Object.values(WEB_MODULES)) files.push(fileURLToPath(import.meta.resolve(spec)));
  for (const file of files) if (fs.statSync(file).isFile()) hash.update(file).update(fs.readFileSync(file));
  return hash.digest('base64url').slice(0, 16);
}

/** Send a file as it is now on disk. */
const sendFile = (file, type) => async (request, reply) =>
  reply.type(type).header('Cache-Control', 'no-cache').header('X-Content-Type-Options', 'nosniff').send(fs.readFileSync(file));

/**
 * Send a file that doesn't change while the server runs (the map art, the libraries): read once, with an
 * ETag, so a browser that has it gets "304 Not Modified" instead of downloading it again. `compress`
 * (scripts): brotli or gzip, made once (a few MB of 3D dice libraries become a fraction of that).
 */
function sendCached(file, type, { compress = false } = {}) {
  let cached = null;
  return async (request, reply) => {
    cached ??= (() => {
      const body = fs.readFileSync(file);
      return { body, etag: `"${crypto.createHash('sha1').update(body).digest('base64url')}"`, br: null, gzip: null };
    })();
    reply.type(type).header('Cache-Control', 'no-cache').header('X-Content-Type-Options', 'nosniff').header('ETag', cached.etag);
    if (compress) reply.header('Vary', 'Accept-Encoding');
    if (request.headers['if-none-match'] === cached.etag) return reply.code(304).send();
    const accepts = compress ? String(request.headers['accept-encoding'] ?? '') : '';
    if (/\bbr\b/.test(accepts)) {
      cached.br ??= zlib.brotliCompressSync(cached.body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } });
      return reply.header('Content-Encoding', 'br').send(cached.br);
    }
    if (/\bgzip\b/.test(accepts)) {
      cached.gzip ??= zlib.gzipSync(cached.body, { level: 9 });
      return reply.header('Content-Encoding', 'gzip').send(cached.gzip);
    }
    return reply.send(cached.body);
  };
}

/**
 * Serve the web page's files (no build step). Each file gets its own public
 * route, so nothing outside the folder can be requested; "/" is index.html.
 * The page's own files are read on each request; the map art (shared/map-art-library.js)
 * is big and only changes with an update, so it's cached.
 */
function serveWebPage(app, dir) {
  if (!dir || !fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir, { recursive: true })) {
    const file = path.join(dir, name);
    const type = CONTENT_TYPES[path.extname(file)];
    if (!type || !fs.statSync(file).isFile()) continue;
    const url = '/' + name.split(path.sep).join('/');
    if (url.startsWith('/art/')) {
      app.get(url, { config: { public: true } }, sendCached(file, type));
      continue;
    }
    if (type === CONTENT_TYPES['.wasm']) {
      app.get(url, { config: { public: true } }, sendCached(file, type, { compress: true }));
      continue;
    }
    const send = sendFile(file, type);
    app.get(url, { config: { public: true } }, send);
    if (url === '/index.html') app.get('/', { config: { public: true } }, send);
    // Can this device show the 3D map? A short address to type on a phone (docs/spec/map-3d.md).
    if (url === '/map/3d/check.html') app.get('/3d-check', { config: { public: true } }, send);
  }
  for (const [url, spec] of Object.entries(WEB_MODULES)) {
    app.get(url, { config: { public: true } }, sendCached(fileURLToPath(import.meta.resolve(spec)), CONTENT_TYPES['.js'], { compress: true }));
  }
  // The Deluxe dice (dice-deluxe.js): Three.js (its module imports three.core.js next to it) and the
  // cannon-es physics, both as ES modules. Loaded only when someone uses that roller.
  for (const [url, file] of Object.entries(VENDOR_FILES)) {
    app.get(url, { config: { public: true } }, sendCached(file(), CONTENT_TYPES['.js'], { compress: true }));
  }
  // The map label fonts (maps/fonts.js), so the creator's preview writes labels like the server's picture.
  for (const font of LABEL_FONT_FILES) {
    app.get(font.url, { config: { public: true } }, sendFile(font.file(), CONTENT_TYPES['.woff2']));
  }
  // The dice's sounds and textures, from the same package (dice-box.js asks for /vendor/dice/sounds/... and
  // /vendor/dice/textures/...; a texture is only fetched when a dice style uses it).
  const assets = path.resolve(path.dirname(fileURLToPath(import.meta.resolve('@3d-dice/dice-box-threejs'))), '../public');
  for (const folder of ['sounds', 'textures']) {
    const dir = path.join(assets, folder);
    for (const name of fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) : []) {
      const type = { '.mp3': CONTENT_TYPES['.mp3'], '.webp': CONTENT_TYPES['.webp'], '.png': CONTENT_TYPES['.png'] }[path.extname(name)];
      if (!type) continue;
      app.get(`/vendor/dice/${folder}/${name.split(path.sep).join('/')}`, { config: { public: true } }, sendFile(path.join(dir, name), type));
    }
  }
}

const threeDir = () => path.dirname(fileURLToPath(import.meta.resolve('three')));
/** Files served from packages whose ES modules aren't what import.meta.resolve finds (see serveWebPage). */
export const VENDOR_FILES = {
  '/vendor/three/three.module.js': () => path.join(threeDir(), 'three.module.js'),
  '/vendor/three/three.core.js': () => path.join(threeDir(), 'three.core.js'),
  '/vendor/cannon-es.js': () => path.join(path.dirname(fileURLToPath(import.meta.resolve('cannon-es'))), 'cannon-es.js'),
};

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date like 2026-10-03');

/** Requests other than uploads are small; this keeps anyone from sending the server huge bodies. */
const SMALL_BODY = 1024 * 1024;

/**
 * Sent with every response. The page only loads its own files (no inline
 * scripts, nothing from other sites; the DM's campaign modules' page scripts as blob: URLs), can't be framed by another site, and
 * doesn't leak its address to links.
 */
export const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    // blob: for campaign modules' page scripts (campaign/module-pages.js), fetched with the login like pictures.
    // 'wasm-unsafe-eval': the 3D map's module (map/3d/map3d.wasm) may be compiled. Only WebAssembly: eval stays off.
    "script-src 'self' blob: 'wasm-unsafe-eval'",
    // The page sets styles from script (theme colours, positions on the map).
    "style-src 'self' 'unsafe-inline'",
    // Pictures behind the login are fetched with the token and shown as blob: URLs.
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

const SERVER_ERROR = 'Something went wrong on the server. The details are in its log.';

/**
 * What a person may be told about an unexpected error. File-system and
 * database errors and programming mistakes can show folder names on the host's
 * machine or how the server works, so they get a general message (the log has
 * the details); errors from the AI explain themselves and are passed on.
 */
export function publicMessage(err) {
  const code = typeof err?.code === 'string' ? err.code : '';
  if (/^E[A-Z]+$/.test(code) || code.startsWith('SQLITE') || err?.path || err?.syscall) return SERVER_ERROR;
  if (err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError || err instanceof SyntaxError) return SERVER_ERROR;
  return String(err?.message ?? err ?? SERVER_ERROR);
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

/**
 * Start-up warnings about how the server is reachable. Logins and passwords
 * are only safe across the internet over https, which a tunnel or reverse
 * proxy in front of this server provides.
 */
export function exposureWarnings({ host, publicUrl }) {
  const warnings = [];
  if (!LOOPBACK.has(host)) {
    warnings.push(
      `HOST is ${host}, so other machines can reach this server directly over plain http, where passwords and logins can be read in transit. ` +
        'Keep HOST=127.0.0.1 and let players in through an https tunnel or reverse proxy (see docs/hosting.md, "Letting players in safely").',
    );
  }
  if (publicUrl && !publicUrl.startsWith('https://')) {
    warnings.push(`PUBLIC_URL (${publicUrl}) isn't https. Players' passwords would cross the internet unencrypted.`);
  }
  return warnings;
}

const trustProxySetting = (v) => (v === 'true' ? true : v === 'false' || v === 'off' || v === '' ? false : v);

export function buildApp({ db, store, auth, jobs, pipeline, qa, kb, search, sheets, sheetImport, sheetReview, editions, spells, forms, maps, mapReader, statBlocks, creatureFinder, pictures, pictureDescriber, handouts, wiki, wikiAI, wikiPictures, wikiBoards, wikiAsOf, creatures, rolls, rests, chat = null, rollCalls = null, modules = null, moduleBuilder = null, items, itemFinder, merchants, stashes = null, mapAssets, mapStamps, designDrafter, recordings, discordBots, archive, config, llm = null, random = (sides) => crypto.randomInt(1, sides + 1), logger = true }) {
  const app = Fastify({
    logger,
    bodyLimit: SMALL_BODY,
    // Believe X-Forwarded-For only from a proxy on this machine (a tunnel), so request.ip is the player's address.
    trustProxy: trustProxySetting(config.trustProxy ?? 'loopback'),
    // Give up on requests that take this long to arrive (slow uploads still have plenty of time).
    requestTimeout: 10 * 60 * 1000,
  });
  // Upload routes accept bigger bodies than everything else.
  const upload = { bodyLimit: config.maxUploadBytes };

  // Set on the raw response, so live streams (which write their own headers) carry it too.
  const version = pageVersion(config.webDir);
  app.addHook('onRequest', async (request, reply) => {
    reply.raw.setHeader('X-Page-Version', version);
  });

  app.addHook('onSend', async (request, reply) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!reply.hasHeader(k)) reply.header(k, v);
    if (config.publicUrl?.startsWith('https://')) reply.header('Strict-Transport-Security', 'max-age=31536000');
  });

  app.setErrorHandler((err, request, reply) => {
    // Saving a sheet that changed elsewhere: send the current one so the page can reload it.
    if (err instanceof SheetConflictError) return reply.status(409).send({ error: err.message, current: err.current, ...(err.switched && { switched: true }) });
    // A campaign module that doesn't check out: every problem, so the DM (or the module builder) can fix them.
    if (err instanceof ModuleError) return reply.status(400).send({ error: `That module has problems: ${err.problems.slice(0, 8).join(' ')}`, problems: err.problems });
    const status =
      err instanceof AuthError ? err.status
      : err instanceof NotFoundError ? 404
      : err instanceof BadRequestError ? 400
      : err instanceof ArchiveConflictError ? 409
      : err instanceof RateLimitError ? 429
      : err instanceof SpendingCapError ? 503
      : err instanceof ZodError ? 400
      : (err.statusCode ?? 500);
    if (status >= 500) request.log.error(err);
    const message =
      err instanceof ZodError ? err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
      : status >= 500 ? publicMessage(err)
      : err.message;
    reply.status(status).send({ error: message });
  });

  // ---------- auth ----------

  app.decorateRequest('user', null);
  // While someone must change their password, their login can do nothing else.
  const ALLOWED_BEFORE_PASSWORD_CHANGE = new Set(['/me', '/logout', '/account/password']);

  app.addHook('onRequest', async (request) => {
    if (request.routeOptions.config?.public) return;
    request.user = auth.authenticate(request.headers.authorization);
    if (request.user.must_change_password && !ALLOWED_BEFORE_PASSWORD_CHANGE.has(request.routeOptions.url)) {
      throw new AuthError('You need to choose a new password before you can continue.', 403);
    }
  });

  function requireAdmin(request) {
    if (!request.user.is_admin) throw new AuthError('Only the admin can do that', 403);
  }

  /** Load campaign + check membership. */
  function access(request, { dm = false } = {}) {
    const cid = Number(request.params.cid);
    const campaign = store.getCampaign(cid);
    const membership = auth.membership(cid, request.user.id);
    if (!membership && !request.user.is_admin) throw new AuthError('Not a member of this campaign', 403);
    const role = membership?.role ?? 'dm'; // admins act as DM
    if (dm && role !== 'dm') throw new AuthError('Only the DM can do that', 403);
    return { campaign, role, cid, membership, userId: request.user.id };
  }

  // Live streams open per account, so one login can't tie up the server with thousands.
  const openStreams = new Map();

  /**
   * Open a live stream for someone in a campaign (after access() said yes).
   * current() is their access as it is now, or null: streams check it with
   * every update, so they end when the login ends or the account is blocked or
   * leaves the campaign, and a DM who becomes a player gets what players get.
   */
  function openLiveStream(request, reply, a) {
    const uid = request.user.id;
    const max = config.maxStreamsPerUser ?? 20;
    if ((openStreams.get(uid) ?? 0) >= max) throw new RateLimitError('Too many live connections are open for your login. Close some tabs, then reload.');
    const header = request.headers.authorization;
    const current = () => {
      const user = auth.check(header);
      if (!user || user.must_change_password) return null;
      const membership = auth.membership(a.cid, uid);
      if (!membership && !user.is_admin) return null;
      return { ...a, membership, role: membership?.role ?? 'dm' };
    };
    const sse = openSse(request, reply, { stillAllowed: () => !!current() });
    openStreams.set(uid, (openStreams.get(uid) ?? 0) + 1);
    sse.onClose(() => {
      const n = (openStreams.get(uid) ?? 1) - 1;
      if (n > 0) openStreams.set(uid, n);
      else openStreams.delete(uid);
    });
    return { sse, current };
  }

  // Processing errors can carry details of the host's machine; players only learn that something failed.
  const forViewer = (role, item) => (role === 'dm' || !item.error ? item : { ...item, error: 'Processing failed.' });

  const attended = (sessionId, userId) =>
    !!db.prepare('SELECT 1 FROM attendance WHERE session_id = ? AND user_id = ?').get(sessionId, userId) ||
    !db.prepare('SELECT 1 FROM attendance WHERE session_id = ?').get(sessionId);

  // The routes, by part of the app (routes/). Each takes what it needs from r and adds what later ones use.
  if (!chat) chat = createChat({ db, archive, store });
  const r = { chat, db, store, auth, jobs, pipeline, qa, kb, search, sheets, sheetImport, sheetReview, editions, spells, forms, maps, mapReader, statBlocks, creatureFinder, pictures, pictureDescriber, handouts, wiki, wikiAI, wikiPictures, wikiBoards, wikiAsOf, creatures, rolls, rollCalls, rests, modules, moduleBuilder, items, itemFinder, merchants, stashes, mapAssets, mapStamps, designDrafter, recordings, discordBots, archive, config, llm, random, upload, requireAdmin, access, openLiveStream, forViewer, attended, openSse, publicMessage, DATE };
  // Giving items, coins and XP: made here (from the sheets) so the live stream (registerTable) can tell players.
  r.gifts = createGifts({ db, sheets, items, editions });
  registerAccounts(app, r);
  registerCampaign(app, r);
  registerRecordings(app, r);
  registerCharacters(app, r);
  registerTable(app, r);
  registerRollCalls(app, r);
  registerMaps(app, r);
  registerMapTokens(app, r);
  registerCombat(app, r);
  registerAttacks(app, r);
  registerTurns(app, r);
  registerCreatures(app, r);
  registerItems(app, r);
  registerMerchants(app, r);
  if (stashes) registerStash(app, r);
  registerMapCreator(app, r);
  registerMapScene(app, r);
  registerRests(app, r);
  registerGifts(app, r);
  registerModules(app, r);
  registerLevelUp(app, r);
  registerCompanions(app, r);
  registerItemActions(app, r);
  registerCompendium(app, r);
  registerWikiOverview(app, r);
  registerWikiTransfer(app, r);
  registerWikiBoards(app, r);
  registerWiki(app, r);

  serveWebPage(app, config.webDir);

  return app;
}
