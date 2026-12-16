import {
  DEFAULT_CACHE_TTL_MS,
  GbisError,
  ROUTE_META_CACHE_TTL_MS,
  fetchGbisOperation,
  getCachedStationMeta,
  getDataGoKrApiKey,
  parseGbisTimestampToKstIso,
  registerCacheClearHook,
} from './gbisClient.js';
import {
  cleanStr,
  getRouteMetadataBundle,
  haversineDistanceMeters,
  mapRouteType,
  normalizeStationList,
  normalizeRouteInfo,
  shouldExcludeNonStopStation,
  toFiniteCoord,
  toOptionalInt,
} from './normalizers.js';
import { isSeongnamStation, runWithConcurrency } from './seongnamCarriers.js';
import { getPublicStationBundle, searchPublicStations } from './gbisPublic.js';
import { planLocalTransitRoutes } from './transitGraph.js';
import { isInvalidDirectionOrStopName } from '../../../src/services/directionLabels.js';
import { parseRouteDeparture, toRouteKstIso } from '../../../src/engine/routeTime.js';

const MAX_ENDPOINT_CANDIDATES = 4;
const MAX_ROUTE_BUNDLES = 6;
const MAX_CONCURRENCY = 3;
const BUNDLE_CONCURRENCY = 2;
const ENRICH_BUDGET_MS = 6500;
const REQUEST_TIMEOUT_MS = 4500;
const ARRIVAL_TIMEOUT_MS = 2800;
const SELECTED_EXPAND_RADIUS_METERS = 450;
const NEARBY_RADIUS_METERS = 1200;
const ROUTE_CIRCUIT_BREAKER_MS = 5 * 60 * 1000;

const BUNDANG_TRANSFER_HUBS = Object.freeze([
  '서현역.AK플라자',
  '야탑역.종합버스터미널',
  '판교역',
  '미금역.청솔마을',
]);

let routeServiceBlockedUntil = 0;
let viaServiceBlockedUntil = 0;
registerCacheClearHook(() => {
  routeServiceBlockedUntil = 0;
  viaServiceBlockedUntil = 0;
});

function isRouteServiceBlocked() {
  return Date.now() < routeServiceBlockedUntil;
}

function isViaServiceBlocked() {
  return Date.now() < viaServiceBlockedUntil;
}

function isRouteServiceRateLimitedError(err) {
  if (!err) return false;
  if (err?.statusCode === 429 || err?.upstreamCode === '429') return true;
  if (err instanceof GbisError && err.code === 'GATEWAY_ERROR') {
    const code = String(err.upstreamCode || '').trim();
    if (code === '22' || code === '23') return true;
  }
  return false;
}

function tripRouteServiceCircuitBreaker() {
  routeServiceBlockedUntil = Date.now() + ROUTE_CIRCUIT_BREAKER_MS;
}

function isValidCandidateStation(station) {
  if (!station || !cleanStr(station.stationId)) return false;
  if (shouldExcludeNonStopStation(station)) return false;
  if (!station.isNonStopException && isInvalidDirectionOrStopName(station.stationName)) return false;
  return Boolean(
    station.position &&
      Number.isFinite(Number(station.position.lat)) &&
      Number.isFinite(Number(station.position.lng)) &&
      Number(station.position.lat) !== 0 &&
      Number(station.position.lng) !== 0
  );
}

function normalizeStationKey(name) {
  return cleanStr(name)
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[.\s·\-_/]/g, '');
}

function isAirportStationName(name) {
  return /공항버스|공항리무진|\(\s*공항\s*\)/.test(cleanStr(name));
}

function isMajorHubStationName(name) {
  return /종합버스터미널|AK플라자|\(중\)|\(전면\)|남편|북편|동편|서편|입구/.test(cleanStr(name));
}

function scoreKeywordStation(station, keyword) {
  const rawName = cleanStr(station.stationName);
  const rawKw = cleanStr(keyword);
  const normName = normalizeStationKey(rawName);
  const normKw = normalizeStationKey(rawKw);
  const airportPenalty = !rawKw.includes('공항') && isAirportStationName(rawName) ? 10 : 0;

  let baseScore = 4;
  if (rawName === rawKw) baseScore = 0;
  else if (normName && normKw && normName === normKw) baseScore = 1;
  else if (rawName.startsWith(rawKw) || (normName && normKw && normName.startsWith(normKw))) baseScore = 2;
  else if (rawName.includes(rawKw) || (normName && normKw && normName.includes(normKw))) baseScore = 3;

  return baseScore + airportPenalty;
}

function prioritizeSeongnamStations(stations = []) {
  const valid = stations.filter(isValidCandidateStation);
  const seongnam = valid.filter(isSeongnamStation);
  return seongnam.length > 0 ? seongnam : valid;
}

function toStationCandidateRef(station, walkMeters = 0) {
  const lat = toFiniteCoord(station.position?.lat ?? station.lat ?? station.y);
  const lng = toFiniteCoord(station.position?.lng ?? station.lng ?? station.x);
  return {
    stationId: cleanStr(station.stationId),
    stationName: cleanStr(station.stationName || station.name),
    mobileNo: cleanStr(station.mobileNo),
    regionName: cleanStr(station.regionName),
    position: lat !== null && lng !== null ? { lat, lng } : null,
    walkMeters: Math.max(0, Math.round(Number(walkMeters) || 0)),
  };
}

function createUpstreamError(cause, message = 'GBIS API 호출 중 오류가 발생했습니다.') {
  if (cause instanceof GbisError) return cause;
  return new GbisError('UPSTREAM_ERROR', message, { retryable: true, statusCode: 502 });
}

function allowOfficialFallback(deps, error) {
  return error?.code !== 'MISSING_API_KEY' && (deps.publicFetchImpl || deps.allowPublicFallback || !deps.fetchImpl);
}

async function fetchViaRoutesForStation(stationId, gbisDeps) {
  try {
    return await lookupViaRoutes(stationId, gbisDeps);
  } catch (error) {
    if (!allowOfficialFallback(gbisDeps, error)) throw error;
    const result = await getPublicStationBundle(stationId, {
      fetchImpl: gbisDeps.publicFetchImpl, timeoutMs: ARRIVAL_TIMEOUT_MS,
    });
    return { items: result.viaItems, publicArrivals: result.arrivalItems };
  }
}

