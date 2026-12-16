import test from 'node:test';
import assert from 'node:assert/strict';
import { recordConfirmation } from '../src/engine/mobilityTracker.js';
import {
  EVENTS_KEY, LEDGER_KEY, busFareType, deleteRide, emptyLedger, kstMonth, mergeConfirmations,
  priceRides, saveRide, summarizeMonth, updateLedger,
} from '../src/engine/fareLedger.js';

const start = Date.parse('2026-12-31T12:00:00+09:00');
const min = 60000;
const ride = (id, offset, options) => ({
  id, routeNo: id, timestamp: start + offset * min, rider: 'adult', routeType: 'REGULAR', ...options,
});

test('세 권종별 기본요금, 상위등급 차액, 누적거리 5km 단위 증분과 같은 노선 제외', () => {
  for (const [rider, village, city, wide, step] of [
    ['adult', 1550, 1650, 3200, 100], ['youth', 1090, 1160, 2300, 70], ['child', 780, 830, 1600, 50],
  ]) {
    const list = priceRides([
      ride('A', 0, { rider, routeType: 'VILLAGE', distanceMeters: 3000 }),
      ride('B', 10, { rider, isTransfer: true, distanceMeters: 7000 }),
      ride('C', 20, { rider, routeType: 'WIDE', isTransfer: true, distanceMeters: 20001 }),
      ride('D', 30, { rider, isTransfer: true, distanceMeters: 4999 }),
      ride('E', 40, { rider, isTransfer: true, distanceMeters: 1 }),
      ride('F', 50, { rider, isTransfer: true }),
      ride('F', 55, { rider, isTransfer: true }),
    ]);
    assert.deepEqual(list.map(r => r.amount), [village, city - village, wide - city + step, 0, step, city, city]);
    assert.equal(list[3].saving, city);
  }
  assert.equal(busFareType({ routeType: 'EXPRESS', routeTypeLabel: '좌석형시내버스' }), 'SEAT');
  assert.equal(busFareType({ routeType: 'EXPRESS', routeTypeLabel: '직행좌석형시내버스' }), 'EXPRESS');
});

test('하차 후 주간 30분과 야간 60분 경계, KST 새 달 및 이전 달에서 이어지는 환승', () => {
  const off = start + 55 * min;
  for (const [offset, expected] of [[85, 0], [86, 1650]]) {
    assert.equal(priceRides([ride('A', 0, { alightedAt: off }), ride('B', offset, { isTransfer: true })])[1].amount, expected);
  }
  const jan = Date.parse('2026-12-31T15:00:00Z');
  const first = ride('a', 0, { timestamp: jan - 60 * min });
  const second = ride('b', 0, { timestamp: jan, isTransfer: true });
  assert.equal(kstMonth(jan - 1), '2026-12');
  assert.equal(kstMonth(jan), '2027-01');
  assert.equal(summarizeMonth([first], kstMonth(jan)).count, 0);
  const month = summarizeMonth([second, first], '2027-01');
  assert.deepEqual([month.total, month.count, month.saving], [0, 1, 1650]);
  assert.equal(month.days.get('2027-01-01')[0].routeNo, 'b');
  assert.equal(summarizeMonth([second, first], '2026-12').total, 1650);
  assert.equal(priceRides([first, { ...second, timestamp: jan + 1 }])[1].amount, 1650);
});

test('Wave 3-A 로그 재생·중복 방지·하차 갱신·금액 수정·삭제 후 복원 방지·200건 밖 보관', () => {
  const routes = [{ id: '60', routeNo: '60', stops: [{ id: 'a', name: '출발' }, { id: 'b', name: '환승' }] }];
  const state = { selectedRouteId: '60', boardStop: routes[0].stops[0], targetStopId: 'b', candidates: [] };
  const board = recordConfirmation([], state, 'board', routes, null, start, 'r1');
  const store = new Map([[EVENTS_KEY, JSON.stringify(board.events)]]);
  const storage = { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) };
  const { rows: [one] } = updateLedger(storage);
  assert.equal(one.boardStop, '출발');
  updateLedger(storage, s => saveRide(s, { ...one, amount: 0 }));
  const { events } = recordConfirmation(board.events, { ...state, activeTripId: 'r1' }, 'transfer', routes, null, start + min);
  storage.setItem(EVENTS_KEY, JSON.stringify(events));
  let saved = updateLedger(storage);
  assert.equal(saved.rows.length, 1);
  assert.equal(saved.rows[0].alightStop, '환승');
  assert.equal(summarizeMonth(saved.rows, '2026-12').total, 0);
  updateLedger(storage, s => deleteRide(s, 'r1'));
  assert.equal(updateLedger(storage).rows.length, 0);
  assert.equal(JSON.parse(store.get(LEDGER_KEY)).rows.length, 0);
  saved = mergeConfirmations(emptyLedger(), events);
  const newer = Array.from({ length: 200 }, (_, i) => ride('x' + i, i + 1));
  assert.equal(mergeConfirmations(saved, [...newer, { ...one, id: 'sim', simulation: true }]).rows.length, 201);
});

test('직접 등록, 날짜 이동, 편집, 삭제 후 일별 목록과 합계 재계산', () => {
  const row = ride('7', 0, { source: 'manual', amount: 1850 });
  const created = saveRide(emptyLedger(), row);
  assert.equal(summarizeMonth(created.rows, '2026-12').total, 1850);
  const edited = saveRide(created, { ...row, timestamp: start + 86400000, amount: 1950 });
  assert.equal(summarizeMonth(edited.rows, '2026-12').total, 0);
  assert.equal(summarizeMonth(edited.rows, '2027-01').total, 1950);
  assert.throws(() => saveRide(created, { ...row, amount: -1 }));
  assert.deepEqual(deleteRide(edited, '7'), emptyLedger());
});

test('자동 분류한 노선의 버스 유형을 바꾸면 기존 GBIS 라벨보다 직접 선택한 유형을 우선한다', () => {
  const event = ride('7000', 0, { routeType: 'EXPRESS', routeTypeLabel: '직행좌석형시내버스' });
  const ledger = mergeConfirmations(emptyLedger(), [event]);
  assert.equal(priceRides(ledger.rows)[0].amount, 3200);
  const edited = saveRide(ledger, { ...ledger.rows[0], routeType: 'VILLAGE' });
  assert.equal(priceRides(mergeConfirmations(edited, [event]).rows)[0].amount, 1550);
});
