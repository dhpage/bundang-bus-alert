import { useState, useRef, useEffect } from 'react';
import { formatDirectionLabel } from '../../services/directionLabels.js';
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
const QUICK_PROMPTS = [
  '여기서 판교역 가는 가장 빠른 경로',
  '지금 택시 vs 버스 비교해 줘',
  '가장 빨리 오는 버스 추천',
  '야탑역에서 서현역 직통 버스 알려줘',
];

function normalizeAssistantResponse(raw) {
  const payload = raw?.data && typeof raw.data === 'object' ? raw.data : raw;
  if (!payload || typeof payload !== 'object') return null;
  const mode = payload.mode || 'SERVICE';
  const isFallbackMode =
    payload.isFallbackMode !== undefined ? Boolean(payload.isFallbackMode) : mode === 'LOCAL_SMART';

  const summaryBadges = Array.isArray(payload.summaryBadges)
    ? payload.summaryBadges
        .map((badge) => {
          if (typeof badge === 'string') {
            const text = badge.trim();
            return text ? { label: '', value: text, tone: 'default' } : null;
          }
          if (badge && typeof badge === 'object') {
            const label = String(badge.label || badge.title || '').trim();
            const value = String(badge.value ?? badge.text ?? '').trim();
            const tone = String(badge.tone || 'default').trim();
            if (!label && !value) return null;
            return { label, value, tone };
          }
          return null;
        })
        .filter(Boolean)
    : [];

  const fastestArrivals = Array.isArray(payload.fastestArrivals)
    ? payload.fastestArrivals
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          routeId: item.routeId != null ? String(item.routeId) : null,
          routeName: String(item.routeName || item.routeNo || '').trim(),
          routeType: item.routeType || 'REGULAR',
          etaMin:
            item.etaMin != null && Number.isFinite(Number(item.etaMin))
              ? Number(item.etaMin)
              : item.rawEtaSec != null && Number.isFinite(Number(item.rawEtaSec))
                ? Math.max(1, Math.ceil(Number(item.rawEtaSec) / 60))
                : null,
          stopsAway:
            item.stopsAway != null && Number.isFinite(Number(item.stopsAway))
              ? Number(item.stopsAway)
              : null,
          stationId: item.stationId != null ? String(item.stationId) : null,
          stationName: String(item.stationName || '').trim(),
          directionLabel: formatDirectionLabel(item.directionLabel || item.nextStationName),
        }))
        .filter((item) => item.routeName || item.stationName)
    : [];

  const suggestedPrompts = Array.isArray(payload.suggestedPrompts)
    ? Array.from(
        new Set(
          payload.suggestedPrompts
            .map((p) =>
              typeof p === 'string' ? p.trim() : String(p?.prompt || p?.label || '').trim()
            )
            .filter(Boolean)
        )
      )
    : [];

  return {
    mode,
    isFallbackMode,
    modeNoticeKo:
      payload.modeNoticeKo ||
      (isFallbackMode
        ? '서비스 분석 안내'
        : 'Gemini AI 실시간 분석'),
    intentType: payload.intentType || null,
    failureCode: payload.failureCode || null,
    basisLabelKo: typeof payload.basisLabelKo === 'string' ? payload.basisLabelKo.trim() : '',
    answerKo: payload.answerKo || '',
    highlights: Array.isArray(payload.highlights) ? payload.highlights : [],
    summaryBadges,
    comparison: payload.comparison || null,
    recommendedRoute: payload.recommendedRoute || null,
    fastestArrivals,
    suggestedPrompts,
    actions: Array.isArray(payload.actions) ? payload.actions : [],
  };
}

