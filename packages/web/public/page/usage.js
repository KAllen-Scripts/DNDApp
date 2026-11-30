/**
 * AI usage (owner, 2026-11-30: "we want to be able to request /usage through the UI… DM needs to be able to see
 * it as well"): the Claude plan's limits as Claude Code's /usage shows them (the 5-hour and weekly windows, how
 * much is used and when each resets; GET /usage/plan), then what the app's AI did this month: for the DM, their
 * campaign (GET /campaigns/:cid/usage); for the admin, every campaign. From ⚙ → AI usage (the DM) and the admin
 * screen's AI usage button.
 */
import { api } from './api.js';
import { $, h } from './dom.js';

const state = { campaignId: null, isDm: false, guarded: (fn) => fn() };

/** Enter a campaign: the DM gets ⚙ → AI usage. */
export function setUsageCampaign({ campaignId, isDm, guarded }) {
  Object.assign(state, { campaignId, isDm, guarded: guarded ?? state.guarded });
  const button = $('#usage-open');
  if (button) button.hidden = !isDm;
}

/** What each step of the app's AI is, in words. */
const PURPOSES = {
  qa: 'Ask (questions)',
  archivist: 'The archivist (sessions)',
  wiki: 'The wiki’s AI',
  sheet: 'Character sheets',
  'sheet-review': 'Review sheet',
  spell: 'Spell lookups',
  form: 'Wild Shape forms',
  map: 'Maps',
  creature: 'Creatures',
  item: 'Items',
  handout: 'Handout pictures',
  modules: 'Modules',
};
const purposeName = (p) => PURPOSES[p] ?? p.replace(/[-_]/g, ' ');

const number = (n) => (n == null ? '–' : Number(n).toLocaleString());
const seconds = (ms) => (ms == null ? '–' : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);

/** "at 3:40 pm" today, "Thu 9:00 am" this week, else the date. */
export function resetText(iso, now = new Date()) {
  const at = new Date(iso);
  if (!iso || Number.isNaN(at.getTime())) return '';
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const sameDay = at.toDateString() === now.toDateString();
  if (sameDay) return `resets at ${time}`;
  const days = (at - now) / 86_400_000;
  if (days < 6.5) return `resets ${at.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  return `resets ${at.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
}

/** The plan's windows as bars. */
function planSection(plan) {
  const box = h('section', { class: 'usage-plan' }, h('h3', {}, 'Claude plan'));
  if (!plan) return box;
  if (plan.api || plan.provider === 'api') {
    box.append(h('p', { class: 'muted small' }, 'The server uses the Anthropic API, billed per token, so there are no plan limits. This month’s spend is below.'));
    return box;
  }
  if (!plan.available) {
    box.append(h('p', { class: 'muted small' }, plan.error ? `Claude Code couldn’t say: ${plan.error}` : 'Claude Code didn’t report any plan limits (it may not be logged in to a Claude plan).'));
    return box;
  }
  if (plan.subscription) box.append(h('p', { class: 'muted small' }, `Plan: ${plan.subscription[0].toUpperCase()}${plan.subscription.slice(1)}`));
  for (const w of plan.windows) {
    const used = w.used ?? 0;
    box.append(h('div', { class: `usage-window${used >= 90 ? ' high' : used >= 70 ? ' warm' : ''}` },
      h('div', { class: 'usage-window-head' }, h('span', {}, w.label), h('span', { class: 'muted small' }, `${w.used == null ? '?' : `${w.used}%`} used${w.resets_at ? `, ${resetText(w.resets_at)}` : ''}`)),
      h('div', { class: 'usage-bar', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(used), 'aria-label': w.label },
        h('span', { style: `width: ${used}%` })),
    ));
  }
  if (plan.extra) box.append(h('p', { class: 'muted small' }, `Extra usage: ${number(plan.extra.used)}${plan.extra.limit != null ? ` of ${number(plan.extra.limit)}` : ''}${plan.extra.currency ? ` ${plan.extra.currency}` : ''} this month`));
  if (plan.checked_at) box.append(h('p', { class: 'muted small' }, `Checked ${new Date(plan.checked_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`));
  return box;
}

/** One campaign's month: each step's calls, tokens and time, and Ask's answer times. */
function campaignSection(title, u) {
  const box = h('section', { class: 'usage-campaign' }, h('h3', {}, title));
  if (!u.byPurpose.length) {
    box.append(h('p', { class: 'muted small' }, 'No AI calls this month.'));
    return box;
  }
  const rows = u.byPurpose.map((p) => h('tr', {},
    h('td', {}, purposeName(p.purpose)), h('td', { class: 'num' }, number(p.calls)),
    h('td', { class: 'num' }, number((p.input_tokens ?? 0) + (p.output_tokens ?? 0))), h('td', { class: 'num' }, seconds(p.avg_ms))));
  box.append(h('table', { class: 'usage-table' },
    h('thead', {}, h('tr', {}, h('th', {}, 'This month'), h('th', { class: 'num' }, 'Calls'), h('th', { class: 'num' }, 'Tokens'), h('th', { class: 'num' }, 'Average'))),
    h('tbody', {}, ...rows)));
  const q = u.questions;
  if (q?.asked) box.append(h('p', { class: 'muted small' }, `${number(q.asked)} questions answered, ${seconds(q.avg_ms)} on average (first words after ${seconds(q.avg_first_text_ms)}, slowest ${seconds(q.max_ms)}).`));
  if (u.provider === 'api') box.append(h('p', { class: 'muted small' }, `API spend this month (every campaign): $${Number(u.apiSpendThisMonthUsd ?? 0).toFixed(2)} of the $${u.monthlyCapUsd} cap.`));
  return box;
}

/**
 * Open the AI usage dialog. `campaigns`: for the admin, every campaign ([{ id, name }]); otherwise the DM's own.
 */
export async function openUsage({ campaigns = null } = {}) {
  const dialog = $('#usage-dialog');
  const status = h('p', { class: 'muted small', role: 'status' }, 'Asking Claude Code…');
  const body = h('div', { class: 'usage-body' });
  const refresh = h('button', { type: 'button', class: 'ghost' }, 'Check again');
  dialog.replaceChildren(h('div', { class: 'usage-inner' },
    h('h2', {}, 'AI usage'),
    h('p', { class: 'muted small' }, 'The server’s AI runs on the host’s Claude plan: these are the plan’s limits, as Claude Code’s /usage shows them, and what this app used.'),
    status, body,
    h('div', { class: 'map-dialog-actions' }, refresh, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'primary', onclick: () => dialog.close() }, 'Done')),
  ));
  if (!dialog.open) dialog.showModal();

  const load = async (fresh = false) => {
    refresh.disabled = true;
    status.textContent = 'Asking Claude Code…';
    status.hidden = false;
    try {
      const list = campaigns ?? (state.campaignId ? [{ id: state.campaignId, name: 'This campaign' }] : []);
      const [plan, ...months] = await state.guarded(() => Promise.all([
        api('GET', `/usage/plan${fresh ? '?fresh=1' : ''}`),
        ...list.map((c) => api('GET', `/campaigns/${c.id}/usage`).catch(() => null)),
      ]));
      body.replaceChildren(planSection(plan), ...list.flatMap((c, i) => (months[i] ? [campaignSection(c.name, months[i])] : [])));
      status.hidden = true;
    } catch (err) {
      status.textContent = `Couldn’t get the usage: ${err.message}`;
    } finally {
      refresh.disabled = false;
    }
  };
  refresh.addEventListener('click', () => load(true));
  await load();
}

export function initUsage() {
  $('#usage-open')?.addEventListener('click', () => openUsage());
}
