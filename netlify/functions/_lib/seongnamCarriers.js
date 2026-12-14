import { ROUTE_META_CACHE_TTL_MS, registerCacheClearHook } from './gbisClient.js';
import {
  cleanStr,
  getRouteMetadataBundle,
  hasValidPosition,
  mapRouteType,
} from './normalizers.js';

export const SEONGNAM_CARRIERS = Object.freeze([
  '성남시내버스',
  '대원버스',
  '대명운수',
  '경기고속',
  '광성운수',
  '대일교통',
  '미금마을버스',
  '분당마을버스',
  '성남교통',
  '성남마을버스',
  '성남시민버스',
  '성남여객',
  '성남여객버스',
  '신도양',
  '영상교통',
  '은행마을버스',
  '진아교통',
]);

// 30-minute TTL cache of evaluated Seongnam carrier/route eligibility
const eligibilityCache = new Map();

/**
 * Strips corporate markers ((주), ㈜, 주식회사, (합), 합자회사, (유), 유한회사, 합명회사)
 * and whitespace for flexible carrier matching (e.g. '성남-성남교통', '시외-경기고속').
 */
export function normalizeCarrierName(name) {
  return cleanStr(name)
    .replace(/\(주\)|㈜|주식회사|\(합\)|합자회사|\(유\)|유한회사|합명회사/g, '')
    .replace(/\s+/g, '');
}

/**
 * Checks whether companyName belongs to the 17 authorized Seongnam carriers
 * using substring matching on normalized carrier names.
 */
export function isAllowedSeongnamCarrier(companyName) {
  const normalized = normalizeCarrierName(companyName);
  if (!normalized) return false;
  return SEONGNAM_CARRIERS.some((token) => normalized.includes(token));
}

/**
 * Checks whether a coordinate falls within Seongnam-si approximate WGS84 bounds.
 */
export function isInSeongnamBounds(position) {
  if (!hasValidPosition(position)) return false;
  return (
    position.lat >= 37.33 &&
    position.lat <= 37.475 &&
    position.lng >= 127.03 &&
    position.lng <= 127.21
  );
}

/**
 * Determines if a station belongs to Seongnam-si (Bundang / Sujeong / Jungwon).
 */
export function isSeongnamStation(station) {
  if (!station || typeof station !== 'object') return false;
  const regionName = cleanStr(station.regionName);
  if (regionName) {
    return regionName.includes('성남');
  }

  const mobileNo = cleanStr(station.mobileNo);
  const hasSeongnamMobilePrefix = /^0[567]/.test(mobileNo);
  if (hasSeongnamMobilePrefix) {
    return true;
  }

  return isInSeongnamBounds(station.position);
}

/**
 * Checks if any stop on the route is in Seongnam (or falls back to regionName when stops are absent).
 */
export function doesRoutePassSeongnam(stations = [], fallbackRegionName = '') {
  if (Array.isArray(stations) && stations.length > 0) {
    return stations.some(isSeongnamStation);
  }
  return cleanStr(fallbackRegionName).includes('성남');
}

/**
 * Clears the 30-minute carrier eligibility cache (used in unit tests).
 */
export function clearSeongnamEligibilityCache() {
  eligibilityCache.clear();
}

registerCacheClearHook(clearSeongnamEligibilityCache);

/**
 * Runs async tasks with a strict concurrency cap while preserving order.
 */
export async function runWithConcurrency(items, limit = 5, worker) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const concurrency = Math.max(1, Math.min(limit, items.length));
  const results = new Array(items.length);
  let cursor = 0;

  const runners = Array.from({ length: concurrency }, async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });

  await Promise.all(runners);
  return results;
}

function resolveCandidateRouteType(candidate, routeInfo) {
  if (routeInfo?.routeType) return routeInfo.routeType;
  if (candidate?.routeType) return candidate.routeType;
  const src = candidate?.viaItem || candidate?.arrivalItem || candidate;
  const rawCd = src?.routeTypeCd;
  const rawLabel = src?.routeTypeName;
  const rawName = src?.routeName;
  if (cleanStr(rawCd) !== '' || cleanStr(rawLabel) !== '') {
    return mapRouteType(rawCd, rawLabel, rawName).routeType;
  }
  return 'OTHER';
}

/**
 * Evaluates a single candidate route against the 17 Seongnam carriers + Seongnam stop rule.
 * Village (VILLAGE) & Airport (AIRPORT) routes passing Seongnam stops are always permitted
 * regardless of carrier license naming (e.g. 공항리무진 or empty companyName).
 * When allowEmptyRegionFallback is true (e.g. querying arrivals on a confirmed Seongnam stop),
 * missing regionName/companyName on lookup failure does not drop the route.
 */
export async function evaluateSeongnamRouteEligibility(
  candidate,
  deps = {},
  { allowEmptyRegionFallback = false } = {}
) {
  const routeId = cleanStr(candidate?.routeId);
  const fallbackRegion = cleanStr(candidate?.regionName);
  const preType = resolveCandidateRouteType(candidate, null);

  if (!routeId) {
    return {
      isEligible: false,
      companyName: '',
      routeBundle: null,
      usedFallback: true,
    };
  }

  const cached = eligibilityCache.get(routeId);
  if (cached && Date.now() <= cached.expiresAt) {
    return cached.value;
  }

  try {
    const bundle = await getRouteMetadataBundle(routeId, deps);
    const routeInfo = bundle?.routeInfo ?? null;
    const stations = bundle?.stations ?? [];
    const companyName = cleanStr(routeInfo?.companyName);
    const resolvedType = resolveCandidateRouteType(candidate, routeInfo);
    const passesSeongnam = doesRoutePassSeongnam(
      stations,
      routeInfo?.regionName || fallbackRegion
    );

    let isEligible = false;
    if (resolvedType === 'VILLAGE' || resolvedType === 'AIRPORT') {
      isEligible = passesSeongnam;
    } else if (companyName) {
      isEligible = isAllowedSeongnamCarrier(companyName) && passesSeongnam;
    } else if (fallbackRegion || cleanStr(routeInfo?.regionName)) {
      isEligible = cleanStr(routeInfo?.regionName || fallbackRegion).includes('성남');
    } else {
      isEligible = allowEmptyRegionFallback;
    }

    const evaluation = {
      isEligible,
      companyName,
      routeBundle: bundle,
      usedFallback: false,
    };

    if (routeInfo || stations.length > 0) {
      eligibilityCache.set(routeId, {
        value: evaluation,
        expiresAt: Date.now() + ROUTE_META_CACHE_TTL_MS,
      });
    }

    return evaluation;
  } catch {
    const fallbackEligible =
      preType === 'VILLAGE' || preType === 'AIRPORT'
        ? fallbackRegion === '' ? allowEmptyRegionFallback : fallbackRegion.includes('성남')
        : fallbackRegion
          ? fallbackRegion.includes('성남')
          : allowEmptyRegionFallback;

    return {
      isEligible: fallbackEligible,
      companyName: '',
      routeBundle: null,
      usedFallback: true,
    };
  }
}

/**
 * Filters a list of route candidates in bounded concurrent batches (max 5 parallel).
 */
export async function filterEligibleSeongnamRoutes(
  candidates = [],
  deps = {},
  { concurrency = 5, allowEmptyRegionFallback = false } = {}
) {
  const evaluated = await runWithConcurrency(candidates, concurrency, async (candidate) => {
    const evaluation = await evaluateSeongnamRouteEligibility(candidate, deps, {
      allowEmptyRegionFallback,
    });
    return {
      candidate,
      ...evaluation,
    };
  });

  return evaluated.filter((entry) => entry.isEligible);
}
