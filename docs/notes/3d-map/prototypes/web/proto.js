// 3D map prototype: a creator map -> WASM scene builder -> three.js, first person, with the
// player's 2D fog (playerFogMask, the same shared code as the page) rasterised by the WASM into a
// map-space texture every surface samples. Query: ?map=dungeon-default&dark=1&w=..&h=..
import * as THREE from '/three/three.module.js';
import { ASSETS, designToMap, designCell } from '/shared/map-design.js';
import { drawFloor, drawPaths, drawAsset } from '/shared/map-art.js';
import { artFiles, artRef } from '/shared/map-art-library.js';
import { playerFogMask, lightPolygons, eyeOf } from '/shared/map.js';
import { sceneInput } from '/scene-input.js';

const q = new URLSearchParams(location.search);
const log = (s) => { document.getElementById('log').textContent += s + '\n'; console.log(s); };
const result = { ok: false };
window.result = result;


async function main() {
  const t0 = performance.now();
  // The WASM first (this is what CSP can block).
  const wasmT = performance.now();
  const { instance } = await WebAssembly.instantiateStreaming(fetch('/out/map3d.wasm'), {});
  const x = instance.exports;
  result.wasm_ms = performance.now() - wasmT;

  const designs = await (await fetch('/out/designs.json')).json();
  const name = q.get('map') ?? 'dungeon-default';
  const design = designs[name];
  const extra = { ...(name === 'village-default' ? villageExtras(design) : {}), openDoors: q.get('open') === '1' };
  const { input, map: hmap, m, cell, props } = sceneInput(design, extra);
  const pxPerFt = cell / 5;
  const mapW = m.width / pxPerFt;
  const mapH = m.height / pxPerFt;

  // ---- build the scene in WASM ----
  const bt = performance.now();
  const p = x.alloc(input.length * 4);
  new Float32Array(x.memory.buffer, p, input.length).set(input);
  const groups = x.build(p, input.length);
  x.dealloc(p, input.length * 4);
  result.build_ms = performance.now() - bt;

  // ---- the floor picture (floors, paths, things lying on the floor), drawn by the shared art code ----
  const pt = performance.now();
  const images = new Map();
  await Promise.all(artFiles(design).map((file) => new Promise((res) => {
    const img = new Image();
    img.onload = () => { images.set(artRef(file), img); res(); };
    img.onerror = res;
    img.src = '/art/' + file;
  })));
  const side = Math.max(design.cols, design.rows);
  const fcell = Math.min(70, Math.floor(2048 / side));
  const floorCanvas = document.createElement('canvas');
  floorCanvas.width = design.cols * fcell;
  floorCanvas.height = design.rows * fcell;
  const fctx = floorCanvas.getContext('2d');
  drawFloor(fctx, design, fcell, null, images);
  drawPaths(fctx, design, fcell);
  for (const a of design.assets) if ((a.layer ?? ASSETS[a.a]?.layer ?? 1) === 0) drawAsset(fctx, a, fcell, images);
  result.picture_ms = performance.now() - pt;

  // ---- renderer ----
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight, false);
  result.webgl2 = renderer.capabilities.isWebGL2;
  result.max_texture = renderer.capabilities.maxTextureSize;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.3, 600);

  const dark = q.get('dark') === '1';
  const skyTop = new THREE.Color(dark ? 0x000000 : 0x5f8fc9);
  const skyHorizon = new THREE.Color(dark ? 0x000000 : 0xcfd9e2);

  // ---- the player: a token beside the first door, looking through it ----
  const token = placeToken(design, m, cell, q);
  const view = {
    image: { width: m.width, height: m.height }, grid: m.grid, scale: m.scale,
    walls: m.walls.filter((w) => !(w.door && q.get('open') === '1' && !w.secret)).map((w) => ({ ...w, kind: w.kind ?? 'wall' })),
    lights: m.lights, raised: hmap.raised, roofs: hmap.roofs, climbs: m.climbs, terrain: [],
    tokens: [{ id: 'me', kind: 'pc', user_id: 1, size: 1, x: token.x, y: token.y, darkvision: dark ? 60 : 0, conditions: [] }],
    fog: { enabled: true, sight: true, map: 'dark', dark, memory: true, shapes: [], explored: [] },
  };

  // ---- fog and light textures, rasterised by the WASM from the shared rules' shapes ----
  const texW = 1024;
  const texH = Math.round(texW * m.height / m.width);
  const sx = texW / m.width;
  const ft = performance.now();
  const mask = playerFogMask(view, 1);
  result.sight_ms = performance.now() - ft;   // the shared JS rules: sight, darkness, heights
  const rt = performance.now();
  const fogTexData = raster(x, 'fog', flattenMask(mask), texW, texH, sx);
  result.raster_ms = performance.now() - rt;  // the WASM: shapes into the 1024-wide texture
  result.fog_ms = performance.now() - ft;
  result.fog_shapes = mask.length;
  const lt = performance.now();
  const lightData = raster(x, 'light', flattenLights(lightPolygons(view), m), texW, texH, sx);
  result.light_ms = performance.now() - lt;
  const fogTex = new THREE.DataTexture(fogTexData, texW, texH, THREE.RedFormat, THREE.UnsignedByteType);
  fogTex.magFilter = THREE.LinearFilter; fogTex.minFilter = THREE.LinearFilter; fogTex.needsUpdate = true;
  const lightTex = new THREE.DataTexture(lightData, texW, texH, THREE.RedFormat, THREE.UnsignedByteType);
  lightTex.magFilter = THREE.LinearFilter; lightTex.minFilter = THREE.LinearFilter; lightTex.needsUpdate = true;
  // CPU check: the token's own spot must be clear in the fog texture.
  const tx = Math.floor(token.x * sx), ty = Math.floor(token.y * sx);
  result.fog_at_token_cpu = fogTexData[ty * texW + tx];

  const loader = new THREE.TextureLoader();
  const pending = [];
  const tex = (file, rep = true) => {
    const t = loader.load('/art/' + file);
    pending.push(new Promise((res) => { const img = new Image(); img.onload = res; img.onerror = res; img.src = '/art/' + file; }));
    if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  };
  const floorTex = new THREE.CanvasTexture(floorCanvas);
  floorTex.anisotropy = 8;
  floorTex.generateMipmaps = true;
  floorTex.minFilter = THREE.LinearMipmapLinearFilter;

  const shared = {
    fogTex: { value: fogTex }, lightTex: { value: lightTex }, mapSize: { value: new THREE.Vector2(mapW, mapH) },
    sunDir: { value: new THREE.Vector3(-0.4, 0.8, -0.3).normalize() }, sunColor: { value: new THREE.Color(dark ? 0x000000 : 0xfff1dc).multiplyScalar(dark ? 0 : 0.75) },
    ambient: { value: new THREE.Color(dark ? 0x05060a : 0x8a94a6).multiplyScalar(dark ? 1 : 0.65) }, dark: { value: dark ? 1 : 0 },
    skyTop: { value: skyTop }, skyHorizon: { value: skyHorizon },
  };
  const mat = (opts) => new THREE.ShaderMaterial({
    uniforms: { ...shared, map: { value: opts.map ?? null }, useMap: { value: opts.map ? 1 : 0 }, tint: { value: new THREE.Color(opts.tint ?? 0xffffff) }, exempt: { value: opts.exempt ? 1 : 0 } },
    vertexShader: VERT, fragmentShader: FRAG, side: opts.side ?? THREE.FrontSide,
  });
  const STYLE_FILES = ['walls/stone.webp', 'walls/brick.webp', 'walls/wood.webp', 'walls/cave.webp', 'walls/palisade.webp', 'walls/hedge.webp', 'walls/iron.webp', 'walls/ruin.webp'];
  const ROOF_FILES = ['floors/straw.webp', 'walls/wood.webp', 'floors/dark-slabs.webp', 'floors/bricks.webp', 'floors/stone-tiles.webp'];
  const materials = {};
  materials[0] = mat({ map: floorTex });
  materials[20] = mat({ map: floorTex });
  STYLE_FILES.forEach((f, i) => { materials[1 + i] = mat({ map: tex(f) }); });
  materials[9] = mat({ map: tex('walls/cave.webp') });
  ROOF_FILES.forEach((f, i) => { materials[10 + i] = mat({ map: tex(f), exempt: true, side: THREE.DoubleSide }); });
  materials[16] = mat({ map: tex('walls/wood.webp') });
  materials[17] = mat({ map: tex('walls/stone.webp'), side: THREE.DoubleSide });
  materials[18] = mat({ map: tex('floors/wooden-boards.webp') });
  materials[19] = mat({ map: tex('floors/stone-tiles.webp') });

  let staticTris = 0;
  for (let g = 0; g < groups; g++) {
    const ni = x.group_count(g, 3);
    if (!ni) continue;
    const buf = x.memory.buffer;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, x.group_ptr(g, 0), x.group_count(g, 0)).slice(), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(buf, x.group_ptr(g, 1), x.group_count(g, 1)).slice(), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(buf, x.group_ptr(g, 2), x.group_count(g, 2)).slice(), 2));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, x.group_ptr(g, 3), ni).slice(), 1));
    staticTris += ni / 3;
    scene.add(new THREE.Mesh(geo, materials[g] ?? mat({ tint: 0xff00ff })));
  }

  // ---- props: instanced boxes, trees as trunk + canopy ----
  const pdata = new Float32Array(x.memory.buffer, x.props_ptr(), x.props_len()).slice();
  const keys = Object.keys(ASSETS);
  const boxes = [], trunks = [];
  for (let i = 0; i < pdata.length; i += 8) {
    const [kind, px, pz, w, d, h, rot, base] = pdata.subarray(i, i + 8);
    const key = keys[kind];
    const item = { key, px, pz, w, d, h, rot, base, group: ASSETS[key]?.group };
    if (/tree|pine|birch|willow|palm|blossom|jungle/.test(key)) trunks.push(item); else boxes.push(item);
  }
  const groupColour = { Nature: 0x4f7a3a, Rocks: 0x8a857c, Water: 0x2f6f9a, Ships: 0x7a5a3a, Camp: 0x9a7a4a, Town: 0x8a6a4a, Farm: 0xa08040, Furniture: 0x8b5a2b, Tavern: 0x8b5a2b, Temple: 0xbcb6a8, Dungeon: 0x6d6760, Traps: 0x903030, Treasure: 0xd4af37, Magic: 0x7a5ad0 };
  const m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  if (boxes.length) {
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat({ tint: 0xffffff }), boxes.length);
    const colour = new THREE.Color();
    boxes.forEach((b, i) => {
      qn.setFromAxisAngle(up, -b.rot * Math.PI / 180);
      m4.compose(new THREE.Vector3(b.px, b.base + b.h / 2, b.pz), qn, new THREE.Vector3(b.w * 0.8, b.h, b.d * 0.8));
      im.setMatrixAt(i, m4);
      im.setColorAt(i, colour.set(groupColour[b.group] ?? 0x888888));
    });
    scene.add(im);
  }
  if (trunks.length) {
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.4, 0.6, 1, 7), mat({ tint: 0x5a4030 }), trunks.length);
    const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), mat({ tint: 0x3e6b2a }), trunks.length);
    trunks.forEach((t, i) => {
      m4.compose(new THREE.Vector3(t.px, t.base + t.h * 0.3, t.pz), qn.identity(), new THREE.Vector3(1, t.h * 0.6, 1));
      trunk.setMatrixAt(i, m4);
      const r = Math.max(t.w, t.d) * 0.45;
      m4.compose(new THREE.Vector3(t.px, t.base + t.h * 0.65, t.pz), qn.identity(), new THREE.Vector3(r, t.h * 0.4, r));
      crown.setMatrixAt(i, m4);
    });
    scene.add(trunk, crown);
  }

  // ---- doors: leaves are in group 16; open ones would be turned by JS ----
  // ---- sky dome with the same gradient the fog uses ----
  const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 16, 8), new THREE.ShaderMaterial({ uniforms: shared, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false }));
  sky.renderOrder = -1;
  scene.add(sky);

  await Promise.all(pending);
  await new Promise((r) => setTimeout(r, 300));
  // ---- camera at the token's eyes ----
  const eye = eyeOf(view, view.tokens[0]);
  camera.position.set(eye.x / pxPerFt, eye.z, eye.y / pxPerFt);
  camera.lookAt(token.lookX / pxPerFt, eye.z - 0.5, token.lookY / pxPerFt);
  sky.position.copy(camera.position);

  // ---- GPU check: sample the fog texture at the token into a 1×1 target and read it back ----
  const probeT = new THREE.WebGLRenderTarget(1, 1);
  const probe = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { fogTex: { value: fogTex }, at: { value: new THREE.Vector2(token.x / m.width, token.y / m.height) } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform sampler2D fogTex; uniform vec2 at; void main(){ gl_FragColor = vec4(texture2D(fogTex, at).r, 0.0, 0.0, 1.0); }',
  }));
  probe.frustumCulled = false;
  const probeScene = new THREE.Scene();
  probeScene.add(probe);
  renderer.setRenderTarget(probeT);
  renderer.render(probeScene, camera);
  const px = new Uint8Array(4);
  renderer.readRenderTargetPixels(probeT, 0, 0, 1, 1, px);
  renderer.setRenderTarget(null);
  result.fog_at_token_gpu = px[0];

  // ---- render and time ----
  renderer.render(scene, camera);
  const gl = renderer.getContext();
  const one = new Uint8Array(4);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
  const frames = Number(q.get('frames') ?? 20);
  const ft0 = performance.now();
  const yaw0 = camera.rotation.y;
  for (let i = 0; i < frames; i++) {
    renderer.render(scene, camera);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
  }
  result.frame_ms = (performance.now() - ft0) / frames;
  camera.rotation.y = yaw0;
  renderer.render(scene, camera);
  result.draw_calls = renderer.info.render.calls;
  result.triangles = renderer.info.render.triangles;
  result.static_tris = staticTris;
  result.props = boxes.length + trunks.length;
  result.total_ms = performance.now() - t0;
  result.size = `${innerWidth}x${innerHeight}`;

  // ---- the minimap: the floor picture, the fog, the token and where it looks ----
  drawMini(floorCanvas, fogTexData, texW, texH, token, m);
  result.ok = true;
  log(JSON.stringify(result, null, 1));
}

