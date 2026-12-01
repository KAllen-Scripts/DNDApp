/**
 * The DM's wiki text, read the same way on the server (which filters it for
 * each person) and on the page (which draws it for the DM).
 *
 * A section's text is Markdown with two additions:
 *   [[Page name]] or [[Page name|shown text]]   a link to another page, by its title or one of its aliases
 *   :::for Thorin, Mira   ...   :::           only for those players (character or account names)
 *   :::dm                 ...   :::           only for the DM
 * A block runs from its opening line to a line that is only ":::" (or to the
 * end of the section, if it's never closed). Blocks don't nest.
 *
 * Who something is available to is an audience: null (everyone in the
 * campaign), or a list of user ids ([] = only the DM, who sees everything).
 * The narrowest one wins: a block in a section of a page is available to
 * the players all three allow.
 */

// Dice in double brackets ([[2d6+3]], [[1d20+5|Longsword]]) are an inline roll (page/markdown.js), not a link.
const DIE = String.raw`(?:\d*\s*[dD]\s*(?:\d+|%)(?:\s*(?:min|ro)\s*\d+)*|\d+)`;
const ONLY_DICE = String.raw`(?=[^\]|\n]*[dD])\s*[+-]?\s*${DIE}(?:\s*[+-]\s*${DIE})*\s*(?:\||\]\])`;
export const LINK_RE = new RegExp(String.raw`\[\[(?!${ONLY_DICE})([^\]|\n]+)(?:\|([^\]\n]+))?\]\]`, 'g');

/**
 * `[[!Clue title]]` puts a page's text (a clue, stage 7a) where it's written. Who sees it is the clue page's own
 * business, so revealing the clue once reveals it everywhere it's embedded; a viewer who can't see it gets nothing.
 */
export const EMBED_RE = /\[\[!([^\]|\n]+)\]\]/g;

/**
 * Live embeds (stage 9a): `[[creature:Goblin boss]]`, `[[item:…]]`, `[[merchant:…]]`, `[[handout:…]]`,
 * `[[map:…]]` show the app's own thing, live, by its name. They're never links to wiki pages.
 */
export const APP_EMBED_RE = /\[\[(creature|item|merchant|handout|map):([^\]|\n]+)\]\]/gi;
const isAppEmbed = (name) => /^(creature|item|merchant|handout|map):/i.test(String(name).trim());

/** The live embeds in a text: [{ kind, name }] (no duplicates). */
export function appEmbeds(text) {
  const out = new Map();
  for (const m of String(text ?? '').matchAll(APP_EMBED_RE)) out.set(`${m[1].toLowerCase()}:${wikiKey(m[2])}`, { kind: m[1].toLowerCase(), name: m[2].trim() });
  return [...out.values()];
}
export const embedNames = (text) => [...new Set([...String(text ?? '').matchAll(EMBED_RE)].map((m) => m[1].trim()))];
/** A text without its embeds (search, the AI, excerpts: the embedded page speaks for itself). */
export const unembed = (text) => String(text ?? '').replace(EMBED_RE, '');

const OPEN_RE = /^\s*:::\s*(for|dm)\b(.*)$/i;
const CLOSE_RE = /^\s*:::\s*$/;

/**
 * A section's text as pieces: { text, block: null | { dm: true } | { names: [..] } }.
 * Plain text between blocks has block null.
 */
export function wikiPieces(text) {
  const out = [];
  let cur = { block: null, lines: [] };
  const push = () => {
    if (cur.lines.length || cur.block) out.push({ text: cur.lines.join('\n'), block: cur.block });
  };
  for (const line of String(text ?? '').split('\n')) {
    const open = cur.block ? null : OPEN_RE.exec(line);
    if (open) {
      push();
      const block = open[1].toLowerCase() === 'dm'
        ? { dm: true }
        : { names: open[2].split(',').map((n) => n.trim()).filter(Boolean) };
      cur = { block, lines: [] };
    } else if (cur.block && CLOSE_RE.test(line)) {
      push();
      cur = { block: null, lines: [] };
    } else {
      cur.lines.push(line);
    }
  }
  push();
  // Blank plain pieces (the space between two blocks) add nothing.
  return out.filter((p) => p.block || p.text.trim());
}

/** The narrowest of two audiences (null = everyone). */
export function narrowest(a, b) {
  if (a == null) return b == null ? null : [...b];
  if (b == null) return [...a];
  return a.filter((id) => b.includes(id));
}

/** Can this viewer see something with this audience? A viewer with seesAll (the DM) sees everything. */
export const canSeeAudience = (viewer, audience) => !viewer || !!viewer.seesAll || audience == null || audience.includes(viewer.userId);

