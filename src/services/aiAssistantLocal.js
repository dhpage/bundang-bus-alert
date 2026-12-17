import { AIRPORT_NOTICE, isAirportQuery, isBlockedRoute, isBlockedTrip, isAirportStation } from './transitPolicy.js';
import {
  formatRouteTime,
  NO_RUNNING_BUS_KO,
  SCHEDULE_UNAVAILABLE_KO,
  toRouteKstIso,
} from '../engine/routeTime.js';

// Only server-verified route plans and GBIS arrivals may be used as evidence.
export const LOCAL_SMART_MODE_NOTICE_KO = '실제 버스 경로 확인 결과';

export const DEFAULT_TAXI_SUGGESTED_PROMPTS = Object.freeze([
  '야탑역에서 판교역 택시 vs 버스 비교',
  '야탑역에서 서현역 택시 vs 버스 비교',
  '서현역에서 미금역 택시 vs 버스 비교',
]);

export const DEFAULT_GENERAL_SUGGESTED_PROMPTS = Object.freeze([
  '야탑역에서 서현역 직통 버스 알려줘',
  '야탑역에서 판교역 택시 vs 버스 비교',
  '가장 빨리 오는 버스 추천',
]);

const STOPWORDS = new Set([
  '가장',
  '제일',
  '젤',
  '빨리',
  '빠른',
  '빠르게',
  '최단',
  '최저',
  '최소',
  '직통',
  '환승',
  '버스',
  '택시',
  '택시비',
  '경로',
  '요금',
  '비교',
  '비교해',
  '추천',
  '알려줘',
  '알려주세요',
  '찾아줘',
  '보여줘',
  '지금',
  '현재',
  '오늘',
  '혹시',
  '바로',
  '곧',
  '먼저',
  '어디',
  '무슨',
  '몇번',
  '어떻게',
  '가는',
  '오는',
  '타는',
  '도착',
  '시간',
  '분',
  '정도',
  '길',
  '법',
  '방법',
  '노선',
  'vs',
  '정류장',
]);

const CURRENT_LOC_RE =
  /^(?:여기|여기서|여기에서|현위치|현재위치|현재\s*위치|내위치|내\s*위치|이곳|현재\s*정류장|선택\s*정류장)$/;

const ARRIVAL_INTENT_RE =
  /(?:가장|제일|젤)\s*(?:빨리|빠르게|먼저)\s*(?:오는|도착)|곧\s*(?:오는|도착)|바로\s*(?:오는|탈\s*수\s*있는)|몇\s*분\s*(?:뒤|후|남)|도착\s*(?:예정|시간|정보|버스)|언제\s*(?:와|오나|도착)/;

const TAXI_INTENT_RE =
  /택시|택시비|요금\s*비교|버스\s*vs\s*택시|택시\s*vs\s*버스|비교해|얼마\s*차이|얼마\s*절약/i;

function cleanStr(val) {
  return val === null || val === undefined ? '' : String(val).trim();
}

function toFiniteCoord(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) && num !== 0 ? num : null;
}

function sanitizeEndpointRef(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const stationId = cleanStr(raw.stationId || raw.id);
  const stationName = cleanStr(raw.stationName || raw.name || raw.query);
  const lat = toFiniteCoord(raw.position?.lat ?? raw.lat);
  const lng = toFiniteCoord(raw.position?.lng ?? raw.lng);
  if (!stationId && !stationName && (lat === null || lng === null)) return null;
  return {
    ...(stationId ? { stationId } : {}),
    ...(stationName ? { stationName } : {}),
    ...(lat !== null && lng !== null ? { lat, lng } : {}),
  };
}

