/**
 * Pure JS Bundang/Seongnam transit graph, fare calculator, Seongnam taxi comparison,
 * and DIRECT / 1-TRANSFER route planner (safe for both Node.js Netlify Functions and browser).
 */

import { evaluateTransferOption } from '../../../src/engine/transfer.js';
import { MOCK_SEONGNAM_STATIONS, getKstIsoString } from '../../../src/services/mockBundangData.js';

export const BUS_FARES_KRW = Object.freeze({
  VILLAGE: { adult: 1350, youth: 950 },
  REGULAR: { adult: 1450, youth: 1010 },
  WIDE: { adult: 2800, youth: 1960 },
  EXPRESS: { adult: 2800, youth: 1960 },
  AIRPORT: { adult: 12000, youth: 8500 },
  NIGHT: { adult: 1450, youth: 1010 },
  OTHER: { adult: 1450, youth: 1010 },
});

const EXTRA_GRAPH_STATIONS = [
  { stationId: '120000105', stationName: '사당역(남태령방면)', mobileNo: '22-105', regionName: '서울시', position: { lat: 37.4765, lng: 126.9816 } },
  { stationId: '121000001', stationName: '양재역.서초문화예술회관', mobileNo: '22-001', regionName: '서울시', position: { lat: 37.4841, lng: 127.0346 } },
  { stationId: '121000002', stationName: '강남역.강남역사거리', mobileNo: '22-002', regionName: '서울시', position: { lat: 37.4979, lng: 127.0276 } },
];

const ALL_BASE_STATIONS = [...MOCK_SEONGNAM_STATIONS, ...EXTRA_GRAPH_STATIONS]
  .filter((s) => s && s.stationId && s.position && !s.isNonStop && !s.isNonStopException)
  .map((s) => ({
    stationId: String(s.stationId),
    stationName: String(s.stationName),
    mobileNo: String(s.mobileNo || ''),
    regionName: String(s.regionName || '성남시'),
    position: { lat: Number(s.position.lat), lng: Number(s.position.lng) },
  }));

const BASE_STATION_MAP = new Map(ALL_BASE_STATIONS.map((s) => [s.stationId, s]));

// Canonical route corridors covering 380, 33, 55-1, 1500-2, 9401, 602-1, 8, 50, 350, 5300
const CORE_CORRIDORS = [
  {
    routeId: '204000079',
    routeName: '380',
    routeType: 'REGULAR',
    intervalSec: 540,
    bidirectional: true,
    stationIds: [
      '206000401', // 도촌동9단지
      '206000310', // 성남시청
      '206000112', // 야탑역.종합버스터미널
      '206000148', // 매화마을1단지
      '206000153', // 이매촌한신.서현역입구
      '206000154', // 서현중학교
      '206000155', // 서현역.AK플라자
      '206000161', // 수내역.롯데백화점
      '206000172', // 정자역
      '206000215', // 백현마을4단지
      '206000224', // 판교역남편
      '206000225', // 판교역북편
    ],
  },
  {
    routeId: '204000033',
    routeName: '33',
    routeType: 'REGULAR',
    intervalSec: 600,
    bidirectional: true,
    stationIds: [
      '206000511', // 판교원마을9단지
      '206000224', // 판교역남편
      '206000155', // 서현역.AK플라자
      '206000112', // 야탑역.종합버스터미널
      '206000601', // 모란역
    ],
  },
  {
    routeId: '204000055',
    routeName: '55-1',
    routeType: 'REGULAR',
    intervalSec: 720,
    bidirectional: true,
    stationIds: [
      '206000153', // 이매촌한신.서현역입구
      '206000155', // 서현역.AK플라자
      '206000161', // 수내역.롯데백화점
      '206000172', // 정자역
      '206000188', // 미금역.청솔마을
      '206000196', // 오리역
    ],
  },
  {
    routeId: '204000602',
    routeName: '602-1',
    routeType: 'VILLAGE',
    intervalSec: 480,
    bidirectional: true,
    stationIds: [
      '206000166', // 효자촌
      '206000155', // 서현역.AK플라자
      '206000162', // 분당구청.서현역
      '206000161', // 수내역.롯데백화점
      '206000168', // 수내동.푸른마을
    ],
  },
  {
    routeId: '204000152',
    routeName: '1500-2',
    routeType: 'WIDE',
    intervalSec: 600,
    bidirectional: true,
    stationIds: [
      '206000172', // 정자역
      '206000161', // 수내역.롯데백화점
      '206000155', // 서현역.AK플라자
      '206000225', // 판교역북편
      '120000105', // 사당역(남태령방면)
    ],
  },
  {
    routeId: '204009401',
    routeName: '9401',
    routeType: 'WIDE',
    intervalSec: 480,
    bidirectional: true,
    stationIds: [
      '206000203', // 구미동.무지개마을
      '206000196', // 오리역
      '206000188', // 미금역.청솔마을
      '206000172', // 정자역
      '206000161', // 수내역.롯데백화점
      '206000155', // 서현역.AK플라자
      '206000153', // 이매촌한신.서현역입구
      '206000112', // 야탑역.종합버스터미널
      '206000225', // 판교역북편
      '121000001', // 양재역
      '121000002', // 강남역
    ],
  },
  {
    routeId: '204000050',
    routeName: '50',
    routeType: 'REGULAR',
    intervalSec: 600,
    bidirectional: true,
    stationIds: [
      '206000196', // 오리역
      '206000188', // 미금역.청솔마을
      '206000176', // 정자동.느티마을
      '206000172', // 정자역
      '206000161', // 수내역.롯데백화점
      '206000155', // 서현역.AK플라자
      '206000149', // 이매역
      '206000112', // 야탑역.종합버스터미널
      '206000601', // 모란역
      '206000614', // 태평역
      '206000631', // 가천대역
    ],
  },
  {
    routeId: '204000350',
    routeName: '350',
    routeType: 'REGULAR',
    intervalSec: 720,
    bidirectional: true,
    stationIds: [
      '206000520', // 서판교.운중동주민센터
      '206000511', // 판교원마을9단지
      '206000225', // 판교역북편
      '206000149', // 이매역
      '206000112', // 야탑역.종합버스터미널
      '206000601', // 모란역
    ],
  },
  {
    routeId: '241221002',
    routeName: '8',
    routeType: 'VILLAGE',
    intervalSec: 720,
    bidirectional: true,
    stationIds: [
      '206000112', // 야탑역.종합버스터미널
      '206000273', // 목련마을SK아파트.성남시차량등록사업소
      '206000401', // 도촌동9단지
    ],
  },
  {
    routeId: '204005300',
    routeName: '5300',
    routeType: 'AIRPORT',
    intervalSec: 1500,
    bidirectional: true,
    stationIds: [
      '206000196', // 오리역
      '206000172', // 정자역
      '206000161', // 수내역.롯데백화점
      '206000155', // 서현역.AK플라자
      '206000112', // 야탑역.종합버스터미널
    ],
  },
];