function buildDisplaySummaryBadges(response) {
  if (!response) return [];
  if (Array.isArray(response.summaryBadges) && response.summaryBadges.length > 0) {
    return response.summaryBadges;
  }

  const badges = [];
  if (response.basisLabelKo) {
    badges.push({ label: '기준', value: response.basisLabelKo, tone: 'slate' });
  }

  const rec = response.recommendedRoute;
  if (rec && typeof rec === 'object') {
    const busLegs = Array.isArray(rec.legs)
      ? rec.legs.filter((leg) => leg && leg.mode === 'BUS')
      : [];
    const originName =
      busLegs[0]?.boardStation?.stationName ||
      rec.origin?.stationName ||
      rec.origin?.name ||
      '';
    const destName =
      busLegs[busLegs.length - 1]?.alightStation?.stationName ||
      rec.destination?.stationName ||
      rec.destination?.name ||
      '';
    if (originName && destName) {
      badges.push({ label: '구간', value: `${originName} → ${destName}`, tone: 'slate' });
    }
    if (busLegs.length > 0) {
      const routeNames = busLegs
        .map((leg) => String(leg.routeName || '').trim())
        .filter(Boolean)
        .map((name) => (name.endsWith('번') ? name : `${name}번`))
        .join(' → ');
      if (routeNames) {
        badges.push({ label: '추천 노선', value: routeNames, tone: 'emerald' });
      }
    }
    if (Number.isFinite(Number(rec.totalDurationMin)) && Number(rec.totalDurationMin) > 0) {
      badges.push({
        label: '예상 소요',
        value: `약 ${Math.round(Number(rec.totalDurationMin))}분`,
        tone: 'sky',
      });
    }
  }

  const comp = response.comparison;
  if (comp && typeof comp === 'object') {
    if (Number(comp.savingsKrw) > 0) {
      badges.push({
        label: '택시 대비',
        value: `약 ${Number(comp.savingsKrw).toLocaleString('ko-KR')}원 절약`,
        tone: 'amber',
      });
    } else if (Number(comp.taxiFareKrw) > 0) {
      badges.push({
        label: '택시 예상',
        value: `약 ${Number(comp.taxiFareKrw).toLocaleString('ko-KR')}원`,
        tone: 'amber',
      });
    }
  }

  return badges;
}

const SUMMARY_BADGE_TONES = {
  emerald: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  amber: 'bg-amber-50 border-amber-200 text-amber-800',
  sky: 'bg-sky-50 border-sky-200 text-sky-800',
  slate: 'bg-white border-slate-200 text-slate-700',
  default: 'bg-white border-slate-200 text-slate-700',
};