/**
 * An "available to" setting as an audience: 'all' -> null (everyone, or the
 * same as the page for a section), 'dm' -> [], a list of user ids -> itself.
 */
export const audienceOf = (available) => (available === 'all' ? null : available === 'dm' ? [] : Array.isArray(available) ? available.map(Number) : []);

/**
 * The user ids a block's names stand for: players whose character name or
 * account name matches (any case). A name nobody has matches nobody, so the
 * block stays with the DM rather than reaching the wrong person.
 * @param {Array<{ user_id: number, name: string, character_name?: string|null, role: string }>} roster
 */
export function blockAudience(block, roster) {
  if (!block) return null;
  if (block.dm) return [];
  const key = (s) => String(s ?? '').trim().toLowerCase();
  const ids = new Set();
  for (const n of block.names) {
    for (const m of roster) if (m.role !== 'dm' && (key(m.character_name) === key(n) || key(m.name) === key(n))) ids.add(m.user_id);
  }
  return [...ids];
}

/** The names in a page's blocks that match nobody in the roster (so the DM can be told). */
export function unknownBlockNames(texts, roster) {
  const out = new Set();
  for (const text of texts) {
    for (const p of wikiPieces(text)) {
      for (const n of p.block?.names ?? []) if (!blockAudience({ names: [n] }, roster).length) out.add(n);
    }
  }
  return [...out];
}

/** The page names a text links to, as written (no duplicates). */
export function wikiLinks(text) {
  // An embed ([[!Clue]]) links its page too.
  return [...new Set([...String(text ?? '').matchAll(LINK_RE)].filter((m) => !isAppEmbed(m[1])).map((m) => m[1].trim().replace(/^!\s*/, '')))];
}

/** A text with its [[links]] as plain words (for the AI and for search). */
export const unlink = (text) => unembed(text).replace(APP_EMBED_RE, (_, kind, name) => name.trim()).replace(LINK_RE, (_, name, shown) => (shown ?? name).trim());

/** Lower case with spaces squeezed, for matching page titles and aliases. */
export const wikiKey = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

// ---------- pictures ----------

/**
 * A picture in a section's text: ![caption](picture:<id>), where the id is
 * one of the wiki's pictures (src/wiki-pictures.js). After the caption, "|"
 * and a place says where it goes: ![The mill at dusk|right](picture:…).
 * A picture inside a `:::dm` or `:::for` block, or in a section only some
 * players get, goes only where the text around it goes.
 */
export const PICTURE_RE = /!\[([^\]\n]*)\]\(picture:([a-f0-9]{10})\)/g;
export const isPictureId = (id) => /^[a-f0-9]{10}$/.test(String(id ?? ''));

/** A picture's alt text as { caption, place } ("Mill|right" -> { caption: 'Mill', place: 'right' }). */
export function pictureAlt(alt) {
  const m = /^(.*)\|\s*(left|right|wide|small)\s*$/i.exec(String(alt ?? ''));
  return m ? { caption: m[1].trim(), place: m[2].toLowerCase() } : { caption: String(alt ?? '').trim(), place: '' };
}

/** The picture ids a text shows (no duplicates). */
export function wikiPictures(text) {
  return [...new Set([...String(text ?? '').matchAll(PICTURE_RE)].map((m) => m[2]))];
}

/** A text with its pictures as words (for the AI and for search): "[picture: The mill at dusk]". */
export const unpicture = (text) => String(text ?? '').replace(PICTURE_RE, (_, alt) => {
  const { caption } = pictureAlt(alt);
  return caption ? `[picture: ${caption}]` : '[picture]';
});

/** Every picture a page uses: its main picture, banner, gallery and the pictures in its text. */
export function pagePictureIds(page) {
  const ids = new Set();
  for (const p of [page?.picture, page?.banner, ...(page?.gallery ?? [])]) if (p?.id) ids.add(p.id);
  for (const s of page?.sections ?? []) for (const id of wikiPictures(s.text)) ids.add(id);
  return [...ids];
}

// ---------- kinds ----------

/**
 * Kinds are free text; these families give a page its icon, colour and the
 * usual "at a glance" facts (an infobox), like World Anvil's and Kanka's
 * article templates. Anything else is "other".
 */
