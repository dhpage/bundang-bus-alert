import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import router from '../api/[...path].js';
import { createRouter } from '../server/vercelAdapter.js';
import { isAllowedOrigin } from '../netlify/functions/_lib/cors.js';
import { executeChatConfig } from '../netlify/functions/chat-config.js';

const origins = ['https://localhost', 'https://bundang-bus-alert.vercel.app', 'https://bundang-bus-alert.netlify.app'];
const prefixes = ['/api/', '/.netlify/functions/'];
const names = readdirSync('netlify/functions').filter(f => f.endsWith('.js')).map(f => f.slice(0, -3));

async function call(url, method, origin = origins[0], execute = router, extra = {}) {
  const res = {
    headers: {},
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
    end(body) { this.body = body; },
  };
  await execute({ url, method, headers: { Origin: origin }, ...extra }, res);
  return res;
}

test('all handlers share both prefixes, preflight and platform origins', async () => {
  for (const name of names) for (const prefix of prefixes) for (const origin of origins) {
    const result = await call(prefix + name, 'OPTIONS', origin);
    assert.equal(result.statusCode, 204, name);
    assert.equal(result.headers['access-control-allow-origin'], origin);
    assert.equal(result.body, undefined);
  }
  for (const host of ['https://deploy-preview-21--bundang-bus-alert.netlify.app',
    'https://bundang-bus-alert-git-main-team.vercel.app', 'http://localhost:3000',
    'http://localhost:5173', 'http://localhost:8888']) assert.ok(isAllowedOrigin(host));
  for (const host of ['https://bundang-bus-alert-x.vercel.app.evil.test', 'https://evil.x--bundang-bus-alert.netlify.app',
    'http://bundang-bus-alert-x.vercel.app', 'https://bundang-bus-alert-foo@evil.vercel.app'])
    assert.equal(isAllowedOrigin(host), false);
  for (const path of ['constructor', '__proto__', 'missing', 'auth/nested'])
    assert.equal((await call('/api/' + path, 'GET')).statusCode, 404);
});

test('real endpoints retain method handling and admin protections without credentials', async t => {
  for (const key of ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
    'DATA_GO_KR_API_KEY','SEOUL_TDATA_API_KEY','GEMINI_API_KEY']) delete process.env[key];
  process.env.ADMIN_PASSWORD = randomUUID();
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  for (const name of names) {
    const { handler } = await import('../netlify/functions/' + name + '.js');
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      const direct = await handler({ httpMethod: method, headers: { origin: origins[0] }, queryStringParameters: {}, body: '{}' }, {});
      for (const prefix of prefixes) {
        const result = await call(prefix + name, method, origins[0], router, { body: {} });
        assert.equal(result.statusCode, direct.statusCode, method + ' ' + name);
        assert.equal(result.headers['access-control-allow-origin'], origins[0]);
        assert.equal(result.headers['access-control-allow-methods'], direct.headers['Access-Control-Allow-Methods']);
        if ((name === 'notices' && method !== 'GET') || name === 'community-admin' ||
            (name === 'feedback-admin' && method === 'GET')) assert.equal(result.statusCode, 401);
      }
    }
  }
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

test('Vercel rewrite, raw and parsed bodies, repeated fields, cookies and binary responses', async () => {
  let event;
  const execute = createRouter({ echo: async input => {
    event = input;
    return { statusCode: 201, headers: { Location: '/done' }, multiValueHeaders: { 'Set-Cookie': ['a=1','b=2'] },
      isBase64Encoded: true, body: 'AQI=' };
  } });
  for (const body of ['{"x":1}', { x: 1 }, Buffer.from('{"x":1}')]) {
    const result = await call('/api/[...path]?__endpoint=echo&x=a&x=b', 'POST', origins[0], execute,
      { body, rawHeaders: ['X-Test','one','x-test','two'], query: { y: ['3','4'] } });
    assert.equal(event.path, '/.netlify/functions/echo');
    assert.equal(event.body, '{"x":1}');
    assert.deepEqual(event.multiValueHeaders['x-test'], ['one','two']);
    assert.deepEqual(event.multiValueQueryStringParameters.x, ['a','b']);
    assert.deepEqual(event.queryStringParameters, { x: 'b', y: '4' });
    assert.equal(result.statusCode, 201);
    assert.equal(result.headers.location, '/done');
    assert.deepEqual(result.headers['set-cookie'], ['a=1','b=2']);
    assert.deepEqual(result.body, Buffer.from([1,2]));
  }
});

