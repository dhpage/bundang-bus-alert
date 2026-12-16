import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouteShapeClient } from '../src/services/routeShapeApi.js';

const coordinates = [[127.11, 37.4], [127.12, 37.42]];
const shape = (geometrySource = 'gbis_road', expiresAt) => Response.json({
  ok: true, data: { geometrySource, coordinates, expiresAt },
});

function localStorageFixture() {
  let raw = null;
  return {
    getItem: () => raw,
    setItem: (_key, value) => { raw = value; },
    keys: () => JSON.parse(raw).map(([key]) => key),
  };
}

test('the browser uses the Capacitor API base and shares one network request between consumers', async () => {
  let calls = 0;
  const client = createRouteShapeClient({
    storage: null,
    baseUrl: 'https://bundang-bus-alert.netlify.app/',
    async fetchImpl(url) {
      calls++;
      assert.equal(url, 'https://bundang-bus-alert.netlify.app/.netlify/functions/gbis-route-shape?routeId=204000079');
      return shape();
    },
  });
  const result = await Promise.all([client('204000079'), client(204000079)]);
  assert.deepEqual(result, Array(2).fill({ coordinates, geometrySource: 'gbis_road' }));
  assert.deepEqual(await client('204000079'), { coordinates, geometrySource: 'cache' });
  assert.equal(calls, 1);
});

test('localStorage LRU is bounded, remembers access order, and honors server expiration', async () => {
  const storage = localStorageFixture();
  let time = 1500;
  let calls = 0;
  const settings = { baseUrl: '', storage, now: () => time, async fetchImpl(url) {
    calls++;
    assert.match(url, /^\/\.netlify\/functions\/gbis-route-shape\?routeId=/);
    return shape('cache', time + 1000);
  } };
  const original = createRouteShapeClient(settings);
  for (let id = 1; id <= 12; id++) await original(id);
  assert.equal((await original(1)).geometrySource, 'cache');
  await original(13);
  assert.deepEqual(storage.keys(), ['3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '1', '13']);

  const restarted = createRouteShapeClient(settings);
  assert.equal((await restarted(1)).geometrySource, 'cache');
  assert.equal(calls, 13);
  time += 1000;
  assert.deepEqual(await restarted(1), { coordinates, geometrySource: 'cache' });
  assert.equal(calls, 14);
});

test('the client can use valid shapes with blocked or corrupt storage and safely falls back for malformed data', async () => {
  const blocked = () => { throw new Error('Storage unavailable'); };
  for (const storage of [{ getItem: blocked, setItem: blocked }, { getItem: () => '{bad', setItem: blocked }]) {
    const client = createRouteShapeClient({ storage, fetchImpl: async () => shape() });
    assert.deepEqual(await client('1'), { coordinates, geometrySource: 'gbis_road' });
    assert.equal((await client('1')).geometrySource, 'cache');
  }
  let calls = 0;
  let time = 1000;
  const invalid = createRouteShapeClient({ storage: null, now: () => time, async fetchImpl() {
    calls++;
    return calls === 1 ? Response.json({ ok: true, data: { geometrySource: 'gbis_road', coordinates: [[0, NaN], [1, 2]] } }) : shape();
  } });
  assert.deepEqual(await invalid('bad-id'), { coordinates: [], geometrySource: 'station_fallback' });
  assert.deepEqual(await invalid('1'), { coordinates: [], geometrySource: 'station_fallback' });
  assert.equal((await invalid(1)).geometrySource, 'station_fallback');
  time += 60_000;
  assert.equal((await invalid(1)).geometrySource, 'gbis_road');
  assert.equal(calls, 2);
});