// Opposite-side or closely coupled stops that represent the same logical transit hub
const STATION_EQUIVALENCE_GROUPS = [
  ['206000155', '206000156'], // 서현역.AK플라자 <-> 도촌방면
  ['206000112', '206000113'], // 야탑역.종합버스터미널 <-> 도촌방면
  ['206000224', '206000225'], // 판교역남편 <-> 판교역북편
  ['206000273', '206000121'], // 목련마을SK <-> 야탑고교
];

const STATION_ALIAS_TO_ID = new Map([
  ['야탑역', '206000112'],
  ['야탑', '206000112'],
  ['서현역', '206000155'],
  ['서현', '206000155'],
  ['판교역', '206000224'],
  ['판교', '206000224'],
  ['수내역', '206000161'],
  ['수내', '206000161'],
  ['정자역', '206000172'],
  ['정자', '206000172'],
  ['미금역', '206000188'],
  ['미금', '206000188'],
  ['오리역', '206000196'],
  ['오리', '206000196'],
  ['이매역', '206000149'],
  ['이매', '206000149'],
  ['모란역', '206000601'],
  ['모란', '206000601'],
  ['태평역', '206000614'],
  ['가천대역', '206000631'],
  ['도촌동', '206000401'],
  ['도촌', '206000401'],
  ['성남시청', '206000310'],
  ['효자촌', '206000166'],
  ['분당구청', '206000162'],
  ['백현마을', '206000215'],
  ['판교원마을', '206000511'],
  ['서판교', '206000520'],
  ['운중동', '206000520'],
  ['사당역', '120000105'],
  ['사당', '120000105'],
  ['양재역', '121000001'],
  ['강남역', '121000002'],
  ['목련마을', '206000273'],
  ['야탑고교', '206000121'],
  ['무지개마을', '206000203'],
  ['구미동', '206000203'],
  ['느티마을', '206000176'],
  ['푸른마을', '206000168'],
]);

function cleanStr(val) {
  return val === null || val === undefined ? '' : String(val).trim();
}

function normalizeTextKey(val) {
  return cleanStr(val)
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[.\s·\-_/]/g, '');
}

