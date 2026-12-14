import {
  DEFAULT_CACHE_TTL_MS,
  RESPONSE_HEADERS,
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
  mapRouteType,
  normalizeRoutePolyline,
  normalizeRouteSearchList,
  shouldExcludeNonStopStation,
} from './_lib/normalizers.js';
import { filterEligibleSeongnamRoutes } from './_lib/seongnamCarriers.js';

const MAX_SEARCH_CANDIDATES = 25;

/**
 * Core handler logic for /api/gbis-route (supports DI for unit testing).
 * - ?keyword=<query> -> mode: "search" (filtered to 17 Seongnam carriers + Seongnam stops)
 * - ?routeId=<id>    -> mode: "detail"
 */
export async function executeGbisRoute(event, deps = {}) {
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
  const routeId = cleanStr(query.routeId);
  const keyword = cleanStr(query.keyword);

  if (!routeId && !keyword) {
    return jsonResponse(
      400,
      errorEnvelope(
        'INVALID_PARAMETER',
        'keyword 또는 routeId 파라미터 중 하나는 필수입니다.',
        false,
        fetchedAt
      )
    );
  }

  try {
    if (routeId) {
      const [bundle, lineRes] = await Promise.all([
        getRouteMetadataBundle(routeId, deps),
        fetchGbisOperation({
          servicePath: 'busrouteservice/v2',
          operation: 'getBusRouteLineListv2',
          params: { routeId },
          listKey: 'busRouteLineList',
          cacheTtlMs: DEFAULT_CACHE_TTL_MS,
          ...deps,
        }).catch(() => ({ empty: true, items: [] })),
      ]);

      const allStations = bundle?.stations ?? [];
      const stations =
        bundle?.visibleStations ??
        allStations.filter((s) => !shouldExcludeNonStopStation(s));
      const polyline = normalizeRoutePolyline(lineRes?.items ?? [], allStations);

      const firstStation = stations[0] ?? allStations[0] ?? null;
      const lastStation =
        stations[stations.length - 1] ?? allStations[allStations.length - 1] ?? null;
      const fallbackRouteName = cleanStr(query.routeName) || routeId;
      const fallbackType = mapRouteType(
        query.routeTypeCd,
        query.routeTypeName,
        fallbackRouteName
      );

      const route = bundle?.routeInfo ?? {
        routeId,
        routeName: fallbackRouteName,
        routeType: fallbackType.routeType,
        routeTypeLabel: fallbackType.routeTypeLabel,
        regionName: cleanStr(firstStation?.regionName) || '성남',
        startStationId: cleanStr(firstStation?.stationId),
        startStationName: cleanStr(firstStation?.stationName),
        endStationId: cleanStr(lastStation?.stationId),
        endStationName: cleanStr(lastStation?.stationName),
        upFirstTime: '',
        upLastTime: '',
        downFirstTime: '',
        downLastTime: '',
        peekAlloc: null,
        nPeekAlloc: null,
        companyName: '',
      };

      return jsonResponse(
        200,
        okEnvelope(
          {
            mode: 'detail',
            route,
            stations,
            polyline,
          },
          fetchedAt
        )
      );
    }

    const searchRes = await fetchGbisOperation({
      servicePath: 'busrouteservice/v2',
      operation: 'getBusRouteListv2',
      params: { keyword },
      listKey: 'busRouteList',
      cacheTtlMs: DEFAULT_CACHE_TTL_MS,
      ...deps,
    });

    if (searchRes.empty || searchRes.items.length === 0) {
      return jsonResponse(
        200,
        okEnvelope(
          {
            mode: 'search',
            routes: [],
          },
          fetchedAt
        )
      );
    }

    const normalizedCandidates = normalizeRouteSearchList(searchRes.items, keyword).slice(
      0,
      MAX_SEARCH_CANDIDATES
    );

    const eligibleEntries = await filterEligibleSeongnamRoutes(normalizedCandidates, deps, {
      concurrency: 5,
    });

    const routes = eligibleEntries.map((entry) => ({
      ...entry.candidate,
      companyName: entry.companyName || entry.routeBundle?.routeInfo?.companyName || '',
    }));

    return jsonResponse(
      200,
      okEnvelope(
        {
          mode: 'search',
          routes,
        },
        fetchedAt
      )
    );
  } catch (err) {
    return handleEndpointError(err, fetchedAt);
  }
}

export async function handler(event) {
  return executeGbisRoute(event);
}
