/**
 * Which rulebooks have been read for the app's rules, and which are new (the /check-books skill,
 * .claude/skills/check-books). The books are the PDFs in BOOKS_DIR (default ../DND books), only ever read.
 * What has been read is docs/notes/books-ledger.json.
 *
 *   node scripts/books.js                                   what's new, changed or only partly read
 *   node scripts/books.js text "<book>" <folder>            its text, a file per 25 pages, and contents.txt
 *   node scripts/books.js page "<book>" <PDF page> <file.png>  a picture of a page: a scan without text, or a table that came out garbled
 *   node scripts/books.js done "<book>" <area[,area]|all> [note]   tick areas off as read today
 *
 * <book>: any part of its file name that only fits one.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LEDGER = fileURLToPath(new URL('../docs/notes/books-ledger.json', import.meta.url));
const PER_FILE = 25; // pages
const ENDS = 4 * 1024 * 1024; // the start and end of a file say whether it's the same one

/** A file's fingerprint: its size and what's at both ends (the books are hundreds of MB). */
export function fingerprint(file) {
  const { size } = fs.statSync(file);
  const fd = fs.openSync(file, 'r');
  try {
    const hash = crypto.createHash('sha1').update(String(size));
    const buf = Buffer.alloc(Math.min(size, ENDS));
    for (const at of [0, Math.max(0, size - ENDS)]) hash.update(buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, at)));
    return hash.digest('hex').slice(0, 16);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The folder against the ledger: [{ file, state, unread }]. state: new (never read), changed (another file
 * under a name that was read: read it again), partly (some areas not read), read, or gone (in the ledger only).
 * `found`: { file name: fingerprint }.
 */
export function compare(ledger, found) {
  const areas = Object.keys(ledger.areas);
  const known = ledger.books;
  const rows = Object.entries(found).map(([file, print]) => {
    const book = known[file];
    if (!book) return { file, state: 'new', unread: areas };
    if (book.print !== print) return { file, state: 'changed', unread: areas };
    const unread = areas.filter((a) => !book.read[a]);
    return { file, state: unread.length === areas.length ? 'new' : unread.length ? 'partly' : 'read', unread };
  });
  for (const file of Object.keys(known)) if (!(file in found)) rows.push({ file, state: 'gone', unread: [] });
  const order = ['new', 'changed', 'partly', 'read', 'gone'];
  return rows.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.file.localeCompare(b.file));
}

/** The ledger with these areas of a book ticked off. A changed or new book starts from nothing. */
export function tick(ledger, { file, print, areas, date, note }) {
  const all = Object.keys(ledger.areas);
  const wanted = areas.includes('all') ? all : areas;
  const wrong = wanted.filter((a) => !all.includes(a));
  if (wrong.length) throw new Error(`No such area: ${wrong.join(', ')}. The areas: ${all.join(', ')}`);
  const old = ledger.books[file];
  const same = old?.print === print;
  const book = { print, read: { ...(same && old.read), ...Object.fromEntries(wanted.map((a) => [a, date])) }, ...((note ?? (same && old.note)) && { note: note ?? old.note }) };
  return { ...ledger, books: Object.fromEntries(Object.entries({ ...ledger.books, [file]: book }).sort(([a], [b]) => a.localeCompare(b))) };
}

async function main([what = 'list', name, ...rest]) {
  const { config } = await import('../packages/server/src/config.js');
  const dir = config.booksDir;
  if (!fs.existsSync(dir)) throw new Error(`There's no book folder at ${dir} (BOOKS_DIR in .env).`);
  const ledger = JSON.parse(fs.readFileSync(LEDGER, 'utf8'));
  const files = fs.readdirSync(dir).filter((f) => /\.pdf$/i.test(f));
  const pick = () => {
    const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const hits = files.filter((f) => f === name || plain(f).includes(plain(name ?? '')));
    if (!name || hits.length !== 1) throw new Error(`Which book? ${(hits.length ? hits : files).join(' | ')}`);
    return hits[0];
  };
  /** A folder or file for something out of a book: never in the repo. */
  const outside = (to) => {
    if (!to) throw new Error('Say where to put it, outside the repo.');
    const inRepo = path.relative(fileURLToPath(new URL('..', import.meta.url)), path.resolve(to));
    if (!inRepo.startsWith('..') && !path.isAbsolute(inRepo)) throw new Error("Nothing from the books goes in the repo: give a place outside it.");
    return path.resolve(to);
  };
  if (what === 'list') {
    const rows = compare(ledger, Object.fromEntries(files.map((f) => [f, fingerprint(path.join(dir, f))])));
    for (const { file, state, unread } of rows) {
      console.log(`${state.padEnd(8)} ${file}${state === 'partly' ? `  (not read for: ${unread.join(', ')})` : ''}`);
      if (state !== 'read' && ledger.books[file]?.note) console.log(`         ${ledger.books[file].note}`);
    }
    const todo = rows.filter((r) => ['new', 'changed'].includes(r.state)).length;
    console.log(`\n${files.length} books, ${todo} new or changed, ${rows.filter((r) => r.state === 'partly').length} partly read.`);
  } else if (what === 'text') {
    const file = pick();
    const out = outside(rest[0]);
    const { readPdf } = await import('../packages/server/src/sheets/pdf.js');
    const { pages, outline } = await readPdf(fs.readFileSync(path.join(dir, file)), { outline: true });
    fs.mkdirSync(out, { recursive: true });
    for (let i = 0; i < pages.length; i += PER_FILE) {
      const last = Math.min(pages.length, i + PER_FILE);
      const text = pages.slice(i, last).map((p, k) => `=== PDF page ${i + k + 1} ===\n${p}`).join('\n\n');
      fs.writeFileSync(path.join(out, `pages-${String(i + 1).padStart(3, '0')}-${String(last).padStart(3, '0')}.txt`), text);
    }
    fs.writeFileSync(path.join(out, 'contents.txt'), outline.map((o) => `${'  '.repeat(o.depth)}${o.title} (PDF page ${o.page})`).join('\n'));
    const empty = pages.filter((p) => p.trim().length < 40).length;
    console.log(`${file}: ${pages.length} pages, ${empty} without text, ${Math.round(pages.join('').length / 1000)}k characters, ${outline.length} bookmarks, in ${out}`);
    if (empty > pages.length / 2) console.log("Most pages are pictures: this book can't be read as text; look at its pages with `page`.");
  } else if (what === 'page') {
    const file = pick();
    const out = outside(rest[1]);
    const { renderPdfPage } = await import('../packages/server/src/maps/pdf.js');
    const { png } = await renderPdfPage(fs.readFileSync(path.join(dir, file)), Number(rest[0]));
    fs.writeFileSync(out, png);
    console.log(`${file}, PDF page ${rest[0]}: ${out}`);
  } else if (what === 'done') {
    const file = pick();
    const [areas, ...note] = rest;
    if (!areas) throw new Error(`Which areas? ${Object.keys(ledger.areas).join(', ')}, or all`);
    const next = tick(ledger, { file, print: fingerprint(path.join(dir, file)), areas: areas.split(','), date: new Date().toISOString().slice(0, 10), note: note.join(' ') || undefined });
    fs.writeFileSync(LEDGER, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`${file}: read for ${areas}.`);
  } else throw new Error('Use list, text, page or done (see the top of scripts/books.js).');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
