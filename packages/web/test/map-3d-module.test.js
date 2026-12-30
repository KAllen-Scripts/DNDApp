/** The 3D map's WebAssembly module (packages/map3d), as built and committed, run in Node. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startMap3d } from '../public/map/3d/module.js';
import { BUILT, WASM, sourceHash, wasmHash } from '../../map3d/build.mjs';

const start = () => startMap3d(fs.readFileSync(WASM));
/** The texture as rows of characters: '.' for 0, '#' for 255, '+' for anything between. */
const rows = (tex, width) => Array.from({ length: tex.length / width }, (_, y) =>
  [...tex.slice(y * width, (y + 1) * width)].map((v) => (v === 0 ? '.' : v === 255 ? '#' : '+')).join(''));

test('map3d.wasm was built from the source beside it (if not: npm run build:map3d)', () => {
  assert.deepEqual(JSON.parse(fs.readFileSync(BUILT, 'utf8')), { source: sourceHash(), wasm: wasmHash() });
});

test('map3d: the fog starts hidden, and broken input never shows more', async () => {
  const map3d = await start();
  const hidden = (numbers) => assert.ok(map3d.paintFog(numbers, 8, 8, 1, 1).every((v) => v === 0));
  hidden([]);
  hidden([0]);
  hidden([1, 9, 255, 0, 0, 8, 8]); // no such shape
  hidden([1, 1, 255, 1e9]); // claims a billion points, has none
  hidden([1, 0, 255, 6, 6, -4, -4]); // a rectangle inside out
  hidden([1, 1, 255, 3, NaN, NaN, NaN, NaN, NaN, NaN]);
});

test('map3d: fog shapes land where they should, in order', async () => {
  const map3d = await start();
  const paint = (numbers) => rows(map3d.paintFog(numbers, 6, 6, 1, 1), 6);
  const square = (a, b) => [4, a, a, b, a, b, b, a, b];
  assert.deepEqual(paint([1, 0, 96, 1, 0, 2, 3]), ['.++...', '.++...', '.++...', '......', '......', '......']);
  assert.deepEqual(paint([1, 1, 255, ...square(1, 4)]), ['......', '.###..', '.###..', '.###..', '......', '......']);
  assert.deepEqual(paint([1, 2, 255, 2, ...square(0, 6), ...square(2, 4)]), ['######', '######', '##..##', '##..##', '######', '######'], 'a ring inside is a hole');
  assert.deepEqual(paint([1, 3, 255, ...square(0, 4), ...square(2, 6)]), ['......', '......', '..##..', '..##..', '......', '......'], 'only where both cover');
  assert.deepEqual(paint([2, 0, 255, 0, 0, 6, 1, 0, 0, 0, 0, 3, 1]), ['...###', '......', '......', '......', '......', '......'], 'a later shape covers an earlier one');
  // Half a texel per map pixel, and a shape running off the map.
  assert.deepEqual(rows(map3d.paintFog([1, 1, 255, 4, -50, 4, 50, 4, 50, 8, -50, 8], 6, 6, 0.5, 0.5), 6), ['......', '......', '######', '######', '......', '......']);
});

test('map3d: a module from another version is refused', async () => {
  // The smallest module whose abi_version() says 99.
  const other = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127, 3, 2, 1, 0, 7, 15, 1, 11,
    ...Buffer.from('abi_version'), 0, 0, 10, 7, 1, 5, 0, 65, 227, 0, 11]);
  await assert.rejects(startMap3d(other), /different versions/);
});
