import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { executeAuth } from '../netlify/functions/auth.js';
import { executeCommunity } from '../netlify/functions/community.js';
import { executeCommunityAdmin } from '../netlify/functions/community-admin.js';
import { createMemoryCommunityStore } from '../netlify/functions/_lib/supabaseMemory.js';
import { createAdminToken } from '../netlify/functions/_lib/adminAuth.js';

const origin = 'capacitor://localhost';
function fixture() {
  const adminPassword = randomUUID();
  const admin = createAdminToken(adminPassword);
  const deps = { communityStore: createMemoryCommunityStore(), adminPassword };
  async function call(execute, token, method, body = {}, expected = 200) {
    const response = await execute({
      headers: { origin, authorization: token ? 'Bearer ' + token : '' },
      httpMethod: method, queryStringParameters: method === 'GET' ? body : {},
      body: method === 'GET' ? undefined : JSON.stringify(body),
    }, deps);
    assert.equal(response.headers['Access-Control-Allow-Origin'], origin);
    assert.match(response.headers['Cache-Control'], /no-store/);
    assert.equal(response.statusCode, expected, expected === response.statusCode ? '' : JSON.parse(response.body).error?.message);
    const payload = JSON.parse(response.body);
    return payload.data || payload.error;
  }
  const auth = (...args) => call(executeAuth, ...args);
  const community = (...args) => call(executeCommunity, ...args);
  const manage = (...args) => call(executeCommunityAdmin, admin, ...args);
  async function signup(nickname) {
    const info = { nickname, email: randomUUID() + '@example.test', password: randomUUID(), consent: true };
    await auth(null, 'POST', { ...info, action: 'signup' });
    const { user, session } = await auth(null, 'POST', { ...info, action: 'login' });
    return { ...info, ...user, ...session, token: session.accessToken };
  }
  return { call, auth, community, manage, signup, admin };
}

test('계정 중복·검증, 갱신 토큰 회전, 프로필·비밀번호 변경, 로그아웃과 탈퇴', async () => {
  const { signup, auth, community } = fixture();
  const a = await signup('승객1');
  const entry = { email: a.email, password: a.password, nickname: '다른이', action: 'signup', consent: true };
  await auth(null, 'POST', entry, 409);
  await auth(null, 'POST', { ...entry, email: 'x@example.test', nickname: a.nickname }, 409);
  await auth(null, 'POST', { ...entry, email: 'bad' }, 400);
  await auth(null, 'POST', { ...entry, nickname: '관리자' }, 400);
  const refresh = { action: 'refresh', refreshToken: a.refreshToken };
  const { session } = await auth(null, 'POST', refresh);
  await auth(null, 'POST', refresh, 401);
  const token = session.accessToken;
  const profile = await auth(token, 'PATCH', { action: 'profile', nickname: '분당승객', bio: '반갑습니다', role: 'admin' });
  assert.equal(profile.bio, '반갑습니다');
  assert.equal(profile.role, undefined);
  const newPassword = randomUUID();
  await auth(token, 'PATCH', { action: 'password', password: a.password, newPassword });
  await auth(token, 'POST', { action: 'logout' });
  await auth(token, 'GET', {}, 401);
  await auth(null, 'POST', { ...entry, action: 'login' }, 401);
  const login = await auth(null, 'POST', { ...entry, action: 'login', password: newPassword });
  const current = login.session.accessToken;
  await community(current, 'POST', { action: 'post', title: '안내', content: '글' });
  await auth(current, 'DELETE', { password: randomUUID(), confirm: true }, 401);
  await auth(current, 'DELETE', { password: newPassword, confirm: true });
  await auth(current, 'GET', {}, 401);
  assert.equal((await community(null, 'GET')).posts.length, 0);
});