async function lookupViaRoutes(stationId, gbisDeps) {
  const fetchArrivalFallback = async () => ({
    ...await fetchGbisOperation({
      servicePath: 'busarrivalservice/v2',
      operation: 'getBusArrivalListv2',
      params: { stationId },
      listKey: 'busArrivalList',
      cacheTtlMs: 15000,
      timeoutMs: Math.min(ARRIVAL_TIMEOUT_MS, gbisDeps.timeoutMs ?? ARRIVAL_TIMEOUT_MS),
      ...gbisDeps,
    }),
    isArrivalResponse: true,
  });

  if (isViaServiceBlocked()) {
    return fetchArrivalFallback();
  }

  try {
    return await fetchGbisOperation({
      servicePath: 'busstationservice/v2',
      operation: 'getBusStationViaRouteListv2',
      params: { stationId },
      listKey: ['busRouteList', 'busStationViaRouteList'],
      cacheTtlMs: ROUTE_META_CACHE_TTL_MS,
      timeoutMs: gbisDeps.timeoutMs ?? REQUEST_TIMEOUT_MS,
      ...gbisDeps,
    });
  } catch (err) {
    if (err instanceof GbisError && err.code === 'MISSING_API_KEY') {
      throw err;
    }
    if (isRouteServiceRateLimitedError(err)) {
      viaServiceBlockedUntil = Date.now() + ROUTE_CIRCUIT_BREAKER_MS;
      return fetchArrivalFallback();
    }
    if (
      err instanceof GbisError &&
      ['UPSTREAM_TIMEOUT', 'NETWORK_ERROR', 'GATEWAY_ERROR'].includes(err.code)
    ) {
      return fetchArrivalFallback();
    }
    return fetchGbisOperation({
      servicePath: 'busstationservice/v2',
      operation: 'getBusStationRouteListv2',
      params: { stationId },
      listKey: ['busRouteList', 'busStationViaRouteList'],
      cacheTtlMs: ROUTE_META_CACHE_TTL_MS,
      timeoutMs: gbisDeps.timeoutMs ?? REQUEST_TIMEOUT_MS,
      ...gbisDeps,
    });
  }
}

/**
 * Finds nearby valid Seongnam bus stations around a coordinate.
 */
export async function findNearbyStations(
  { lat, lng, maxCandidates = 6, maxDistanceMeters = NEARBY_RADIUS_METERS } = {},
  deps = {}
) {
  const numLat = toFiniteCoord(lat);
  const numLng = toFiniteCoord(lng);
  if (numLat === null || numLng === null) return [];

  const apiKey = getDataGoKrApiKey(deps.apiKey);
  if (!apiKey || deps.skipLive) {
    throw new GbisError('MISSING_API_KEY', 'DATA_GO_KR_API_KEY 환경변수가 설정되지 않았습니다.', {
      retryable: false,
      statusCode: 503,
    });
  }

  const gbisDeps = { ...deps, apiKey };
  const res = await fetchGbisOperation({
    servicePath: 'busstationservice/v2',
    operation: 'getBusStationAroundListv2',
    params: { x: numLng.toFixed(4), y: numLat.toFixed(4) },
    listKey: ['busStationAroundList', 'busStationList'],
    cacheTtlMs: DEFAULT_CACHE_TTL_MS,
    timeoutMs: deps.timeoutMs ?? REQUEST_TIMEOUT_MS,
    ...gbisDeps,
  });

  const prioritized = prioritizeSeongnamStations(normalizeStationList(res.items || []));
  const anchor = { lat: numLat, lng: numLng };
  const withDist = prioritized
    .map((st) => ({
      station: st,
      dist: Math.round(haversineDistanceMeters(anchor, st.position)),
      airportPenalty: isAirportStationName(st.stationName) ? 1 : 0,
    }))
    .filter((entry) => entry.dist <= maxDistanceMeters)
    .sort(
      (a, b) =>
        a.airportPenalty - b.airportPenalty ||
        a.dist - b.dist ||
        a.station.stationName.localeCompare(b.station.stationName, 'ko')
    );

  return withDist.slice(0, maxCandidates).map((entry) => toStationCandidateRef(entry.station, entry.dist));
}

/**
 * Resolves an endpoint input into 1 (explicit stationId) or up to 8 candidate stations
 * (stationName keyword or coordinates, or selectedStation expanded with opposite-direction stops).
 */
