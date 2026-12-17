import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { estimateTimetableDispatch as estimate } from '../src/engine/timetable.js';

test('numeric, compact, and range intervals yield KST estimates up to 5 upcoming slots', () => {
  const result = estimate({
    schedule: { firstTime: 530, lastTime: '0612', peekAlloc: 10 },
    nowIso: '2026-12-14T05:49:00+09:00',
  });
  assert.equal(result.available, true);
  assert.equal(result.status, 'available');
  assert.equal(result.firstTime, '05:30');
  assert.equal(result.lastTime, '06:12');
  assert.equal(result.source, 'interval_estimated');
  assert.deepEqual(result.upcomingTimes, ['05:50', '06:00', '06:10']);

  const ranged = estimate({
    schedule: { firstTime: '05:30', lastTime: '23:00', peekAlloc: '10~15', nPeekAlloc: '15분' },
    nowIso: '2026-12-14T08:02:00+09:00',
  });
  assert.equal(ranged.available, true);
  assert.equal(ranged.canEstimateNext, true);
  assert.equal(ranged.peekAlloc, 13);
  assert.equal(ranged.nPeekAlloc, 15);
  assert.equal(ranged.intervalText, '10~15');
  assert.equal(ranged.upcomingTimes.length, 5);

  const official = estimate({
    schedule: {
      firstTime: '05:30',
      lastTime: '23:00',
      peekAlloc: '12',
      metadataProvider: 'GBIS_PUBLIC',
    },
    nowIso: '2026-12-14T08:02:00+09:00',
  });
  assert.equal(official.status, 'available');
  assert.equal(official.source, 'official_fallback');
  assert.equal(official.upcomingTimes.length, 5);
});

test('rare routes with only firstTime and lastTime remain available without interval estimation', () => {
  const rare = estimate({
    schedule: { firstTime: '06:00', lastTime: '21:30', peekAlloc: null, nPeekAlloc: null },
    nowIso: '2026-12-14T10:00:00+09:00',
  });
  assert.equal(rare.available, true);
  assert.equal(rare.canEstimateNext, false);
  assert.equal(rare.status, 'available');
  assert.equal(rare.source, 'interval_estimated');
  assert.equal(rare.firstTime, '06:00');
  assert.equal(rare.lastTime, '21:30');
  assert.deepEqual(rare.upcomingTimes, []);

  const rareOfficial = estimate({
    schedule: { firstTime: '06:00', lastTime: '21:30', source: 'official_fallback' },
    nowIso: '2026-12-14T10:00:00+09:00',
  });
  assert.equal(rareOfficial.available, true);
  assert.equal(rareOfficial.source, 'official_fallback');
});

test('direction fallback ignores 00:00 missing placeholders and normalizes status/issue', () => {
  const result = estimate({
    schedule: {
      staOrder: 20,
      turnSeq: 10,
      downFirstTime: '00:00',
      downLastTime: '2500',
      upFirstTime: '0530',
      upLastTime: '2300',
      nPeekAlloc: 20,
    },
    nowIso: '06:00',
  });
  assert.equal(result.firstTime, '05:30');
  assert.equal(result.lastTime, '01:00');
  assert.equal(result.directionFallback, true);
  assert.equal(result.status, 'available');

  const copiedFallback = estimate({
    schedule: {
      staOrder: 20,
      turnSeq: 10,
      downFirstTime: '00:00',
      downLastTime: '00:00',
      upFirstTime: '05:30',
      upLastTime: '23:00',
      firstTime: '05:30',
      lastTime: '23:00',
      nPeekAlloc: 20,
    },
    nowIso: '06:00',
  });
  assert.equal(copiedFallback.directionFallback, true);

  const temporaryFailure = estimate({
    schedule: { firstTime: '00:00', lastTime: '1269', issue: 'temporary' },
    nowIso: '06:00',
  });
  assert.equal(temporaryFailure.available, false);
  assert.equal(temporaryFailure.source, null);
  assert.equal(temporaryFailure.status, 'quota_or_fetch_failed');
  assert.equal(temporaryFailure.issue, 'temporary');

  const explicitQuotaStatus = estimate({
    schedule: { status: 'quota_or_fetch_failed' },
    nowIso: '06:00',
  });
  assert.equal(explicitQuotaStatus.available, false);
  assert.equal(explicitQuotaStatus.status, 'quota_or_fetch_failed');
  assert.equal(explicitQuotaStatus.issue, 'temporary');

  const upstreamMissing = estimate({
    schedule: { status: 'unavailable_upstream' },
    nowIso: '06:00',
  });
  assert.equal(upstreamMissing.available, false);
  assert.equal(upstreamMissing.status, 'unavailable_upstream');
  assert.equal(upstreamMissing.issue, 'missing');
  assert.equal(upstreamMissing.source, null);
});

