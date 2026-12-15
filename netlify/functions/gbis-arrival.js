import { representativeDirectionFromRoutes } from '../../src/services/directionLabels.js';
import {
  MOKRYEON_SK_STATION_ID,
  LINKED_ROUTE_8_ID,
  LINKED_ROUTE_8_BADGE_KO,
  LINKED_ROUTE_8_NOTICE_KO,
  isYatapHighSchoolStation,
} from './_lib/stationGuidance.js';
import {
  RESPONSE_HEADERS,
  ROUTE_META_CACHE_TTL_MS,
  errorEnvelope,
  fetchGbisOperation,
  handleEndpointError,
  jsonResponse,
  okEnvelope,
  toKstIsoString,
  registerCacheClearHook,
} from './_lib/gbisClient.js';
import {
  cleanStr,
  getRouteMetadataBundle,
  normalizeArrivals,
} from './_lib/normalizers.js';
import { filterEligibleSeongnamRoutes } from './_lib/seongnamCarriers.js';

const linkedRoute8Cache = new Map();
const linkedRoute8Pending = new Map();
registerCacheClearHook(() => { linkedRoute8Cache.clear(); linkedRoute8Pending.clear(); });

async function fetchLinkedRoute8ForYatapHighSchool({ targetStationId, fetchedAt, deps }) {
  const cacheKey = `linked_route_8_${targetStationId}`;
  const cached = linkedRoute8Cache.get(cacheKey);
  const now = Date.now();
  if (cached && now - cached.timestamp < 4000) {
    return cached.data;
  }
  if (linkedRoute8Pending.has(cacheKey)) return linkedRoute8Pending.get(cacheKey);
  const pending = fetchLinkedRoute8Uncached({ targetStationId, fetchedAt, deps, cacheKey, now });
  linkedRoute8Pending.set(cacheKey, pending);
  try { return await pending; }
  finally { if (linkedRoute8Pending.get(cacheKey) === pending) linkedRoute8Pending.delete(cacheKey); }
}

async function fetchLinkedRoute8Uncached({ targetStationId, fetchedAt, deps, cacheKey, now }) {
  try {
    const [arrivalRes, viaRoutesRes] = await Promise.all([
      fetchGbisOperation({
        servicePath: 'busarrivalservice/v2',
        operation: 'getBusArrivalListv2',
        params: { stationId: MOKRYEON_SK_STATION_ID },
        listKey: 'busArrivalList',
        cacheTtlMs: 0,
        ...deps,
      }).catch(() => ({ items: [] })),
      fetchStationViaRoutes(MOKRYEON_SK_STATION_ID, deps).catch(() => ({ items: [] })),
    ]);

    const merged = mergeArrivalAndViaRoutes(arrivalRes.items, viaRoutesRes.items);
    const route8Candidate = merged.find(c => c.routeId === LINKED_ROUTE_8_ID && c.arrivalItem)
      || merged.find(c => c.routeId === LINKED_ROUTE_8_ID);
    const route8Candidates = route8Candidate ? [route8Candidate] : [];

    if (route8Candidates.length === 0) {
      linkedRoute8Cache.set(cacheKey, { timestamp: now, data: [] });
      return [];
    }

    const routeBundlesById = new Map();
    for (const c of route8Candidates) {
      if (c.routeId) {
        try {
          const bundle = await getRouteMetadataBundle(c.routeId, deps);
          if (bundle) routeBundlesById.set(c.routeId, bundle);
        } catch {
          // ignore
        }
      }
    }

    const normalized = normalizeArrivals(route8Candidates, {
      stationId: MOKRYEON_SK_STATION_ID,
      routeBundlesById,
      fetchedAt,
    });

    const linkedArrivals = normalized.map((item) => ({
      ...item,
      arrivalId: `GBIS-${targetStationId}-${item.routeId}-LINKED`,
      stationId: targetStationId,
      stationName: '야탑고교.예비군훈련장',
      mobileNo: '07294',
      isLinkedArrival: true,
      linkedStation: {
        sourceStationId: MOKRYEON_SK_STATION_ID,
        sourceStationName: '목련마을SK아파트.성남시차량등록사업소',
        sourceMobileNo: item.mobileNo || '07309',
        sourceStaOrder: item.schedule?.staOrder ?? null,
        badgeKo: LINKED_ROUTE_8_BADGE_KO,
        noticeKo: LINKED_ROUTE_8_NOTICE_KO,
      },
    }));

    linkedRoute8Cache.set(cacheKey, { timestamp: now, data: linkedArrivals });
    return linkedArrivals;
  } catch {
    return [];
  }
}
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
  const merged = [];
  const orderOf = (item) => {
    const order = cleanStr(item?.staOrder);
    return /^\d+$/.test(order) && Number.isSafeInteger(Number(order)) && Number(order) > 0
      ? String(Number(order))
      : order;
  };

  for (const viaItem of viaItems) {
    const rId = cleanStr(viaItem?.routeId);
    if (!rId) continue;
    const existing = merged.find((entry) => entry.routeId === rId &&
      orderOf(entry.viaItem) === orderOf(viaItem));
    if (existing) continue;
    merged.push({
      routeId: rId,
      regionName: cleanStr(viaItem.regionName),
      viaItem,
      arrivalItem: null,
    });
  }

  for (const arrivalItem of arrivalItems) {
    const rId = cleanStr(arrivalItem?.routeId);
    if (!rId) continue;
    const arrivalOrder = orderOf(arrivalItem);
    const candidates = merged.filter((entry) => entry.routeId === rId && !entry.arrivalItem);
    let existing = candidates.find((entry) =>
      arrivalOrder && orderOf(entry.viaItem) === arrivalOrder
    );
    if (!existing && candidates.length === 1 &&
        (!arrivalOrder || !orderOf(candidates[0].viaItem))) existing = candidates[0];
    if (existing) {
      existing.arrivalItem = arrivalItem;
      if (!existing.regionName) {
        existing.regionName = cleanStr(arrivalItem.regionName);
      }
    } else {
      merged.push({
        routeId: rId,
        regionName: cleanStr(arrivalItem.regionName),
        viaItem: null,
        arrivalItem,
      });
    }
  }

  return merged;
}

