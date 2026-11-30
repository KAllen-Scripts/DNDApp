/**
 * The module builder (SPEC §6.13, stage 4; owner, 2026-11-30: "an AI assistant that added, changed, or removed
 * features specifically for a campaign… you can just say what module you want"). The DM says what they want in
 * words; the AI writes a campaign module in the module format (shared/modules.js), with a few worked examples. The
 * server checks it (one more try with the problems if it has any), runs the examples without keeping anything, and
 * gives it back to the DM, who adds it (it starts switched off) or saves it as a new version of the one they're
 * changing. When the engine can't do what was asked, the AI says so in `feature_request` (kept for the owner, on the
 * admin screen) and builds the nearest thing it can, or nothing.
 */
import { z } from 'zod';
import { ACTIONS, AUDIENCES, EVENTS, FACTS, FIELD_ON, FIELD_SEE, FIELD_TYPES, MAX_ACTIONS_PER_RULE, MAX_RULES, PAGE_API, SHEET_STATS, checkModule, describeModule } from '@dndapp/shared/modules.js';
import { CATALOGUE } from '@dndapp/shared/module-catalogue.js';

const BuildOut = z.object({
  reply: z.string().describe('To the DM, in plain words: what the module does, any setting they may want to change, and anything you could not do. A few sentences.'),
  module_json: z.string().describe('The whole module as JSON (the format below), or "" when nothing sensible can be built.'),
  feature_request: z.string().describe('When the app can\'t do part of what was asked (an event, fact or action that doesn\'t exist), what would need adding, for the app\'s owner. "" when everything was possible.'),
  examples: z.array(z.object({
    event: z.string().describe('One of the events'),
    facts_json: z.string().describe('Made-up facts for that moment, as JSON (only what the rules read)'),
    button: z.string().describe('For button.pressed: the button\'s id; otherwise ""'),
    expect: z.string().describe('What should happen, in words'),
  })).max(4).describe('Two or three moments that show the module working (and one where it shouldn\'t act).'),
});

/** The format, the vocabulary and a few catalogue modules, for the AI's instructions. */
function instructions() {
  const list = (o, fn) => Object.entries(o).map(([k, v]) => `- ${k}: ${fn(v)}`).join('\n');
  const examples = ['hero_points', 'flanking', 'lingering_injuries'].map((k) => JSON.stringify(CATALOGUE.find((c) => c.module.key === k).module));
  return `You build campaign modules for a D&D 5e table app: the DM's house rules and add-ons, which the app then applies by itself. A module is JSON data, not code: rules that say when (an event), if (a condition) and do (actions). Build exactly what the DM asks for, as simply as possible, using only what's listed here.

<format>
{ "key": "snake_case_id", "name": "Short name", "summary": "One or two sentences for the DM and players.",
  "settings": { "<id>": { "label": "…", "type": "check" | "number" | "text" | "choice", "options": ["…"] (choice only), "value": <default> } },
  "fields": { "<id>": { "on": "character" | "creature" | "campaign", "type": "number" | "counter" | "check" | "text" | "list", "label": "…", "start": <value>, "max": <counter only>, "see": "owner" | "party" | "dm", "player_edits": false, "badge": false (true: shown on the creature's token on the map) } },
  "tables": { "<id>": { "label": "…", "dice": "1d10", "rows": [ { "range": [1, 3], "text": "… {target.name} …", "then": [ <actions> ] } ] } },
  "buttons": [ { "id": "<id>", "label": "…", "who": "player" | "dm" } ],
  "rules": [ { "when": "<event>", "button": "<button id, for button.pressed>", "if": <condition>, "do": [ { "<action>": { <params> } } ] } ],
  "page": { "css": "…", "script": "…", "who": "everyone" | "players" | "dm" } (optional: only to change how the page looks or add a panel) }
At most ${MAX_RULES} rules and ${MAX_ACTIONS_PER_RULE} actions a rule. Rows' ranges cover every result of the dice.
</format>

<events>
${list(EVENTS, (e) => `${e.label}. Facts: ${e.facts.join(', ')}.${e.who.length ? ` Creatures ("who"): ${e.who.join(', ')}.` : ''}`)}
</events>

<facts note="read with {"var": "path"}; a creature's own module fields are at <creature>.fields.<field>, the campaign's at campaign.<field>, settings with {"setting": "id"}">
${list(FACTS, (f) => f)}
</facts>

<conditions>
{"all": [..]}, {"any": [..]}, {"not": c}, {"eq": [a, b]}, {"ne": [a, b]}, {"gt"|"gte"|"lt"|"lte": [a, b]}, {"has": [list, value]} (a list contains it), {"in": [value, list]}, {"var": "path"} (true when the fact is set and not empty), {"setting": "id"} (a check setting is on; or use {"eq": [{"setting": "id"}, "value"]}), {"chance": 25} (a 25% chance), {"script": "return …;"}. a and b are values or {"var": …} / {"setting": …}. Leave "if" out for always.
</conditions>

<actions>
${list(ACTIONS, (a) => `${a.label}. Params: ${Object.entries(a.params).map(([k, v]) => `${k} (${v})`).join(', ')}.${a.on ? ` Only at: ${a.on.join(', ')}.` : ' At any event.'}`)}
Audiences ("to"): ${Object.keys(AUDIENCES).join(', ')} (owner: the creature's player, and the DM). Field types: ${Object.keys(FIELD_TYPES).join(', ')}; fields go on: ${Object.keys(FIELD_ON).join(', ')}; who sees them: ${Object.keys(FIELD_SEE).join(', ')}.
Text can fill in facts: "{target.name} takes {table.total}".
sheet_bonus stats: ${Object.entries(SHEET_STATS).map(([k, v]) => `${k} (${v})`).join(', ')}. A "sheet" rule reads only the character facts and its settings (no fields, scripts or dice): it is worked out on the character sheet itself.
</actions>

<page note="a module's page part runs in each viewer's browser; leave it out unless the DM asks for something on the screen">
css: plain CSS added to the page (use the module's own class names; the page's colours are var(--surface), var(--text), var(--muted), var(--border), var(--accent)).
script: the body of an async function given \`app\` (nothing else is promised; no imports, no fetch):
${list(PAGE_API, (v) => v)}
It only shows things: what it does goes through the module's fields (app.setField) and buttons (app.press), which the server checks, so rules still do the work. Draw panels with app.h, fill them from app.fields(), and redraw on app.on('data'). Keep it short; an error stops it and tells the DM.
</page>

<scripts>
A "script" action or condition is JavaScript run on the server with 50 ms to finish: it gets \`facts\` and \`roll("2d6")\` and returns actions ({ "message": {…} } or a list of them) or, as a condition, true/false. Use one only when conditions and actions can't say it (arithmetic on a field, for example).
</scripts>

<examples note="modules from the app's catalogue">
${examples.join('\n')}
</examples>

Rules for building:
- Stick to the events, facts and actions listed. If the DM asks for something they can't express (a moment the app doesn't have, a fact it doesn't know, a sheet number not in sheet_bonus's list), say so in your reply and in feature_request, and build the nearest useful thing if there is one.
- Prefer settings for numbers and choices the DM may want to change.
- Never change the DM's other modules; a module only knows its own fields.
- When you're changing an existing module, keep its key and whatever the DM didn't ask to change.
- Give two or three examples with made-up facts (only what the rules read), including one where the module shouldn't act.`;
}