export function haversineMeters(posA, posB) {
  if (
    !posA ||
    !posB ||
    !Number.isFinite(Number(posA.lat)) ||
    !Number.isFinite(Number(posA.lng)) ||
    !Number.isFinite(Number(posB.lat)) ||
    !Number.isFinite(Number(posB.lng))
  ) {
    return 0;
  }
  const lat1 = Number(posA.lat);
  const lng1 = Number(posA.lng);
  const lat2 = Number(posB.lat);
  const lng2 = Number(posB.lng);
  if (lat1 === lat2 && lng1 === lng2) return 0;

  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function getBusFareForTypes(routeTypes = []) {
  const types = Array.isArray(routeTypes) && routeTypes.length > 0 ? routeTypes : ['REGULAR'];
  let adult = 0;
  let youth = 0;
  for (const rt of types) {
    const fare = BUS_FARES_KRW[rt] || BUS_FARES_KRW.REGULAR;
    if (fare.adult > adult) adult = fare.adult;
    if (fare.youth > youth) youth = fare.youth;
  }
  return { adult, youth };
}

function getKstHour(departAt) {
  const iso = departAt ? getKstIsoString(new Date(departAt)) : getKstIsoString();
  const match = iso.match(/T(\d{2}):/);
  return match ? Number(match[1]) : 12;
}

/**
 * Computes Seongnam medium taxi fare comparison with 1.32 detour factor,
 * 4,800 KRW base (1.6km), 100 KRW / 131m + time co-metering, and 23:00~04:00 30% night surcharge.
 */
export function calculateTaxiComparison({
  originPosition,
  destinationPosition,
  busDurationMin,
  busFareKrw,
  departAt = null,
}) {
  const straightMeters = Math.max(400, haversineMeters(originPosition, destinationPosition));
  const roadDistanceMeters = Math.round(straightMeters * 1.32);
  const roadDistanceKm = Number((roadDistanceMeters / 1000).toFixed(2));
  const estimatedTaxiDurationMin = Math.max(3, Math.round((roadDistanceKm / 28) * 60 + 2));

  const baseFare = 4800;
  const extraDistUnits = roadDistanceMeters > 1600 ? Math.ceil((roadDistanceMeters - 1600) / 131) : 0;
  // Time-fare co-metering for signal/congestion low-speed segments (~15% of urban travel time at 100 KRW / 31s)
  const timeUnits = Math.floor((estimatedTaxiDurationMin * 60 * 0.15) / 31);
  const daytimeFare = baseFare + (extraDistUnits + timeUnits) * 100;

  const kstHour = getKstHour(departAt);
  const isLateNight = kstHour === 23 || kstHour < 4;
  const estimatedTaxiFareKrw = isLateNight
    ? Math.round((daytimeFare * 1.3) / 100) * 100
    : daytimeFare;

  const busFareAdultKrw = busFareKrw?.adult ?? 1450;
  const busFareYouthKrw = busFareKrw?.youth ?? 1010;

  return {
    estimatedTaxiFareKrw,
    estimatedTaxiDurationMin,
    busFareAdultKrw,
    busFareYouthKrw,
    savingsAdultKrw: estimatedTaxiFareKrw - busFareAdultKrw,
    savingsYouthKrw: estimatedTaxiFareKrw - busFareYouthKrw,
    timeDiffMin: Number(busDurationMin) - estimatedTaxiDurationMin,
    isLateNight,
    roadDistanceKm,
    disclaimerKo:
      '성남시 중형택시 기준(기본 4,800원/1.6km, 131m당 100원·시간요금 병산, 도로 우회계수 1.32, 23:00~04:00 심야 30% 할증) 추정치로 실제 교통 상황에 따라 달라질 수 있습니다.',
  };
}

function buildStationMap(extraStations = []) {
  const map = new Map(BASE_STATION_MAP);
  for (const st of extraStations) {
    if (!st || !st.stationId || st.isNonStop) continue;
    const lat = Number(st.position?.lat ?? st.lat);
    const lng = Number(st.position?.lng ?? st.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) continue;
    const id = String(st.stationId);
    const existing = map.get(id);
    map.set(id, {
      stationId: id,
      stationName: cleanStr(st.stationName || st.name) || existing?.stationName || id,
      mobileNo: cleanStr(st.mobileNo) || existing?.mobileNo || '',
      regionName: cleanStr(st.regionName) || existing?.regionName || '성남시',
      position: { lat, lng },
    });
  }
  return map;
}

export function getBundangGraphStations(extraStations = []) {
  return [...buildStationMap(extraStations).values()];
}

function toPublicStationRef(st) {
  return {
    stationId: st.stationId,
    stationName: st.stationName,
    mobileNo: st.mobileNo || '',
    position: { lat: st.position.lat, lng: st.position.lng },
  };
}

function toEndpointSummary(station, rawInputName) {
  return {
    name: cleanStr(rawInputName) || station.stationName,
    stationId: station.stationId,
    position: { lat: station.position.lat, lng: station.position.lng },
  };
}

/**
 * Resolves a flexible origin/destination input ({ stationId, stationName, name, lat, lng } or string)
 * into a concrete anchor station + optional walk offset when starting from arbitrary coordinates.
 */
export function resolveTransitEndpoint(rawInput, extraStations = []) {
  if (!rawInput) return null;
  const stationMap = buildStationMap(extraStations);
  const allStations = [...stationMap.values()];

  const input =
    typeof rawInput === 'string'
      ? { stationName: rawInput }
      : {
          stationId: cleanStr(rawInput.stationId || rawInput.id),
          stationName: cleanStr(rawInput.stationName || rawInput.name || rawInput.query),
          lat: Number(rawInput.position?.lat ?? rawInput.lat),
          lng: Number(rawInput.position?.lng ?? rawInput.lng),
        };

  const hasCoords =
    Number.isFinite(input.lat) && Number.isFinite(input.lng) && input.lat !== 0 && input.lng !== 0;

  let matchedStation = null;
  if (input.stationId && stationMap.has(input.stationId)) {
    matchedStation = stationMap.get(input.stationId);
  }

  if (!matchedStation && input.stationName) {
    const rawName = input.stationName.trim();
    const norm = normalizeTextKey(rawName);
    const aliasId = STATION_ALIAS_TO_ID.get(rawName) || STATION_ALIAS_TO_ID.get(norm);
    if (aliasId && stationMap.has(aliasId)) {
      matchedStation = stationMap.get(aliasId);
    }
    if (!matchedStation) {
      matchedStation =
        allStations.find((s) => s.stationName === rawName) ||
        allStations.find((s) => normalizeTextKey(s.stationName) === norm) ||
        allStations.find((s) => normalizeTextKey(s.stationName).startsWith(norm)) ||
        allStations.find((s) => normalizeTextKey(s.stationName).includes(norm)) ||
        null;
    }
  }

  // Handle exempted non-stop or unmapped stationId with coordinates/nearest fallback
  if (!matchedStation && hasCoords) {
    let best = null;
    let bestDist = Infinity;
    for (const st of allStations) {
      const d = haversineMeters({ lat: input.lat, lng: input.lng }, st.position);
      if (d < bestDist) {
        bestDist = d;
        best = st;
      }
    }
    if (best) {
      return {
        station: best,
        inputName: input.stationName || best.stationName,
        inputPosition: { lat: input.lat, lng: input.lng },
        initialWalkMeters: bestDist >= 30 ? Math.round(bestDist) : 0,
      };
    }
  }

  if (!matchedStation) return null;

  const anchorPos = hasCoords ? { lat: input.lat, lng: input.lng } : matchedStation.position;
  const distFromAnchor = hasCoords ? haversineMeters(anchorPos, matchedStation.position) : 0;

  return {
    station: matchedStation,
    inputName: input.stationName || matchedStation.stationName,
    inputPosition: anchorPos,
    initialWalkMeters: distFromAnchor >= 30 ? Math.round(distFromAnchor) : 0,
  };
}

function buildDirectedRoutePatterns(stationMap, extraRoutes = []) {
  const patterns = [];

  for (const corridor of CORE_CORRIDORS) {
    const forwardStops = corridor.stationIds.map((id) => stationMap.get(id)).filter(Boolean);
    if (forwardStops.length >= 2) {
      patterns.push({
        routeId: corridor.routeId,
        routeName: corridor.routeName,
        routeType: corridor.routeType,
        intervalSec: corridor.intervalSec,
        directionKey: `${corridor.routeId}:FWD`,
        stations: forwardStops,
      });
    }
    if (corridor.bidirectional && forwardStops.length >= 2) {
      patterns.push({
        routeId: corridor.routeId,
        routeName: corridor.routeName,
        routeType: corridor.routeType,
        intervalSec: corridor.intervalSec,
        directionKey: `${corridor.routeId}:REV`,
        stations: [...forwardStops].reverse(),
      });
    }
  }

  for (const extra of extraRoutes) {
    if (!extra || !extra.routeId || !Array.isArray(extra.stations)) continue;
    const validStops = extra.stations
      .filter((s) => s && s.stationId && !s.isNonStop && !s.isNonStopException)
      .map((s) => stationMap.get(String(s.stationId)) || s)
      .filter((s) => s.position && Number.isFinite(s.position.lat) && Number.isFinite(s.position.lng));
    if (validStops.length < 2) continue;
    patterns.push({
      routeId: String(extra.routeId),
      routeName: cleanStr(extra.routeName) || String(extra.routeId),
      routeType: cleanStr(extra.routeType) || 'REGULAR',
      intervalSec: Number(extra.intervalSec) > 0 ? Number(extra.intervalSec) : 600,
      directionKey: `${extra.routeId}:LIVE`,
      stations: validStops,
    });
  }

  return patterns;
}

function getStationEquivalents(stationId) {
  const result = new Set([stationId]);
  for (const group of STATION_EQUIVALENCE_GROUPS) {
    if (group.includes(stationId)) {
      for (const id of group) result.add(id);
    }
  }
  return result;
}

function getWalkingTransferTargets(station, allStations, maxWalkMeters = 350) {
  const targets = [{ station, walkMeters: 0 }];
  const equiv = getStationEquivalents(station.stationId);
  for (const candidate of allStations) {
    if (candidate.stationId === station.stationId) continue;
    const dist = Math.round(haversineMeters(station.position, candidate.position));
    if (equiv.has(candidate.stationId) || dist <= maxWalkMeters) {
      targets.push({ station: candidate, walkMeters: Math.max(0, dist) });
    }
  }
  return targets;
}

function estimateBusSegmentMetrics(stationsSlice, routeType) {
  let straightTotal = 0;
  const coordinates = [];
  for (let i = 0; i < stationsSlice.length; i += 1) {
    const st = stationsSlice[i];
    coordinates.push([st.position.lng, st.position.lat]);
    if (i > 0) {
      straightTotal += haversineMeters(stationsSlice[i - 1].position, st.position);
    }
  }
  const distanceMeters = Math.max(250, Math.round(straightTotal * 1.28));
  const speedMps = routeType === 'WIDE' || routeType === 'AIRPORT' ? 9.2 : routeType === 'VILLAGE' ? 5.6 : 6.7;
  const stopCount = Math.max(1, stationsSlice.length - 1);
  const dwellSec = Math.max(0, stopCount - 1) * 22;
  const rideSec = Math.max(60, Math.round(distanceMeters / speedMps + dwellSec));

  return { distanceMeters, stopCount, rideSec, coordinates };
}

function lookupWaitSec(stationId, routeId, routeName, intervalSec, realtimeWaits = null) {
  if (realtimeWaits && typeof realtimeWaits === 'object') {
    const byId = realtimeWaits[`${stationId}:${routeId}`];
    if (byId && Number.isFinite(Number(byId.waitSec)) && Number(byId.waitSec) >= 0) {
      return { waitSec: Math.round(Number(byId.waitSec)), isRealtimeWait: true };
    }
    const byName = realtimeWaits[`${stationId}:${routeName}`];
    if (byName && Number.isFinite(Number(byName.waitSec)) && Number(byName.waitSec) >= 0) {
      return { waitSec: Math.round(Number(byName.waitSec)), isRealtimeWait: true };
    }
  }
  const defaultWait = Math.min(540, Math.max(120, Math.round((intervalSec || 600) * 0.42)));
  return { waitSec: defaultWait, isRealtimeWait: false };
}

function buildWalkLeg(fromObj, toObj, distanceMeters) {
  const safeDist = Math.max(20, Math.round(distanceMeters));
  const durationSec = Math.max(25, Math.round(safeDist / 1.25));
  return {
    mode: 'WALK',
    from: fromObj,
    to: toObj,
    distanceMeters: safeDist,
    durationSec,
    coordinates: [
      [fromObj.position.lng, fromObj.position.lat],
      [toObj.position.lng, toObj.position.lat],
    ],
  };
}

function buildBusLeg({ pattern, slice, waitSec, isRealtimeWait }) {
  const board = slice[0];
  const alight = slice[slice.length - 1];
  const { distanceMeters, stopCount, rideSec, coordinates } = estimateBusSegmentMetrics(
    slice,
    pattern.routeType
  );
  return {
    mode: 'BUS',
    routeId: pattern.routeId,
    routeName: pattern.routeName,
    routeType: pattern.routeType,
    boardStation: toPublicStationRef(board),
    alightStation: toPublicStationRef(alight),
    stopCount,
    passStations: slice.slice(1, -1).map(toPublicStationRef),
    waitSec,
    isRealtimeWait,
    rideSec,
    durationSec: waitSec + rideSec,
    distanceMeters,
    coordinates,
  };
}

function assembleCandidate({
  id,
  type,
  legs,
  originEndpoint,
  destEndpoint,
  transferStation = null,
  departAt = null,
}) {
  let totalWalkSec = 0;
  let totalWaitSec = 0;
  let totalRideSec = 0;
  let totalDistanceMeters = 0;
  let totalStops = 0;
  const busRouteTypes = [];
  const busNames = [];

  for (const leg of legs) {
    totalDistanceMeters += leg.distanceMeters || 0;
    if (leg.mode === 'WALK') {
      totalWalkSec += leg.durationSec || 0;
    } else if (leg.mode === 'BUS') {
      totalWaitSec += leg.waitSec || 0;
      totalRideSec += leg.rideSec || 0;
      totalStops += leg.stopCount || 0;
      busRouteTypes.push(leg.routeType || 'REGULAR');
      busNames.push(`${leg.routeName}번`);
    }
  }

  const totalDurationSec = totalWalkSec + totalWaitSec + totalRideSec;
  const totalDurationMin = Math.max(1, Math.round(totalDurationSec / 60));
  const transferCount = type === 'TRANSFER' ? 1 : 0;
  const busFareKrw = getBusFareForTypes(busRouteTypes);

  const originRef = toEndpointSummary(originEndpoint.station, originEndpoint.inputName);
  const destRef = toEndpointSummary(destEndpoint.station, destEndpoint.inputName);

  const taxiComparison = calculateTaxiComparison({
    originPosition: originEndpoint.inputPosition,
    destinationPosition: destEndpoint.inputPosition,
    busDurationMin: totalDurationMin,
    busFareKrw,
    departAt,
  });

  const summaryKo =
    type === 'DIRECT'
      ? `${busNames[0]} 직통 · ${totalStops}정거장 · 약 ${totalDurationMin}분 (${busFareKrw.adult.toLocaleString('ko-KR')}원)`
      : `${busNames[0]} → ${transferStation?.stationName || '환승'} → ${busNames[1]} · 총 ${totalStops}정거장 · 약 ${totalDurationMin}분 (${busFareKrw.adult.toLocaleString('ko-KR')}원)`;

  return {
    id,
    type,
    transferCount,
    totalDurationSec,
    totalDurationMin,
    totalWalkSec,
    totalWaitSec,
    totalRideSec,
    totalDistanceMeters,
    totalStops,
    busFareKrw,
    taxiComparison,
    origin: originRef,
    destination: destRef,
    transferStation,
    legs,
    summaryKo,
  };
}

/**
 * Plans DIRECT and 1-TRANSFER transit routes between origin and destination.
 */
export function planLocalTransitRoutes({
  origin,
  destination,
  sortBy = 'FASTEST',
  departAt = null,
  extraStations = [],
  extraRoutes = [],
  realtimeWaits = null,
} = {}) {
  const originEndpoint = resolveTransitEndpoint(origin, extraStations);
  const destEndpoint = resolveTransitEndpoint(destination, extraStations);

  if (!originEndpoint || !destEndpoint) {
    return {
      origin: originEndpoint ? toEndpointSummary(originEndpoint.station, originEndpoint.inputName) : null,
      destination: destEndpoint ? toEndpointSummary(destEndpoint.station, destEndpoint.inputName) : null,
      sortBy,
      candidates: [],
    };
  }

  const stationMap = buildStationMap(extraStations);
  const allStations = [...stationMap.values()];
  const patterns = buildDirectedRoutePatterns(stationMap, extraRoutes);

  if (
    originEndpoint.station.stationId === destEndpoint.station.stationId ||
    haversineMeters(originEndpoint.station.position, destEndpoint.station.position) < 80
  ) {
    return {
      origin: toEndpointSummary(originEndpoint.station, originEndpoint.inputName),
      destination: toEndpointSummary(destEndpoint.station, destEndpoint.inputName),
      sortBy,
      candidates: [],
    };
  }

  const boardOptions = getWalkingTransferTargets(originEndpoint.station, allStations, 380);
  const alightOptions = getWalkingTransferTargets(destEndpoint.station, allStations, 380);
  const boardIdMap = new Map(boardOptions.map((o) => [o.station.stationId, o.walkMeters]));
  const alightIdMap = new Map(alightOptions.map((o) => [o.station.stationId, o.walkMeters]));

  const rawCandidates = [];

  // 1. DIRECT candidates
  for (const pattern of patterns) {
    let bestDirect = null;
    for (let i = 0; i < pattern.stations.length - 1; i += 1) {
      const startSt = pattern.stations[i];
      if (!boardIdMap.has(startSt.stationId)) continue;
      for (let j = i + 1; j < pattern.stations.length; j += 1) {
        const endSt = pattern.stations[j];
        if (!alightIdMap.has(endSt.stationId)) continue;

        const slice = pattern.stations.slice(i, j + 1);
        const startWalk = originEndpoint.initialWalkMeters + (boardIdMap.get(startSt.stationId) || 0);
        const endWalk = destEndpoint.initialWalkMeters + (alightIdMap.get(endSt.stationId) || 0);
        const { waitSec, isRealtimeWait } = lookupWaitSec(
          startSt.stationId,
          pattern.routeId,
          pattern.routeName,
          pattern.intervalSec,
          realtimeWaits
        );

        const legs = [];
        if (startWalk >= 30) {
          legs.push(
            buildWalkLeg(
              { name: originEndpoint.inputName, stationId: originEndpoint.station.stationId, position: originEndpoint.inputPosition },
              toPublicStationRef(startSt),
              startWalk
            )
          );
        }
        legs.push(buildBusLeg({ pattern, slice, waitSec, isRealtimeWait }));
        if (endWalk >= 30) {
          legs.push(
            buildWalkLeg(
              toPublicStationRef(endSt),
              { name: destEndpoint.inputName, stationId: destEndpoint.station.stationId, position: destEndpoint.inputPosition },
              endWalk
            )
          );
        }

        const cand = assembleCandidate({
          id: `DIRECT-${pattern.routeId}-${startSt.stationId}-${endSt.stationId}`,
          type: 'DIRECT',
          legs,
          originEndpoint,
          destEndpoint,
          transferStation: null,
          departAt,
        });
        if (!bestDirect || cand.totalDurationSec < bestDirect.totalDurationSec) {
          bestDirect = cand;
        }
      }
    }
    if (bestDirect) rawCandidates.push(bestDirect);
  }

  // 2. 1-TRANSFER candidates
  for (const p1 of patterns) {
    let iStart = -1;
    let bestWalk1 = Infinity;
    for (let i = 0; i < p1.stations.length - 1; i += 1) {
      const st = p1.stations[i];
      if (boardIdMap.has(st.stationId)) {
        const w = boardIdMap.get(st.stationId);
        if (w < bestWalk1) {
          bestWalk1 = w;
          iStart = i;
        }
      }
    }
    if (iStart < 0) continue;

    for (const p2 of patterns) {
      if (p1.routeId === p2.routeId) continue;

      let jEnd = -1;
      let bestWalk2 = Infinity;
      for (let j = p2.stations.length - 1; j >= 1; j -= 1) {
        const st = p2.stations[j];
        if (alightIdMap.has(st.stationId)) {
          const w = alightIdMap.get(st.stationId);
          if (w < bestWalk2) {
            bestWalk2 = w;
            jEnd = j;
          }
        }
      }
      if (jEnd < 1) continue;

      let bestPairForRoutes = null;
      for (let iMid = iStart + 1; iMid < p1.stations.length; iMid += 1) {
        const alightMid = p1.stations[iMid];
        if (boardIdMap.has(alightMid.stationId) || alightIdMap.has(alightMid.stationId)) {
          continue;
        }
        const midTargets = getWalkingTransferTargets(alightMid, allStations, 260);
        const midTargetMap = new Map(midTargets.map((t) => [t.station.stationId, t.walkMeters]));

        for (let jMid = 0; jMid < jEnd; jMid += 1) {
          const boardMid = p2.stations[jMid];
          if (!midTargetMap.has(boardMid.stationId)) continue;
          if (boardIdMap.has(boardMid.stationId) || alightIdMap.has(boardMid.stationId)) {
            continue;
          }

          const xferWalkMeters = midTargetMap.get(boardMid.stationId);
          const xferWalkSec = xferWalkMeters >= 25 ? Math.max(30, Math.round(xferWalkMeters / 1.25)) : 0;

          const slice1 = p1.stations.slice(iStart, iMid + 1);
          const slice2 = p2.stations.slice(jMid, jEnd + 1);
          const { waitSec: wait1, isRealtimeWait: isRt1 } = lookupWaitSec(
            p1.stations[iStart].stationId,
            p1.routeId,
            p1.routeName,
            p1.intervalSec,
            realtimeWaits
          );

          const leg1 = buildBusLeg({ pattern: p1, slice: slice1, waitSec: wait1, isRealtimeWait: isRt1 });
          const etaAtTransfer = leg1.waitSec + leg1.rideSec;

          const rtMid = lookupWaitSec(
            boardMid.stationId,
            p2.routeId,
            p2.routeName,
            p2.intervalSec,
            realtimeWaits
          );
          let wait2;
          let isRt2 = false;
          const arrivalRequiredSec = etaAtTransfer + xferWalkSec;
          if (rtMid.isRealtimeWait) {
            isRt2 = true;
            if (rtMid.waitSec >= arrivalRequiredSec) {
              wait2 = rtMid.waitSec - arrivalRequiredSec;
            } else {
              const missedCycles = Math.ceil((arrivalRequiredSec - rtMid.waitSec) / p2.intervalSec);
              wait2 = rtMid.waitSec + missedCycles * p2.intervalSec - arrivalRequiredSec;
            }
          } else {
            wait2 = Math.min(480, Math.max(120, Math.round(p2.intervalSec * 0.4)));
          }

          const etaLeg2Departure = arrivalRequiredSec + wait2;
          const xferEval = evaluateTransferOption({
            legA: { adjustedEtaSec: etaAtTransfer, routeName: p1.routeName },
            legB: { adjustedEtaSec: etaLeg2Departure, routeName: p2.routeName },
            walkSec: xferWalkSec,
          });

          const leg2 = buildBusLeg({
            pattern: p2,
            slice: slice2,
            waitSec: wait2,
            isRealtimeWait: isRt2,
          });

          const legs = [];
          const startWalk = originEndpoint.initialWalkMeters + bestWalk1;
          if (startWalk >= 30) {
            legs.push(
              buildWalkLeg(
                { name: originEndpoint.inputName, stationId: originEndpoint.station.stationId, position: originEndpoint.inputPosition },
                toPublicStationRef(p1.stations[iStart]),
                startWalk
              )
            );
          }
          legs.push(leg1);
          if (xferWalkMeters >= 25) {
            legs.push(
              buildWalkLeg(
                toPublicStationRef(alightMid),
                toPublicStationRef(boardMid),
                xferWalkMeters
              )
            );
          }
          legs.push(leg2);
          const endWalk = destEndpoint.initialWalkMeters + bestWalk2;
          if (endWalk >= 30) {
            legs.push(
              buildWalkLeg(
                toPublicStationRef(p2.stations[jEnd]),
                { name: destEndpoint.inputName, stationId: destEndpoint.station.stationId, position: destEndpoint.inputPosition },
                endWalk
              )
            );
          }

          const transferStation = {
            stationId: alightMid.stationId,
            stationName: alightMid.stationName,
            mobileNo: alightMid.mobileNo || '',
            position: { lat: alightMid.position.lat, lng: alightMid.position.lng },
            walkMeters: xferWalkMeters,
            walkSec: xferWalkSec,
            feasibility: xferEval.feasibility,
            transferScore: xferEval.transferScore,
            bufferSec: xferEval.bufferSec,
            summaryKo: xferEval.summaryKo,
          };

          const cand = assembleCandidate({
            id: `XFER-${p1.routeId}-${alightMid.stationId}-${p2.routeId}`,
            type: 'TRANSFER',
            legs,
            originEndpoint,
            destEndpoint,
            transferStation,
            departAt,
          });

          if (!bestPairForRoutes || cand.totalDurationSec < bestPairForRoutes.totalDurationSec) {
            bestPairForRoutes = cand;
          }
        }
      }

      if (bestPairForRoutes) {
        rawCandidates.push(bestPairForRoutes);
      }
    }
  }

  // Deduplicate by route signature (keep fastest per unique route combo)
  const deduped = new Map();
  for (const cand of rawCandidates) {
    const busKey = cand.legs
      .filter((l) => l.mode === 'BUS')
      .map((l) => l.routeId)
      .join('>');
    const key = `${cand.type}:${busKey}`;
    const prev = deduped.get(key);
    if (!prev || cand.totalDurationSec < prev.totalDurationSec) {
      deduped.set(key, cand);
    }
  }

  const normalizedSort = ['FASTEST', 'MIN_TRANSFER', 'LOWEST_FARE'].includes(sortBy)
    ? sortBy
    : 'FASTEST';

  const directCands = [...deduped.values()].filter((c) => c.type === 'DIRECT');
  const fastestDirectSec = directCands.length
    ? Math.min(...directCands.map((c) => c.totalDurationSec))
    : Infinity;
  const cheapestDirectFare = directCands.length
    ? Math.min(...directCands.map((c) => c.busFareKrw.adult))
    : Infinity;

  const filtered = [...deduped.values()].filter((c) => {
    if (c.type === 'DIRECT') return true;
    if (directCands.length === 0) return true;
    if (normalizedSort === 'LOWEST_FARE' && c.busFareKrw.adult < cheapestDirectFare) return true;
    // Keep transfer alternatives only when competitive with direct routes
    return c.totalDurationSec <= fastestDirectSec * 1.25;
  });

  const sorted = filtered.sort((a, b) => {
    if (normalizedSort === 'MIN_TRANSFER') {
      if (a.transferCount !== b.transferCount) return a.transferCount - b.transferCount;
      if (a.totalDurationSec !== b.totalDurationSec) return a.totalDurationSec - b.totalDurationSec;
      return a.totalWalkSec - b.totalWalkSec;
    }
    if (normalizedSort === 'LOWEST_FARE') {
      if (a.busFareKrw.adult !== b.busFareKrw.adult) return a.busFareKrw.adult - b.busFareKrw.adult;
      if (a.totalDurationSec !== b.totalDurationSec) return a.totalDurationSec - b.totalDurationSec;
      return a.transferCount - b.transferCount;
    }
    // FASTEST
    if (a.totalDurationSec !== b.totalDurationSec) return a.totalDurationSec - b.totalDurationSec;
    if (a.transferCount !== b.transferCount) return a.transferCount - b.transferCount;
    return a.totalWalkSec - b.totalWalkSec;
  });

  return {
    origin: toEndpointSummary(originEndpoint.station, originEndpoint.inputName),
    destination: toEndpointSummary(destEndpoint.station, destEndpoint.inputName),
    sortBy: normalizedSort,
    candidates: sorted.slice(0, 8),
  };
}