function raster(x, fn, data, w, h, s) {
  const p = x.alloc(data.length * 4 + 4);
  new Float32Array(x.memory.buffer, p, data.length).set(data);
  const out = x[fn](p, data.length, w, h, s, s);
  const copy = new Uint8Array(x.memory.buffer, out, w * h).slice();
  x.dealloc(p, data.length * 4 + 4);
  return copy;
}

const FILL = { cover: 0, dim: 96, glimpse: 160, clear: 255 };
function flattenMask(mask) {
  const out = [mask.length];
  for (const s of mask) {
    const v = FILL[s.fill] ?? 0;
    if (s.rings) { out.push(2, v, s.rings.length); for (const r of s.rings) out.push(r.length, ...r.flat()); }
    else if (s.points && s.clip) out.push(3, v, s.points.length, ...s.points.flat(), s.clip.length, ...s.clip.flat());
    else if (s.points) out.push(1, v, s.points.length, ...s.points.flat());
    else out.push(0, v, s.x, s.y, s.w, s.h);
  }
  return new Float32Array(out);
}
function flattenLights(lights, m) {
  const k = m.grid.size / 5; // px per ft
  const out = [lights.length];
  for (const l of lights) out.push(l.x, l.y, l.bright * k, l.dim * k, l.points.length, ...l.points.flat());
  return new Float32Array(out);
}