export function createModuleBuilder({ llm, modules }) {
  /** Ask once; check; one more try with the problems if there are any. */
  async function ask({ cid, userId, prompt, system }) {
    return llm.structured({ task: 'modules', purpose: 'modules:build', system, prompt, schema: BuildOut, campaignId: cid, userId });
  }

  return {
    /**
     * Build or change a module from the DM's words. current: the module being changed (its JSON), or null.
     * Returns { reply, module (checked) or null, lines, problems, feature_request, examples: [{ event, facts, expect,
     * notes, actions, problems }] }. Nothing is saved.
     */
    async build(cid, { asked, current = null, userId }) {
      const system = instructions();
      const others = modules.list(cid).filter((m) => m.module.key !== current?.key).map((m) => `- ${m.module.name} (${m.module.key})${m.enabled ? '' : ', switched off'}: ${m.module.summary}`);
      let prompt = [
        others.length ? `<campaign_modules note="The campaign's other modules: don't duplicate them; mention it if the DM's ask overlaps one.">\n${others.join('\n')}\n</campaign_modules>` : '',
        current ? `<module_to_change>\n${JSON.stringify(current)}\n</module_to_change>` : '',
        `<dm_asks>\n${asked}\n</dm_asks>`,
      ].filter(Boolean).join('\n\n');
      let out = await ask({ cid, userId, prompt, system });
      let { module, problems } = parse(out.module_json);
      if (problems.length) {
        prompt += `\n\n<your_last_module>\n${out.module_json}\n</your_last_module>\n<problems note="The app's checker refused it. Fix these and give the whole module again.">\n${problems.map((p) => `- ${p}`).join('\n')}\n</problems>`;
        out = await ask({ cid, userId, prompt, system });
        ({ module, problems } = parse(out.module_json));
      }
      const examples = module && !problems.length ? out.examples.map((ex) => tryExample(cid, module, ex)) : [];
      return {
        reply: out.reply,
        module: problems.length ? null : module,
        lines: module && !problems.length ? describeModule(module) : [],
        problems,
        feature_request: out.feature_request.trim(),
        examples,
      };
    },
  };

  function tryExample(cid, module, ex) {
    let facts = {};
    try {
      facts = JSON.parse(ex.facts_json || '{}');
    } catch {
      return { event: ex.event, facts: null, expect: ex.expect, notes: [], actions: [], problems: ['Its made-up facts weren’t valid JSON.'] };
    }
    if (!EVENTS[ex.event]) return { event: ex.event, facts, expect: ex.expect, notes: [], actions: [], problems: [`No such event: ${ex.event}`] };
    const fake = { id: 'try', module, enabled: true, order: 0, version: 1, created_at: '' };
    try {
      const res = modules.tryWith(cid, fake, ex.event, facts, { button: ex.button || null });
      return { event: ex.event, facts, expect: ex.expect, notes: res.notes.map((n) => n.text), actions: res.actions.map(({ module: _m, name: _n, ...x }) => x), problems: res.problems };
    } catch (err) {
      return { event: ex.event, facts, expect: ex.expect, notes: [], actions: [], problems: [err.message] };
    }
  }
}

/** The AI's module JSON, checked. */
function parse(json) {
  if (!json?.trim()) return { module: null, problems: [] };
  let raw;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    return { module: null, problems: [`Not valid JSON: ${err.message}`] };
  }
  return checkModule(raw);
}
