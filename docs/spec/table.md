# Handouts, rests, campaign settings (SPEC §6.7, §6.8, §6.10)

## 6.7 Handouts

Owner's request (2026-10-08): the DM gives players a picture and/or text (a letter, a wanted poster, a riddle, a map scrap), to everyone or to chosen players.

- **Page** (Handouts tab, `web/public/campaign/table.js`): the DM gets a form (title, text, picture, Everyone or ticked players) and, on each handout, who got it, "Change who gets it" and "Take back". Players see the handouts given to them, newest first (the text formatted as Markdown, §3.3); a new one arrives live (on the campaign's live stream) and puts a count on the tab until it's opened. A picture is shown smaller; a click shows it full width.
- **Server** (`src/table/handouts.js`): `to` is "everyone" (everyone in the campaign, including people who join later) or user ids, all checked to be in the campaign. Players never see handouts not given to them, their pictures, or who else got one. Taking one back hides it from everyone (players' pages drop it live); the archive keeps it.
- **Archive:** the picture as uploaded and `handouts/<id>/changes.jsonl` (the whole handout after each change); restore takes the last line.
- **Archivist:** new, changed and taken-back handouts go to the archivist between sessions (§5.2) with who got them: their text, and what the AI read in the picture (writing word for word, then what it shows; owner's request, 2026-10-10). The archivist treats both as known only by the players who got it. The reading isn't stored; a rebuild reads the pictures again.

## 6.8 Rests and hit dice

Owner's request (2026-10-09): "a long rest and short rest feature. And a way to spend hit die." Also needed for merchants restocking "every x number of long rests". Defaults picked by Claude: 5e rules for the group's edition; the DM calls long rests for the party; players take short rests and spend hit dice themselves, rolled through the dice roller.

- **Rules** (`shared/sheet.js`: `hitDicePool`, `hitDice`, `spendHitDie`, `shortRest`, `longRest`, all pure, the server applies them):
  - **Hit dice** are kept per die size: `hit_dice_spent` `{ "10": 2, "6": 1 }` (replaces the single `hit_dice_used` number; an old sheet's number is counted from the biggest die down). The pool is read from the Hit dice box, so a typed value ("5d8") counts. Sizes d4 to d12 and d20.
  - **Spending one:** roll the die plus the Constitution modifier; regain that many hit points (never fewer than none), up to the maximum. A blank Current hit points counts as full.
  - **Short rest:** Pact Magic slots come back, and class features that come back on a short rest (§6.4: all of them, or one for the 2024 rows that say so, like Rage, Second Wind and Wild Shape); the player then spends hit dice.
  - **Long rest:** all hit points back, temporary hit points gone, every spell slot, Pact Magic slot and class feature use back (except rows reset by hand), death saves cleared, spent hit dice back: up to half the character's total (at least one), the biggest first, under the **2014** rules; all of them under **2024**. Under 2014 a character at 0 hit points when it starts gets nothing from it. Exhaustion isn't on the sheet, so it isn't touched.
  - **Edition:** the campaign's rules edition (§6.10, `editions.js`): the DM's setting, else `REST_RULES` (2014 or 2024), else the group's Player's Handbook in the books folder (§5.3) when it is exactly one edition, else 2014 (the sheet's own rules are 2014).
- **Players** (Hit dice box on the sheet): a row per die size with ticks (editable by hand, like the slots) and how many are left; **Spend** calls `POST /sheet/hit-dice`, where the server rolls through the roll log (`rolls.js`, so it's shared by the tray's "Who sees my rolls" and the dice animate), applies it and saves the sheet with the reason; **Short rest** calls `POST /sheet/short-rest`. Unsaved typing is saved first. The DM has no sheet, so no hit dice.
- **The DM** (Rest button in the header, `web/public/campaign/rests.js`): ticks for each player (all by default), Short rest and Long rest, which rules apply, and the last rests. `POST /rests` changes every sheet in it (players with no sheet yet are still counted), each saved with the reason ("long rest (called by the DM, 2014 rules)") and `by` the DM, so the archive and the archivist see why.
- **Live:** the rest goes out on the campaign live stream (`rest`) to the players in it and the DM. A player's page shows a note and reloads the sheet (with unsaved changes, saving them meets the newer version and the usual conflict question applies); other windows with the sheet follow (BroadcastChannel).
- **Kept and counted (the hook for other features):** each rest the DM calls is source data, archive first (`rests.jsonl`, one line each: `{ id, kind, at, by, edition, user_ids, skipped }`), mirrored in `rests` (schema v13) and restored. In the server, `rests.events` emits `'rest'` with the rest and its `campaign_id` after the sheets are saved, and `rests.count(cid, { kind: 'long', since })` says how many long rests have been called after a time, so something that happens "every N long rests" (a merchant restocking) can keep the time it last happened and count, or react to the event. Players' own short rests aren't in the log.
- **Not changed by rests:** NPC and enemy tokens' hit points, item charges (owner, 2026-10-10), and anything the archivist knows. Player character tokens show the sheet's hit points, so they follow (§6.6).
### Giving loot, coins and XP

Gaps audit pick (2026-11-30): the DM couldn't touch a sheet, so loot meant players typing it in. Defaults picked by Claude:

- **The DM** (Give in the top bar, `web/public/campaign/gifts.js`; `POST /gifts`, `sheets/gifts.js` `dmGive`): coins, XP and items (one of the DM's Items, with its numbers, or a typed name and text) to ticked players. Each gets all of it, or with **split** it's shared out: `shareOut` gives leftovers one each to the first ones (items by count, XP); `splitCoins` splits each coin, changes what's left of it into the next smaller coin (pp→gp→sp→cp, ep→sp) and shares the copper. Nothing is lost.
- **A player** (the same button; `POST /sheet/give`, `playerGive`): exactly the coins they pick (no change made) and inventory lines with a count, to another player. The lines move whole (charges used, notes), not equipped or attuned, joined to the other's line with the same item or name. Both sheets are saved together, so the same coins can't go twice.
- **XP** is the sheet's XP text read as a number ("1,200"; words count as 0) plus the gift. Nothing about levels changes (levelling up is §6.4's).
- **Record:** no new table; each sheet is saved with a reason ("given by the DM: 120 gp, Longsword, 300 XP (the goblin hoard)", "gave Lyra 10 gp", "given by Thorin: …"), archive first, which the archivist reads between sessions like any sheet change.
- **Live:** `gift` `{from, text, reason}` to the player who got it (a note); their `sheet` event reloads the sheet.

## 6.10 Campaign settings

Owner (2026-10-09): "the campaign setting should have an option to ignore weight limits."

- The DM's **Campaign settings** in the top bar's account menu (players don't have it) opens Campaign settings. It holds two settings. **Rules edition** (owner, 2026-10-09; built 2026-10-10): 2014 rules, 2024 rules, or not chosen (the default: `REST_RULES`, else the edition of the group's Player's Handbook in the books folder, else 2014; the dialog says which that is now). Rests (§6.8), Ask's rules answers (§5.3) and lookups in the books (spells, stat blocks, Find online, items: that edition's books first, then any) follow it, through `editions.js`. The character sheet's own rules stay 2014 whatever it says (later, §6.3). **Weight limits**: carrying capacity (default), variant encumbrance, or ignore weight limits (§6.4). **Attacks from the map** (2026-10-22, §6.6): on or off (on by default), whether damage from players' attacks waits for the DM's OK, and whether players see the AC they rolled against (`attacks: { on, damage: auto | dm, show_ac }`, `normalizeAttackSettings`). **Levelling up** (2026-10-28, §6.4): who starts a level up, `level_up: player | dm` (players when they're ready, the default; or only once the DM gives them a level), and the party's levels with Give a level, Take back and Give everyone a level.
- **Your own backgrounds** (`backgrounds`, `shared/src/backgrounds.js` `normalizeCustomBackgrounds`; up to 50): name, skills, tools, languages, equipment, gold, a feature (2014-style) and/or three abilities and an origin feat (2024-style). Made, edited and removed in Campaign settings; every player's sheet suggests them live (§6.4 Backgrounds). Removing one leaves sheets that took it as they are.
- Kept per campaign (`campaign_settings`, `shared/src/settings.js` `normalizeSettings`), archived as `settings.json` with history, restored on start-up. `PATCH /campaigns/:cid/settings` (DM); everyone gets them with their campaigns (`GET /me`, `GET /campaigns/:cid`) and hears changes live (`settings` on the campaign's live stream), so sheets work themselves out again at once. The server uses them wherever it works a sheet out (token speed on maps, the DM's equipped view, the archivist's sheet text).

## The next session (gaps list, 2026-11-30)

When the group plays next and who's coming. Kept in the campaign's settings as `next_session` (`shared/settings.js` `normalizeNextSession`: `{ at, where, note, replies }` or null), so it's archived with `settings.json`'s history and reaches every page live (`settings` on the live stream).

- **The DM** sets or clears it with `PATCH /campaigns/:cid/settings` `{ next_session: { at, where?, note? } | null }`; `at` is an ISO time with an offset (the DM's browser turns its local date and time into one). A different `at` clears the replies; the same time keeps them.
- **Players** answer with `PUT /campaigns/:cid/next-session/reply` `{ reply: 'yes' | 'maybe' | 'no' | null }` (only their own). `GET /campaigns/:cid/next-session` gives it with the players' names (any member: who's in the party isn't secret).
- **Page** (`campaign/next-session.js`): a 📅 button in the top bar, always for the DM, for players only while a date is set (and not more than 12 hours past), showing the date and underlined until they answer; its dialog shows when, where, the note and each player's answer, the player's three buttons, and the DM's form. Not built: reminders, repeating dates, and the archivist hearing who came (attendance already comes from the transcript).

## The compendium (gaps list, 2026-12-01)

Everyone (players and the DM) browses the SRD 5.1 (2014 rules) without asking Ask: spells, monsters, magic items, equipment, conditions and rules sections. No AI, no books, the same for everyone, so no privacy filtering beyond being in the campaign.

- **Data:** spells from `server/src/sheets/srd-spells.json` (the sheet's lookup); the rest from `server/src/compendium/srd-compendium.json`, built from 5e-bits/5e-database (MIT; SRD text CC BY 4.0) by `node scripts/compendium/build.js <downloads>`. Each entry is `{ name, line, md }`; monsters' "+4 to hit" and "(2d6 + 2)" and equipment's damage are inline rolls (dice.md).
- **Server** (`compendium/index.js`, `routes/compendium.js`): `GET /campaigns/:cid/compendium?kind=&q=&text=1` searches names (every word), with `text=1` the entries' text too (names first); `GET …/compendium/:kind/:name` gives one entry's Markdown. Loaded on first use.
- **Page** (`campaign/compendium.js`): ⚙ → **Compendium**: the six parts as tabs with counts, a search box (and "In the text too"), spells grouped by level, the entry beside the list (on a phone, one then the other). Dice in an entry roll.
- **Not built:** the 2024 SRD, the DM hiding parts (monsters) from players, the DM's own creatures and items in it (they're in the wiki and Bestiary), opening an entry from elsewhere (a condition's name on the sheet).

## The table chat (gaps list, 2026-12-01)

A chat inside the app (Discord covers it for most groups, but whispers to the DM and rolls in a message are handier here).

- **Who sees what** (`server/src/table/chat.js` `canSeeChat`): a message to everyone, everyone in the campaign; a whisper (`to`: one person in the campaign, never yourself), its sender, whoever it's to and the DM (the DM sees every whisper, as in Roll20 and Foundry). Players can whisper to the DM or another player; the DM to anyone. Enforced in `GET …/chat` and on the live stream (`chat` events).
- **Kept:** source data, archive first (`chat.jsonl`, `{ id, user_id, to, text, sent_at }`), mirrored in `chat_messages`, restored on start-up. Up to 2,000 characters a message; the page loads the last 200.
- **Archivist:** doesn't get the chat (like dice rolls). An open question for the owner whether it should (whispers would be known only by their sender, reader and the DM).
- **Page** (`campaign/table-chat.js`): a 💬 **Chat** button in the top bar opens a panel (the dice tray's frame): the messages (yours on the right, whispers dashed, the DM's name in the accent colour), a box (Enter sends, Shift+Enter a new line) and Everyone or "Whisper to …". Messages are Markdown, so `[[1d20+3]]` is an inline roll. With the panel shut, a new message from someone else counts on the button and pops up briefly.
- **Not built:** editing or deleting a message, sending a roll's result into the chat, a chat beside the map.

## Downtime and crafting (gaps list, 2026-12-01)

Days between adventures and what characters spend them on. Rules in `shared/src/downtime.js`; kept on the character sheet as `downtime: { days, projects: [{ id, name, kind, goal_days, done_days, cost_gp, spent_gp, notes, finished }] }` (`normalizeDowntime`), so it's versioned and archived with the sheet.

- **Kinds and presets** (`projectPreset`): crafting from the item's price (2014 PHB: 5 gp of progress a day; 2024: 10 gp; materials half the price), training 250 days and 250 gp (PHB 2014), research, work and other with no preset. The campaign's edition picks the crafting rate. Nothing is locked: days, goals and gold are all editable on the sheet.
- **Spending** (`spendDays`, `POST /campaigns/:cid/sheet/downtime/spend { project, days, pay }`, players): never more days than banked or than the project still needs; the gold for those days is its cost shared over its days (`dayCost`); with `pay` it comes out of the coins (`payCoins`; 400 if they can't). Saved with a reason ("downtime: 2 days on Craft a longsword (paid 6 gp)").
- **The DM gives days** (`POST /campaigns/:cid/downtime { days, to, reason }`): each chosen player's sheet banks them (saved with the reason and `by` the DM); players without a sheet are skipped. In the Rest dialog's Downtime row (`campaign/rests.js`).
- **Page:** the Downtime box on the sheet's Features tab (`sheet/downtime.js`).
- **Not built:** XGtE's downtime activities (carousing, crime, pit fighting, buying magic items with rolls and complications), lifestyle expenses, downtime days moving the in-game clock, the archivist hearing about projects beyond the sheet's saved reason.
