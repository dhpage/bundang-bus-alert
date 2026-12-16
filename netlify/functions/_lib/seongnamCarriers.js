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

const VILLAGE_OR_AIRPORT_TYPE_CDS = new Set(['30', '31', '32', '33', '51', '52', '53']);
const VILLAGE_OR_AIRPORT_TEXT_PATTERN = /마을|공항|리무진|누리/;
const SEONGNAM_KEYWORD_PATTERN =
  /성남|분당|판교|야탑|서현|수내|정자|미금|오리|이매|모란|위례|태평|수진|신흥|단대|상대원|도촌|여수|복정|운중|백현|삼평|구미동/;
const OTHER_REGION_PATTERN =
  /수원|용인|화성|안산|안양|평택|의정부|고양|파주|부천|김포|광명|시흥|남양주|구리|하남|광주|이천|여주|오산|군포|의왕|과천|양주|포천|동두천|안성|양평|가평|연천|천안|청주|대전|대구|부산/;

function resolveCandidateRouteType(candidate, routeInfo) {
  if (routeInfo?.routeType) return routeInfo.routeType;
  if (candidate?.routeType) return candidate.routeType;
  const src = candidate?.viaItem || candidate?.arrivalItem || candidate;
  const rawCd = cleanStr(src?.routeTypeCd ?? candidate?.routeTypeCd);
  const rawLabel = cleanStr(src?.routeTypeName ?? candidate?.routeTypeLabel);
  const rawName = cleanStr(src?.routeName ?? candidate?.routeName);
  if (rawCd !== '' || rawLabel !== '' || rawName !== '') {
    return mapRouteType(rawCd, rawLabel, rawName).routeType;
  }
  return 'OTHER';
}

function isVillageOrAirportRoute(candidate, routeInfo, resolvedType) {
  if (resolvedType === 'VILLAGE' || resolvedType === 'AIRPORT') {
    return true;
  }
  const src = candidate?.viaItem || candidate?.arrivalItem || candidate;
  const rawCd = cleanStr(src?.routeTypeCd ?? candidate?.routeTypeCd);
  if (VILLAGE_OR_AIRPORT_TYPE_CDS.has(rawCd)) {
    return true;
  }
  const combinedLabel = [
    routeInfo?.routeTypeLabel,
    candidate?.routeTypeLabel,
    src?.routeTypeName,
    routeInfo?.routeName,
    candidate?.routeName,
    src?.routeName,
  ]
    .map(cleanStr)
    .join(' ');
  return VILLAGE_OR_AIRPORT_TEXT_PATTERN.test(combinedLabel);
}

function isAirportRouteCandidate(candidate, routeInfo, resolvedType) {
  if (resolvedType === 'AIRPORT') return true;
  const src = candidate?.viaItem || candidate?.arrivalItem || candidate;
  const rawCd = cleanStr(src?.routeTypeCd ?? candidate?.routeTypeCd);
  if (rawCd === '51' || rawCd === '52' || rawCd === '53') return true;
  const combinedLabel = [
    routeInfo?.routeTypeLabel,
    candidate?.routeTypeLabel,
    src?.routeTypeName,
    routeInfo?.routeName,
    candidate?.routeName,
    src?.routeName,
  ]
    .map(cleanStr)
    .join(' ');
  return /공항|리무진/.test(combinedLabel);
}

function evaluateEmptyStationSeongnamPass({
  candidate,
  routeInfo,
  fallbackRegion,
  resolvedType,
  assumeSeongnamStop,
}) {
  if (assumeSeongnamStop) {
    return true;
  }

  const regionText = cleanStr(routeInfo?.regionName || fallbackRegion);
  const metaText = [
    regionText,
    routeInfo?.startStationName,
    candidate?.startStationName,
    routeInfo?.endStationName,
    candidate?.endStationName,
    routeInfo?.routeName,
    candidate?.routeName,
    routeInfo?.companyName,
  ]
    .map(cleanStr)
    .join(' ');

  if (SEONGNAM_KEYWORD_PATTERN.test(metaText)) {
    return true;
  }

  if (isVillageOrAirportRoute(candidate, routeInfo, resolvedType)) {
    const hasExplicitOtherRegion =
      regionText !== '' && OTHER_REGION_PATTERN.test(regionText) && !SEONGNAM_KEYWORD_PATTERN.test(regionText);
    if (isAirportRouteCandidate(candidate, routeInfo, resolvedType)) {
      return !hasExplicitOtherRegion;
    }
    if (/누리/.test(metaText) && !hasExplicitOtherRegion) {
      return true;
    }
  }

  return regionText.includes('성남');
}

