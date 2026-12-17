import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export const realtimeUrl = 'https://chat-fixture.invalid';
export const realtimeAnonKey = 'sb_publishable_chat_fixture';
const password = randomUUID();
const pin = '63481973';
const accounts = ['A', 'B', 'C'].map(letter => {
  return { nickname: '비밀검증' + letter, email: 'chat410-' + letter.toLowerCase() + '@example.test' };
});
const groupName = '비밀 채팅 검증 단체방';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const chatRoot = page => page.locator('.secret-chat');
const room = (page, name) => chatRoot(page).locator('.chat-room').filter({ hasText: name });
const member = (page, name) => page.locator('.chat-member').filter({ hasText: name });
const text = (page, value) => chatRoot(page).getByText(value, { exact: true });
const logText = (page, value) => page.getByRole('log', { name: '메시지 기록' }).getByText(value, { exact: true });
const alertText = (page, value) => page.getByRole('alert').filter({ hasText: value });
function chatResponse(action) {
  return response => new URL(response.url()).pathname.endsWith('/chat') &&
    response.request().method() === 'POST' && response.request().postDataJSON().action === action;
}

async function mockRealtime(page) {
  let join;
  let downgraded = 0;
  let pending = Promise.withResolvers();
  await page.routeWebSocket(url => url.hostname === new URL(realtimeUrl).hostname, ws => {
    ws.onMessage(message => {
      const frame = JSON.parse(String(message));
      const array = Array.isArray(frame);
      const [joinRef, ref, topic, event, payload] = array
        ? frame : [frame.join_ref, frame.ref, frame.topic, frame.event, frame.payload];
      const dispatch = (name, data, responseRef = ref) => ws.send(JSON.stringify(array
        ? [joinRef, responseRef, topic, name, data]
        : { join_ref: joinRef, ref: responseRef, topic, event: name, payload: data }));
      if (event === 'phx_join') {
        const filters = payload.config.postgres_changes.map((filter, i) => ({ ...filter, id: i + 1 }));
        dispatch('phx_reply', { status: 'ok', response: { postgres_changes: filters } });
        join = { dispatch, filters, token: payload.access_token };
        pending.resolve(join);
        pending = Promise.withResolvers();
      } else if (event === 'heartbeat' || event === 'phx_leave') {
        dispatch('phx_reply', { status: 'ok', response: {} });
      } else if (event === 'access_token' && (!payload.access_token || payload.access_token === realtimeAnonKey)) {
        downgraded++;
      }
    });
  });
  return {
    nextJoin: () => pending.promise,
    checkAuth() {
      assert.equal(downgraded, 0, 'Realtime 구독이 사용자 인증 토큰을 공개 키로 바꾸었습니다.');
    },
    changed(table, type, record) {
      const filter = join?.filters.find(filter => filter.table === table && filter.schema === 'public');
      assert.ok(filter, '변경을 받는 채널 구독 누락: ' + table);
      join.dispatch('postgres_changes', {
        ids: [filter.id],
        data: { schema: 'public', table, type, columns: [], record, commit_timestamp: new Date().toISOString() },
      }, null);
    },
  };
}

async function login(page, account, tab, signup = false) {
  await page.goto('/');
  if (signup && account === accounts[0]) {
    const search = field(page, '버스 노선 또는 정류장 검색');
    await search.fill('8');
    await search.press('Enter');
    const results = field(page, '노선 및 정류장 검색 결과');
    await results.getByRole('button').filter({ hasText: /8.*도촌동9단지/ }).first().click();
    await page.locator('#station-arrival-heading').waitFor({ state: 'visible' });
  }
  await tab(page, '커뮤니티');
  if (signup) {
    await button(page, '회원가입').click();
    await field(page, '이메일').fill(account.email);
    await field(page, '비밀번호').fill(password);
    await field(page, '닉네임').fill(account.nickname);
    await page.getByRole('checkbox', { name: '개인정보 수집·이용에 동의합니다', exact: true }).check();
    await button(page, '가입하기').click();
  } else {
    await button(page, '로그인').click();
  }
  await button(page, '로그인하기').waitFor({ state: 'visible' });
  await field(page, '이메일').fill(account.email);
  await field(page, '비밀번호').fill(password);
  await button(page, '로그인하기').click();
  await button(page, '내 계정').waitFor({ state: 'visible' });
  await button(page, '비밀 채팅').click();
}

