import assert from 'node:assert/strict';
import { mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { mockPersistence } from './helpers/supabasePersistence.js';
import { createServerClient } from '../netlify/functions/_lib/supabaseClient.js';
import { createRouteShapeLookup, executeGbisRouteShape } from '../netlify/functions/gbis-route-shape.js';

const routeId = '204000079';
const TTL_MS = 14 * 24 * 60 * 60 * 1000;
const coordinates = [[127.10, 37.40], [127.11, 37.41], [127.12, 37.39]];
const rows = [
  { lineSeq: '8', x: '127.12', y: '37.39' },
  { lineSeq: '6', x: '127.10', y: '37.40' },
  { lineSeq: '7', x: '127.11', y: '37.41' },
  { lineSeq: '7', x: '127.11', y: '37.41' },
  { lineSeq: '9', x: '0', y: '' },
  { lineSeq: '10', x: '37.41', y: '127.11' },
  { lineSeq: '', x: '127.13', y: '37.39' },
];

const json = (items = rows) => Response.json({
  response: { msgHeader: { resultCode: '0' }, msgBody: { busRouteLineList: items } },
});
const xml = () => new Response(`<?xml version="1.0" encoding="UTF-8"?>
  <response><msgHeader><resultCode>0</resultCode></msgHeader><msgBody>
  ${rows.map(({ lineSeq, x, y }) => `<busRouteLineList><lineSeq>${lineSeq}</lineSeq><x>${x}</x><y>${y}</y></busRouteLineList>`).join('')}
  </msgBody></response>`);

function memoryStore() {
  const entries = new Map();
  return {
    entries,
    async get(key) { return entries.get(key) ?? null; },
    async set(key, data) { entries.set(key, data); },
  };
}

function invoke(deps, id = routeId, method = 'GET') {
  return executeGbisRouteShape({
    httpMethod: method,
    headers: { Origin: 'capacitor://localhost' },
    queryStringParameters: { routeId: id },
  }, { apiKey: 'test-only/key=', ...deps });
}

const dataOf = (response) => JSON.parse(response.body).data;

test('route shape validates method and ID and allows the Capacitor origin', async () => {
  const deps = { fetchImpl: () => assert.fail('invalid methods must never fetch') };
  const preflight = await invoke(deps, routeId, 'OPTIONS');
  assert.equal(preflight.statusCode, 204);
  assert.equal(preflight.headers['Access-Control-Allow-Origin'], 'capacitor://localhost');
  assert.equal((await invoke(deps, routeId, 'POST')).statusCode, 405);
  assert.equal((await invoke(deps, '../invalid')).statusCode, 400);
});

test('real XML/JSON shapes sort, filter, deduplicate requests and survive a cold process through Supabase', async () => {
  for (const [responseFactory, id] of [[json, routeId], [xml, '204000033']]) {
    const db = mockPersistence();
    let upstreamCalls = 0;
    const fixture = {
      supabase: db.client(),
      lookup: createRouteShapeLookup(),
      now: () => 1_000_000,
      async fetchImpl(url) {
        upstreamCalls++;
        const parsed = new URL(url);
        assert.equal(parsed.host, 'apis.data.go.kr');
        assert.equal(parsed.pathname, '/6410000/busrouteservice/v2/getBusRouteLineListv2');
        assert.equal(parsed.searchParams.get('routeId'), id);
        assert.equal(parsed.searchParams.get('serviceKey'), 'test-only/key=');
        return responseFactory();
      },
    };
    const initial = await Promise.all([invoke(fixture, id), invoke(fixture, id)]);
    for (const response of initial) {
      assert.equal(response.statusCode, 200);
      assert.equal(response.headers['Access-Control-Allow-Origin'], 'capacitor://localhost');
      assert.deepEqual(dataOf(response), { routeId: id, coordinates, geometrySource: 'gbis_road', expiresAt: 1_000_000 + TTL_MS });
      assert.equal(response.body.includes('test-only'), false);
    }
    assert.equal(db.rows('gbis_route_shapes').size, 1);
    assert.equal(dataOf(await invoke(fixture, id)).geometrySource, 'cache');
    assert.equal(dataOf(await invoke({ ...fixture, lookup: createRouteShapeLookup() }, id)).geometrySource, 'cache');
    assert.equal(upstreamCalls, 1);
    const expired = await invoke({ ...fixture, now: () => 1_000_000 + TTL_MS }, id);
    assert.equal(dataOf(expired).geometrySource, 'gbis_road');
    assert.equal(upstreamCalls, 2);
  }
});

test('local cache survives a cold lookup when the Supabase table has not been installed', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'bundang-route-shape-test-'));
  t.after(async () => {
    await unlink(join(directory, `v1-${routeId}.json`)).catch(() => {});
    await rmdir(directory);
  });
  const supabase = createServerClient('https://supabase.invalid', 'sb_secret_mock', undefined, async () =>
    Response.json({ code: 'PGRST205', message: 'Missing table' }, { status: 404 }));
  const fixture = {
    directory,
    env: {}, supabase,
    lookup: createRouteShapeLookup(),
    fetchImpl: async () => json(),
  };
  assert.equal(dataOf(await invoke(fixture)).geometrySource, 'gbis_road');
  const cold = await invoke({ ...fixture, lookup: createRouteShapeLookup(), fetchImpl: async () => new Response(null, { status: 429 }) });
  assert.equal(dataOf(cold).geometrySource, 'cache');
  assert.deepEqual(dataOf(cold).coordinates, coordinates);
});

test('gateway quota returns a safe fallback and pauses uncached requests while cached geometry is used', async () => {
  let time = 1_000_000;
  let upstreamCalls = 0;
  const fixture = {
    store: memoryStore(), lookup: createRouteShapeLookup(), now: () => time,
    async fetchImpl() {
      upstreamCalls++;
      if (upstreamCalls !== 2) return json();
      return new Response(`<OpenAPI_ServiceResponse><cmmMsgHeader>
        <returnReasonCode>22</returnReasonCode><returnAuthMsg>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR</returnAuthMsg>
        <errMsg>test-only/key=</errMsg></cmmMsgHeader></OpenAPI_ServiceResponse>`);
    },
  };
  assert.equal(dataOf(await invoke(fixture)).geometrySource, 'gbis_road');
  const limited = await invoke(fixture, '42');
  assert.deepEqual(dataOf(limited), { routeId: '42', coordinates: [], geometrySource: 'station_fallback' });
  assert.equal(limited.body.includes('test-only'), false);
  assert.equal(dataOf(await invoke(fixture, '43')).geometrySource, 'station_fallback');
  assert.equal(dataOf(await invoke(fixture)).geometrySource, 'cache');
  assert.equal(upstreamCalls, 2);
  time += 5 * 60 * 1000;
  assert.equal(dataOf(await invoke(fixture, '43')).geometrySource, 'gbis_road');
  assert.equal(upstreamCalls, 3);
});

test('HTTP errors and unusable shapes fall back without persisting a fabricated geometry', async () => {
  for (const responseFactory of [() => new Response(null, { status: 503 }), () => json([rows[0], rows[0]])]) {
    let upstreamCalls = 0;
    const store = memoryStore();
    const fixture = {
      lookup: createRouteShapeLookup(), store,
      async fetchImpl() { upstreamCalls++; return responseFactory(); },
    };
    assert.equal(dataOf(await invoke(fixture)).geometrySource, 'station_fallback');
    assert.equal(dataOf(await invoke(fixture)).geometrySource, 'station_fallback');
    assert.equal(upstreamCalls, 1);
    assert.equal(store.entries.size, 0);
  }
});
