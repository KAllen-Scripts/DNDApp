// Open the phone check page in headless Chromium (SwiftShader) with the app's CSP, with and without
// 'wasm-unsafe-eval', and print what it found.
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';
const server = await serve();
const port = server.address().port;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH, channel: process.env.CHROME_PATH ? undefined : 'chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
for (const csp of ['strict', 'wasm']) {
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/check/?csp=${csp}`);
  await page.waitForFunction(() => window.done === true, null, { timeout: 120000 });
  const text = await page.$eval('#out', (e) => e.textContent);
  const verdict = await page.$eval('#verdict', (e) => e.textContent);
  if (csp === 'wasm') await page.screenshot({ path: new URL('../out/phone-check.png', import.meta.url).pathname.replace(/^\/(\w:)/, '$1') });
  console.log(`--- csp=${csp}: ${verdict}`);
  console.log(text, errors);
  await page.close();
}
await browser.close();
server.close();
