# Design notes, research and checklists

Written alongside the code in the first Claude project ("Interactive map for DNDApp", 2026-10-07 to 2026-10-13), where they lived in the project's shared files. Copied here on 2026-10-13 so a new project, machine or AI has them. [SPEC.md](../../SPEC.md) is still the source of truth for the design; these are the background and the ideas not built yet. Each file is dated, so check what has changed since in HANDOFF's change log.

| File | What it is | State |
|---|---|---|
| [3d-map/](3d-map/README.md) | The 3D first-person map: a pick-up guide, the full research, and the prototypes with their measurements and screenshots (Kenny, 2026-12-30) | Being built; Stage 0 done, Stage 1 next |
| [map-assets-research.md](map-assets-research.md) | Where realistic CC0 map art comes from, and which licences forbid bundling (2026-10-21) | 2D art built; used by the 3D map's Stage 3 |
| [map-spells-research.md](map-spells-research.md) | Spells that aren't attacks on the map (Entangle, Hold Person, Bless): how Foundry, Fantasy Grounds, Roll20, D&D Beyond and Owlbear do it, and what we built (Kenny, 2026-10-28) | Built |
| [wiki-space.md](wiki-space.md) | The wiki as its own space with visual navigation: the build plan, 35 PRs in stages 0 to 11 (Kenny, 2026-10-27) | Being built stage by stage; stage 0 done |
| [ask-speed.md](ask-speed.md) | Why Ask was slow and what was done: the quick way, the campaign's edition only, Claude Code's quiet start, timings in the log (Kenny, 2026-10-21) | Built; a faster model for the quick way waits on Kenny |
| [mobile-ui.md](mobile-ui.md) | The phone layout: how it works, and the order the pages are converted in (Kenny, 2026-10-14) | All 6 stages built; not yet tried on a real phone |
| [notes-only-sessions.md](notes-only-sessions.md) | Kenny's design for sessions built from notes, with no transcript; private notes | Built 2026-12-01, except private notes (open question: hidden from the DM too?) |
| [dm-screen-ideas.md](dm-screen-ideas.md) | 16 DM screen ideas, layouts, questions | On hold (Kenny, 2026-10-07). Several have since been built another way (initiative, Archivist tab, handouts, shared rolls, creatures) |
| [picture-assets-research.md](picture-assets-research.md) | Picture assets for the map creator: CC0 textures, asset packs from a folder | Research; waiting on Kenny's pick |
| [vtt-feature-gaps.md](vtt-feature-gaps.md) | Features other VTTs have, ranked | 1 to 7 built (PR #11); 8 (sound, weather) left out by Kenny |
| [ai-walls-options.md](ai-walls-options.md) | Ways to make AI walls better | 1, 2, 3, 5, 6, 7 built (PR #17); 4 (snap to drawn lines) not built |
| [doors-closed-locked-open.png](doors-closed-locked-open.png) | How doors look (closed, locked, open) | Picture from PR #17 |
| [housekeeping-audit-2026-10-08.md](housekeeping-audit-2026-10-08.md) | Bloat, stubs and contradictions audit | Done in PR #16 |
| [contradictions-2026-10-09.md](contradictions-2026-10-09.md) | Features vs specs audit, with Kenny's answers | Done in PR #31 |
| [map-testing-checklist.md](map-testing-checklist.md) | Manual checklist for maps with the real AI and phones | Written for PRs #1 and #2 (schema v8); still the to-try list for real maps, see HANDOFF Next steps for newer features |
| [books-worked-through.md](books-worked-through.md) | Which books in `DND books` have been read for the sheet's class, subclass and race rows | Kept current as books arrive (2026-10-15: 14 books) |
| [books-ledger.json](books-ledger.json) | Which book has been read for which area of the rules, kept by `scripts/books.js` (the `/check-books` skill); its findings go in `books/` | Kept current |
| [jumping-and-climbing.md](jumping-and-climbing.md) | How high each character jumps and what they can climb, by both editions' rules, and how the maps could do it | Waiting for Kenny's answers (2026-12-31) |
| [5e-book-checklist.md](5e-book-checklist.md) | Every official 5e book, to tick off as PDFs go into `DND books` | Kenny to tick |
| [weekly-recap-2026-10-12.md](weekly-recap-2026-10-12.md) | The weekly map recap (a Monday routine in the old project) | Snapshot of 5 to 12 October |
| [dice-sound-bites.md](dice-sound-bites.md) | Where every nat 20 / nat 1 sound bite comes from (CC0 Freesound recordings) and how to remix them | Current (2026-12-05) |
