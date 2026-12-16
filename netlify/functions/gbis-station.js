import { withCors } from './_lib/cors.js';
import { searchPublicStations } from './_lib/gbisPublic.js';
import {
  DEFAULT_CACHE_TTL_MS,
  ROUTE_META_CACHE_TTL_MS,
  errorEnvelope,
  fetchGbisOperation,
  handleEndpointError,
  jsonResponse,
  okEnvelope,
  toKstIsoString,
} from './_lib/gbisClient.js';
import { cleanStr, getRouteMetadataBundle, normalizeStationList, shouldExcludeNonStopStation } from './_lib/normalizers.js';
import { isSeongnamStation } from './_lib/seongnamCarriers.js';
import { representativeDirectionFromRoutes, sanitizeNextStationName } from '../../src/services/directionLabels.js';

// Limit optional enrichment so a broad nearby search cannot trigger unbounded GBIS calls.
async function enrichStationDirections(stations, deps) {
  const targets = stations.slice(0, 12);
  for (const station of stations) { station.directionLabel = ''; station.directionText = ''; station.nextStationName = ''; }
  const detailCandidates = [];
  let expired = false;
  async function processVia(station) {
    try {
      const fetchVia = (operation) => fetchGbisOperation({
        servicePath: 'busstationservice/v2', operation, params: { stationId: station.stationId },
        listKey: ['busRouteList', 'busStationViaRouteList'], cacheTtlMs: ROUTE_META_CACHE_TTL_MS, ...deps,
      });
      const via = await fetchVia('getBusStationViaRouteListv2')
        .catch((error) => expired || (error?.code === 'GATEWAY_ERROR' && String(error.upstreamCode) === '22')
          ? { items: [] } : fetchVia('getBusStationRouteListv2'));
      if (expired) return;
      const routeIds = [...new Set(via.items.map((item) => cleanStr(item.routeId)).filter(Boolean))];
      if (routeIds.length) detailCandidates.push({ station, routeIds });
    } catch {
      // Direction is optional; leave unknown values empty on upstream failure.
    }
  }
  async function processDetail({ station, routeIds }) {
    try {
      const bundles = await Promise.all(routeIds.map((id) => getRouteMetadataBundle(id, deps).catch(() => null)));
      if (expired || bundles.some((bundle) => !bundle)) return;
      if (bundles.some((bundle) => !(bundle.stations || []).some((stop) => stop.stationId === station.stationId))) return;
      const visits = bundles.flatMap((bundle) => (bundle.stations || []).filter((stop) => stop.stationId === station.stationId));
      if (!visits.length || visits.some((stop) => !stop.hasReliableStationSequence)) return;
      const names = [...new Set(visits.map((stop) => sanitizeNextStationName(stop.nextStationName)).filter(Boolean))];
      // A terminal or repeated visit with no next stop makes the direction ambiguous.
      if (names.length === 1 && visits.every((stop) => sanitizeNextStationName(stop.nextStationName))) {
        station.nextStationName ||= names[0];
      }
      station.directionLabel = representativeDirectionFromRoutes(bundles, station.stationId);
      station.directionText = station.directionLabel;
    } catch {
      // Direction is optional; leave unknown values empty on upstream failure.
    }
  }
  async function runBounded(items, concurrency, fn) {
    let cursor = 0;
    async function worker() {
      while (!expired && cursor < items.length) await fn(items[cursor++]);
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  }
  const work = (async () => {
    await runBounded(targets, 9, processVia);
    if (!expired) await runBounded(detailCandidates.slice(0, 4), 2, processDetail);
  })();
  let timer;
  try {
    await Promise.race([work, new Promise((resolve) => { timer = setTimeout(resolve, 1800); })]);
  } finally {
    expired = true;
    clearTimeout(timer);
  }
  return stations.map((station) => ({ ...station }));
}

function parseOptionalCoord(value) {
  const str = cleanStr(value);
  if (!str) return null;
  const num = Number(str);
  if (!Number.isFinite(num) || num === 0) return null;
  return num;
}

function sortStationSearchResults(stations, keyword) {
  const kw = cleanStr(keyword).toLowerCase();
  const cleanKw = kw.replace(/-/g, '');
  if (!kw) return stations;

  const score = (st) => {
    const name = st.stationName.toLowerCase();
    const mobile = st.mobileNo.toLowerCase().replace(/-/g, '');
    if (name === kw || (cleanKw && mobile === cleanKw)) return 0;
    if (name.startsWith(kw) || (cleanKw && mobile.startsWith(cleanKw))) return 1;
    if (name.includes(kw) || (cleanKw && mobile.includes(cleanKw))) return 2;
    return 3;
  };

  return [...stations].sort((a, b) => {
    const sa = score(a);
    const sb = score(b);
    if (sa !== sb) return sa - sb;
    return a.stationName.localeCompare(b.stationName, 'ko');
  });
}

/**
 * Core handler logic for /api/gbis-station (supports DI for unit testing).
 * - ?lat=<lat>&lng=<lng> -> mode: "around"
 * - ?keyword=<query>     -> mode: "search"
 */
async function executeGbisStationCore(event, deps = {}) {
  const fetchedAt = toKstIsoString();
  const method = String(event?.httpMethod || 'GET').toUpperCase();

  if (method !== 'GET') {
    return jsonResponse(
      405,
      errorEnvelope('METHOD_NOT_ALLOWED', 'GET 요청만 지원합니다.', false, fetchedAt)
    );
  }

  const query = event?.queryStringParameters || {};
  const keyword = cleanStr(query.keyword);
  const lat = parseOptionalCoord(query.lat);
  const lng = parseOptionalCoord(query.lng);

  const hasAroundParams = query.lat !== undefined || query.lng !== undefined;

  if (!keyword && (lat === null || lng === null)) {
    const msg = hasAroundParams
      ? '유효한 lat, lng 좌표 파라미터가 필요합니다.'
      : 'lat/lng 또는 keyword 파라미터 중 하나는 필수입니다.';
    return jsonResponse(
      400,
      errorEnvelope('INVALID_PARAMETER', msg, false, fetchedAt)
    );
  }

  try {
    if (lat !== null && lng !== null) {
      // Round coordinates slightly (~110m) in query params if desired or keep precise for GBIS while hitting 5-min cache
      const aroundRes = await fetchGbisOperation({
        servicePath: 'busstationservice/v2',
        operation: 'getBusStationAroundListv2',
        params: {
          x: lng.toFixed(4),
          y: lat.toFixed(4),
        },
        listKey: ['busStationAroundList', 'busStationList'],
        cacheTtlMs: DEFAULT_CACHE_TTL_MS,
        timeoutMs: 3000,
        ...deps,
      });

      let stations = aroundRes.empty
        ? []
        : normalizeStationList(aroundRes.items).filter(
            (s) => !shouldExcludeNonStopStation(s) && isSeongnamStation(s)
          );
      stations = await enrichStationDirections(stations, deps);

      return jsonResponse(
        200,
        okEnvelope(
          {
            mode: 'around',
            stations,
          },
          fetchedAt
        )
      );
    }

    const searchRes = await fetchGbisOperation({
      servicePath: 'busstationservice/v2',
      operation: 'getBusStationListv2',
      params: { keyword },
      listKey: ['busStationList', 'busStationAroundList'],
      cacheTtlMs: DEFAULT_CACHE_TTL_MS,
      timeoutMs: 3000,
      ...deps,
    }).catch(async (error) => {
      const allowPublic = Boolean(deps.publicFetchImpl || deps.allowPublicFallback || !deps.fetchImpl);
      if (!allowPublic || error?.code === 'MISSING_API_KEY') throw error;
      const items = await searchPublicStations(keyword, { fetchImpl: deps.publicFetchImpl });
      if (!Array.isArray(items)) throw error;
      return { empty: !items.length, items, publicSource: true };
    });

    const filtered = searchRes.empty
      ? []
      : normalizeStationList(searchRes.items).filter(
          (s) => !shouldExcludeNonStopStation(s) && isSeongnamStation(s)
        );

    const sorted = sortStationSearchResults(filtered, keyword);
    const stations = searchRes.publicSource
      ? sorted.map((station) => ({ ...station, metadataProvider: 'GBIS_PUBLIC' }))
      : await enrichStationDirections(sorted, deps);

    return jsonResponse(
      200,
      okEnvelope(
        {
          mode: 'search',
          stations,
        },
        fetchedAt
      )
    );
  } catch (err) {
    return handleEndpointError(err, fetchedAt);
  }
}

export const executeGbisStation = withCors(executeGbisStationCore, 'GET');

export async function handler(event) {
  return executeGbisStation(event);
}