async function setupPin(page) {
  await field(page, '복구 PIN').fill(pin);
  await field(page, 'PIN 확인').fill(pin);
  const registered = page.waitForResponse(chatResponse('register'));
  await button(page, 'PIN 설정').click();
  const response = await registered;
  assert.equal(response.status(), 200);
  const { backup } = response.request().postDataJSON();
  assert.deepEqual(Object.keys(response.request().postDataJSON()).sort(), ['action', 'backup', 'previous_key', 'public_key']);
  assert.deepEqual(Object.keys(backup).sort(), ['alg', 'ciphertext', 'iv', 'salt', 'v']);
  await button(page, '새 대화').waitFor({ state: 'visible' });
}

async function unlock(page, value = pin) {
  await field(page, '복구 PIN').fill(value);
  await button(page, '잠금 해제').click();
}

async function createRoom(page, people, title) {
  await button(page, '새 대화').click();
  const dialog = page.getByRole('dialog', { name: '새 대화', exact: true });
  if (title) {
    await button(dialog, '단체').click();
    await field(dialog, '방 제목').fill(title);
  }
  for (const person of people) {
    await field(dialog, '닉네임 검색').fill(person.nickname);
    await button(dialog, '검색').click();
    await button(dialog, person.nickname).click();
  }
  const response = page.waitForResponse(chatResponse('create'));
  await button(dialog, '만들기').click();
  await dialog.waitFor({ state: 'hidden' });
  return (await (await response).json()).data.id;
}

async function send(page, plaintext) {
  await field(page, '메시지').fill(plaintext);
  const pending = page.waitForResponse(chatResponse('send'));
  await button(page, '전송').click();
  const response = await pending;
  assert.equal(response.status(), 200);
  const request = response.request().postDataJSON();
  assert.deepEqual(Object.keys(request).sort(), ['action', 'ciphertext', 'iv', 'key_version', 'room_id']);
  assert.ok(!JSON.stringify(request).includes(plaintext));
  return (await response.json()).data;
}

async function approve(page, control) {
  const confirmation = page.waitForEvent('dialog');
  const click = control.click();
  const confirm = await confirmation;
  assert.equal(confirm.type(), 'confirm');
  await confirm.accept();
  await click;
}

