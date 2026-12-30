/**
 * Build map3d.wasm (npm run build:map3d) and put it where the page loads it. Only needed after
 * changing the Rust: the built file is committed, so the server's machine never needs Rust.
 * Needs Rust (rustup.rs); the WebAssembly target is added if it's missing.
 *
 * built.json keeps the fingerprints of the source and the module it made; a test
 * (web/test/map-3d-module.test.js) fails when the source changed and nobody rebuilt.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const WASM = path.join(here, '../web/public/map/3d/map3d.wasm');
export const BUILT = path.join(here, 'built.json');

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
export const wasmHash = () => sha(fs.readFileSync(WASM));
/** The source's fingerprint, the same whichever line endings git gave it. */
export function sourceHash() {
  const files = ['Cargo.toml', 'Cargo.lock', ...fs.readdirSync(path.join(here, 'src')).sort().map((f) => `src/${f}`)];
  return sha(files.map((f) => `${f}\n${fs.readFileSync(path.join(here, f), 'utf8').replace(/\r\n/g, '\n')}`).join('\n'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = 'wasm32-unknown-unknown';
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: here, stdio: 'inherit' });
  run('rustup', ['target', 'add', target]);
  run('cargo', ['build', '--release', '--target', target]);
  fs.copyFileSync(path.join(here, `target/${target}/release/map3d.wasm`), WASM);
  fs.writeFileSync(BUILT, `${JSON.stringify({ source: sourceHash(), wasm: wasmHash() }, null, 2)}\n`);
  console.log(`map3d.wasm: ${fs.statSync(WASM).size} bytes`);
}
