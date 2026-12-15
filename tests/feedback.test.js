import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdminToken, verifyAdminToken } from '../netlify/functions/_lib/adminAuth.js';
import { createMemoryFeedbackStore, listRooms, formatRoomView } from '../netlify/functions/_lib/feedbackStore.js';
import { executeFeedbackRoom } from '../netlify/functions/feedback-room.js';
import { executeFeedbackAdmin, executeFeedbackTyping } from '../netlify/functions/feedback-typing.js';

function fixture() {
  const deps = { store: createMemoryFeedbackStore(), adminPassword: randomUUID() };
  const clientId = randomUUID();
  let token;
  async function request(execute, params, { method = 'POST', auth = false, status = 200 } = {}) {
    const event = {
      httpMethod: method,
      headers: auth ? { authorization: 'Bearer ' + token } : {},
      queryStringParameters: method === 'GET' ? params : {},
      body: method === 'POST' ? JSON.stringify(params) : null,
    };
    const response = await execute(event, deps);
    const payload = JSON.parse(response.body);
    assert.equal(response.statusCode, status, payload.error?.message);
    assert.equal(payload.ok, status === 200);
    const headers = new Headers(response.headers);
    assert.match(headers.get('cache-control') || '', /no-store/);
    return payload.data || payload.error;
  }
  const admin = (params, options) => request(executeFeedbackAdmin, params, { auth: true, ...options });
  const send = (text, fields, options) => request(executeFeedbackRoom, { clientId, text, ...fields }, options);
  const read = (markRead = true) => request(executeFeedbackRoom, { clientId, markRead: String(markRead) }, { method: 'GET' });
  const typing = (role, options) => request(executeFeedbackTyping, { clientId, role, isTyping: true }, { auth: role === 'admin', ...options });
  async function login() {
    const result = await request(executeFeedbackAdmin, { action: 'login', password: deps.adminPassword });
    token = result.token;
    assert.ok(verifyAdminToken(token, deps.adminPassword));
    return token;
  }
  return { clientId, deps, request, login, admin, send, read, typing };
}

test('서버 비밀번호와 유효한 서명·만료 시각을 모두 확인하고 관리자 동작을 보호한다', async () => {
  const { deps, login, admin, typing, clientId } = fixture();
  const password = deps.adminPassword;
  deps.adminPassword = '';
  await admin({ action: 'login', password }, { status: 503 });
  deps.adminPassword = password;
  await admin({ action: 'login', password: randomUUID() }, { status: 401 });
  await admin({}, { method: 'GET', status: 401 });
  await admin({ action: 'block', clientId, blocked: true }, { status: 401 });
  await admin({ action: 'reply', clientId, text: '응답' }, { status: 401 });
  await typing('admin', { status: 401 });
  const token = await login();
  assert.equal(verifyAdminToken(token + 'x', password), false);
  assert.equal(verifyAdminToken(token, randomUUID()), false);
  assert.equal(verifyAdminToken(createAdminToken(password, -1000), password), false);
  assert.equal((await admin({ action: 'verify' })).valid, true);
});

test('빈 방을 저장하지 않고 첫 작성자의 이름 또는 익명 선택을 유지한다', async () => {
  const { deps, login, admin, send, read, clientId } = fixture();
  assert.equal((await read()).room.initialized, false);
  assert.equal((await listRooms(deps)).length, 0);
  await send('이름 누락', {}, { status: 400 });
  await send('테스트', { clientId: 'invalid', isAnonymous: true }, { status: 400 });
  await send('첫 문의', { senderName: ' 승객 ' });
  const { room } = await send('추가 문의', { senderName: '다른 이름', isAnonymous: true });
  assert.deepEqual(room.messages.map(m => m.senderName), ['승객', '승객']);
  const anon = await send('익명 문의', { clientId: randomUUID(), isAnonymous: true, senderName: '비공개' });
  assert.equal(anon.room.senderName, '익명');
  assert.ok(!JSON.stringify(anon).includes('비공개'));
  await login();
  const { rooms } = await admin({}, { method: 'GET' });
  assert.equal(rooms.length, 2);
  const summary = rooms.find(r => r.clientId === clientId);
  assert.equal(summary.unreadForAdmin, 2);
  assert.equal(summary.lastMessage.text, '추가 문의');
  assert.equal(summary.blocked, false);
});

test('두 기기의 대화방 열람 시에만 읽음 1이 해제되고 작성 중 표시가 만료된다', async () => {
  const { clientId, login, admin, send, read, typing } = fixture();
  await login();
  const first = await send('건의', { isAnonymous: true });
  assert.equal(first.room.messages[0].unreadCount, 1);
  await typing('user');
  const peek = await admin({ clientId, markRead: 'false' }, { method: 'GET' });
  assert.equal(peek.room.isUserTyping, true);
  assert.equal(peek.room.unreadForAdmin, 1);
  await admin({ clientId, markRead: 'true' }, { method: 'GET' });
  assert.equal((await read(false)).room.messages[0].unreadCount, 0);
  await typing('admin');
  assert.equal((await read(false)).room.isAdminTyping, true);
  const reply = await admin({ action: 'reply', clientId, text: '확인했습니다' });
  assert.equal(reply.room.messages.at(-1).unreadCount, 1);
  assert.equal(reply.room.isAdminTyping, false);
  assert.equal((await read(false)).room.unreadForUser, 1);
  assert.equal((await read()).room.unreadForUser, 0);
  assert.equal((await admin({ clientId }, { method: 'GET' })).room.messages.at(-1).unreadCount, 0);
  const room = { clientId, userTypingUntil: 5000, adminTypingUntil: 4000, messages: [] };
  assert.equal(formatRoomView(room, 3999).isAdminTyping, true);
  assert.equal(formatRoomView(room, 4000).isAdminTyping, false);
  assert.equal(formatRoomView(room, 5001).isUserTyping, false);
});

test('차단 중 메시지·입력은 403으로 거부하고 해제 후 같은 방을 복원한다', async () => {
  const { login, clientId, send, admin, read, typing } = fixture();
  await login();
  await send('첫 글', { senderName: '학생' });
  await admin({ action: 'block', clientId, blocked: true });
  assert.equal((await read()).room.blocked, true);
  assert.equal((await send('차단 중', {}, { status: 403 })).code, 'USER_BLOCKED');
  await typing('user', { status: 403 });
  await admin({ action: 'block', clientId, blocked: false });
  const { room } = await send('다음 글');
  assert.equal(room.blocked, false);
  assert.deepEqual(room.messages.map(m => m.text), ['첫 글', '다음 글']);
});

test('읽음·타이핑·동시 전송이 기존 메시지나 다른 쪽 답장을 덮어쓰지 않는다', async () => {
  const { login, clientId, send, admin, read, typing } = fixture();
  await login();
  await send('시작', { isAnonymous: true });
  await Promise.all([
    send('하나'), send('둘'), typing('user'), read(),
    admin({ action: 'reply', clientId, text: '셋' }),
  ]);
  const { room } = await read(false);
  assert.deepEqual(room.messages.map(m => m.text).sort(), ['시작', '하나', '둘', '셋'].sort());
});
