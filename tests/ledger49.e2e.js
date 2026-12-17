import assert from 'node:assert/strict';
import { LEDGER_KEY } from '../src/engine/fareLedger.js';

export async function checkLedger49(page) {
  const board = { stationId: '206990001', stationName: '가계부 출발', position: { lat: 37.36, lng: 127.12 },
    directionLabel: '판교역 방향 · 서현역 방향', mobileNo: '07991' };
  const opposite = { ...board, stationId: '206990002', directionLabel: '정자역 방향', mobileNo: '07992' };
  const alight = { stationId: '206990003', stationName: '가계부 도착', position: { lat: 37.45, lng: 127.12 },
    directionLabel: '분당구청 방향', mobileNo: '07993' };
  const coordinates = [[127.12, 37.35], [127.12, 37.36], [127.16, 37.36],
    [127.16, 37.45], [127.12, 37.45], [127.12, 37.46]];
  const routeIds = { '749': '204000018', '750': '204000083' };
  const shapeRequests = new Map(['749', '750'].map(number => [number, {
    started: Promise.withResolvers(), response: Promise.withResolvers(),
  }]));
  const pattern = /\/\.netlify\/functions\/gbis-(?:station|route|route-shape)\?/;
  const mockGbis = async request => {
    const { pathname, searchParams } = new URL(request.request().url());
    const keyword = searchParams.get('keyword');
    const routeId = searchParams.get('routeId');
    const number = Object.keys(routeIds).find(key => routeIds[key] === routeId);
    const send = data => request.fulfill({ json: { ok: true, fetchedAt: new Date().toISOString(), data } });
    if (pathname.endsWith('/gbis-station') && ['가계부 출발', '가계부 도착'].includes(keyword)) {
      assert.equal(searchParams.get('directions'), 'results');
      return send({ stations: keyword === '가계부 출발' ? [opposite, board] : [alight] });
    }
    if (pathname.endsWith('/gbis-route')) {
      if (shapeRequests.has(keyword)) return send({ routes: [{ routeId: routeIds[keyword], routeName: keyword }] });
      if (routeId === routeIds[number] && shapeRequests.has(number)) {
        return send({ route: { routeId, routeName: number }, stations: [
          { ...board, stationSeq: 2 },
          { stationId: '206990004', stationName: '가계부 경유', stationSeq: 3, position: { lat: 37.45, lng: 127.16 } },
          { ...alight, stationSeq: 4 },
        ] });
      }
    }
    if (pathname.endsWith('/gbis-route-shape') && routeId === routeIds[number] && shapeRequests.has(number)) {
      const { started, response } = shapeRequests.get(number);
      started.resolve();
      await response.promise;
      return send({ routeId, geometrySource: 'gbis_road', coordinates });
    }
    return request.fallback();
  };
  await page.route(pattern, mockGbis);
  const ledger = page.locator('[data-ledger]');
  const button = name => ledger.getByRole('button', { name, exact: true });
  const field = name => ledger.getByLabel(name, { exact: true });
  const row = route => ledger.locator('[data-ledger-row]').filter({ hasText: new RegExp(`· ${route}(?:\\s|$)`) });
  const text = (value, parent = ledger) => parent.getByText(value, { exact: true });
  const preview = value => text(value).waitFor();
  const stored = id => page.evaluate(({ key, id }) => {
    const rows = JSON.parse(localStorage.getItem(key)).rows;
    return rows.find(ride => ride.routeNo === id);
  }, { key: LEDGER_KEY, id });

  try {
    await page.locator('nav:visible').getByRole('button', { name: '교통 가계부' }).click();
    await button('기록 추가').click();
    const date = await field('탑승 날짜').inputValue();
    await field('탑승 시각').fill('09:00');
    await field('승차 정류장').fill('가계부 출발');
    await field('승차 정류장').press('Enter');
    const boardResults = ledger.getByRole('region', { name: '승차 정류장 검색 결과' });
    await boardResults.getByRole('button', { name: /가계부 출발 판교역 방향 · 07991/ }).click();
    await field('하차 정류장').fill('가계부 도착');
    await field('하차 정류장').press('Enter');
    await ledger.getByRole('region', { name: '하차 정류장 검색 결과' })
      .getByRole('button', { name: /분당구청 방향 · 07993/ }).click();
    await text('추정 약 12.5km').waitFor();
    assert.equal(await field('이동 거리(km)').inputValue(), '12.5');
    await preview('예상 요금 1,750원');
    await field('노선번호').fill('749');
    shapeRequests.get('749').response.resolve();
    await text('도로 기준 약 17.1km').waitFor();
    await preview('예상 요금 1,850원');
    await button('저장').click();
    await text('도로 기준 약 17.1km', row('749')).waitFor();
    await text('1,850원', row('749')).waitFor();
    assert.deepEqual((await stored('749')).boardStation, {
      id: board.stationId, name: board.stationName, ...board.position, direction: '판교역 방향', mobileNo: '07991',
    });
    assert.deepEqual((await stored('749')).alightStation, {
      id: alight.stationId, name: alight.stationName, ...alight.position, direction: alight.directionLabel, mobileNo: '07993',
    });

    await row('749').getByRole('button', { name: '수정', exact: true }).click();
    await field('노선번호').fill('750');
    await text('추정 약 12.5km').waitFor();
    await shapeRequests.get('750').started.promise;
    await field('이동 거리(km)').fill('14.0');
    await preview('예상 요금 1,750원');
    const shapeResponse = page.waitForResponse(res => res.url().includes('gbis-route-shape?routeId=' + routeIds['750']));
    shapeRequests.get('750').response.resolve();
    await shapeResponse;
    await button('저장').click();
    await text('14.0km', row('750')).waitFor();
    await text('1,750원', row('750')).waitFor();
    assert.equal((await stored('750')).distanceSource, 'manual');

    await row('750').getByRole('button', { name: '수정', exact: true }).click();
    await field('노선번호').clear();
    await button('하차 정류장 검색').click();
    await ledger.getByRole('region', { name: '하차 정류장 검색 결과' })
      .getByRole('button', { name: /분당구청 방향 · 07993/ }).click();
    await text('추정 약 12.5km').waitFor();
    assert.equal(await field('이동 거리(km)').inputValue(), '12.5');
    await button('저장').click();
    await text('추정 약 12.5km', row('노선 미확인')).waitFor();
    assert.equal((await stored('')).distanceSource, 'estimated');
    await page.reload();
    await page.locator('nav:visible').getByRole('button', { name: '교통 가계부' }).click();
    await text('추정 약 12.5km', row('노선 미확인')).waitFor();

    await button('기록 추가').click();
    await field('탑승 날짜').fill(date);
    await field('탑승 시각').fill('09:10');
    await field('노선번호').fill('751');
    await field('승차 정류장').fill('직접 입력한 승차지');
    await field('하차 정류장').fill('직접 입력한 하차지');
    await field('이동 거리(km)').fill('3');
    await field('환승').check();
    await preview('예상 요금 100원');
    await button('저장').click();
    await text('직접 입력한 승차지 → 직접 입력한 하차지', row('751')).waitFor();
    await text('100원', row('751')).waitFor();

    await row('751').getByRole('button', { name: '수정', exact: true }).click();
    await field('요금').fill('240');
    await preview('입력 요금 240원');
    await button('저장').click();
    await text('240원', row('751')).waitFor();
  } finally {
    for (const { response } of shapeRequests.values()) response.resolve();
    await page.unroute(pattern, mockGbis);
  }
}