export async function resolveStationCandidates(
  endpointInput,
  deps = {},
  { maxCandidates = MAX_ENDPOINT_CANDIDATES, maxDistanceMeters = NEARBY_RADIUS_METERS } = {}
) {
  if (!endpointInput || typeof endpointInput !== 'object') {
    return { exactStationId: false, inputName: '', anchorPos: null, candidates: [] };
  }

  const apiKey = getDataGoKrApiKey(deps.apiKey);
  if (!apiKey || deps.skipLive) {
    throw new GbisError('MISSING_API_KEY', 'DATA_GO_KR_API_KEY 환경변수가 설정되지 않았습니다.', {
      retryable: false,
      statusCode: 503,
    });
  }

  const gbisDeps = { ...deps, apiKey };
  const stationId = cleanStr(endpointInput.stationId || endpointInput.id);
  const stationName = cleanStr(endpointInput.stationName || endpointInput.name || endpointInput.query);
  let lat = toFiniteCoord(endpointInput.position?.lat ?? endpointInput.lat);
  let lng = toFiniteCoord(endpointInput.position?.lng ?? endpointInput.lng);
  let hasCoords = lat !== null && lng !== null;
  const expandAroundSelected = Boolean(endpointInput.expandAroundSelected);

  // Preserve strict single-station behavior when an explicit stationId is given without expansion.
  if (stationId && !expandAroundSelected) {
    if (!hasCoords) {
      const cachedMeta = getCachedStationMeta(stationId);
      if (cachedMeta?.position) {
        lat = toFiniteCoord(cachedMeta.position.lat);
        lng = toFiniteCoord(cachedMeta.position.lng);
        hasCoords = lat !== null && lng !== null;
      } else if (stationName) {
        try {
          const res = await fetchGbisOperation({
            servicePath: 'busstationservice/v2',
            operation: 'getBusStationListv2',
            params: { keyword: stationName.split('.')[0].trim() || stationName },
            listKey: ['busStationList', 'busStationAroundList'],
            cacheTtlMs: DEFAULT_CACHE_TTL_MS,
            timeoutMs: deps.timeoutMs ?? REQUEST_TIMEOUT_MS,
            ...gbisDeps,
          });
          const hit = normalizeStationList(res.items || []).find((s) => s.stationId === stationId);
          if (hit?.position) {
            lat = hit.position.lat;
            lng = hit.position.lng;
            hasCoords = true;
          }
        } catch {
          // Optional coordinate hydration
        }
      }
    }

    const candidate = {
      stationId,
      stationName: stationName || stationId,
      mobileNo: cleanStr(endpointInput.mobileNo),
      regionName: cleanStr(endpointInput.regionName),
      position: hasCoords ? { lat, lng } : null,
      walkMeters: 0,
    };
    return {
      exactStationId: true,
      inputName: stationName || stationId,
      anchorPos: hasCoords ? { lat, lng } : null,
      candidates: [candidate],
    };
  }

  // Selected station with expansion: include the selected stop plus opposite-direction / adjacent stops.
  if (stationId && expandAroundSelected) {
    const candidates = [];
    const seen = new Set();
    if (hasCoords) {
      candidates.push(
        toStationCandidateRef(
          { stationId, stationName: stationName || stationId, position: { lat, lng } },
          0
        )
      );
      seen.add(stationId);
      try {
        const nearby = await findNearbyStations(
          { lat, lng, maxCandidates, maxDistanceMeters: SELECTED_EXPAND_RADIUS_METERS },
          gbisDeps
        );
        for (const st of nearby) {
          if (!seen.has(st.stationId)) {
            seen.add(st.stationId);
            candidates.push(st);
          }
        }
      } catch (err) {
        if (candidates.length === 0) throw err;
      }
      return {
        exactStationId: false,
        inputName: stationName || candidates[0]?.stationName || stationId,
        anchorPos: { lat, lng },
        candidates: candidates.slice(0, maxCandidates),
      };
    }

    if (stationName) {
      candidates.push({
        stationId,
        stationName,
        mobileNo: cleanStr(endpointInput.mobileNo),
        regionName: cleanStr(endpointInput.regionName),
        position: null,
        walkMeters: 0,
      });
      seen.add(stationId);
      const baseKeyword = stationName.split('.')[0].trim() || stationName;
      try {
        const res = await fetchGbisOperation({
          servicePath: 'busstationservice/v2',
          operation: 'getBusStationListv2',
          params: { keyword: baseKeyword },
          listKey: ['busStationList', 'busStationAroundList'],
          cacheTtlMs: DEFAULT_CACHE_TTL_MS,
          timeoutMs: deps.timeoutMs ?? REQUEST_TIMEOUT_MS,
          ...gbisDeps,
        });
        const prioritized = prioritizeSeongnamStations(normalizeStationList(res.items || []));
        for (const st of prioritized) {
          if (!seen.has(st.stationId)) {
            seen.add(st.stationId);
            candidates.push(toStationCandidateRef(st, 0));
          }
        }
      } catch {
        // Fallback to the selected stationId alone
      }
      return {
        exactStationId: false,
        inputName: stationName,
        anchorPos: null,
        candidates: candidates.slice(0, maxCandidates),
      };
    }

    return {
      exactStationId: true,
      inputName: stationId,
      anchorPos: null,
      candidates: [{ stationId, stationName: stationId, mobileNo: '', regionName: '', position: null, walkMeters: 0 }],
    };
  }

  // Coordinate-based resolution (userLocation or mapCenter).
  if (hasCoords && !stationName) {
    const nearby = await findNearbyStations(
      { lat, lng, maxCandidates: Math.min(6, maxCandidates), maxDistanceMeters },
      gbisDeps
    );
    return {
      exactStationId: false,
      inputName: nearby[0]?.stationName || '',
      anchorPos: { lat, lng },
      candidates: nearby,
    };
  }

  // Keyword-based station search (multi-candidate up to 8, hubs prioritized, airport stops deprioritized).
  if (stationName) {
    const searchByKeyword = async (kw) => {
      const res = await fetchGbisOperation({
        servicePath: 'busstationservice/v2',
        operation: 'getBusStationListv2',
        params: { keyword: kw },
        listKey: ['busStationList', 'busStationAroundList'],
        cacheTtlMs: DEFAULT_CACHE_TTL_MS,
        timeoutMs: deps.timeoutMs ?? REQUEST_TIMEOUT_MS,
        ...gbisDeps,
      }).catch(async error => {
        if (!allowOfficialFallback(gbisDeps, error)) throw error;
        return { items: await searchPublicStations(kw, { fetchImpl: gbisDeps.publicFetchImpl }) };
      });
      return prioritizeSeongnamStations(normalizeStationList(res.items || []));
    };

    let matched = await searchByKeyword(stationName);
    if (matched.length === 0 && stationName.endsWith('역') && stationName.length >= 3) {
      matched = await searchByKeyword(stationName.slice(0, -1));
    }

    const sorted = [...matched].sort((a, b) => {
      const sa = scoreKeywordStation(a, stationName);
      const sb = scoreKeywordStation(b, stationName);
      if (sa !== sb) return sa - sb;

      const hubA = isMajorHubStationName(a.stationName) ? 0 : 1;
      const hubB = isMajorHubStationName(b.stationName) ? 0 : 1;
      if (hubA !== hubB) return hubA - hubB;

      if (hasCoords) {
        const da = haversineDistanceMeters({ lat, lng }, a.position);
        const db = haversineDistanceMeters({ lat, lng }, b.position);
        if (Math.abs(da - db) > 30) return da - db;
      }
      if (a.stationName.length !== b.stationName.length) {
        return a.stationName.length - b.stationName.length;
      }
      return a.stationId.localeCompare(b.stationId);
    });

    const candidates = sorted.slice(0, maxCandidates).map((st) => toStationCandidateRef(st, 0));
    return {
      exactStationId: false,
      inputName: stationName,
      anchorPos: hasCoords ? { lat, lng } : candidates[0]?.position || null,
      candidates,
    };
  }

  return { exactStationId: false, inputName: '', anchorPos: null, candidates: [] };
}

