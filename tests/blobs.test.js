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

test('실제 v1 핸들러와 Netlify Dev 환경에서 전송·읽음·입력·답장·차단을 처리하고 사이트를 분리한다', async t => {
  const { handler: room } = await import('../netlify/functions/feedback-room.js');
  const { handler: admin } = await import('../netlify/functions/feedback-admin.js');
  const { handler: typing } = await import('../netlify/functions/feedback-typing.js');
  const root = resolve(tmpdir());
  const directory = await mkdtemp(join(root, 'bundang-v43-'));
  const token = randomUUID();
  const server = new BlobsServer({ directory, token });
  const previous = { ...process.env };
  const password = randomUUID();
  process.env.ADMIN_PASSWORD = password;
  process.env.NETLIFY = 'true';
  delete process.env.NETLIFY_BLOBS_CONTEXT;
  delete process.env.NETLIFY_DEV;
  t.after(async () => {
    for (const key of ['ADMIN_PASSWORD', 'NETLIFY', 'NETLIFY_BLOBS_CONTEXT', 'NETLIFY_DEV']) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    await server.stop();
    if (dirname(directory) === root) await rm(directory, { recursive: true, force: true });
  });
  const { address } = await server.start();
  const encoded = object => Buffer.from(JSON.stringify(object)).toString('base64');
  const clientId = randomUUID();
  for (const mode of ['lambda', 'netlify-dev']) {
    const siteID = randomUUID();
    const config = {};
    if (mode === 'lambda') config.blobs = encoded({ url: address, token });
    else {
      process.env.NETLIFY_DEV = 'true';
      process.env.NETLIFY_BLOBS_CONTEXT = encoded({ apiURL: address, siteID, token });
    }
    let bearer;
    async function request(handler, body, query = {}, expectedStatus = 200) {
      const headers = { 'x-nf-site-id': siteID, 'x-nf-deploy-id': randomUUID() };
      if (handler === admin && bearer) headers.authorization = 'Bearer ' + bearer;
      const response = await handler({
        ...config, headers, httpMethod: body ? 'POST' : 'GET',
        queryStringParameters: query, body: JSON.stringify(body),
      });
      assert.equal(response.statusCode, expectedStatus, response.body);
      return JSON.parse(response.body).data;
    }
    assert.equal((await request(room, null, { clientId })).room.messages.length, 0);
    await request(room, { clientId, text: mode, isAnonymous: true });
    bearer = (await request(admin, { action: 'login', password })).token;
    assert.equal((await request(admin)).rooms[0].lastMessage.text, mode);
    await request(typing, { clientId, isTyping: true });
    assert.equal((await request(admin, null, { clientId })).room.isUserTyping, true);
    await request(admin, { action: 'reply', clientId, text: '확인했습니다' });
    const result = await request(room, null, { clientId });
    assert.deepEqual(result.room.messages.map(m => m.text), [mode, '확인했습니다']);
    await request(admin, { action: 'block', clientId, blocked: true });
    await request(room, { clientId, text: '차단됨' }, {}, 403);
    await request(admin, { action: 'block', clientId, blocked: false });
    await request(room, { clientId, text: '해제됨' });
    assert.equal((await request(admin, null, { clientId })).room.messages.length, 3);
  }
  delete process.env.NETLIFY_DEV;
  delete process.env.NETLIFY_BLOBS_CONTEXT;
  const missing = await room({ httpMethod: 'GET', queryStringParameters: { clientId } });
  assert.equal(missing.statusCode, 503, '운영 바인딩이 없으면 이전 사이트나 임시 파일로 연결하지 않는다');
  assert.ok(!missing.body.includes(token));
});
