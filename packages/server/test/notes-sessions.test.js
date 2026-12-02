/**
 * Sessions built from players' notes only (docs/notes/notes-only-sessions.md):
 * nobody recorded the game, so the archivist reads that day's notes and map
 * events. A transcript uploaded later reads the session again, with it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, createFakeLLM, fakeEmbedder, SAMPLE } from './helpers.js';
import { createContext } from '../src/context.js';

test('notes-only session: a player builds a session from their notes; restored from the archive; a later transcript reads it again', async () => {
  const prompts = [];
  const t = await setup({ llm: createFakeLLM({ archivist: async ({ prompt }) => { prompts.push(prompt); return 'ok'; } }) });
  const cid = t.campaign.id;
  const url = (p) => `/campaigns/${cid}${p}`;
  try {
    await t.request('POST', url('/notes'), { as: t.sam.token, body: { text: 'We met a hermit called Odo at the bridge', session_date: '2026-10-08' } });

    assert.equal((await t.request('POST', url('/sessions/from-notes'), { body: { played_on: '2026-10-09' } })).statusCode, 400, 'no notes that day');
    assert.equal((await t.request('POST', url('/sessions/from-notes'), { as: t.alex.token, body: { played_on: '2026-10-08' } })).statusCode, 403, 'Alex wrote no notes that day');

    const res = await t.request('POST', url('/sessions/from-notes'), { as: t.sam.token, body: { played_on: '2026-10-08' } });
    assert.equal(res.statusCode, 201);
    assert.equal(res.json().session.number, 1);
    assert.ok(res.json().job);
    await t.jobs.idle();

    const s = (await t.request('GET', url('/sessions/1'))).json();
    assert.equal(s.session.status, 'ready');
    assert.deepEqual(s.attendees.map((a) => a.name).sort(), ['Kenny', 'Sam'], 'note-takers and the DM, not Alex');
    assert.match(prompts[0], /didn't record this session/);
    assert.match(prompts[0], /hermit called Odo/);
    assert.deepEqual((await t.request('GET', url('/sessions/1/transcript'))).json(), []);

    const meta = JSON.parse(fs.readFileSync(path.join(t.paths.archive, t.campaign.slug, 'sessions', '0001', 'meta.json'), 'utf8'));
    assert.deepEqual([meta.played_on, meta.sha256, meta.source], ['2026-10-08', null, 'notes']);

    // Back after losing the database: still a notes-only session.
    const ctx = await createContext({ config: t.config, paths: { archive: t.archive.root, db: path.join(t.dir, 'fresh.sqlite'), models: path.join(t.dir, 'models') }, llm: createFakeLLM(), embedder: fakeEmbedder, log: { error() {} } });
    try {
      const fresh = ctx.db.prepare('SELECT s.number, s.played_on, s.checksum FROM sessions s JOIN campaigns c ON c.id = s.campaign_id WHERE c.slug = ?').all(t.campaign.slug);
      assert.deepEqual(fresh.map((r) => ({ ...r })), [{ number: 1, played_on: '2026-10-08', checksum: '' }]);
    } finally {
      ctx.jobs.stop();
      ctx.db.close();
    }

    // The recording turns up after all: the session is read again with it.
    const up = await t.request('POST', url('/sessions'), { body: { number: 1, played_on: '2026-10-08', transcript: SAMPLE } });
    assert.equal(up.statusCode, 201);
    assert.ok(up.json().job, 'read again');
    await t.jobs.idle();
    assert.equal(prompts.length, 2);
    assert.doesNotMatch(prompts[1], /didn't record/);
    const meta2 = JSON.parse(fs.readFileSync(path.join(t.paths.archive, t.campaign.slug, 'sessions', '0001', 'meta.json'), 'utf8'));
    assert.match(meta2.sha256, /^[0-9a-f]{64}$/);
    assert.equal((await t.request('POST', url('/sessions/from-notes'), { as: t.sam.token, body: { played_on: '2026-10-08' } })).statusCode, 400, 'it has a transcript now');
  } finally {
    await t.cleanup();
  }
});