export function AiAssistantPanel({
  selectedStation = null,
  route = null,
  arrivals = [],
  routeCandidates = [],
  activeRoutePlan = null,
  userLocation = null,
  mapCenter = null,
  onAskAssistant = null,
  onExecuteAction = null,
  onOpenRoutePlan = null,
  onSelectStation = null,
  onSelectRoute = null,
  onStartNavigation,
  onPanMap = null,
  className = '',
}) {
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [lastQuery, setLastQuery] = useState('');
  const [response, setResponse] = useState(null);

  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function submitQuery(questionText) {
    const trimmed = String(questionText || '').trim();
    if (!trimmed || isLoading) return;

    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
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
      mapCenter,
      departAt: new Date().toISOString(),
    };

    try {
      let normalized;
      try {
        const remote = typeof onAskAssistant === 'function' ? await onAskAssistant({ query: trimmed, context, signal: controller.signal }) : null;
        normalized = normalizeAssistantResponse(remote);
      } catch {
        normalized = null;
      }
      if (!normalized?.answerKo) {
        normalized = normalizeAssistantResponse({
          mode: 'LOCAL_SMART',
          isFallbackMode: true,
          answerKo: '경로를 검증하거나 안내를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.',
          highlights: [],
          actions: [],
        });
      }

      if (!controller.signal.aborted) setResponse(normalized);
    } finally {
      if (!controller.signal.aborted) setIsLoading(false);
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
  const displaySummaryBadges = buildDisplaySummaryBadges(response);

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
                <span>{isLocalMode ? '서비스 분석' : response ? '교통 분석' : '질문 대기'}</span>
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5 break-words">
              {response?.modeNoticeKo || '실시간 도착·경로 탐색·택시비 비교 기반 안내'}
            </p>
          </div>
        </div>
      </div>

      <div className="p-4 space-y-3.5">
        {response && isLocalMode && lastQuery && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span>AI 추천을 이용할 수 없을 때는 확인된 교통 정보로 안내합니다.</span>
          <button type="button" className="py-2 font-bold underline" disabled={isLoading}
            onClick={() => submitQuery(lastQuery)}>다시 시도</button>
        </div>}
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
            {(lastQuery || (response.basisLabelKo && !displaySummaryBadges.some((b) => b.value === response.basisLabelKo))) && (
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                {lastQuery && (
                  <p className="text-[11px] font-semibold text-slate-500 break-words">
                    질문: &ldquo;{lastQuery}&rdquo;
                  </p>
                )}
                {response.basisLabelKo && !displaySummaryBadges.some((b) => b.value === response.basisLabelKo) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-slate-200 text-slate-600 max-w-full truncate">
                    <MapPin className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span className="truncate">{response.basisLabelKo}</span>
                  </span>
                )}
              </div>
            )}

            {displaySummaryBadges.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label="AI 분석 요약 배지">
                {displaySummaryBadges.map((badge, idx) => {
                  const toneCls = SUMMARY_BADGE_TONES[badge.tone] || SUMMARY_BADGE_TONES.default;
                  return (
                    <span
                      key={`${badge.label}-${badge.value}-${idx}`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border max-w-full break-words ${toneCls}`}
                    >
                      {badge.label && <span className="opacity-80">{badge.label}:</span>}
                      <span className="font-bold">{badge.value}</span>
                    </span>
                  );
                })}
              </div>
            )}

            <p className="text-xs sm:text-sm text-slate-800 leading-relaxed font-medium break-words">
              {response.answerKo}
            </p>
            {onStartNavigation && response.recommendedRoute?.legs?.some(leg => leg.mode === 'BUS') && (
              <button type="button" onClick={() => onStartNavigation(response.recommendedRoute)}
                className="w-full rounded-xl bg-emerald-700 hover:bg-emerald-800 py-2.5 text-sm font-bold text-white">
                안내 시작
              </button>
            )}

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

            {response.fastestArrivals?.length > 0 && (
              <div
                className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-2"
                aria-label="가장 빨리 오는 버스"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
                    <Bus className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span>가장 빨리 오는 버스</span>
                  </span>
                </div>
                <ul className="divide-y divide-slate-100">
                  {response.fastestArrivals.map((item, idx) => (
                    <li
                      key={`${item.routeId || item.routeName}-${item.stationId || ''}-${idx}`}
                      className="py-1.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-extrabold text-[11px] shrink-0">
                          {item.routeName
                            ? item.routeName.endsWith('번')
                              ? item.routeName
                              : `${item.routeName}번`
                            : '버스'}
                        </span>
                        {item.directionLabel && <span className="text-slate-600">{item.directionLabel}</span>}
                        {item.stationName && (
                          <span className="text-slate-700 font-medium break-words">
                            {item.stationName}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-bold">
                        {item.etaMin != null && (
                          <span className="text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                            {item.etaMin <= 0 ? '곧 도착' : `약 ${item.etaMin}분`}
                          </span>
                        )}
                        {item.stopsAway != null && (
                          <span className="text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full">
                            {item.stopsAway}정거장 전
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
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
                      className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 transition cursor-pointer max-w-full text-left"
                    >
                      <Icon className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                      <span className="break-words">{action.label}</span>
                      <ArrowRight className="w-3 h-3 text-emerald-500 shrink-0" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            )}

            {response.suggestedPrompts?.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-slate-200/70" aria-label="이어 물어보기 추천 질문">
                <p className="text-[11px] font-bold text-slate-600">이어 물어보기</p>
                <div className="flex flex-wrap gap-1.5">
                  {response.suggestedPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => submitQuery(prompt)}
                      disabled={isLoading}
                      className="text-left text-[11px] font-semibold px-2.5 py-1 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-800 transition cursor-pointer disabled:opacity-50 break-words max-w-full"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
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