function cleanPlaceToken(raw) {
  let token = cleanStr(raw).replace(/\s+/g, ' ');
  if (!token) return { text: '', isCurrentLocation: false };

  token = token.replace(/^(?:지금|현재|오늘|혹시|만약|그냥)\s+/g, '').trim();
  if (CURRENT_LOC_RE.test(token)) {
    return { text: token, isCurrentLocation: true };
  }

  token = token
    .replace(/(?:에서|부터|까지|으로)$/g, '')
    .replace(/(?<=역|터미널|정류장|사거리|학교|병원|구청|시청|마을|아파트)(?:가는|오는|까지|으로|로|에|직통)$/g, '')
    .replace(/\s+(?:가는|오는|타는|직통|버스|경로|노선|추천|알려줘|알려주세요|비교|길|법|vs)$/gi, '')
    .trim();

  if (!token) return { text: '', isCurrentLocation: false };
  if (CURRENT_LOC_RE.test(token)) {
    return { text: token, isCurrentLocation: true };
  }
  if (STOPWORDS.has(token.toLowerCase()) || /^\d+(?:-\d+)?번?$/.test(token)) {
    return { text: '', isCurrentLocation: false };
  }
  return { text: token, isCurrentLocation: false };
}

function resolveContextCurrentOrigin(context = {}) {
  const loc = context?.userLocation;
  const locLat = toFiniteCoord(loc?.lat);
  const locLng = toFiniteCoord(loc?.lng);
  if (locLat !== null && locLng !== null) {
    return {
      origin: { lat: locLat, lng: locLng, basisType: 'USER_LOCATION' },
      basisLabelKo: '현재 GPS 위치 기준',
    };
  }

  const sel = context?.selectedStation;
  const selId = cleanStr(sel?.stationId || sel?.id);
  const selName = cleanStr(sel?.stationName || sel?.name);
  const selLat = toFiniteCoord(sel?.position?.lat ?? sel?.lat);
  const selLng = toFiniteCoord(sel?.position?.lng ?? sel?.lng);
  if (selId || selName || (selLat !== null && selLng !== null)) {
    return {
      origin: {
        ...(selId ? { stationId: selId } : {}),
        ...(selName ? { stationName: selName } : {}),
        ...(selLat !== null && selLng !== null ? { lat: selLat, lng: selLng } : {}),
        expandAroundSelected: true,
        basisType: 'SELECTED_STATION',
      },
      basisLabelKo: selName ? `선택된 정류장(${selName}) 기준` : '선택된 정류장 기준',
    };
  }

  const mapCenter = context?.mapCenter;
  const mapLat = toFiniteCoord(mapCenter?.lat);
  const mapLng = toFiniteCoord(mapCenter?.lng);
  if (mapLat !== null && mapLng !== null) {
    return {
      origin: { lat: mapLat, lng: mapLng, basisType: 'MAP_CENTER' },
      basisLabelKo: '현재 지도 중심 위치 기준',
    };
  }

  return { origin: null, basisLabelKo: null };
}

/**
 * Parses natural language query and client context into a structured transit intent.
 */
