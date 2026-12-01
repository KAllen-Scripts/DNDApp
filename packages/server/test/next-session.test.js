/**
 * The next session: the DM sets when the group plays next (campaign settings),
 * each player says if they're coming (only their own answer), and a new time
 * clears the answers.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { normalizeNextSession } from '@dndapp/shared/settings.js';

test('next session: the DM sets it, players answer for themselves, a new time clears the answers, the DM clears it', async () => {
  const t = await setup();
  const url = (p = '') => `/campaigns/${t.campaign.id}${p}`;
  try {
    const sam = { as: t.sam.token };
    assert.equal((await t.request('PUT', url('/next-session/reply'), { ...sam, body: { reply: 'yes' } })).statusCode, 400, 'nothing to answer yet');
    assert.equal((await t.request('PATCH', url('/settings'), { ...sam, body: { next_session: { at: '2026-12-05T19:00:00Z' } } })).statusCode, 403, 'only the DM sets it');

    let saved = (await t.request('PATCH', url('/settings'), { body: { next_session: { at: '2026-12-05T19:00:00+00:00', where: 'Discord', note: 'Level 5 by then' } } })).json();
    assert.deepEqual(saved.next_session, { at: '2026-12-05T19:00:00.000Z', where: 'Discord', note: 'Level 5 by then', replies: {} });

    const got = (await t.request('GET', url('/next-session'), sam)).json();
    assert.equal(got.next_session.where, 'Discord');
    assert.deepEqual(got.players.map((p) => [p.name, p.character_name]), [['Alex', 'Lyra'], ['Sam', 'Thorin']], 'players only, with their names');

    saved = (await t.request('PUT', url('/next-session/reply'), { ...sam, body: { reply: 'yes' } })).json();
    saved = (await t.request('PUT', url('/next-session/reply'), { as: t.alex.token, body: { reply: 'maybe' } })).json();
    assert.deepEqual(saved.next_session.replies, { [t.sam.id]: 'yes', [t.alex.id]: 'maybe' });
    assert.equal((await t.request('PUT', url('/next-session/reply'), { ...sam, body: { reply: 'perhaps' } })).statusCode, 400);
    saved = (await t.request('PUT', url('/next-session/reply'), { ...sam, body: { reply: null } })).json();
    assert.deepEqual(saved.next_session.replies, { [t.alex.id]: 'maybe' }, 'taking an answer back');

    // The same time with a new note keeps the answers; a new time clears them.
    saved = (await t.request('PATCH', url('/settings'), { body: { next_session: { at: '2026-12-05T19:00:00Z', note: 'Bring snacks' } } })).json();
    assert.deepEqual(saved.next_session.replies, { [t.alex.id]: 'maybe' });
    saved = (await t.request('PATCH', url('/settings'), { body: { next_session: { at: '2026-12-06T19:00:00Z' } } })).json();
    assert.deepEqual(saved.next_session.replies, {});
    assert.equal((await t.request('PATCH', url('/settings'), { body: { next_session: { at: 'Friday' } } })).statusCode, 400);

    saved = (await t.request('PATCH', url('/settings'), { body: { next_session: null } })).json();
    assert.equal(saved.next_session, null);
  } finally {
    await t.cleanup();
  }
});

test('next session: a saved value is cleaned (bad times and answers dropped)', () => {
  assert.equal(normalizeNextSession({ at: 'soon' }), null);
  assert.equal(normalizeNextSession(null), null);
  assert.deepEqual(normalizeNextSession({ at: '2026-12-05T19:00:00Z', where: '  Discord ', replies: { 3: 'yes', x: 'yes', 4: 'later' } }), { at: '2026-12-05T19:00:00.000Z', where: 'Discord', note: '', replies: { 3: 'yes' } });
});