/**
 * Evaluates a single candidate route against the 17 Seongnam carriers + Seongnam stop rule.
 * Village (VILLAGE) & Airport (AIRPORT) routes passing Seongnam stops are always permitted
 * regardless of carrier license naming (e.g. 공항리무진 or empty companyName).
 * When assumeSeongnamStop is true (station-centric arrival lookup on a confirmed Seongnam stop),
 * empty station lists returned by GBIS (resultCode '4') are treated as passing Seongnam.
 */
export async function evaluateSeongnamRouteEligibility(
  candidate,
  deps = {},
  { allowEmptyRegionFallback = false, assumeSeongnamStop = false } = {}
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

  const cacheKey = `${routeId}:${assumeSeongnamStop ? 1 : 0}:${allowEmptyRegionFallback ? 1 : 0}`;
  const cached = eligibilityCache.get(cacheKey);
  if (cached && Date.now() <= cached.expiresAt) {
    return cached.value;
  }

  try {
    const bundle = await getRouteMetadataBundle(routeId, deps);
    const routeInfo = bundle?.routeInfo ?? null;
    const stations = bundle?.stations ?? [];
    const companyName = cleanStr(routeInfo?.companyName);
    const resolvedType = resolveCandidateRouteType(candidate, routeInfo);
    const isSpecialType = isVillageOrAirportRoute(candidate, routeInfo, resolvedType);
    const region = cleanStr(routeInfo?.regionName || fallbackRegion);

    let passesSeongnam = false;
    if (stations.length > 0) {
      passesSeongnam = doesRoutePassSeongnam(stations, region);
      if (!passesSeongnam && isSpecialType) {
        const metaText = [
          region,
          routeInfo?.startStationName,
          candidate?.startStationName,
          routeInfo?.endStationName,
          candidate?.endStationName,
        ]
          .map(cleanStr)
          .join(' ');
        passesSeongnam = SEONGNAM_KEYWORD_PATTERN.test(metaText);
      }
    } else {
      passesSeongnam = evaluateEmptyStationSeongnamPass({
        candidate,
        routeInfo,
        fallbackRegion,
        resolvedType,
        assumeSeongnamStop,
      });
    }

    let isEligible = false;
    if (isSpecialType) {
      isEligible = passesSeongnam;
    } else if (companyName) {
      isEligible = isAllowedSeongnamCarrier(companyName) && passesSeongnam;
    } else if (region) {
      isEligible = region.includes('성남') || (assumeSeongnamStop && passesSeongnam);
    } else {
      isEligible = allowEmptyRegionFallback || assumeSeongnamStop;
    }

    const evaluation = {
      isEligible,
      companyName,
      routeBundle: bundle,
      usedFallback: false,
    };

    if (!bundle?.metadataIssue && !bundle?.stationsIssue && (routeInfo || stations.length > 0)) {
      eligibilityCache.set(cacheKey, {
        value: evaluation,
        expiresAt: Date.now() + ROUTE_META_CACHE_TTL_MS,
      });
    }

    return evaluation;
  } catch {
    const isSpecialPreType = isVillageOrAirportRoute(candidate, null, preType);
    const fallbackPasses = evaluateEmptyStationSeongnamPass({
      candidate,
      routeInfo: null,
      fallbackRegion,
      resolvedType: preType,
      assumeSeongnamStop,
    });
    const fallbackEligible = isSpecialPreType
      ? fallbackPasses || (fallbackRegion === '' && allowEmptyRegionFallback)
      : fallbackRegion
        ? fallbackRegion.includes('성남')
        : allowEmptyRegionFallback || assumeSeongnamStop;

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
  { concurrency = 5, allowEmptyRegionFallback = false, assumeSeongnamStop = false } = {}
) {
  const evaluated = await runWithConcurrency(candidates, concurrency, async (candidate) => {
    const evaluation = await evaluateSeongnamRouteEligibility(candidate, deps, {
      allowEmptyRegionFallback,
      assumeSeongnamStop,
    });
    return {
      candidate,
      ...evaluation,
    };
  });

  return evaluated.filter((entry) => entry.isEligible);
}
