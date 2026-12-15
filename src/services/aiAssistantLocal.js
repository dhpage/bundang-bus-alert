/**
 * Pure JS grounding & smart local AI traffic assistant engine for Bundang Bus Notifier.
 * Safely shared by both netlify/functions/ai-assistant.js and src/services/aiAssistantApi.js.
 */

import {
  getBundangGraphStations,
  planLocalTransitRoutes,
  resolveTransitEndpoint,
} from '../../netlify/functions/_lib/transitGraph.js';
import {
  MOCK_ROUTE_CATALOG,
  MOCK_SEONGNAM_STATIONS,
  getMockStationArrivals,
} from './mockBundangData.js';
import { getStationGuidance } from './stationGuidance.js';

export const LOCAL_SMART_MODE_NOTICE_KO =
  '스마트 로컬 분석 모드 (실시간 도착·경로·택시비 데이터 기반)';

const CROWDING_LABEL_KO = {
  LOW: '여유',
  MEDIUM: '보통',
  HIGH: '혼잡',
  FULL: '만석',
  UNKNOWN: '정보없음',
};

const KNOWN_ROUTE_META = [
  ...Object.values(MOCK_ROUTE_CATALOG).map((entry) => ({
    routeId: entry.route.routeId,
    routeName: entry.route.routeName,
    routeType: entry.route.routeType,
    startStationName: entry.route.startStationName,
    endStationName: entry.route.endStationName,
    peekAlloc: entry.route.peekAlloc,
    nPeekAlloc: entry.route.nPeekAlloc,
    upFirstTime: entry.route.upFirstTime,
    upLastTime: entry.route.upLastTime,
  })),
  {
    routeId: '204009401',
    routeName: '9401',
    routeType: 'WIDE',
    startStationName: '구미동.무지개마을',
    endStationName: '강남역',
    peekAlloc: 8,
    nPeekAlloc: 12,
    upFirstTime: '04:50',
    upLastTime: '23:20',
  },
  {
    routeId: '204000050',
    routeName: '50',
    routeType: 'REGULAR',
    startStationName: '오리역',
    endStationName: '가천대역',
    peekAlloc: 10,
    nPeekAlloc: 14,
    upFirstTime: '05:10',
    upLastTime: '23:10',
  },
  {
    routeId: '204000350',
    routeName: '350',
    routeType: 'REGULAR',
    startStationName: '서판교.운중동주민센터',
    endStationName: '모란역',
    peekAlloc: 12,
    nPeekAlloc: 16,
    upFirstTime: '05:20',
    upLastTime: '23:00',
  },
];

const STATION_KEYWORDS = [
  '야탑3치안센터',
  '목련마을SK아파트',
  '목련마을',
  '야탑고교',
  '야탑역',
  '서현역',
  '판교역',
  '수내역',
  '정자역',
  '미금역',
  '오리역',
  '이매역',
  '모란역',
  '태평역',
  '가천대역',
  '도촌동9단지',
  '도촌동',
  '성남시청',
  '효자촌',
  '분당구청',
  '백현마을',
  '판교원마을',
  '서판교',
  '운중동',
  '매화마을',
  '이매촌한신',
  '서현중학교',
  '구미동',
  '무지개마을',
  '사당역',
  '양재역',
  '강남역',
];

function cleanStr(val) {
  return val === null || val === undefined ? '' : String(val).trim();
}