export const KIND_FAMILIES = {
  person: { label: 'People', icon: '☺', words: ['npc', 'pc', 'character', 'person', 'people', 'villain', 'ally', 'hero', 'noble', 'merchant'], facts: ['Race', 'Role', 'Where they are', 'Allegiance', 'Status'] },
  place: { label: 'Places', icon: '⌂', words: ['place', 'location', 'city', 'town', 'village', 'region', 'country', 'kingdom', 'dungeon', 'tavern', 'inn', 'building', 'landmark', 'realm', 'plane'], facts: ['Type', 'Region', 'Ruler', 'Population'] },
  faction: { label: 'Factions', icon: '⚑', words: ['faction', 'organisation', 'organization', 'guild', 'cult', 'order', 'house', 'family', 'clan', 'church'], facts: ['Leader', 'Base', 'Goals', 'Allies', 'Enemies'] },
  item: { label: 'Items', icon: '⚱', words: ['item', 'artifact', 'artefact', 'weapon', 'relic', 'treasure', 'object'], facts: ['Type', 'Rarity', 'Owner', 'Where it is'] },
  creature: { label: 'Creatures', icon: '☠', words: ['creature', 'monster', 'beast', 'race', 'species'], facts: ['Type', 'Habitat', 'Danger'] },
  quest: { label: 'Quests', icon: '✦', words: ['quest', 'mission', 'job', 'plot', 'hook', 'mystery', 'clue', 'arc'], facts: ['Given by', 'Status', 'Reward'] },
  session: { label: 'Sessions', icon: '☾', words: ['session', 'recap', 'log', 'adventure'], facts: ['Played on', 'Where', 'Who was there'] },
  lore: { label: 'Lore', icon: '❧', words: ['lore', 'history', 'legend', 'myth', 'religion', 'deity', 'god', 'magic', 'event', 'era'], facts: ['When', 'Related to'] },
  other: { label: 'Other', icon: '❦', words: [], facts: [] },
};

/**
 * Session prep (stage 7b): a page of kind "session plan" is a prep page (from the Session plan template). The open
 * one is the newest whose Played fact is still empty: what the DM is preparing for next. An arc is a page of kind
 * "arc", with its quests and sessions inside it.
 */
export const PREP_KIND = 'session plan';
export const isPrepPage = (p) => wikiKey(p?.kind) === PREP_KIND;
export const isArcPage = (p) => wikiKey(p?.kind) === 'arc';
export const prepPlayed = (p) => (p?.facts ?? []).some((f) => wikiKey(f.label) === 'played' && String(f.value ?? '').trim());
/** The prep page being prepared now, of the pages given (newest first), or null. */
export const openPrepPage = (pages) => [...pages].filter((p) => isPrepPage(p) && !prepPlayed(p)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] ?? null;

/** The family of a page's kind ("Tavern" -> 'place'). */
export function kindFamily(kind) {
  const k = wikiKey(kind);
  if (!k) return 'other';
  for (const [family, f] of Object.entries(KIND_FAMILIES)) if (f.words.includes(k) || f.words.includes(k.replace(/s$/, ''))) return family;
  for (const [family, f] of Object.entries(KIND_FAMILIES)) if (f.words.some((w) => k.split(/[\s/-]+/).includes(w))) return family;
  return 'other';
}

/**
 * Truth and rumour (docs/notes/wiki-space.md): every section, fact and picture caption has a canon.
 * 'true' (the default) it's so; 'rumour' heard, not confirmed; 'false' the players believe it but it isn't so (the DM
 * can write the truth beside it); 'planned' the DM's prep, never a player's, whatever it's available to; 'told' a
 * player's account (their character's lore) until the DM confirms or denies it.
 */
export const CANONS = ['true', 'rumour', 'false', 'planned', 'told'];

export const normalizeCanon = (c) => (CANONS.includes(c) ? c : 'true');

/** What a player is told a part's canon is: a falsehood is only ever a rumour to them. */
export const playerCanon = (c) => (c === 'false' ? 'rumour' : normalizeCanon(c));

/**
 * The marker Ask and search put before a part: '' for a true one. `forDm` adds the truth of a falsehood and marks
 * planned parts; `owner` is the account's teller's name.
 */
export function canonMarker(canon, { forDm = false, truth = '', owner = '' } = {}) {
  const c = forDm ? normalizeCanon(canon) : playerCanon(canon);
  if (c === 'rumour') return '[rumour]';
  if (c === 'told') return `[${owner ? `${owner}'s` : "a player's"} account]`;
  if (c === 'false') return `[false: the players believe this. Truth: ${truth.trim() || '(not written)'}]`;
  if (c === 'planned') return "[planned: the DM's prep, not yet in play]";
  return '';
}

// ---------- relationships (wiki space stage 3c) ----------