export function parseAssistantRouteIntent(query = '', context = {}, nowMs = Date.now()) {
  const queryText = String(query || '').trim().replace(/\s+/g, ' ');
  const isoTime = queryText.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?/i);
  const koreanTime = queryText.match(/(?:(오늘|내일|모레)\s*)?(?:(오전|오후|새벽|아침|저녁|밤)\s*)?(\d{1,2})\s*시(?!간)\s*(?:(\d{1,2})\s*분|(반))?(?:\s*에)?/);
  let departAt = cleanStr(context?.departAt) || isoTime?.[0] || null;
  if (!departAt && koreanTime) {
    const [, relativeDay, period, hourText, minuteText, half] = koreanTime;
    let hour = Number(hourText);
    if (period === '오전' && hour === 12) hour = 0;
    if (['오후', '저녁', '밤'].includes(period) && hour >= 1 && hour <= 11) hour += 12;
    const minute = half ? 30 : Number(minuteText || 0);
    const delta = relativeDay === '모레' ? 2 : relativeDay === '내일' ? 1 : 0;
    const date = toRouteKstIso(nowMs + delta * 86400000).slice(0, 10);
    departAt = `${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+09:00`;
  }
  const matchedTime = isoTime?.[0] || koreanTime?.[0];
  const q = (matchedTime ? queryText.replace(matchedTime, ' ') : queryText).replace(/\s+/g, ' ').trim();
  const wantsTaxiComparison = TAXI_INTENT_RE.test(q);
  const directOnly = /직통|한\s*번에\s*가는|환승\s*없이/.test(q);
  const isArrivalCandidate = ARRIVAL_INTENT_RE.test(q);

  let sortBy = 'FASTEST';
  if (/최저\s*요금|가장\s*싼|제일\s*싼|싼\s*버스|저렴/.test(q)) {
    sortBy = 'LOWEST_FARE';
  } else if (directOnly || /최소\s*환승|환승\s*적/.test(q)) {
    sortBy = 'MIN_TRANSFER';
  }

  const arrowMatch = q.match(
    /([가-힣A-Za-z0-9.\-]+(?:\s+위치)?)\s*(?:->|→|=>)\s*([가-힣A-Za-z0-9.\-]+)(?:\s|$)/
  );
  const fromToMatch =
    arrowMatch ||
    q.match(
      /(?:^|\s)([가-힣A-Za-z0-9.\-]+(?:\s+위치)?)\s*(?:에서|부터|(?<=여기)서)\s*([가-힣A-Za-z0-9.\-]+?)(?:까지|으로|로|에|가는|가려면|\s|$)/
    );

  let origin = null;
  let destination = null;
  let arrivalStationQuery = null;
  let usedCurrentLocationBasis = false;
  let basisLabelKo = null;

  if (fromToMatch) {
    const rawOrigin = cleanPlaceToken(fromToMatch[1]);
    const rawDest = cleanPlaceToken(fromToMatch[2]);

    if (rawDest.text) {
      destination = { stationName: rawDest.text };
      if (rawOrigin.isCurrentLocation || !rawOrigin.text) {
        const ctxOrigin = resolveContextCurrentOrigin(context);
        origin = ctxOrigin.origin;
        basisLabelKo = ctxOrigin.basisLabelKo;
        usedCurrentLocationBasis = true;
      } else {
        origin = { stationName: rawOrigin.text, basisType: 'EXPLICIT_ORIGIN' };
        basisLabelKo = `${rawOrigin.text} 출발 기준`;
      }
    } else if (isArrivalCandidate && rawOrigin.text && !rawOrigin.isCurrentLocation) {
      arrivalStationQuery = rawOrigin.text;
    }
  } else if (!isArrivalCandidate) {
    const destOnlyMatch =
      q.match(
        /(?:^|\s)([가-힣A-Za-z0-9.\-]+?)(?:까지|으로|로|에)?\s+(?:가는|가려면|가고\s*싶|도착하는)(?=\s|$)/
      ) || q.match(/^([가-힣A-Za-z0-9.\-]+?)(?:까지|으로)(?=\s|$)/);

    if (destOnlyMatch) {
      const rawDest = cleanPlaceToken(destOnlyMatch[1]);
      if (rawDest.text && !rawDest.isCurrentLocation) {
        destination = { stationName: rawDest.text };
        const ctxOrigin = resolveContextCurrentOrigin(context);
        origin = ctxOrigin.origin;
        basisLabelKo = ctxOrigin.basisLabelKo;
        usedCurrentLocationBasis = true;
      }
    }
  }

  // Arrival query without explicit destination (e.g., "가장 빨리 오는 버스 추천", "야탑역 가장 빨리 오는 버스")
  if (isArrivalCandidate && !destination) {
    if (!arrivalStationQuery) {
      const stripped = q
        .replace(ARRIVAL_INTENT_RE, ' ')
        .replace(/(?:^|\s)(?:추천|알려줘|알려주세요|보여줘|버스|정류장|에서|지금|현재)(?=\s|$)/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (stripped) {
        const cand = cleanPlaceToken(stripped.split(' ')[0]);
        if (cand.text && !cand.isCurrentLocation) {
          arrivalStationQuery = cand.text;
        }
      }
    }
    return {
      intentType: 'FASTEST_ARRIVAL',
      origin: null,
      destination: null,
      arrivalStationQuery,
      sortBy,
      directOnly: false,
      wantsTaxiComparison: false,
      usedCurrentLocationBasis: false,
      basisLabelKo: arrivalStationQuery ? `${arrivalStationQuery} 정류장 기준` : null,
      departAt,
    };
  }

  // Taxi vs bus without query endpoints: inspect only sanitized endpoints from activeRoutePlan/routeCandidates[0]
  if (wantsTaxiComparison && (!origin || !destination)) {
    const activePlan = context?.activeRoutePlan;
    const firstCandidate = Array.isArray(context?.routeCandidates) ? context.routeCandidates[0] : null;
    const refOrigin = sanitizeEndpointRef(activePlan?.origin || firstCandidate?.origin);
    const refDest = sanitizeEndpointRef(activePlan?.destination || firstCandidate?.destination);
    if (refOrigin && refDest) {
      origin = { ...refOrigin, basisType: 'ACTIVE_ROUTE' };
      destination = refDest;
      basisLabelKo = `${refOrigin.stationName || '선택 출발지'} → ${refDest.stationName || '선택 도착지'} 기준`;
    }
  }

  let intentType = 'ROUTE_QUERY';
  if (wantsTaxiComparison) {
    intentType = 'TAXI_VS_BUS';
  } else if (usedCurrentLocationBasis) {
    intentType = 'ROUTE_FROM_CURRENT';
  } else if (directOnly) {
    intentType = 'ROUTE_DIRECT';
  }

  return {
    intentType,
    origin,
    destination,
    arrivalStationQuery: null,
    sortBy,
    directOnly,
    wantsTaxiComparison,
    usedCurrentLocationBasis,
    basisLabelKo,
    departAt,
  };
}