test('both platform routes expose only a public realtime key and a bare Supabase origin', async t => {
  const url = 'https://realtime-fixture.invalid';
  const anonKey = 'sb_publishable_' + randomUUID();
  const service = 'sb_secret_' + randomUUID();
  const jwt = role => ['fixture', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'signature'].join('.');
  const legacyService = jwt('service_role');
  const env = { SUPABASE_URL: url, SUPABASE_ANON_KEY: anonKey, SUPABASE_SECRET_KEY: service, SUPABASE_SERVICE_ROLE_KEY: legacyService };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, env);

  for (const origin of origins) {
    for (const path of ['/api/chat-config', '/.netlify/functions/chat-config', '/api/[...path]?__endpoint=chat-config']) {
      const result = await call(path, 'GET', origin);
      assert.equal(result.statusCode, 200);
      assert.equal(result.headers['access-control-allow-origin'], origin);
      assert.match(result.headers['cache-control'], /no-store/);
      assert.deepEqual(JSON.parse(result.body), { ok: true, data: { url, anonKey } });
      assert.ok(!result.body.includes(service) && !result.body.includes(legacyService));
    }
    const unauthorized = await call('/api/chat', 'POST', origin, router, { body: { action: 'identity' } });
    assert.equal(unauthorized.statusCode, 401);
    assert.equal(unauthorized.headers['access-control-allow-origin'], origin);
  }

  const config = async (override, origin = origins[2]) => {
    const direct = await executeChatConfig({ httpMethod: 'GET', headers: { origin } }, { env: { ...env, ...override } });
    assert.equal(direct.statusCode, 200);
    assert.ok(!direct.body.includes(service) && !direct.body.includes(legacyService));
    return direct;
  };
  assert.deepEqual(JSON.parse((await config({})).body).data, { url, anonKey });
  const legacyAnon = jwt('anon');
  assert.deepEqual(JSON.parse((await config({ SUPABASE_ANON_KEY: legacyAnon })).body).data, { url, anonKey: legacyAnon });
  for (const override of [
    { SUPABASE_ANON_KEY: service }, { SUPABASE_ANON_KEY: legacyService }, { SUPABASE_ANON_KEY: jwt('authenticated') },
    { SUPABASE_ANON_KEY: undefined }, { SUPABASE_URL: url + '/path' }, { SUPABASE_URL: url + '?token=fixture' },
    { SUPABASE_URL: 'https://fixture:auth@realtime-fixture.invalid' },
  ]) assert.deepEqual(JSON.parse((await config(override)).body).data, {});
  assert.equal((await config({}, 'https://untrusted.invalid')).headers['Access-Control-Allow-Origin'], undefined);
});

test('API and admin precede SPA, static PWA headers agree', () => {
  assert.deepEqual(readdirSync('api'), ['[...path].js']);
  const { rewrites, headers } = JSON.parse(readFileSync('vercel.json', 'utf8'));
  const toml = readFileSync('netlify.toml', 'utf8');
  const netlify = toml.split('[[redirects]]').slice(1).map(block => {
    assert.match(block, /status = 200/);
    return [...block.matchAll(/(?:from|to) = "([^"]+)"/g)].map(m => m[1]);
  });
  assert.deepEqual(netlify[0], ['/api/*','/.netlify/functions/:splat']);
  assert.deepEqual(rewrites.slice(0, 2), prefixes.map(prefix => ({
    source: prefix + ':path*', destination: '/api/[...path]?__endpoint=:path',
  })));
  const pages = [['/admin','/admin.html'], ['/admin/*','/admin.html'], ['/privacy','/index.html'], ['/*','/index.html']];
  assert.deepEqual(netlify.slice(1), pages);
  assert.deepEqual(rewrites.slice(2).map(r => [r.source.replace(':path*','*').replace('(.*)','*'),r.destination]), pages);
  for (const source of ['/sw.js','/admin-sw.js','/manifest.json','/admin-manifest.json','/(.*).webmanifest']) {
    const block = toml.split('[[headers]]').find(b => b.includes('for = "' + source.replace('(.*)','*') + '"'));
    const rules = headers.find(h => h.source === source).headers;
    assert.ok(rules.some(h => h.key === 'Cache-Control'));
    for (const { key, value } of rules) assert.ok(block.includes(key + ' = "' + value + '"'));
  }
});
