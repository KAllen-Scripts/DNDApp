# DNDApp — Handoff

Where the project stands, what to do next, open questions, decisions and lessons. [SPEC.md](SPEC.md) is the design (its core; each feature's detail is in [docs/spec/](docs/spec/)). [README.md](README.md) is the short overview; setup and hosting are in [docs/hosting.md](docs/hosting.md), the API in [docs/api.md](docs/api.md), tests in [docs/testing.md](docs/testing.md), each feature for its users in [docs/features.md](docs/features.md). Checks only the owner's machine can do are in [docs/vscode-checks.md](docs/vscode-checks.md).

**The full history** (every change-log entry from 2026-10-03 to 2026-10-30, and this file as it was) is in [docs/archive/](docs/archive/README.md). Don't read it by default; search it (`grep`) when you need why something was done, or what was tried before.

**Keep this file current and short.** For each piece of work: a dated change-log entry at the top of "Change log" (a few lines: what changed, where, tests; the detail belongs in SPEC or docs/spec), update "Current state" (rewrite, don't append) and prune "Next steps". When the change log passes about 20 entries, move the oldest into the archive (`docs/archive/changelog.md`).

**Who's who:** Kenny is the project owner and hosts the server on his machine (his Claude subscription powers the AI). He is **not** the DM; the DM is someone else in the group and can do what's built. "Owner's call" means Kenny decided.

**Working with the owner:**
- **SPEC.md and HANDOFF.md must stay current** ("EXTREMELY important", 2026-10-08). Every PR updates both to match what it changes: SPEC's design (the core or the docs/spec file), repo layout (§3.1), tables (§4.2), archive tree (§4.3), `PIPELINE_VERSION` and privacy rules; here, the change log, Current state and Next steps.
- **Merge PRs yourself once the tests pass** (2026-10-13: "Just merge stuff. If it's broken we will fix it."). Don't ask whether to carry on; staged work goes straight on to the next stage.
- **Watch the token cost.** He's on a Claude plan with 5-hour and weekly limits and has hit them. Unit tests over manual testing; during staged work run the regression tests and `npm test` once at the end of each stage (AGENTS.md). Read big files in parts (AGENTS.md "Reading code").
- **Explain in plain words** and lead with the answer; he decides features, Claude picks reasonable defaults and says which.
- Don't prune Look's themes or layouts until he says.
- Book PDFs live in his `DND books` folder next to the repo, never in the repo ([docs/notes/books-worked-through.md](docs/notes/books-worked-through.md), [docs/notes/5e-book-checklist.md](docs/notes/5e-book-checklist.md)).

---

## Current state (2026-12-30)

**Being built: the 3D first-person map** ([docs/spec/map-3d.md](docs/spec/map-3d.md): the design and its stages). Stages 0 to 2 are in: a **3D** button on the map opens a first-person view with the player's own fog and the 2D map as the minimap; players walk their token about with keys and mouse (furniture, crates and fences are solid; Space jumps, by Strength, and climbs), the DM flies. The DM picks each map's sky and surroundings. **Desktop only for now** (Kenny, 2026-12-31). Creatures are picture cards behind a small framework that 3D character models will plug into.

**What's built:** SPEC §6.1 is the list and docs/spec/ has each design. In short: transcript upload (or recording from Discord) → attendance → the archivist (an AI that owns the knowledge base) → per-player Q&A with privacy; notes; character sheets (several characters, Inventory, class/subclass/race features, Wild Shape, companions, item actions, level up, Review sheet); server-rolled 3D dice; maps (fog, walls, line of sight, heights, lights, combat, attacks and spells from the map, the world and travel, the map creator with realistic CC0 art); the DM's Bestiary, items and merchants; handouts, rests, campaign settings; the DM's wiki as its own space (stages 0 to 11), with a filtered Wiki tab for players; the phone layout; example data (`DATA_SET=example`).

**Sheet gaps** (2026-12-01, "Sheet gaps 1–10" in the change log, PRs #189–#227): spell counts against the class limit, rituals without a slot, spell scrolls, costly components, tools and languages, History and Restore, darts/rays/beams rolled one by one, level up picks (multiclass skills, expertise, choices), invocations/manoeuvres/Metamagic and subclass picks, and durations that run out on the campaign clock.

**Most recent work** (2026-10-28 to 2026-11-16, see the change log): the character sheet redesigned (one layout with a header and tabs, Play/Edit, conditions, a Spend list; a step-by-step builder where everything can be undone); a code review and tidy-up (dead code out, big files split, one list of shared modules); docs compacted and split; pick who to log in as on the example data; code in feature folders; Discord recording; the DM's own effects and NPC spells; spells that aren't attacks; casting from the sheet spends slots; the Bestiary; Items and Merchants moved into the wiki; level up; a shorter sheet; Ask's faster model (`MODEL_QA_FAST`).

**Numbers** (2026-11-16; schema since 2026-11-30): schema **v22**, `PIPELINE_VERSION` **43**. Tests are offline and free (fake AI; the page in jsdom against a real test server). **1,238 tests** (server 477, shared 319, web 442; all pass 2026-12-31, after jumping and climbing). There's no CI: `npm test` is the check, `npm run test:regressions` the quick one.

**Live:** https://thepartyledger.fyi when the server runs on the owner's PC (Cloudflare Tunnel `thepartyledger` → `127.0.0.1:4400`, `cloudflared` as a Windows service, https forced). Merged PRs aren't live until his checkout is pulled and restarted (`npm run restart`); the permission check in a Remote Control session blocks that unless he says so in words. On 2026-10-28 `.env` had `DATA_SET=example` (the live server ran on the example data); take it out to go back to the real data. `API_key` in the repo root holds the Cloudflare token (git-ignored; never print or commit it). The in-app guide is ⚙ → About the app (`page/about-guide.js`; every feature PR updates it).

**Installs:** the owner's PC (the server; `data/` holds the admin login "admin" and Kenny's player account; the database upgrades itself on start). His laptop (Node 24.19, `data/` with only the admin login). His Remote Control folder is `D:\Code` (checkout `D:\Code\DNDApp`). His Galaxy A20e in Termux was the host from 2026-11-08 and no longer turns on (2026-12-30), so the PC hosts again ([docs/hosting.md](docs/hosting.md), 2026-11-08 change log): checkout `~/DNDApp` on the `claude/phone-host` branch until PR #154 is merged, the real data active since 2026-11-08 (`data-example/` beside it), start and stop with `bash scripts/termux/start.sh` / `stop.sh` (`~/dndapp-start.sh` runs it). The PC's `data/` is a copy from 2026-11-05.

**Not yet tried for real:** a real transcript (the parser is built to an assumed format); the real AI on the map creator's draft, handout pictures, real maps (reading, walls, heights, stat blocks), Find online, picture descriptions, sheets and map events reaching the archivist, the book tools with every book, the wiki's AI, Review sheet, Ask's timings; Discord on a real call; most page features on a real phone or GPU (only jsdom and headless Chromium). Each has a line in [docs/vscode-checks.md](docs/vscode-checks.md).

**Verified for real:** the Claude Code provider (structured output, agents with tools, streaming); the archivist on two short sample sessions (notes, a whisper, an absence); per-player Q&A privacy with real answers over HTTP/SSE with citations; the local embedding model; DB migrations v1→v4 on real databases; logins, admin screen and page serving; the sheet's spell lookup (SRD, PHB scan, AI) and a PDF sheet upload through Claude Code; 3D dice in headless Chromium; maps in headless Chromium with a fake AI; book lookups on the owner's PHB 2014 and DMG 2024 scans. Not verified: the Anthropic API provider against the real API; a 3–4 hour transcript; the archivist over dozens of sessions; Q&A latency at real size; rebuild and corrections with the real AI; several people at once.

## Next steps

0. **3D map** (docs/spec/map-3d.md): Stage 3, models for the things on the map (furniture is plain blocks today). Start from [docs/notes/3d-map/README.md](docs/notes/3d-map/README.md) (the pick-up guide, the full research and the prototypes). Kenny tried walking on 2026-12-31 and it works; his notes are done (change log).
0. **Jumping, later** (Kenny, 2026-12-31: basics first): Rabbit Hop and the satyr's leap as their own abilities to use in 3D, long jumps over gaps, the Jump spell, Step of the Wind and the boots, a centaur's dearer climbing. Numbers and pages: docs/notes/jumping-and-climbing.md.
0. **The books against the app:** `/check-books all` (or an area, e.g. `/check-books combat`) when Kenny wants to spend the tokens.
0. **3D character models, with an optional local AI to make them** (Kenny, 2026-12-30: "We will plot out the details later, but ensure there is a framework for that"): plan it with him; what's ready and what to decide is in docs/spec/map-3d.md, "Figures".

0. **Campaign modules** (2026-11-30, stages 1 to 8 built; docs/spec/modules.md): Kenny to try them after a restart (docs/vscode-checks.md: the catalogue in play, the module builder with the real AI, badges, a page-changing module, ask_ai). Not heard yet: followers trailing a dragged leader, a companion's checks; the admin's Module requests will say what DMs want next.
1. **Maps (DM tools) from the gaps list** (2026-12-01, all six built, PRs #193 to #220 and loot piles): View as a player, Undo, the encounter builder, one-way walls / hidden from some / sheer edges, weather and water, loot piles. Kenny to try them after a restart; weather's look on his phone is in docs/vscode-checks.md. No redo for Undo yet.
1. **The map's look** (2026-11-28): Kenny to try it on his phone (docs/vscode-checks.md): blend modes and blurred canvases are the risk there; Plain in the Look dialog turns them off. Not built from the research: a lit-area falloff past walls (light bleeding round corners), weather, animated water.
2. **Sheet redesign follow-ups** (2026-11-16): the old point-buy toggle and background notice still sit on the sheet beside the builder's versions; under 2024 rules the builder's spell lists add the 2024 PHB's spells from Claude's knowledge (check which classes get them against the PDF on Kenny's PC). Kenny to try the new sheet and builder on his phone (docs/vscode-checks.md).
3. **The owner tries what's built** ([docs/vscode-checks.md](docs/vscode-checks.md)), most urgently: Discord recording (make the bot, paste its key on the campaign's Sessions tab, then pick the speech-to-text engine by speed on his card: `local` on CPU is likely hours for a 4-hour session, `whisper-cpp`'s NVIDIA build minutes; watch for gaps when someone joins or leaves, discord.js issue #11441); feeding the example transcripts in (`example/transcripts/README.md`, `example/ask-checks.md`); Ask's timings with the faster model (send the `Ask answered` log lines; tune `qa/route.js` from the log's `why`); the wiki's AI on his campaign (tune `src/wiki/ai.js`, bump `PIPELINE_VERSION`); thorough archiving with the real AI (raise `ARCHIVIST_MAX_TOOL_CALLS` if a run hits 500; a rebuild re-archives past sessions).
4. **Waiting on his calls** (defaults in place): map attacks on by default with damage applied straight away; item charges never recharging by themselves (a Recharge at dawn button could follow); should a summon's "until" also run out on the clock; Sonnet's answers good enough (`MODEL_QA_FAST=off` undoes it). Also "Open questions" below.
5. **Not built yet, if wanted** (by feature; designs in docs/spec/):
   - *Recording:* transcribing during the session; playing a line's audio.
   - *Sheet:* the effects of Metamagic and most invocations (they're picks with text now), rows that refill on initiative; feats outside `shared/src/feats.js` (War Caster, Sentinel… are the player's to apply); Luck and Elven Accuracy on Wild Shape forms' attacks; the AI sheet review checks 2014 numbers (its prompt: bump `PIPELINE_VERSION`); re-checking the 2024 PHB subclass rows against the PDF; subclasses and other books' races in the creation help; backgrounds from books not in the folder; Wild Shape's hours and the 2024 form swap; companions ending when their time runs out, Wild Companion spending the use, drag from sheet to map; homebrew weapon names in attacks; pictures for players' own inventory lines and looked-up items; magic item effects beyond the listed ones; Q&A reading the asker's own sheet; the DM seeing or switching a player's other characters.

   - *Sheet:* Battle Master manoeuvre choices, Metamagic and Invocation choices, rows that refill on initiative; feats outside `shared/src/feats.js` (War Caster, Sentinel… are the player's to apply); Luck and Elven Accuracy on Wild Shape forms' attacks; the AI sheet review checks 2014 numbers (its prompt: bump `PIPELINE_VERSION`); re-checking the 2024 PHB subclass rows against the PDF; subclasses and other books' races in the creation help; backgrounds from books not in the folder; Wild Shape's hours and the 2024 form swap; companions ending when their time runs out, Wild Companion spending the use, drag from sheet to map; homebrew weapon names in attacks; pictures for players' own inventory lines and looked-up items; magic item effects beyond the listed ones; Q&A reading the asker's own sheet; the DM seeing or switching a player's other characters.
   - *Maps:* cover hints, a Height box on creatures, the measure tool counting height, "last seen" markers, heights in the explored-places memory; bridges in the creator and too-tall creatures under bridges; one editor for imported pictures too (the creator only edits maps it made); snapping AI walls to dark lines (option 4 in `docs/notes/ai-walls-options.md`); party-shared sight; dim light looking different.

   - *Sheet:* the effects of Metamagic, most invocations and the subclass picks (Pact Boon, Totem animals, infusions: picks with text now; infused items aren't tracked), rows that refill on initiative; feats outside `shared/src/feats.js` (War Caster, Sentinel… are the player's to apply); Luck and Elven Accuracy on Wild Shape forms' attacks; the AI sheet review checks 2014 numbers (its prompt: bump `PIPELINE_VERSION`); re-checking the 2024 PHB subclass rows against the PDF; subclasses and other books' races in the creation help; backgrounds from books not in the folder; Wild Shape's hours and the 2024 form swap; companions ending when their time runs out, Wild Companion spending the use, drag from sheet to map; homebrew weapon names in attacks; pictures for players' own inventory lines and looked-up items; magic item effects beyond the listed ones; Q&A reading the asker's own sheet; the DM seeing or switching a player's other characters.
   - *Map combat:* follow-ups from the gaps list's map combat items (2026-12-02, each in docs/spec/map-combat.md or maps.md "Not yet"): Sentinel, Polearm Master and Mobile with opportunity attacks; a controlled mount's limits and being knocked off; dim light looking different (open question 8). Also mythic actions, a Multiattack split between targets, cover from heights; Bless's d4 and Shield's AC by themselves (timed effects like Dodge, Shield, Vex and Sap are timed but don't change rolls yet), auras following the caster, rolling on entering an area, a map effect's duration outside a fight (the sheet's own concentration and long spells run out on the clock now); saved custom effects, counting an NPC's slots and uses a day. New on-hit damage goes in `shared/src/attack-riders.js`; feats and features in `feats.js` / `subclass-traits.js`, numbers in `weaponExtras` (attack-extras.js) or `computeSheet`.
   - *Map combat:* mythic actions, a Multiattack split between targets, cover from heights; rolling an aura by itself on entering or at turn start (now a Roll for them button), speed buffs (Haste, Slow) in movement, resistance buffs, a map effect's duration outside a fight (the sheet's own concentration and long spells run out on the clock now); saved custom effects, counting an NPC's slots and uses a day. New on-hit damage goes in `shared/src/attack-riders.js`; feats and features in `feats.js` / `subclass-traits.js`, numbers in `weaponExtras` (attack-extras.js) or `computeSheet`.
   - *Maps:* raised edges blocking moves except at stairs, cover hints, a Height box on creatures, the measure tool counting height, "last seen" markers, hiding from some players, one-way walls, heights in the explored-places memory; bridges in the creator and too-tall creatures under bridges; one editor for imported pictures too (the creator only edits maps it made); snapping AI walls to dark lines (option 4 in `docs/notes/ai-walls-options.md`); party-shared sight; dim light looking different.
   - *Map creator and art:* sails on generated ships; a premade creature and asset library; asset packs from a folder on the host (part 2 of `docs/notes/picture-assets-research.md`), per-asset heights, a hex grid; ~300 props still drawn in code, trees, the grandfather clock (art picks in `scripts/art/picks.js`, rebuild with `node scripts/art/build.js <downloads> <renders>`, downloads in `D:\Code\map-assets`). Known limit: a small map grown to 60 squares keeps its px a square (8400 px pictures).
   - *The world:* weather, getting lost, a mount's gallop, wagons' cargo, food and water, layers, AI help.
   - *Wiki:* as of an in-game day (needs the clock's history), the old map picture in the past, pictures in players' lore; a players' bestiary.
   - *Pop-out windows:* windows other than the sheet's telling each other about changes.
   - *Later, planned:* a creature library from the books; the rest of the DM screen (on hold).
6. **Books folder (owner):** rename `Players Handbook 5th Edition DD.pdf` to `Player's Handbook (2014).pdf`. The 2014 DMG is an EPUB, which isn't read.
7. **Hosting:** a short player guide; whether the server should start with Windows; whether Claude Code's WebFetch (Find online) can reach home-network addresses; Cloudflare's Browser Cache TTL to "Respect Existing Headers" (it keeps old .js for 4 hours).
8. **Install workaround (owner's call):** keep typing `npm install --ignore-scripts`, or add `ignore-scripts=true` to a project `.npmrc`.

When you change the web page, add or update a test in `packages/web/test/` (docs/testing.md). Not covered by page tests: the dice effects' visuals (`dice/effects.js`) and some of the Sessions tab's polling paths.

## Open questions for the owner

Every question still waiting on Kenny, in one place (SPEC §9 points here). When one is answered, move the answer to "Decisions" (and SPEC) and take it off.

1. **Picture assets for the map creator:** part 2 (asset packs read from a folder on his PC)? Part 1 became the realistic CC0 art. ([docs/notes/picture-assets-research.md](docs/notes/picture-assets-research.md))
2. **Private notes and the DM** (for sessions built from notes): should a note marked private be hidden from the DM too? Recommended yes. Asked 2026-10-07, never answered.
3. Should the DM see knowledge the archivist built from players' private notes and sheets through Ask? (Today yes: the archivist puts the DM in `known_by`.)
4. Should Ask read the asker's own character sheet ("what's my AC?")?
5. Should the DM see more of players' sheets than equipped gear, AC, weight, attunements, class feature uses and map hit points?
6. Should dice rolls go into the archive for the archivist? Claude's defaults from PR #13, never confirmed: rolls go to the whole party unless the roller picks otherwise; rolls aren't archived or sent to the archivist.
7. **The sheet and 2024 rules:** what else a 2024 sheet changes, and what happens to saved sheets when a campaign's edition changes.
8. **Maps:** party-shared sight, and light that dims (bright and dim look the same to players).
9. **Look:** which themes, layouts and options to keep once the players have used them.
10. **DM screen** (on hold; [docs/notes/dm-screen-ideas.md](docs/notes/dm-screen-ideas.md)): table screen, campaign desk, or both? DM rolls secret by default? Would the DM try an early version?
11. Is an explicit "session started" button needed, instead of matching notes to sessions by date (6am rollover)?
12. What exact format does the recorder produce, and are speakers labelled reliably per Discord user?
13. How well does the archivist hold up over dozens of sessions (record sprawl, pinned budget, consistency)? A late-uploaded earlier session is seen after later ones until a rebuild; acceptable?
14. Is Ask fast enough now ([docs/notes/ask-speed.md](docs/notes/ask-speed.md))?
15. Hosting: start the server with Windows too?
16. Should the archivist read the table chat (whispers known only by their sender, reader and the DM)? Today it doesn't, like dice rolls.

## Getting running on a new machine

1. Install **Node.js 22+** (developed on 24) and **Claude Code**, logged in with the host's Claude account (the server uses that login by default).
2. `git clone https://github.com/KAllen-Scripts/DNDApp.git`, then in the repo root: `npm install --ignore-scripts`, then `npm rebuild onnxruntime-node protobufjs`.
   - **Don't use a plain `npm install`** on a machine without Python and the C++ build tools (most Windows machines): it fails on `better-sqlite3` with `gyp ERR! find Python`. `better-sqlite3` ships prebuilt binaries and opts out of compiling with `gypfile: false`, but npm 11 loses that opt-out when the lockfile says `hasInstallScript: true` (arborist reloads the scripts but keeps the lockfile's package data), so it runs `node-gyp rebuild` anyway. The only other install scripts are `onnxruntime-node` (extra binaries on Linux only) and `protobufjs` (a version check).
   - Adding a package later: `npm install <pkg> --ignore-scripts`. Never `npm rebuild better-sqlite3`. npm 11's "not yet covered by allowScripts" warning is harmless.
   - In a cloud container also set `ONNXRUNTIME_NODE_INSTALL_CUDA=skip`.
   - Check: `npm test`, then `npm start`.
3. **Data is not in git** (`data/` is ignored). To move a live setup, copy `data/archive/` (the source of truth): the server restores accounts (passwords keep working; everyone logs in again), campaigns, notes and the rest on start-up; then run a rebuild for the knowledge base. Copy `data/dndapp.sqlite` too to skip the rebuild.
4. First-time setup: `npm run admin -- init "Admin" "password"`, then `npm start`, open `http://127.0.0.1:4400`, log in as admin, create the campaign and accounts, set who's the DM. Database upgrades are automatic (`db/index.js`); accounts from before logins need `npm run admin -- set-password "<name>" "<password>"` (also the way to recover the admin password).
5. Optional `.env` (copy `.env.example`): provider, models and effort, limits, `DATA_SET`, `DISCORD_BOT_TOKEN` (optional: each campaign's DM can give their own bot key on the Sessions tab).

Dev environment: Windows 11, VS Code with the Claude Code extension, Git Bash and PowerShell. Git identity "Kenny Allen".

## Decisions (and why)

| Decision | Why |
|---|---|
| All JavaScript; npm packages welcome | Owner's requirement. One exception: the 3D map's module is WebAssembly (2026-12-30: "We will go with a web assembly module to build this"), in Rust, its built file committed. |
| Clients are display-only; the host does all work | Owner's requirement. One exception: players' pages work out their map fog from the walls (2026-10-14: "high effort cheating just isn't that huge of a concern. It's just a game for mates"); the server still filters tokens. |
| Archive everything, everything else rebuildable | So the whole approach can be scrapped and regenerated. |
| Knowledge base + retrieval, not whole-history prompts; Q&A as a tool-using agent | 200 sessions won't fit any context window; the agent goes from records down to exact transcript lines only when needed. |
| SQLite + FTS5 + in-memory vectors; local embeddings (transformers.js) | One file, no native extension, free and offline; brute force is milliseconds at this scale. |
| Cloudflare Tunnel + cheap domain | No static IP or port forwarding, home IP hidden, players install nothing. Tailscale/SSH/port forwarding rejected (SPEC §3.4). |
| AI via Claude Code on the host's subscription (default); Opus for every task | Owner's call: a personal project for friends. API kept as a switch (`LLM_PROVIDER=api`); per-task model and effort are config. |
| **Don't change the Q&A model** without asking | Owner's call. Speed comes from fewer turns; 2026-10-28 he asked for `MODEL_QA_FAST` where the records already have the answer, `MODEL_QA` unchanged. |
| Processing speed doesn't matter | Owner's call. |
| Evidence derived from citations, not a tool; no warm Claude Code pool | Saves a model turn per question; a warm process saves only ~0.6 s. |
| **AI owns the knowledge base** (the archivist); no human-readable session notes | Owner's call: the database is for the AI; a player can ask for a recap. |
| Player notes private to their author (even the DM can't list them); notes link to transcripts by **date** (6am rollover) | Owner's call; the DM uploads transcripts with the date played. |
| The archivist decides who knows what; the server enforces it | Attendance from the speaker map + notes; `known_by` per record; tools filter. |
| Corrections in plain words, applied by the archivist, which asks the DM about conflicts | Owner's call. |
| Accounts archived (password hashes); logins not | Accounts and note ownership survive losing the database; logins are throwaway. |
| **Web page instead of Electron**, served by the server | Owner's call: Electron is overkill. Same origin, no CORS, relative URLs. |
| **Name + password logins set by the admin**; the admin login is management only (the admin plays through a separate account) | The AI tracks who knows what per account. No self sign-up. The admin login still passes DM checks in the API. |
| Deleting a campaign never deletes archive files; accounts with history can only be blocked | AGENTS.md: never touch `data/archive/` (a `deleted.json` marker stops restore); the archive refers to accounts by id. |
| Campaign and account names unique and space-cleaned | Pages collapse repeated spaces, so stored names must match what people see. |
| Forced password change enforced by the server | So the API can't skip it. |
| One `PUBLIC_URL` setting | Owner's call: one place to change the address. |
| **No database of the D&D books** | Owner's call (2026-10-06): plain PDFs in `DND books`, read into memory at start-up. |
| Q&A searches the books with terms the AI chooses (keyword, not embeddings); every full-way rules question checks the books | Owner's idea: players are vague, so the AI turns the question into the book's words. ~7 ms a search. The model's memory mixes 2014 and 2024 rules ("this really needs to work well"). |
| Spell sources: SRD, then the books, then the AI's memory | SRD exact and free; the AI a labelled last resort. |
| Character sheet: anything the player types into an automatic box is kept | Owner: "MUST be respected and preserved". ↺ or clearing the box goes back to automatic. |
| Sheet rules run in the page as well as the server (`shared/src/sheet.js`) | Automatic values update while typing; the server normalises what's saved. |
| Sheets private to their player, except what the DM needs at the table | The owner (2026-10-10): the DM sees equipped gear, AC, weight, attunements, merchant sales; hit points on map tokens. |
| Sheet saves carry a version; stale saves get 409 | A phone and a laptop can't silently overwrite each other. |
| **Maps imported by the DM or made in the creator, never premade; tokens placed by hand** | Owner's call (2026-10-07). |
| Map grids measured from the pixels, not the AI | The AI's square counts are approximate. |
| Players never see the AI's map description | It might describe something unrevealed. |
| **The server decides dice rolls; 3D dice land on them**; two rollers, Deluxe (default) and Classic | Owner's calls (2026-10-07, 2026-10-08). Fair, and can't be faked from the page. |
| **The DM has no character sheet** | Owner's call (2026-10-08); refused by the server, skipped by the archivist. |
| **Rests follow the campaign's edition; the DM calls long rests, players spend their own hit dice** | Claude's defaults on the owner's ask (2026-10-09); hit dice per die size. |
| **The DM's long rest doesn't recharge item charges** | Owner (2026-10-10): "A long rest might not always happen at night." Players press Recharge. |
| **Buying from a merchant pays from the sheet and fills its inventory** | Owner: players buy "without having to go through the DM"; one sheet save, so the archivist sees it. |
| **A rules edition per campaign** | Owner (2026-10-09/10). "Not chosen" keeps the old guess (`REST_RULES`, else the books' PHB, else 2014). The sheet's numbers follow it since 2026-10-22. |
| **A player character's token uses the sheet's hit points** | Owner (2026-10-10): "Link them". Each change is a sheet save with a reason. |
| Several characters per player: switching is the player's alone; the DM sees only the active one | Claude's call (2026-10-21), keeps inactive sheets private. |

## Parked, ruled out and on hold

Don't pursue these unless the owner raises them again.

| Idea | Status | Why, and what's known |
|---|---|---|
| **3D renders of imported maps** | Parked (2026-10-07) | Best option was an in-house tilted Three.js view (optionally Depth Anything V2 Small for relief). Generative services (Meshy, Tripo, World Labs) lose the grid; Dungeon Alchemist needs tracing; D&D Beyond Sigil shut down. Never add a paid 3D service without asking. |
| **Rewrite in C, C++ or C#** | Advised against (2026-10-08) | The page must stay JS; the server mostly waits on the AI. |
| **DM screen** (party panel, monster cards, encounter builder, prep brief…) | On hold (2026-10-07) | 16 ideas in [docs/notes/dm-screen-ideas.md](docs/notes/dm-screen-ideas.md); several built since in other forms. |
| **Ambient sound and weather on maps** | Left out (2026-10-08) | Item 8 of [docs/notes/vtt-feature-gaps.md](docs/notes/vtt-feature-gaps.md). Audio would have to be served by the server (CSP). |
| **Premade or stock maps; AI-placed pins** | Ruled out (2026-10-07) | |
| **Sessions from notes: "End session" button, attendance ticking, offline note caching** | Ruled out (2026-10-07) | His simpler design: [docs/notes/notes-only-sessions.md](docs/notes/notes-only-sessions.md). |
| **AI-generated pictures** | Not worth it (2026-10-13) | Would need another paid service. |
| **Quick, Lite, Flat and None dice rollers** | Removed (2026-10-08) | Only Deluxe and Classic kept. |
| **Bundling commercial asset packs in the repo** | Ruled out (licences) | Forgotten Adventures, 2-Minute Tabletop and Dungeondraft packs allow personal use only: read them from a folder on the host instead. |

## Gotchas and lessons

- **Players' fog drawn in the page failed on the owner's phone (2026-10-14), cause never found.** PR #45 (SVG mask) and #46 (canvas) both showed his phone no fog; the data was right (checked point for point) and stale files were ruled out, so it was the browser's drawing. Rolled back to server-drawn fog with faster sight maths (PR #47), then page-drawn fog put back for a retest with cleared browser data (PR #54); result not reported (docs/vscode-checks.md). jsdom stubs the canvas and headless Chromium drew both fine, so a passing suite says nothing about whether fog is visible. Next time get the device, browser and a console screenshot first, check on a real phone before merging, and keep a fallback (the server-drawn picture shows fog even if the overlay draws nothing).
- **Shared modules must stay in one flat folder** (`packages/shared/src`): the page loads them from `/shared/<file>`, so their imports of each other only work at that address. Moving them passes the jsdom tests (which resolve from disk) but breaks the real page.
- **Tests under load:** the default Deluxe dice load Three.js and then fail in jsdom, redrawing the dice settings after a page closed ("document is not defined"); `test/page.js` waits for `rollersLoaded()`. Wiki proposals needed a fixed order. Run a flaky test 16–32 times, 8–16 at once, before calling it fixed.
- **Windows:** sharp kept up to 20 pictures it read by path open, so Windows couldn't delete them (tests failed with EPERM); `images.js` sets `sharp.cache({ files: 0 })`. Archived transcripts are read-only (`chmod 0o444`); tests clean up with `fs.rmSync(..., { force: true })`. The Claude desktop app runs sessions in a job object, so a detached `node` child dies when the app closes or updates; `npm run restart` creates the server through WMI. Stopping `npm start` from a background task leaves `node` holding port 4400.
- **The page reloaded itself forever after a restart** (2026-10-28): cached pictures carried an old `X-Page-Version`; only `api()` and the live streams check it now. Cloudflare's Browser Cache TTL can keep an old .js for 4 hours.
- **Passwords given on the admin command line** end up in shell history.
- **A 502 (bad gateway) that comes and goes means two machines carry the tunnel** (2026-12-31) and one has no server: Cloudflare shares requests between them. Compare public requests with `cloudflared_tunnel_total_requests` at 127.0.0.1:20241/metrics; the account's tunnel connections list shows each machine's system and since when. Stop `cloudflared` on the other one and set it to Manual.
- **Cloudflare "Error 1033" on thepartyledger.fyi means the tunnel is down, not the server** (2026-11-27): the `cloudflared` Windows service was stopped and set to Manual (left over from phone hosting), so the site was dead while `npm run restart` reported success. `npm run restart`/`server:start` now warn when the service isn't running and set to Automatic. The fix needs an admin PowerShell (`Set-Service cloudflared -StartupType Automatic; Start-Service cloudflared`); Claude sessions aren't allowed to change services, so ask Kenny.
- **Behind Cloudflare Tunnel the socket is always 127.0.0.1**; `TRUST_PROXY=loopback` believes `X-Forwarded-For`, so the login lockout sees real addresses.
- **Cloudflare API from scripts:** the token in `API_key` is account-owned: verify with `/accounts/<id>/tokens/verify`. Read the file in the script, never print it. A new zone's certificate takes minutes. Windows caches "domain doesn't exist" (`ipconfig /flushdns`).
- Unknown URLs return 401 (the login check runs before routing), not 404.
- **Web pages collapse repeated spaces**, so names shown can differ from what's stored unless cleaned (`cleanName`).
- **Privacy depends on the speaker map's `user_id` links.** Without them everyone is assumed present. The `dm` role can see note-derived knowledge (the archivist puts the DM in `known_by`).
- Q&A once cited a session 2 event as `[S1 …]`: citations are model-written, so evidence can show the wrong lines.
- **Claude Opus 5.5:** thinking can't be disabled, and forced `tool_choice` (`any`/`tool`) returns 400; the API provider uses `tool_choice: {type: 'none'}` plus a "research limit reached" message to force a final answer.
- **Structured output schemas** come from zod via `z.toJSONSchema()` (strip `$schema`). Keep all fields required; use `.nullable()` instead of optional.
- `llm.structured()`: sheets, maps, creatures, pictures, the wiki; `llm.research()`: Find online and a sheet review's web lookups; `llm.agent()`: the archivist, Q&A and the sheet review.
- **ESLint `no-undef` misses browser and Node globals:** when moving code, `crypto` and `status` (`window.status`) don't show as undefined but are the wrong thing. Import them by hand.
- **Book spell headings are OCR'd:** suggestions can be misspelled for non-SRD spells; Fireball's level line in the PHB scan is garbled, hence the loose level-line pattern in `books.js`.
- **Claude Code provider:** `result.usage` covers the main loop only; `total_cost_usd` is an estimate. Each call spawns a Claude Code process (~0.65 s with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`).
- **Testing:** `test/helpers.js` `setup()` (admin "Kenny", also the campaign's DM; players Sam/Thorin and Alex/Lyra, all logged in, a speaker map; `PASSWORD` for all), `createFakeLLM` (archivist runs drive the real tools via `defaultArchivist`; Q&A follows a script), `createFakeAnthropic`, `fakeEmbedder`. Jobs run async: `jobs.idle()` before asserting, `jobs.stop()` before closing the DB. Every page test fails if "null", "undefined" or "NaN" shows (`shownMissing`).
- **Shell editing:** long heredocs sometimes fail with "unexpected EOF", and multi-line `node -e` replacements with backticks and regexes broke several times; write a script file or edit files directly.
- **`npm install` without NuGet access** (a sandbox): `onnxruntime-node`'s install script fails; `--ignore-scripts` then `npm rebuild protobufjs` works. Older npm rewrites `package-lock.json` (drops `libc`); don't commit that.
- **Node version:** Node 16 fails at `npm start` with `Cannot find package 'fastify'`; the dependencies need 22+. After installing Node, restart VS Code. `winget install OpenJS.NodeJS.LTS` works.
- The owner's $100 usage credit (2026-10-08): the plan's 5-hour allowance is used first; credits only start at the limit, and only if switched on in claude.ai Settings > Usage.

## Change log

Newest first. Older entries: [docs/archive/changelog.md](docs/archive/changelog.md).

### 2026-12-31: Jumping and climbing, by the books
- Kenny: "Let's build the basics for now… use the rules as intended from the books." Everyone's jump comes from Strength (3D uses it, the sheet's Speed says it); barrels, crates, bars and fences are climbed over on both maps instead of blocking; climbing costs 2 ft a foot (1 with a climbing speed). The DM clicks an obstacle with the Obstacle tool to say it can't be climbed; windows never are. Saved maps get their things' heights when the server starts. docs/spec/maps.md, map-3d.md; `flight.js`, `map-height.js`.
- Fixed: climbing was half price, and a player's climbing speed only counted in Wild Shape (docs/regressions.md).
- **Tell the DM:** obstacles they drew as cliff edges or roofs can now be climbed until they mark them.

### 2026-12-31: Checking the rulebooks; running in 3D
- **`/check-books`** (Kenny: "read through all the books we have for any updates to the rules, in case new books are added"): a Claude Code skill that finds new books, reads them one at a time with the `book-reader` worker, and puts what's missing or wrong into the app. `scripts/books.js` + `docs/notes/books-ledger.json` keep what's been read. So far the 14 books were only read for classes, races and backgrounds (some feats): the combat, movement, exploration, item, spell and optional rules haven't been compared with the app. No book has been read with it yet.
- Fixed: in 3D, Shift pressed while walking took seconds to run (docs/regressions.md).
- Tests: server books-ledger; web map-3d-view.

### 2026-12-31: 3D map: skies, solid furniture, looking round the right way
- From Kenny trying it on the Brined Eel. **Sky and surroundings** per map (Map settings → In 3D, or the creator's Look tab), Automatic by default; a ceiling now covers only rooms when there's a sky (`shared/map-sky.js`, `map/3d/sky.js`). **Furniture is solid** with jumping, climbing and standing on it, on the page only (`solidsOf` in shared/map-walk.js, `walk.rise`). Dragging no longer looks the wrong way.
- What blocks tokens in 2D (barrels, the bar) still can't be climbed: the server refuses the move. Changing that is a rule for both maps; Kenny's call.
- His 3D button was missing because his browser had old scripts (Cloudflare keeps .js for 4 hours, Next steps "Hosting"); clearing the browser's data fixed it. A lasting fix (a new address per version for every script) was offered, not answered yet.
- Tests: shared map-sky; web map-3d-walk, map-3d-view, map-flying, creator-tools; server map-scene. Looked at in Chrome: every sky, the tavern inside and out, on and off a table.

### 2026-12-31: 3D map, Stage 2: walking, for desktops
- Kenny: "just focus on desktop support". Keys and mouse only; the phone parts of the plan are dropped for now. Sharper picture on PCs (edges smoothed, up to 2x pixels).
- Players walk in 3D; the token follows as ordinary moves the server checks. Space climbs, E uses (doors, loot, ways out), P pings, M swaps the maps. Design: docs/spec/map-3d.md. `map3d` ABI 3 (`walk.rs`); rules in shared/map-walk.js; page: walk.js, use.js, marks.js.
- Fixed: made dungeons, docks, castles and sewers could have furniture standing across a door, so nobody could go through (docs/regressions.md).
- **Bad gateway on and off** meant two machines carried the tunnel (the other a Windows PC with no server running): see Gotchas.
- Kenny's Galaxy A20e, the host since 2026-11-08, no longer turns on (2026-12-30). Its data was the real data; the PC's `data/` is from 2026-10-27. The PC serves the example data.
- Tests: web map-3d-walk (random walks never cross a wall and every move is one the server takes) and map-3d-view. Walked in headless Chrome.

### 2026-12-30: 3D map, Stage 1: looking around
- **3D** on the map bar (not on world or region maps): a player looks out of their token with their own fog; the DM flies. The 2D map is the minimap (tap to swap, hold to ping). Design and choices: docs/spec/map-3d.md.
- Server: `GET …/maps/:mid/scene` (what a player gets for a secret door is byte for byte a plain wall) and `…/floor` (the creator map's ground without what stands on it): maps/scene.js, routes/map-scene.js. `map3d` builds the shapes and paints light (ABI 2). Page: `map/3d/`.
- Kenny wants 3D character models later, with an optional local AI: `map/3d/figures.js` is the place they plug into ("Figures" in the spec).
- Tests: server map-scene, web map-3d-shapes and map-3d-view. Looked at in Chrome (dungeon, cave, village, castle; player, DM, phone size). No real phone yet.

### 2026-12-30: 3D map, Stage 0: groundwork
- Kenny: a 3D first-person map with line of sight and the 2D map as a minimap, built with a WebAssembly module and made from the 2D map. Design, decisions and stages: docs/spec/map-3d.md; the research, prototypes and a pick-up guide: docs/notes/3d-map/ (Kenny: everything in main, "so another local agent can pick this up").
- `packages/map3d` (Rust, no crates; `npm run build:map3d`) with the fog painter, its built `map3d.wasm` committed, `map/3d/module.js` to load it, and the public page `/3d-check`. The security policy gained `'wasm-unsafe-eval'` (WebAssembly only; eval stays off); `.wasm` and `.glb` files are served.
- Tests: web/test/map-3d-module.test.js (the committed module matches its source, fog starts hidden, shapes land right, another version is refused), security.test.js. `/3d-check` run in headless Chromium; no real phone yet.

### 2026-12-05: Example data: the admin can log in again
- On `DATA_SET=example` the login page showed only the passwordless account picker, which (on purpose) leaves admin accounts out, and hid the password form, so `test-admin` had no way in. A "Log in with a password (admin)" link under Log in now switches to the name and password form and back (page/pick-login.js). Password is in `data-example/example-accounts.txt`.
- Tests: app.test.js regression (the admin switches to the password form and reaches the admin screen; the real data shows no switch).

### 2026-12-05: Real sound bites for every nat 20 / nat 1 moment
- Kenny: the text-to-speech voices "sound very cheap and low effort", wanted "actual sound bites". Removed `dice/voices/`. Every moment (28) now plays `dice/clips/<id>.mp3`, layered from CC0 Freesound recordings (sources and remix steps: docs/notes/dice-sound-bites.md; scripts in project files research/dice-sounds/). The synthesised sounds now only stand in when a bite can't load. freesound.org and cdn.freesound.org were added to the cloud environment's allowed hosts.
- Tests: dice-moments.test.js (every moment has a bite and there are no stray files; a bite is fetched once; a missing one reports false so the synth plays). Voice clips were checked with a speech recogniser and levels balanced from waveforms; nobody has listened yet.

### 2026-12-02: Voice lines for every nat 20 / nat 1 moment
- Kenny: the moment sounds were "very clipart"; give them personality ("an actual e-girl UwU"). Every moment (28) now also says a line in character: `dice/voices/<id>.mp3`, made with Kokoro TTS (Apache-2.0) + ffmpeg; generator in project files research/dice-voices/. Played with the synth effect (`sayVoice` in dice/sounds.js). Spec: docs/spec/dice.md.
- Tests: dice-moments.test.js (every moment has its line and no stray files; a line is fetched once and a missing one skipped). Lines checked with an offline speech recogniser; nobody has listened yet.

### 2026-12-02: Sheet gaps 11: duplicate point buy and background box removed
- The owner said "Remove the duplicates": the sheet's own Point buy button and calculator by the abilities, and the Background box's applied notice and "What X gives", are gone; the builder's Ability scores and Background steps are the one place (`sheet/sheet.js` `pointBuyBox` builder-only, `sheet/background.js` without `backgroundBox`). Typing a background on the sheet only names it. The old layout regression test retired (docs/regressions.md). Tests: web backgrounds, sheet point buy.

### 2026-12-02: Mounted combat (map combat gaps)
- Ride… / Get off on a token: the rider sits on a bigger mount and moves with it; a controlled mount goes on its rider's initiative, straight after them (`riding` on tokens, map.js, routes/map-tokens.js, map/map.js). Tests: shared mounted.test.js, server and web combat.test.js.

### 2026-12-01: Buffs and auras change the numbers
- Gaps pick 6. Spells in play (Bless, Bane, Shield, Shield of Faith, Haste, Slow, Faerie Fire, Barkskin, Guidance…) add to rolls to hit, saves and AC by themselves, on map attacks and on rolls from the sheet (`attack: true` / `test` on `/roll`); the sheet header shows them and their AC. A paladin's Aura of Protection reaches friends' saves. Aura spells (Spirit Guardians) sit on the caster and follow them; who walks in during a fight is listed with Roll for them. `shared/src/buffs.js`, `server/src/maps/buffs.js`; docs/spec/map-combat.md "Buffs and auras". Tests: shared buffs.test.js, server attacks.test.js.

### 2026-12-02: Senses on the map (map combat gaps)
- Blindsight, tremorsense, truesight per token (or from the stat block) and See Invisibility: dark sight, invisible enemies hidden from players who don't perceive them, tremorsense through walls, no invisible disadvantage when perceived (`shared/src/senses.js`). Tests: shared senses.test.js, server combat.test.js.

### 2026-12-02: Opportunity attack prompt (map combat gaps)
- Leaving an enemy's reach in a fight asks whoever controls it: Opportunity attack or Let it go in the turn order panel (`shared/src/opportunity.js`, `combat.provoked`, combat `let-go`). Tests: shared opportunity.test.js, server and web combat.test.js.

### 2026-12-01: The DM calls for rolls
- Gap pick 3: the DM's **Call roll** button asks chosen players or everyone for a check, save or skill (DC shown, hidden or none; advantage or disadvantage for all; secret rolls). Players get a card in the corner and roll from their sheet with one tap (the server works it out with `d20Test`, now shared with the sheet's own buttons); the DM's card fills in live with totals and ✓/✗. Rolls go through `rollTest` (routes/table.js), so modules still hear `check.before`/`check.made`. New `roll_calls` table (no schema bump), `table/roll-calls.js`, `routes/roll-calls.js`, `shared/roll-calls.js`, `campaign/roll-calls.js`. Design: docs/spec/dice.md. Tests: server/web roll-calls.test.js.

### 2026-12-01: Monster turns (Multiattack, Recharge, legendary, lair)
- Gaps list pick 5. New `shared/src/monster-actions.js` reads a stat block's Multiattack, Recharge 5–6, N/Day, legendary actions and their costs, Legendary Resistance, lair actions and spell slots; what a creature used is on its token (`spent`, DM only). Server: `multiattack` and `legendary` on POST …/attack, `uses` per token, `resist` on an attack card, recharge d6s on its turn, a lair turn on 20 (`combat.lair`, `turnOrder`). Page: picker rows, turn order chips and Lair row, Legendary Resistance on cards. Spec: docs/spec/map-combat.md "Monster turns". Tests: shared/monster-actions, server/monster-turns, web/monster-turns.

### 2026-12-01: Loot piles on the map
- Gaps list, Maps (DM tools) 3: a token's `loot` (coins and things; the DM's **Add loot** dialog, typed or from their items, 💰 on the token); a player next to it presses **Take…** and it lands on their sheet through the DM's Give (`PUT .../tokens/:tid/loot`, `POST .../loot/take`, `normalizeLoot` in shared/map.js, `map/loot.js`). Tests: server map-loot.test.js, web map-loot.test.js.

### 2026-12-01: Map attacks in the roll log and the archivist's map events (map combat gaps)
- The dice of attacks, spells, falls and grapples go in the roll log (`rolls.record`, `toRollLog` in routes/attacks.js; the tray's visibility, a hidden attacker's only to the DM), and what they did is in the map events (`attackEvents` in maps/events.js). `PIPELINE_VERSION` 44. Tests: server attacks.test.js, creator-tools.test.js.

### 2026-12-01: Sessions built from notes only
- From the gaps list (Table and DM): a game nobody recorded becomes a session from the players' notes (Notes tab "Send my notes to the archivist", Sessions tab "Build from notes"; `POST …/sessions/from-notes`). No transcript: ingest skips parsing and chunking, attendance is note-takers plus DMs, the archivist is told to build it from notes and map events. A transcript uploaded later reads it again. `PIPELINE_VERSION` 44. The private-note flag still waits on open question 2.
- Tests: server test/notes-sessions.test.js, web test/notes-sessions.test.js.

### 2026-12-01: Dying and death saves (gap pick 1)
- 0 HP now means unconscious + prone, damage at 0 = failed death saves (crit 2), massive damage kills, the server rolls death saves and ticks the pips (POST /sheet/death-save), Stabilise, monsters at 0 skipped in the turn order. One rules file, `shared/src/dying.js`, used by the sheet header, map attacks (with Undo) and the roll. DM switches in settings `dying`. Design: docs/spec/map-combat.md **Dying**. Tests: shared dying.test.js, server attacks/rests, web sheet.

### 2026-12-01: Once-a-turn riders (map combat gaps)
- Sneak Attack and other `once` riders land once a turn in a fight (`markOnce`/`onceUsed` in attack-riders.js, `once` on fight entries, routes/attacks.js; the picker says "used this turn"). Regression test in server attacks.test.js.

### 2026-12-01: Party stash
- Gaps list, Items 3: a shared party stash per campaign (coins, items, who moved what). Players put in and take out from their sheet (Inventory → Party stash); the DM adds their items (unidentified as guise) and coins or takes things away (Merchants → Party stash). New table `stashes` (schema.sql, no version bump), archived and restored like merchants; `stash` live event. docs/spec/creatures-items.md. Tests: server and web stash.test.js.

### 2026-12-01: Grapple and shove on the map (map combat gaps)
- Grapple / Shove (prone or push 5 ft) in the attack picker: 2014 contest, 2024 save, size limit, a card with Undo (`shared/src/manoeuvres.js`, `POST …/manoeuvre` in routes/attacks.js). Tests: shared manoeuvres.test.js, server attacks.test.js, web map-attacks.test.js.

### 2026-12-01: Sheet gaps 10: subclass and class picks
- More `combat.choices` groups (`shared/src/attack-extras.js`): Hunter's Defensive Tactics, Multiattack and Superior Hunter's Defense (and Giant Killer), the 2014 Pact Boon, the Totem Warrior's Totem Spirit, Aspect of the Beast and Totemic Attunement, and artificer infusions known (4 to 12 by level). Tests: shared attack-extras, web sheet-picks.

### 2026-12-01: Downtime and crafting
- From the gaps list (Table and DM): a Downtime box on the sheet's Features tab (days banked, projects with progress and gold, Spend paying from coins), presets for crafting by edition and training; the DM gives days from the Rest dialog (`shared/src/downtime.js`, sheet field `downtime`, `POST …/sheet/downtime/spend`, `POST …/downtime`; docs/spec/table.md).
- Tests: server test/downtime.test.js, web test/downtime.test.js.

### 2026-12-01: Sheet gaps 9: durations on the clock
- `shared/src/durations.js`: `sheet.timers` (server-owned) for concentration, long non-concentration spells (Mage Armor), Wild Shape forms and timed companions; started by `sheets.save` (`stampTimers`) and casts (`spellTimer`), ended when the DM moves the clock forward (`moveClock` → `expireTimers`, note "X ended"); the header shows "until Day N, HH:MM". Tests: shared durations, server durations, web sheet-spells.

### 2026-12-01: Initiative extras: group, delay, ready (map combat gaps)
- Group identical creatures (one roll per kind), Delay / Act, Ready… in the turn order (`initiativeGroup`, `actAfterTurn`, `stepTurn` skipping `delayed` in shared map.js; `rollNpcs` in maps/fight.js; routes/combat.js; map/combat.js). Tests: server and web combat.test.js.

### 2026-12-01: Fights: what's left this turn, cover, darts and beams, ammunition
- Gaps audit pick 7-10. Fight entries keep `used` (action, bonus, reaction): `combat { action: 'use' }`, given back as the token's turn starts, ticked by map attacks (reaction off-turn); shown on the turn order's current row and the token bar with feet left (`turnStrip`, map/combat.js).
- Cover (`shared/cover.js`, DMG corner lines; walls and creatures): +2 / +5 to AC and Dex saves, total can't be hit; shown and changeable in the attack picker.
- Magic Missile, Scorching Ray, Eldritch Blast (`spellBeams`): tap who each dart/ray/beam goes to; each rolled on its own.
- Ammunition (`ammoFor`/`spendAmmo`/`recoverAmmo` in gear.js): bows shoot from the Inventory's arrows (map and sheet), refused/asked when empty, Undo refunds, Pick up gives half back; inventory lines can be at 0.
- Design in docs/spec/map-combat.md; About guide and features.md updated. Tests: shared cover/beams/ammo/resolveAttack, server attacks (turn, cover, arrows, Magic Missile), web combat page.

### 2026-12-01: Sheet gaps 8: invocations, manoeuvres, Metamagic
- All PHB invocations, manoeuvres and Metamagic as `combat.choices` picks with counts by level (`choiceGroups`, 2024-only options filtered); long lists folded in Features & traits (`sheet/traits.js`); the superiority die names picked manoeuvres with the save DC. Tests: shared attack-extras, web sheet-picks.

### 2026-12-01: Start and end of turn (gap 4)
Next turn now works the end of the last turn and the start of the new one: saves again (Hold Person, Hideous Laughter… read from the spell text, `spellTurns`), ongoing damage (Phantasmal Killer, burning, Acid Arrow's second hit), and **timed effects** (`timed` on the map: Dodge, Shield, Vex, Sap, Slow, Stunning Strike, your own) ending at the start or end of the right turn; Vex/Sap/Slow added by an attack's mastery. Turn order shows them with ✕ and a **+ Effect until a turn** form. Design: docs/spec/map-combat.md "Start and end of turn". Code: shared/turn-effects.js, routes/turns.js, web map/timed.js. Tests: server turns.test.js, shared turn-effects.test.js, web combat.test.js.

### 2026-12-01: Weather, water and light spilling past walls
- Gaps list, Maps (DM tools) 6: Fog & sight's **Weather** (`map.weather`: rain, snow, mist), Edit map's **Water** (terrain with `water`, ripples), and at night a faint unclipped lift round each light (`map/weather.js`, lighting.js). Looks only. Tests: server walls.test.js "weather", web map-weather.test.js. Needs a look on Kenny's phone (docs/vscode-checks.md).

### 2026-12-01: Sheet gaps 7: level up picks
- The Level up dialog asks for Expertise, fighting styles and other `combat.choices` picks the level adds, and a new class's multiclass skill; multiclass proficiencies written on the sheet (`expertiseAt`, `newChoicePicks`, `MULTICLASS_PROFICIENCIES`, `multiclassSkills` in shared/level-up.js; the route takes `skills`, `expertise`, `choices`). Tests: shared and web level-up.

### 2026-12-01: Table chat and whispers
- From the gaps list (Table and DM): the 💬 **Chat** in the top bar, to everyone or a whisper to one person (the DM sees every whisper); archived (`chat.jsonl`, table `chat_messages`, restored), live (`chat`), not given to the archivist (`server/src/table/chat.js`, `campaign/table-chat.js`; docs/spec/table.md).
- Tests: server test/chat.test.js, web test/table-chat.test.js.

### 2026-12-01: Campaign module engine gaps (PRs #192, #197, #212)
- From the gaps list (Campaign modules, engine): new moments `turn.end`, `fight.started`, `fight.ended`, `initiative.rolled`, `damage.taken`, `healed`, `condition.added/removed`, `level.up`, `death_save.made`, `concentration.ended`, `spell.ended`, `item.used`, `item.bought`, `item.sold`; new actions `set_initiative`, `start_fight`, `give_item`, `give_coins` (docs/spec/modules.md stage 9). The damage/condition/level/death-save/spell moments come from a watcher on every map and sheet change (`modules/watch.js`, `maps.watch`, `sheets.watch`), so the dying-rules thread's death saves are heard already when they tick the sheet's pips.
- Still open: followers trailing a dragged leader, a companion's checks, nothing tried with the real AI.
- Tests: server test/modules.test.js (fights, watched moments, items and coins).

### 2026-12-01: Sheer raised areas
- Gaps list, Maps (DM tools) 5 (last part): a raised area ticked **Sheer** can only be walked on or off by stairs or a ladder (or by climbers and flyers): `sheerBlocked` in map-height.js, in `moveBlocked`. Tests: shared sheer-edges.test.js, server heights.test.js "sheer".

### 2026-12-01: Giving loot, coins and XP

Gaps audit pick 2. A **Give** button in the top bar for everyone: the DM gives coins, XP and items (their Items or a typed name) to ticked players, each or split (`sheets/gifts.js`, `routes/gifts.js`, `POST /gifts`); a player hands coins and inventory lines to another player (`POST /sheet/give`). Sheets are saved with the reason (the archivist reads it); `gift` on the live stream shows a note. Design in docs/spec/table.md; tests in server/test/gifts.test.js and web/test/gifts.test.js. Not built: a loot pile token on the map, a party stash, the sheet saying a level is due from XP.

### 2026-12-01: Sheet gaps 6: darts, rays and beams
- `spellShots` / `timesRoll` (shared/rolls.js); the sheet's spell buttons roll every Magic Missile dart, and each Scorching Ray ray / Eldritch Blast beam in turn for one slot (`sheet/spells.js`). Map attacks not changed. Tests: shared rolls, web sheet-spells.

### 2026-12-01: One-way walls and tokens hidden from some players
- Gaps list, Maps (DM tools) 5 (part): Edit map's **One-way** wall blocks sight only from its arrow side (`one_way`, `oneWayBlocks` in map-sight.js, `flip`); a token's `hidden_from` hides it from only the players ticked in its dialog. Tests: shared one-way-walls.test.js, server walls.test.js and maps.test.js, web map-hidden-from.test.js.

### 2026-12-01: Surprise at the start of a fight (map combat gaps)
- **With surprise…** in the turn order (and a ! per row in round 1): 2014 passes over a surprised creature's first turn, 2024 rolls its initiative with disadvantage (`nextTurnPastSurprise`/`surpriseOver` in shared map.js, `rollEntry` in maps/fight.js, routes/combat.js, table.js for a player's roll). Tests: server and web combat.test.js.

### 2026-12-01: The players' compendium
- From the gaps list (Table and DM): ⚙ → **Compendium** for everyone: the SRD 5.1's spells, monsters, magic items, equipment, conditions and rules, searched on the server, dice as inline rolls (`server/src/compendium/`, `routes/compendium.js`, `campaign/compendium.js`, `scripts/compendium/build.js`; docs/spec/table.md).
- Tests: server test/compendium.test.js, web test/compendium.test.js.

### 2026-12-01: Sheet gaps 5: restore an earlier sheet version
- ⋯ More → History (`sheet/history.js`), `GET /sheet/history`, `POST /sheet/restore` (`sheets.history`, `sheets.atVersion`). Tests: web sheet-history.

### 2026-12-01: Encounter builder
- Gaps list, Maps (DM tools) 3: **Encounter** on the Bestiary bar rates a fight for the party by the campaign's DMG (2014 thresholds and multipliers, 2024 budgets; `shared/encounter.js`), party levels from sheets (`GET .../encounter/party`), creatures from the bestiary or the map, then places them all. Tests: shared encounter.test.js, server creatures.test.js "encounter builder", web encounter.test.js.

### 2026-12-01: Unidentified magic items
- Gaps list, Items 2: the DM ticks "Players get it unidentified" on an item (optional guise); players see "Unknown ring" in shops and their Inventory until Identify (or attuning) fills in the real item on the server (`POST /sheet/gear/identify`, `giveItem`/`identified` in `items/store.js`). docs/spec/creatures-items.md. Tests: server merchants, web sheet.

### 2026-12-01: Falling damage (map combat gaps)
- **Fall** on a token's bar drops it to the ground: 1d6 per 10 ft (max 20d6) from "The ground" as a card, prone if hurt (`POST …/tokens/:tid/fall` in routes/attacks.js, `fallDamage` in map-height.js). Tests: web map-flying.test.js.

### 2026-12-01: Who's who and name spellings on the page
- From the gaps list (Table and DM): the Sessions tab's **Who's who and name spellings** box edits the speaker map and the glossary (`campaign/speakers.js`, the existing PUT routes; SPEC §6.3).
- Tests: web test/speakers.test.js.

### 2026-11-30: Next session date and who's coming
- From the gaps list (Table and DM): the DM's 📅 **Next session** in the top bar sets a date, place and note; players see it there and answer Coming / Maybe / Can't make it (`campaign/next-session.js`; settings `next_session`; `GET …/next-session`, `PUT …/next-session/reply`; docs/spec/table.md).
- Tests: server test/next-session.test.js, web test/next-session.test.js.

### 2026-12-01: Sheet gaps 4: tools and languages
- `tools` and `languages` lists on the sheet (`shared/src/tools.js`, `sheet/tools.js`): tool checks roll with proficiency/expertise; names in the proficiencies text offered as chips. Tests: web sheet-tools.

### 2026-12-01: About the app fills the window
- The guide was a ~500px strip on a 2560px PC (`.map-dialog`'s width won). Now nearly full window, a 14rem index, and features as cards (name, text, example under it); regression test in `web/test/about.test.js`.

### 2026-12-01: Undo for map editing
- Gaps list, Maps (DM tools) 2: the DM's **Undo** (map bar, or Ctrl+Z) takes back their last change to a map's set-up or a token they added or removed, from the archived change lines (`maps/undo.js`, `POST .../maps/:mid/undo`; design in docs/spec/maps.md). Tests: server map-undo.test.js, web map-undo.test.js.

### 2026-12-01: Sheet gaps 3: costly components
- `costlyMaterial` / `materialLine` (shared/gear.js): casting asks when the Inventory lacks the priced component; a consumed one is used up by `rests.castSpell`. Tests: web sheet-spells.

### 2026-11-30: Selling to merchants
- Players sell their things in a merchant's shop (Sell to <name>): the merchant pays its buy rate (50% by default, the DM's per merchant, or doesn't buy) of the merchant's price, the DM's item price, the PHB price or a magic item's rarity price (`shared/src/prices.js`); coins onto the sheet, line down, the merchant's stock up, a "sold" line in Sales. `POST …/merchants/:mid/sell`; docs/spec/creatures-items.md. Tests: merchants (server, web), coins.

### 2026-12-01: Sheet gaps 2: spell scrolls
- Read on a scroll in the Inventory (`POST /sheet/gear/scroll`; `scrollSpellName`, `scrollReading`, `useUpOne` in shared/gear.js): the check for a spell above the character's level, the scroll used up, the spell rolled with the scroll's DC/attack. Tests: web sheet-spells.

### 2026-11-30: View as a player on the map
- Gaps list, Maps (DM tools) 1: the DM's **View as…** on the map bar shows the map exactly as one player gets it (`GET .../maps/:mid?as=<id>`, the same `maps.view`), drawn as their page draws it (fog and darkvision from their tokens), look only, with Back to your view (`map/view-as.js`). Tests: server maps.test.js "View as", web map-view-as.test.js.

### 2026-11-30: Roll from a Bestiary stat block (map combat gaps)
- The stat block dialog (Bestiary and map tokens) has roll buttons: attacks' to-hit and damage, save actions' damage, saving throws, checks and skills (`statRolls` in `creatures/stat-block.js`; `statBlockRolls` in `shared/src/map.js` now also reads saves, skills and save actions). Tests: shared map.test.js, web creatures.test.js. From the gaps list (`/mnt/project-files/research/gaps/gaps-2026-11-30.md`, Map combat).

### 2026-11-30: Sheet gaps 1: spell counts and rituals
- `shared/src/spell-counts.js` (cantrips and spells known/prepared against the class limit, 2014 and 2024 tables); a line under the slots on the Spells tab, red when over (never blocks). Ritual spells get "Ritual (no slot, +10 min)" in their slot list (`/sheet/spells/cantrip` with `ritual: true`) and are offered as a ritual when slots run out. Tests: shared spell-counts, web sheet-spells, server modules stage 6.

### 2026-11-30: Inline rolls ([[2d6]] as a button)
- From the gaps list (Table and DM): `[[2d6+3]]` or `[[1d20+4|Perception]]` in any formatted text (wiki, handouts, stat blocks, items) is a button that rolls it (`page/markdown.js`, `dice/dice.js`; docs/spec/dice.md). Dice in brackets are no longer wiki links (`shared/wiki.js` `LINK_RE`).
- Tests: web test/inline-rolls.test.js.

### 2026-11-30: Anime cringe nat 20 / nat 1 effects
- Kenny asked for "hentai themes" as self-aware cringe humour; built as an innuendo-only anime parody group (nothing explicit): 3 for a 20, 4 for a 1, each with a Web Audio sound, in `dice/moments.js` (tone `anime`, `TONES` names the tray's groups) and a "Random: anime cringe" pick. Tests: dice-moments.test.js covers the new tone.

### 2026-11-30: Termux install works when run from Claude Code

The last unmerged branch (`claude/phone-install-fix`, 2026-11-16): `scripts/termux/install.sh` sets Termux's PREFIX and HOME when run under proot, and counts a built `better_sqlite3.node` as success when node-gyp fails tidying up. Every other branch was already in main.

### 2026-11-30: Campaign modules stage 8: the AI keeps them working
- `ENGINE_VERSION` (a fingerprint of the vocabulary); each module keeps `checked_with`. On start `modules/repair.js` `recheckAll()` re-checks changed ones from their saved JSON: fine ones noted, broken ones fixed by the module builder (new version), unfixable ones paused with `repair_failed` (Fix with the AI on the card). Page errors go to the AI too. 10 a campaign a day; `MODULES_AUTO_REPAIR=off`. `PIPELINE_VERSION` 43 (the builder's page instructions).

### 2026-11-30: Campaign modules stage 7: modules that change the page
- A module's `page` (CSS, a script run as a blob: module with `app`: panels, fields, buttons, live events; `campaign/module-pages.js`); `GET /module-pages`, `POST …/page-error` (kept for the DM, Fix with the AI); CSP `script-src 'self' blob:`; `?safe` runs none. Doom clock in the catalogue (28). Chromium check: blob: imports work under the CSP, eval doesn't.

### 2026-11-30: Campaign modules stage 6: more moments, the AI in play
- `token.arrived` (links, places, leaving, the party panel's Bring here, journeys ending), `map.brought`, `time.passed`, `day.started`; cantrips from the sheet (`POST /sheet/spells/cantrip`, a Cast button on every cantrip); the `ask_ai` action (`modules/play.js`, task `modules_play`, 30 a campaign an hour). Catalogue 27 (crit narrator, rations). `PIPELINE_VERSION` 42.

### 2026-11-30: Campaign modules stage 5: what wasn't built
- New moments: `check.before`/`check.made` (checks and saves rolled from the sheet: advantage, disadvantage, `add_to_roll`), `spell.cast` (sheet Cast and spells on the map), `token.moved` (feet moved; conditions and hit points), `sheet` (`sheet_bonus` to AC, speed, saves, hp max, spell DC…, worked out with the sheet via `shared/module-sheet.js`; the rules ride on the settings as `sheet_rules`, never saved).
- Badges on tokens (`badge: true` on a field; `GET …/maps/:mid/badges` per viewer; `map/badges.js`). Creature facts have `classes`. The checker's fact groups now come from `FACTS`. Changing a module refreshes the sheet's House rules box and badges live. 7 more catalogue modules (25). `PIPELINE_VERSION` 41 (the builder's prompt).
- Tests: server modules (5 new), shared `module-sheet.test.js`, web modules (2 new).

### 2026-11-30: About the app, a guide to every feature
- ⚙ → **About the app** (and the admin screen's **About**): 25 sections, one line per feature with an example, an index, **Find** and **For** (Players, the DM, the admin). Content in `page/about-guide.js` (data), drawn by `page/about.js`. Standing rule in AGENTS.md: every feature PR updates it. `web/test/about.test.js` flags tabs, menu buttons, wiki views, catalogue modules and docs/spec areas missing from it, and lines that grow too long.

### 2026-11-30: Campaign modules, stage 4 (the module builder)
- The DM's **Ask the AI** (and **Change with the AI** on a module): one structured call (`modules/builder.js`, task `modules` with a label for the admin's per-campaign AI settings, campaignId passed) writes the module from the DM's words; the checker checks it (one retry with the problems), its worked examples run dry, and what it couldn't do goes to `module-requests.jsonl` and the admin's **Module requests**. Nothing is saved until the DM adds it. Tests: fake AI only (server and web `modules.test.js`); the real AI is a docs/vscode-checks.md line.

### 2026-11-30: Campaign modules, stage 3 (more modules, undo, the archivist)
- 7 more catalogue modules (18 in all), Undo on a field change in the DM's log, and what modules say at the table archived (`module-messages.jsonl`) and given to the archivist among the map events (`context.js` `sessionEvents`). Token badges not built. Tests: server test/modules.test.js (14), web test/modules.test.js.

### 2026-11-30: Campaign modules, stage 2 (the page)
- ⚙ → **Modules** for the DM (`campaign/modules.js`: Installed with switches, settings, JSON edit, versions, export, remove, Pause them all; Catalogue; Fields and buttons; What they did; Add or import), ⚙ → **House rules** for players, a **House rules** box on the sheet's Features tab (`sheet/modules.js`), module messages as toasts. Ask gets the switched-on modules as `<house_rules>` (`PIPELINE_VERSION` 40). `MODULES=off` in .env is the host's safe mode. Design: docs/spec/modules.md.
- Tests: server test/modules.test.js (12), web test/modules.test.js (2). Not live until the server restarts (docs/vscode-checks.md).

### 2026-11-30: Campaign modules, stage 1 (the engine)
- Kenny: "What if the DM could have an AI assistant that added, changed, or removed features specifically for a campaign? Like how foundry works… Get building." Research in `/mnt/project-files/research/campaign-modules/`; the design is docs/spec/modules.md (SPEC §6.13). Modules are **rules as data** (when, if, do), with scripts allowed (Kenny isn't worried about security: `node:vm`, 50 ms, a failing script pauses its module).
- Stage 1: `shared/modules.js` (format, checker, engine), `shared/module-catalogue.js` (11 ready-made: flanking, crit table, fumbles, lingering injuries, hero points, bloodied, massive damage, morale, going down is exhausting, sanity, nat 20 cheer), `server/src/modules/` (store, facts, apply), `routes/modules.js`, hooks in attacks, combat turns, hit points set by hand, rests and rolls. Schema v22 (`modules`, `module_data`, `module_log`). No page yet: stage 2 is the DM's Modules screen, the players' fields and buttons, live messages, Ask reading the summaries. Stage 4 is the module builder AI (a `modules` AI task).
- Tests: server test/modules.test.js (11).

### 2026-11-30: AI model and effort per campaign (admin screen)
- Kenny: "Anything at all that uses the AI should have a setting in the admin panel to set, per campaign, the model and effort level". Each campaign's card on the admin screen has **AI**: every task in `config.llm.tasks` (new tasks appear by themselves; each has a `label` and `about`) with a model box and an effort list, defaults shown. Stored in `campaign_ai` + archive `ai.json`; `llm/settings.js` `taskSetting` resolves call pick > campaign > default, used by both providers. Ask's quick way and fast answers became tasks of their own (`qa_quick`, `qa_fast`) and the wiki's Make a list `wiki_list`, so they can be set too; defaults unchanged. SPEC §3.5.
- Tests: server test/ai-settings.test.js, web admin.test.js; Ask tests now check the task. Not live until the server restarts.

### 2026-11-30: AI usage in the page (the plan's /usage limits)
- Kenny: "request /usage through the UI… DM needs to be able to see it as well". ⚙ → **AI usage** (DM) and the admin screen's AI usage button open `page/usage.js`: the Claude plan's 5-hour and weekly windows (bars, % used, when each resets) from `GET /usage/plan` (the Agent SDK's experimental usage call via `planUsage` in `llm/claude-code.js`: Claude Code started with no prompt, asked, closed; cached a minute), then each campaign's month from the existing `GET /campaigns/:cid/usage`.
- Tests: server test/usage.test.js, web test/usage.test.js. The SDK call is marked experimental: if an SDK update renames it, the dialog says Claude Code can't report its usage. Not live until the server restarts.

### 2026-11-30: More nat 20 and nat 1 effects, epic and silly
- Kenny: "more visual and sound effects for nat 20 and nat 1 rolls, including genuinely good ones, and silly/funny/immature ones". The one golden burst and one red flash became a pool of 21 moments in `dice/moments.js` (10 for a 20, 11 for a 1), each with its own effects, banner lettering and a Web Audio sound (`dice/sounds.js`, no sound files). The tray has a "Nat 20" and a "Nat 1" pick (Kenny: choose which effect you get): one by name, or random (any / epic / silly), each with Try (PR #173, then picks by name). Spec: docs/spec/dice.md.
- Tests: test/dice-moments.test.js (pools, the setting, every sound on a stand-in for Web Audio that throws where a browser would), a tray test in dice.test.js. Not live until the server restarts.

### 2026-11-29: The CSS split into files beside the code they style
- Kenny: the CSS was "all thrown in there, in 3 pages". `styles/style.css`, `themes.css` and `mobile.css` (300 KB) are now 62 files, each in the folder of the code it styles (`page/base.css`, `page/frame.css`, `sheet/sheet.css`, `map/map.css`, `map/creator/creator.css`, `wiki/views/web.css`…), with the Look in `styles/` (`themes.css`, `layouts.css`, `chat-styles.css`, `sheet-styles.css`, `look-dialog.css`, `print.css`, and `phone.css` last). `index.html` links them all; SPEC §3.1 has the layout.
- A pure move: the files hold exactly the old rules and comments, and the link order keeps the old cascade. Where a part's rules had been scattered (the wiki's views, the inventory), each scattered run became its own file (one per wiki view) rather than moving rules past others. Every pair of rules that did change order was checked for a shared property on an element both could match; all the remaining pairs were reviewed by hand (different elements). Then in headless Chromium every element's computed style (and ::before/::after) was compared, old CSS against new: 39 page states (every tab for a player and the DM, every wiki view) at 1400 and 820 px and the phone layout (about 175,000 element styles, no differences), and 13 main pages in every theme light and dark, every layout, density, chat style and sheet style and print (about a million, no differences apart from the Dungeon theme's flickering button glow caught at different moments).
- New CSS goes in the file for its part, or a new file beside the code (then add its `<link>` in `index.html`: the order matters, a later rule wins a tie). `web/test/styles.test.js` checks every `.css` file is linked once, the base first, the Look after the parts, phone last; tests read the page's CSS with `web/test/css.js`.

### 2026-11-29: The map's breadcrumb opens the parent map again
- Kenny: clicking "The Greyhallow Coast" in the breadcrumb above Mother Sallow's stilt-house did nothing. The breadcrumb sits on the map view, whose press handler took the pointer (to pan), so the browser never clicked the link (jsdom's `click()` skipped that, so the old test passed). The map view now leaves presses on `.map-trail` alone (`map/map.js` viewDown). Regression test in web world.test.js.

### 2026-11-28: The map looks painted, not marked up
- Kenny: height and light markers looked "painted on! Immersion killer"; research in `/mnt/project-files/research/map-markers/`, then "make it fancy". Walls, light rings, raised areas, roofs and difficult terrain are now markers: shown while editing, hidden in play, back with the toolbar's **Markers** tick box or by holding **M** (`map/markers.js`; Fog & sight's Show walls is gone). In play instead: soft fog edges, night tinted blue with warm light pools and glowing, flickering lights, darkvision in grey (`map/lighting.js`, `lightPolygons` in shared), soft height shadows from raised areas and roofs (`map/shadows.js`), roofs drawn in thatch, shingles, slate, clay tiles or stone that lift off when a player looks in (`map/roofs.js`; `material` on roofs, picked beside the Roof tool), and flying tokens lifted off their shadow. The Look dialog's **Lights and shadows** (glowing and flickering, still, or plain) turns it down. Design in docs/spec/maps.md "The map's look". Tests: web map-more (markers, M, night and glow, Plain), map/look/layout updates, server flying (roof material), shared map (lightPolygons).

### 2026-11-28: Flying
- Kenny asked for flying for player characters, enemies and companions. Every token has a flying speed (the token bar's Fly box, else the sheet's race or Wild Shape form, else the stat block) and an optional highest height (Max, the DM's). Up above 0 with a flying speed, a token flies over walls, obstacles and closed doors it's higher than (Map settings → Flying sets the wall height, 10 ft by default), but not under a roof: Edit map's new **Roof** tool, the map's **Ceiling**, and the map creator's **Roof** tool (U) keep flyers below them and stop them crossing the walls beneath. A flyer keeps its height above the ground as it moves, moves at its flying speed in a fight, and pays for flying up or down. Shared rules in `shared/src/map-height.js` (`moveBlocked`, `highestElevation`, `flyingElevation`), `PATCH .../roofs`, design `roofs`. Design in docs/spec/maps.md "Flying". Tests: server `flying.test.js`, shared `map-flying.test.js`, web `map-flying.test.js` and the creator's roof tool.
- Then (Kenny: "races that vary, and items that give flying"): the sheet has a Fly box and a "Flying by" choice (`shared/src/flight.js`): race wings always on (aarakocra, fairy, owlin, winged tiefling; not in medium or heavy armour), wings switched on (aasimar, 2024 and gem dragonborn), worn Winged Boots, Wings of Flying, Cloak of the Bat, a Broom or Carpet of Flying, and the Fly spell; the map token flies at it. Item and race numbers checked against the DMG 2014/2024, Monsters of the Multiverse, Fizban's and both PHBs.
- Example data: the indoor maps have ceilings (tavern 10 ft, lighthouse 12 and 15, cellar 8, chapel 30, sea cave 25), Mother Sallow's stilt-house a roof, and two Giant Cliff Gulls (a new creature, fly 60 ft., no hover) fly in the Gull Steps; the seed takes `ceiling` and `roofs` on a map spec.
- Fixed on the way: four creator tests failed on Windows with EPERM because the drawing worker's sharp turned libvips' file cache back on; `maps/design-draw.js` turns it off (regression test in `creator.test.js`).

### 2026-11-28: The example seed covers newer features
- `example/campaign` + `src/example/seed.js`: Wren has a pet (Skerry, Hawk) and Bran a mount (Barley, Riding Horse) as sheet companions; hidden creature tokens wait on the Drowned Chapel, the Gull Steps and Mother Sallow's map (a Fen Lantern hovering at elevation 10); raised areas (heights) on the harbour, Fenwick and the stilt-house; three DM map assets (SVG turned into PNG). example.test.js checks them. To see it, a fresh `data-example/`.

### 2026-11-28: Summons land on the character's side of a wall
- Kenny's Bag of Tricks giant rat landed outside the room, behind a wall from his character: companions and summons went one square right regardless of walls. Now `spotBeside` (shared/map.js) picks the nearest free square with no wall in between (also for the map's own Companion button). Regression test in server/test/item-actions.test.js.

### 2026-11-27: Restart script checks the tunnel
- The site showed Cloudflare Error 1033: the PC's `cloudflared` service was stopped and on Manual (from phone hosting), and nothing noticed. `scripts/restart-server.js` now checks the service after starting and prints the admin fix if it's off; its wait for the server is now 60 s (a slow start got a false "didn't answer"). Gotcha added; docs/hosting.md corrected.

### 2026-11-17: A Bag of Tricks creature says where it went
- Kenny used a Bag of Tricks and couldn't see the creature. It worked, but went into the sheet's Companions tab out of sight (he was on Actions), and onto the map only if his character's token is on one. Now the message says where it went (Companions, the map by name, or that the character isn't on a map yet) and the sheet opens Companions. Regression test in server/test/item-actions.test.js.

### 2026-11-17: The sheet made to look like the Option A mock-up
- Kenny: the built sheet "does not look like what you showed me". The header is one compact row (short AC/Prof labels, Level up with the buttons, conditions and buttons wrap together); the Actions tab is one card with All/Attacks/Spells/Features/Items chips and the Spend lines at the bottom; stats headings left; the bar above the sheet and Characters share a line. Narrow (pop-out, beside the map) and phone layouts checked in a real browser. CSS in themes.css §7, `actionsList` in sheet.js. Then: the Sheet tab the window's full width, the header's boxes one height, both stats columns and the tabs ending at the same bottom, list rows one height, inventory attacks on one line; on a wide screen the sheet fits the window and each tab and stats column scrolls on its own (switching tabs keeps the page height); the header's number boxes one width, features in Actions as plain rows. Cloudflare keeps old CSS/JS in browsers for 4 h (Ctrl+Shift+R).

### 2026-11-16: 2024 class spell lists in the builder
- Under 2024 rules the builder's Spells step (`GET /spells/class`, edition from the campaign) adds the 2024 PHB's spells (`PHB2024_EXTRA_SPELLS` in `shared/src/spell-lists.js`: Divine Smite, Shining Smite, Elementalism, Toll the Dead, the Summon spells…) to the 2014 lists; nothing is removed. From Claude's knowledge, not checked against the PDF. Spec: docs/spec/sheets.md. Test: the spell-list server test.

### 2026-11-16: Conditions synced between sheets and tokens; every spell in the builder
- A player character's conditions are one list on their sheet and their token (map changes go on the sheet, sheet changes on the tokens; exhaustion and concentration included, ending concentration on the sheet ends the spell on the map). The builder's Spells step lists each class's whole PHB list (the SRD's plus `shared/src/spell-lists.js`, looked up when ticked) and adds any other spell by name. Spec: docs/spec/sheets.md. Tests: a maps test, the spell-list server test, builder test.

### 2026-11-16: The character sheet redesigned, stages 2 and 3: the step-by-step builder, and spells after a level up
- The Help making a character panel became a builder of eight steps (Class, Race, Background, Ability scores, Skills, Equipment, Spells, Details) above the sheet, opening by itself on a new character and from ⚒ Build. Every change while it's open can be undone one at a time, and Start over puts the sheet back as it was (kept in the browser). New: standard array and server-rolled scores; starting equipment as real inventory items and gold (`shared/starting-gear.js`); the class's SRD spells to tick (`GET /spells/class`). Spec: docs/spec/sheets.md "Character builder". After a level up in a class that casts, the builder opens on Spells for that class (stage 3). The header and the sheet no longer spill past a phone's edge. Tests: `web/test/builder.test.js` (was creation-help.test.js), `shared/test/starting-gear.test.js`, a server test for the spell list, a level-up test.

### 2026-11-15: The character sheet redesigned, stage 1: one layout
- The owner picked Option A of the redesign (research and sketches in the project files, `research/character-sheet/`). The five sheet layouts under Look are gone: a header that stays at the top (hit points with Damage, Heal and Temp; AC, initiative, speed; conditions, exhaustion and concentration; a Rest panel), the stats on the left, tabs for Actions (with the new Spend list and spells by casting time), Spells (filters), Inventory (moved in), Features, Companions, About. Play and Edit modes; the sheet bar's buttons under ⋯ More. Conditions apply to the sheet's own rolls and speed (`shared/src/conditions.js`). Spec: docs/spec/sheets.md "Layout", "Conditions on the sheet". Tests: `shared/test/conditions.test.js`, two new sheet tests in place of the layouts test.

### 2026-11-11: The phone host's work merged
- The owner: the phone had pushed `claude/phone-host-fixes` (PR #154's work plus three fixes) after main moved on. It's merged onto the split-up main (PR #156): `fogView`'s change went into `map/fog.js`, and `map/map.js` imports `wallBetween`. Every other branch's work was already in main (squash-merged PRs, superseded PR #33, or the example pictures main has in smaller copies), so the other branches can be deleted; a cloud session can't delete branches (GitHub refuses with 403), so they were left for the owner.

### 2026-11-11: Code review and tidy-up (no behaviour change)
- The owner: "Look through the whole codebase. What's redundant? What's not good enough? Get it tidied up without losing any functionality."
- **Dead code gone:** 23 exported functions and constants nothing called (found by checking every export against every import, tests and `page.module` included), 7 unused variables (ESLint `no-unused-vars`), and the `prism-media` dependency (it still comes in through `@discordjs/voice`). No TODOs, swallowed errors or stale doc paths turned up; jscpd had already been run on 2026-11-02.
- **One list of the shared modules:** `app.js` serves every `.js` file in `packages/shared/src` at `/shared/<file>` and `shared/package.json` exports `./*`, instead of two hand-kept lists of 49 entries (a new shared module needs no wiring now). `sendArt`/`sendLibrary` are one `sendCached`; the page's files and fonts share one `sendFile`.
- **Shared cleaners:** `shared/src/clean.js` (`str`, `int`, `newId`) replaces the copies in sheet, gear, class-features, wild-shape, companions and item-actions.
- **Big files split** (each read whole cost 25 to 30k tokens), code moved word for word: the Map tab `map/map.js` (2,372 → about 1,380 lines) into `fog.js`, `walls.js`, `pins.js`, `signals.js`, `ruler.js`; the Sheet `sheet/sheet.js` (2,250 → 1,520) into `inventory.js`, `spells.js`; `shared/src/map.js` (2,333 → about 1,000) into `map-world.js`, `map-sight.js`, `map-height.js`, which `map.js` re-exports (importers unchanged); `routes/maps.js` (1,530) with tokens and pins in `routes/map-tokens.js` (`registerMapTokens`, right after `registerMaps`). SPEC §3.1 lists the new files and the shared modules it was missing.
- Tests: no new ones (nothing was found broken; a suspected stale wiki layer on the map turned out fine); all 939 tests and the 198 regression tests pass.

### 2026-11-09: A token dropped past a wall no longer flashes the view from there

- The owner, as a player: dropping his token past a wall briefly showed the map from there. The page moved the token and redrew the fog before the server refused. Now a drop past a wall goes back at once (no move sent), and after any drop a player's fog waits for the server to take the move. docs/spec/maps.md; a regression test. On the phone, `web/test/map.test.js`'s "the DM imports a picture" fails with or without this (jsdom: "Failed to construct 'File' … SharedArrayBuffer"); unchecked on the PC.

### 2026-11-08: The phone runs the real data; Help making a character in tabs, with Change and Clear

- **Real data on the phone:** `DATA_SET=example` taken out of the phone's `.env` and the server restarted; it serves `data/` now (the example data stays in `data-example/`).
- **Help making a character** (owner: "looks kinda shit", and a race couldn't be unpicked): three tabs (Class, Race/Species, Background) instead of three uneven columns, the chosen part full width, and Change / Clear on each pick; changing or clearing a background takes off what it filled in (`removeBackground`). Design in docs/spec/sheets.md. Not seen in a real browser (none on the phone): a line in docs/vscode-checks.md.
- **Tests on the phone** (2026-11-09): the regression run failed there. One was real: drawing a made map still held the server's thread about 0.7 s (Sharp starting its WebP encode), now done in the drawing thread with the upload resizing. The rest were page tests giving up after 5 s with seven files sharing the phone; `settle`/`waitFor` wait 20 s now. All 200 regression tests pass on the phone. `web/test/sheet.test.js` outgrows Node's default heap there (docs/testing.md has the command). The owner says the phone is a stopgap host, so nothing else is tuned for it.

### 2026-11-08: The phone is the host (Termux); sheet replay fix; admins need a password on the example data

- **Hosting:** the owner's Galaxy A20e (Termux debug build, so `adb shell run-as com.termux` works) hosts the site with the PC off. The tunnel runs there; the PC's `cloudflared` service is stopped and set to Manual. The server, `npm run restart`/`server:start`/`server:stop` and config work out when they're on Android (`process.platform === 'android'`); Windows is unchanged. Phone scripts are in `scripts/termux/` (setup, install, claude, watchdog, start, stop, whisper); the design is in docs/hosting.md. `CLAUDE_CODE_PATH` is new. All on PR #154.
- **Checked on the phone:** a clean install from `install.sh`; the data copied from the PC (checksums match); search through ONNX's WebAssembly build (0.74 s for 3 sentences, about 670 MB); a real AI call with a tool (Haiku, 23.6 s, mostly proot start-up); Remote Control connected; the public site from outside; the watchdog bringing the server back within a minute; `npm run restart`.
- **Transcription on the phone:** whisper.cpp v1.9.5 with `base.en` (`scripts/termux/whisper.sh`), the Android default. Through the server's engine: 1.74 s per second of speech at 4 threads; 6 threads (the Android default now) 1.38 s, 8 threads 1.28 s. So a session takes several hours to transcribe after it ends. `@discordjs/voice` and its Android `davey` build load; a real Discord recording on the phone is untried (no bot key set yet).
- **Fix:** `applyJson` (`sheets/store.js`) threw replaying a sheet whose archive began before `point_buy` existed (saves are diffed against the normalised sheet), which broke the archivist's sheet-updates job on the real data. A set now makes missing parents. The real archive now replays to exactly the database's sheets. Regression test in `updates.test.js`.
- **Example data:** the passwordless picker leaves out admin accounts and refuses them by name (403) (owner, 2026-11-08). The phone runs the example data now (`DATA_SET=example` in its `.env`); its real data is next to it.
- **Tests:** three login tests now choose their data set instead of reading the host's `.env` (`DATA_SET=example` there failed them). 941 pass.
- **Not yet:** Termux:Boot (nothing starts after a reboot until Termux is opened and `bash ~/dndapp-start.sh` is run).

### 2026-11-02: Discord bot key per campaign
- The owner: "You've got the discord bot setup so we add the key in the server. But a DM may be in multiple servers. This should be set at the campaign level."
- Each campaign's DM pastes their own bot's key on the Sessions tab (Record from Discord); one bot runs per key (`startDiscordBots`), and `DISCORD_BOT_TOKEN` is now only the default. Keys are in `data/recordings/keys.json`, never archived or sent back. `PUT /campaigns/:cid/recordings/key`. docs/spec/recording.md.
- Tests: `server/test/recording.test.js` (a campaign's own key: never in a reply, the settings or the archive; two bots in one Discord server each answering for their own campaign; removing a key logs its bot out; a refused key says so), `web/test/recording.test.js` (setting and removing the key on the page).

### 2026-11-02: Docs compacted; agents read less
- The owner: token use was getting high; compact HANDOFF and SPEC (they repeated each other), archive the originals so they aren't read every time, and look for repeated work and oversized files in the code, without losing anything.
- `docs/archive/` holds HANDOFF and SPEC exactly as they were and the whole old change log (`changelog.md`); AGENTS.md says not to read it by default. SPEC.md is now the core (338 KB → about 80 KB): the version history went to the archive, and each feature's design moved, word for word apart from the owner's quotes in brackets, into `docs/spec/` (sheets, dice, maps, map-combat, world, map-creator, creatures-items, table, wiki, recording, page), with an index in SPEC §6. HANDOFF (442 KB → about 35 KB) keeps the current state, next steps, questions, decisions and lessons; the VS Code checks moved to `docs/vscode-checks.md`. Stale lines fixed on the way (routes list, schema v21, `wiki_boards`, players' Wiki tab, the Cloudflare Tunnel done).
- Code reviewed for repeated work with jscpd (packages/, tests left out): 0.05% of lines are copies at 12+ lines, 0.7% at 5+. The only real copies were two hand-written `readBase64`s (`sheet/sheet.js`, `map/dm-tools.js`), now `page/dom.js`'s. Left as they are: the 5-line `str`/`int`/`newId` cleaners repeated in six `shared/src` files (sharing them needs a new `/shared/` module in `app.js`'s list for very little), and look-alike blocks that differ in what they do. AGENTS.md now says how to read code cheaply (grep, then a line range).
- Big files that would be worth splitting later (each read whole costs 25–30k tokens): `web/public/map/map.js` (2,370 lines), `shared/src/map.js` (2,340: geometry, sight, heights, the world and travel), `web/public/sheet/sheet.js` (2,250), `server/src/routes/maps.js` (1,530, one `registerMaps` function), `styles/style.css` (2,810). Not split now: grep and line ranges get most of the saving, and each split risks breaking imports the page loads by address.

### 2026-10-30: Pick who to log in as on the example data
With `DATA_SET=example` the login page shows a "Log in as" list of every unblocked account in place of the name and password (`page/pick-login.js`; `GET/POST /login/pick` in `routes/accounts.js`, `auth.pickableAccounts` / `auth.loginWithoutPassword`). On the real data the list is empty and `POST /login/pick` is a 404. Tests in server `security.test.js`, web `app.test.js`.

### 2026-10-29: The code tidied into feature folders (PRs #147–#150)
The web page's files are in folders by part (`page/`, `styles/`, `admin/`, `campaign/`, `sheet/`, `items/`, `creatures/`, `dice/`, `map/` + `map/creator/`, `wiki/` + `wiki/views/`), the element helpers (`h`, `setChildren`, `note`, `readBase64`, `$`, `cap`, `svg`) in `page/dom.js`; the server's loose files in `wiki/`, `creatures/`, `items/`, `table/`, `maps/`, `sheets/`, `kb/`, `llm/`. `packages/shared/src` stays flat (Gotchas). No behaviour change. SPEC §3.1.

### 2026-10-29: A short README
README.md is a one-screen overview; the rest moved word for word into `docs/hosting.md`, `features.md`, `api.md`, `testing.md`. New API routes go in `docs/api.md`.

### 2026-10-29: Recording sessions from Discord
The server's bot (`src/recording/`, discord.js 14.27, `@discordjs/voice` 0.19.2 for Discord's end-to-end encryption) records each voice as Ogg Opus clips and transcribes them on the host's PC (`local` Whisper large-v3-turbo through transformers.js, or `whisper-cpp`); the Sessions tab's Record from Discord, Use for upload. Settings gained `discord`. Tests: `server/test/recording.test.js` (fake Discord, fake engine), `web/test/recording.test.js`. docs/spec/recording.md.

### 2026-10-29: The DM's own attacks, spells and effects; NPCs cast their stat block's spells
`creatureSpellList` / `creatureSpells` (`shared/src/attacks.js`) read Spellcasting traits; `customAction` / `customDamage` and `CUSTOM` in `routes/attacks.js` for the DM's own (any token or none, several targets, conditions, lasting effects). Page: **Effect** and **Something else…** (`map/attacks.js` `customForm`). Tests in server and shared `attacks.test.js`, web `map-attacks.test.js`. docs/spec/map-combat.md.

### 2026-10-29: Spells that aren't attacks, on the map
`shared/src/spell-effects.js` (conditions from a spell's text, lasting spells, difficult areas, targets; spells in play, ending, concentration, privacy); `POST …/attack` with several or no targets; `POST …/spells/:sid` (end, again, break). Research: `docs/notes/map-spells-research.md`. Tests: shared `spell-effects.test.js`, server `spells.test.js`, web `map-attacks.test.js`.

### 2026-10-29: The top bar keeps to one row in every theme
`page/topbar-fit.js` steps down while the bar would wrap: icons only, tighter tabs, tabs on two lines. Regression test in `web/test/layout.test.js`.

### 2026-10-29: A shorter character sheet
`sheet/fold.js` folds (remembered while the page is open): Wild Shape forms, adding a companion or a spell, spell levels with no slots; class feature texts one line until clicked. Test in `web/test/sheet.test.js`.

### 2026-10-28: Items and Merchants move into the wiki; the Bestiary
Items and Merchants are views on the wiki space's rail (`wiki/panels.js` moves the tabs' pages in and back). The Creatures tab is the **Bestiary** (`shared/src/bestiary.js`: `group` creature | person, types, challenge), `PIPELINE_VERSION` 39. Tests: `merchants.test.js`, creatures tests.

### 2026-10-28: Level up; casting from the sheet spends slots; Ask's faster model
`shared/src/level-up.js`, `routes/level-up.js` (`level_up` setting: player | dm), `sheet/level-up.js`, `campaign/levels.js`. `shared/src/spell-slots.js` and `POST /sheet/spells/cast`. `qa/route.js` `pickModel` and `MODEL_QA_FAST`. Tests: `level-up.test.js` (shared, server, web), `ask-models.test.js`.

### 2026-10-28: Example data; the DM uploads transcripts; restart scripts; separation checked
`DATA_SET=example` runs on `data-example/`, seeded from `example/` (no AI, nothing from play; `server/test/example.test.js`); four transcripts and `example/ask-checks.md`. The DM's Sessions tab replaces the admin screen's uploads (`GET /campaigns/:cid/sessions/overview`), for the campaign the DM is in. `scripts/restart-server.js` start | stop | restart (WMI on Windows). Every route checked for campaign separation; `PUT /speakers` now refuses accounts from other campaigns (regression test). The VS Code checks' first pass in Chrome fixed six page bugs (each with a regression test).