function buildRouteSuggestedPrompts({ query = '', originName = '', destName = '', intentType = '' } = {}) {
  const candidates = [];
  if (originName && destName) {
    if (intentType !== 'TAXI_VS_BUS') {
      candidates.push(`${originName}에서 ${destName} 택시 vs 버스 비교`);
    }
    if (intentType !== 'ROUTE_DIRECT') {
      candidates.push(`${originName}에서 ${destName} 직통 버스 알려줘`);
    }
    candidates.push(`${originName}에서 가장 빨리 오는 버스 추천`);
  }
  for (const fallbackPrompt of DEFAULT_GENERAL_SUGGESTED_PROMPTS) {
    if (!candidates.includes(fallbackPrompt)) {
      candidates.push(fallbackPrompt);
    }
  }
  return candidates.filter((p) => p !== query).slice(0, 3);
}

/**
 * Builds verified grounding bundle, summary badges, actions, and suggested prompts.
 */
export function buildAiGroundingBundle({
  query = '',
  plan = null,
  intent = null,
  fastestArrivals = null,
  basisLabelKo = null,
  failureCode = null,
} = {}) {
  if (Array.isArray(fastestArrivals)) fastestArrivals = fastestArrivals.filter(a => !isAirportStation(a) && !isBlockedRoute(a));
  const rawCandidates = Array.isArray(plan?.candidates) ? plan.candidates.filter(c => !isBlockedTrip(c)) : [];
  const directCandidates = rawCandidates.filter((c) => c.type === 'DIRECT');

  let effectiveFailureCode = failureCode || null;
  let orderedCandidates = rawCandidates;

  if (intent?.directOnly) {
    if (directCandidates.length > 0) {
      orderedCandidates = [
        ...directCandidates,
        ...rawCandidates.filter((c) => c.type !== 'DIRECT'),
      ];
    } else if (rawCandidates.length > 0 && !effectiveFailureCode) {
      effectiveFailureCode = 'NO_DIRECT_ROUTE_FALLBACK_TRANSFER';
    }
  }

  const recommendedRoute = orderedCandidates[0] || null;
  const busLegs = recommendedRoute?.legs?.filter((leg) => leg.mode === 'BUS') || [];
  const firstBusLeg = busLegs[0] || null;

  const resolvedBasisLabel =
    basisLabelKo ||
    intent?.basisLabelKo ||
    (plan?.origin?.name && intent?.usedCurrentLocationBasis ? `${plan.origin.name} 인근 기준` : null);

  const highlights = [];
  if (recommendedRoute) {
    const routeChain = busLegs.map((leg) => `${leg.routeName}번`).join(' → ');
    const firstBoard = firstBusLeg?.boardStation?.stationName;
    const lastAlight = busLegs[busLegs.length - 1]?.alightStation?.stationName;
    highlights.push(
      `추천 경로: ${routeChain}${firstBoard && lastAlight ? ` (${firstBoard} → ${lastAlight})` : ''}`
    );
    if (intent?.directOnly && directCandidates.length > 1) {
      const otherDirects = directCandidates
        .slice(0, 4)
        .map((c) => {
          const leg = c.legs?.find((l) => l.mode === 'BUS');
          return leg ? `${leg.routeName}번(약 ${c.totalDurationMin}분)` : null;
        })
        .filter(Boolean);
      if (otherDirects.length > 1) {
        highlights.push(`이용 가능한 직통 노선: ${otherDirects.join(', ')}`);
      }
    }
    if (firstBusLeg?.isRealtimeWait && Number.isFinite(firstBusLeg.waitSec)) {
      const waitMin = Math.max(1, Math.ceil(firstBusLeg.waitSec / 60));
      highlights.push(`실시간 첫 차 대기: ${firstBoard || '출발 정류장'} 약 ${waitMin}분 후 도착 예정`);
    }
    if (recommendedRoute.transferStation?.stationName) {
      highlights.push(`환승 정류장: ${recommendedRoute.transferStation.stationName}`);
    }
  } else if (Array.isArray(fastestArrivals) && fastestArrivals.length > 0) {
    for (const arr of fastestArrivals.slice(0, 3)) {
      const stopText = arr.locationNo ? `, ${arr.locationNo}정거장 전` : '';
      highlights.push(`${arr.routeName}번 (${arr.stationName}) · 약 ${arr.etaMin}분 후 도착${stopText}`);
    }
  }

  const actions = [];
  const seenActionKeys = new Set();

  if (plan?.origin && plan?.destination && recommendedRoute) {
    actions.push({
      type: 'PLAN_ROUTE',
      label: `${plan.origin.name} → ${plan.destination.name} 경로 찾기`,
      originQuery: plan.origin.name,
      destinationQuery: plan.destination.name,
      originStation: plan.origin,
      destinationStation: plan.destination,
    });
  }

  const routeActionsSource =
    intent?.directOnly && directCandidates.length > 1
      ? [...busLegs, ...directCandidates.slice(1, 3).flatMap((c) => c.legs?.filter((l) => l.mode === 'BUS') || [])]
      : busLegs;

  for (const leg of routeActionsSource) {
    if (!leg?.routeId || seenActionKeys.has(`ROUTE:${leg.routeId}`)) continue;
    seenActionKeys.add(`ROUTE:${leg.routeId}`);
    actions.push({
      type: 'SELECT_ROUTE',
      label: `${leg.routeName}번 노선 보기`,
      routeId: leg.routeId,
      routeName: leg.routeName,
    });
  }

  if (firstBusLeg?.boardStation?.stationId) {
    const st = firstBusLeg.boardStation;
    actions.push({
      type: 'SELECT_STATION',
      label: `${st.stationName} 정류장 보기`,
      stationId: st.stationId,
      stationName: st.stationName,
      position: st.position || null,
    });
  } else if (Array.isArray(fastestArrivals) && fastestArrivals.length > 0) {
    const topArr = fastestArrivals[0];
    if (topArr.stationId) {
      actions.push({
        type: 'SELECT_STATION',
        label: `${topArr.stationName} 정류장 보기`,
        stationId: topArr.stationId,
        stationName: topArr.stationName,
        position: topArr.stationPosition || null,
      });
    }
    for (const arr of fastestArrivals.slice(0, 3)) {
      if (!arr.routeId || seenActionKeys.has(`ROUTE:${arr.routeId}`)) continue;
      seenActionKeys.add(`ROUTE:${arr.routeId}`);
      actions.push({
        type: 'SELECT_ROUTE',
        label: `${arr.routeName}번 노선 보기`,
        routeId: arr.routeId,
        routeName: arr.routeName,
      });
    }
  }

  const taxi = recommendedRoute?.taxiComparison;
  const comparison = taxi
    ? {
        busFareKrw: recommendedRoute.busFareKrw?.adult ?? taxi.busFareAdultKrw,
        taxiFareKrw: taxi.estimatedTaxiFareKrw,
        savingsKrw: taxi.savingsAdultKrw,
        busMin: recommendedRoute.totalDurationMin,
        taxiMin: taxi.estimatedTaxiDurationMin,
        roadDistanceKm: taxi.roadDistanceKm,
        isLateNight: Boolean(taxi.isLateNight),
      }
    : null;

  const summaryBadges = [];
  if (resolvedBasisLabel) {
    summaryBadges.push({ label: '기준 위치', value: resolvedBasisLabel, tone: 'slate' });
  }
  if (plan?.origin?.name && plan?.destination?.name && recommendedRoute) {
    summaryBadges.push({
      label: '구간',
      value: `${plan.origin.name} → ${plan.destination.name}`,
      tone: 'slate',
    });
  }
  if (recommendedRoute) {
    summaryBadges.push({
      label: recommendedRoute.type === 'DIRECT' ? '직통 노선' : '환승 노선',
      value: busLegs.map((l) => `${l.routeName}번`).join(' → '),
      tone: 'emerald',
    });
    summaryBadges.push({
      label: '예상 소요',
      value: `약 ${recommendedRoute.totalDurationMin}분`,
      tone: 'blue',
    });
    if (firstBusLeg?.isRealtimeWait && Number.isFinite(firstBusLeg.waitSec)) {
      summaryBadges.push({
        label: '실시간 도착',
        value: `약 ${Math.max(1, Math.ceil(firstBusLeg.waitSec / 60))}분 후`,
        tone: 'emerald',
      });
    }
  }
  if (comparison) {
    summaryBadges.push({
      label: '버스 요금',
      value: `${Number(comparison.busFareKrw || 0).toLocaleString('ko-KR')}원`,
      tone: 'slate',
    });
    summaryBadges.push({
      label: '택시 대비',
      value:
        comparison.savingsKrw > 0
          ? `약 ${Number(comparison.savingsKrw).toLocaleString('ko-KR')}원 절약`
          : `택시 약 ${Number(comparison.taxiFareKrw || 0).toLocaleString('ko-KR')}원`,
      tone: 'amber',
    });
  }
  if (!recommendedRoute && Array.isArray(fastestArrivals) && fastestArrivals.length > 0) {
    const top = fastestArrivals[0];
    summaryBadges.push({
      label: '최단 도착',
      value: `${top.routeName}번 · ${top.etaMin}분 후`,
      tone: 'emerald',
    });
    summaryBadges.push({
      label: '승차 정류장',
      value: top.stationName,
      tone: 'slate',
    });
  }

  let suggestedPrompts = [];
  if (intent?.intentType === 'TAXI_VS_BUS' && !recommendedRoute && !effectiveFailureCode) {
    suggestedPrompts = [...DEFAULT_TAXI_SUGGESTED_PROMPTS];
  } else if (recommendedRoute) {
    suggestedPrompts = buildRouteSuggestedPrompts({
      query,
      originName: plan?.origin?.name || '',
      destName: plan?.destination?.name || '',
      intentType: intent?.intentType || '',
    });
  } else {
    suggestedPrompts = DEFAULT_GENERAL_SUGGESTED_PROMPTS.filter((p) => p !== query);
  }

  return {
    query,
    intentType: intent?.intentType || 'ROUTE_QUERY',
    failureCode: effectiveFailureCode,
    basisLabelKo: resolvedBasisLabel,
    originName: plan?.origin?.name || intent?.origin?.stationName || '',
    destName: plan?.destination?.name || intent?.destination?.stationName || '',
    routeCandidates: orderedCandidates,
    departAt: plan?.departAt || null,
    serviceStatus: plan?.serviceStatus || null,
    firstDeparture: plan?.firstDeparture || null,
    taxiAlternative: plan?.taxiAlternative || null,
    directCandidates,
    recommendedRoute,
    fastestArrivals: Array.isArray(fastestArrivals) ? fastestArrivals : [],
    highlights,
    summaryBadges,
    actions,
    comparison,
    suggestedPrompts,
    directOnly: Boolean(intent?.directOnly),
  };
}

