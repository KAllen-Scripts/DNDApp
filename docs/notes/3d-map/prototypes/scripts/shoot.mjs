// Open the prototype in headless Chromium (SwiftShader: a CPU renderer, so frame times are only
// relative), take screenshots and print what the page measured.
//   node scripts/shoot.mjs <name> "<query>" [width height]
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const [name = 'shot', query = 'map=dungeon-default', w = '1280', h = '720'] = process.argv.slice(2);
const server = await serve();
const port = server.address().port;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH, channel: process.env.CHROME_PATH ? undefined : 'chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`http://127.0.0.1:${port}/?${query}`);
await page.waitForFunction(() => window.ready === true, null, { timeout: 120000 });
await page.waitForTimeout(500);
const result = await page.evaluate(() => window.result);
await page.screenshot({ path: new URL(`../out/${name}.png`, import.meta.url).pathname.replace(/^\/(\w:)/, '$1') });
console.log(JSON.stringify({ name, query, result, errors }, null, 1));
await browser.close();
server.close();