function selectTargetRouteIds(fromByRoute, toByRoute, maxBundles = MAX_ROUTE_BUNDLES) {
  const directEntries = [];
  for (const [routeId, fromList] of fromByRoute.entries()) {
    const toList = toByRoute.get(routeId);
    if (!toList || toList.length === 0) continue;

    let orderTier = 2;
    let minSpan = Infinity;
    for (const f of fromList) {
      for (const t of toList) {
        if (f.stationId === t.stationId) continue;
        if (f.staOrder !== null && t.staOrder !== null) {
          if (f.staOrder < t.staOrder) {
            orderTier = 0;
            minSpan = Math.min(minSpan, t.staOrder - f.staOrder);
          }
        } else if (orderTier > 1) {
          orderTier = 1;
        }
      }
    }

    const sample = fromList[0]?.item || toList[0]?.item || {};
    const routeType = mapRouteType(sample.routeTypeCd, sample.routeTypeName, sample.routeName).routeType;
    const isAirport = routeType === 'AIRPORT' ? 1 : 0;
    directEntries.push({ routeId, orderTier, minSpan, isAirport });
  }

  directEntries.sort((a, b) => {
    if (a.isAirport !== b.isAirport) return a.isAirport - b.isAirport;
    if (a.orderTier !== b.orderTier) return a.orderTier - b.orderTier;
    if (a.minSpan !== b.minSpan) return a.minSpan - b.minSpan;
    return a.routeId.localeCompare(b.routeId);
  });

  const selected = [];
  const selectedSet = new Set();

  const directReserve = directEntries.length > 0 ? Math.min(4, maxBundles) : 0;
  for (const entry of directEntries) {
    if (selected.length >= directReserve) break;
    selected.push(entry.routeId);
    selectedSet.add(entry.routeId);
  }

  const rankViaPool = (map) => {
    const list = [];
    for (const [routeId, items] of map.entries()) {
      if (selectedSet.has(routeId)) continue;
      const sample = items[0]?.item || {};
      const routeType = mapRouteType(sample.routeTypeCd, sample.routeTypeName, sample.routeName).routeType;
      const typeWeight =
        routeType === 'REGULAR' || routeType === 'VILLAGE'
          ? 0
          : routeType === 'EXPRESS' || routeType === 'WIDE'
            ? 1
            : routeType === 'AIRPORT'
              ? 3
              : 2;
      list.push({ routeId, typeWeight, hits: items.length });
    }
    list.sort((a, b) => a.typeWeight - b.typeWeight || b.hits - a.hits || a.routeId.localeCompare(b.routeId));
    return list.map((x) => x.routeId);
  };

  const originPool = rankViaPool(fromByRoute);
  const destPool = rankViaPool(toByRoute);
  let oi = 0;
  let di = 0;
  while (selected.length < maxBundles && (oi < originPool.length || di < destPool.length)) {
    if (oi < originPool.length) {
      const id = originPool[oi++];
      if (!selectedSet.has(id)) {
        selectedSet.add(id);
        selected.push(id);
      }
    }
    if (selected.length >= maxBundles) break;
    if (di < destPool.length) {
      const id = destPool[di++];
      if (!selectedSet.has(id)) {
        selectedSet.add(id);
        selected.push(id);
      }
    }
  }

  for (const entry of directEntries) {
    if (selected.length >= maxBundles) break;
    if (!selectedSet.has(entry.routeId)) {
      selectedSet.add(entry.routeId);
      selected.push(entry.routeId);
    }
  }

  return selected;
}

function viaStopTimetable(item) {
  return {
    firstTime: item?.firstTime || item?.firstBusTime,
    lastTime: item?.lastTime || item?.lastBusTime,
  };
}

function viaStop(station, stationSeq, item) {
  return { ...station, stationSeq, hasReliableStationSequence: true, stopTimetable: viaStopTimetable(item) };
}

function buildSynthesizedDirectRoutes({ fromByRoute, toByRoute, stationLookup, coveredRouteIds }) {
  const extraRoutes = [];
  const extraStationsMap = new Map();

  for (const [routeId, fromList] of fromByRoute.entries()) {
    if (coveredRouteIds.has(routeId)) continue;
    const toList = toByRoute.get(routeId);
    if (!toList || toList.length === 0) continue;

    const validStopsBySeq = new Map();
    let sampleItem = null;

    for (const f of fromList) {
      if (f.staOrder === null || f.staOrder <= 0) continue;
      const fSt = stationLookup.get(f.stationId);
      if (!fSt?.position) continue;
      for (const t of toList) {
        if (t.stationId === f.stationId || t.staOrder === null || t.staOrder <= 0) continue;
        if (f.staOrder >= t.staOrder) continue;
        const tSt = stationLookup.get(t.stationId);
        if (!tSt?.position) continue;

        sampleItem = sampleItem || f.item || t.item;
        if (!validStopsBySeq.has(f.staOrder)) {
          validStopsBySeq.set(f.staOrder, viaStop(fSt, f.staOrder, f.item));
          extraStationsMap.set(fSt.stationId, fSt);
        }
        if (!validStopsBySeq.has(t.staOrder)) {
          validStopsBySeq.set(t.staOrder, viaStop(tSt, t.staOrder, t.item));
          extraStationsMap.set(tSt.stationId, tSt);
        }
      }
    }

    const orderedStops = [...validStopsBySeq.values()].sort((a, b) => a.stationSeq - b.stationSeq);
    if (orderedStops.length < 2 || !sampleItem) continue;

    const { routeType } = mapRouteType(
      sampleItem.routeTypeCd,
      sampleItem.routeTypeName,
      sampleItem.routeName
    );
    extraRoutes.push({
      routeId,
      routeName: cleanStr(sampleItem.routeName || sampleItem.routeNm) || routeId,
      routeType,
      routeInfo: normalizeRouteInfo(sampleItem, routeId),
      turnSeq: toOptionalInt(sampleItem.turnSeq),
      isViaSynthesized: true,
      stations: orderedStops,
    });
  }

  return {
    extraRoutes,
    extraStations: [...extraStationsMap.values()],
  };
}

