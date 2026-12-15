import { useState } from 'react';
import {
  ArrowRight,
  Bot,
  Bus,
  CarTaxiFront,
  CheckCircle2,
  Compass,
  Loader2,
  MapPin,
  Route as RouteIcon,
  Send,
  Sparkles,
} from 'lucide-react';
import { evaluateCrowdingScore } from '../../engine/crowding.js';
import { findTransitRoutes } from '../../engine/routeFinder.js';
import { compareTaxiAndBus } from '../../engine/taxiFare.js';
import {
  MOCK_ROUTE_CATALOG,
  MOCK_SEONGNAM_STATIONS,
  getMockStationArrivals,
} from '../../services/mockBundangData.js';
import { isNonStopStation } from '../../services/gbisApi.js';

const QUICK_PROMPTS = [
  '여기서 판교역 가는 가장 빠른 경로',
  '지금 택시 vs 버스 비교해 줘',
  '가장 빨리 오는 버스 추천',
  '야탑역에서 서현역 직통 버스 알려줘',
];

const STATION_ALIASES = [
  { keyword: '판교역', stationId: '206000224' },
  { keyword: '판교', stationId: '206000224' },
  { keyword: '서현역', stationId: '206000155' },
  { keyword: '서현', stationId: '206000155' },
  { keyword: '야탑역', stationId: '206000112' },
  { keyword: '야탑', stationId: '206000112' },
  { keyword: '수내역', stationId: '206000161' },
  { keyword: '수내', stationId: '206000161' },
  { keyword: '정자역', stationId: '206000172' },
  { keyword: '정자', stationId: '206000172' },
  { keyword: '미금역', stationId: '206000188' },
  { keyword: '미금', stationId: '206000188' },
  { keyword: '오리역', stationId: '206000196' },
  { keyword: '오리', stationId: '206000196' },
  { keyword: '모란역', stationId: '206000601' },
  { keyword: '모란', stationId: '206000601' },
  { keyword: '이매역', stationId: '206000149' },
  { keyword: '성남시청', stationId: '206000310' },
];

function findMentionedStations(queryText) {
  const text = String(queryText || '');
  const found = [];
  const seenIds = new Set();

  const matches = [];
  for (const alias of STATION_ALIASES) {
    const idx = text.indexOf(alias.keyword);
    if (idx >= 0) {
      const station = MOCK_SEONGNAM_STATIONS.find(
        (s) => s.stationId === alias.stationId && !isNonStopStation(s)
      );
      if (station) matches.push({ idx, station });
    }
  }
  matches.sort((a, b) => a.idx - b.idx);
  for (const m of matches) {
    if (!seenIds.has(m.station.stationId)) {
      seenIds.add(m.station.stationId);
      found.push(m.station);
    }
  }
  return found;
}

