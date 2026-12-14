import {
  ROUTE_META_CACHE_TTL_MS,
  cacheRouteMeta,
  cacheStationMeta,
  fetchGbisOperation,
  getCachedRouteMeta,
  getCachedStationMeta,
  parseGbisTimestampToKstIso,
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
  /\(\s*미정차\s*\)|\[\s*미정차\s*\]|미정차|\(\s*경유\s*\)|\[\s*경유\s*\]|미정차정류소|가상정류소/i;

export function isNonStopStationName(name) {
  return NON_STOP_STATION_PATTERN.test(cleanStr(name));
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
  const clean = cleanStr(targetName);
  if (!clean) return '';
  return clean.endsWith('방면') ? clean : `${clean} 방면`;
}

/**
 * Normalizes a route search list and sorts exact matches + Seongnam/Bundang routes first.
 */
export function normalizeRouteSearchList(rawItems, keyword = '') {
  const kw = cleanStr(keyword).toLowerCase();

  const mapped = rawItems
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
        districtCd: cleanStr(item.districtCd),
        startStationName: cleanStr(item.startStationName || item.stStaNm),
        endStationName: cleanStr(item.endStationName || item.edStaNm || item.routeDestName),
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
export function normalizeRouteInfo(rawInfo, fallbackRouteId = '') {
  if (!rawInfo || typeof rawInfo !== 'object') return null;

  const routeId = cleanStr(rawInfo.routeId) || cleanStr(fallbackRouteId);
  if (!routeId) return null;

  const routeName = cleanStr(rawInfo.routeName);
  const { routeType, routeTypeLabel } = mapRouteType(
    rawInfo.routeTypeCd,
    rawInfo.routeTypeName,
    routeName
  );

  return {
    routeId,
    routeName,
    routeType,
    routeTypeLabel,
    regionName: cleanStr(rawInfo.regionName),
    startStationId: cleanStr(rawInfo.startStationId),
    startStationName: cleanStr(rawInfo.startStationName),
    endStationId: cleanStr(rawInfo.endStationId),
    endStationName: cleanStr(rawInfo.endStationName),
    upFirstTime: cleanStr(rawInfo.upFirstTime),
    upLastTime: cleanStr(rawInfo.upLastTime),
    downFirstTime: cleanStr(rawInfo.downFirstTime),
    downLastTime: cleanStr(rawInfo.downLastTime),
    peekAlloc: toOptionalInt(rawInfo.peekAlloc),
    nPeekAlloc: toOptionalInt(rawInfo.nPeekAlloc),
    companyName: cleanStr(rawInfo.companyName),
  };
}

/**
 * Normalizes route station sequence list and computes per-stop directionText around turnYn/turnSeq.
 * Retains all stations (including non-stop virtual nodes) so coordinate enrichment stays intact;
 * callers returning user-visible station lists should filter with isNonStopStationName.
 */
export function normalizeRouteStations(rawStations, routeInfo = null, rawInfo = null) {
  const sorted = [...rawStations]
    .map((item, idx) => {
      const lat = toFiniteCoord(item.y);
      const lng = toFiniteCoord(item.x);
      const stationSeq = toOptionalInt(item.stationSeq) ?? idx + 1;
      const turnYn = cleanStr(item.turnYn).toUpperCase();
      const centerYn = cleanStr(item.centerYn).toUpperCase();
      const turnSeqCandidate = toOptionalInt(item.turnSeq);

      return {
        stationId: cleanStr(item.stationId),
        stationName: cleanStr(item.stationName),
        stationSeq,
        mobileNo: cleanStr(item.mobileNo),
        position: lat !== null && lng !== null ? { lat, lng } : null,
        regionName: cleanStr(item.regionName),
        centerYn: centerYn || 'N',
        turnYn: turnYn || 'N',
        _turnSeq: turnSeqCandidate,
      };
    })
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

  const rawEndName = cleanStr(routeInfo?.endStationName);
  const rawStartName = cleanStr(routeInfo?.startStationName);
  const outboundTarget =
    (rawEndName && rawEndName !== rawStartName ? rawEndName : '') ||
    cleanStr(turnStation?.stationName) ||
    rawEndName ||
    cleanStr(sorted[sorted.length - 1]?.stationName) ||
    '종점';
  const inboundTarget =
    rawStartName ||
    cleanStr(sorted[0]?.stationName) ||
    '기점';

  const outboundDir = formatDirectionText(outboundTarget);
  const inboundDir = formatDirectionText(inboundTarget);

  return sorted.map(({ _turnSeq, ...station }) => {
    const directionText =
      turnSeq !== null && station.stationSeq > turnSeq ? inboundDir : outboundDir;

    const normalized = {
      ...station,
      directionText,
    };

    if (!isNonStopStationName(normalized.stationName)) {
      cacheStationMeta(normalized);
    }
    return normalized;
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
export async function getRouteMetadataBundle(routeId, deps = {}) {
  const cleanId = cleanStr(routeId);
  if (!cleanId) return null;

  const cached = getCachedRouteMeta(cleanId);
  if (cached) return cached;

  const [infoRes, stationsRes] = await Promise.all([
    fetchGbisOperation({
      servicePath: 'busrouteservice/v2',
      operation: 'getBusRouteInfoItemv2',
      params: { routeId: cleanId },
      listKey: 'busRouteInfoItem',
      cacheTtlMs: ROUTE_META_CACHE_TTL_MS,
      ...deps,
    }),
    fetchGbisOperation({
      servicePath: 'busrouteservice/v2',
      operation: 'getBusRouteStationListv2',
      params: { routeId: cleanId },
      listKey: 'busRouteStationList',
      cacheTtlMs: ROUTE_META_CACHE_TTL_MS,
      ...deps,
    }),
  ]);

  const rawInfo = infoRes.items[0];
  const routeInfo = normalizeRouteInfo(rawInfo, cleanId);
  const allStations = normalizeRouteStations(stationsRes.items, routeInfo, rawInfo);
  const visibleStations = allStations.filter((s) => !isNonStopStationName(s.stationName));

  const stationsBySeq = new Map();
  const stationsById = new Map();
  for (let i = 0; i < allStations.length; i += 1) {
    const st = allStations[i];
    stationsBySeq.set(st.stationSeq, { station: st, index: i });
    if (!stationsById.has(st.stationId)) {
      stationsById.set(st.stationId, { station: st, index: i });
    }
  }

  const turnStation = allStations.find((s) => s.turnYn === 'Y') || null;
  const turnSeq =
    turnStation?.stationSeq ??
    toOptionalInt(rawInfo?.turnSeq) ??
    null;

  const bundle = {
    routeInfo,
    stations: allStations,
    visibleStations,
    stationsBySeq,
    stationsById,
    turnSeq,
    turnStationName: cleanStr(turnStation?.stationName),
  };

  if (routeInfo || allStations.length > 0) {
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
 * filtering out (미정차), 미정차, and (경유) virtual stops.
 */
export function normalizeStationList(rawStations = []) {
  const seen = new Set();
  const result = [];

  for (const item of rawStations) {
    const stationId = cleanStr(item.stationId);
    const stationName = cleanStr(item.stationName);
    if (!stationId || seen.has(stationId) || isNonStopStationName(stationName)) continue;

    const lat = toFiniteCoord(item.y);
    const lng = toFiniteCoord(item.x);
    if (lat === null || lng === null) continue;

    seen.add(stationId);
    const normalized = {
      stationId,
      stationName,
      mobileNo: cleanStr(item.mobileNo),
      regionName: cleanStr(item.regionName),
      position: { lat, lng },
    };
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

  return rawLocations.map((item, idx) => {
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
    (secVal !== null && secVal > 0) ||
    (minVal !== null && minVal > 0);

  if (!hasBus) {
    return null;
  }

  let rawEtaSec = null;
  if (secVal !== null && secVal > 0) {
    rawEtaSec = secVal;
  } else if (minVal !== null && minVal >= 0) {
    rawEtaSec = minVal * 60;
  }

  const stationsBySeq = routeMeta?.stationsBySeq ?? null;
  const stations = routeMeta?.stations ?? [];
  const validStopsAway = stopsAway !== null && stopsAway >= 0 ? stopsAway : null;
  const currentStationSeq =
    staOrder !== null && validStopsAway !== null
      ? Math.max(1, staOrder - validStopsAway)
      : null;

  const matchedEntry =
    currentStationSeq !== null && stationsBySeq
      ? stationsBySeq.get(currentStationSeq) ?? null
      : null;
  const matchedStation = matchedEntry?.station ?? null;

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
    slot.currentStationSeq = currentStationSeq;
    slot.currentStationId = matchedStation?.stationId ?? '';
    slot.position = hasValidPosition(pos)
      ? {
          lat: pos.lat,
          lng: pos.lng,
          bearing: computeStationBearing(stations, matchedEntry.index, pos),
          speedKmh: estimateApproachSpeedKmh({
            currentStationSeq,
            staOrder,
            rawEtaSec,
            stationsBySeq,
          }),
        }
      : null;
  }

  return slot;
}

function mapArrivalStatus(flag, firstBus, secondBus, isOriginStop = false) {
  const upperFlag = cleanStr(flag).toUpperCase();
  if (upperFlag === 'WAIT') return 'WAITING_AT_GARAGE';
  if (upperFlag === 'STOP') return 'ENDED';
  if (upperFlag === 'RUN' || upperFlag === 'PASS') return 'RUNNING';
  if (firstBus !== null || secondBus !== null) return 'RUNNING';
  if (isOriginStop) return 'WAITING_AT_GARAGE';
  return 'NO_INFO';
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
    routeBundle = null,
    routeBundlesById = null,
    fetchedAt = toKstIsoString(),
  }
) {
  const cachedStation = getCachedStationMeta(stationId);

  return rawArrivals.map((entry) => {
    const item = entry && entry.arrivalItem !== undefined ? entry.arrivalItem || {} : entry || {};
    const viaItem = entry && entry.viaItem !== undefined ? entry.viaItem : null;

    const resolvedStationId =
      cleanStr(item.stationId) || cleanStr(viaItem?.stationId) || cleanStr(stationId);
    const resolvedRouteId = cleanStr(item.routeId) || cleanStr(viaItem?.routeId);

    const routeMeta =
      (routeBundle && (!routeBundle.routeInfo || routeBundle.routeInfo.routeId === resolvedRouteId)
        ? routeBundle
        : null) ||
      routeBundlesById?.get(resolvedRouteId) ||
      getCachedRouteMeta(resolvedRouteId);

    const matchedById = routeMeta?.stationsById?.get(resolvedStationId)?.station ?? null;
    const staOrder =
      toOptionalInt(item.staOrder ?? viaItem?.staOrder) ??
      matchedById?.stationSeq ??
      null;
    const matchedStationFromRoute =
      (staOrder !== null ? routeMeta?.stationsBySeq?.get(staOrder)?.station : null) ||
      matchedById ||
      null;

    const itemCachedStation = getCachedStationMeta(resolvedStationId) || cachedStation;

    const stationName =
      cleanStr(item.stationName || item.stationNm) ||
      cleanStr(stationNameHint) ||
      matchedStationFromRoute?.stationName ||
      itemCachedStation?.stationName ||
      '';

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
      formatDirectionText(item.routeDestName || viaItem?.routeDestName) ||
      matchedStationFromRoute?.directionText ||
      formatDirectionText(routeMeta?.routeInfo?.endStationName) ||
      '';

    const firstBus = normalizeArrivalBusSlot(item, '1', {
      staOrder,
      routeMeta,
      routeType,
      includePosition: true,
    });
    const secondBus = normalizeArrivalBusSlot(item, '2', {
      staOrder,
      routeMeta,
      routeType,
      includePosition: false,
    });

    const routeInfo = routeMeta?.routeInfo ?? null;
    const turnSeq =
      toOptionalInt(item.turnSeq ?? viaItem?.turnSeq) ??
      routeMeta?.turnSeq ??
      null;
    const isInbound = Boolean(turnSeq !== null && staOrder !== null && staOrder > turnSeq);
    const isOriginStop = Boolean(
      staOrder !== null && (staOrder === 1 || (turnSeq !== null && staOrder === turnSeq + 1))
    );
    const isOriginSection = Boolean(
      staOrder !== null &&
        (staOrder <= 3 || (turnSeq !== null && staOrder > turnSeq && staOrder <= turnSeq + 2))
    );
    const originStationName = isInbound
      ? cleanStr(routeInfo?.endStationName) ||
        cleanStr(routeMeta?.turnStationName) ||
        cleanStr(routeInfo?.startStationName) ||
        cleanStr(routeMeta?.visibleStations?.[0]?.stationName) ||
        cleanStr(routeMeta?.stations?.[0]?.stationName)
      : cleanStr(routeInfo?.startStationName) ||
        cleanStr(routeMeta?.visibleStations?.[0]?.stationName) ||
        cleanStr(routeMeta?.stations?.[0]?.stationName);

    const upFirstTime = cleanStr(routeInfo?.upFirstTime);
    const upLastTime = cleanStr(routeInfo?.upLastTime);
    const downFirstTime = cleanStr(routeInfo?.downFirstTime);
    const downLastTime = cleanStr(routeInfo?.downLastTime);
    const firstTime = isInbound ? downFirstTime || upFirstTime : upFirstTime || downFirstTime;
    const lastTime = isInbound ? downLastTime || upLastTime : upLastTime || downLastTime;

    const schedule = {
      upFirstTime,
      upLastTime,
      downFirstTime,
      downLastTime,
      firstTime,
      lastTime,
      peekAlloc: routeInfo?.peekAlloc ?? null,
      nPeekAlloc: routeInfo?.nPeekAlloc ?? null,
      staOrder,
      turnSeq,
      isOriginStop,
      isOriginSection,
      originStationName,
    };

    const normalized = {
      arrivalId: `GBIS-${resolvedStationId}-${resolvedRouteId}`,
      provider: 'GBIS',
      stationId: resolvedStationId,
      stationName,
      mobileNo,
      routeId: resolvedRouteId,
      routeName,
      routeType,
      directionText,
      status: mapArrivalStatus(item.flag, firstBus, secondBus, isOriginStop),
      firstBus,
      secondBus,
      schedule,
      fetchedAt,
    };

    const companyName = cleanStr(routeInfo?.companyName);
    if (companyName) {
      normalized.companyName = companyName;
    }

    return normalized;
  });
}
