import { RESTRICTED_NOTICE, transitRestriction, isBlockedRoute } from '../../src/services/transitPolicy.js';
import { withCors } from './_lib/cors.js';
import { searchPublicStations, getPublicStationBundle, getPublicRouteBundle } from './_lib/gbisPublic.js';
import {
  DEFAULT_CACHE_TTL_MS,
  registerCacheClearHook,
  ROUTE_META_CACHE_TTL_MS,
  errorEnvelope,
  fetchGbisOperation,
  handleEndpointError,
  jsonResponse,
  okEnvelope,
  toKstIsoString,
} from './_lib/gbisClient.js';
import { cleanStr, getRouteMetadataBundle, normalizeRouteStations, normalizeStationList, shouldExcludeNonStopStation } from './_lib/normalizers.js';
import { isSeongnamStation } from './_lib/seongnamCarriers.js';
import { formatDirectionLabel, representativeDirectionFromRoutes, sanitizeNextStationName } from '../../src/services/directionLabels.js';

// Public station results contain live arrivals too. Cache only immutable route IDs
// and ordered stops here, never the vehicle data.
const directionCache = new Map();
registerCacheClearHook(() => directionCache.clear());
function cachedPublic(key, load) {
  const previous = directionCache.get(key);
  if (previous?.until > Date.now()) return previous.value;
  if (directionCache.size >= 500) directionCache.delete(directionCache.keys().next().value);
  const value = load().catch(error => {
    if (directionCache.get(key)?.value === value) directionCache.delete(key);
    throw error;
  });
  directionCache.set(key, { value, until: Date.now() + ROUTE_META_CACHE_TTL_MS });
  return value;
}

async function enrichStationDirections(stations, deps, { publicSource = false, submitted = false } = {}) {
  // Limit both levels of fan-out. Shared routes are requested once per batch.
  let expired = false;
  async function pool(items, size, task) {
    let index = 0;
    async function worker() {
      while (!expired && index < items.length) {
        try { await task(items[index++]); } catch { /* Preserve verified fields on a partial outage. */ }
      }
    }
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  }
  const targets = stations.filter(station => !station.isNonStopException);
  const details = new Map();
  const bundles = new Map();
  const publicOptions = { fetchImpl: deps.publicFetchImpl, timeoutMs: 1600 };
  const canUsePublic = Boolean(deps.publicFetchImpl || deps.allowPublicFallback || !deps.fetchImpl);
  async function via(station) {
    const id = station.stationId;
    let publicOnly = publicSource;
    let routes;
    if (!publicOnly) {
      const lookup = operation => fetchGbisOperation({
        servicePath: 'busstationservice/v2', operation, params: { stationId: id },
        listKey: ['busRouteList', 'busStationViaRouteList'], cacheTtlMs: ROUTE_META_CACHE_TTL_MS, ...deps,
      });
      try {
        const response = await lookup('getBusStationViaRouteListv2').catch(error => {
          if (expired || String(error.upstreamCode) === '22') throw error;
          return lookup('getBusStationRouteListv2');
        });
        routes = response.items;
      } catch (error) {
        if (expired || !canUsePublic || error.code === 'MISSING_API_KEY') return;
        publicOnly = true;
      }
    }
    // Direction hints only: known airport/other-region routes are dropped; the route bundle
    // loader re-checks the GBIS carrier before any stop is used.
    const ids = rows => [...new Set(rows.filter(row => !isBlockedRoute(row)).map(row => cleanStr(row.routeId)).filter(Boolean))];
    const routeIds = publicOnly ? await cachedPublic('stop:' + id,
      async () => ids((await getPublicStationBundle(id, publicOptions)).viaItems)) : ids(routes);
    if (!expired && routeIds.length) details.set(station, { routeIds, publicOnly });
  }
  async function loadDetails(batch) {
    await pool(batch, 4, via);
    if (expired) return;
    const jobs = new Map();
    // Interleave stations so a busy transfer hub does not monopolize the budget.
    for (const station of batch) {
      const detail = details.get(station);
      if (!detail) continue;
      detail.routeIds.forEach((id, order) => {
        if (!bundles.has(id) && (!jobs.has(id) || jobs.get(id).order > order)) {
          jobs.set(id, { id, order, publicOnly: detail.publicOnly });
        }
      });
    }
    await pool([...jobs.values()].sort((a, b) => a.order - b.order), 3, async ({ id, publicOnly }) => {
      const bundle = publicOnly ? await cachedPublic('route:' + id, async () => {
        const result = await getPublicRouteBundle(id, publicOptions);
        return result?.rawInfo && !isBlockedRoute(result.rawInfo) ? { stations: normalizeRouteStations(result.rawStations) } : null;
      }) : await getRouteMetadataBundle(id, deps);
      if (!expired && bundle?.stations) bundles.set(id, bundle);
    });
  }
  async function work() {
    const limit = submitted ? targets.length : Math.min(4, targets.length);
    for (let i = 0; i < limit && !expired; i += 12) await loadDetails(targets.slice(i, Math.min(i + 12, limit)));
  }
  let timer;
  try { await Promise.race([work(), new Promise(resolve => { timer = setTimeout(resolve, 1800); })]); }
  finally { expired = true; clearTimeout(timer); }
  return stations.map(station => {
    const ids = details.get(station)?.routeIds;
    if (!ids) return station;
    const relevant = ids.map(id => bundles.get(id)).filter(bundle =>
      bundle?.stations.some(stop => stop.stationId === station.stationId && stop.hasReliableStationSequence));
    const visits = relevant.flatMap(bundle => bundle.stations.filter(stop => stop.stationId === station.stationId));
    const names = new Set(visits.map(stop => sanitizeNextStationName(stop.nextStationName)));
    const common = relevant.length === ids.length && names.size === 1 && visits.every(stop => stop.hasReliableStationSequence)
      ? [...names][0] : '';
    const nextStationName = common || station.nextStationName;
    const directionLabel = representativeDirectionFromRoutes(relevant, station.stationId) ||
      formatDirectionLabel(nextStationName) || station.directionLabel;
    return { ...station, nextStationName, directionLabel, directionText: directionLabel };
  });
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

  const restriction = transitRestriction(query);
  if (restriction) {
    return jsonResponse(403, errorEnvelope('TRANSIT_RESTRICTED', restriction || RESTRICTED_NOTICE, false));
  }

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
    const rows = searchRes.publicSource
      ? sorted.map(station => ({ ...station, metadataProvider: 'GBIS_PUBLIC' })) : sorted;
    const stations = query.directions === 'none' ? rows : await enrichStationDirections(rows, deps, {
      publicSource: !!searchRes.publicSource, submitted: query.directions === 'results',
    });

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