test('HMAC 401, 사용자 삭제·타인 수정 및 관리자 대리 수정 403, 신고·차단·관리자 공지 CRUD', async () => {
  const { signup, auth, community, manage, call } = fixture();
  for (const method of ['GET','POST','PATCH','DELETE']) {
    for (const token of [null, createAdminToken(randomUUID())]) await call(executeCommunityAdmin, token, method, {}, 401);
  }
  const a = await signup('작성자'), b = await signup('신고자');
  const post = { action: 'post', title: '제목', content: '본문' };
  await community(null, 'POST', post, 401);
  const p = await community(a.token, 'POST', { ...post, author_id: b.id, is_admin_post: true });
  assert.equal(p.author_id, a.id);
  assert.ok(!p.is_admin_post);
  const comment = { action: 'comment', post_id: p.id, content: '댓글' };
  const c = await community(a.token, 'POST', comment);
  for (const input of [{ ...post, id: p.id }, { ...comment, id: c.id }]) {
    await community(a.token, 'DELETE', input, 403);
    await community(b.token, 'DELETE', input, 403);
    await community(b.token, 'PATCH', input, 403);
    await manage('PATCH', { ...input, is_admin_post: true }, 403);
    const edited = await community(a.token, 'PATCH', { ...input, content: '수정' });
    assert.ok(edited.is_edited && edited.edited_at);
    await community(b.token, 'POST', { action: 'report', target_type: input.action, target_id: input.id, target_user_id: b.id, reason: '위반' });
  }
  const notice = await manage('POST', post);
  assert.ok(notice.is_admin_post);
  await manage('PATCH', { ...post, id: notice.id, title: '새 공지' });
  await community(a.token, 'PATCH', { ...post, id: notice.id }, 403);
  await community(b.token, 'POST', { action: 'report', target_type: 'user', target_id: a.id, reason: '도배' });
  const { reports } = await manage('GET', { action: 'reports' });
  assert.equal(reports.length, 3);
  assert.ok(reports.every(r => r.target_user_id === a.id));
  await manage('PATCH', { action: 'report', id: reports[0].id, status: 'dismissed' });
  const own = await community(b.token, 'POST', post);
  await community(a.token, 'POST', { ...comment, post_id: own.id });
  await community(b.token, 'POST', { action: 'block', id: a.id });
  assert.equal((await community(b.token, 'GET')).posts.length, 2);
  assert.equal((await community(b.token, 'GET', { id: own.id })).comments.length, 0);
  await community(b.token, 'GET', { id: p.id }, 404);
  await community(b.token, 'POST', { action: 'unblock', id: a.id });
  assert.equal((await community(b.token, 'GET', { id: own.id })).comments.length, 1);
  await manage('PATCH', { action: 'ban', id: a.id, banned: true, reason: '반복 게시' });
  for (const input of [post, comment]) {
    const error = await community(a.token, 'POST', input, 403);
    assert.match(error.message, /반복 게시/);
  }
  const banned = await auth(null, 'POST', { action: 'login', email: a.email, password: a.password }, 403);
  assert.match(banned.message, /반복 게시/);
  await manage('PATCH', { action: 'ban', id: a.id, banned: false });
  await community(a.token, 'POST', comment);
  await manage('DELETE', { action: 'comment', id: c.id });
  await manage('DELETE', { action: 'post', id: p.id });
  await manage('DELETE', { action: 'post', id: notice.id });
  assert.equal((await community(null, 'GET')).posts.length, 1);
});

test('세 프록시의 Capacitor preflight와 오류 응답은 비밀을 노출하지 않는다', async () => {
  for (const run of [executeAuth, executeCommunity, executeCommunityAdmin]) {
    const res = await run({ httpMethod: 'OPTIONS', headers: { origin } });
    assert.equal(res.statusCode, 204);
    assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
    assert.match(res.headers['Access-Control-Allow-Headers'], /Authorization/);
  }
  const secret = randomUUID();
  const result = await executeCommunity({ httpMethod: 'GET' }, { communityStore: { database() { throw Error(secret); } } });
  assert.equal(result.statusCode, 503);
  assert.ok(!result.body.includes(secret));
});

test('Supabase SDK가 최신·기존 키를 구분하고 사용자 JWT를 서비스 권한과 분리한다', async t => {
  const { createSupabaseStore } = await import('../netlify/functions/_lib/supabaseStore.js');
  const keys = ['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY'];
  const previous = keys.map(k => process.env[k]);
  t.after(() => keys.forEach((k, i) => {
    if (previous[i] === undefined) delete process.env[k];
    else process.env[k] = previous[i];
  }));
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input.url || input);
    assert.equal(url.hostname, 'offline.invalid');
    requests.push(new Headers(init?.headers || input.headers));
    return Response.json([]);
  });
  process.env.SUPABASE_URL = 'https://offline.invalid';
  const jwt = () => ['header',randomUUID(),'signature'].map(v => Buffer.from(v).toString('base64url')).join('.');
  for (const modern of [true,false]) {
    const publishable = modern ? 'sb_publishable_' + randomUUID() : jwt();
    const service = modern ? 'sb_secret_' + randomUUID() : jwt();
    const token = jwt();
    process.env.SUPABASE_ANON_KEY = publishable;
    process.env.SUPABASE_SERVICE_ROLE_KEY = service;
    const store = createSupabaseStore();
    await store.database('public').list('community_posts');
    await store.database('public', token).list('community_posts');
    await store.database('admin', token).list('community_posts');
    const [anon, user, admin] = requests.splice(0);
    assert.equal(anon.get('apikey'), publishable);
    assert.equal(user.get('apikey'), publishable);
    assert.equal(user.get('authorization'), 'Bearer ' + token);
    assert.equal(admin.get('apikey'), service);
    assert.equal(admin.get('authorization'), modern ? null : 'Bearer ' + service);
    assert.equal(anon.get('authorization'), modern ? null : 'Bearer ' + publishable);
  }
});
