/**
 * Keeping campaign modules working as the app changes (SPEC §6.13; the owner, 2026-11-30: "an AI will build
 * modules for the DM. So can't it just handle compatibility issues along the way?"). After an update the server
 * checks every module against today's engine (shared/modules.js ENGINE_VERSION); one that no longer passes is
 * given to the module builder AI to fix, saved as a new version (the DM can go back), and the DM is told. One the
 * AI can't fix is paused, saying why. A module's page script failing in a browser gets the same: the AI fixes it.
 * At most REPAIRS_PER_DAY a campaign; the host's MODULES_AUTO_REPAIR=off turns it off (the DM's Fix with the AI
 * still works).
 */
import { ENGINE_VERSION, checkModule } from '@dndapp/shared/modules.js';

export const REPAIRS_PER_DAY = 10;

export function createModuleRepair({ modules, builder, archive, store, auto = true }) {
  const done = new Map(); // cid → [times]
  const allowed = (cid) => {
    const now = Date.now();
    const recent = (done.get(cid) ?? []).filter((t) => now - t < 86_400_000);
    done.set(cid, recent);
    if (recent.length >= REPAIRS_PER_DAY) return false;
    recent.push(now);
    return true;
  };
  const tell = (cid, m, text) => modules.events.emit('message', { campaign_id: cid, module: m.module.name, module_id: m.id, text, to: 'dm', user_id: null });

  /**
   * Ask the AI to fix one module. why: what's wrong, in words; problems: the checker's or the browser's.
   * Returns { fixed, reply, problems }.
   */
  async function repair(cid, id, { why, problems = [], current = null }) {
    if (!auto || !builder) return { fixed: false, reply: '', problems: ['Repairs by the AI are switched off.'] };
    if (!allowed(cid)) return { fixed: false, reply: '', problems: [`The AI already fixed ${REPAIRS_PER_DAY} modules today.`] };
    const m = modules.get(cid, id);
    const asked = `${why}\n\nFix it so it works again: keep what it does, its key, its fields and its settings; change only what the problems need.${problems.length ? `\nProblems:\n${problems.map((p) => `- ${p}`).join('\n')}` : ''}`;
    let res;
    try {
      res = await builder.build(cid, { asked, current: current ?? m.module, userId: null });
    } catch (err) {
      return { fixed: false, reply: '', problems: [err.message] };
    }
    if (res.feature_request && archive) archive.appendModuleRequest(store.getCampaign(cid).slug, { at: new Date().toISOString(), by: null, asked: `(repairing ${m.module.name}) ${why}`, request: res.feature_request });
    if (!res.module) return { fixed: false, reply: res.reply, problems: res.problems };
    const saved = modules.update(cid, id, { module: res.module, note: `Fixed by the AI: ${why}`.slice(0, 300), source: { made_by: 'ai', asked } }, { by: null });
    tell(cid, saved, `The AI fixed it (version ${saved.version}; Versions goes back): ${res.reply || why}`.slice(0, 600));
    return { fixed: true, reply: res.reply, problems: [] };
  }

  /**
   * Check every module against today's engine, once per engine (each remembers the one it was checked with).
   * Returns [{ cid, id, name, result: ok | fixed | paused }] for what it looked at.
   */
  async function recheckAll() {
    const out = [];
    for (const { cid, id, raw, entry } of modules.saved()) {
      if (entry.checked_with === ENGINE_VERSION) continue;
      const { problems } = checkModule(raw);
      if (!problems.length) {
        modules.markChecked(cid, id);
        out.push({ cid, id, name: entry.module.name, result: 'ok' });
        continue;
      }
      const why = 'The app was updated and this module no longer passes its checks.';
      const res = await repair(cid, id, { why, problems, current: raw });
      if (res.fixed) {
        out.push({ cid, id, name: entry.module.name, result: 'fixed' });
        continue;
      }
      const reason = `it no longer works with this version of the app (${problems[0]})${res.problems.length ? `, and the AI couldn't fix it: ${res.problems[0]}` : ''}`;
      modules.markChecked(cid, id, { failed: reason });
      if (entry.enabled && !entry.paused) modules.pause(cid, id, reason);
      out.push({ cid, id, name: entry.module.name, result: 'paused' });
    }
    return out;
  }

  // A page script failing in someone's browser: the AI fixes it (once a version: modules.pageError keeps the first).
  modules.onPageError = (cid, id, err) => {
    if (!auto || !builder) return;
    repair(cid, id, { why: `Its page code fails in the browser: ${err.message}`, problems: [err.message, err.stack].filter(Boolean) })
      .then((res) => { if (!res.fixed) tell(cid, modules.get(cid, id), `The AI couldn't fix its page code: ${res.problems[0] ?? res.reply}`); })
      .catch(() => {});
  };

  return { repair, recheckAll };
}
