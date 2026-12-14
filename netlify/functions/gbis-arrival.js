import {
  RESPONSE_HEADERS,
  ROUTE_META_CACHE_TTL_MS,
  errorEnvelope,
  fetchGbisOperation,
  handleEndpointError,
  jsonResponse,
  okEnvelope,
  toKstIsoString,
} from './_lib/gbisClient.js';
import {
  cleanStr,
  getRouteMetadataBundle,
  normalizeArrivals,
} from './_lib/normalizers.js';
import { filterEligibleSeongnamRoutes } from './_lib/seongnamCarriers.js';

/**
 * Fetches all routes passing through a station using GBIS v2 getBusStationViaRouteListv2
 * (with fallback to getBusStationRouteListv2 and non-fatal degradation if unavailable).
 */
async function fetchStationViaRoutes(stationId, deps) {
  try {
    return await fetchGbisOperation({
      servicePath: 'busstationservice/v2',
      operation: 'getBusStationViaRouteListv2',
      params: { stationId },
      listKey: ['busRouteList', 'busStationViaRouteList'],
      cacheTtlMs: ROUTE_META_CACHE_TTL_MS,
      ...deps,
    });
  } catch (err) {
    if (err?.code === 'MISSING_API_KEY') {
      throw err;
    }
    try {
      return await fetchGbisOperation({
        servicePath: 'busstationservice/v2',
        operation: 'getBusStationRouteListv2',
        params: { stationId },
        listKey: ['busRouteList', 'busStationViaRouteList'],
        cacheTtlMs: ROUTE_META_CACHE_TTL_MS,
        ...deps,
      });
    } catch {
      return { empty: true, items: [] };
    }
  }
}

function mergeArrivalAndViaRoutes(arrivalItems = [], viaItems = []) {
  const merged = new Map();

  for (const viaItem of viaItems) {
    const rId = cleanStr(viaItem?.routeId);
    if (!rId) continue;
    merged.set(rId, {
      routeId: rId,
      regionName: cleanStr(viaItem.regionName),
      viaItem,
      arrivalItem: null,
    });
  }

  for (const arrivalItem of arrivalItems) {
    const rId = cleanStr(arrivalItem?.routeId);
    if (!rId) continue;
    const existing = merged.get(rId);
    if (existing) {
      existing.arrivalItem = arrivalItem;
      if (!existing.regionName) {
        existing.regionName = cleanStr(arrivalItem.regionName);
      }
    } else {
      merged.set(rId, {
        routeId: rId,
        regionName: cleanStr(arrivalItem.regionName),
        viaItem: null,
        arrivalItem,
      });
    }
  }

  return Array.from(merged.values());
}

function sortNormalizedArrivals(arrivals = []) {
  return [...arrivals].sort((a, b) => {
    const aHasBus = a.firstBus !== null;
    const bHasBus = b.firstBus !== null;
    if (aHasBus !== bHasBus) return aHasBus ? -1 : 1;

    if (aHasBus && bHasBus) {
      const aEta = a.firstBus.rawEtaSec ?? Number.MAX_SAFE_INTEGER;
      const bEta = b.firstBus.rawEtaSec ?? Number.MAX_SAFE_INTEGER;
      if (aEta !== bEta) return aEta - bEta;
    }

    return a.routeName.localeCompare(b.routeName, 'ko', { numeric: true });
  });
}

/**
 * Core handler logic for /api/gbis-arrival (supports DI for unit testing).
 * - ?stationId=<id> (required)
 * - ?routeId=<id> (optional filter, preserves backward compatibility)
 * - ?stationName=<hint> & ?mobileNo=<hint> (optional metadata hints)
 */
export async function executeGbisArrival(event, deps = {}) {
  const fetchedAt = toKstIsoString();
  const method = String(event?.httpMethod || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        ...RESPONSE_HEADERS,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
      },
      body: '',
    };
  }

  if (method !== 'GET') {
    return jsonResponse(
      405,
      errorEnvelope('METHOD_NOT_ALLOWED', 'GET 요청만 지원합니다.', false, fetchedAt)
    );
  }

  const query = event?.queryStringParameters || {};
  const stationId = cleanStr(query.stationId);
  const routeId = cleanStr(query.routeId);
  const stationNameHint = cleanStr(query.stationName);
  const mobileNoHint = cleanStr(query.mobileNo);

  if (!stationId) {
    return jsonResponse(
      400,
      errorEnvelope('INVALID_PARAMETER', 'stationId 파라미터는 필수입니다.', false, fetchedAt)
    );
  }

  try {
    // Route-scoped backward-compatible mode
    if (routeId) {
      const [arrivalRes, routeBundle] = await Promise.all([
        fetchGbisOperation({
          servicePath: 'busarrivalservice/v2',
          operation: 'getBusArrivalListv2',
          params: { stationId },
          listKey: 'busArrivalList',
          cacheTtlMs: 0,
          ...deps,
        }),
        getRouteMetadataBundle(routeId, deps).catch(() => null),
      ]);

      const filteredItems =
        arrivalRes.empty || arrivalRes.items.length === 0
          ? []
          : arrivalRes.items.filter((item) => cleanStr(item.routeId) === routeId);

      const itemsToNormalize =
        filteredItems.length > 0 ? filteredItems : [{ stationId, routeId }];

      const arrivals = normalizeArrivals(itemsToNormalize, {
        stationId,
        stationNameHint,
        mobileNoHint,
        routeBundle,
        fetchedAt,
      });

      return jsonResponse(200, okEnvelope(arrivals, fetchedAt));
    }

    // Station-centric Canary mode: fetch live arrivals + all passing routes in parallel,
    // filter to 17 Seongnam carriers + Seongnam stops, and enrich firstBus.position.
    const [arrivalRes, viaRoutesRes] = await Promise.all([
      fetchGbisOperation({
        servicePath: 'busarrivalservice/v2',
        operation: 'getBusArrivalListv2',
        params: { stationId },
        listKey: 'busArrivalList',
        cacheTtlMs: 0,
        ...deps,
      }),
      fetchStationViaRoutes(stationId, deps),
    ]);

    const mergedCandidates = mergeArrivalAndViaRoutes(
      arrivalRes.items,
      viaRoutesRes.items
    );

    if (mergedCandidates.length === 0) {
      return jsonResponse(200, okEnvelope([], fetchedAt));
    }

    const eligibleEntries = await filterEligibleSeongnamRoutes(mergedCandidates, deps, {
      concurrency: 5,
      allowEmptyRegionFallback: true,
      assumeSeongnamStop: true,
    });

    if (eligibleEntries.length === 0) {
      return jsonResponse(200, okEnvelope([], fetchedAt));
    }

    const routeBundlesById = new Map();
    for (const entry of eligibleEntries) {
      if (entry.routeBundle && entry.candidate?.routeId) {
        routeBundlesById.set(entry.candidate.routeId, entry.routeBundle);
      }
    }

    const arrivals = sortNormalizedArrivals(
      normalizeArrivals(
        eligibleEntries.map((entry) => entry.candidate),
        {
          stationId,
          stationNameHint,
          mobileNoHint,
          routeBundlesById,
          fetchedAt,
        }
      )
    );

    return jsonResponse(200, okEnvelope(arrivals, fetchedAt));
  } catch (err) {
    return handleEndpointError(err, fetchedAt);
  }
}

export async function handler(event) {
  return executeGbisArrival(event);
}