test('overnight interval and ended service calculations work across midnight', () => {
  const result = estimate({
    schedule: { firstTime: '23:30', lastTime: '01:00', nPeekAlloc: 30 },
    nowIso: '00:15',
  });
  assert.equal(result.isServiceActive, true);
  assert.equal(result.nextTimeText, '00:30');
  assert.deepEqual(result.upcomingTimes, ['00:30', '01:00']);

  const afterLast = estimate({
    schedule: { firstTime: '23:30', lastTime: '01:00', nPeekAlloc: 30 },
    nowIso: '01:10',
  });
  assert.equal(afterLast.isServiceActive, false);
  assert.equal(afterLast.nextTimeText, '23:30');

  const ended = estimate({
    schedule: { firstTime: '23:30', lastTime: '01:00', nPeekAlloc: 30 },
    status: 'ENDED',
    nowIso: '00:30',
  });
  assert.equal(ended.isServiceActive, false);
  assert.equal(ended.minutesUntil, 23 * 60);
});

test('fixed slots stay fixed and never invent slots when bounds are missing', () => {
  const result = estimate({
    schedule: {
      source: 'fixed',
      upcomingTimes: ['08:00', '08:17', '08:42', '09:05', '09:30', '10:00'],
      peekAlloc: 10,
    },
    nowIso: '08:01',
  });
  assert.equal(result.source, 'fixed');
  assert.equal(result.status, 'available');
  assert.deepEqual(result.upcomingTimes, ['08:17', '08:42', '09:05', '09:30', '10:00']);

  const emptyMissing = estimate({ schedule: { issue: 'missing' }, nowIso: '08:01' });
  assert.equal(emptyMissing.available, false);
  assert.deepEqual(emptyMissing.upcomingTimes, []);
  assert.equal(emptyMissing.source, null);
  assert.equal(emptyMissing.status, 'unavailable_upstream');
});

