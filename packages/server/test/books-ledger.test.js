/** Which rulebooks have been read (scripts/books.js, the /check-books skill): new and changed books are noticed. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compare, tick } from '../../../scripts/books.js';

const ledger = { areas: { races: 'r', feats: 'f' }, books: { 'Old.pdf': { print: 'a', read: { races: '2026-10-15', feats: '2026-10-15' } }, 'Half.pdf': { print: 'b', read: { races: '2026-10-15' }, note: 'Scan.' } } };
const state = (found, l = ledger) => compare(l, found).map((r) => `${r.file} ${r.state} ${r.unread.join('+')}`.trim());

test('books: a new book, one that changed and one partly read come up; one that was read does not', () => {
  assert.deepEqual(state({ 'Old.pdf': 'a', 'Half.pdf': 'b', 'New.pdf': 'c' }), ['New.pdf new races+feats', 'Half.pdf partly feats', 'Old.pdf read']);
  assert.deepEqual(state({ 'Old.pdf': 'z' }), ['Old.pdf changed races+feats', 'Half.pdf gone']);
  // An area the app gets later: every book is still to be read for it.
  assert.deepEqual(state({ 'Old.pdf': 'a' }, { ...ledger, areas: { ...ledger.areas, movement: 'm' } })[0], 'Old.pdf partly movement');
});

test('books: ticking off keeps what was read before, unless the file is another one', () => {
  const more = tick(ledger, { file: 'Half.pdf', print: 'b', areas: ['feats'], date: '2026-12-31' });
  assert.deepEqual(more.books['Half.pdf'], { print: 'b', read: { races: '2026-10-15', feats: '2026-12-31' }, note: 'Scan.' });
  assert.deepEqual(tick(ledger, { file: 'Half.pdf', print: 'new', areas: ['feats'], date: '2026-12-31' }).books['Half.pdf'], { print: 'new', read: { feats: '2026-12-31' } });
  assert.throws(() => tick(ledger, { file: 'Half.pdf', print: 'b', areas: ['fetas'], date: '2026-12-31' }), /No such area: fetas/);
});

test('books: the files the ledger names for each area are there', () => {
  const { areas } = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../../docs/notes/books-ledger.json', import.meta.url)), 'utf8'));
  const missing = Object.values(areas).flatMap((text) => text.match(/[\w-]+\.js\b/g) ?? []).filter((f) => !fs.existsSync(fileURLToPath(new URL(`../../shared/src/${f}`, import.meta.url))));
  assert.deepEqual(missing, []);
});
