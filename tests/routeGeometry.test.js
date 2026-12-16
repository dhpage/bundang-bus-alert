import assert from 'node:assert/strict';
import test from 'node:test';
import { distanceToPolylineMeters, sliceRouteGeometry } from '../src/engine/routeGeometry.js';

const point = (x, y) => [127 + x / 1000, 37 + y / 1000];
const stop = (x, y, stationSeq) => ({ position: { lng: point(x, y)[0], lat: point(x, y)[1] }, stationSeq });
const near = (a, b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-8, `${a} versus ${b}`);

test('bus legs begin and end at segment projections and retain the road around a bend', () => {
  const shape = [point(0, 0), point(4, 0), point(4, 4), point(7, 4)];
  const boardStation = stop(1, 0.2, 2);
  const alightStation = stop(6, 4.1, 4);
  const middle = stop(4, 2.5, 3);
  for (const passStations of [[middle], [boardStation, middle, alightStation]]) {
    const result = sliceRouteGeometry(shape, { boardStation, passStations, alightStation });
    assert.equal(result.length, 4);
    near(result[0], point(1, 0));
    assert.deepEqual(result.slice(1, -1), shape.slice(1, -1));
    near(result.at(-1), point(6, 4));
  }
});

test('ordered stop sequence follows the return side of a round trip with repeated locations', () => {
  const shape = [point(0, 0), point(2, 0), point(4, 0), point(5, 2), point(4, 0), point(2, 0), point(0, 0)];
  const result = sliceRouteGeometry(shape, {
    boardStation: stop(3, 0, 12),
    passStations: [stop(2, 0, 13)],
    alightStation: stop(1, 0, 14),
  });
  assert.equal(result.length, 3);
  near(result[0], point(3, 0));
  near(result[1], point(2, 0));
  near(result[2], point(1, 0));
});

test('repeated boarding coordinates after rounding a loop belong to distinct station visits', () => {
  const shape = [point(0, 0), point(4, 0), point(4, 4), point(0, 4), point(0, 0)];
  const result = sliceRouteGeometry(shape, {
    boardStation: stop(0, 0, 1),
    passStations: [stop(4, 0, 2), stop(4, 4, 3), stop(0, 4, 4)],
    alightStation: stop(0, 0, 5),
  });
  assert.deepEqual(result, shape);
});

test('a closed line can cross its sequenced origin and an open line cannot run backward', () => {
  const shape = [point(0, 0), point(4, 0), point(4, 4), point(0, 4), point(0, 0)];
  const leg = { boardStation: stop(0, 2, 9), alightStation: stop(2, 0, 2) };
  const result = sliceRouteGeometry(shape, leg);
  assert.equal(result.length, 3);
  near(result[0], point(0, 2));
  near(result[1], point(0, 0));
  near(result[2], point(2, 0));
  assert.deepEqual(sliceRouteGeometry(shape.slice(0, -1), leg), []);
});

test('far away or invalid shapes fail safely and the GPS metric measures the nearest segment in meters', () => {
  const road = [point(0, 0), point(10, 0), point(10, 10)];
  assert.deepEqual(sliceRouteGeometry(road, { boardStation: stop(30, 30, 1), alightStation: stop(10, 5, 2) }), []);
  assert.equal(distanceToPolylineMeters(point(5, 0), road), 0);
  assert.ok(Math.abs(distanceToPolylineMeters(point(5, 1), road) - 111.19) < 0.1);
  assert.ok(Math.abs(distanceToPolylineMeters(point(11, 5), road) - 88.80) < 0.1);
  assert.equal(distanceToPolylineMeters(point(5, 1), []), Infinity);
  assert.equal(distanceToPolylineMeters([NaN, 37], road), Infinity);
});