function placeToken(design, m, cell, q) {
  if (q.get('tx')) return { x: Number(q.get('tx')) * cell, y: Number(q.get('ty')) * cell, lookX: Number(q.get('lx')) * cell, lookY: Number(q.get('ly')) * cell };
  const door = design.walls.find((w) => w.type === 'door') ?? design.walls[0];
  const mx = (door.x1 + door.x2) / 2, my = (door.y1 + door.y2) / 2;
  const dx = door.x2 - door.x1, dy = door.y2 - door.y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  const side = Number(q.get('side') ?? 1);
  return { x: (mx + nx * 1.6 * side) * cell, y: (my + ny * 1.6 * side) * cell, lookX: (mx - nx * 3 * side) * cell, lookY: (my - ny * 3 * side) * cell };
}

function villageExtras(design) {
  // Roofs over each house of the village, so the prototype shows roofs: rectangles inside closed wall boxes.
  return {};
}

function drawMini(floorCanvas, fog, w, h, token, m) {
  const c = document.getElementById('mini');
  c.width = 220; c.height = 220;
  const ctx = c.getContext('2d');
  // Centre on the token, about 12 squares across, turned so the view points up.
  const span = 12 * m.grid.size;
  const sc = 220 / span;
  const ang = Math.atan2(token.lookY - token.y, token.lookX - token.x);
  ctx.save();
  ctx.translate(110, 110);
  ctx.rotate(-ang - Math.PI / 2);
  ctx.scale(sc, sc);
  ctx.translate(-token.x, -token.y);
  ctx.drawImage(floorCanvas, 0, 0, m.width, m.height);
  // fog over it
  const fc = document.createElement('canvas');
  fc.width = w; fc.height = h;
  const img = fc.getContext('2d').createImageData(w, h);
  for (let i = 0; i < w * h; i++) { const v = fog[i]; img.data[i * 4 + 3] = v >= 200 ? 0 : v >= 90 ? 150 : 255; }
  fc.getContext('2d').putImageData(img, 0, 0);
  ctx.drawImage(fc, 0, 0, m.width, m.height);
  ctx.restore();
  // the token and its view
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath(); ctx.moveTo(110, 110); ctx.arc(110, 110, 60, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); ctx.closePath();
  ctx.globalAlpha = 0.25; ctx.fill(); ctx.globalAlpha = 1;
  ctx.beginPath(); ctx.arc(110, 110, 6, 0, Math.PI * 2); ctx.fill();
}

