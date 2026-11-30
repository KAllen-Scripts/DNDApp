/**
 * Campaign modules that change the page (SPEC §6.13, docs/spec/modules.md, a module's `page`): their own styles,
 * and a script that adds panels and buttons. Each runs in the viewer's browser with `app` (shared/modules.js
 * PAGE_API), started when the campaign opens and again when the module changes; it only shows things, and does
 * what it does through the module's fields and buttons, which the server checks. A script that fails is stopped
 * and reported to the server, so the DM sees it (with Fix with the AI). `?safe` in the address, or
 * `dndapp.modulePages` = off in storage, runs none.
 */
import { api, storage } from '../page/api.js';
import { h } from '../page/dom.js';
import { showToast } from '../dice/dice.js';
import { onModuleData } from './modules.js';
import { PANEL_PLACES } from '/shared/modules.js';

const state = { campaignId: null, userId: null, isDm: false, guarded: (fn) => fn(), running: new Map(), loading: null };

const safeMode = () => {
  try {
    return new URLSearchParams(location.search).has('safe') || storage.get('dndapp.modulePages') === 'off';
  } catch {
    return false;
  }
};

/** Enter a campaign: stop the last one's module pages and start this one's. */
export function setModulePages({ campaignId, userId, isDm, guarded }) {
  for (const id of [...state.running.keys()]) stop(id);
  Object.assign(state, { campaignId, userId, isDm, guarded: guarded ?? state.guarded });
  return loadModulePages();
}

/** Fetch the modules' page parts and start, stop or restart them to match. */
export async function loadModulePages() {
  if (!state.campaignId || safeMode()) return;
  const cid = state.campaignId;
  let res;
  try {
    res = await api('GET', `/campaigns/${cid}/module-pages`);
  } catch {
    return;
  }
  if (cid !== state.campaignId) return;
  const want = new Map((res?.modules ?? []).map((m) => [m.id, m]));
  for (const [id, run] of state.running) if (!want.has(id) || want.get(id).version !== run.version) stop(id);
  for (const m of want.values()) if (!state.running.has(m.id)) await start(m);
}

/** A module said something (live): its page script hears it (`app.on('message')`). */
export function modulePageMessage({ module_id: id, text, to }) {
  if (id) fire(id, 'message', { text, to });
}

function stop(id) {
  const run = state.running.get(id);
  if (!run) return;
  state.running.delete(id);
  for (const fn of run.stops) {
    try { fn(); } catch { /* it's going anyway */ }
  }
  run.style?.remove();
  for (const p of run.panels) p.remove();
}

function fire(id, what, data) {
  const run = state.running.get(id);
  for (const fn of run?.handlers[what] ?? []) {
    try {
      const out = fn(data);
      if (out?.catch) out.catch((err) => failed(run, err));
    } catch (err) {
      failed(run, err);
    }
  }
}

/** The script failed: stop it, tell the server (once a version), and the DM here. */
function failed(run, err) {
  if (!state.running.has(run.id)) return;
  console.error(`Module ${run.name}: its page code failed`, err);
  stop(run.id);
  const message = String(err?.message ?? err).slice(0, 500);
  api('POST', `/campaigns/${state.campaignId}/modules/${run.id}/page-error`, { message, stack: String(err?.stack ?? '').slice(0, 4000), version: run.version }).catch(() => {});
  if (state.isDm) showToast(h('strong', {}, `${run.name}: `), `its page code failed: ${message}`);
}

/** Where a panel goes: a box at the top of a tab, over the map, or floating. */
function placeFor(where) {
  if (where === 'float') {
    let box = document.getElementById('module-float');
    if (!box) document.body.append((box = h('div', { id: 'module-float', class: 'module-panels module-float' })));
    return box;
  }
  const tab = document.getElementById(`tab-${where}`);
  if (!tab) return null;
  let box = [...tab.children].find((c) => c.classList.contains('module-panels'));
  if (!box) tab.prepend((box = h('div', { class: `module-panels module-panels-${where}` })));
  return box;
}

async function start(m) {
  const run = { id: m.id, name: m.name, version: m.version, stops: [], panels: [], handlers: {}, style: null };
  state.running.set(m.id, run);
  if (m.css?.trim()) {
    run.style = h('style', { 'data-module-page': m.id });
    run.style.textContent = m.css;
    document.head.append(run.style);
  }
  if (!m.script?.trim()) return;
  const cid = state.campaignId;
  const mods = `/campaigns/${cid}/modules/${m.id}`;
  const app = Object.freeze({
    module: Object.freeze({ id: m.id, key: m.key, name: m.name, settings: Object.freeze({ ...m.settings }) }),
    me: Object.freeze({ user_id: state.userId, is_dm: state.isDm, campaign_id: cid }),
    h,
    panel(where, title = m.name) {
      if (!(where in PANEL_PLACES)) throw new Error(`app.panel: where is one of ${Object.keys(PANEL_PLACES).join(', ')}`);
      const at = placeFor(where);
      if (!at) throw new Error(`app.panel: there's no ${where} here`);
      const body = h('div', { class: 'module-panel-body' });
      const box = h('section', { class: 'module-panel', 'data-module': m.id }, title ? h('h3', { class: 'module-panel-title' }, title) : null, body);
      at.append(box);
      run.panels.push(box);
      return body;
    },
    async fields() {
      const res = await api('GET', `/campaigns/${cid}/module-fields`);
      const mine = res.modules.find((x) => x.id === m.id);
      return { values: mine?.values ?? {}, characters: res.characters };
    },
    setField: (key, field, value) => api('PATCH', `${mods}/fields`, { key, field, value }).then((r) => r.value),
    press: (button, userId = null) => api('POST', `${mods}/buttons/${encodeURIComponent(button)}`, userId != null ? { user_id: userId } : {}),
    on(what, fn) {
      if (typeof fn !== 'function') throw new Error('app.on: give it a function');
      (run.handlers[what] ??= []).push(fn);
    },
    toast: (text) => showToast(h('strong', {}, `${m.name}: `), String(text)),
    onStop(fn) {
      if (typeof fn === 'function') run.stops.push(fn);
    },
  });
  try {
    const go = await compile(m.script);
    if (state.running.get(m.id) !== run) return;
    await go(app);
  } catch (err) {
    failed(run, err);
  }
}

/** The script as a function of `app`: a blob: module in a browser (the page's rules allow those), else compiled. */
async function compile(script) {
  const code = `export default async function (app) {\n${script}\n}\n`;
  try {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    try {
      return (await import(/* @vite-ignore */ url)).default;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch (err) {
    // Somewhere blob: modules can't be imported (the tests' page): compile it instead. A real error in the script
    // comes back from this too.
    if (err instanceof SyntaxError) throw err;
    // eslint-disable-next-line no-new-func
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    return new AsyncFunction('app', script);
  }
}

// A module changed (its version), or was switched on or off: start, stop or restart. A field changed: tell it.
onModuleData((data) => {
  if (data?.id && state.running.has(data.id)) fire(data.id, 'data', {});
  if (!data?.id) loadModulePages();
});
document.addEventListener('dndtab', (e) => { for (const id of state.running.keys()) fire(id, 'tab', { tab: e.detail?.tab }); });
document.addEventListener('dndmapshown', (e) => { for (const id of state.running.keys()) fire(id, 'map', { id: e.detail?.id ?? null }); });