function buildLocalSmartReply(query, context = {}) {
  const {
    selectedStation = null,
    route = null,
    arrivals = [],
    routeCandidates = [],
    activeRoutePlan = null,
    userLocation = null,
  } = context;

  const trimmed = String(query || '').trim();
  const mentionedStations = findMentionedStations(trimmed);
  const arrivalsList = Array.isArray(arrivals) && arrivals.length > 0
    ? arrivals
    : selectedStation?.stationId
      ? getMockStationArrivals({ stationId: selectedStation.stationId })
      : getMockStationArrivals({ stationId: '206000155' });

  const isTaxiQuery = /택시|요금|비교|절약/.test(trimmed);
  const isRouteQuery = /경로|가는|직통|환승|에서|까지/.test(trimmed) || mentionedStations.length >= 2;
  const isArrivalQuery = /빨리|도착|추천|저상|붐비|혼잡|버스/.test(trimmed);

  // 1. Route planning / Taxi comparison between origin & destination
  if (isRouteQuery || (isTaxiQuery && (activeRoutePlan || routeCandidates.length > 0 || mentionedStations.length > 0))) {
    let origin = null;
    let destination = null;

    if (mentionedStations.length >= 2) {
      origin = mentionedStations[0];
      destination = mentionedStations[1];
    } else if (mentionedStations.length === 1) {
      destination = mentionedStations[0];
      if (userLocation?.lat && userLocation?.lng) {
        origin = {
          stationId: null,
          stationName: '내 위치',
          position: { lat: Number(userLocation.lat), lng: Number(userLocation.lng) },
        };
      } else if (selectedStation && selectedStation.stationId !== destination.stationId) {
        origin = selectedStation;
      } else {
        origin = MOCK_SEONGNAM_STATIONS.find((s) => s.stationId === '206000155') || MOCK_SEONGNAM_STATIONS[3];
        if (origin.stationId === destination.stationId) {
          origin = MOCK_SEONGNAM_STATIONS.find((s) => s.stationId === '206000112') || origin;
        }
      }
    } else if (activeRoutePlan?.origin && activeRoutePlan?.destination) {
      origin = activeRoutePlan.origin;
      destination = activeRoutePlan.destination;
    } else {
      origin = selectedStation || MOCK_SEONGNAM_STATIONS.find((s) => s.stationId === '206000112');
      destination = MOCK_SEONGNAM_STATIONS.find(
        (s) => s.stationId === (origin?.stationId === '206000224' ? '206000155' : '206000224')
      );
    }

    const candidates =
      activeRoutePlan && !mentionedStations.length
        ? [activeRoutePlan]
        : routeCandidates.length > 0 && !mentionedStations.length
          ? routeCandidates
          : findTransitRoutes({
              origin,
              destination,
              routesCatalog: Object.values(MOCK_ROUTE_CATALOG),
              stationsCatalog: MOCK_SEONGNAM_STATIONS,
              sortBy: 'FASTEST',
              maxResults: 3,
            });

    const best = candidates[0] || null;
    if (best) {
      const busMin = Math.max(1, Math.round((best.totalDurationSec || 600) / 60));
      const comp = best.taxiComparison || compareTaxiAndBus({
        legs: best.legs,
        straightDistanceMeters: best.totalDistanceMeters || 2500,
        busDurationSec: best.totalDurationSec || 600,
      });
      const busLeg = (best.legs || []).find((l) => l.mode === 'BUS');
      const highlights = [
        `추천 경로: ${best.summaryKo}`,
        `버스 ${comp.busFareAdultKrw.toLocaleString('ko-KR')}원 vs 택시 약 ${comp.estimatedTaxiFareKrw.toLocaleString('ko-KR')}원 (${comp.savingsAdultKrw > 0 ? `약 ${comp.savingsAdultKrw.toLocaleString('ko-KR')}원 절약` : '비슷한 요금'})`,
        `택시 예상 소요 약 ${comp.estimatedTaxiDurationMin}분 · 버스 예상 소요 약 ${busMin}분`,
      ];

      const actions = [
        {
          type: 'PLAN_ROUTE',
          label: `${origin?.stationName || '출발지'} → ${destination?.stationName || '도착지'} 경로 열기`,
          originQuery: origin?.stationName || '출발지',
          destinationQuery: destination?.stationName || '도착지',
          originStation: origin,
          destinationStation: destination,
        },
      ];
      if (busLeg?.routeId) {
        actions.push({
          type: 'SELECT_ROUTE',
          label: `${busLeg.routeName}번 노선 보기`,
          routeId: busLeg.routeId,
          routeName: busLeg.routeName,
        });
      }
      if (destination?.position) {
        actions.push({
          type: 'PAN_MAP',
          label: `${destination.stationName} 지도 보기`,
          position: destination.position,
          zoom: 15.5,
        });
      }

      return {
        mode: 'LOCAL_SMART',
        isFallbackMode: true,
        modeNoticeKo: '스마트 로컬 분석 모드 (실시간 도착·경로·택시비 데이터 기반)',
        answerKo: `${origin?.stationName || '출발지'}에서 ${destination?.stationName || '도착지'}까지는 ${best.summaryKo} 경로가 가장 효율적입니다. 버스 요금 ${comp.busFareAdultKrw.toLocaleString('ko-KR')}원으로 예상 택시비(약 ${comp.estimatedTaxiFareKrw.toLocaleString('ko-KR')}원) 대비 약 ${Math.max(0, comp.savingsAdultKrw).toLocaleString('ko-KR')}원을 절약할 수 있습니다.`,
        highlights,
        comparison: {
          busFareKrw: comp.busFareAdultKrw,
          taxiFareKrw: comp.estimatedTaxiFareKrw,
          savingsKrw: comp.savingsAdultKrw,
          busMin,
          taxiMin: comp.estimatedTaxiDurationMin,
        },
        recommendedRoute: best,
        actions,
      };
    }
  }

  // 2. Arrival / fastest / comfort bus recommendation
  if (isArrivalQuery || arrivalsList.length > 0) {
    const running = arrivalsList
      .filter((a) => a?.firstBus && Number.isFinite(Number(a.firstBus.rawEtaSec)))
      .sort((a, b) => Number(a.firstBus.rawEtaSec) - Number(b.firstBus.rawEtaSec));

    if (running.length > 0) {
      const top = running[0];
      const mins = Math.max(1, Math.round(Number(top.firstBus.rawEtaSec) / 60));
      const crowding = evaluateCrowdingScore({
        crowding: top.firstBus.crowding,
        remainSeats: top.firstBus.remainSeats,
        isLowFloor: top.firstBus.isLowFloor,
      });
      const stationLabel = selectedStation?.stationName || top.stationName || '서현역.AK플라자';

      const highlights = running.slice(0, 3).map((item) => {
        const etaMin = Math.max(1, Math.round(Number(item.firstBus.rawEtaSec) / 60));
        return `${item.routeName}번 · 약 ${etaMin}분 후 도착 (${item.firstBus.stopsAway ?? '?'}정거장 전${item.firstBus.isLowFloor ? ' · 저상' : ''})`;
      });

      const actions = [
        {
          type: 'SELECT_ROUTE',
          label: `${top.routeName}번 노선 보기`,
          routeId: top.routeId,
          routeName: top.routeName,
        },
      ];
      if (selectedStation?.stationId || top.stationId) {
        actions.push({
          type: 'SELECT_STATION',
          label: `${stationLabel} 도착 보기`,
          stationId: selectedStation?.stationId || top.stationId,
          stationName: stationLabel,
          position: selectedStation?.position || null,
        });
      }

      return {
        mode: 'LOCAL_SMART',
        isFallbackMode: true,
        modeNoticeKo: '스마트 로컬 분석 모드 (실시간 도착·경로·택시비 데이터 기반)',
        answerKo: `${stationLabel} 기준 가장 빨리 오는 버스는 ${top.routeName}번(약 ${mins}분 후 도착)입니다. 쾌적도 분석: ${crowding.badgeLabel || '원활'}${top.firstBus.isLowFloor ? ' · 저상버스' : ''}.`,
        highlights,
        comparison: null,
        recommendedRoute: null,
        actions,
      };
    }
  }

  return {
    mode: 'LOCAL_SMART',
    isFallbackMode: true,
    modeNoticeKo: '스마트 로컬 분석 모드 (실시간 도착·경로·택시비 데이터 기반)',
    answerKo: route?.routeName
      ? `현재 ${route.routeName}번 노선을 보고 계십니다. 출발지와 도착지 정류장을 함께 말씀해 주시면 직통·환승 경로와 택시비 비교까지 바로 계산해 드립니다.`
      : '분당·성남 버스 경로 탐색, 실시간 도착 추천, 예상 택시비 vs 버스비 비교를 바로 도와드릴 수 있습니다. 위 추천 질문을 누르거나 궁금한 구간을 입력해 주세요.',
    highlights: [
      '예: "야탑역에서 판교역 가는 가장 빠른 경로"',
      '예: "서현역에서 미금역 직통 버스 알려줘"',
    ],
    comparison: null,
    recommendedRoute: null,
    actions: [
      {
        type: 'PLAN_ROUTE',
        label: '야탑역 → 판교역 경로 찾기',
        originQuery: '야탑역.종합버스터미널',
        destinationQuery: '판교역남편',
        originStation: MOCK_SEONGNAM_STATIONS.find((s) => s.stationId === '206000112'),
        destinationStation: MOCK_SEONGNAM_STATIONS.find((s) => s.stationId === '206000224'),
      },
    ],
  };
}