async function synthesizeHubTransferRoutes({
  originInputName,
  destInputName,
  fromByRoute,
  toByRoute,
  stationLookup,
  gbisDeps,
  budgetDeadline,
}) {
  if (Date.now() >= budgetDeadline - 400) {
    return { extraRoutes: [], extraStations: [] };
  }

  const normOrigin = normalizeStationKey(originInputName);
  const normDest = normalizeStationKey(destInputName);
  const hubKeywords = BUNDANG_TRANSFER_HUBS.filter((hub) => {
    const normHub = normalizeStationKey(hub);
    return (!normOrigin || !normHub.includes(normOrigin)) && (!normDest || !normHub.includes(normDest));
  }).slice(0, 3);

  if (hubKeywords.length === 0) return { extraRoutes: [], extraStations: [] };

  const hubStations = [];
  const seenHubIds = new Set();

  await runWithConcurrency(hubKeywords, MAX_CONCURRENCY, async (kw) => {
    if (Date.now() >= budgetDeadline - 300) return;
    try {
      const res = await fetchGbisOperation({
        servicePath: 'busstationservice/v2',
        operation: 'getBusStationListv2',
        params: { keyword: kw },
        listKey: ['busStationList', 'busStationAroundList'],
        cacheTtlMs: DEFAULT_CACHE_TTL_MS,
        timeoutMs: gbisDeps.timeoutMs ?? REQUEST_TIMEOUT_MS,
        ...gbisDeps,
      });
      const valid = prioritizeSeongnamStations(normalizeStationList(res.items || [])).slice(0, 2);
      for (const st of valid) {
        if (!seenHubIds.has(st.stationId)) {
          seenHubIds.add(st.stationId);
          hubStations.push(toStationCandidateRef(st, 0));
        }
      }
    } catch {
      // Optional hub lookup
    }
  });

  if (hubStations.length === 0) return { extraRoutes: [], extraStations: [] };

  const hubViaMap = new Map();
  await runWithConcurrency(hubStations, MAX_CONCURRENCY, async (hubSt) => {
    if (Date.now() >= budgetDeadline - 200) return;
    try {
      const res = await fetchViaRoutesForStation(hubSt.stationId, gbisDeps);
      hubViaMap.set(hubSt.stationId, res.items || []);
    } catch {
      hubViaMap.set(hubSt.stationId, []);
    }
  });

  const extraRoutesMap = new Map();
  const extraStationsMap = new Map();

  for (const hubSt of hubStations) {
    const hubItems = hubViaMap.get(hubSt.stationId) || [];
    const hubByRoute = new Map();
    for (const item of hubItems) {
      const routeId = cleanStr(item?.routeId);
      const seq = toOptionalInt(item?.staOrder);
      if (!routeId || seq === null || seq <= 0) continue;
      if (!hubByRoute.has(routeId)) hubByRoute.set(routeId, []);
      hubByRoute.get(routeId).push({ seq, item });
    }

    let firstLegCount = 0;
    for (const [routeId, fromList] of fromByRoute.entries()) {
      if (firstLegCount >= 6) break;
      const hubEntries = hubByRoute.get(routeId);
      if (!hubEntries) continue;
      for (const f of fromList) {
        if (f.staOrder === null || f.staOrder <= 0 || f.stationId === hubSt.stationId) continue;
        const fSt = stationLookup.get(f.stationId);
        if (!fSt?.position) continue;
        const hMatch = hubEntries.find((h) => h.seq > f.staOrder);
        if (!hMatch) continue;

        const { routeType } = mapRouteType(f.item.routeTypeCd, f.item.routeTypeName, f.item.routeName);
        if (routeType === 'AIRPORT') continue;

        extraStationsMap.set(fSt.stationId, fSt);
        extraStationsMap.set(hubSt.stationId, hubSt);
        extraRoutesMap.set(`${routeId}:IN:${hubSt.stationId}`, {
          routeId,
          routeName: cleanStr(f.item.routeName || f.item.routeNm) || routeId,
          routeType,
          routeInfo: normalizeRouteInfo(f.item, routeId),
          turnSeq: toOptionalInt(f.item.turnSeq),
          isViaSynthesized: true,
          stations: [
            viaStop(fSt, f.staOrder, f.item),
            viaStop(hubSt, hMatch.seq, hMatch.item),
          ],
        });
        firstLegCount += 1;
        break;
      }
    }

    let secondLegCount = 0;
    for (const [routeId, toList] of toByRoute.entries()) {
      if (secondLegCount >= 6) break;
      const hubEntries = hubByRoute.get(routeId);
      if (!hubEntries) continue;
      for (const t of toList) {
        if (t.staOrder === null || t.staOrder <= 0 || t.stationId === hubSt.stationId) continue;
        const tSt = stationLookup.get(t.stationId);
        if (!tSt?.position) continue;
        const hMatch = hubEntries.find((h) => h.seq < t.staOrder);
        if (!hMatch) continue;

        const { routeType } = mapRouteType(t.item.routeTypeCd, t.item.routeTypeName, t.item.routeName);
        if (routeType === 'AIRPORT') continue;

        extraStationsMap.set(hubSt.stationId, hubSt);
        extraStationsMap.set(tSt.stationId, tSt);
        extraRoutesMap.set(`${routeId}:OUT:${hubSt.stationId}`, {
          routeId,
          routeName: cleanStr(t.item.routeName || t.item.routeNm) || routeId,
          routeType,
          routeInfo: normalizeRouteInfo(hMatch.item, routeId),
          turnSeq: toOptionalInt(hMatch.item.turnSeq),
          isViaSynthesized: true,
          stations: [
            viaStop(hubSt, hMatch.seq, hMatch.item),
            viaStop(tSt, t.staOrder, t.item),
          ],
        });
        secondLegCount += 1;
        break;
      }
    }
  }

  return {
    extraRoutes: [...extraRoutesMap.values()],
    extraStations: [...extraStationsMap.values()],
  };
}

function parseArrivalWait(item) {
  const sec1 = toOptionalInt(item.predictTimeSec1);
  const min1 = toOptionalInt(item.predictTime1);
  if (sec1 !== null && sec1 >= 0) return { waitSec: sec1, locationNo: toOptionalInt(item.locationNo1) };
  if (min1 !== null && min1 >= 0) return { waitSec: min1 * 60, locationNo: toOptionalInt(item.locationNo1) };

  const sec2 = toOptionalInt(item.predictTimeSec2);
  const min2 = toOptionalInt(item.predictTime2);
  if (sec2 !== null && sec2 >= 0) return { waitSec: sec2, locationNo: toOptionalInt(item.locationNo2) };
  if (min2 !== null && min2 >= 0) return { waitSec: min2 * 60, locationNo: toOptionalInt(item.locationNo2) };

  return null;
}

function collectRouteArrivals(arrivalsByStop, stationId, response, nowMs) {
  const observedMs = Date.parse(parseGbisTimestampToKstIso(response.queryTime, toRouteKstIso(nowMs)));
  if (!Number.isFinite(observedMs) || observedMs < nowMs - 60000 || observedMs > nowMs + 60000) return;
  for (const item of response.items || []) {
    const routeId = cleanStr(item?.routeId);
    if (!routeId || item?.isLinkedArrival || ['STOP', 'WAIT'].includes(cleanStr(item.flag).toUpperCase())) continue;
    const seq = toOptionalInt(item.staOrder) ?? '';
    const times = [1, 2].flatMap((suffix) => {
      const seconds = toOptionalInt(item[`predictTimeSec${suffix}`]);
      const minutes = toOptionalInt(item[`predictTime${suffix}`]);
      if (seconds !== null && seconds >= 0) return [observedMs + seconds * 1000];
      if (minutes !== null && (minutes > 0 || (minutes === 0 && (item[`plateNo${suffix}`] ||
        toOptionalInt(item[`locationNo${suffix}`]) === 0)))) return [observedMs + minutes * 60000];
      return [];
    });
    if (times.length) {
      const key = `${stationId}:${routeId}:${seq}`;
      arrivalsByStop.set(key, [...new Set([...(arrivalsByStop.get(key) || []), ...times])].sort((a, b) => a - b));
    }
  }
}

