# Campaign modules (SPEC §6.13)

The DM's house rules and add-ons for one campaign, like Foundry VTT's modules but **written as data**, not code: a module says *when* something happens, *if* what's true, *do* what. The DM installs one from the catalogue, writes or imports one, or (stage 4) describes it to the module builder AI, which writes it. Each campaign has its own; one is switched on and off by the DM, changes are versions the DM can go back to, and nothing in a module can reach past what the engine offers (except a short script, below).

Research and the plan: `/mnt/project-files/research/campaign-modules/campaign-modules-research.md` (Foundry, Roll20 and Owlbear's module systems; why "rules as data" over generated code; which open-source modules could be ported and their licences: **ideas, not code**, since most aren't licensed for copying).

The owner's calls (2026-11-30): the app is for him and people he knows, so security isn't the worry; scripts are allowed (a timeout, not a sandbox). If he shares it, it'll be a GitHub repo people host for their friends.

## Stages

1. **The engine, the store and the hooks** (built 2026-11-30): the format, its checker and the rules engine (`shared/modules.js`), the store (`server/src/modules/store.js`), the hooks in attacks, turns, rests, rolls and hit points, the routes, an 11-module catalogue (`shared/module-catalogue.js`).
2. **The page** (built 2026-11-30): the DM's Modules screen, the players' House rules and their sheet box, live messages, Ask reading the switched-on modules, Pause them all and the host's `MODULES=off`.
3. **More and kept** (built 2026-11-30): 7 more catalogue modules (18), Undo of a module's field changes from the log, what modules said at the table archived (`module-messages.jsonl`) and given to the archivist among the map events. Not built: badges on tokens (a field shown on a creature's token).
4. **The module builder** (built 2026-11-30): the DM describes a module (or a change to one) in words; the AI writes it, the checker checks it (one retry with the problems), its worked examples are tried, and what it couldn't do is noted for the owner.

## A module

```json
{
  "key": "hero_points", "name": "Hero points", "summary": "…",
  "settings": { "long_rest": { "label": "A long rest gives one back", "type": "check", "value": false } },
  "fields": { "hero_points": { "on": "character", "type": "counter", "label": "Hero points", "max": 5, "start": 1, "see": "owner", "player_edits": false } },
  "tables": { "name": { "label": "…", "dice": "1d10", "rows": [{ "range": [1, 3], "text": "… {target.name} …", "then": [{ "add_condition": { "who": "target", "condition": "prone" } }] }] } },
  "buttons": [{ "id": "spend", "label": "Spend a hero point (+1d6)", "who": "player" }],
  "rules": [{ "when": "button.pressed", "button": "spend", "if": { "gt": [{ "var": "creature.fields.hero_points" }, 0] }, "do": [{ "add_field": { "field": "hero_points", "who": "creature", "amount": -1 } }] }]
}
```

`checkModule(x)` cleans a module and lists every problem (`{ module, problems }`); the routes refuse one with problems (400 `{ error, problems }`). Limits: 60 modules a campaign, 30 rules, 12 actions a rule, 20 fields, 10 tables, 12 settings, 8 buttons. `describeModule` says a module in words (the DM's list, the players' view, the catalogue).

