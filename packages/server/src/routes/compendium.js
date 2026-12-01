/**
 * The players' compendium (compendium/index.js): anyone in the campaign
 * browses the SRD's spells, monsters, items, equipment, conditions and rules.
 */
import { z } from 'zod';
import { NotFoundError } from '../store.js';
import { COMPENDIUM_KINDS, COMPENDIUM_SOURCE, createCompendium } from '../compendium/index.js';

export function registerCompendium(app, r) {
  const { access } = r;
  const compendium = createCompendium();
  const Kind = z.enum(Object.keys(COMPENDIUM_KINDS));

  /** ?kind=spells&q=fire&text=1 → { kind, entries: [{ name, line, level?, cr? }], counts, kinds, source }. */
  app.get('/campaigns/:cid/compendium', async (request) => {
    access(request);
    const { kind, q, text } = z.object({ kind: Kind.default('spells'), q: z.string().max(100).default(''), text: z.enum(['0', '1']).default('0') }).parse(request.query ?? {});
    return { kind, entries: compendium.list(kind, { q, text: text === '1' }), counts: compendium.counts(), kinds: COMPENDIUM_KINDS, source: COMPENDIUM_SOURCE };
  });

  /** One entry: { name, line, md } (Markdown). */
  app.get('/campaigns/:cid/compendium/:kind/:name', async (request) => {
    access(request);
    const kind = Kind.parse(request.params.kind);
    const entry = compendium.get(kind, request.params.name);
    if (!entry) throw new NotFoundError(`No ${COMPENDIUM_KINDS[kind].toLowerCase()} entry called "${request.params.name}"`);
    return { kind, name: entry.name, line: entry.line, md: entry.md };
  });
}