/**
 * A fact that links another page is a relationship ("Rival: [[Lord Vex]]"): its label says what it is, and its tone
 * how it feels, for the Web's lines. A fact keeps `tone` only when the DM chose one; otherwise it's guessed from the
 * label.
 */
export const TONES = ['friendly', 'neutral', 'hostile'];

/** The pages a fact links to, as written. */
export const factLinks = (fact) => wikiLinks(fact?.value);

const TONE_WORDS = {
  hostile: ['enemy', 'enemies', 'rival', 'rivals', 'nemesis', 'foe', 'foes', 'hunted by', 'hunts', 'hates', 'hated by', 'at war', 'war with', 'killed', 'killer', 'murdered', 'betrayed', 'betrayer', 'wants dead', 'feud', 'opposes', 'opposed by', 'threat', 'captor', 'captured by', 'victim'],
  friendly: ['ally', 'allies', 'friend', 'friends', 'patron', 'mentor', 'student', 'apprentice', 'loves', 'lover', 'married', 'spouse', 'wife', 'husband', 'partner', 'protector', 'protects', 'serves', 'servant', 'member of', 'leader of', 'led by', 'leader', 'member', 'owes', 'trusts', 'sworn to', 'parent', 'mother', 'father', 'child', 'son', 'daughter', 'sibling', 'brother', 'sister', 'family', 'employer', 'employs', 'works for', 'guards', 'follower', 'devotee', 'worships'],
};

/** A relationship's tone from its label: 'friendly', 'hostile' or 'neutral'. */
export function guessTone(label) {
  const words = ` ${String(label ?? '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  for (const tone of ['hostile', 'friendly']) if (TONE_WORDS[tone].some((w) => words.includes(` ${w} `))) return tone;
  return 'neutral';
}

/** The tone a fact is drawn with: the DM's choice, or the guess. */
export const factTone = (fact) => (TONES.includes(fact?.tone) ? fact.tone : guessTone(fact?.label));

/**
 * A player character's page (stage 6b) shows parts of its player's sheet, drawn live from the sheet and never
 * copied into the wiki. The sheet is private to its player: the DM and the player always see these parts; the
 * other players only the ones the player shares (`sheet_share` on the page).
 */
export const SHEET_PARTS = [
  { key: 'basics', label: 'Race, class and level' },
  { key: 'appearance', label: 'Appearance' },
  { key: 'backstory', label: 'Backstory' },
  { key: 'allies', label: 'Allies and organisations' },
];
const SHEET_KEYS = SHEET_PARTS.map((p) => p.key);

export const normalizeSheetShare = (v) => SHEET_KEYS.filter((k) => Array.isArray(v) && v.includes(k));

/** The parts of a sheet for its character's page, only `keys`: { facts: [{ part, label, value }], sections: [{ part, heading, text }] }. */
export function sheetParts(sheet, keys = SHEET_KEYS) {
  const want = new Set(keys);
  const facts = [];
  const sections = [];
  const text = (v) => String(v ?? '').trim();
  if (want.has('basics')) {
    const classes = (sheet?.classes ?? []).filter((c) => text(c.name));
    if (text(sheet?.race)) facts.push({ part: 'basics', label: 'Race', value: text(sheet.race) });
    if (classes.length) {
      facts.push({ part: 'basics', label: classes.length > 1 ? 'Classes' : 'Class', value: classes.map((c) => `${text(c.name)}${text(c.subclass) ? ` (${text(c.subclass)})` : ''}${classes.length > 1 ? ` ${c.level || 1}` : ''}`).join(', ') });
      facts.push({ part: 'basics', label: 'Level', value: String(classes.reduce((n, c) => n + (Number(c.level) || 1), 0)) });
    }
  }
  if (want.has('appearance')) {
    const looks = [['Age', 'age'], ['Height', 'height'], ['Weight', 'weight'], ['Eyes', 'eyes'], ['Skin', 'skin'], ['Hair', 'hair']]
      .filter(([, k]) => text(sheet?.[k])).map(([label, k]) => ({ part: 'appearance', label, value: text(sheet[k]) }));
    facts.push(...looks);
    if (text(sheet?.appearance)) sections.push({ part: 'appearance', heading: 'Appearance', text: text(sheet.appearance) });
  }
  if (want.has('backstory') && text(sheet?.backstory)) sections.push({ part: 'backstory', heading: 'Backstory', text: text(sheet.backstory) });
  if (want.has('allies') && text(sheet?.allies)) sections.push({ part: 'allies', heading: 'Allies and organisations', text: text(sheet.allies) });
  return { facts, sections };
}