/**
 * Plans GBIS-verified transit routes supporting single explicit stationId,
 * multi-candidate station resolution (up to 8x8), bounded route metadata fetch (<=6)
 * with rate-limit circuit breaker + via-route direct/hub-transfer synthesis,
 * and real-time arrival lookup on top boarding stops.
 */
export async function planMultiCandidateTransitRoutes({
  originInput,
  destInput,
  sortBy = 'FASTEST',
  departAt = null,
  deps = {},
} = {}) {
  const apiKey = getDataGoKrApiKey(deps.apiKey);
  if (!apiKey || deps.skipLive) {
    throw new GbisError('MISSING_API_KEY', 'DATA_GO_KR_API_KEY 환경변수가 설정되지 않았습니다.', {
      retryable: false,
      statusCode: 503,
    });
  }

  const gbisDeps = { ...deps, apiKey };
  const nowMs = deps.now == null ? Date.now() : new Date(deps.now).getTime();
  const useLive = departAt == null;
  const departureMs = useLive ? nowMs : parseRouteDeparture(departAt);
  if (!Number.isFinite(departureMs)) throw new Error('INVALID_DEPARTURE_TIME');
  const departureIso = toRouteKstIso(departureMs);
  const budgetDeadline = Date.now() + ENRICH_BUDGET_MS;

  const [originResolution, destResolution] = await Promise.all([
    resolveStationCandidates(originInput, gbisDeps),
    resolveStationCandidates(destInput, gbisDeps),
  ]);

  if (originResolution.candidates.length === 0 || destResolution.candidates.length === 0) {
    return {
      ok: false,
      failureCode: 'STATION_NOT_FOUND',
      originResolution,
      destResolution,
      plan: null,
    };
  }

  const stationLookup = new Map();
  for (const st of [...originResolution.candidates, ...destResolution.candidates]) {
    if (st.stationId && !stationLookup.has(st.stationId)) {
      stationLookup.set(st.stationId, st);
    }
  }

  const allStationIds = [...stationLookup.keys()];
  const viaResults = new Map();
  let viaError = null;
  let viaSuccessCount = 0;

  await runWithConcurrency(allStationIds, MAX_CONCURRENCY, async (stationId) => {
    try {
      const res = await fetchViaRoutesForStation(stationId, gbisDeps);
      viaResults.set(stationId, res);
      viaSuccessCount += 1;
    } catch (err) {
      viaError = viaError || err;
    }
  });

  if (viaSuccessCount === 0 && viaError) {
    throw createUpstreamError(viaError);
  }

  const fromByRoute = new Map();
  const toByRoute = new Map();

  for (const st of originResolution.candidates) {
    const items = viaResults.get(st.stationId)?.items || [];
    for (const item of items) {
      const routeId = cleanStr(item?.routeId);
      if (!routeId) continue;
      const staOrder = toOptionalInt(item?.staOrder);
      const list = fromByRoute.get(routeId) || [];
      list.push({ stationId: st.stationId, staOrder: staOrder && staOrder > 0 ? staOrder : null, item });
      fromByRoute.set(routeId, list);
    }
  }

  for (const st of destResolution.candidates) {
    const items = viaResults.get(st.stationId)?.items || [];
    for (const item of items) {
      const routeId = cleanStr(item?.routeId);
      if (!routeId) continue;
      const staOrder = toOptionalInt(item?.staOrder);
      const list = toByRoute.get(routeId) || [];
      list.push({ stationId: st.stationId, staOrder: staOrder && staOrder > 0 ? staOrder : null, item });
      toByRoute.set(routeId, list);
    }
  }

  const targetRouteIds = isRouteServiceBlocked()
    ? []
    : selectTargetRouteIds(fromByRoute, toByRoute, MAX_ROUTE_BUNDLES);

  const bundles = new Array(targetRouteIds.length).fill(null);
  if (targetRouteIds.length > 0) {
    let expired = false;
    const bundleWork = runWithConcurrency(targetRouteIds, BUNDLE_CONCURRENCY, async (routeId, index) => {
      if (expired || isRouteServiceBlocked() || Date.now() >= budgetDeadline - 1200) return;
      try {
        const bundle = await getRouteMetadataBundle(routeId, {
          ...gbisDeps,
          timeoutMs: gbisDeps.timeoutMs ?? REQUEST_TIMEOUT_MS,
        });
        if (bundle) {
          bundles[index] = bundle;
        }
      } catch (err) {
        if (isRouteServiceRateLimitedError(err)) {
          tripRouteServiceCircuitBreaker();
          expired = true;
        }
      }
    });

    const remainingBudget = Math.max(100, budgetDeadline - Date.now() - 800);
    let budgetTimer;
    try {
      await Promise.race([
        bundleWork,
        new Promise((resolve) => {
          budgetTimer = setTimeout(() => {
            expired = true;
            resolve();
          }, remainingBudget);
        }),
      ]);
    } finally {
      clearTimeout(budgetTimer);
    }
  }

  const extraRoutes = [];
  const extraStations = [...stationLookup.values()];
  const coveredRouteIds = new Set();

  for (const bundle of bundles) {
    if (
      !bundle?.routeInfo ||
      !Array.isArray(bundle.stations) ||
      bundle.stations.length < 2 ||
      bundle.stations.some((s) => !s.hasReliableStationSequence)
    ) {
      continue;
    }
    coveredRouteIds.add(bundle.routeInfo.routeId);
    const stations = bundle.stations.filter(
      (s) => !s.isNonStop && !s.isNonStopException && !shouldExcludeNonStopStation(s)
    ).map((station) => {
      const found = viaResults.get(station.stationId)?.items?.find((item) =>
        cleanStr(item.routeId) === bundle.routeInfo.routeId && toOptionalInt(item.staOrder) === station.stationSeq);
      return found ? { ...station, stopTimetable: viaStopTimetable(found) } : station;
    });
    extraStations.push(...stations);
    extraRoutes.push({
      routeId: bundle.routeInfo.routeId,
      routeName: bundle.routeInfo.routeName,
      routeType: bundle.routeInfo.routeType,
      routeInfo: bundle.routeInfo,
      turnSeq: bundle.turnSeq,
      stations,
    });
  }

  // Synthesize direct routes directly from getBusStationViaRouteListv2 for any route not covered by busrouteservice/v2.
  const viaSynthesized = buildSynthesizedDirectRoutes({
    fromByRoute,
    toByRoute,
    stationLookup,
    coveredRouteIds,
  });
  extraRoutes.push(...viaSynthesized.extraRoutes);
  extraStations.push(...viaSynthesized.extraStations);

  const allowAirportPriority =
    originResolution.inputName.includes('공항') || destResolution.inputName.includes('공항');

  const graphOrigin = originResolution.exactStationId
    ? {
        stationId: originResolution.candidates[0].stationId,
        stationName: originResolution.inputName || originResolution.candidates[0].stationName,
        ...(originResolution.anchorPos ? { position: originResolution.anchorPos } : {}),
        ...(allowAirportPriority ? { allowAirportPriority: true } : {}),
      }
    : {
        stationName: originResolution.inputName,
        ...(originResolution.anchorPos ? { position: originResolution.anchorPos } : {}),
        candidateStations: originResolution.candidates,
        ...(allowAirportPriority ? { allowAirportPriority: true } : {}),
      };

  const graphDest = destResolution.exactStationId
    ? {
        stationId: destResolution.candidates[0].stationId,
        stationName: destResolution.inputName || destResolution.candidates[0].stationName,
        ...(destResolution.anchorPos ? { position: destResolution.anchorPos } : {}),
        ...(allowAirportPriority ? { allowAirportPriority: true } : {}),
      }
    : {
        stationName: destResolution.inputName,
        ...(destResolution.anchorPos ? { position: destResolution.anchorPos } : {}),
        candidateStations: destResolution.candidates,
        ...(allowAirportPriority ? { allowAirportPriority: true } : {}),
      };

  const graphOptions = {
    origin: graphOrigin,
    destination: graphDest,
    sortBy,
    departAt: departureIso,
    extraStations,
    extraRoutes,
    verifiedOnly: true,
  };
  let discovery = planLocalTransitRoutes({ ...graphOptions, discover: true });

  // Preserve the verified connection between endpoints when the main route bundle is unavailable.
  if (discovery.candidates.length === 0) {
    const hubSynthesized = await synthesizeHubTransferRoutes({
      originInputName: originResolution.inputName,
      destInputName: destResolution.inputName,
      fromByRoute,
      toByRoute,
      stationLookup,
      gbisDeps,
      budgetDeadline,
    });
    if (hubSynthesized.extraRoutes.length > 0) {
      extraRoutes.push(...hubSynthesized.extraRoutes);
      extraStations.push(...hubSynthesized.extraStations);
      discovery = planLocalTransitRoutes({ ...graphOptions, discover: true });
    }
  }

  if (!discovery.origin || !discovery.destination) {
    return {
      ok: false,
      failureCode: 'STATION_NOT_FOUND',
      originResolution,
      destResolution,
      plan: discovery,
    };
  }

  const arrivalsByStop = new Map();
  if (useLive && discovery.boardingStops) {
    const { primary, transfer } = discovery.boardingStops;
    const stationIds = [...new Set([...primary.slice(0, 4), ...transfer.slice(0, 4)])];
    await runWithConcurrency(stationIds, MAX_CONCURRENCY, async (stationId) => {
      const cached = viaResults.get(stationId);
      if (cached?.publicArrivals) {
        collectRouteArrivals(arrivalsByStop, stationId, { items: cached.publicArrivals }, nowMs);
        return;
      }
      if (cached?.isArrivalResponse) {
        collectRouteArrivals(arrivalsByStop, stationId, cached, nowMs);
        return;
      }
      try {
        const arrivals = await fetchGbisOperation({
          ...gbisDeps,
          servicePath: 'busarrivalservice/v2',
          operation: 'getBusArrivalListv2',
          params: { stationId },
          listKey: 'busArrivalList',
          cacheTtlMs: 0,
          timeoutMs: Math.min(ARRIVAL_TIMEOUT_MS, gbisDeps.timeoutMs ?? ARRIVAL_TIMEOUT_MS),
        });
        collectRouteArrivals(arrivalsByStop, stationId, arrivals, nowMs);
      } catch {
        // Continue with GBIS timetable data when live arrivals cannot be retrieved.
      }
    });
  }

  const plan = planLocalTransitRoutes({ ...graphOptions, arrivalsByStop });
  if (plan.candidates.length > 0) {
    const topBusLegs = (plan.candidates[0]?.legs || []).filter((l) => l.mode === 'BUS');
    const topBoard = topBusLegs[0]?.boardStation;
    const topAlight = topBusLegs[topBusLegs.length - 1]?.alightStation;
    if (!originResolution.exactStationId && topBoard?.stationId) {
      plan.origin = {
        name: originResolution.inputName || topBoard.stationName,
        stationId: topBoard.stationId,
        position: topBoard.position || plan.origin.position,
      };
    }
    if (!destResolution.exactStationId && topAlight?.stationId) {
      plan.destination = {
        name: destResolution.inputName || topAlight.stationName,
        stationId: topAlight.stationId,
        position: topAlight.position || plan.destination.position,
      };
    }
  }

  return {
    ok: plan.candidates.length > 0,
    failureCode: plan.candidates.length > 0 ? null : plan.serviceStatus === 'NO_ROUTE' ? 'NO_ROUTE_FOUND' : plan.serviceStatus,
    originResolution,
    destResolution,
    plan,
  };
}