/**
 * Formats a concise, grounded Korean response from verified bundle data.
 */
export function buildLocalSmartAnswerKo(bundle) {
  if (isAirportQuery(bundle?.query) || bundle?.failureCode === 'TRANSIT_RESTRICTED') return AIRPORT_NOTICE;
  if (!bundle) {
    return '실제 버스 경로를 확인할 수 없습니다. 출발지와 도착지를 확인해 주세요.';
  }

  if (bundle.failureCode === 'UPSTREAM_ERROR') {
    return '일시적인 경기도 버스정보(GBIS) 응답 지연으로 실시간 경로를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.';
  }

  if (bundle.failureCode === 'INVALID_DEPARTURE_TIME') {
    return '출발 날짜와 시각을 확인해 주세요.';
  }
  if (bundle.serviceStatus === 'SCHEDULE_UNAVAILABLE') return SCHEDULE_UNAVAILABLE_KO;
  if (bundle.serviceStatus === 'OUT_OF_SERVICE') {
    const first = bundle.firstDeparture;
    const taxi = bundle.taxiAlternative;
    const firstText = first ? ` 가장 빠른 첫차는 ${formatRouteTime(first.boardingAt)} ${first.stationName}의 ${first.routeName}번입니다.` : '';
    const taxiText = taxi ? ` 택시 예상 요금은 약 ${taxi.estimatedTaxiFareKrw.toLocaleString('ko-KR')}원(약 ${taxi.estimatedTaxiDurationMin}분)입니다.${taxi.isLateNight ? ' 심야 30% 할증을 반영했습니다.' : ''}` : '';
    return `${NO_RUNNING_BUS_KO}.${firstText}${taxiText}`;
  }

  if (bundle.intentType === 'TAXI_VS_BUS' && !bundle.recommendedRoute && !bundle.failureCode) {
    return '어디에서 어디로 이동하시는지 알려주시면 실시간 버스 요금과 성남시 중형택시 예상 요금을 바로 비교해 드릴게요.';
  }

  if (bundle.intentType === 'FASTEST_ARRIVAL') {
    const arrivals = bundle.fastestArrivals || [];
    if (arrivals.length > 0) {
      const top = arrivals[0];
      const prefix = bundle.basisLabelKo ? `${bundle.basisLabelKo}으로 ` : '';
      const stopInfo = top.locationNo ? `, ${top.locationNo}정거장 전` : '';
      const rest = arrivals
        .slice(1, 3)
        .map((a) => `${a.routeName}번(${a.etaMin}분 후)`)
        .join(', ');
      return (
        `${prefix}가장 빨리 도착하는 버스는 ${top.stationName} 정류장 ${top.routeName}번` +
        `(약 ${top.etaMin}분 후${stopInfo})입니다.` +
        (rest ? ` 이어서 ${rest} 버스가 도착 예정입니다.` : '')
      );
    }
    if (bundle.failureCode === 'STATION_NOT_FOUND') {
      return '기준 정류장이나 현재 위치 정보를 확인하지 못했습니다. 정류장을 선택하거나 정류장 이름(예: 야탑역)과 함께 질문해 주세요.';
    }
    return `${bundle.basisLabelKo ? `${bundle.basisLabelKo} ` : ''}인근 정류장에서 현재 실시간 도착 예정 버스를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.`;
  }

  if (bundle.failureCode === 'STATION_NOT_FOUND') {
    return '요청하신 출발지 또는 도착지 정류장을 확인하지 못했습니다. 정류장 이름(예: 야탑역, 서현역, 판교역)을 다시 확인해 주세요.';
  }

  const route = bundle.recommendedRoute;
  if (!route) {
    if (bundle.failureCode === 'NO_ROUTE_FOUND' && bundle.originName && bundle.destName) {
      return `${bundle.originName}에서 ${bundle.destName}로 가는 직통 또는 1회 환승 버스 경로를 확인하지 못했습니다. 다른 인근 정류장으로 다시 확인해 주세요.`;
    }
    return '실제 버스 경로를 확인할 수 없습니다. 출발지와 도착지를 확인해 주세요.';
  }

  const legs = route.legs.filter((leg) => leg.mode === 'BUS');
  const legText = legs
    .map((leg) => `${leg.routeName}번 (${leg.boardStation?.stationName} → ${leg.alightStation?.stationName})`)
    .join(' → ');
  const taxi = bundle.comparison;

  const prefixParts = [];
  if (bundle.failureCode === 'NO_DIRECT_ROUTE_FALLBACK_TRANSFER') {
    prefixParts.push('직통 노선이 확인되지 않아 1회 환승 경로를 안내합니다.');
  }
  if (bundle.basisLabelKo) {
    prefixParts.push(`${bundle.basisLabelKo} 확인된 경로:`);
  } else {
    prefixParts.push('확인된 경로:');
  }

  let directExtra = '';
  if (bundle.directOnly && Array.isArray(bundle.directCandidates) && bundle.directCandidates.length > 1) {
    const names = bundle.directCandidates
      .slice(0, 4)
      .map((c) => c.legs?.find((l) => l.mode === 'BUS')?.routeName)
      .filter(Boolean);
    const uniqueNames = [...new Set(names)];
    if (uniqueNames.length > 1) {
      directExtra = ` (직통 노선: ${uniqueNames.map((n) => `${n}번`).join(', ')})`;
    }
  }

  const waitText = legs.filter((leg) => leg.waitSource && Number.isFinite(leg.waitSec)).map((leg, index) => {
    const waitMin = Math.ceil(leg.waitSec / 60);
    const source = leg.isRealtimeWait ? '실시간' : '시간표 기준';
    const stop = index === 0 && route.totalWalkSec > 0 ? '승차 정류장 도착 후 ' : '';
    return `${leg.routeName}번 ${source} ${stop}${waitMin > 0 ? `약 ${waitMin}분 대기` : '곧 승차'}`;
  }).join(', ');
  const arrivalText = route.estimatedArrivalAt ? ` 예상 도착은 ${formatRouteTime(route.estimatedArrivalAt)}입니다.` : '';

  let taxiText = '';
  if (taxi) {
    const busFareStr = Number(taxi.busFareKrw || 0).toLocaleString('ko-KR');
    const taxiFareStr = Number(taxi.taxiFareKrw || 0).toLocaleString('ko-KR');
    if (bundle.intentType === 'TAXI_VS_BUS' && Number(taxi.savingsKrw) > 0) {
      const savingsStr = Number(taxi.savingsKrw).toLocaleString('ko-KR');
      taxiText =
        ` 버스 요금은 ${busFareStr}원, 성남시 중형택시 예상 요금은 약 ${taxiFareStr}원(약 ${taxi.taxiMin}분)으로` +
        ` 버스를 이용하면 약 ${savingsStr}원 절약됩니다.`;
    } else {
      taxiText = ` 버스 요금은 ${busFareStr}원, 택시 예상 요금은 약 ${taxiFareStr}원입니다.`;
    }
  }

  return `${prefixParts.join(' ')} ${legText}${directExtra}.${waitText ? ` ${waitText}.` : ''} 예상 소요 시간은 약 ${route.totalDurationMin}분입니다.${arrivalText}${taxiText}`;
}

export function buildLocalAiAssistantPayload({ query = '', isNetworkFallback = false } = {}) {
  const hasQuery = cleanStr(query).length > 0;
  return {
    mode: 'LOCAL_SMART',
    isFallbackMode: true,
    modeNoticeKo: LOCAL_SMART_MODE_NOTICE_KO,
    intentType: hasQuery ? parseAssistantRouteIntent(query).intentType : 'ROUTE_QUERY',
    failureCode: isNetworkFallback ? 'UPSTREAM_ERROR' : null,
    basisLabelKo: null,
    answerKo: isAirportQuery(query) ? AIRPORT_NOTICE : isNetworkFallback
      ? '서버 응답 지연 또는 네트워크 오류로 실시간 버스 경로를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'
      : buildLocalSmartAnswerKo(null),
    highlights: [],
    summaryBadges: [],
    comparison: null,
    recommendedRoute: null,
    fastestArrivals: [],
    suggestedPrompts: hasQuery ? [...DEFAULT_GENERAL_SUGGESTED_PROMPTS] : [],
    actions: [],
  };
}
