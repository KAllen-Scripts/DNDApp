/**
 * /3d-check: a phone (or any device) opens it to say whether it can show the 3D map, and how fast.
 * No login, nothing is sent anywhere: the person copies the results. Each check is something the 3D
 * view leans on: WebGL 2, WebAssembly under the site's security policy, the fog texture painted by
 * map3d and read back through the graphics chip, the sight rules' speed, and the frame rate.
 * Why: fog drawn by the page once showed nothing on the owner's phone (HANDOFF, Gotchas).
 */
import { startMap3d } from './module.js';

const out = document.getElementById('out');
const verdict = document.getElementById('verdict');
let painted_fog = null; // 8 x 8, seen from (2, 2) to (6, 6)
const results = { when: new Date().toISOString() };
const show = () => { out.textContent = JSON.stringify(results, null, 1); };

function device_info() {
  results.browser = navigator.userAgent;
  results.screen = `${screen.width}x${screen.height} at ${devicePixelRatio}x`;
  results.window = `${innerWidth}x${innerHeight}`;
  results.cores = navigator.hardwareConcurrency ?? null;
  results.memory_gb = navigator.deviceMemory ?? null; // Chrome only, rounded
  results.cross_origin_isolated = self.crossOriginIsolated ?? false;
  results.pointer_lock = 'requestPointerLock' in Element.prototype;
  results.touch = navigator.maxTouchPoints ?? 0;
}

async function wasm_check() {
  const r = { available: typeof WebAssembly === 'object' };
  if (!r.available) return r;
  try {
    const t0 = performance.now();
    const map3d = await startMap3d();
    r.load_ms = +(performance.now() - t0).toFixed(1);
    // One square seen (255) in an 8 x 8 texture that starts hidden (0).
    const fog = map3d.paintFog([1, 1, 255, 4, 2, 2, 6, 2, 6, 6, 2, 6], 8, 8, 1, 1);
    r.fog_inside = fog[4 * 8 + 4]; // must be 255
    r.fog_outside = fog[0]; // must be 0
    r.ok = r.fog_inside === 255 && r.fog_outside === 0;
    if (r.ok) painted_fog = fog;
  } catch (e) {
    r.error = String(e).slice(0, 300); // a security policy refusal shows up here
  }
  return r;
}

function compile(gl, vs, fs) {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  return prog;
}

function webgl_check() {
  const r = {};
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { antialias: false });
  r.webgl2 = !!gl;
  if (!gl) return { r, gl: null };
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  r.gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  r.max_texture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  r.max_texture_units = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
  r.max_vertex_uniforms = gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS);
  r.max_samples = gl.getParameter(gl.MAX_SAMPLES);
  const ext = gl.getSupportedExtensions() || [];
  // Which squeezed texture formats the graphics chip reads directly (KTX2 files turn into one of these).
  r.texture_formats = {
    astc: ext.includes('WEBGL_compressed_texture_astc'),
    etc2: ext.includes('WEBGL_compressed_texture_etc'),
    s3tc: ext.includes('WEBGL_compressed_texture_s3tc'),
    bptc: ext.includes('EXT_texture_compression_bptc'),
  };
  r.float_targets = ext.includes('EXT_color_buffer_float');
  r.timer_query = ext.includes('EXT_disjoint_timer_query_webgl2');

  // The fog self-check: the fog map3d painted goes into a one-byte texture; draw one pixel looking up
  // a seen spot and one looking up a hidden spot, and read them back.
  try {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 8, 8, 0, gl.RED, gl.UNSIGNED_BYTE, painted_fog ?? new Uint8Array(64));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const target = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, target);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    const prog = compile(gl,
      '#version 300 es\nvoid main(){ vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); gl_Position = vec4(p, 0.0, 1.0); }',
      '#version 300 es\nprecision highp float; uniform sampler2D fog; uniform vec2 at; out vec4 col; void main(){ col = vec4(texture(fog, at).r, 0.0, 0.0, 1.0); }');
    gl.useProgram(prog);
    gl.viewport(0, 0, 1, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gl.getUniformLocation(prog, 'fog'), 0);
    const px = new Uint8Array(4);
    const read = (u, v) => {
      gl.uniform2f(gl.getUniformLocation(prog, 'at'), u, v);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px[0];
    };
    r.fog_probe_seen = read(4.5 / 8, 4.5 / 8); // must be 255
    r.fog_probe_hidden = read(0.5 / 8, 0.5 / 8); // must be 0
    r.fog_probe_ok = r.fog_probe_seen === 255 && r.fog_probe_hidden === 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  } catch (e) {
    r.fog_probe_error = String(e).slice(0, 300);
  }
  return { r, gl };
}

