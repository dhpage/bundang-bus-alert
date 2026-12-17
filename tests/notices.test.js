import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { mockPersistence } from './helpers/supabasePersistence.js';
import { executeNotices, handler } from '../netlify/functions/notices.js';
import { executeFeedbackAdmin } from '../netlify/functions/feedback-typing.js';
import { createAdminToken } from '../netlify/functions/_lib/adminAuth.js';

const password = randomUUID();
const origin = 'capacitor://localhost';
const event = (httpMethod, body, token) => ({
  httpMethod, headers: { origin, authorization: token ? 'Bearer ' + token : '' }, body: JSON.stringify(body),
});
async function temporary(t) {
  const root = resolve(tmpdir());
  const dir = await mkdtemp(join(root, 'bundang-notices-test-'));
  t.after(async () => { if (dirname(dir) === root) await rm(dir, { recursive: true, force: true }); });
  return dir;
}

test('공지 쓰기는 저장소 연결·본문 해석 전 HMAC을 확인하고 오류와 사전 요청에도 CORS를 유지한다', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const token of [null, createAdminToken(password, -10), createAdminToken(randomUUID())]) {
      const result = await executeNotices({ ...event(method, {}, token), body: '{' }, { adminPassword: password });
      assert.equal(result.statusCode, 401);
      assert.equal(result.headers['Access-Control-Allow-Origin'], origin);
      assert.equal(result.headers['Cache-Control'], 'no-store');
    }
  }
  const options = await handler(event('OPTIONS'));
  assert.equal(options.statusCode, 204);
  assert.match(options.headers['Access-Control-Allow-Methods'], /PUT, PATCH, DELETE/);
  assert.match(options.headers['Access-Control-Allow-Headers'], /Authorization/);
  const failed = await executeNotices(event('GET'), { store: { get() { throw Error(password); } } });
  assert.equal(failed.statusCode, 503);
  assert.ok(!failed.body.includes(password));
});

for (const mode of ['local', 'Supabase']) {
  test('공지 시딩·피드백 로그인·CRUD·마지막 삭제 유지 / ' + mode, async t => {
    const directory = await temporary(t);
    const login = await executeFeedbackAdmin(event('POST', { action: 'login', password }), { adminPassword: password });
    const { token } = JSON.parse(login.body).data;
    const db = mockPersistence();
    const deps = mode === 'local' ? { directory, env: {} } : { supabase: db.client() };
    const invoke = request => executeNotices(request, { ...deps, adminPassword: password });
    async function call(method, body, expected = 200) {
      const response = await invoke(event(method, body, method === 'GET' ? null : token));
      assert.equal(response.statusCode, expected, response.body);
      return JSON.parse(response.body).data?.notices;
    }
    const initial = await call('GET');
    assert.equal(initial[0].tag, 'v4.10 Beta');
    assert.ok(initial.some(item => item.tag === 'v4.9 Beta'));
    for (let n = 0; n <= 8; n++) assert.ok(initial.some(item => item.tag.startsWith('v4.' + n)));
    const draft = { tag: '운영', title: '우회', content: '역 앞', pinned: true };
    await call('POST', { ...draft, title: '  ' }, 400);
    const [{ id }] = await call('POST', draft);
    assert.equal((await call('GET'))[0].id, id);
    await call('PUT', { ...draft, id, title: '안내' });
    await call('PATCH', { id, pinned: false });
    const after = await call('GET');
    assert.equal(after[0].tag, 'v4.10 Beta');
    assert.equal(after.find(n => n.id === id).title, '안내');
    for (const row of after) await call('DELETE', { id: row.id });
    assert.deepEqual(await call('GET'), []);
    await call('DELETE', { id }, 404);
    await Promise.all(['A', 'B', 'C'].map(title => call('POST', { ...draft, title })));
    assert.equal((await call('GET')).length, 3);
  });
}

for (const version of ['v1', 'v49']) {
  test('기존 ' + version + ' 공지를 보존하고 베타 공지를 한 번만 추가한다', async t => {
    const directory = await temporary(t);
    const legacy = [{ id: randomUUID(), title: '학교 공지', tag: '학교', content: '안내', pinned: true }];
    await writeFile(join(directory, 'notices-' + version + '.json'), JSON.stringify(legacy));
    const adminPassword = randomUUID();
    const load = async () => JSON.parse((await executeNotices(event('GET'), { directory, env: {} })).body).data.notices;
    const [release, existing] = await load();
    assert.equal(release.tag, 'v4.10 Beta');
    assert.deepEqual(existing, legacy[0]);
    await executeNotices(event('DELETE', { id: release.id }, createAdminToken(adminPassword)), { directory, env: {}, adminPassword });
    assert.deepEqual(await load(), legacy);
  });
}