function cleanPlaceToken(token) {
  return cleanStr(token)
    .replace(/(?:정류장|정류소|버스|까지|에서|부터|으로|로|쪽|근처|주변)$/g, '')
    .replace(/^['"(\[]+|['")\]]+$/g, '')
    .trim();
}

function parseRouteIntentFromQuery(query, context = {}) {
  const q = cleanStr(query);
  let originQuery = '';
  let destinationQuery = '';

  // Pattern 1: "A -> B" or "A → B"
  const arrowMatch = q.match(/([가-힣A-Za-z0-9.\-]+)\s*(?:->|→|=>)\s*([가-힣A-Za-z0-9.\-]+)/);
  if (arrowMatch) {
    originQuery = cleanPlaceToken(arrowMatch[1]);
    destinationQuery = cleanPlaceToken(arrowMatch[2]);
  }

  // Pattern 2: "A에서 B까지" / "A에서 B로" / "A부터 B"
  if (!originQuery || !destinationQuery) {
    const fromToMatch = q.match(
      /([가-힣A-Za-z0-9.\-]+?)(?:에서|부터)\s+([가-힣A-Za-z0-9.\-]+?)(?:까지|로|으로|에|\s|$)/
    );
    if (fromToMatch) {
      originQuery = cleanPlaceToken(fromToMatch[1]);
      destinationQuery = cleanPlaceToken(fromToMatch[2]);
    }
  }

  // Pattern 3: Two station keywords appearing in order in the query
  if (!originQuery || !destinationQuery) {
    const hits = [];
    for (const kw of STATION_KEYWORDS) {
      const idx = q.indexOf(kw);
      if (idx >= 0) {
        hits.push({ kw, idx });
      }
    }
    hits.sort((a, b) => a.idx - b.idx);
    // Deduplicate overlapping substrings (e.g., 야탑고교 vs 야탑)
    const distinct = [];
    for (const h of hits) {
      if (!distinct.some((d) => Math.abs(d.idx - h.idx) < 3)) {
        distinct.push(h);
      }
    }
    if (distinct.length >= 2) {
      originQuery = distinct[0].kw;
      destinationQuery = distinct[1].kw;
    } else if (distinct.length === 1 && /(까지|가는|가려|어떻게|택시|경로)/.test(q)) {
      destinationQuery = distinct[0].kw;
    }
  }

  let originInput = null;
  let destInput = null;

  if (originQuery && !/^(여기|현위치|내위치|현재위치)$/.test(originQuery)) {
    originInput = resolveTransitEndpoint(originQuery)?.station || { stationName: originQuery };
  } else if (context.selectedStation?.stationId || context.selectedStation?.stationName) {
    originInput = context.selectedStation;
  } else if (context.userLocation?.lat && context.userLocation?.lng) {
    originInput = {
      stationName: '현위치',
      lat: context.userLocation.lat,
      lng: context.userLocation.lng,
    };
  } else if (context.activeRoutePlan?.origin) {
    originInput = context.activeRoutePlan.origin;
  }

  if (destinationQuery) {
    destInput = resolveTransitEndpoint(destinationQuery)?.station || { stationName: destinationQuery };
  } else if (context.activeRoutePlan?.destination) {
    destInput = context.activeRoutePlan.destination;
  }

  let sortBy = 'FASTEST';
  if (/최소\s*환승|환승\s*없이|직통|안\s*갈아/.test(q)) {
    sortBy = 'MIN_TRANSFER';
  } else if (/싼|저렴|최저|요금|버스비/.test(q)) {
    sortBy = 'LOWEST_FARE';
  }

  return {
    originInput,
    destInput,
    sortBy,
    asksTaxiOrCompare: /택시|요금|얼마|비교|절약|심야/.test(q),
    asksRoute: Boolean(arrowMatch || /(어떻게\s*가|경로|가는\s*법|가는\s*버스|환승|길찾기)/.test(q)),
  };
}

function resolveQueryStation(query, context = {}) {
  if (context.selectedStation?.stationId || context.selectedStation?.stationName) {
    return context.selectedStation;
  }
  const q = cleanStr(query);
  for (const kw of STATION_KEYWORDS) {
    if (q.includes(kw)) {
      const mockMatch = MOCK_SEONGNAM_STATIONS.find(
        (s) => s.stationName.includes(kw) || (kw === '야탑3치안센터' && s.stationId === '206000373')
      );
      if (mockMatch) return mockMatch;
      const resolved = resolveTransitEndpoint(kw);
      if (resolved?.station) return resolved.station;
    }
  }
  return null;
}

function resolveQueryRoutes(query, context = {}) {
  const found = [];
  if (context.selectedRoute?.routeName || context.selectedRoute?.routeId) {
    found.push(context.selectedRoute);
  }
  const q = cleanStr(query);
  const tokens = q.match(/\b\d{1,4}(?:-\d{1,2})?\b/g) || [];
  for (const token of tokens) {
    const meta = KNOWN_ROUTE_META.find((r) => r.routeName === token);
    if (meta && !found.some((f) => String(f.routeId) === String(meta.routeId))) {
      found.push(meta);
    }
  }
  return found;
}

function formatEtaKo(rawEtaSec) {
  if (!Number.isFinite(Number(rawEtaSec))) return '도착 정보 없음';
  const sec = Math.max(0, Math.round(Number(rawEtaSec)));
  const min = Math.floor(sec / 60);
  if (min <= 1) return '곧 도착';
  return `${min}분 후`;
}

function buildArrivalSummaryItems(arrivals = []) {
  if (!Array.isArray(arrivals) || arrivals.length === 0) return [];
  return arrivals
    .filter((a) => a && a.firstBus && Number.isFinite(Number(a.firstBus.rawEtaSec)))
    .sort((a, b) => Number(a.firstBus.rawEtaSec) - Number(b.firstBus.rawEtaSec))
    .slice(0, 3)
    .map((a) => {
      const bus = a.firstBus;
      const crowd = CROWDING_LABEL_KO[bus.crowding] || '';
      const lowFloor = bus.isLowFloor ? '저상' : '';
      const seats =
        typeof bus.remainSeats === 'number' && bus.remainSeats >= 0
          ? `잔여 ${bus.remainSeats}석`
          : '';
      const extras = [
        bus.stopsAway ? `${bus.stopsAway}정거장 전` : '',
        crowd && crowd !== '정보없음' ? `혼잡도 ${crowd}` : '',
        lowFloor,
        seats,
      ]
        .filter(Boolean)
        .join(' · ');
      return {
        routeId: a.routeId,
        routeName: a.routeName,
        etaText: formatEtaKo(bus.rawEtaSec),
        rawEtaSec: Number(bus.rawEtaSec),
        extras,
        isLinkedArrival: Boolean(a.isLinkedArrival),
      };
    });
}

/**
 * Extracts all grounded transit evidence (routes, taxi comparison, station arrivals, guidance, actions)
 * from the user query and UI context.
 */
export function buildAiGroundingBundle({ query = '', context = {} } = {}) {
  const safeContext = context && typeof context === 'object' ? context : {};
  const departAt = safeContext.departAt || null;
  const routeIntent = parseRouteIntentFromQuery(query, safeContext);

  let routeCandidates = Array.isArray(safeContext.routeCandidates)
    ? safeContext.routeCandidates
    : [];

  let resolvedOrigin = safeContext.activeRoutePlan?.origin || null;
  let resolvedDest = safeContext.activeRoutePlan?.destination || null;

  if (routeIntent.originInput && routeIntent.destInput) {
    const originResolved = resolveTransitEndpoint(routeIntent.originInput);
    const destResolved = resolveTransitEndpoint(routeIntent.destInput);
    if (originResolved && destResolved) {
      const sameExisting =
        routeCandidates.length > 0 &&
        routeCandidates[0]?.origin?.stationId === originResolved.station.stationId &&
        routeCandidates[0]?.destination?.stationId === destResolved.station.stationId;
      if (!sameExisting) {
        const localPlan = planLocalTransitRoutes({
          origin: originResolved.station,
          destination: destResolved.station,
          sortBy: routeIntent.sortBy,
          departAt,
        });
        if (localPlan.candidates.length > 0) {
          routeCandidates = localPlan.candidates;
        }
        resolvedOrigin = localPlan.origin || resolvedOrigin;
        resolvedDest = localPlan.destination || resolvedDest;
      } else {
        resolvedOrigin = routeCandidates[0].origin;
        resolvedDest = routeCandidates[0].destination;
      }
    }
  }

  const recommendedRoute = routeCandidates[0] || null;
  const comparison = recommendedRoute?.taxiComparison
    ? {
        busFareKrw: recommendedRoute.busFareKrw?.adult ?? recommendedRoute.taxiComparison.busFareAdultKrw,
        taxiFareKrw: recommendedRoute.taxiComparison.estimatedTaxiFareKrw,
        savingsKrw: recommendedRoute.taxiComparison.savingsAdultKrw,
        busMin: recommendedRoute.totalDurationMin,
        taxiMin: recommendedRoute.taxiComparison.estimatedTaxiDurationMin,
      }
    : null;

  const targetStation = resolveQueryStation(query, safeContext);
  const stationGuidance = targetStation ? getStationGuidance(targetStation) : null;

  let arrivals = Array.isArray(safeContext.arrivals) ? safeContext.arrivals : [];
  let isSimulatedArrivals = false;
  if (arrivals.length === 0 && targetStation?.stationId) {
    arrivals = getMockStationArrivals({
      stationId: targetStation.stationId,
      stationName: targetStation.stationName,
      mobileNo: targetStation.mobileNo || '',
    });
    isSimulatedArrivals = true;
  }
  const topArrivals = buildArrivalSummaryItems(arrivals);
  const mentionedRoutes = resolveQueryRoutes(query, safeContext);

  // Build actionable UI buttons
  const actions = [];
  if (resolvedOrigin && resolvedDest) {
    actions.push({
      type: 'PLAN_ROUTE',
      label: `${resolvedOrigin.name} → ${resolvedDest.name} 경로 찾기`,
      originQuery: resolvedOrigin.name,
      destinationQuery: resolvedDest.name,
      originStation: resolvedOrigin,
      destinationStation: resolvedDest,
    });
  }
  if (targetStation?.stationId) {
    actions.push({
      type: 'SELECT_STATION',
      label: `${targetStation.stationName} 정류장 열기`,
      stationId: targetStation.stationId,
      stationName: targetStation.stationName,
      position: targetStation.position || null,
    });
  } else if (recommendedRoute?.origin?.stationId) {
    actions.push({
      type: 'SELECT_STATION',
      label: `${recommendedRoute.origin.name} 정류장 열기`,
      stationId: recommendedRoute.origin.stationId,
      stationName: recommendedRoute.origin.name,
      position: recommendedRoute.origin.position || null,
    });
  }

  const primaryBusLeg = recommendedRoute?.legs?.find((l) => l.mode === 'BUS') || null;
  const actionRoute = mentionedRoutes[0] || (primaryBusLeg ? {
    routeId: primaryBusLeg.routeId,
    routeName: primaryBusLeg.routeName,
  } : null);
  if (actionRoute?.routeId) {
    actions.push({
      type: 'SELECT_ROUTE',
      label: `${actionRoute.routeName}번 노선 보기`,
      routeId: String(actionRoute.routeId),
      routeName: String(actionRoute.routeName),
    });
  }

  const mapTarget =
    targetStation?.position ||
    recommendedRoute?.transferStation?.position ||
    recommendedRoute?.origin?.position ||
    safeContext.userLocation ||
    null;
  if (mapTarget && Number.isFinite(Number(mapTarget.lat)) && Number.isFinite(Number(mapTarget.lng))) {
    actions.push({
      type: 'PAN_MAP',
      label: '지도 위치 보기',
      position: { lat: Number(mapTarget.lat), lng: Number(mapTarget.lng) },
      zoom: 15.5,
    });
  }

  // Build structured highlights
  const highlights = [];
  if (recommendedRoute) {
    const busLegs = recommendedRoute.legs.filter((l) => l.mode === 'BUS');
    const routeChain = busLegs.map((l) => `${l.routeName}번`).join(' → ');
    const xferText =
      recommendedRoute.type === 'DIRECT'
        ? '직통'
        : `1회 환승(${recommendedRoute.transferStation?.stationName || '환승정류장'})`;
    highlights.push(
      `추천 경로: ${routeChain} (${xferText}, 약 ${recommendedRoute.totalDurationMin}분, ${recommendedRoute.totalStops}정거장)`
    );
  }
  if (comparison) {
    const savingsText =
      comparison.savingsKrw >= 0
        ? `${comparison.savingsKrw.toLocaleString('ko-KR')}원 절약`
        : `${Math.abs(comparison.savingsKrw).toLocaleString('ko-KR')}원 추가`;
    highlights.push(
      `요금 비교: 버스 ${comparison.busFareKrw.toLocaleString('ko-KR')}원(${comparison.busMin}분) vs 택시 약 ${comparison.taxiFareKrw.toLocaleString('ko-KR')}원(${comparison.taxiMin}분) · ${savingsText}`
    );
  }
  if (topArrivals.length > 0 && targetStation) {
    const fastest = topArrivals[0];
    highlights.push(
      `${targetStation.stationName} 최단 도착: ${fastest.routeName}번 (${fastest.etaText}${fastest.extras ? `, ${fastest.extras}` : ''})`
    );
  }
  if (stationGuidance) {
    highlights.push(`${stationGuidance.titleKo}: ${stationGuidance.messageKo}`);
  }
  if (mentionedRoutes.length > 0) {
    const r = mentionedRoutes[0];
    highlights.push(
      `${r.routeName}번 운행정보: ${r.startStationName || '기점'} ↔ ${r.endStationName || '종점'}${r.peekAlloc ? ` (배차 ${r.peekAlloc}~${r.nPeekAlloc || r.peekAlloc}분)` : ''}`
    );
  }

  return {
    query: cleanStr(query),
    routeIntent,
    resolvedOrigin,
    resolvedDest,
    routeCandidates,
    recommendedRoute,
    comparison,
    targetStation,
    stationGuidance,
    topArrivals,
    isSimulatedArrivals,
    mentionedRoutes,
    highlights: highlights.slice(0, 5),
    actions,
    knownStationCount: getBundangGraphStations().length,
  };
}

/**
 * Generates a natural Korean briefing directly from grounded Bundang transit/arrival/taxi data.
 */
export function buildLocalSmartAnswerKo(bundle) {
  const parts = [];
  const {
    recommendedRoute,
    comparison,
    routeCandidates,
    targetStation,
    stationGuidance,
    topArrivals,
    isSimulatedArrivals,
    mentionedRoutes,
    routeIntent,
  } = bundle;

  if (recommendedRoute) {
    const busLegs = recommendedRoute.legs.filter((l) => l.mode === 'BUS');
    const routeChain = busLegs.map((l) => `${l.routeName}번`).join(' → ');
    const xferPart =
      recommendedRoute.type === 'DIRECT'
        ? '환승 없는 직통 경로로'
        : `${recommendedRoute.transferStation?.stationName || '중간 정류장'}에서 1회 환승하여`;
    parts.push(
      `${recommendedRoute.origin.name}에서 ${recommendedRoute.destination.name}까지 ${routeChain} 버스를 이용해 ${xferPart} 약 ${recommendedRoute.totalDurationMin}분(${recommendedRoute.totalStops}정거장) 소요됩니다.`
    );

    if (routeCandidates.length > 1) {
      const alt = routeCandidates[1];
      const altChain = alt.legs
        .filter((l) => l.mode === 'BUS')
        .map((l) => `${l.routeName}번`)
        .join(' → ');
      parts.push(
        `대안으로 ${altChain} 이용 시 약 ${alt.totalDurationMin}분(${alt.type === 'DIRECT' ? '직통' : '환승 1회'})이 걸립니다.`
      );
    }

    if (comparison) {
      const nightNote = recommendedRoute.taxiComparison?.isLateNight
        ? ' (심야 30% 할증 반영)'
        : '';
      parts.push(
        `성남 중형택시 예상 요금은 약 ${comparison.taxiFareKrw.toLocaleString('ko-KR')}원(약 ${comparison.taxiMin}분)으로, 버스(${comparison.busFareKrw.toLocaleString('ko-KR')}원) 이용 시 ${comparison.savingsKrw.toLocaleString('ko-KR')}원을 절약할 수 있습니다${nightNote}.`
      );
    }
  } else if (routeIntent.asksRoute && routeIntent.destInput) {
    parts.push(
      `요청하신 구간(${routeIntent.originInput?.stationName || '출발지'} → ${routeIntent.destInput?.stationName || '도착지'})의 직통·환승 노선을 분당 핵심 정류장 기준으로 확인해 보시려면 출발지·도착지 정류장을 지정해 주세요.`
    );
  }

  if (stationGuidance) {
    parts.push(`[정류장 안내] ${stationGuidance.messageKo}`);
  }

  if (targetStation && topArrivals.length > 0) {
    const arrivalText = topArrivals
      .map(
        (item) =>
          `${item.routeName}번(${item.etaText}${item.extras ? `, ${item.extras}` : ''})`
      )
      .join(', ');
    parts.push(
      `${targetStation.stationName} 기준${isSimulatedArrivals ? ' (참고 시간표/모의 기준)' : ''} 가장 빠른 버스는 ${arrivalText}입니다.`
    );
  } else if (mentionedRoutes.length > 0) {
    const r = mentionedRoutes[0];
    parts.push(
      `${r.routeName}번은 ${r.startStationName || '기점'}에서 ${r.endStationName || '종점'} 구간을 운행하며${r.upFirstTime ? ` 첫차 ${r.upFirstTime} · 막차 ${r.upLastTime}` : ''}${r.peekAlloc ? `, 배차 간격은 평시 ${r.peekAlloc}~${r.nPeekAlloc || r.peekAlloc}분입니다.` : '.'}`
    );
  }

  if (parts.length === 0) {
    parts.push(
      '분당·성남 버스 실시간 도착 정보, 정류장 간 직통/환승 경로 탐색, 그리고 성남시 택시 예상 요금 비교를 도와드릴 수 있습니다. 예: "야탑역에서 판교역까지 어떻게 가?", "서현역 가장 빠른 버스 알려줘".'
    );
  }

  return parts.join(' ');
}

export function buildLocalAiAssistantPayload({ query = '', context = {} } = {}) {
  const bundle = buildAiGroundingBundle({ query, context });
  const answerKo = buildLocalSmartAnswerKo(bundle);

  return {
    mode: 'LOCAL_SMART',
    isFallbackMode: true,
    modeNoticeKo: LOCAL_SMART_MODE_NOTICE_KO,
    answerKo,
    highlights: bundle.highlights,
    comparison: bundle.comparison,
    recommendedRoute: bundle.recommendedRoute,
    actions: bundle.actions,
  };
}
