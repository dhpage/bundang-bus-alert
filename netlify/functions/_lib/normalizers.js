import { isAirportStation, isBlockedRoute, isSupportedRoute } from '../../../src/services/transitPolicy.js';
import { supportedRoutes } from '../../../src/services/transitCatalog.js';
import { getPublicRouteBundle } from './gbisPublic.js';
import { estimateTimetableDispatch } from '../../../src/engine/timetable.js';
import {
  formatDirectionLabel,
  isInvalidDirectionOrStopName,
  pickSanitized,
  representativeDirectionFromRoutes,
  sanitizeDirectionText,
  sanitizeNextStationName,
} from '../../../src/services/directionLabels.js';
import {
  ROUTE_META_CACHE_TTL_MS,
  cacheRouteMeta,
  cacheStationMeta,
  fetchGbisOperation,
  getCachedRouteMeta,
  getCachedStationMeta,
  parseGbisTimestampToKstIso,
  registerCacheClearHook,
  toArray,
  toKstIsoString,
} from './gbisClient.js';

const ROUTE_TYPE_MAP = {
  '11': { routeType: 'EXPRESS', defaultLabel: '직행좌석형시내버스' },
  '12': { routeType: 'EXPRESS', defaultLabel: '좌석형시내버스' },
  '13': { routeType: 'REGULAR', defaultLabel: '일반형시내버스' },
  '14': { routeType: 'WIDE', defaultLabel: '광역급행형시내버스' },
  '15': { routeType: 'REGULAR', defaultLabel: '따복형시내버스' },
  '16': { routeType: 'WIDE', defaultLabel: '경기순환버스' },
  '17': { routeType: 'EXPRESS', defaultLabel: '준공영제직행좌석시내버스' },
  '21': { routeType: 'EXPRESS', defaultLabel: '직행좌석형농어촌버스' },
  '22': { routeType: 'EXPRESS', defaultLabel: '좌석형농어촌버스' },
  '23': { routeType: 'REGULAR', defaultLabel: '일반형농어촌버스' },
  '30': { routeType: 'VILLAGE', defaultLabel: '마을버스' },
  '31': { routeType: 'VILLAGE', defaultLabel: '마을버스' },
  '32': { routeType: 'VILLAGE', defaultLabel: '마을버스' },
  '33': { routeType: 'VILLAGE', defaultLabel: '마을버스' },
  '41': { routeType: 'EXPRESS', defaultLabel: '고속형시외버스' },
  '42': { routeType: 'EXPRESS', defaultLabel: '좌석형시외버스' },
  '43': { routeType: 'REGULAR', defaultLabel: '일반형시외버스' },
  '51': { routeType: 'AIRPORT', defaultLabel: '리무진공항버스' },
  '52': { routeType: 'AIRPORT', defaultLabel: '좌석형공항버스' },
  '53': { routeType: 'AIRPORT', defaultLabel: '일반형공항버스' },
};

const SEATED_ROUTE_TYPES = new Set(['WIDE', 'EXPRESS', 'AIRPORT']);

const CROWDING_MAP = {
  '1': 'LOW',
  '2': 'MEDIUM',
  '3': 'HIGH',
  '4': 'FULL',
};

export const NON_STOP_STATION_PATTERN =
  /\(\s*미정차\s*\)|\[\s*미정차\s*\]|미정차|\(\s*경유\s*\)|\[\s*경유\s*\]|미정차정류소|가상\s*(?:정류[소장]|경유)/i;

const YATAP3_CHIAN_PATTERN = /야탑\s*3\s*동?\s*치안\s*센터/i;
// 07378 is the stop toward 테크노파크.아파트동; 07289 is the opposite stop.
// https://allnosun.com/citybus/gyeonggi/stop/GGB206000373
const YATAP3_DOWNBOUND_ID = '206000373';
const YATAP3_OPPOSITE_ID = '206000072';
const YATAP3_UPBOUND_PATTERN = /(야탑역|종합버스터미널|성남시청|모란|대원빌라|영남아파트|상행)/i;
const YATAP3_DOWNBOUND_PATTERN = /(테크노파크|아파트\s*동|하행)/i;
const YATAP3_DEFAULT_DIRECTION = '테크노파크·아파트동 방향';

export function isNonStopStationName(name) {
  return NON_STOP_STATION_PATTERN.test(cleanStr(name));
}

/**
 * Ensures the exempted Yatap 3 Chian Center stop always displays `(미정차)` beside its name.
 */
export function formatNonStopExceptionName(name) {
  const raw = cleanStr(name);
  if (!raw) return '';
  let normalized = raw
    .replace(/\s*\(\s*미정차\s*\)/gi, ' (미정차)')
    .replace(/\s*\[\s*미정차\s*\]/gi, ' (미정차)');
  if (!/\(미정차\)/.test(normalized)) {
    normalized = normalized.replace(/\s*미정차(?=\s|$)/gi, ' (미정차)');
  }
  normalized = normalized.replace(/\s+/g, ' ').trim();
  if (/\(미정차\)/.test(normalized)) {
    return normalized;
  }
  return `${normalized} (미정차)`;
}

/**
 * Identifies the exempted downbound `(미정차)` stop at `야탑3 치안센터` (테크노파크·아파트동 방향/쪽)
 * while excluding its opposite-side upbound counterpart (야탑역·터미널·성남시청·모란 방향).
 */
export function isYatap3DownboundNonStopException(stationOrItem, context = {}) {
  if (!stationOrItem) return false;
  const stationObj =
    typeof stationOrItem === 'string' ? { stationName: stationOrItem } : stationOrItem;
  const stationName = cleanStr(stationObj.stationName ?? stationObj.stationNm);
  if (!YATAP3_CHIAN_PATTERN.test(stationName)) return false;

  const stationId = cleanStr(stationObj.stationId);
  const mobileNo = cleanStr(stationObj.mobileNo).replace(/\D/g, '').padStart(5, '0');
  if (stationId === YATAP3_OPPOSITE_ID || mobileNo === '07289') return false;
  if (stationId === YATAP3_DOWNBOUND_ID || mobileNo === '07378') return true;

  const stations = Array.isArray(context.stations) ? context.stations : [];
  const index = Number.isInteger(context.index) ? context.index : -1;
  const next = context.nextStation ?? (index >= 0 ? stations[index + 1] : null);
  const directionText = [
    stationName,
    stationObj.directionText,
    stationObj.routeDestName,
    context.directionText,
    context.routeDestName,
    context.nextStationName ?? next?.stationName ?? next?.stationNm,
  ].map(cleanStr).join(' ');

  // Unknown identities need explicit local direction evidence, never a coordinate guess.
  return YATAP3_DOWNBOUND_PATTERN.test(directionText) &&
    !YATAP3_UPBOUND_PATTERN.test(directionText);
}

/**
 * Returns true when a station is a virtual/non-stop stop that must be filtered out.
 * Exempts only the downbound `야탑3 치안센터 (미정차)` (테크노파크·아파트동 방향) stop.
 */
export function shouldExcludeNonStopStation(stationOrItem, context = {}) {
  if (!stationOrItem) return false;
  if (typeof stationOrItem === 'string') {
    if (!isNonStopStationName(stationOrItem)) return false;
    return !isYatap3DownboundNonStopException({ stationName: stationOrItem }, context);
  }
  const name = cleanStr(stationOrItem.stationName ?? stationOrItem.stationNm);
  const isNonStop = isNonStopStationName(name) || stationOrItem.isNonStop === true ||
    stationOrItem.isNonStopException === true;
  if (!isNonStop) {
    return false;
  }
  return !isYatap3DownboundNonStopException(stationOrItem, context);
}

export function cleanStr(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

export function toOptionalInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(String(value).trim());
  if (!Number.isFinite(num)) return null;
  return Math.trunc(num);
}