function sortNormalizedArrivals(arrivals = []) {
  const earliestEta = (arrival) => {
    const valid = [arrival.firstBus?.rawEtaSec, arrival.secondBus?.rawEtaSec]
      .filter((eta) => Number.isFinite(eta) && eta >= 0);
    return valid.length ? Math.min(...valid) : Infinity;
  };
  return [...arrivals].sort((a, b) => {
    const aEta = earliestEta(a);
    const bEta = earliestEta(b);
    if (aEta !== bEta) return aEta - bEta;

    const aHasBus = a.firstBus !== null || a.secondBus !== null;
    const bHasBus = b.firstBus !== null || b.secondBus !== null;
    if (aHasBus !== bHasBus) return aHasBus ? -1 : 1;

    return a.routeName.localeCompare(b.routeName, 'ko', { numeric: true });
  });
}

/**
 * Core handler logic for /api/gbis-arrival (supports DI for unit testing).
 * - ?stationId=<id> (required)
 * - ?routeId=<id> (optional filter, preserves backward compatibility)
 * - ?stationName=<hint> & ?mobileNo=<hint> (optional metadata hints)
 * - ?stationSeq=<sequence> (optional route-scoped visit hint)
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
  const stationSeqHint = cleanStr(query.stationSeq);

  if (!stationId) {
    return jsonResponse(
      400,
      errorEnvelope('INVALID_PARAMETER', 'stationId 파라미터는 필수입니다.', false, fetchedAt)
    );
  }
  if (stationSeqHint && (!/^\d+$/.test(stationSeqHint) ||
      !Number.isSafeInteger(Number(stationSeqHint)) || Number(stationSeqHint) < 1)) {
    return jsonResponse(
      400,
      errorEnvelope('INVALID_PARAMETER', 'stationSeq는 양의 정수여야 합니다.', false, fetchedAt)
    );
  }

  try {
    const linkTarget = isYatapHighSchoolStation({
      stationId, stationName: stationNameHint, mobileNo: mobileNoHint,
    });
    // Linked information is optional: a slow neighbouring-stop API must not
    // delay the selected stop's own response indefinitely.
    const linkedPromise = linkTarget && (!routeId || routeId === LINKED_ROUTE_8_ID)
      ? new Promise(resolve => {
          const timer = setTimeout(() => resolve([]), 1200);
          fetchLinkedRoute8ForYatapHighSchool({ targetStationId: stationId, fetchedAt, deps })
            .then(resolve, () => resolve([])).finally(() => clearTimeout(timer));
        })
      : Promise.resolve([]);
    // Route-scoped backward-compatible mode
    if (routeId) {
      const [arrivalRes, routeBundle, linked] = await Promise.all([
        fetchGbisOperation({
          servicePath: 'busarrivalservice/v2',
          operation: 'getBusArrivalListv2',
          params: { stationId },
          listKey: 'busArrivalList',
          cacheTtlMs: 0,
          ...deps,
        }),
        getRouteMetadataBundle(routeId, deps).catch(() => null),
        linkedPromise,
      ]);

      let filteredItems =
        arrivalRes.empty || arrivalRes.items.length === 0
          ? []
          : arrivalRes.items.filter((item) => cleanStr(item.routeId) === routeId &&
              (!cleanStr(item.stationId) || cleanStr(item.stationId) === stationId));

      if (stationSeqHint) {
        const stations = routeBundle?.stations ?? [];
        const sequences = stations.map((station) => Number(station.stationSeq));
        const reliableSequence = stations.length >= 2 && stations.every((station, index) =>
          station.hasReliableStationSequence !== false &&
          Number.isSafeInteger(sequences[index]) && sequences[index] > 0
        ) && new Set(sequences).size === stations.length;
        const visits = stations.filter((station) => station.stationId === stationId);
        const hint = Number(stationSeqHint);
        const isVerifiedVisit = reliableSequence &&
          visits.filter((station) => station.stationSeq === hint).length === 1;
        const hasExplicitConflict = stations.some((station) =>
          station.rawStationSeq === hint && station.stationId !== stationId
        );

        // An explicit upstream order identifies the visit even if other route
        // metadata is incomplete. Unordered data still needs a verified single visit.
        filteredItems = filteredItems.filter((item) => {
          const order = cleanStr(item.staOrder);
          if (!order) return isVerifiedVisit && visits.length === 1;
          return /^\d+$/.test(order) && Number.isSafeInteger(Number(order)) &&
            Number(order) === hint && !hasExplicitConflict &&
            (!reliableSequence || isVerifiedVisit);
        });
      }

      const itemsToNormalize =
        filteredItems.length > 0 ? filteredItems : [{ stationId, routeId }];

      const arrivals = normalizeArrivals(itemsToNormalize, {
        stationId,
        stationNameHint,
        mobileNoHint,
        stationSeqHint,
        routeBundle,
        fetchedAt,
      });

      const stationDirectionLabel = representativeDirectionFromRoutes(routeBundle ? [routeBundle] : [], stationId);
      for (const arrival of arrivals) arrival.stationDirectionLabel = stationDirectionLabel;
      if (linked.length && filteredItems.length === 0) {
        return jsonResponse(200, okEnvelope(linked, fetchedAt));
      }
      return jsonResponse(200, okEnvelope(arrivals, fetchedAt));
    }

    const [arrivalRes, viaRoutesRes, linkedArrivals] = await Promise.all([
      fetchGbisOperation({
        servicePath: 'busarrivalservice/v2',
        operation: 'getBusArrivalListv2',
        params: { stationId },
        listKey: 'busArrivalList',
        cacheTtlMs: 0,
        ...deps,
      }),
      fetchStationViaRoutes(stationId, deps),
      linkedPromise,
    ]);

    const mergedCandidates = mergeArrivalAndViaRoutes(
      arrivalRes.items,
      viaRoutesRes.items
    );

    let arrivals = [];
    if (mergedCandidates.length > 0) {
      const eligibleEntries = await filterEligibleSeongnamRoutes(mergedCandidates, deps, {
        concurrency: 5,
        allowEmptyRegionFallback: true,
        assumeSeongnamStop: true,
      });

      if (eligibleEntries.length > 0) {
        const routeBundlesById = new Map();
        for (const entry of eligibleEntries) {
          if (entry.routeBundle && entry.candidate?.routeId) {
            routeBundlesById.set(entry.candidate.routeId, entry.routeBundle);
          }
        }

        arrivals = sortNormalizedArrivals(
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
        const stationDirectionLabel = representativeDirectionFromRoutes([...routeBundlesById.values()], stationId);
        for (const arrival of arrivals) arrival.stationDirectionLabel = stationDirectionLabel;
      }
    }

    if (Array.isArray(linkedArrivals) && linkedArrivals.length > 0) {
      for (const linked of linkedArrivals) {
        const exists = arrivals.some(
          (a) => a.routeId === linked.routeId || cleanStr(a.routeName) === '8'
        );
        if (!exists) {
          arrivals.push(linked);
        }
      }
      arrivals = sortNormalizedArrivals(arrivals);
    }

    return jsonResponse(200, okEnvelope(arrivals, fetchedAt));
  } catch (err) {
    return handleEndpointError(err, fetchedAt);
  }
}

export async function handler(event) {
  return executeGbisArrival(event);
}