const VERT = `
varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormal;
#ifdef USE_INSTANCING_COLOR
varying vec3 vColor;
#endif
void main() {
  vUv = uv;
  vec4 p = vec4(position, 1.0);
  vec3 n = normal;
#ifdef USE_INSTANCING
  p = instanceMatrix * p;
  n = mat3(instanceMatrix) * n;
#endif
#ifdef USE_INSTANCING_COLOR
  vColor = instanceColor;
#endif
  vec4 w = modelMatrix * p;
  vWorld = w.xyz;
  vNormal = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = `
uniform sampler2D map; uniform float useMap; uniform vec3 tint; uniform float exempt;
uniform sampler2D fogTex; uniform sampler2D lightTex; uniform vec2 mapSize;
uniform vec3 sunDir; uniform vec3 sunColor; uniform vec3 ambient; uniform float dark;
uniform vec3 skyTop; uniform vec3 skyHorizon;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormal;
#ifdef USE_INSTANCING_COLOR
varying vec3 vColor;
#endif
void main() {
  vec3 base = useMap > 0.5 ? texture2D(map, vUv).rgb : tint;
#ifdef USE_INSTANCING_COLOR
  base *= vColor;
#endif
  vec3 n = normalize(vNormal);
  // Look the fog and light up a little in front of the surface: a wall's face sits on the edge of sight.
  vec2 at = (vWorld.xz + n.xz * 0.6) / mapSize;
  float vis = texture2D(fogTex, at).r;
  float lit = texture2D(lightTex, at).r;
  float sun = max(dot(n, sunDir), 0.0);
  vec3 col = base * (ambient + sunColor * sun + vec3(1.0, 0.82, 0.58) * lit * (dark > 0.5 ? 1.05 : 0.2));
  col = min(col, vec3(1.0));
  if (dark > 0.5 && lit < 0.03) {
    float g = dot(base, vec3(0.3, 0.59, 0.11)) * 0.45;   // darkvision: grey, dimmer
    col = vec3(g);
  }
  vec3 dir = normalize(vWorld - cameraPosition);
  vec3 fogCol = mix(skyHorizon, skyTop, clamp(dir.y * 2.0, 0.0, 1.0));
  if (exempt < 0.5) {
    if (vis < 0.25) col = fogCol;                          // never seen: the sky's own colour (or black)
    else if (vis < 0.5) col = mix(fogCol, col * 0.4, 0.75); // seen before: dim
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const SKY_VERT = `varying vec3 vDir; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vDir = normalize(w.xyz - cameraPosition); gl_Position = projectionMatrix * viewMatrix * w; }`;
const SKY_FRAG = `uniform vec3 skyTop; uniform vec3 skyHorizon; varying vec3 vDir; void main(){ gl_FragColor = vec4(mix(skyHorizon, skyTop, clamp(normalize(vDir).y * 2.0, 0.0, 1.0)), 1.0); }`;

try {
  await main();
} catch (e) {
  result.error = String(e && e.stack || e);
  log('ERROR ' + result.error);
}
window.ready = true;