async function storedIdentities(page) {
  return page.evaluate(async () => {
    const name = 'bundang-secret-chat';
    if (!(await indexedDB.databases()).some(db => db.name === name)) return [];
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const keys = await new Promise((resolve, reject) => {
        const request = db.transaction('identities').objectStore('identities').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return keys.map(key => ({ type: key.type, extractable: key.extractable, algorithm: key.algorithm.name }));
    } finally { db.close(); }
  });
}

export async function checkChat410({ createPage, visible, hidden, tab, fits }) {
  const a = await createPage(), b = await createPage(), c = await createPage();
  const [alice, bob, charlie] = accounts;
  const realtimeA = await mockRealtime(a), realtimeB = await mockRealtime(b);
  const noRealtime = page => page.route('**/chat-config', route => route.fulfill({ json: { ok: true, data: {} } }));
  await noRealtime(c);
  const joins = [realtimeA.nextJoin(), realtimeB.nextJoin()];
  for (const [index, page] of [a, b, c].entries()) {
    await login(page, accounts[index], tab, true);
    await setupPin(page);
  }
  for (const join of await Promise.all(joins)) {
    assert.ok(join.token && join.token !== realtimeAnonKey);
    assert.deepEqual(join.filters.map(filter => filter.table).sort(), ['chat_messages', 'chat_room_keys', 'chat_room_members']);
  }

  const dmId = await createRoom(a, [bob]);
  realtimeB.changed('chat_room_members', 'INSERT', { room_id: dmId });
  const bobOpened = b.waitForResponse(chatResponse('messages'));
  const bobJoined = realtimeB.nextJoin();
  await room(b, alice.nickname).click();
  const [opened, joined] = await Promise.all([bobOpened, bobJoined]);
  assert.equal(opened.request().headers().authorization, 'Bearer ' + joined.token);
  await visible(text(b, '첫 메시지를 보내 보세요.'));

  const first = '실시간으로 받는 암호화 메시지 🚎';
  const inserted = await send(a, first);
  await visible(logText(a, first));
  assert.equal(await logText(b, first).count(), 0);
  const refreshed = b.waitForResponse(response => chatResponse('messages')(response) &&
    response.request().postDataJSON().room_id === dmId, { timeout: 4500 });
  realtimeB.changed('chat_messages', 'INSERT', inserted);
  await refreshed;
  await visible(logText(b, first));

  for (const kind of ['버스 노선', '정류장']) {
    await button(a, '버스·정류장 카드 공유').click();
    const chooser = a.getByRole('dialog', { name: '암호화 카드 공유' });
    const choice = chooser.getByRole('button').filter({ hasText: kind });
    const name = await choice.locator('b').innerText();
    const pending = a.waitForResponse(chatResponse('send'));
    await choice.click();
    const response = await pending;
    const request = response.request().postDataJSON();
    assert.equal(response.status(), 200);
    assert.deepEqual(Object.keys(request).sort(), ['action', 'ciphertext', 'iv', 'key_version', 'room_id']);
    assert.doesNotMatch(JSON.stringify(request), /bundang\.transit|도촌동|야탑역|8번/);
    realtimeB.changed('chat_messages', 'INSERT', (await response.json()).data);
    for (const page of [a, b]) {
      const card = page.getByRole('log').locator('p').filter({ hasText: kind });
      await visible(card.getByText(name, { exact: true }));
      assert.doesNotMatch(await card.innerText(), /bundang\.transit/);
    }
  }
  const fresh = await createPage();
  await noRealtime(fresh);
  await login(fresh, bob, tab);
  assert.deepEqual(await storedIdentities(fresh), []);
  await unlock(fresh, '11111111');
  await visible(alertText(fresh, '복구 PIN을 확인해 주세요.'));
  assert.deepEqual(await storedIdentities(fresh), []);
  await unlock(fresh);
  await room(fresh, alice.nickname).click();
  await visible(logText(fresh, first));
  assert.deepEqual(await storedIdentities(fresh), [{ type: 'private', extractable: false, algorithm: 'RSA-OAEP' }]);
  await button(fresh, '게시판').click();
  await button(fresh, '로그아웃').click();
  await visible(button(fresh, '로그인').and(fresh.locator(':enabled')));
  assert.deepEqual(await storedIdentities(fresh), []);
  await login(fresh, bob, tab);
  await visible(fresh.getByRole('dialog', { name: '비밀 채팅 잠금 해제' }));
  await unlock(fresh);
  await room(fresh, alice.nickname).click();
  await visible(logText(fresh, first));

  await button(a, '뒤로').click();
  const groupId = await createRoom(a, [bob, charlie], groupName);
  realtimeB.changed('chat_room_members', 'INSERT', { room_id: groupId });
  await button(b, '뒤로').click();
  const groupJoined = realtimeB.nextJoin();
  await room(b, groupName).click();
  await groupJoined;
  await room(c, groupName).click();
  const before = '강퇴 전부터 방에 있던 메시지';
  const beforeRow = await send(a, before);
  realtimeB.changed('chat_messages', 'INSERT', beforeRow);
  await visible(logText(b, before));
  await visible(logText(c, before));

  await button(a, '멤버 관리').click();
  await button(member(a, bob.nickname), '부방장 임명').click();
  await visible(member(a, bob.nickname).getByText('부방장', { exact: true }));
  realtimeB.changed('chat_room_members', 'UPDATE', { room_id: groupId });
  await button(b, '멤버 관리').click();
  await visible(member(b, bob.nickname).getByText('부방장', { exact: true }));
  assert.equal(await button(member(b, alice.nickname), '강퇴').count(), 0);
  await approve(b, button(member(b, charlie.nickname), '강퇴'));
  await visible(b.getByRole('dialog', { name: '멤버 관리' }).getByText('Key v2', { exact: true }));
  await hidden(member(b, charlie.nickname));
  await button(b.getByRole('dialog', { name: '멤버 관리' }), '닫기').click();
  await hidden(room(c, groupName));
  await hidden(logText(c, before));
  await button(a.getByRole('dialog', { name: '멤버 관리' }), '닫기').click();
  realtimeA.changed('chat_room_keys', 'INSERT', { room_id: groupId, key_version: 2 });
  await visible(text(a, 'Key v2'));

  const after = '새 보안 키로 보호된 긴 메시지 ' + '0123456789'.repeat(11);
  const afterRow = await send(b, after);
  assert.equal(afterRow.key_version, 2);
  realtimeA.changed('chat_messages', 'INSERT', afterRow);
  await visible(logText(a, after));
  assert.equal(await logText(c, after).count(), 0);

  for (const [width, height] of [[1366, 850], [820, 1180], [390, 844]]) {
    await a.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark']) {
      await a.emulateMedia({ colorScheme });
      await a.locator(`html[data-theme="${colorScheme}"]`).waitFor({ state: 'attached' });
      await visible(logText(a, after));
      await visible(text(a, 'Key v2'));
      await visible(field(a, '메시지'));
      await visible(button(a, '전송'));
      await fits(a);
      const overflow = await a.getByRole('log').evaluate(el => el.scrollWidth - el.clientWidth);
      assert.ok(overflow <= 1, '채팅 내 가로 넘침 ' + overflow + 'px, 너비 ' + width);
      for (const control of [chatRoot(a), a.getByRole('log'), field(a, '메시지'), button(a, '전송')]) {
        const rect = await control.boundingBox();
        assert.ok(rect && rect.x >= -1 && rect.x + rect.width <= width + 1,
          '채팅 요소가 가로 경계를 벗어났습니다. 너비 ' + width);
      }
      const bounds = await chatRoot(a).evaluate(root => {
        const rect = selector => root.querySelector(selector).getBoundingClientRect().toJSON();
        return {
          list: rect('aside'), pane: rect('.chat-conversation'), head: rect('header'),
          log: rect('.chat-stream'), input: rect('.chat-compose input'), send: rect('.chat-compose button.primary'),
        };
      });
      const { list, pane, head, log, input, send: submit } = bounds;
      if (width < 768) assert.equal(list.width, 0);
      else assert.ok(list.width > 0 && list.right <= pane.left + 1);
      assert.ok(head.bottom <= log.top + 1 && log.height > 0 && log.bottom <= input.top + 1);
      assert.ok(input.right <= submit.left + 1 && submit.bottom <= pane.bottom + 1);
    }
  }

  await button(a, '멤버 관리').click();
  await approve(a, button(member(a, bob.nickname), '차단'));
  await visible(button(member(a, bob.nickname), '차단 해제'));
  await button(a.getByRole('dialog', { name: '멤버 관리' }), '닫기').click();
  await visible(logText(a, /^차단한 사용자의 메시지입니다\.?$/));
  await hidden(logText(a, after));
  await visible(logText(a, before));
  realtimeA.checkAuth();
  realtimeB.checkAuth();
}