function toStationSeq(value) {
  if (value === null || value === undefined || cleanStr(value) === '') return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export function pickOrderFromObject(obj, keys = ['staOrder', 'stationSeq', 'order', 'staSeq', 'estiSeq']) {
  if (!obj || typeof obj !== 'object') return { hasOrder: false, order: null };
  let hasOrder = false;
  for (const key of keys) {
    const raw = cleanStr(obj[key]);
    if (raw !== '') {
      hasOrder = true;
      const seq = toStationSeq(raw);
      if (seq !== null) return { hasOrder: true, order: seq };
    }
  }
  return { hasOrder, order: null };
}

function getOriginSequence(stations = []) {
  const { first } = getStationSequenceBounds(stations);
  if (first === null) return null;
  const ordered = [...stations].sort((a, b) => a.stationSeq - b.stationSeq);
  for (const station of ordered) {
    const name = cleanStr(station.stationName);
    if (/가상\s*(?:정류[소장]|경유)|[([]\s*경유\s*[)\]]/i.test(name) && !/미정차/i.test(name)) return null;
    if (!station.isNonStop && !station.isNonStopException && !isInvalidDirectionOrStopName(name)) return station.stationSeq;
  }
  return null;
}

function getStationSequenceBounds(stations = []) {
  if (stations.length < 2) return { first: null, last: null };
  const sequences = stations.map((station) =>
    station.hasReliableStationSequence === false ? null : toStationSeq(station.stationSeq)
  );
  if (sequences.some((seq) => seq === null) || new Set(sequences).size !== stations.length) {
    return { first: null, last: null };
  }
  return { first: Math.min(...sequences), last: Math.max(...sequences) };
}

export function toFiniteCoord(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(String(value).trim());
  if (!Number.isFinite(num) || num === 0) return null;
  return num;
}

export function hasValidPosition(position) {
  return (
    Boolean(position) &&
    Number.isFinite(position.lat) &&
    Number.isFinite(position.lng) &&
    position.lat !== 0 &&
    position.lng !== 0
  );
}

/**
 * Haversine distance in meters between two WGS84 positions.
 */
export function haversineDistanceMeters(posA, posB) {
  if (!hasValidPosition(posA) || !hasValidPosition(posB)) return 0;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(posB.lat - posA.lat);
  const dLng = toRad(posB.lng - posA.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(posA.lat)) * Math.cos(toRad(posB.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Maps GBIS routeTypeCd / routeTypeName to canonical ARCHITECTURE.md §3.2 routeType.
 * Airport routes (51/52/53 or '공항' label) take precedence over N-prefix night detection.
 */
export function mapRouteType(routeTypeCd, routeTypeName = '', routeName = '') {
  const code = cleanStr(routeTypeCd);
  const labelFromApi = cleanStr(routeTypeName);
  const nameStr = cleanStr(routeName).toUpperCase();

  if (
    code === '51' ||
    code === '52' ||
    code === '53' ||
    labelFromApi.includes('공항') ||
    labelFromApi.includes('리무진') ||
    nameStr.includes('공항') ||
    nameStr.includes('리무진')
  ) {
    return {
      routeType: 'AIRPORT',
      routeTypeLabel: labelFromApi || ROUTE_TYPE_MAP[code]?.defaultLabel || '공항버스',
    };
  }

  if (labelFromApi.includes('심야') || /^N\d+/.test(nameStr)) {
    return {
      routeType: 'NIGHT',
      routeTypeLabel: labelFromApi || '심야버스',
    };
  }

  const mapped = ROUTE_TYPE_MAP[code];
  if (mapped) {
    return {
      routeType: mapped.routeType,
      routeTypeLabel: labelFromApi || mapped.defaultLabel,
    };
  }

  if (
    labelFromApi.includes('마을') ||
    labelFromApi.includes('누리') ||
    nameStr.includes('마을') ||
    nameStr.includes('누리')
  ) {
    return { routeType: 'VILLAGE', routeTypeLabel: labelFromApi || '마을버스' };
  }
  if (labelFromApi.includes('광역') || labelFromApi.includes('순환')) {
    return { routeType: 'WIDE', routeTypeLabel: labelFromApi };
  }
  if (labelFromApi.includes('직행') || labelFromApi.includes('좌석')) {
    return { routeType: 'EXPRESS', routeTypeLabel: labelFromApi };
  }
  if (labelFromApi.includes('일반') || labelFromApi.includes('시내')) {
    return { routeType: 'REGULAR', routeTypeLabel: labelFromApi };
  }

  return {
    routeType: 'OTHER',
    routeTypeLabel: labelFromApi || '기타노선',
  };
}

/**
 * Maps GBIS crowded code (1..4) to canonical crowding enum.
 * For seated routes (WIDE/EXPRESS/AIRPORT) when crowded is UNKNOWN and remainSeats >= 0,
 * derives crowding from remaining seat count (0->FULL, 1..5->HIGH, 6..15->MEDIUM, >=16->LOW).
 */
export function mapCrowding(crowded, { routeType = 'REGULAR', remainSeats = null } = {}) {
  const key = cleanStr(crowded);
  if (CROWDING_MAP[key]) {
    return CROWDING_MAP[key];
  }

  if (
    SEATED_ROUTE_TYPES.has(routeType) &&
    typeof remainSeats === 'number' &&
    Number.isFinite(remainSeats) &&
    remainSeats >= 0
  ) {
    if (remainSeats === 0) return 'FULL';
    if (remainSeats <= 5) return 'HIGH';
    if (remainSeats <= 15) return 'MEDIUM';
    return 'LOW';
  }

  return 'UNKNOWN';
}

/**
 * Normalizes remainSeatCnt: only seated route types (WIDE/EXPRESS/AIRPORT) keep >= 0 integers.
 * Standing city/village/night/other buses ALWAYS return null so 0 is never misread as full.
 */
export function mapRemainSeats(remainSeatCnt, routeType = 'REGULAR') {
  if (!SEATED_ROUTE_TYPES.has(routeType)) {
    return null;
  }
  const num = toOptionalInt(remainSeatCnt);
  if (num === null || num < 0) return null;
  return num;
}

/**
 * Maps GBIS lowPlate ('1'/'2'/1/2 => true, otherwise false).
 */
export function mapIsLowFloor(lowPlate) {
  const val = cleanStr(lowPlate);
  return val === '1' || val === '2';
}

/**
 * Maps GBIS endBus ('1'/1/'Y' => true, otherwise false).
 */
export function mapIsLastBus(endBus) {
  const val = cleanStr(endBus).toUpperCase();
  return val === '1' || val === 'Y' || val === 'TRUE';
}

/**
 * Calculates forward geodesic bearing in degrees [0, 359] from A to B.
 */
export function calculateBearing(fromPos, toPos) {
  if (!hasValidPosition(fromPos) || !hasValidPosition(toPos)) {
    return 0;
  }
  if (fromPos.lat === toPos.lat && fromPos.lng === toPos.lng) {
    return 0;
  }

  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;

  const lat1 = toRad(fromPos.lat);
  const lat2 = toRad(toPos.lat);
  const dLon = toRad(toPos.lng - fromPos.lng);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);

  const deg = (Math.round(toDeg(Math.atan2(y, x))) + 360) % 360;
  return Number.isFinite(deg) ? deg : 0;
}

export function formatDirectionText(targetName) {
  return formatDirectionLabel(targetName);
}

/**
 * Normalizes a route search list and sorts exact matches + Seongnam/Bundang routes first.
 */
export function normalizeRouteSearchList(rawItems, keyword = '') {
  const kw = cleanStr(keyword).toLowerCase();

  const mapped = rawItems
    .filter(item => !isBlockedRoute(item))
    .map((item) => {
      const routeName = cleanStr(item.routeName);
      const { routeType, routeTypeLabel } = mapRouteType(
        item.routeTypeCd,
        item.routeTypeName,
        routeName
      );
      return {
        routeId: cleanStr(item.routeId),
        routeName,
        routeType,
        routeTypeLabel,
        routeTypeCd: cleanStr(item.routeTypeCd),
        regionName: cleanStr(item.regionName),
        companyName: cleanStr(item.companyName || item.companyNm || supportedRoutes.get(cleanStr(item.routeId))?.companyName),
        licenseRegionName: cleanStr(item.licenseRegionName || item.licenseRegion || item.licenseCity || item.licenseAuthority || item.adminName),
        districtCd: cleanStr(item.districtCd),
        startStationName: cleanStr(item.startStationName || item.stStaNm),
        endStationName: cleanStr(item.endStationName || item.edStaNm) || sanitizeDirectionText(item.routeDestName),
      };
    })
    .filter((item) => item.routeId !== '');

  if (!kw) return mapped;

  const scoreRoute = (route) => {
    const name = route.routeName.toLowerCase();
    let matchTier = 3;
    if (name === kw) matchTier = 0;
    else if (name.startsWith(kw)) matchTier = 1;
    else if (name.includes(kw)) matchTier = 2;

    const isBundangSeongnam = /성남|분당/.test(route.regionName) ? 0 : 1;
    const isGyeonggi = route.districtCd === '2' ? 0 : 1;

    return {
      matchTier,
      isBundangSeongnam,
      isGyeonggi,
      nameLen: name.length,
    };
  };

  return mapped.sort((a, b) => {
    const sa = scoreRoute(a);
    const sb = scoreRoute(b);
    if (sa.matchTier !== sb.matchTier) return sa.matchTier - sb.matchTier;
    if (sa.isBundangSeongnam !== sb.isBundangSeongnam) {
      return sa.isBundangSeongnam - sb.isBundangSeongnam;
    }
    if (sa.isGyeonggi !== sb.isGyeonggi) return sa.isGyeonggi - sb.isGyeonggi;
    if (sa.nameLen !== sb.nameLen) return sa.nameLen - sb.nameLen;
    return a.routeName.localeCompare(b.routeName, 'ko');
  });
}

/**
 * Normalizes route info item into canonical route detail header object.
 */
export function normalizeTime(value) {
  if (value === null || value === undefined) return '';
  const raw = cleanStr(value);
  if (!raw) return '';
  const digits = raw.match(/^(\d{1,4})$/);
  const colon = raw.match(/^(\d{1,2})\s*:\s*(\d{2})$/);
  if (!digits && !colon) return '';
  const text = digits ? digits[1].padStart(4, '0') : `${colon[1].padStart(2, '0')}${colon[2]}`;
  const hh = Number(text.slice(0, 2));
  const mm = Number(text.slice(2));
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 29 || mm < 0 || mm >= 60) {
    return '';
  }
  // GBIS uses midnight ('00:00', '0000', '0', '0:00') as a missing-value placeholder.
  if (hh === 0 && mm === 0) return '';
  return `${text.slice(0, 2)}:${text.slice(2)}`;
}

function firstTimeField(...values) {
  for (const value of values) {
    const time = normalizeTime(value);
    if (time) return time;
  }
  return '';
}

function parseAllocRange(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    const n = Math.trunc(value);
    return { min: n, max: n };
  }
  const raw = cleanStr(value);
  if (!raw) return null;
  const matches = raw.match(/\d+/g);
  if (!matches || matches.length === 0) return null;
  const nums = matches.map((m) => Number(m)).filter((n) => Number.isFinite(n) && n > 0);
  if (nums.length === 0) return null;
  return { min: Math.trunc(Math.min(...nums)), max: Math.trunc(Math.max(...nums)) };
}

function resolveRouteAllocs(rawInfo) {
  if (!rawInfo || typeof rawInfo !== 'object') {
    return { peekAlloc: null, nPeekAlloc: null };
  }
  const peakCandidates = [
    rawInfo.peekAlloc,
    rawInfo.peakAlloc,
    rawInfo.minAlloc,
    rawInfo.weekdayAlloc,
    rawInfo.satPeekAlloc,
    rawInfo.sunPeekAlloc,
    rawInfo.alloc,
  ];
  const nonPeakCandidates = [
    rawInfo.nPeekAlloc,
    rawInfo.nPeakAlloc,
    rawInfo.npeekAlloc,
    rawInfo.maxAlloc,
    rawInfo.weekendAlloc,
  ];

  let peakRange = null;
  for (const candidate of peakCandidates) {
    peakRange = parseAllocRange(candidate);
    if (peakRange) break;
  }

  let nonPeakRange = null;
  for (const candidate of nonPeakCandidates) {
    nonPeakRange = parseAllocRange(candidate);
    if (nonPeakRange) break;
  }

  const peekAlloc = peakRange ? peakRange.min : null;
  let nPeekAlloc = nonPeakRange ? nonPeakRange.max : null;
  if (nPeekAlloc === null && peakRange && peakRange.min !== peakRange.max) {
    nPeekAlloc = peakRange.max;
  }
  if (nPeekAlloc === null) {
    const allocRange = parseAllocRange(rawInfo.alloc);
    if (allocRange && allocRange.min !== allocRange.max) {
      nPeekAlloc = allocRange.max;
    }
  }

  return { peekAlloc, nPeekAlloc };
}

export function normalizeRouteInfo(rawInfo, fallbackRouteId = '') {
  if (!rawInfo || typeof rawInfo !== 'object' || Array.isArray(rawInfo)) return null;

  const routeId = cleanStr(rawInfo.routeId) || cleanStr(fallbackRouteId);
  if (!routeId || (cleanStr(fallbackRouteId) && routeId !== cleanStr(fallbackRouteId))) return null;

  const routeName = cleanStr(rawInfo.routeName || rawInfo.routeNm);
  const { routeType, routeTypeLabel } = mapRouteType(
    rawInfo.routeTypeCd,
    rawInfo.routeTypeName,
    routeName
  );
  const { peekAlloc, nPeekAlloc } = resolveRouteAllocs(rawInfo);
  const rawFixedTimes = Array.isArray(rawInfo.fixedTimes)
    ? rawInfo.fixedTimes
    : Array.isArray(rawInfo.departureTimes)
      ? rawInfo.departureTimes
      : rawInfo.source === 'fixed' && Array.isArray(rawInfo.upcomingTimes)
        ? rawInfo.upcomingTimes
        : null;

  const normalized = {
    routeId,
    routeName,
    routeType,
    routeTypeLabel,
    regionName: cleanStr(rawInfo.regionName),
    licenseRegionName: cleanStr(rawInfo.licenseRegionName || rawInfo.licenseRegion || rawInfo.licenseCity || rawInfo.licenseAuthority || rawInfo.adminName),
    startStationId: cleanStr(rawInfo.startStationId),
    startStationName: cleanStr(rawInfo.startStationName || rawInfo.startStationNm),
    endStationId: cleanStr(rawInfo.endStationId),
    endStationName: cleanStr(rawInfo.endStationName || rawInfo.endStationNm),
    upFirstTime: firstTimeField(rawInfo.upFirstTime, rawInfo.firstBusTime, rawInfo.firstTime, rawInfo.startBusTime),
    upLastTime: firstTimeField(rawInfo.upLastTime, rawInfo.lastBusTime, rawInfo.lastTime, rawInfo.endBusTime),
    downFirstTime: firstTimeField(rawInfo.downFirstTime),
    downLastTime: firstTimeField(rawInfo.downLastTime),
    peekAlloc,
    nPeekAlloc,
    companyName: cleanStr(rawInfo.companyName || rawInfo.companyNm),
    metadataProvider: cleanStr(rawInfo.provider) || 'GBIS',
  };
  if (rawFixedTimes && rawFixedTimes.length > 0) {
    normalized.fixedTimes = rawFixedTimes;
  }
  return normalized;
}

/**
 * Normalizes route station sequence list and computes per-stop directionText around turnYn/turnSeq.
 * Retains all stations (including non-stop virtual nodes) so coordinate enrichment stays intact;
 * callers returning user-visible station lists should filter with shouldExcludeNonStopStation.
 */
export function normalizeRouteStations(rawStations, routeInfo = null, rawInfo = null) {
  const rows = [...rawStations]
    .filter(s => !isAirportStation(s))
    .map((item, idx) => {
      const lat = toFiniteCoord(item.y);
      const lng = toFiniteCoord(item.x);
      const rawStationSeq = pickOrderFromObject(item, [
        'stationSeq',
        'staOrder',
        'order',
        'staSeq',
        'estiSeq',
      ]).order;
      const stationSeq = rawStationSeq ?? idx + 1;
      const turnYn = cleanStr(item.turnYn).toUpperCase();
      const centerYn = cleanStr(item.centerYn).toUpperCase();
      const turnSeqCandidate = toOptionalInt(item.turnSeq);

      return {
        stationId: cleanStr(item.stationId),
        stationName: cleanStr(item.stationName ?? item.stationNm),
        stationSeq,
        mobileNo: cleanStr(item.mobileNo),
        position: lat !== null && lng !== null ? { lat, lng } : null,
        regionName: cleanStr(item.regionName),
        centerYn: centerYn || 'N',
        turnYn: turnYn || 'N',
        _turnSeq: turnSeqCandidate,
        _rawStationSeq: rawStationSeq,
        _rawDirection: pickSanitized(
          [item?.directionLabel, item?.directionText, item?.routeDestName, item?.directionName],
          sanitizeDirectionText
        ),
        _rawDirectionRaw: cleanStr(item?.directionLabel || item?.directionText || item?.routeDestName || item?.directionName),
        _rawNextStationName: pickSanitized(
          [item?.nextStationName, item?.nextStationNm],
          sanitizeNextStationName
        ),
        _rawIsNonStop: item?.isNonStop === true,
      };
    });
  const hasReliableStationSequence = rows.length >= 2 &&
    rows.every((station) => station.stationId && station._rawStationSeq !== null) &&
    new Set(rows.map((station) => station._rawStationSeq)).size === rows.length;
  const sorted = rows
    .filter((s) => s.stationId !== '')
    .sort((a, b) => a.stationSeq - b.stationSeq);

  if (sorted.length === 0) return [];

  const turnStation = sorted.find((s) => s.turnYn === 'Y') || null;
  const turnSeqFromRows = sorted.find((s) => s._turnSeq !== null && s._turnSeq > 0)?._turnSeq ?? null;
  const routeTurnSeq = toOptionalInt(rawInfo?.turnSeq ?? routeInfo?.turnSeq);
  const turnSeq =
    turnStation?.stationSeq ??
    turnSeqFromRows ??
    (routeTurnSeq && routeTurnSeq > 0 ? routeTurnSeq : null);

  const rawEndName = sanitizeDirectionText(routeInfo?.endStationName);
  const rawStartName = sanitizeDirectionText(routeInfo?.startStationName);
  const visibleFallbackStops = sorted.filter(
    (s) => !isNonStopStationName(s.stationName) && !s._rawIsNonStop && !isInvalidDirectionOrStopName(s.stationName)
  );
  const sanitizedTurnName =
    turnStation && !isNonStopStationName(turnStation.stationName) && !turnStation._rawIsNonStop
      ? sanitizeDirectionText(turnStation.stationName)
      : '';
  const outboundTarget =
    (rawEndName && rawEndName !== rawStartName ? rawEndName : '') ||
    sanitizedTurnName ||
    rawEndName ||
    sanitizeDirectionText(visibleFallbackStops[visibleFallbackStops.length - 1]?.stationName) ||
    '종점';
  const inboundTarget =
    rawStartName ||
    sanitizeDirectionText(visibleFallbackStops[0]?.stationName) ||
    '기점';

  const outboundDir = formatDirectionText(outboundTarget);
  const inboundDir = formatDirectionText(inboundTarget);

  const enriched = sorted.map(
    ({ _turnSeq, _rawStationSeq, _rawDirection, _rawDirectionRaw, _rawNextStationName, _rawIsNonStop, ...station }, idx) => {
      const computedDirection =
        turnSeq !== null && station.stationSeq > turnSeq ? inboundDir : outboundDir;
      const rawNonStop = isNonStopStationName(station.stationName) || _rawIsNonStop;
      const isException = isYatap3DownboundNonStopException(
        { ...station, directionText: _rawDirectionRaw || _rawDirection },
        { stations: hasReliableStationSequence ? sorted : [], index: idx }
      );

      const next = hasReliableStationSequence
        ? sorted.slice(idx + 1).find((candidate, offset) =>
            !isNonStopStationName(candidate.stationName) &&
            !candidate._rawIsNonStop &&
            !isInvalidDirectionOrStopName(candidate.stationName) &&
            !isYatap3DownboundNonStopException(
              { ...candidate, directionText: candidate._rawDirectionRaw || candidate._rawDirection },
              { stations: sorted, index: idx + offset + 1 }
            )
          )
        : null;
      const rawNextIsNonStop = hasReliableStationSequence && _rawNextStationName && sorted.slice(idx + 1).some((candidate, offset) =>
        candidate.stationName === _rawNextStationName && (
          candidate._rawIsNonStop || isNonStopStationName(candidate.stationName) ||
          isYatap3DownboundNonStopException(
            { ...candidate, directionText: candidate._rawDirectionRaw || candidate._rawDirection },
            { stations: sorted, index: idx + offset + 1 }
          )
        ));
      const nextStationName = sanitizeNextStationName(next?.stationName);
      const directionLabel = isException
        ? YATAP3_DEFAULT_DIRECTION
        : (nextStationName ? formatDirectionLabel(nextStationName) : '');
      const finalDirection = isException ? YATAP3_DEFAULT_DIRECTION : formatDirectionLabel(_rawDirection) || computedDirection;
      const finalStationName = isException
        ? formatNonStopExceptionName(station.stationName)
        : station.stationName;

      return {
        ...station,
        stationName: finalStationName,
        directionText: finalDirection,
        nextStationName,
        directionLabel,
        isNonStop: rawNonStop || isException,
        isNonStopException: isException,
        hasReliableStationSequence,
      };
    }
  );

  const { last: lastStationSeq } = getStationSequenceBounds(enriched);
  const firstStationSeq = getOriginSequence(enriched);

  return enriched.map((station, index) => {
    const isOrigin =
      firstStationSeq !== null && station.stationSeq === firstStationSeq;
    const isTerminal = lastStationSeq !== null && station.stationSeq === lastStationSeq;

    const normalized = {
      ...station,
      directionLabel: station.isNonStopException
        ? YATAP3_DEFAULT_DIRECTION
        : representativeDirectionFromRoutes([enriched], station.stationId) ||
          (station.nextStationName ? formatDirectionLabel(station.nextStationName) : ''),
      isOrigin,
      isTerminal,
    };
    // Keep the upstream order available for conflict checks without changing
    // the public station schema or treating a fallback index as evidence.
    Object.defineProperty(normalized, 'rawStationSeq', { value: sorted[index]._rawStationSeq });
    Object.defineProperty(normalized, 'rawStationSeqUnique', {
      value: sorted[index]._rawStationSeq !== null &&
        rows.filter((row) => row._rawStationSeq === sorted[index]._rawStationSeq).length === 1,
    });

    if (!shouldExcludeNonStopStation(normalized)) {
      cacheStationMeta(normalized);
    }
    return normalized;
  });
}

// Individual visits can be trusted even when another stop has no upstream order.
// Reject both duplicate upstream orders and collisions with generated indices.
function getVerifiedSequenceEntries(stations) {
  const sequenceKnown = getStationSequenceBounds(stations).first !== null;
  return stations.map((station, index) => ({ station, index })).filter(({ station }) => {
    const seq = toStationSeq(station.stationSeq);
    if (seq === null || stations.filter((candidate) => candidate.stationSeq === seq).length !== 1) return false;
    if (Object.hasOwn(station, 'rawStationSeq')) {
      return station.rawStationSeq === seq && station.rawStationSeqUnique === true;
    }
    return sequenceKnown;
  });
}

/**
 * Normalizes GBIS polyline points ([lng, lat]) with automatic fallback to station coords.
 */
export function normalizeRoutePolyline(rawLineItems = [], stations = []) {
  const linePoints = [...rawLineItems]
    .map((item, idx) => ({
      seq: toOptionalInt(item.lineSeq) ?? idx + 1,
      lng: toFiniteCoord(item.x),
      lat: toFiniteCoord(item.y),
    }))
    .filter((pt) => pt.lng !== null && pt.lat !== null)
    .sort((a, b) => a.seq - b.seq)
    .map((pt) => [pt.lng, pt.lat]);

  if (linePoints.length >= 2) {
    return linePoints;
  }

  return stations
    .filter((s) => hasValidPosition(s.position))
    .map((s) => [s.position.lng, s.position.lat]);
}

/**
 * Fetches and caches route info + stations together for enrichment across endpoints.
 * Keeps all stations in stationsBySeq for bus position lookup, plus visibleStations excluding (미정차)/(경유).
 */
const pendingRouteBundles = new Map();
registerCacheClearHook(() => pendingRouteBundles.clear());

export async function getRouteMetadataBundle(routeId, deps = {}, candidate = null) {
  const cleanId = cleanStr(routeId);
  if (!cleanId || isBlockedRoute({ routeId: cleanId, route: candidate })) return null;
  const cached = getCachedRouteMeta(cleanId);
  if (cached) return isBlockedRoute(cached) ? null : cached;
  // Airport / other-region routes are rejected above before any GBIS call. Uncatalogued IDs are
  // fetched once so the carrier in GBIS routeInfo decides; list eligibility stays strict in
  // seongnamCarriers.evaluateSeongnamRouteEligibility (allowed only for Seongnam carriers).
  if (candidate && isBlockedRoute(candidate)) return null;
  if (pendingRouteBundles.has(cleanId)) return pendingRouteBundles.get(cleanId);
  const pending = fetchRouteMetadataBundle(cleanId, deps, candidate).finally(() => {
    if (pendingRouteBundles.get(cleanId) === pending) pendingRouteBundles.delete(cleanId);
  });
  pendingRouteBundles.set(cleanId, pending);
  return pending;
}

async function fetchRouteMetadataBundle(routeId, deps = {}, candidate) {
  const cleanId = cleanStr(routeId);
  if (!cleanId) return null;

  const cached = getCachedRouteMeta(cleanId);
  if (cached) return cached;

  const { publicFetchImpl, allowPublicFallback: allowPublicFlag, ...gbisDeps } = deps;
  const [infoResult, stationsResult] = await Promise.allSettled([
    fetchGbisOperation({
      servicePath: 'busrouteservice/v2',
      operation: 'getBusRouteInfoItemv2',
      params: { routeId: cleanId },
      listKey: 'busRouteInfoItem',
      cacheTtlMs: ROUTE_META_CACHE_TTL_MS,
      timeoutMs: 3000,
      ...gbisDeps,
    }),
    fetchGbisOperation({
      servicePath: 'busrouteservice/v2',
      operation: 'getBusRouteStationListv2',
      params: { routeId: cleanId },
      listKey: 'busRouteStationList',
      cacheTtlMs: ROUTE_META_CACHE_TTL_MS,
      timeoutMs: 3000,
      ...gbisDeps,
    }),
  ]);

  const matching = (item) => item && typeof item === 'object' &&
    (!cleanStr(item.routeId) || cleanStr(item.routeId) === cleanId);
  const infoItems = infoResult.status === 'fulfilled' ? infoResult.value.items : [];
  let rawInfo = infoItems.find((item) => cleanStr(item?.routeId) === cleanId) || infoItems.find(matching) || null;
  let rawStations = stationsResult.status === 'fulfilled' ? stationsResult.value.items.filter(matching) : [];
  let infoFailed = infoResult.status === 'rejected';
  let stationsFailed = stationsResult.status === 'rejected';
  if (isBlockedRoute(rawInfo)) return null;
  const primaryInfo = normalizeRouteInfo(rawInfo, cleanId);
  const hasTimes = Boolean(
    primaryInfo && (
      (primaryInfo.upFirstTime && primaryInfo.upLastTime) ||
      (primaryInfo.downFirstTime && primaryInfo.downLastTime)
    )
  );
  const canUsePublic = Boolean(publicFetchImpl || allowPublicFlag || !gbisDeps.fetchImpl);
  if (canUsePublic && (!hasTimes || stationsFailed || !rawStations.length)) {
    const controller = new AbortController();
    let timer;
    try {
      const publicResult = await Promise.race([
        getPublicRouteBundle(cleanId, { signal: controller.signal, fetchImpl: publicFetchImpl }),
        new Promise((resolve) => { timer = setTimeout(() => { controller.abort(); resolve(null); }, 3500); }),
      ]);
      const publicInfoItems = toArray(publicResult?.rawInfo).filter(matching);
      const publicInfo = publicInfoItems.find((item) => cleanStr(item.routeId) === cleanId) || publicInfoItems[0];
      if (isBlockedRoute(publicInfo)) return null;
      if (publicInfo) {
        const usedPublicForInfo = infoFailed || !hasTimes;
        const preservedRaw = Object.fromEntries(
          Object.entries(rawInfo || {}).filter(([key, value]) => {
            if (value == null || cleanStr(value) === '') return false;
            if (/Time$/.test(key) && !normalizeTime(value)) return false;
            if (/Alloc$/i.test(key) && !parseAllocRange(value)) return false;
            return true;
          })
        );
        rawInfo = {
          ...publicInfo,
          ...preservedRaw,
          provider: usedPublicForInfo ? 'GBIS_PUBLIC' : (cleanStr(preservedRaw.provider) || 'GBIS'),
        };
        infoFailed = false;
      }
      const publicStations = toArray(publicResult?.rawStations).filter(matching);
      if (!rawStations.length && publicStations.length) { rawStations = publicStations; stationsFailed = false; }
    } catch { /* Keep successful primary responses. */ }
    finally { clearTimeout(timer); }
  }
  const routeInfo = normalizeRouteInfo(rawInfo, cleanId);
  if (routeInfo) {
    const source = [candidate, candidate?.viaItem, candidate?.arrivalItem].find(r => r?.companyName || r?.companyNm);
    routeInfo.companyName ||= cleanStr(source?.companyName || source?.companyNm || supportedRoutes.get(cleanId)?.companyName);
    routeInfo.licenseRegionName ||= cleanStr(candidate?.licenseRegionName);
    if (isBlockedRoute(routeInfo)) return null;
  }
  const allStations = normalizeRouteStations(rawStations, routeInfo, rawInfo);
  const visibleStations = allStations.filter((s) => !shouldExcludeNonStopStation(s));
  const { last: lastStationSeq } = getStationSequenceBounds(allStations);
  const firstStationSeq = getOriginSequence(allStations);

  const stationsBySeq = new Map();
  const stationsById = new Map();
  const stationEntriesById = new Map();
  for (let i = 0; i < allStations.length; i += 1) {
    const st = allStations[i];
    const entry = { station: st, index: i };
    stationsBySeq.set(st.stationSeq, entry);
    if (!stationsById.has(st.stationId)) {
      stationsById.set(st.stationId, entry);
    }
    const entries = stationEntriesById.get(st.stationId);
    if (entries) {
      entries.push(entry);
    } else {
      stationEntriesById.set(st.stationId, [entry]);
    }
  }

  const turnStation = allStations.find((s) => s.turnYn === 'Y') || null;
  const turnSeq =
    turnStation?.stationSeq ??
    toOptionalInt(rawInfo?.turnSeq) ??
    null;

  const bundle = {
    routeInfo,
    metadataIssue: infoFailed ? 'temporary' : null,
    stationsIssue: stationsFailed ? 'temporary' : null,
    stations: allStations,
    visibleStations,
    stationsBySeq,
    stationsById,
    stationEntriesById,
    firstStationSeq,
    lastStationSeq,
    totalStations: allStations.length,
    turnSeq,
    turnStationName: cleanStr(turnStation?.stationName),
  };

  if (!infoFailed && !stationsFailed && (routeInfo || allStations.length > 0)) {
    cacheRouteMeta(cleanId, bundle);
  }

  return bundle;
}

/**
 * Computes forward bearing at matchedIndex along a sorted station array.
 */
export function computeStationBearing(stations = [], matchedIndex = -1, basePos = null) {
  if (!hasValidPosition(basePos) || matchedIndex < 0 || matchedIndex >= stations.length) {
    return 0;
  }

  for (let i = matchedIndex + 1; i < stations.length; i += 1) {
    const cand = stations[i]?.position;
    if (hasValidPosition(cand) && (cand.lat !== basePos.lat || cand.lng !== basePos.lng)) {
      return calculateBearing(basePos, cand);
    }
  }

  for (let i = matchedIndex - 1; i >= 0; i -= 1) {
    const cand = stations[i]?.position;
    if (hasValidPosition(cand) && (cand.lat !== basePos.lat || cand.lng !== basePos.lng)) {
      return calculateBearing(cand, basePos);
    }
  }

  return 0;
}

/**
 * Normalizes getBusStationAroundListv2 / getBusStationListv2 items into station DTOs,
 * filtering out (미정차), 미정차, and (경유) virtual stops except the exempted downbound
 * `야탑3 치안센터 (미정차)` (테크노파크·아파트동 방향) stop.
 */
export function normalizeStationList(rawStations = []) {
  const seen = new Set();
  const result = [];

  for (const item of rawStations) {
    if (isAirportStation(item)) continue;
    const stationId = cleanStr(item.stationId);
    const rawStationName = cleanStr(item.stationName ?? item.stationNm);
    if (!stationId || seen.has(stationId)) continue;

    const lat = toFiniteCoord(item.y ?? item.lat);
    const lng = toFiniteCoord(item.x ?? item.lng);
    if (lat === null || lng === null) continue;

    const rawDirectionText = pickSanitized(
      [item.directionLabel, item.directionText, item.routeDestName, item.directionName],
      sanitizeDirectionText
    );
    const nextStationName = pickSanitized(
      [item.nextStationName, item.nextStationNm],
      sanitizeNextStationName
    );
    const directionLabel = formatDirectionLabel(rawDirectionText) ||
      (nextStationName ? formatDirectionText(nextStationName) : '');
    const stationCandidate = {
      stationId,
      stationName: rawStationName,
      mobileNo: cleanStr(item.mobileNo),
      directionText: rawDirectionText || cleanStr(item.directionText || item.routeDestName || item.directionName),
      position: { lat, lng },
      isNonStop: isNonStopStationName(rawStationName) || item.isNonStop === true,
      isNonStopException: item.isNonStopException === true,
    };
    const isException = isYatap3DownboundNonStopException(stationCandidate);
    if (!isException && shouldExcludeNonStopStation(stationCandidate)) continue;

    seen.add(stationId);
    const normalized = {
      stationId,
      stationName: isException ? formatNonStopExceptionName(rawStationName) : rawStationName,
      mobileNo: cleanStr(item.mobileNo),
      regionName: cleanStr(item.regionName),
      position: { lat, lng },
      directionText: directionLabel,
      nextStationName,
      directionLabel: isException ? YATAP3_DEFAULT_DIRECTION : directionLabel,
    };
    if (isException) {
      normalized.isNonStop = true;
      normalized.isNonStopException = true;
      normalized.directionText = YATAP3_DEFAULT_DIRECTION;
    }
    cacheStationMeta(normalized);
    result.push(normalized);
  }

  return result;
}

/**
 * Normalizes getBusLocationListv2 items into canonical NormalizedBus[] (ARCHITECTURE.md §3.2).
 */
export function normalizeBusLocations(
  rawLocations,
  { routeId, routeBundle = null, queryTime = '', fetchedAt = toKstIsoString() }
) {
  const routeInfo = routeBundle?.routeInfo ?? null;
  const stations = routeBundle?.stations ?? [];
  const stationsBySeq = routeBundle?.stationsBySeq ?? new Map();
  const stationsById = routeBundle?.stationsById ?? new Map();
  const updatedAt = parseGbisTimestampToKstIso(queryTime, fetchedAt);

  if (isBlockedRoute({ routeId, routeInfo })) return [];
  return rawLocations.filter(item => !isBlockedRoute(item) && !isAirportStation(item) &&
    (!cleanStr(item.routeId) || cleanStr(item.routeId) === cleanStr(routeId))).map((item, idx) => {
    const resolvedRouteId = cleanStr(item.routeId) || cleanStr(routeId);
    const vehicleNo = cleanStr(item.plateNo);
    const currentStationSeq = toOptionalInt(item.stationSeq);
    const currentStationId = cleanStr(item.stationId);

    const matchedEntry =
      (currentStationSeq !== null ? stationsBySeq.get(currentStationSeq) : null) ||
      (currentStationId ? stationsById.get(currentStationId) : null) ||
      null;
    const matchedStation = matchedEntry?.station ?? null;
    const matchedIndex = matchedEntry?.index ?? -1;

    const rawLng = toFiniteCoord(item.x);
    const rawLat = toFiniteCoord(item.y);
    const basePos =
      rawLat !== null && rawLng !== null
        ? { lat: rawLat, lng: rawLng }
        : matchedStation?.position ?? { lat: null, lng: null };

    let bearing = toOptionalInt(item.bearing);
    if (bearing === null) {
      bearing = computeStationBearing(stations, matchedIndex, basePos);
    }

    const rawSpeed = toOptionalInt(item.speedKmh ?? item.speed);
    const speedKmh = rawSpeed !== null && rawSpeed > 0 ? rawSpeed : null;
    const resolvedRouteName = cleanStr(item.routeName) || routeInfo?.routeName || '';
    const hasItemRouteType =
      cleanStr(item.routeTypeCd) !== '' || cleanStr(item.routeTypeName) !== '';
    const routeType = hasItemRouteType
      ? mapRouteType(item.routeTypeCd, item.routeTypeName, resolvedRouteName).routeType
      : routeInfo?.routeType ||
        mapRouteType('', routeInfo?.routeTypeLabel, resolvedRouteName).routeType;
    const remainSeats = mapRemainSeats(item.remainSeatCnt, routeType);
    const crowding = mapCrowding(item.crowded, { routeType, remainSeats });

    return {
      busId: `GBIS-${vehicleNo || `${resolvedRouteId}-${currentStationSeq ?? idx}`}`,
      provider: 'GBIS',
      routeId: resolvedRouteId,
      routeName: resolvedRouteName,
      routeType,
      vehicleNo,
      position: {
        lat: basePos.lat ?? null,
        lng: basePos.lng ?? null,
        bearing,
        speedKmh,
      },
      currentStationSeq,
      currentStationId,
      currentStationName:
        cleanStr(item.stationName || item.stationNm) || matchedStation?.stationName || '',
      crowding,
      remainSeats,
      isLowFloor: mapIsLowFloor(item.lowPlate),
      isLastBus: mapIsLastBus(item.endBus),
      updatedAt,
    };
  });
}

/**
 * Estimates initial moving speed (km/h) along stationsBySeq from currentStationSeq to staOrder.
 * Returns integer in [5, 85] when valid, otherwise null.
 */
function estimateApproachSpeedKmh({ currentStationSeq, staOrder, rawEtaSec, stationsBySeq }) {
  if (
    !stationsBySeq ||
    currentStationSeq === null ||
    staOrder === null ||
    !Number.isFinite(rawEtaSec) ||
    rawEtaSec <= 0 ||
    currentStationSeq >= staOrder
  ) {
    return null;
  }

  let totalStraightMeters = 0;
  let prevPos = stationsBySeq.get(currentStationSeq)?.station?.position ?? null;

  for (let seq = currentStationSeq + 1; seq <= staOrder; seq += 1) {
    const nextPos = stationsBySeq.get(seq)?.station?.position ?? null;
    if (hasValidPosition(prevPos) && hasValidPosition(nextPos)) {
      totalStraightMeters += haversineDistanceMeters(prevPos, nextPos);
    }
    if (hasValidPosition(nextPos)) {
      prevPos = nextPos;
    }
  }

  if (totalStraightMeters <= 0) return null;
  const roadMeters = totalStraightMeters * 1.18;
  const kmh = (roadMeters / rawEtaSec) * 3.6;

  if (!Number.isFinite(kmh) || kmh < 5 || kmh > 85) {
    return null;
  }
  return Math.round(kmh);
}

function normalizeArrivalBusSlot(
  item,
  suffix,
  { staOrder = null, routeMeta = null, routeType = 'REGULAR', includePosition = false } = {}
) {
  const secVal = toOptionalInt(item[`predictTimeSec${suffix}`]);
  const minVal = toOptionalInt(item[`predictTime${suffix}`]);
  const stopsAway = toOptionalInt(item[`locationNo${suffix}`]);
  const vehicleNo = cleanStr(item[`plateNo${suffix}`]);

  const hasBus =
    vehicleNo !== '' ||
    (stopsAway !== null && stopsAway >= 0) ||
    (secVal !== null && secVal >= 0) ||
    (minVal !== null && minVal > 0);

  if (!hasBus) {
    return null;
  }

  let rawEtaSec = null;
  if (secVal !== null && secVal >= 0) {
    rawEtaSec = secVal;
  } else if (minVal !== null && minVal >= 0) {
    rawEtaSec = minVal * 60;
  }

  const stations = routeMeta?.stations ?? [];
  const verifiedEntries = getVerifiedSequenceEntries(stations);
  const stationsBySeq = new Map(verifiedEntries.map((entry) => [entry.station.stationSeq, entry]));
  const verifiedStations = verifiedEntries.map((entry) => entry.station);
  const validStopsAway = stopsAway !== null && stopsAway >= 0 ? stopsAway : null;
  const candidateStationSeq =
    staOrder !== null && validStopsAway !== null
      ? staOrder - validStopsAway
      : null;

  const matchedEntry =
    candidateStationSeq !== null && candidateStationSeq > 0
      ? stationsBySeq.get(candidateStationSeq) ?? null
      : null;
  const matchedStation = matchedEntry?.station ?? null;
  const currentStationSeq = matchedEntry ? candidateStationSeq : null;

  const currentStationName =
    cleanStr(item[`stationNm${suffix}`] || item[`stationName${suffix}`]) ||
    matchedStation?.stationName ||
    '';

  const remainSeats = mapRemainSeats(item[`remainSeatCnt${suffix}`], routeType);
  const crowding = mapCrowding(item[`crowded${suffix}`], { routeType, remainSeats });

  const slot = {
    rawEtaSec,
    stopsAway: validStopsAway,
    currentStationName,
    vehicleNo,
    crowding,
    remainSeats,
    isLowFloor: mapIsLowFloor(item[`lowPlate${suffix}`]),
    isLastBus: mapIsLastBus(item[`endBus${suffix}`]),
  };

  if (includePosition) {
    const pos = matchedStation?.position;
    const speedKmh = estimateApproachSpeedKmh({
      currentStationSeq,
      staOrder,
      rawEtaSec,
      stationsBySeq,
    });
    slot.currentStationSeq = currentStationSeq;
    slot.currentStationId = matchedStation?.stationId ?? '';
    slot.position = hasValidPosition(pos)
      ? {
          lat: pos.lat,
          lng: pos.lng,
          bearing: computeStationBearing(verifiedStations, verifiedStations.indexOf(matchedStation), pos),
          speedKmh,
          ...(speedKmh !== null ? { speedSource: 'ESTIMATED' } : {}),
        }
      : null;
  }

  return slot;
}

export function mapArrivalStatus(flag, firstBus, secondBus, isOrigin = false) {
  const upperFlag = cleanStr(flag).toUpperCase();
  if (upperFlag === 'WAIT') return 'WAITING_AT_GARAGE';
  if (upperFlag === 'STOP') return 'ENDED';
  if (upperFlag === 'RUN' || upperFlag === 'PASS') return 'RUNNING';
  if (firstBus !== null || secondBus !== null) return 'RUNNING';
  if (isOrigin === true) return 'WAITING_AT_GARAGE';
  return 'NO_INFO';
}

function resolveArrivalStaOrder(item, viaItem, routeMeta, resolvedStationId, stationSeqHint) {
  const stations = routeMeta?.stations ?? [];
  const bounds = getStationSequenceBounds(stations);
  const sequenceKnown = bounds.first !== null;
  const { hasOrder: hasItemOrder, order: itemOrder } = pickOrderFromObject(item);
  const { hasOrder: hasViaOrder, order: viaOrder } = pickOrderFromObject(viaItem);
  if ((hasItemOrder && itemOrder === null) || (hasViaOrder && viaOrder === null)) return null;
  const hasHint = cleanStr(stationSeqHint) !== '';
  const hint = toStationSeq(stationSeqHint);
  if (hasHint && hint === null) return null;
  const visits = getVerifiedSequenceEntries(stations).filter(({ station }) => station.stationId === resolvedStationId);
  // GBIS staOrder and route stationSeq can use different numbering systems.
  // Only a unique route visit allows us to reconcile conflicting orders safely.
  if (!hasHint && visits.length === 1 &&
      (itemOrder !== visits[0].station.stationSeq || (viaOrder !== null && viaOrder !== visits[0].station.stationSeq))) {
    return visits[0].station.stationSeq;
  }
  if (itemOrder !== null && viaOrder !== null && itemOrder !== viaOrder) return null;
  const explicitOrder = itemOrder ?? viaOrder;
  if (hasHint && explicitOrder !== null && explicitOrder !== hint && visits.length !== 1) return null;
  const requestedOrder = hint ?? explicitOrder;
  if (requestedOrder !== null) {
    if (stations.length === 0) return hasHint ? null : requestedOrder;
    const matches = getVerifiedSequenceEntries(stations).filter(({ station }) =>
      station.stationId === resolvedStationId && station.stationSeq === requestedOrder
    );
    return matches.length === 1 ? requestedOrder : null;
  }

  if (!sequenceKnown) return null;
  const matches = stations.filter((station) => station.stationId === resolvedStationId);
  return matches.length === 1 ? matches[0].stationSeq : null;
}

/**
 * Normalizes getBusArrivalListv2 items (or merged arrival+viaRoute records)
 * into canonical NormalizedArrival[] (ARCHITECTURE.md §3.3), including timetable schedule metadata.
 */
export function normalizeArrivals(
  rawArrivals,
  {
    stationId,
    stationNameHint = '',
    mobileNoHint = '',
    stationSeqHint = null,
    routeBundle = null,
    routeBundlesById = null,
    fetchedAt = toKstIsoString(),
  }
) {
  const cachedStation = getCachedStationMeta(stationId);

  const arrivals = rawArrivals.map((entry) => {
    const item = entry && entry.arrivalItem !== undefined ? entry.arrivalItem || {} : entry || {};
    const viaItem = entry && entry.viaItem !== undefined ? entry.viaItem : null;

    const resolvedStationId =
      cleanStr(item.stationId) || cleanStr(viaItem?.stationId) || cleanStr(stationId);
    const resolvedRouteId = cleanStr(item.routeId) || cleanStr(viaItem?.routeId);

    const routeMeta =
      (routeBundle && (!routeBundle.routeInfo?.routeId || routeBundle.routeInfo.routeId === resolvedRouteId)
        ? routeBundle
        : null) ||
      routeBundlesById?.get(resolvedRouteId) ||
      getCachedRouteMeta(resolvedRouteId);

    if (isAirportStation(item) || isAirportStation(viaItem) || isBlockedRoute({ ...entry, routeInfo: routeMeta?.routeInfo })) return null;
    const allStations = routeMeta?.stations ?? [];
    const staOrder = resolveArrivalStaOrder(
      item, viaItem, routeMeta, resolvedStationId, stationSeqHint
    );
    const matchesById = allStations.filter((station) => station.stationId === resolvedStationId);
    const matchesByOrder = staOrder === null ? [] : matchesById.filter(
      (station) => station.stationSeq === staOrder
    );
    const matchedStationFromRoute = matchesByOrder.length === 1
      ? matchesByOrder[0]
      : staOrder === null && matchesById.length === 1 ? matchesById[0] : null;

    const itemCachedStation = getCachedStationMeta(resolvedStationId) || cachedStation;

    const rawStationName =
      cleanStr(item.stationName || item.stationNm) ||
      cleanStr(stationNameHint) ||
      matchedStationFromRoute?.stationName ||
      itemCachedStation?.stationName ||
      (resolvedStationId === YATAP3_DOWNBOUND_ID ? '야탑3치안센터' : '');

    const mobileNo =
      cleanStr(item.mobileNo) ||
      cleanStr(mobileNoHint) ||
      matchedStationFromRoute?.mobileNo ||
      itemCachedStation?.mobileNo ||
      '';

    const routeName =
      cleanStr(item.routeName) ||
      cleanStr(viaItem?.routeName) ||
      routeMeta?.routeInfo?.routeName ||
      '';

    const rawTypeCd = cleanStr(item.routeTypeCd) || cleanStr(viaItem?.routeTypeCd);
    const rawTypeName = cleanStr(item.routeTypeName) || cleanStr(viaItem?.routeTypeName);
    const hasItemRouteType = rawTypeCd !== '' || rawTypeName !== '';
    const routeType = hasItemRouteType
      ? mapRouteType(rawTypeCd, rawTypeName, routeName).routeType
      : routeMeta?.routeInfo?.routeType ||
        mapRouteType('', routeMeta?.routeInfo?.routeTypeLabel, routeName).routeType;

    const directionText =
      formatDirectionText(item.routeDestName) ||
      formatDirectionText(viaItem?.routeDestName) ||
      formatDirectionLabel(matchedStationFromRoute?.directionText) ||
      formatDirectionText(routeMeta?.routeInfo?.endStationName) ||
      '';

    const stationCandidate = {
      stationId: resolvedStationId,
      stationName: matchedStationFromRoute?.stationName || rawStationName,
      mobileNo,
      directionText: matchedStationFromRoute?.isNonStopException
        ? matchedStationFromRoute.directionText
        : cleanStr(item.directionText || viaItem?.directionText),
      isNonStop: matchedStationFromRoute?.isNonStop === true ||
        isNonStopStationName(rawStationName) || item.isNonStop === true,
    };
    const isNonStopExceptionStation = isYatap3DownboundNonStopException(stationCandidate);
    if (!isNonStopExceptionStation && shouldExcludeNonStopStation(stationCandidate)) return null;
    const stationName = isNonStopExceptionStation
      ? formatNonStopExceptionName(rawStationName)
      : rawStationName;

    const firstBus = normalizeArrivalBusSlot(item, '1', {
      staOrder,
      routeMeta,
      routeType,
      includePosition: true,
    });
    let secondBus = normalizeArrivalBusSlot(item, '2', {
      staOrder,
      routeMeta,
      routeType,
      includePosition: false,
    });
    if ((!Number.isFinite(firstBus?.rawEtaSec) || firstBus.rawEtaSec < 0) &&
        Number.isFinite(secondBus?.rawEtaSec) && secondBus.rawEtaSec >= 0) {
      secondBus = normalizeArrivalBusSlot(item, '2', {
        staOrder, routeMeta, routeType, includePosition: true,
      });
    }

    const routeInfo = routeMeta?.routeInfo ?? null;
    const visibleStations =
      routeMeta?.visibleStations ??
      allStations.filter((s) => !shouldExcludeNonStopStation(s));
    const { last: lastStationSeq } = getStationSequenceBounds(allStations);
    const firstStationSeq = getOriginSequence(allStations);
    const totalStations =
      routeMeta?.totalStations ?? (allStations.length > 0 ? allStations.length : null);

    const turnSeq =
      toOptionalInt(item.turnSeq) ??
      toOptionalInt(viaItem?.turnSeq) ??
      routeMeta?.turnSeq ??
      null;
    const isInbound = Boolean(turnSeq !== null && staOrder !== null && staOrder > turnSeq);

    const isOrigin = Boolean(matchedStationFromRoute && staOrder !== null &&
      firstStationSeq !== null && staOrder === firstStationSeq);
    const isTerminal = Boolean(matchedStationFromRoute && staOrder !== null &&
      lastStationSeq !== null && staOrder === lastStationSeq);

    const confirmedOrigin = allStations.find((station) => station.stationSeq === firstStationSeq);
    const originStationName = isInbound
      ? sanitizeNextStationName(routeInfo?.endStationName) ||
        sanitizeNextStationName(routeMeta?.turnStationName) ||
        sanitizeNextStationName(routeInfo?.startStationName) ||
        cleanStr(visibleStations[0]?.stationName) ||
        cleanStr(allStations[0]?.stationName)
      : sanitizeNextStationName(confirmedOrigin?.stationName) ||
        sanitizeNextStationName(routeInfo?.startStationName) ||
        cleanStr(visibleStations[0]?.stationName) ||
        cleanStr(allStations[0]?.stationName);

    const upFirstTime = normalizeTime(routeInfo?.upFirstTime);
    const upLastTime = normalizeTime(routeInfo?.upLastTime);
    const downFirstTime = normalizeTime(routeInfo?.downFirstTime);
    const downLastTime = normalizeTime(routeInfo?.downLastTime);
    const itemFirstTime = firstTimeField(item.firstTime, item.firstBusTime, viaItem?.firstTime);
    const itemLastTime = firstTimeField(item.lastTime, item.lastBusTime, viaItem?.lastTime);

    let firstTime = isInbound ? downFirstTime || upFirstTime : upFirstTime || downFirstTime;
    let lastTime = isInbound ? downLastTime || upLastTime : upLastTime || downLastTime;
    const directionFallback = isInbound
      ? Boolean((!downFirstTime && upFirstTime) || (!downLastTime && upLastTime))
      : Boolean((!upFirstTime && downFirstTime) || (!upLastTime && downLastTime));

    let usedItemFallbackTimes = false;
    if (!firstTime && itemFirstTime) {
      firstTime = itemFirstTime;
      usedItemFallbackTimes = true;
    }
    if (!lastTime && itemLastTime) {
      lastTime = itemLastTime;
      usedItemFallbackTimes = true;
    }

    const { peekAlloc, nPeekAlloc } = resolveRouteAllocs(routeInfo);
    const metadataProvider =
      cleanStr(routeInfo?.metadataProvider) ||
      (usedItemFallbackTimes ? cleanStr(item.provider) || cleanStr(viaItem?.provider) : '') ||
      null;

    const rawFixedTimes = Array.isArray(routeInfo?.fixedTimes)
      ? routeInfo.fixedTimes
      : Array.isArray(routeInfo?.departureTimes)
        ? routeInfo.departureTimes
        : routeInfo?.source === 'fixed' && Array.isArray(routeInfo?.upcomingTimes)
          ? routeInfo.upcomingTimes
          : null;
    const hasFixedTimes = Boolean(rawFixedTimes && rawFixedTimes.length > 0);

    const schedule = {
      upFirstTime,
      upLastTime,
      downFirstTime,
      downLastTime,
      firstTime,
      lastTime,
      peekAlloc,
      nPeekAlloc,
      staOrder,
      turnSeq,
      firstStationSeq,
      lastStationSeq,
      totalStations,
      isOrigin,
      isTerminal,
      isOriginStop: isOrigin,
      isTerminalStop: isTerminal,
      isOriginSection: false,
      originStationName,
      metadataProvider,
      directionFallback,
      status: 'unavailable_upstream',
      issue: null,
      source: hasFixedTimes ? 'fixed' : null,
      upcomingTimes: hasFixedTimes ? rawFixedTimes : [],
    };
    const arrivalStatus = mapArrivalStatus(item.flag, firstBus, secondBus, isOrigin);
    const estimate = estimateTimetableDispatch({ schedule, status: arrivalStatus, nowIso: fetchedAt });
    const hasTimetableData = Boolean(
      (estimate.source === 'fixed' && estimate.upcomingTimes?.length) ||
      firstTime ||
      lastTime ||
      peekAlloc !== null ||
      nPeekAlloc !== null
    );

    if (hasTimetableData) {
      schedule.status = 'available';
      schedule.issue = null;
      schedule.upcomingTimes = Array.isArray(estimate.upcomingTimes)
        ? estimate.upcomingTimes.slice(0, 5)
        : [];
      if (estimate.source === 'fixed') {
        schedule.source = 'fixed';
      } else if (metadataProvider === 'GBIS_PUBLIC') {
        schedule.source = 'official_fallback';
      } else {
        schedule.source = 'interval_estimated';
      }
    } else {
      const isTemporaryFailure = !routeMeta || routeMeta.metadataIssue === 'temporary';
      schedule.status = isTemporaryFailure ? 'quota_or_fetch_failed' : 'unavailable_upstream';
      schedule.issue = isTemporaryFailure ? 'temporary' : 'missing';
      schedule.source = null;
      schedule.upcomingTimes = [];
    }

    const hasRouteStations = allStations.length > 0;
    const itemNextStationName = sanitizeNextStationName(
      cleanStr(item.nextStationNm) || cleanStr(item.nextStationName)
    );
    const nextStationName = hasRouteStations
      ? (staOrder !== null ? sanitizeNextStationName(matchedStationFromRoute?.nextStationName) : '')
      : itemNextStationName;
    const directionLabel = isNonStopExceptionStation
      ? YATAP3_DEFAULT_DIRECTION
      : hasRouteStations
        ? (staOrder !== null
            ? matchedStationFromRoute?.directionLabel ||
              (nextStationName ? formatDirectionLabel(nextStationName) : '')
            : '')
        : (itemNextStationName ? formatDirectionLabel(itemNextStationName) : '');
    const normalized = {
      arrivalId: `GBIS-${resolvedStationId}-${resolvedRouteId}`,
      provider: 'GBIS',
      stationId: resolvedStationId,
      stationName,
      mobileNo,
      routeId: resolvedRouteId,
      routeName,
      routeType,
      directionText: isNonStopExceptionStation ? YATAP3_DEFAULT_DIRECTION : directionText,
      nextStationName,
      directionLabel,
      isNonStop: stationCandidate.isNonStop || isNonStopExceptionStation,
      isNonStopException: isNonStopExceptionStation,
      staOrder,
      isOrigin,
      isTerminal,
      status: arrivalStatus,
      firstBus,
      secondBus,
      schedule,
      fetchedAt,
    };

    if (isAirportStation(normalized) || isBlockedRoute(normalized)) return null;
    const companyName = cleanStr(routeInfo?.companyName || viaItem?.companyName || item?.companyName || supportedRoutes.get(resolvedRouteId)?.companyName);
    if (routeInfo?.licenseRegionName) normalized.licenseRegionName = routeInfo.licenseRegionName;
    if (companyName) {
      normalized.companyName = companyName;
    }

    return normalized;
  }).filter(Boolean);

  const counts = new Map();
  for (const arrival of arrivals) {
    counts.set(arrival.arrivalId, (counts.get(arrival.arrivalId) || 0) + 1);
  }
  const occurrences = new Map();
  return arrivals.map((arrival) => {
    if (counts.get(arrival.arrivalId) === 1) return arrival;
    const visit = arrival.staOrder === null ? 'unknown' : String(arrival.staOrder);
    const key = `${arrival.arrivalId}-${visit}`;
    const occurrence = (occurrences.get(key) || 0) + 1;
    occurrences.set(key, occurrence);
    return { ...arrival, arrivalId: `${key}-${occurrence}` };
  });
}
