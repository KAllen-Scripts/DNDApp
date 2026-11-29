/**
 * The page's CSS is in many files, each beside the code it styles (page/, sheet/, map/, wiki/…),
 * and the Look (themes, layouts, chat and sheet styles, the Look dialog, the phone layout) in styles/.
 * index.html links them all, in the order the browser applies them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stylesheets } from './css.js';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));

test('index.html links every stylesheet once, and each link is a file', () => {
  const linked = stylesheets();
  const onDisk = fs.readdirSync(publicDir, { recursive: true })
    .filter((f) => f.endsWith('.css'))
    .map((f) => f.split(path.sep).join('/'))
    .sort();
  assert.equal(new Set(linked).size, linked.length, 'no stylesheet is linked twice');
  assert.deepEqual([...linked].sort(), onDisk, 'every .css file is linked, and nothing else');
});

test('the styles load in their order: the base first, the Look after the parts of the page, the phone layout last', () => {
  const linked = stylesheets();
  assert.equal(linked[0], 'page/base.css', 'the base (the colours themes override) comes first');
  assert.equal(linked.at(-1), 'styles/phone.css', 'the phone layout wins over everything');
  const firstLook = linked.findIndex((f) => f.startsWith('styles/'));
  const parts = linked.filter((f, i) => !f.startsWith('styles/') && i > firstLook);
  // Only the sheet's own layout files sit among the Look files (they override the sheet styles).
  assert.deepEqual(parts, ['sheet/layout.css', 'sheet/mock-up.css'], 'themes and layouts come after the parts they change');
});
