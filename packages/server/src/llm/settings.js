/**
 * The admin's per-campaign AI choices (owner, 2026-11-30: "Anything at all that uses the AI should have a setting in
 * the admin panel to set, per campaign, the model and effort level"): for any task in config.llm.tasks, a model and/or
 * an effort that replace the task's default in that campaign. Stored as { <task>: { model?, effort? } } in the
 * campaign_ai table and the archive's ai.json (store.setAiSettings). A task or value left out uses the default.
 *
 * Which wins for one call: a pick made for that call (the DM's effort for AI walls) > the campaign's choice > the
 * task's default (config.js, from the environment).
 */
import { EFFORTS as AI_EFFORTS } from '@dndapp/shared/map.js';
import { json } from '../db/index.js';

export { AI_EFFORTS };

// A model id as Claude Code and the API take them: "claude-opus-5-5", "claude-sonnet-5-5[1m]", "opus".
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]]{0,79}$/;

/** Only known tasks and valid values; empty ones dropped. */
export function normalizeAiSettings(raw, tasks) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [task, v] of Object.entries(raw)) {
    if (!Object.hasOwn(tasks, task) || !v || typeof v !== 'object') continue;
    const model = typeof v.model === 'string' ? v.model.trim() : '';
    const effort = typeof v.effort === 'string' ? v.effort.trim() : '';
    const one = {
      ...(MODEL_RE.test(model) && { model }),
      ...(AI_EFFORTS.includes(effort) && { effort }),
    };
    if (Object.keys(one).length) out[task] = one;
  }
  return out;
}

/** Problems with what the admin sent (unknown task, bad model or effort), for a clear error instead of dropping it. */
export function aiSettingsProblem(raw, tasks) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'Send { tasks: { <task>: { model, effort } } }.';
  for (const [task, v] of Object.entries(raw)) {
    if (!Object.hasOwn(tasks, task)) return `There's no AI task called "${task}".`;
    if (v === null) continue;
    if (typeof v !== 'object' || Array.isArray(v)) return `${task}: send { model, effort }.`;
    const model = v.model == null ? '' : String(v.model).trim();
    const effort = v.effort == null ? '' : String(v.effort).trim();
    if (model && !MODEL_RE.test(model)) return `${task}: "${model}" doesn't look like a model name.`;
    if (effort && !AI_EFFORTS.includes(effort)) return `${task}: effort must be one of ${AI_EFFORTS.join(', ')}.`;
  }
  return null;
}

/** The campaign's stored choices ({} without any, or without a campaign). */
export function readAiSettings(db, tasks, campaignId) {
  if (!db || campaignId == null) return {};
  const row = db.prepare('SELECT settings FROM campaign_ai WHERE campaign_id = ?').get(campaignId);
  return row ? normalizeAiSettings(json.parse(row.settings, {}), tasks) : {};
}

/**
 * The model and effort one task runs on in a campaign: { model, effort }.
 * @param {{ db?: import('better-sqlite3').Database, config: { llm: { tasks: Record<string, { model: string, effort: string }> } } }} deps
 */
export function taskSetting({ db, config }, task, campaignId) {
  const tasks = config.llm.tasks;
  const base = tasks[task];
  if (!base) throw new Error(`Unknown AI task "${task}".`);
  const mine = readAiSettings(db, tasks, campaignId)[task] ?? {};
  return { model: mine.model || base.model, effort: mine.effort || base.effort };
}
