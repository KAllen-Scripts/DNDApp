/**
 * Downtime and crafting (gaps list, 2026-12-01): days a character has between
 * adventures, and the projects they spend them on (crafting an item, training
 * a tool or language, research, work, anything else). Kept on the character
 * sheet as `downtime` ({ days, projects }). The DM gives days to the party
 * (POST …/downtime); the player spends them on a project, paying for it from
 * their coins if they choose. Nothing here is locked: the DM can overrule any
 * number, so the player can edit days, goals and progress by hand.
 *
 * The presets (PHB 2014 "Downtime Activities"; the 2024 PHB's crafting is
 * different, so the edition changes the crafting preset):
 *   crafting  2014: 5 gp of progress a day; the materials cost half the price.
 *             2024: 10 gp of progress a day (a crafter's 8-hour day); half the price too.
 *   training  250 days at 1 gp a day (a language or a tool).
 *   research  1 gp a day; how long is the DM's call.
 *   work      no cost; earns a modest lifestyle.
 */

export const DOWNTIME_KINDS = {
  crafting: 'Crafting',
  training: 'Training',
  research: 'Research',
  work: 'Working',
  other: 'Something else',
};
export const MAX_DOWNTIME_PROJECTS = 30;
export const MAX_DOWNTIME_DAYS = 100_000;

const int = (v, max = MAX_DOWNTIME_DAYS) => Math.max(0, Math.min(max, Math.trunc(Number(v) || 0)));
const str = (v, max) => String(v ?? '').trim().slice(0, max);

export function normalizeProject(p = {}) {
  const goal = int(p.goal_days);
  const done = int(p.done_days);
  return {
    id: /^[a-z0-9]{1,16}$/i.test(String(p.id ?? '')) ? String(p.id) : Math.random().toString(36).slice(2, 10),
    name: str(p.name, 120) || 'A project',
    kind: p.kind in DOWNTIME_KINDS ? p.kind : 'other',
    goal_days: goal, // 0: no set length
    done_days: done,
    cost_gp: int(p.cost_gp, 10_000_000), // what it costs in all, in gold
    spent_gp: int(p.spent_gp, 10_000_000), // paid so far
    notes: str(p.notes, 2000),
    finished: !!p.finished || (goal > 0 && done >= goal),
  };
}

export function normalizeDowntime(d = {}) {
  return {
    days: int(d?.days),
    projects: (Array.isArray(d?.projects) ? d.projects : []).slice(0, MAX_DOWNTIME_PROJECTS).map(normalizeProject),
  };
}

/**
 * A preset for a kind of project: { goal_days, cost_gp } from what it's for.
 * crafting: `price` (the item's price in gold). training: fixed. Others: 0s (the DM says).
 */
export function projectPreset(kind, { price = 0, edition = '2014' } = {}) {
  const gp = Math.max(0, Number(price) || 0);
  if (kind === 'crafting') return { goal_days: Math.max(1, Math.ceil(gp / (edition === '2024' ? 10 : 5))), cost_gp: Math.ceil(gp / 2) };
  if (kind === 'training') return { goal_days: 250, cost_gp: 250 };
  return { goal_days: 0, cost_gp: 0 };
}

/** What `days` more on a project costs: its cost shared out over its days (none without a set length). */
export function dayCost(p, days) {
  if (!p.goal_days || !p.cost_gp) return 0;
  const left = Math.max(0, p.cost_gp - p.spent_gp);
  const daysLeft = Math.max(1, p.goal_days - p.done_days);
  return Math.min(left, Math.ceil((p.cost_gp / p.goal_days) * Math.min(days, daysLeft)));
}

/**
 * Spend days from the bank on a project. Returns { downtime, cost_gp, error }: cost_gp is the gold due for
 * those days (the caller takes it from the coins, or not). Never more days than banked, nor past a set goal.
 */
export function spendDays(downtime, projectId, days) {
  const dt = normalizeDowntime(downtime);
  const p = dt.projects.find((x) => x.id === projectId);
  if (!p) return { downtime: dt, cost_gp: 0, error: 'No such project.' };
  let n = int(days);
  if (p.goal_days) n = Math.min(n, Math.max(0, p.goal_days - p.done_days));
  n = Math.min(n, dt.days);
  if (!n) return { downtime: dt, cost_gp: 0, error: dt.days ? 'That project is done.' : 'No downtime days left. The DM gives them.' };
  const cost = dayCost(p, n);
  p.done_days += n;
  p.spent_gp += cost;
  p.finished = p.goal_days > 0 && p.done_days >= p.goal_days;
  dt.days -= n;
  return { downtime: dt, cost_gp: cost, days: n, error: null };
}
