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

async function resolveLiveStationsForEndpoint(endpoint, deps, timeoutMs) {
  if (!endpoint || endpoint.stationId) return [];
  if (endpoint.lat !== null && endpoint.lng !== null) {
    const res = await fetchGbisOperation({
      servicePath: 'busstationservice/v2',
      operation: 'getBusStationAroundListv2',
      params: { x: endpoint.lng.toFixed(4), y: endpoint.lat.toFixed(4) },
      listKey: ['busStationAroundList', 'busStationList'],
      cacheTtlMs: DEFAULT_CACHE_TTL_MS,
      timeoutMs,
      ...deps,
    });
    return normalizeStationList(res.items || []).filter(
      (s) => !shouldExcludeNonStopStation(s) && isSeongnamStation(s)
    );
  }
  if (endpoint.stationName) {
    const res = await fetchGbisOperation({
      servicePath: 'busstationservice/v2',
      operation: 'getBusStationListv2',
      params: { keyword: endpoint.stationName },
      listKey: ['busStationList', 'busStationAroundList'],
      cacheTtlMs: DEFAULT_CACHE_TTL_MS,
      timeoutMs,
      ...deps,
    });
    return normalizeStationList(res.items || []).filter(
      (s) => !shouldExcludeNonStopStation(s) && isSeongnamStation(s)
    );
  }
  return [];
}

async function enrichWithGbis({ originInput, destInput, deps }) {
  const apiKey = getDataGoKrApiKey(deps.apiKey);
  if (!apiKey || deps.skipLive === true) {
    return { isFallback: true, extraStations: [], extraRoutes: [], realtimeWaits: null };
  }

  const perCallTimeout = Math.min(1800, LIVE_ENRICH_TIMEOUT_MS - 200);
  const gbisDeps = { ...deps, apiKey };
  let expired = false;

  const work = (async () => {
    const [origLive, destLive] = await Promise.all([
      resolveLiveStationsForEndpoint(originInput, gbisDeps, perCallTimeout).catch(() => []),
      resolveLiveStationsForEndpoint(destInput, gbisDeps, perCallTimeout).catch(() => []),
    ]);
    if (expired) return null;

    const extraStations = [...origLive, ...destLive];
    const resolvedOrig = resolveTransitEndpoint(originInput, extraStations);
    const resolvedDest = resolveTransitEndpoint(destInput, extraStations);
    const realtimeWaits = {};
    const extraRoutes = [];
    let gotLiveSignal = extraStations.length > 0;

    if (resolvedOrig?.station?.stationId) {
      const [arrivalRes, viaRes] = await Promise.all([
        fetchGbisOperation({
          servicePath: 'busarrivalservice/v2',
          operation: 'getBusArrivalListv2',
          params: { stationId: resolvedOrig.station.stationId },
          listKey: 'busArrivalList',
          cacheTtlMs: 0,
          timeoutMs: perCallTimeout,
          ...gbisDeps,
        }).catch(() => null),
        fetchGbisOperation({
          servicePath: 'busstationservice/v2',
          operation: 'getBusStationViaRouteListv2',
          params: { stationId: resolvedOrig.station.stationId },
          listKey: ['busRouteList', 'busStationViaRouteList'],
          cacheTtlMs: DEFAULT_CACHE_TTL_MS,
          timeoutMs: perCallTimeout,
          ...gbisDeps,
        }).catch(() => null),
      ]);
      if (expired) return null;

      if (arrivalRes && Array.isArray(arrivalRes.items)) {
        gotLiveSignal = true;
        for (const item of arrivalRes.items) {
          const rId = cleanStr(item.routeId);
          const rName = cleanStr(item.routeName);
          const min1 = Number(item.predictTime1);
          const sec1 = Number(item.predictTimeSec1);
          const waitSec =
            Number.isFinite(sec1) && sec1 > 0
              ? Math.round(sec1)
              : Number.isFinite(min1) && min1 > 0
                ? Math.round(min1 * 60)
                : null;
          if (waitSec !== null) {
            if (rId) realtimeWaits[`${resolvedOrig.station.stationId}:${rId}`] = { waitSec };
            if (rName) realtimeWaits[`${resolvedOrig.station.stationId}:${rName}`] = { waitSec };
          }
        }
      }

      if (viaRes && Array.isArray(viaRes.items) && resolvedDest?.station?.stationId) {
        gotLiveSignal = true;
        const candidateRouteIds = [...new Set(viaRes.items.map((i) => cleanStr(i.routeId)).filter(Boolean))].slice(0, 3);
        const bundles = await Promise.all(
          candidateRouteIds.map((rId) => getRouteMetadataBundle(rId, gbisDeps).catch(() => null))
        );
        if (!expired) {
          for (const bundle of bundles) {
            if (!bundle?.routeInfo || !Array.isArray(bundle.visibleStations)) continue;
            const passesDest = bundle.visibleStations.some(
              (s) => s.stationId === resolvedDest.station.stationId
            );
            if (passesDest) {
              extraRoutes.push({
                routeId: bundle.routeInfo.routeId,
                routeName: bundle.routeInfo.routeName,
                routeType: bundle.routeInfo.routeType,
                intervalSec: bundle.routeInfo.peekAlloc ? bundle.routeInfo.peekAlloc * 60 : 600,
                stations: bundle.visibleStations,
              });
            }
          }
        }
      }
    }

    return {
      isFallback: !gotLiveSignal,
      extraStations,
      extraRoutes,
      realtimeWaits: Object.keys(realtimeWaits).length > 0 ? realtimeWaits : null,
    };
  })();

  let timer;
  try {
    const result = await Promise.race([
      work,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), LIVE_ENRICH_TIMEOUT_MS);
      }),
    ]);
    expired = true;
    return result || { isFallback: true, extraStations: [], extraRoutes: [], realtimeWaits: null };
  } catch {
    return { isFallback: true, extraStations: [], extraRoutes: [], realtimeWaits: null };
  } finally {
    clearTimeout(timer);
  }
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
      origin: originInput,
      destination: destInput,
      sortBy,
      departAt,
      extraStations: enrichment.extraStations,
      extraRoutes: enrichment.extraRoutes,
      realtimeWaits: enrichment.realtimeWaits,
    });

    return jsonResponse(
      200,
      okEnvelope(
        {
          origin: plan.origin,
          destination: plan.destination,
          sortBy: plan.sortBy,
          isFallback: enrichment.isFallback,
          candidates: plan.candidates,
        },
        fetchedAt
      )
    );
  } catch {
    const fallbackPlan = planLocalTransitRoutes({
      origin: originInput,
      destination: destInput,
      sortBy,
      departAt,
    });
    return jsonResponse(
      200,
      okEnvelope(
        {
          origin: fallbackPlan.origin,
          destination: fallbackPlan.destination,
          sortBy: fallbackPlan.sortBy,
          isFallback: true,
          candidates: fallbackPlan.candidates,
        },
        fetchedAt
      )
    );
  }
}

export async function handler(event) {
  return executeRoutePlan(event);
}