/**
 * Queries real-time arriving buses across 1~3 resolved stops (query station -> selectedStation -> userLocation -> mapCenter)
 * and returns the fastest arriving active buses.
 */
export async function findFastestArrivals(
  { stationQuery = null, context = {}, maxStations = 3, maxResults = 5 } = {},
  deps = {}
) {
  const apiKey = getDataGoKrApiKey(deps.apiKey);
  if (!apiKey || deps.skipLive) {
    throw new GbisError('MISSING_API_KEY', 'DATA_GO_KR_API_KEY 환경변수가 설정되지 않았습니다.', {
      retryable: false,
      statusCode: 503,
    });
  }

  const gbisDeps = { ...deps, apiKey };
  let targetStations = [];
  let basisLabelKo = null;

  if (cleanStr(stationQuery)) {
    const res = await resolveStationCandidates(
      { stationName: cleanStr(stationQuery) },
      gbisDeps,
      { maxCandidates: maxStations }
    );
    targetStations = res.candidates;
    basisLabelKo = `${cleanStr(stationQuery)} 정류장 기준`;
  } else if (cleanStr(context?.selectedStation?.stationId)) {
    const sel = context.selectedStation;
    const selName = cleanStr(sel.stationName || sel.name);
    const selLat = toFiniteCoord(sel.position?.lat ?? sel.lat);
    const selLng = toFiniteCoord(sel.position?.lng ?? sel.lng);
    targetStations = [
      toStationCandidateRef(
        {
          stationId: sel.stationId,
          stationName: selName || sel.stationId,
          position: selLat !== null && selLng !== null ? { lat: selLat, lng: selLng } : null,
        },
        0
      ),
    ];
    if (selLat !== null && selLng !== null && maxStations > 1) {
      try {
        const nearby = await findNearbyStations(
          { lat: selLat, lng: selLng, maxCandidates: maxStations, maxDistanceMeters: 250 },
          gbisDeps
        );
        for (const st of nearby) {
          if (targetStations.length >= maxStations) break;
          if (!targetStations.some((t) => t.stationId === st.stationId)) {
            targetStations.push(st);
          }
        }
      } catch {
        // Selected station alone is enough
      }
    }
    basisLabelKo = selName ? `선택된 정류장(${selName}) 기준` : '선택된 정류장 기준';
  } else if (
    toFiniteCoord(context?.userLocation?.lat) !== null &&
    toFiniteCoord(context?.userLocation?.lng) !== null
  ) {
    targetStations = await findNearbyStations(
      {
        lat: context.userLocation.lat,
        lng: context.userLocation.lng,
        maxCandidates: maxStations,
        maxDistanceMeters: NEARBY_RADIUS_METERS,
      },
      gbisDeps
    );
    basisLabelKo = '현재 GPS 위치 인근 정류장 기준';
  } else if (
    toFiniteCoord(context?.mapCenter?.lat) !== null &&
    toFiniteCoord(context?.mapCenter?.lng) !== null
  ) {
    targetStations = await findNearbyStations(
      {
        lat: context.mapCenter.lat,
        lng: context.mapCenter.lng,
        maxCandidates: maxStations,
        maxDistanceMeters: NEARBY_RADIUS_METERS,
      },
      gbisDeps
    );
    basisLabelKo = '현재 지도 중심 인근 정류장 기준';
  } else {
    return {
      ok: false,
      failureCode: 'STATION_NOT_FOUND',
      basisLabelKo: null,
      stations: [],
      fastestArrivals: [],
    };
  }

  if (targetStations.length === 0) {
    return {
      ok: false,
      failureCode: 'STATION_NOT_FOUND',
      basisLabelKo,
      stations: [],
      fastestArrivals: [],
    };
  }

  let arrivalSuccess = 0;
  let arrivalError = null;
  const collected = [];

  await runWithConcurrency(targetStations.slice(0, maxStations), 3, async (st) => {
    try {
      const [arrivalRes, viaRes] = await Promise.all([
        fetchGbisOperation({
          servicePath: 'busarrivalservice/v2',
          operation: 'getBusArrivalListv2',
          params: { stationId: st.stationId },
          listKey: 'busArrivalList',
          cacheTtlMs: 0,
          timeoutMs: Math.min(ARRIVAL_TIMEOUT_MS, gbisDeps.timeoutMs ?? ARRIVAL_TIMEOUT_MS),
          ...gbisDeps,
        }),
        fetchViaRoutesForStation(st.stationId, gbisDeps).catch(() => ({ items: [] })),
      ]);

      arrivalSuccess += 1;
      const viaMap = new Map();
      for (const v of viaRes.items || []) {
        const rid = cleanStr(v?.routeId);
        if (rid && !viaMap.has(rid)) viaMap.set(rid, v);
      }

      for (const item of arrivalRes.items || []) {
        const waitInfo = parseArrivalWait(item);
        if (!waitInfo) continue;

        const routeId = cleanStr(item.routeId);
        const viaMeta = viaMap.get(routeId) || {};
        const routeName = cleanStr(item.routeName || item.routeNm || viaMeta.routeName || viaMeta.routeNm);
        const { routeType } = mapRouteType(
          item.routeTypeCd ?? viaMeta.routeTypeCd,
          item.routeTypeName ?? viaMeta.routeTypeName,
          routeName
        );
        const remainSeatsRaw = toOptionalInt(item.remainSeatCnt1);
        const remainSeats =
          ['WIDE', 'EXPRESS', 'AIRPORT'].includes(routeType) && remainSeatsRaw !== null && remainSeatsRaw >= 0
            ? remainSeatsRaw
            : null;

        collected.push({
          routeId,
          routeName: routeName || routeId,
          routeType,
          stationId: st.stationId,
          stationName: cleanStr(item.stationName) || st.stationName,
          stationPosition: st.position || null,
          etaSec: waitInfo.waitSec,
          etaMin: Math.max(1, Math.ceil(waitInfo.waitSec / 60)),
          locationNo: waitInfo.locationNo,
          stopsAway: waitInfo.locationNo,
          remainSeats,
        });
      }
    } catch (err) {
      arrivalError = arrivalError || err;
    }
  });

  if (arrivalSuccess === 0 && arrivalError) {
    throw createUpstreamError(arrivalError);
  }

  collected.sort((a, b) => {
    if (a.etaSec !== b.etaSec) return a.etaSec - b.etaSec;
    const locA = a.locationNo ?? 999;
    const locB = b.locationNo ?? 999;
    if (locA !== locB) return locA - locB;
    return a.routeName.localeCompare(b.routeName, 'ko', { numeric: true });
  });

  const topArrivals = [];
  const seenKey = new Set();
  for (const item of collected) {
    const dedupeKey = `${item.stationId}:${item.routeId}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);
    topArrivals.push(item);
    if (topArrivals.length >= maxResults) break;
  }

  if (!isRouteServiceBlocked()) {
    await runWithConcurrency(
      topArrivals.filter((a) => a.routeId && a.routeName === a.routeId),
      2,
      async (arrival) => {
        try {
          const bundle = await getRouteMetadataBundle(arrival.routeId, {
            ...gbisDeps,
            timeoutMs: ARRIVAL_TIMEOUT_MS,
          });
          if (bundle?.routeInfo?.routeName) {
            arrival.routeName = bundle.routeInfo.routeName;
            arrival.routeType = bundle.routeInfo.routeType || arrival.routeType;
          }
        } catch (err) {
          if (isRouteServiceRateLimitedError(err)) {
            tripRouteServiceCircuitBreaker();
          }
        }
      }
    );
  }

  return {
    ok: topArrivals.length > 0,
    failureCode: topArrivals.length > 0 ? null : 'NO_ROUTE_FOUND',
    basisLabelKo,
    stations: targetStations,
    fastestArrivals: topArrivals,
  };
}
