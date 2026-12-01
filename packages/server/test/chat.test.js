/**
 * The table chat: messages to everyone and whispers. A whisper reaches only
 * its sender, whoever it's to and the DM; everything is archived and restored.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, createFakeLLM, fakeEmbedder } from './helpers.js';
import { createContext } from '../src/context.js';

test('chat: everyone sees table messages; a whisper only its sender, its reader and the DM; archived', async () => {
  const t = await setup();
  const url = `/campaigns/${t.campaign.id}/chat`;
  const send = (who, body) => t.request('POST', url, { as: who.token, body });
  const seen = async (token) => (await t.request('GET', url, { as: token })).json().messages.map((m) => m.text);
  try {
    const hello = (await send(t.sam, { text: '  Hello table  ' })).json();
    assert.equal(hello.text, 'Hello table');
    assert.equal(hello.name, 'Thorin');
    assert.equal(hello.to, null);

    const whisper = (await send(t.sam, { text: 'I pocket the gem', to: t.dm.id })).json();
    assert.equal(whisper.to_name, 'the DM');
    await send(t.alex, { text: 'psst Thorin', to: t.sam.id });

    assert.deepEqual(await seen(t.sam.token), ['Hello table', 'I pocket the gem', 'psst Thorin']);
    assert.deepEqual(await seen(t.alex.token), ['Hello table', 'psst Thorin'], "Alex doesn't see Sam's whisper to the DM");
    assert.deepEqual(await seen(t.dmToken), ['Hello table', 'I pocket the gem', 'psst Thorin'], 'the DM sees every whisper');

    const people = (await t.request('GET', url, { as: t.sam.token })).json().people;
    assert.deepEqual(people.map((p) => p.name).sort(), ['Lyra', 'The DM']);

    assert.equal((await send(t.sam, { text: '   ' })).statusCode, 400);
    assert.equal((await send(t.sam, { text: 'me', to: t.sam.id })).statusCode, 400);
    assert.equal((await send(t.sam, { text: 'who?', to: 99999 })).statusCode, 400);

    const lines = fs.readFileSync(path.join(t.paths.archive, t.campaign.slug, 'chat.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.text, l.to]), [['Hello table', null], ['I pocket the gem', t.dm.id], ['psst Thorin', t.sam.id]]);

    // Back after losing the database.
    const ctx = await createContext({ config: t.config, paths: { archive: t.archive.root, db: path.join(t.dir, 'fresh.sqlite'), models: path.join(t.dir, 'models') }, llm: createFakeLLM(), embedder: fakeEmbedder, log: { error() {} } });
    try {
      const cid = ctx.db.prepare('SELECT id FROM campaigns WHERE slug = ?').get(t.campaign.slug).id;
      assert.deepEqual(ctx.db.prepare('SELECT text FROM chat_messages WHERE campaign_id = ? ORDER BY sent_at').all(cid).map((r) => r.text), ['Hello table', 'I pocket the gem', 'psst Thorin']);
    } finally {
      ctx.jobs.stop();
      ctx.db.close();
    }
  } finally {
    await t.cleanup();
  }
});
