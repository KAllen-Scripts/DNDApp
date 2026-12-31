---
name: check-books
description: Read the group's D&D rulebooks for rules the app is missing or has wrong, starting with books that are new. Use when Kenny adds a book to the DND books folder, says there are new books, or asks to check the books or the rules against them.
argument-hint: "[nothing: new books only | a book's name | an area, e.g. movement | all]"
---

# Check the books

Kenny (2026-12-31): "a task/workflow/whatever you call them that will read through all the books we have for any updates to the rules, in case new books are added."

What was asked for: `$ARGUMENTS`

The books are PDFs in `../DND books`. `docs/notes/books-ledger.json` says which book has been read for which area of the app, and which files hold each area. **Never change, move or copy anything in the book folder, and never put a book's text in the repo:** short summaries in our own words, with the page.

## 1. What to read

Run `node scripts/books.js`. Then:

- **Nothing asked for:** the books that are `new` or `changed`, for every area. If there are none, say so, list what's only partly read in one line per area, and stop.
- **A book:** that book, for the areas it hasn't been read for.
- **An area** (a key in the ledger's `areas`): every book not read for it.
- **all:** every book and area not read yet. This is a lot of reading. First say how many books and areas it is, and that a whole book is roughly 100,000 to 500,000 tokens, and ask Kenny whether to do it all or a part. He has 5-hour and weekly limits.

A new book also gets a tick in `docs/notes/5e-book-checklist.md`.

## 2. Read, one book at a time

For each book, start one `book-reader` worker (`.claude/agents/book-reader.md`), giving it the book's name, the areas, and a new empty folder in your scratchpad for the text. One at a time, so a limit reached part way loses one book and not five. Start it only for this: Kenny asked for these workers by asking for this check.

It writes `docs/notes/books/<book>.md`: what the app has wrong, what it's missing, and what's optional.

## 3. Check what it found

Before changing code, look at each finding yourself: open the page it names and the code it names. A worker can misread a table, or miss that the app does it somewhere else. Drop what doesn't hold up, and say so in the notes file.

Both editions are in play. A 2024 rule doesn't replace a 2014 one: the campaign's edition decides. Mark what each finding is for.

## 4. Put it in

- **Wrong in the app:** fix it, with a `regression: …` test and a row in docs/regressions.md (AGENTS.md).
- **Missing, and small** (a race, a feat, a subclass, a background, an item, a number): add it the way its neighbours in that file are done, with a test.
- **Missing, and big, or a rule that changes how the table plays:** don't build it. Put it in HANDOFF.md's Next steps, and ask Kenny in one plain question with your suggestion.
- **Optional rules:** list them as ideas for modules (`shared/src/module-catalogue.js`); build one only if asked.

One PR per book, merged once `npm test` passes, with the usual docs (the guide, docs/features.md, HANDOFF). Only then tick it off: `node scripts/books.js done "<book>" <areas>`, and update `docs/notes/books-worked-through.md` if it touched classes, races or backgrounds. A book that was only partly read is ticked off only for the areas that were.

## 5. Tell Kenny

In plain words, short: which books were read, what changed in the app, what needs his decision, and what couldn't be read or checked.