- **Events** (`EVENTS`): `attack.before` (before the roll; the only event whose actions change it), `attack.after` (once per target), `creature.down`, `turn.start`, `round.start`, `rest.short`, `rest.long` (once per character), `roll.made` (a roll the party sees, from the tray or the sheet), `button.pressed`.
- **Facts** (`FACTS`): `attacker`, `target`, `creature` (name, kind, side party/enemy, is_pc, hp, hp_max, hp_ratio, bloodied, down, conditions, ac, level, and `fields`: this module's fields on it), `attack` (name, kind, melee, ranged, spell, mode, crit_on, gap, flanking, ally_near), `result` (hit, miss, critical, natural, total, saved, damage, down), `combat` (round, turn), `rest` (kind), `roll` (total, natural, notation, label), `button`, `map` (name, in_combat, round), `settings`, `campaign` (the campaign's fields).
- **Conditions**: `all`, `any`, `not`, `eq`/`ne`/`gt`/`gte`/`lt`/`lte`, `has` (a list has a value), `in`, `var` (a fact is true / not empty), `setting`, `chance` (percent), `script` (true or false from a script).
- **Actions** (`ACTIONS`, with where each is allowed): on `attack.before` only: `advantage`, `disadvantage`, `add_to_hit`, `add_damage` (a rider, doubled on a critical), `crit_on`, `cancel` (the attack is refused with its reason). Anywhere: `message` (to `table`, `dm` or `owner`), `roll`, `roll_table`, `set_field`, `add_field`, `script`. On `attack.after`, `creature.down`, `turn.start`: `add_condition`, `remove_condition`; on `attack.after`, `turn.start`: `change_hp` (damage, or `heal: true`).
- Text fills in `{path}` from the facts (`{target.name}`, `{table.total}`).
- **Fields** live on a `character` (key `u:<user>`), a `creature` (any token: `t:<map>:<token>`; a player character's token uses `u:`), or the `campaign` (`c`). Types: number, counter (0 to `max`), check, text, list (a `set_field` on a list adds to it). `see`: owner (the player and the DM), party, dm. `player_edits`: the player may change their own.
- **Scripts** (owner, 2026-11-30): a `script` action or condition is JavaScript run on the server in `node:vm` with 50 ms to finish (`runScript`), given `facts` and `roll(dice)`, returning actions (an object or a list, checked like a module's) or, for a condition, true/false. A script that throws or runs too long **pauses** its module (the DM sees why).

## The engine

`runModule(mod, event, ctx)` (shared) runs one module's rules for an event in order and returns the actions with their parameters filled in. `modules.emit(cid, event, facts, opts)` (server) runs every enabled, unpaused module (by `order`, then age) and:

- does the generic actions itself: messages (live `module` event: `{ module, text, to }`; to `owner` goes to that character's player and the DM), rolls and table rolls (in the roll log as the person who caused it: `party` for table, `dm` otherwise; a row's `then` runs, three deep at most), fields (saved and sent live as `module-data`);
- returns the rest (`actions`) for the caller, which knows the moment: `routes/attacks.js` (`modulesBefore`: advantage and disadvantage join the roller's own, one of each cancels; to-hit, riders, critical range, cancel; `modulesAfter`: attack.after per target then creature.down, with conditions and hit points through the attack's own `applyHp` and the card's notes), `routes/combat.js` (`turnModules`: round.start and turn.start on Next, notes in the reply), `routes/map-tokens.js` (creature.down when the DM sets hit points to 0 by hand), `routes/rests.js` (rest.short/long per character), `routes/table.js` (roll.made for the party's rolls). `modules/apply.js` does conditions and hit points outside an attack.
- logs each action (`module_log`, the DM's log) and stops a module that does more than 40 actions at one moment (paused).

The facts come from `modules/facts.js` (`tokenFacts`, `characterFacts`, `flanking`: an ally of the attacker within 5 ft of the target, able to act, at least 135° round from the attacker as seen from the target, and the attacker within 5 ft).

## Storage

`modules` (one row each: the module JSON, enabled, order, version, source `{ made_by: dm | ai | catalogue | import, asked, catalogue }`, note, paused, removed) and `module_data` (the same id: `values: { key: { field: value } }`) use the library storage (`library.js`): the whole entry archived on each change in `modules/<id>/changes.jsonl` and `module_data/<id>/changes.jsonl`; restore takes each one's last line. History and revert read the module's archive lines; a revert is a new version. A new module JSON keeps the DM's setting values where the setting still exists. `module_log` is operational (not archived); a field change's entry keeps `change: { key, field, before, after }` for **Undo** (`modules.undo`: refused when the field has changed since, or for anything but a field; an attack's conditions and hit points are undone with the attack). What a module says to the table, or to one player (not the DM), is also appended to the archive's `module-messages.jsonl` (`{ at, module, text, to, user_id }`); `modules.eventsOn(cid, date)` gives them as "[HH:MM] Module: text" lines (a player's own "[seen only by user N]"), which `context.js` `sessionEvents` puts among the map events, in time order, for the archivist. Schema v22.

## Who can do what

- The DM: everything (`/campaigns/:cid/modules…`, docs/api.md). New modules start switched off.
- Players: the enabled modules in words (name, summary, rules in words, their buttons), their own character's fields and any field marked party (`/module-fields`), changing their own field where `player_edits`, pressing a button meant for players (for their own character). Messages to the DM never reach them.

## On the page (stage 2)

- **⚙ → Modules** (the DM; `campaign/modules.js`, a dialog with five views): **Installed** (each module's card: an on/off switch, its version and who made it, why it's paused, its rules in words, Settings, Edit (the JSON, with Check; saving is a new version), Versions (each in words, Go back to this), Export (a `.module.json` file), Remove; **Pause them all** above), **Catalogue** (Install), **Fields and buttons** (a table per module of each character's fields, and the campaign's and creatures' that have values, changed by typing; the module's buttons, pressed for a character picked from a list), **What they did** (the log), **Add or import** (paste or open a file; checked first; the vocabulary listed). What the last change said stays when a live change redraws the dialog.
- **⚙ → House rules** (players): the switched-on modules, each with its summary and rules in words.
- **The sheet's Features tab** has a **House rules** box (`sheet/modules.js`) when a switched-on module keeps a field on characters or has a button for players: the character's fields (typed into only where `player_edits`, else shown, a counter as "1 / 5") and the buttons, with what happened under them. It fills from `/module-fields` and again on `module-data`.
- A module's message arrives live as a toast (`module`, in `campaign/table.js`): the module's name, then the text ("(only you)" on the DM's).
- **Ask** (`qa/agent.js` `houseRules`): the switched-on modules' names and summaries go in Ask's instructions as `<house_rules>`, for everyone (players may know them); `PIPELINE_VERSION` 40.
- **Safe mode:** the DM's **Pause them all** pauses every running module (`POST …/modules/pause-all`), each until switched on again; the host's `MODULES=off` (.env) stops every campaign's modules running (the DM's screen says so; trying one still works).

## The module builder (stage 4)

`modules/builder.js` `createModuleBuilder({ llm, modules })` `build(cid, { asked, current, userId })`: one structured call (`task: 'modules'`, purpose `modules:build`, campaignId passed so the campaign's model and effort apply: admin screen → the campaign's AI) whose instructions are the whole vocabulary (`EVENTS`, `FACTS`, the conditions, `ACTIONS` with where each is allowed, audiences, field types, scripts) and three catalogue modules as examples; the prompt has the campaign's other modules (so it doesn't duplicate one), the module being changed if any, and the DM's words. It answers `{ reply, module_json, feature_request, examples: [{ event, facts_json, button, expect }] }`. The server checks the module; with problems it asks once more, with its module and the problems; then each example runs through `modules.tryWith` (nothing kept or sent). `POST …/modules/build` returns `{ reply, module, lines, problems, feature_request, examples: [{ event, facts, expect, notes, actions, problems }] }`; nothing is saved. A `feature_request` (an event, fact or action the engine lacks) is appended to the campaign archive's `module-requests.jsonl` and listed for the admin (**Module requests** on the admin screen, `GET /admin/module-requests`, every campaign, newest first).

On the page: the DM's **Ask the AI** view (and **Change with the AI** on a module's card) has a box for the words; the result shows the AI's reply, the module in words, each example's "should" and what it did, what's noted for the owner, its JSON, and **Add it** (switched off, `source.made_by: ai` with the words asked) or **Save as a new version**.

The model and effort: `config.llm.tasks.modules` (`MODEL_MODULES`, `EFFORT_MODULES`, default medium), per campaign on the admin screen. Tests use the fake AI only (server and web `modules.test.js`); trying the real AI is a docs/vscode-checks.md line.

## The catalogue

`shared/module-catalogue.js`: flanking (advantage or +2, who can), a critical hit table, fumbles, lingering injuries (the DMG idea; the table is a short summary), hero points, a bloodied call-out, massive damage (system shock), morale, going down is exhausting, sanity (a DM button with a script), a natural 20 cheer; honor (the DMG's Honor score), inspiration (give and use), spell mishaps, deadly monsters (enemies crit on 19 or 18), a round announcer, a concentration reminder, a death save call-out. Each has `inspired_by`. The tests check every one passes the checker.
