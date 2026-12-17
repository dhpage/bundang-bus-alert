import { RESTRICTED_NOTICE, transitRestriction, isSupportedRoute, isBlockedRoute } from '../../src/services/transitPolicy.js';
import { loadSupportedRouteBundle } from './_lib/seongnamCarriers.js';
import { withCors } from './_lib/cors.js';
import {
  DEFAULT_CACHE_TTL_MS,
  errorEnvelope,
  fetchGbisOperation,
  handleEndpointError,
  jsonResponse,
  okEnvelope,
  toKstIsoString,
} from './_lib/gbisClient.js';
import {
  cleanStr,
  mapRouteType,
  normalizeRoutePolyline,
  normalizeRouteSearchList,
  shouldExcludeNonStopStation,
} from './_lib/normalizers.js';
import { supportedRoutes } from '../../src/services/transitCatalog.js';

const MAX_SEARCH_CANDIDATES = 25;

/**
 * Core handler logic for /api/gbis-route (supports DI for unit testing).
 * - ?keyword=<query> -> mode: "search" (verified carriers or city-licensed routes)
 * - ?routeId=<id>    -> mode: "detail"
 */
async function executeGbisRouteCore(event, deps = {}) {
  const fetchedAt = toKstIsoString();
  const method = String(event?.httpMethod || 'GET').toUpperCase();

  if (method !== 'GET') {
    return jsonResponse(
      405,
      errorEnvelope('METHOD_NOT_ALLOWED', 'GET 요청만 지원합니다.', false, fetchedAt)
    );
  }

  const query = event?.queryStringParameters || {};
  const routeId = cleanStr(query.routeId);
  const keyword = cleanStr(query.keyword);

  const restriction = transitRestriction(query);
  // Airport / other-region IDs stop here before any GBIS call.
  if (restriction || (routeId && isBlockedRoute({ routeId }))) {
    return jsonResponse(403, errorEnvelope('TRANSIT_RESTRICTED', restriction || RESTRICTED_NOTICE, false));
  }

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
      const bundle = await loadSupportedRouteBundle(routeId, deps);
      if (!bundle) return jsonResponse(403, errorEnvelope('TRANSIT_RESTRICTED', RESTRICTED_NOTICE, false));
      const lineRes = await fetchGbisOperation({
          servicePath: 'busrouteservice/v2',
          operation: 'getBusRouteLineListv2',
          params: { routeId },
          listKey: 'busRouteLineList',
          cacheTtlMs: DEFAULT_CACHE_TTL_MS,
          ...deps,
      }).catch(() => ({ empty: true, items: [] }));

      const allStations = bundle?.stations ?? [];
      const stations =
        bundle?.visibleStations ??
        allStations.filter((s) => !shouldExcludeNonStopStation(s));
      const polyline = normalizeRoutePolyline(lineRes?.items ?? [], allStations);

      const firstStation = stations[0] ?? allStations[0] ?? null;
      const lastStation =
        stations[stations.length - 1] ?? allStations[allStations.length - 1] ?? null;
      const fallbackRouteName = supportedRoutes.get(routeId)?.routeName || routeId;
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
        regionName: cleanStr(firstStation?.regionName),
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
        companyName: supportedRoutes.get(routeId)?.companyName || '',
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

    const routes = normalizeRouteSearchList(searchRes.items, keyword)
      .filter(isSupportedRoute).slice(0, MAX_SEARCH_CANDIDATES);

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

export const executeGbisRoute = withCors(executeGbisRouteCore, 'GET');

export async function handler(event) {
  return executeGbisRoute(event);
}
