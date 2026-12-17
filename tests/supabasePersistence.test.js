import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { mockPersistence } from './helpers/supabasePersistence.js';
import { createServerClient } from '../netlify/functions/_lib/supabaseClient.js';
import { getRoom, listRooms } from '../netlify/functions/_lib/feedbackStore.js';
import { handler as room, executeFeedbackRoom } from '../netlify/functions/feedback-room.js';
import { handler as admin } from '../netlify/functions/feedback-admin.js';
import { handler as typing } from '../netlify/functions/feedback-typing.js';

const postRoom = (clientId, text) => ({
  httpMethod: 'POST',
  body: JSON.stringify({ clientId, text, isAnonymous: true }),
});

test('independent Supabase SDK clients preserve concurrent feedback writes and paginate rooms', async () => {
  const db = mockPersistence();
  const clientId = randomUUID();
  const responses = await Promise.all(['first', 'second', 'third'].map(text =>
    executeFeedbackRoom(postRoom(clientId, text), { supabase: db.client() })));
  for (const response of responses) assert.equal(response.statusCode, 200, response.body);
  assert.ok(db.conflicts > 0);
  const deps = { supabase: db.client() };
  assert.deepEqual((await getRoom(clientId, deps)).messages.map(msg => msg.text).sort(), ['first', 'second', 'third']);
  for (let index = 0; index < 202; index++) {
    const otherId = randomUUID();
    db.rows('feedback_rooms').set(otherId, {
      client_id: otherId, room: { clientId: otherId, initialized: true, updatedAt: index },
    });
  }
  const rooms = await listRooms(deps);
  assert.equal(rooms.length, 203);
  assert.equal(rooms[0].clientId, clientId);
  assert.equal(new Set(rooms.map(entry => entry.clientId)).size, 203);
});

test('hosted handlers use Supabase secrets and preserve reply, typing, read receipts and blocks', async t => {
  const envKeys = ['ADMIN_PASSWORD', 'VERCEL', 'VERCEL_ENV', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const previous = envKeys.map(key => [key, process.env[key]]);
  t.after(() => {
    for (const [key, val] of previous) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });
  const password = randomUUID();
  Object.assign(process.env, { ADMIN_PASSWORD: password, VERCEL: '1', VERCEL_ENV: 'production', SUPABASE_URL: 'https://supabase.invalid' });
  const db = mockPersistence();
  t.mock.method(globalThis, 'fetch', db.fetch);
  const clientId = randomUUID();
  const opaqueKey = 'sb_secret_mock';
  const legacyKey = 'test.legacy.key';
  process.env.SUPABASE_SECRET_KEY = opaqueKey;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  let bearer;
  async function request(handler, body, query = {}, expectedStatus = 200) {
    const result = await handler({
      headers: { ...(handler === admin && bearer && { authorization: 'Bearer ' + bearer }) },
      httpMethod: body ? 'POST' : 'GET',
      queryStringParameters: query,
      body: JSON.stringify(body),
    });
    assert.equal(result.statusCode, expectedStatus, result.body);
    return JSON.parse(result.body).data;
  }
  assert.equal((await request(room, null, { clientId })).room.messages.length, 0);
  await request(room, { clientId, text: 'message', isAnonymous: true });
  bearer = (await request(admin, { action: 'login', password })).token;
  assert.equal((await request(admin)).rooms[0].lastMessage.text, 'message');
  await request(typing, { clientId, isTyping: true });
  assert.equal((await request(admin, null, { clientId })).room.isUserTyping, true);
  await request(admin, { action: 'reply', clientId, text: 'reply' });
  const result = await request(room, null, { clientId });
  assert.deepEqual(result.room.messages.map(m => m.text), ['message', 'reply']);
  assert.equal(result.room.unreadForUser, 0);
  await request(admin, { action: 'block', clientId, blocked: true });
  await request(room, { clientId, text: 'blocked' }, {}, 403);
  await request(admin, { action: 'block', clientId, blocked: false });
  await request(room, { clientId, text: 'unblocked' });
  for (const { headers } of db.requests) {
    assert.equal(headers.get('apikey'), opaqueKey);
    assert.equal(headers.get('authorization'), null);
  }
  delete process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = legacyKey;
  assert.equal((await request(admin, null, { clientId })).room.messages.length, 3);
  assert.equal(db.requests.at(-1).headers.get('authorization'), 'Bearer ' + legacyKey);
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  await request(room, null, { clientId }, 503);
});

test('local feedback can use files for absent config, missing tables and network failure', async t => {
  const root = resolve(tmpdir());
  const directory = await mkdtemp(join(root, 'bundang-feedback-storage-test-'));
  t.after(async () => { if (dirname(directory) === root) await rm(directory, { recursive: true, force: true }); });
  const missing = async () => Response.json({ code: 'PGRST205', message: 'Missing table' }, { status: 404 });
  const offline = async () => { throw new TypeError('fetch failed'); };
  const client = fetchImpl => createServerClient('https://supabase.invalid', 'sb_secret_mock', undefined, fetchImpl);
  const clientId = randomUUID();
  for (const supabase of [undefined, client(missing), client(offline)]) {
    const response = await executeFeedbackRoom(postRoom(clientId, 'local'), { directory, env: {}, supabase });
    assert.equal(response.statusCode, 200, response.body);
  }
  assert.equal((await getRoom(clientId, { directory, env: {} })).messages.length, 3);
  for (const supabase of [undefined, client(missing), client(offline)]) {
    const response = await executeFeedbackRoom(postRoom(clientId, 'hosted'), {
      directory, env: { VERCEL_ENV: 'preview' }, supabase,
    });
    assert.equal(response.statusCode, 503, response.body);
    assert.ok(!response.body.includes('sb_secret_mock'));
  }
  assert.equal((await listRooms({ directory, env: {} }))[0].messages.length, 3);
});
