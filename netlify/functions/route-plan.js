import {
  DEFAULT_CACHE_TTL_MS,
  RESPONSE_HEADERS,
  errorEnvelope,
  fetchGbisOperation,
  getDataGoKrApiKey,
  jsonResponse,
  okEnvelope,
  toKstIsoString,
} from './_lib/gbisClient.js';
import {
  cleanStr,
  getRouteMetadataBundle,
  normalizeStationList,
  shouldExcludeNonStopStation,
  toFiniteCoord,
} from './_lib/normalizers.js';
import { isSeongnamStation } from './_lib/seongnamCarriers.js';
import {
  planLocalTransitRoutes,
  resolveTransitEndpoint,
} from './_lib/transitGraph.js';

const LIVE_ENRICH_TIMEOUT_MS = 2200;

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
    if (stationId || stationName || (lat !== null && lng !== null)) {
      return { stationId, stationName, lat, lng };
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

async function resolveEndpoint(endpoint, deps) {
  if (endpoint.stationId) return endpoint;
  const around = endpoint.lat !== null && endpoint.lng !== null;
  const res = await fetchGbisOperation({
    servicePath: 'busstationservice/v2',
    operation: around ? 'getBusStationAroundListv2' : 'getBusStationListv2',
    params: around ? { x: endpoint.lng.toFixed(4), y: endpoint.lat.toFixed(4) } : { keyword: endpoint.stationName },
    listKey: ['busStationAroundList', 'busStationList'], cacheTtlMs: DEFAULT_CACHE_TTL_MS, ...deps,
  });
  const stations = normalizeStationList(res.items || []).filter(s => !shouldExcludeNonStopStation(s) && s.position);
  if (around) stations.sort((a, b) =>
    ((a.position.lat - endpoint.lat) ** 2 + (a.position.lng - endpoint.lng) ** 2) -
    ((b.position.lat - endpoint.lat) ** 2 + (b.position.lng - endpoint.lng) ** 2));
  else stations.sort((a, b) => Number(b.stationName === endpoint.stationName) - Number(a.stationName === endpoint.stationName));
  const station = stations[0];
  if (!station) throw new Error('ENDPOINT_UNVERIFIED');
  return { ...endpoint, stationId: station.stationId, stationName: station.stationName };
}

async function enrichWithGbis({ originInput, destInput, deps }) {
  const apiKey = getDataGoKrApiKey(deps.apiKey);
  if (!apiKey || deps.skipLive) throw new Error('ROUTE_UNVERIFIED');
  const gbisDeps = { ...deps, apiKey };
  const [origin, destination] = await Promise.all([
    resolveEndpoint(originInput, gbisDeps), resolveEndpoint(destInput, gbisDeps),
  ]);
  const via = stationId => fetchGbisOperation({
    servicePath: 'busstationservice/v2', operation: 'getBusStationViaRouteListv2',
    params: { stationId }, listKey: ['busRouteList', 'busStationViaRouteList'],
    cacheTtlMs: DEFAULT_CACHE_TTL_MS, ...gbisDeps,
  });
  const [fromVia, toVia] = await Promise.all([via(origin.stationId), via(destination.stationId)]);
  const ids = [...new Set([...fromVia.items, ...toVia.items].map(item => cleanStr(item.routeId)).filter(Boolean))];
  const bundles = new Array(ids.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(8, ids.length) }, async () => {
    while (cursor < ids.length) {
      const index = cursor++;
      bundles[index] = await getRouteMetadataBundle(ids[index], gbisDeps).catch(() => null);
    }
  }));
  const extraRoutes = [];
  const extraStations = [];
  for (const bundle of bundles) {
    if (!bundle?.routeInfo || !Array.isArray(bundle.stations) ||
        bundle.stations.length < 2 || bundle.stations.some(s => !s.hasReliableStationSequence)) {
      continue;
    }
    const stations = bundle.stations.filter(s => !s.isNonStop && !s.isNonStopException && !shouldExcludeNonStopStation(s));
    extraStations.push(...stations);
    extraRoutes.push({ routeId: bundle.routeInfo.routeId, routeName: bundle.routeInfo.routeName,
      routeType: bundle.routeInfo.routeType, intervalSec: bundle.routeInfo.peekAlloc ? bundle.routeInfo.peekAlloc * 60 : 600,
      stations });
  }
  const realtimeWaits = {};
  try {
    const arrivals = await fetchGbisOperation({ servicePath: 'busarrivalservice/v2', operation: 'getBusArrivalListv2',
      params: { stationId: origin.stationId }, listKey: 'busArrivalList', cacheTtlMs: 0, ...gbisDeps });
    for (const item of arrivals.items || []) {
      const seconds = Number(item.predictTimeSec1), minutes = Number(item.predictTime1);
      const waitSec = seconds > 0 ? seconds : minutes > 0 ? minutes * 60 : null;
      if (waitSec !== null && item.routeId) realtimeWaits[`${origin.stationId}:${cleanStr(item.routeId)}`] = { waitSec };
    }
  } catch { /* live waiting time is optional */ }
  return { origin, destination, extraStations, extraRoutes, realtimeWaits };
}

/**
 * Core handler logic for /api/route-plan (supports DI for unit testing).
 */
export async function executeRoutePlan(event, deps = {}) {
  const fetchedAt = toKstIsoString();
  const method = String(event?.httpMethod || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        ...RESPONSE_HEADERS,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
      body: '',
    };
  }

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

  const sortByRaw = cleanStr(mergedParams.sortBy).toUpperCase();
  const sortBy = ['FASTEST', 'MIN_TRANSFER', 'LOWEST_FARE'].includes(sortByRaw)
    ? sortByRaw
    : 'FASTEST';
  const departAt = cleanStr(mergedParams.departAt) || null;

  try {
    const enrichment = await enrichWithGbis({ originInput, destInput, deps });
    const plan = planLocalTransitRoutes({
      origin: enrichment.origin, destination: enrichment.destination, sortBy, departAt,
      extraStations: enrichment.extraStations, extraRoutes: enrichment.extraRoutes, realtimeWaits: enrichment.realtimeWaits, verifiedOnly: true,
    });
    if (!plan.origin || !plan.destination) throw new Error('ENDPOINT_UNVERIFIED');
    return jsonResponse(200, okEnvelope({ ...plan, isFallback: false }, fetchedAt));
  } catch {
    return jsonResponse(503, errorEnvelope('ROUTE_UNVERIFIED', '실제 버스 경로를 확인할 수 없습니다.', true, fetchedAt));
  }
}

export async function handler(event) {
  return executeRoutePlan(event);
}