// About as much as a busy map draws: 800 boxes in one instanced draw, inside one huge box so every
// pixel is painted, each pixel looking up a picture, the fog and the light like the 3D view will.
// At half the screen's pixels, at one each, and at the device's own (up to 2), about 1.5 seconds each.
async function frame_test() {
  const canvas = document.getElementById('frame-test');
  const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
  if (!gl) return { error: 'no WebGL 2' };
  const prog = compile(gl,
    `#version 300 es
     in vec3 pos; in vec4 inst; uniform mat4 proj; uniform float t;
     out vec3 vcol; out vec2 spot; out vec2 uv;
     void main(){
       vec3 p = pos * inst.w + vec3(inst.x, inst.w * 0.5, inst.z);
       float a = t * 0.2; float c = cos(a), s = sin(a);
       vec3 q = vec3(c * p.x - s * p.z, p.y - 1.7, s * p.x + c * p.z);
       gl_Position = proj * vec4(q, 1.0);
       spot = p.xz / 160.0 + 0.5;
       uv = (pos.xy + pos.zz) * inst.w * 0.3;
       vcol = vec3(0.6 + 0.4 * fract(inst.y * 0.713), 0.8, 0.6 + 0.3 * pos.y);
     }`,
    `#version 300 es
     precision highp float; in vec3 vcol; in vec2 spot; in vec2 uv;
     uniform sampler2D picture; uniform sampler2D fog; uniform sampler2D light; out vec4 col;
     void main(){
       vec3 c = texture(picture, uv).rgb * vcol * (0.4 + texture(light, spot).r);
       float seen = texture(fog, spot).r;
       col = vec4(seen < 0.25 ? vec3(0.5, 0.6, 0.8) : c, 1.0);
     }`);
  // Made-up textures the size the real ones will be.
  const texture = (unit, name, size, internal, format, channels, value) => {
    const data = new Uint8Array(size * size * channels);
    for (let i = 0; i < data.length; i++) data[i] = value(i);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, size, size, 0, format, gl.UNSIGNED_BYTE, data);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, name), unit);
  };
  texture(0, 'picture', 512, gl.RGBA8, gl.RGBA, 4, (i) => (i * 7919) % 200 + 55);
  texture(1, 'fog', 1024, gl.R8, gl.RED, 1, (i) => ((i >> 7) % 5 ? 255 : 0));
  texture(2, 'light', 1024, gl.R8, gl.RED, 1, (i) => (i >> 4) % 256);
  // A box: 12 triangles.
  const v = [];
  const f = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5], [0, 1, 5, 4], [2, 3, 7, 6]];
  const corner = (i) => [i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5];
  for (const [a, b, c, d] of f) for (const i of [a, b, c, a, c, d]) v.push(...corner(i));
  const inst = [];
  for (let i = 0; i < 800; i++) { // in a ring, so none sits on top of the camera
    const angle = i * 2.4, far = 6 + (i / 800) * 60;
    inst.push(Math.cos(angle) * far, i, Math.sin(angle) * far, 1 + (i % 7) * 0.5);
  }
  inst.push(0, 800, 0, 150);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  const pl = gl.getAttribLocation(prog, 'pos');
  gl.enableVertexAttribArray(pl);
  gl.vertexAttribPointer(pl, 3, gl.FLOAT, false, 0, 0);
  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, ib);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(inst), gl.STATIC_DRAW);
  const il = gl.getAttribLocation(prog, 'inst');
  gl.enableVertexAttribArray(il);
  gl.vertexAttribPointer(il, 4, gl.FLOAT, false, 0, 0);
  gl.vertexAttribDivisor(il, 1);
  gl.useProgram(prog);
  gl.enable(gl.DEPTH_TEST);
  const run = async (ratio) => {
    canvas.width = Math.round(canvas.clientWidth * ratio);
    canvas.height = Math.round(canvas.clientHeight * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    const aspect = canvas.width / canvas.height, n = 0.3, fr = 200, fy = 1 / Math.tan(0.6);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'proj'), false,
      [fy / aspect, 0, 0, 0, 0, fy, 0, 0, 0, 0, (fr + n) / (n - fr), -1, 0, 0, (2 * fr * n) / (n - fr), 0]);
    const times = [];
    let last = performance.now();
    const t_end = last + 1500;
    while (performance.now() < t_end) {
      await new Promise((res) => requestAnimationFrame(res));
      const now = performance.now();
      times.push(now - last);
      last = now;
      gl.uniform1f(gl.getUniformLocation(prog, 't'), now / 1000);
      gl.clearColor(0.55, 0.65, 0.8, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, 801);
    }
    times.shift();
    times.sort((a, b) => a - b);
    if (!times.length) return { error: 'no frames drawn' };
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    return { pixels: `${canvas.width}x${canvas.height}`, frames: times.length, avg_ms: +avg.toFixed(1), slow_ms: +times[Math.floor(times.length * 0.95)].toFixed(1) };
  };
  return { ratio_half: await run(0.5), ratio_1: await run(1), ratio_device: await run(Math.min(devicePixelRatio, 2)) };
}