function normalizeAssistantResponse(raw) {
  const payload = raw?.data && typeof raw.data === 'object' ? raw.data : raw;
  if (!payload || typeof payload !== 'object') return null;
  const mode = payload.mode || 'LOCAL_SMART';
  const isFallbackMode =
    payload.isFallbackMode !== undefined ? Boolean(payload.isFallbackMode) : mode === 'LOCAL_SMART';
  return {
    mode,
    isFallbackMode,
    modeNoticeKo:
      payload.modeNoticeKo ||
      (isFallbackMode
        ? '스마트 로컬 분석 모드 (실시간 도착·경로·택시비 데이터 기반)'
        : 'Gemini AI 실시간 분석'),
    answerKo: payload.answerKo || '',
    highlights: Array.isArray(payload.highlights) ? payload.highlights : [],
    comparison: payload.comparison || null,
    recommendedRoute: payload.recommendedRoute || null,
    actions: Array.isArray(payload.actions) ? payload.actions : [],
  };
}

export function AiAssistantPanel({
  selectedStation = null,
  route = null,
  arrivals = [],
  routeCandidates = [],
  activeRoutePlan = null,
  userLocation = null,
  onAskAssistant = null,
  onExecuteAction = null,
  onOpenRoutePlan = null,
  onSelectStation = null,
  onSelectRoute = null,
  onPanMap = null,
  className = '',
}) {
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [lastQuery, setLastQuery] = useState('');
  const [response, setResponse] = useState(() =>
    buildLocalSmartReply('지금 가장 빨리 오는 버스와 추천 경로 요약', {
      selectedStation,
      route,
      arrivals,
      routeCandidates,
      activeRoutePlan,
      userLocation,
    })
  );

  async function submitQuery(questionText) {
    const trimmed = String(questionText || '').trim();
    if (!trimmed || isLoading) return;

    setLastQuery(trimmed);
    setInputValue('');
    setIsLoading(true);

    const context = {
      selectedStation,
      selectedRoute: route,
      route,
      arrivals,
      routeCandidates,
      activeRoutePlan,
      userLocation,
      departAt: new Date().toISOString(),
    };

    try {
      let normalized = null;
      if (typeof onAskAssistant === 'function') {
        try {
          const remote = await onAskAssistant({ query: trimmed, context });
          normalized = normalizeAssistantResponse(remote);
        } catch {
          normalized = null;
        }
      }

      if (!normalized || !normalized.answerKo) {
        normalized = buildLocalSmartReply(trimmed, {
          selectedStation,
          route,
          arrivals,
          routeCandidates,
          activeRoutePlan,
          userLocation,
        });
      }

      setResponse(normalized);
    } finally {
      setIsLoading(false);
    }
  }

  function handleActionClick(action) {
    if (!action) return;
    if (typeof onExecuteAction === 'function') {
      onExecuteAction(action);
      return;
    }

    if (action.type === 'PLAN_ROUTE') {
      onOpenRoutePlan?.(action);
    } else if (action.type === 'SELECT_STATION') {
      onSelectStation?.(
        {
          stationId: action.stationId,
          stationName: action.stationName,
          position: action.position || null,
        },
        'assistant'
      );
    } else if (action.type === 'SELECT_ROUTE') {
      onSelectRoute?.(action.routeId, action);
    } else if (action.type === 'PAN_MAP') {
      onPanMap?.(action.position, action.zoom);
    }
  }

  const isLocalMode = response?.isFallbackMode || response?.mode === 'LOCAL_SMART';

  return (
    <section
      aria-labelledby="ai-assistant-panel-title"
      className={`bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden ${className}`}
    >
      {/* 헤더 */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 text-white px-4 py-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
            <Bot className="w-4.5 h-4.5 text-emerald-300" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 id="ai-assistant-panel-title" className="text-sm font-bold tracking-tight">
                AI 교통 비서
              </h2>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                  isLocalMode
                    ? 'bg-amber-400/20 text-amber-200 border-amber-300/30'
                    : 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30'
                }`}
              >
                <Sparkles className="w-3 h-3" aria-hidden="true" />
                <span>{isLocalMode ? '스마트 로컬 분석 모드' : 'Gemini AI 연결됨'}</span>
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5 break-words">
              {response?.modeNoticeKo || '실시간 도착·경로 탐색·택시비 비교 기반 안내'}
            </p>
          </div>
        </div>
      </div>

      <div className="p-4 space-y-3.5">
        {/* 빠른 추천 질문 칩 */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-bold text-slate-600">빠른 추천 질문</p>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => submitQuery(prompt)}
                disabled={isLoading}
                className="text-left text-[11px] font-semibold px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-800 transition cursor-pointer disabled:opacity-50"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>

        {/* 자유 자연어 입력창 */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitQuery(inputValue);
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="예: 야탑역에서 판교역 가는 가장 빠른 버스 알려줘"
            aria-label="AI 교통 비서 질문 입력"
            className="flex-1 min-w-0 h-10 px-3.5 rounded-xl border border-slate-200 bg-slate-50/70 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 transition"
          />
          <button
            type="submit"
            disabled={isLoading || !inputValue.trim()}
            aria-label="AI 질문 전송"
            className="h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>전송</span>
          </button>
        </form>

        {/* 브리핑 응답 카드 */}
        {isLoading ? (
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-4 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" aria-hidden="true" />
            <span>분당 실시간 노선·도착·요금 데이터를 분석 중입니다...</span>
          </div>
        ) : response ? (
          <div className="rounded-xl bg-slate-50 border border-slate-200/90 p-3.5 space-y-3">
            {lastQuery && (
              <p className="text-[11px] font-semibold text-slate-500">
                질문: &ldquo;{lastQuery}&rdquo;
              </p>
            )}

            <p className="text-xs sm:text-sm text-slate-800 leading-relaxed font-medium break-words">
              {response.answerKo}
            </p>

            {response.highlights?.length > 0 && (
              <ul className="space-y-1">
                {response.highlights.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-1.5 text-xs text-slate-700">
                    <CheckCircle2
                      className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span className="break-words">{item}</span>
                  </li>
                ))}
              </ul>
            )}

            {response.comparison && (
              <div className="rounded-xl bg-white border border-slate-200 p-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <CarTaxiFront className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                  <span>
                    버스 {Number(response.comparison.busFareKrw || 0).toLocaleString('ko-KR')}원 vs 택시 약{' '}
                    {Number(response.comparison.taxiFareKrw || 0).toLocaleString('ko-KR')}원
                  </span>
                </div>
                {Number(response.comparison.savingsKrw) > 0 && (
                  <span className="text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    약 {Number(response.comparison.savingsKrw).toLocaleString('ko-KR')}원 절약
                  </span>
                )}
              </div>
            )}

            {response.actions?.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200/70">
                {response.actions.map((action, idx) => {
                  const Icon =
                    action.type === 'PLAN_ROUTE'
                      ? RouteIcon
                      : action.type === 'SELECT_ROUTE'
                        ? Bus
                        : action.type === 'PAN_MAP'
                          ? Compass
                          : MapPin;
                  return (
                    <button
                      key={`${action.type}-${idx}`}
                      type="button"
                      onClick={() => handleActionClick(action)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 transition cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                      <span>{action.label}</span>
                      <ArrowRight className="w-3 h-3 text-emerald-500 shrink-0" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}

export const AgentPlaceholderPanel = AiAssistantPanel;

export default AiAssistantPanel;
