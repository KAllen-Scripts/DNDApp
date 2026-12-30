// A tiny static server for the prototypes: three.js, the repo's shared rules and art, the WASM, the page.
// ?csp=strict sends the app's own Content-Security-Policy (no 'wasm-unsafe-eval'), ?csp=wasm adds it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
const REPO = path.resolve(ROOT, '../../../..');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.wasm': 'application/wasm', '.webp': 'image/webp', '.png': 'image/png', '.json': 'application/json', '.glb': 'model/gltf-binary', '.css': 'text/css' };
export function serve(port = 0) {
  const server = http.createServer((q, s) => {
    const url = new URL(q.url, 'http://x');
    const u = decodeURIComponent(url.pathname);
    let f = null;
    if (u === '/' || u === '/index.html') f = path.join(ROOT, 'web/index.html');
    else if (u.startsWith('/three/')) f = path.join(REPO, 'node_modules/three/build', u.slice(7));
    else if (u.startsWith('/three-jsm/')) f = path.join(REPO, 'node_modules/three/examples/jsm', u.slice(11));
    else if (u.startsWith('/shared/')) f = path.join(REPO, 'packages/shared/src', u.slice(8));
    else if (u.startsWith('/art/')) f = path.join(REPO, 'packages/web/public/art', u.slice(5));
    else if (u === '/out/map3d.wasm' || u === '/check/map3d.wasm') f = path.join(ROOT, 'map3d/map3d.wasm');
    else if (u.startsWith('/out/')) f = path.join(ROOT, 'out', u.slice(5));
    else if (u.startsWith('/check/')) f = path.join(ROOT, 'phone-check', u.slice(7) || 'index.html');
    else f = path.join(ROOT, 'web', u);
    fs.readFile(f, (e, b) => {
      if (e) { s.writeHead(404); s.end(); return; }
      const headers = { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' };
      const csp = url.searchParams.get('csp') ?? (q.headers.referer ? new URL(q.headers.referer).searchParams.get('csp') : null);
      // The app's own policy (packages/server/src/app.js SECURITY_HEADERS), word for word.
      const APP = ["default-src 'self'", "script-src 'self' blob:", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self'", "font-src 'self' data:", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"];
      if (csp === 'strict') headers['content-security-policy'] = APP.join('; ');
      if (csp === 'wasm') headers['content-security-policy'] = APP.map((d) => d.startsWith('script-src') ? d + " 'wasm-unsafe-eval'" : d).join('; ');
      s.writeHead(200, headers);
      s.end(b);
    });
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r(server)));
}
