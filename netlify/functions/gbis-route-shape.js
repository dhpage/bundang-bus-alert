import { RESTRICTED_NOTICE, transitRestriction } from '../../src/services/transitPolicy.js';
import { knownBlockedRoute } from './_lib/seongnamCarriers.js';
import { withCors } from './_lib/cors.js';
import { errorEnvelope, fetchGbisOperation, jsonResponse, okEnvelope } from './_lib/gbisClient.js';
import { openRouteShapeStore } from './_lib/routeShapeStore.js';
import { isRouteCoordinate, isRouteShape } from '../../src/engine/routeGeometry.js';

const SHAPE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 60 * 1000;
const QUOTA_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_MEMORY_ENTRIES = 128;

function readNumber(value) {
  return typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
}

function normalizeCoordinates(items) {
  const rows = items.flatMap((item) => {
    const sequence = readNumber(item?.lineSeq);
    const point = [readNumber(item?.x), readNumber(item?.y)];
    return Number.isSafeInteger(sequence) && sequence >= 0 && isRouteCoordinate(point) &&
      point[0] !== 0 && point[1] !== 0 ? [{ sequence, point }] : [];
  }).sort((a, b) => a.sequence - b.sequence);

  let previousSequence = -1;
  const coordinates = [];
  for (const { sequence, point } of rows) {
    if (sequence === previousSequence) continue;
    previousSequence = sequence;
    const previous = coordinates.at(-1);
    if (previous?.[0] !== point[0] || previous?.[1] !== point[1]) coordinates.push(point);
  }
  return coordinates;
}

function fallback(routeId) {
  return { routeId, coordinates: [], geometrySource: 'station_fallback' };
}

function shapeData(routeId, entry, geometrySource) {
  return { routeId, coordinates: entry.coordinates, geometrySource, expiresAt: entry.expiresAt };
}

function remember(cache, key, entry) {
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > MAX_MEMORY_ENTRIES) cache.delete(cache.keys().next().value);
}

export function createRouteShapeLookup() {
  const shapes = new Map();
  const failures = new Map();
  const inFlight = new Map();
  let quotaPausedUntil = 0;

  return async (routeId, event, deps) => {
    // Geometry only: veto airport / other-region IDs with zero GBIS calls. Routes reach the map only
    // after search / arrival lists applied the strict Seongnam-carrier rule.
    if (knownBlockedRoute(routeId) || transitRestriction(event?.queryStringParameters)) return fallback(routeId);
    const now = deps.now ?? Date.now;
    const warm = shapes.get(routeId);
    if (warm?.expiresAt > now()) {
      remember(shapes, routeId, warm);
      return shapeData(routeId, warm, 'cache');
    }
    shapes.delete(routeId);

    if (inFlight.has(routeId)) return inFlight.get(routeId);
    const load = async () => {
      const store = openRouteShapeStore(deps, routeId);
      const saved = await store.get(now());
      if (saved?.expiresAt > now() && saved.expiresAt <= now() + SHAPE_TTL_MS &&
          Number.isFinite(saved.expiresAt) && isRouteShape(saved.coordinates)) {
        remember(shapes, routeId, saved);
        return shapeData(routeId, saved, 'cache');
      }
      if (quotaPausedUntil > now() || failures.get(routeId) > now()) return fallback(routeId);

      let httpStatus;
      try {
        const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
        const response = await fetchGbisOperation({
          servicePath: 'busrouteservice/v2',
          operation: 'getBusRouteLineListv2',
          params: { routeId },
          listKey: 'busRouteLineList',
          apiKey: deps.apiKey,
          fetchImpl: async (...args) => {
            const result = await fetchImpl(...args);
            httpStatus = result.status;
            return result;
          },
        });
        if (httpStatus >= 400) throw new Error('Unsuccessful GBIS response');
        const coordinates = normalizeCoordinates(response.items);
        if (isRouteShape(coordinates)) {
          const entry = { coordinates, expiresAt: now() + SHAPE_TTL_MS };
          remember(shapes, routeId, entry);
          failures.delete(routeId);
          await store.set(entry);
          return shapeData(routeId, entry, 'gbis_road');
        }
      } catch (error) {
        if (httpStatus === 429 || error?.upstreamCode === '22' || error?.upstreamCode === '429') {
          quotaPausedUntil = now() + QUOTA_COOLDOWN_MS;
        }
      }

      remember(failures, routeId, now() + FAILURE_TTL_MS);
      return fallback(routeId);
    };

    const pending = load().finally(() => inFlight.delete(routeId));
    inFlight.set(routeId, pending);
    return pending;
  };
}

const lookup = createRouteShapeLookup();

async function executeCore(event, deps = {}) {
  if (String(event.httpMethod || 'GET').toUpperCase() !== 'GET') {
    return jsonResponse(405, errorEnvelope('METHOD_NOT_ALLOWED', 'GET 요청만 지원합니다.', false));
  }
  const routeId = String(event.queryStringParameters?.routeId ?? '').trim();
  if (!/^\d{1,20}$/.test(routeId)) {
    return jsonResponse(400, errorEnvelope('INVALID_PARAMETER', '올바른 노선 ID가 필요합니다.', false));
  }
  const restriction = transitRestriction(event.queryStringParameters || {});
  if (restriction || knownBlockedRoute(routeId)) {
    return jsonResponse(403, errorEnvelope('TRANSIT_RESTRICTED', restriction || RESTRICTED_NOTICE, false));
  }

  const data = await (deps.lookup ?? lookup)(routeId, event, deps);
  return jsonResponse(200, okEnvelope(data));
}

export const executeGbisRouteShape = withCors(executeCore, 'GET');

export async function handler(event) {
  return executeGbisRouteShape(event);
}