test('ArrivalCard, NoticesView, and SettingsView render timetable badges, retry delay, upstream missing, and v4.6 notices', async (t) => {
  const server = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });
  t.after(() => server.close());

  const [{ ArrivalCard }, { NoticesView }, { SettingsView }] = await Promise.all([
    server.ssrLoadModule('/src/components/bus/ArrivalCard.jsx'),
    server.ssrLoadModule('/src/components/menu/NoticesView.jsx'),
    server.ssrLoadModule('/src/components/menu/SettingsView.jsx'),
  ]);

  const baseArrival = {
    arrivalId: 'GBIS-206000167-241000500',
    stationId: '206000167',
    stationName: '선경아파트',
    routeId: '241000500',
    routeName: '50',
    routeType: 'REGULAR',
    directionText: '판교역 방면',
    isOrigin: true,
    status: 'WAITING_AT_GARAGE',
    firstBus: null,
    secondBus: null,
    fetchedAt: '2026-12-14T08:00:00+09:00',
  };

  // 1) Origin stop (collapsed): auto timetable ON, no visible checkbox, GBIS 공식 보완 badge + upcoming times
  const officialHtml = renderToStaticMarkup(
    React.createElement(ArrivalCard, {
      arrival: {
        ...baseArrival,
        schedule: {
          isOrigin: true,
          firstTime: '05:30',
          lastTime: '23:00',
          peekAlloc: '10~15',
          nPeekAlloc: 20,
          metadataProvider: 'GBIS_PUBLIC',
          directionFallback: true,
        },
      },
    })
  );
  assert.equal(officialHtml.includes('type="checkbox"'), false);
  assert.match(officialHtml, /시간표 자동 ON/);
  assert.match(officialHtml, /GBIS 공식 보완/);
  assert.match(officialHtml, /첫차 05:30/);
  assert.match(officialHtml, /막차 23:00/);
  assert.match(officialHtml, /평일 배차 10~20분/);
  assert.match(officialHtml, /반대 방향 시간표를 참고/);

  // 2) Interval estimated origin card shows GBIS 배차 기반 예상
  const intervalHtml = renderToStaticMarkup(
    React.createElement(ArrivalCard, {
      arrival: {
        ...baseArrival,
        schedule: {
          isOrigin: true,
          firstTime: '05:30',
          lastTime: '23:00',
          peekAlloc: 15,
        },
      },
    })
  );
  assert.match(intervalHtml, /GBIS 배차 기반 예상/);

  // 3) Fixed schedule card shows 고정 시간표
  const fixedHtml = renderToStaticMarkup(
    React.createElement(ArrivalCard, {
      arrival: {
        ...baseArrival,
        schedule: {
          isOrigin: true,
          source: 'fixed',
          upcomingTimes: ['08:15', '08:45', '09:15'],
        },
      },
    })
  );
  assert.match(fixedHtml, /고정 시간표/);
  assert.match(fixedHtml, /08:15/);

  // 4) Temporary quota/fetch delay shows retry message + button and NEVER '시간표 미제공'
  const delayHtml = renderToStaticMarkup(
    React.createElement(ArrivalCard, {
      arrival: {
        ...baseArrival,
        schedule: { isOrigin: true, status: 'quota_or_fetch_failed', issue: 'temporary' },
      },
      onRetry: () => {},
    })
  );
  assert.match(delayHtml, /시간표 조회가 일시 지연되었어요/);
  assert.match(delayHtml, /다시 시도/);
  assert.equal(delayHtml.includes('시간표 미제공'), false);

  // 5) Upstream missing shows '원본 시간표 미제공'
  const missingHtml = renderToStaticMarkup(
    React.createElement(ArrivalCard, {
      arrival: {
        ...baseArrival,
        schedule: { isOrigin: true, status: 'unavailable_upstream', issue: 'missing' },
      },
    })
  );
  assert.match(missingHtml, /원본 시간표 미제공/);

  // 6) Non-origin collapsed card keeps visible timetable toggle checkbox
  const nonOriginHtml = renderToStaticMarkup(
    React.createElement(ArrivalCard, {
      arrival: {
        ...baseArrival,
        isOrigin: false,
        schedule: { isOrigin: false, firstTime: '05:30', lastTime: '23:00', peekAlloc: 12 },
      },
    })
  );
  assert.match(nonOriginHtml, /type="checkbox"/);
  assert.match(nonOriginHtml, /시간표 OFF/);

  // 7) SettingsView & NoticesView preserve all version labels and v4.6 notes
  const settingsHtml = renderToStaticMarkup(React.createElement(SettingsView, { mode: 'dark', theme: 'dark' }));
  assert.match(settingsHtml, /v5\.0/);
  assert.doesNotMatch(settingsHtml, /\b(?:Beta|Dev)\b/);

  const noticesHtml = renderToStaticMarkup(React.createElement(NoticesView));
  // v5.0 keeps every past release notice but drops the Beta/Dev labels.
  for (const label of ['v5.0', 'v4.10', 'v4.9', 'v4.8', 'v4.7', 'v4.6', 'v4.5', 'v4.4', 'v4.3', 'v4.1']) {
    assert.ok(noticesHtml.includes(label), `공지사항에 ${label} 보존 필요`);
  }
  assert.match(noticesHtml, /GBIS 공식/);
  assert.match(noticesHtml, /다시 시도/);
  assert.match(noticesHtml, /원본 시간표 미제공/);
});
