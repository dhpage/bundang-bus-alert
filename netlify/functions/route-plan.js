import { AIRPORT_NOTICE, isAirportStation, isAirportQuery } from '../../src/services/transitPolicy.js';
import { withCors } from './_lib/cors.js';
import {
  errorEnvelope,
  jsonResponse,
  okEnvelope,
  toKstIsoString,
} from './_lib/gbisClient.js';
import { cleanStr, toFiniteCoord } from './_lib/normalizers.js';
import { planMultiCandidateTransitRoutes } from './_lib/aiTransitTools.js';
import { parseRouteDeparture } from '../../src/engine/routeTime.js';

function tryParseJson(value) {
  if (!value || typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function parseEndpointInput(obj, fallbackParams = {}, prefixList = []) {
  if (obj && typeof obj === 'object') {
    const stationId = cleanStr(obj.stationId || obj.id);
    const stationName = cleanStr(obj.stationName || obj.name || obj.query);
    const lat = toFiniteCoord(obj.position?.lat ?? obj.lat);
    const lng = toFiniteCoord(obj.position?.lng ?? obj.lng);
    const expandAroundSelected = Boolean(obj.expandAroundSelected);
    if (stationId || stationName || (lat !== null && lng !== null)) {
      return {
        stationId,
        stationName,
        lat,
        lng,
        ...(expandAroundSelected ? { expandAroundSelected } : {}),
      };
    }
  }
  if (typeof obj === 'string' && cleanStr(obj)) {
    const parsedObj = tryParseJson(obj);
    if (parsedObj) return parseEndpointInput(parsedObj);
    return { stationId: '', stationName: cleanStr(obj), lat: null, lng: null };
  }

  for (const prefix of prefixList) {
    const stationId = cleanStr(fallbackParams[`${prefix}StationId`]);
    const stationName = cleanStr(
      fallbackParams[`${prefix}Name`] || fallbackParams[`${prefix}StationName`]
    );
    const lat = toFiniteCoord(fallbackParams[`${prefix}Lat`]);
    const lng = toFiniteCoord(fallbackParams[`${prefix}Lng`]);
    if (stationId || stationName || (lat !== null && lng !== null)) {
      return { stationId, stationName, lat, lng };
    }
  }
  return null;
}

/**
 * Core handler logic for /api/route-plan (supports DI for unit testing).
 */
async function executeRoutePlanCore(event, deps = {}) {
  const fetchedAt = toKstIsoString();
  const method = String(event?.httpMethod || 'GET').toUpperCase();

  if (method !== 'GET' && method !== 'POST') {
    return jsonResponse(
      405,
      errorEnvelope('METHOD_NOT_ALLOWED', 'GET 또는 POST 요청만 지원합니다.', false, fetchedAt)
    );
  }

  const query = event?.queryStringParameters || {};
  let body = {};
  if (method === 'POST' && event?.body) {
    try {
      body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
    } catch {
      return jsonResponse(
        400,
        errorEnvelope('INVALID_JSON', '요청 본문이 올바른 JSON 형식이 아닙니다.', false, fetchedAt)
      );
    }
  }

  const mergedParams = { ...query, ...(body && typeof body === 'object' ? body : {}) };
  const originInput = parseEndpointInput(mergedParams.origin, mergedParams, ['origin']);
  const destInput = parseEndpointInput(mergedParams.destination, mergedParams, [
    'dest',
    'destination',
  ]);

  if (!originInput || !destInput) {
    return jsonResponse(
      400,
      errorEnvelope(
        'INVALID_PARAMETER',
        '출발지(origin)와 도착지(destination) 정보가 모두 필요합니다.',
        false,
        fetchedAt
      )
    );
  }

  if ([originInput, destInput].some(s => isAirportStation(s) || isAirportQuery(s.stationName))) {
    return jsonResponse(403, errorEnvelope('TRANSIT_RESTRICTED', AIRPORT_NOTICE, false, fetchedAt));
  }

  const sortByRaw = cleanStr(mergedParams.sortBy).toUpperCase();
  const sortBy = ['FASTEST', 'MIN_TRANSFER', 'LOWEST_FARE'].includes(sortByRaw)
    ? sortByRaw
    : 'FASTEST';
  const departAt = cleanStr(mergedParams.departAt) || null;
  if (departAt && !Number.isFinite(parseRouteDeparture(departAt))) {
    return jsonResponse(400, errorEnvelope(
      'INVALID_DEPARTURE_TIME', '출발 시각을 올바른 ISO 날짜와 시간으로 입력해 주세요.', false, fetchedAt
    ));
  }

  try {
    const result = await planMultiCandidateTransitRoutes({
      originInput,
      destInput,
      sortBy,
      departAt,
      deps,
    });
    if (!result?.plan?.origin || !result?.plan?.destination) {
      throw new Error(result?.failureCode || 'ENDPOINT_UNVERIFIED');
    }
    return jsonResponse(200, okEnvelope({ ...result.plan, isFallback: false }, fetchedAt));
  } catch {
    return jsonResponse(
      503,
      errorEnvelope('ROUTE_UNVERIFIED', '실제 버스 경로를 확인할 수 없습니다.', true, fetchedAt)
    );
  }
}

export const executeRoutePlan = withCors(executeRoutePlanCore, 'GET, POST');

export async function handler(event) {
  return executeRoutePlan(event);
}
