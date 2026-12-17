import test from 'node:test';
import assert from 'node:assert/strict';
import { busMarkerGeometry, computeDeclutteredBusLayout } from '../src/components/map/mapStyles.js';
import { searchResultDirection } from '../src/services/directionLabels.js';
import { executeGbisStation } from '../netlify/functions/gbis-station.js';
import { clearGbisCache } from '../netlify/functions/_lib/gbisClient.js';

const project = ([lng, lat]) => ({ x: (lng - 127) * 10000, y: (lat - 37) * -10000 });
const map = { project, unproject: ([x, y]) => ({ lng: 127 + x / 10000, lat: 37 - y / 10000 }) };

test('분산점·실제점 1:1, 긴 선·미세 이동·좌표 변환 실패와 필터 변경', () => {
  const buses = Array.from({ length: 18 }, (_, id) => ({
    busId: String(id), position: { lat: 37.4, lng: 127.15 }, routeName: '1500-2',
  }));
  for (const list of [buses, buses.slice(4), buses.slice(0, 1)]) {
    const layouts = computeDeclutteredBusLayout(list, { project });
    const rows = layouts.map(item => busMarkerGeometry(item, map));
    const features = rows.filter(r => r.connector).map(r => r.connector);
    assert.equal(features.length, rows.length - 1);
    assert.equal(new Set(features.map(f => f.id)).size, features.length);
    for (const row of rows) {
      if (!row.connector) { assert.equal(row.displayCoord, row.realCoord); continue; }
      assert.deepEqual(row.connector.geometry.coordinates, [row.realCoord, row.displayCoord]);
      const start = project(row.realCoord), end = project(row.displayCoord);
      assert.ok(Math.hypot(end.x - start.x - row.dx, end.y - start.y - row.dy) < 1e-6);
    }
  }
  const tiny = { key: 'bus', coord: [127, 37], dx: 0.05, dy: 0 };
  assert.ok(busMarkerGeometry(tiny, map).connector);
  for (const invalid of [null, { project, unproject: () => ({ lng: NaN, lat: 0 }) }, { project, unproject: () => ({ lng: 126, lat: 35 }) }]) {
    const row = busMarkerGeometry(tiny, invalid);
    assert.equal(row.connector, null);
    assert.equal(row.dx, 0);
    assert.equal(row.displayCoord, row.realCoord);
  }
});

test('정류장 제출 결과 전체의 방향을 직진 우선으로 보완하고 추천 요청과 캐시 적중 시 부가 호출을 생략한다', async () => {
  clearGbisCache();
  const base = { x: 127.12, y: 37.4, stationName: '가상역', regionName: '성남' };
  const rows = Array.from({ length: 13 }, (_, i) => ({ ...base, stationId: String(206099010 + i) }));
  rows.push({ ...base, stationId: '206099090', directionName: '판교역 방면' });
  let via = 0, route = 0, concurrent = 0, peak = 0;
  const deps = { apiKey: 'test', fetchImpl: async url => {
    const parsed = new URL(url);
    const op = parsed.pathname.split('/').at(-1);
    const id = parsed.searchParams.get('stationId');
    const routeId = parsed.searchParams.get('routeId');
    let msgBody;
    if (op === 'getBusStationListv2') msgBody = { busStationList: rows };
    else if (op === 'getBusStationViaRouteListv2') {
      via++;
      peak = Math.max(peak, ++concurrent);
      await new Promise(resolve => setTimeout(resolve, 2));
      concurrent--;
      msgBody = { busRouteList: id === '206099090' ? [] : ['turn', 'straight'].map(dir => ({ routeId: dir + id })) };
    } else if (op === 'getBusRouteInfoItemv2') {
      msgBody = { busRouteInfoItem: { routeId, routeName: '50' } };
    } else {
      route++;
      const forward = routeId.startsWith('straight');
      msgBody = { busRouteStationList: [
        { ...base, stationId: '206099000', stationName: '이전', y: 37.39, stationSeq: 1 },
        { ...base, stationId: routeId.slice(-9), stationSeq: 2 },
        { ...base, stationId: forward ? '206099002' : '206099001', stationName: forward ? '직진역' : '우회전역',
          x: forward ? 127.12 : 127.13, y: forward ? 37.41 : 37.4, stationSeq: 3 },
      ] };
    }
    return Response.json({ msgHeader: { resultCode: 0 }, msgBody });
  } };
  const submit = async directions => JSON.parse((await executeGbisStation({
    queryStringParameters: { keyword: '가상역', directions },
  }, deps)).body).data.stations;
  await submit('none');
  assert.equal(via, 0);
  const data = await submit('results');
  assert.equal(data.length, rows.length);
  assert.ok(peak <= 4);
  assert.deepEqual(data.slice(0, 13).map(searchResultDirection), Array(13).fill('직진역 방향'));
  assert.equal(searchResultDirection(data.at(-1)), '판교역 방향');
  const count = [via, route];
  await submit('results');
  assert.deepEqual([via, route], count);
  assert.equal(searchResultDirection({ nextStationName: '야탑역 방향' }), '야탑역 방향');
  assert.equal(searchResultDirection({ directionLabel: '차고지대기(미정차)' }), '');
});
