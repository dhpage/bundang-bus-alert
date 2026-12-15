import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { getStore } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';
import { getRoom, listRooms } from '../netlify/functions/_lib/feedbackStore.js';
import { executeFeedbackRoom } from '../netlify/functions/feedback-room.js';

test('서로 다른 Blobs 클라이언트에서 대화방을 저장·재조회하고 목록으로 읽는다', async t => {
  const root = resolve(tmpdir());
  const directory = await mkdtemp(join(root, 'bundang-blobs-test-'));
  const token = randomUUID();
  const server = new BlobsServer({ directory, token });
  t.after(async () => {
    await server.stop();
    if (dirname(directory) === root) await rm(directory, { recursive: true, force: true });
  });
  const { address } = await server.start();
  const options = {
    name: 'bundang-bus-feedback', siteID: randomUUID(), token, apiURL: address, consistency: 'strong',
  };
  const clientId = randomUUID();
  const user = { store: getStore(options) };
  const admin = { store: getStore(options) };
  for (const text of ['첫 문의', '추가 메시지']) {
    const response = await executeFeedbackRoom({
      httpMethod: 'POST', body: JSON.stringify({ clientId, text, isAnonymous: true }),
    }, user);
    assert.equal(response.statusCode, 200, response.body);
    assert.equal((await getRoom(clientId, admin)).messages.at(-1).text, text);
  }
  const rooms = await listRooms(admin);
  assert.equal(rooms.length, 1);
  assert.equal(rooms[0].messages.length, 2);
});
