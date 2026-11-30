/**
 * Markdown (with some HTML) from the AI or the archivist -> safe HTML, the
 * same way everywhere: answers, stat blocks, records. The text can quote
 * transcripts or the web, so it's never trusted: nothing that runs, loads,
 * links out or restyles the page gets through.
 */
import { marked } from '/vendor/marked.js';
import DOMPurify from '/vendor/purify.js';
import { parseRoll } from '/shared/dice.js';

const SAFE_HTML = {
  ALLOWED_TAGS: [
    'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'small', 'sub', 'sup', 'code', 'pre', 'blockquote',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
    'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col',
    'div', 'span', 'section', 'details', 'summary',
  ],
  ALLOWED_ATTR: ['class', 'colspan', 'rowspan', 'scope', 'align', 'start', 'open'],
};

// Markdown that's still streaming can end mid-table or mid-tag; marked and the sanitiser cope with both.
marked.use({ gfm: true, breaks: true });

/** Markdown -> a sanitised DocumentFragment, with any [[2d6]] as a button that rolls it. */
export const markdownFragment = (text) => inlineRolls(DOMPurify.sanitize(marked.parse(text.trim()), { ...SAFE_HTML, RETURN_DOM_FRAGMENT: true }));

/**
 * Inline rolls: dice in double brackets ([[2d6+3]], or [[1d20+5|Longsword]]
 * to name it) anywhere Markdown is shown (the wiki, handouts, stat blocks,
 * items, answers) become a button; dice/dice.js rolls it on a click (Shift
 * for advantage, Alt for disadvantage), on the server like any other roll.
 * Not inside code. Brackets that aren't dice stay as they are.
 */
const ROLL_RE = /\[\[([^\]|\n]{1,100})(?:\|([^\]\n]{1,80}))?\]\]/g;
export function inlineRolls(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.includes('[[') && !n.parentElement?.closest('code, pre')) nodes.push(n);
  for (const node of nodes) {
    const text = node.nodeValue;
    const parts = [];
    let last = 0;
    for (const m of text.matchAll(ROLL_RE)) {
      let notation;
      try { notation = parseRoll(m[1]).notation; } catch { continue; }
      parts.push(text.slice(last, m.index), rollButton(notation, m[2]?.trim()));
      last = m.index + m[0].length;
    }
    if (!parts.length) continue;
    parts.push(text.slice(last));
    node.replaceWith(...parts.filter((p) => p !== ''));
  }
  return root;
}

/** The button for an inline roll (dice/dice.js listens for clicks on .inline-roll). */
export function rollButton(notation, label = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'inline-roll';
  b.dataset.roll = notation;
  if (label) b.dataset.label = label;
  b.title = `Roll ${notation}${label ? ` (${label})` : ''}. Shift for advantage, Alt for disadvantage.`;
  b.textContent = label ? `${label} (${notation})` : notation;
  return b;
}

/** An element showing markdown, sanitised. */
export function markdownBox(text, attrs = {}) {
  const box = document.createElement('div');
  for (const [k, v] of Object.entries(attrs)) box.setAttribute(k, v);
  box.append(markdownFragment(text));
  return box;
}

/**
 * A text box for Markdown (an item's description, a spell's, Features &
 * traits) that shows the text formatted (tables, bold, lists) until you edit
 * it: click the text or "Edit text" to change it; clicking away (or "Show
 * formatted") shows it formatted again. Empty, it's just the text box.
 * `textarea` keeps working as before (its value, listeners, label).
 * Returns { el, toggle, show(editing) }: el holds the formatted view, the
 * text box and the toggle under them.
 */
export function markdownEditor(textarea, { showLabel = 'Show formatted', cls = '' } = {}) {
  const preview = document.createElement('div');
  preview.className = 'a stat-text md-preview';
  preview.tabIndex = 0;
  preview.title = 'Click to edit';
  const label = textarea.getAttribute('aria-label');
  if (label) preview.setAttribute('aria-label', `${label} (click to edit)`);
  preview.style.setProperty('--md-rows', Number(textarea.getAttribute('rows')) || 4);
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'link small md-toggle';
  const bar = document.createElement('div');
  bar.className = 'md-bar';
  bar.append(toggle);
  const el = document.createElement('div');
  el.className = `md-editor ${cls}`.trim();
  el.append(preview, textarea, bar);

  let editing = false;
  const show = (edit) => {
    const empty = !textarea.value.trim();
    editing = edit || empty;
    textarea.hidden = !editing;
    preview.hidden = editing;
    bar.hidden = empty;
    toggle.textContent = editing ? showLabel : 'Edit text';
    if (!editing) preview.replaceChildren(markdownFragment(textarea.value));
  };
  const edit = () => {
    show(true);
    textarea.focus();
  };
  toggle.addEventListener('click', (e) => {
    e.preventDefault(); // inside a <label>: don't pass the click on
    if (editing) show(false);
    else edit();
  });
  preview.addEventListener('click', (e) => {
    if (e.target.closest?.('.inline-roll')) return; // a roll in the text rolls; it isn't a click to edit
    e.preventDefault();
    if (!String(window.getSelection?.() ?? '')) edit(); // selecting text to copy isn't a click to edit
  });
  preview.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); edit(); }
  });
  textarea.addEventListener('input', () => { bar.hidden = !textarea.value.trim(); });
  // Clicking away shows it formatted again (not when the click is on its own toggle).
  textarea.addEventListener('blur', (e) => { if (editing && e.relatedTarget !== toggle) show(false); });
  show(false);
  return { el, toggle, show };
}