// The sight maths the 3D view runs each time the player's eye moves a square: the app's own shared
// rules (playerFogMask) on a generated 40 x 30 dungeon, in daylight and in the dark (darkvision and
// torches), from up to 20 places beside its doors.
async function sight_test() {
  try {
    const { generateDesign } = await import('/shared/map-generate.js');
    const { normalizeDesign, designToMap, designCell } = await import('/shared/map-design.js');
    const { playerFogMask } = await import('/shared/map.js');
    const design = normalizeDesign(generateDesign('dungeon', { seed: 7 }));
    const cell = designCell(design);
    const m = designToMap(design, cell);
    const spots = [];
    for (const w of design.walls.filter((x) => x.type === 'door')) {
      const mx = (w.x1 + w.x2) / 2, my = (w.y1 + w.y2) / 2, len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1;
      const nx = -(w.y2 - w.y1) / len, ny = (w.x2 - w.x1) / len;
      spots.push([(mx + nx * 1.6) * cell, (my + ny * 1.6) * cell], [(mx - nx * 1.6) * cell, (my - ny * 1.6) * cell]);
    }
    const run = (dark) => {
      const times = [];
      for (const [x, y] of spots.slice(0, 20)) {
        const view = {
          image: { width: m.width, height: m.height }, grid: m.grid, scale: m.scale,
          walls: m.walls.map((w) => ({ ...w, kind: w.kind ?? 'wall' })), lights: m.lights, raised: [], roofs: [], climbs: m.climbs, terrain: [],
          tokens: [{ id: 'me', kind: 'pc', user_id: 1, size: 1, x, y, darkvision: dark ? 60 : 0, conditions: [] }],
          fog: { enabled: true, sight: true, map: 'dark', dark, memory: true, shapes: [], explored: [] },
        };
        const t0 = performance.now();
        playerFogMask(view, 1);
        times.push(performance.now() - t0);
      }
      times.sort((a, b) => a - b);
      return { places: times.length, avg_ms: +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(1), worst_ms: +times[times.length - 1].toFixed(1) };
    };
    run(false); // warm up
    return { walls: m.walls.length, lights: m.lights.length, day: run(false), dark: run(true) };
  } catch (e) {
    return { error: String(e).slice(0, 300) };
  }
}

device_info();
show();
results.sight = await sight_test();
show();
results.wasm = await wasm_check();
show();
const { r: webgl } = webgl_check();
results.webgl = webgl;
show();
if (webgl.webgl2) {
  try {
    results.frame_test = await frame_test();
  } catch (e) {
    results.frame_test = { error: String(e).slice(0, 300) };
  }
}
const ready = webgl.webgl2 && results.wasm.ok && webgl.fog_probe_ok && webgl.max_texture >= 4096 && !results.frame_test?.error;
verdict.textContent = ready
  ? `Yes: this device can show the 3D map (${results.frame_test?.ratio_1?.avg_ms ?? '?'} ms a frame in the test).`
  : 'Not yet: something the 3D map needs is missing (details below).';
verdict.className = ready ? 'good' : 'bad';
results.ready = ready;
show();
const copy = document.getElementById('copy');
copy.hidden = false;
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(out.textContent);
    copy.textContent = 'Copied';
  } catch { // no clipboard here: select the text to copy by hand
    getSelection().selectAllChildren(out);
    copy.textContent = 'Selected: now copy it';
  }
});
document.body.dataset.done = 'yes'; // for scripts that wait for it
