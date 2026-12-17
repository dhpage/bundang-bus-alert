import { isBlockedRoute, isAirportStation } from '../../services/transitPolicy.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getValidRawEtaSec } from '../../engine/eta.js';
import { getArrivalWatchKey } from '../../engine/notification.js';
import {
  AlertTriangle,
  ArrowLeft,
  Bus,
  Info,
  MapPin,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Timer,
  X,
} from 'lucide-react';
import { DATA_STATUS, getStatusMeta } from '../../services/index.js';
import { getStationGuidance } from '../../services/stationGuidance.js';
import { ArrivalCard } from './ArrivalCard.jsx';
import { formatStationDirection, getBusTypeTheme, sanitizeDirectionLabel } from './busTheme.jsx';

const STATUS_BADGE_CLASSES = {
  emerald: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
  sky: 'bg-sky-50 text-sky-700 border-sky-200',
};

const STATUS_DOT_CLASSES = {
  emerald: 'bg-emerald-500 animate-pulse',
  amber: 'bg-amber-500',
  slate: 'bg-slate-400',
  sky: 'bg-sky-500 animate-pulse',
};

function formatRefreshTime(timestamp) {
  if (!timestamp) return '--:--:--';
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return String(timestamp);
  return parsed.toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function StationArrivalPanel({
  viewMode = 'STATION',
  selectedStation = null,
  selectedRouteId = null,
  selectedRoute = null,
  arrivals = [],
  buses = [],
  signals = [],
  incidents = [],
  routeGeometry = [],
  traffic = [],
  intersections = [],
  roadContext = null,
  modelEstimates = {},
  dataStatus = DATA_STATUS.LOADING,
  statusReason = null,
  lastUpdatedAt = null,
  isRefreshing = false,
  onRefresh,
  onSelectRoute,
  onBackToStation,
  onClearSelection,
  canReturnToStation = false,
  watchMap = {},
  onToggleWatch,
  autoRefreshIntervalSec = 15,
  className = '',
}) {
  const stationGuidance = useMemo(() => {
    if (!selectedStation) return null;
    return selectedStation.stationGuidance || getStationGuidance(selectedStation);
  }, [selectedStation]);
  const [isPaused, setIsPaused] = useState(false);
  const [routeTypeFilter, setRouteTypeFilter] = useState('ALL');
  const [secondsLeft, setSecondsLeft] = useState(autoRefreshIntervalSec);

  const secondsLeftRef = useRef(autoRefreshIntervalSec);
  const inFlightRef = useRef(false);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    inFlightRef.current = isRefreshing;
    if (!isRefreshing) {
      secondsLeftRef.current = autoRefreshIntervalSec;
      setSecondsLeft(autoRefreshIntervalSec);
    }
  }, [isRefreshing, lastUpdatedAt, autoRefreshIntervalSec]);

  useEffect(() => {
    secondsLeftRef.current = autoRefreshIntervalSec;
    setSecondsLeft(autoRefreshIntervalSec);
    setRouteTypeFilter('ALL');
  }, [selectedStation?.stationId, autoRefreshIntervalSec]);

  useEffect(() => {
    if (isPaused || !selectedStation?.stationId) return undefined;

    const timerId = setInterval(() => {
      if (inFlightRef.current) return;
      const next = secondsLeftRef.current - 1;
      if (next <= 0) {
        secondsLeftRef.current = autoRefreshIntervalSec;
        setSecondsLeft(autoRefreshIntervalSec);
        inFlightRef.current = true;
        Promise.resolve(onRefreshRef.current?.()).finally(() => {
          inFlightRef.current = false;
        });
      } else {
        secondsLeftRef.current = next;
        setSecondsLeft(next);
      }
    }, 1000);

    return () => clearInterval(timerId);
  }, [isPaused, selectedStation?.stationId, autoRefreshIntervalSec]);

  async function handleManualRefresh() {
    if (isRefreshing || inFlightRef.current) return;
    inFlightRef.current = true;
    secondsLeftRef.current = autoRefreshIntervalSec;
    setSecondsLeft(autoRefreshIntervalSec);
    try {
      await onRefreshRef.current?.();
    } finally {
      inFlightRef.current = false;
    }
  }

  const statusMeta = getStatusMeta(dataStatus, statusReason);
  const badgeCls = STATUS_BADGE_CLASSES[statusMeta.badgeTone] || STATUS_BADGE_CLASSES.slate;
  const dotCls = STATUS_DOT_CLASSES[statusMeta.badgeTone] || STATUS_DOT_CLASSES.slate;

  const sortedArrivals = useMemo(() => {
    let list = Array.isArray(arrivals) ? arrivals.filter(a => !isBlockedRoute(a) && !isAirportStation(a)) : [];
    const isSelectedOrigin = selectedStation?.isOrigin === true || selectedStation?.schedule?.isOrigin === true;
    const selectedSeq = selectedStation?.stationSeq;
    if (viewMode === 'ROUTE' && isSelectedOrigin && selectedRoute?.routeId &&
        selectedStation?.stationId && selectedSeq != null && selectedSeq !== '') {
      list = list.map((arrival) => {
        const order = arrival.staOrder ?? arrival.schedule?.staOrder;
        if (arrival.isLinkedArrival || arrival.linkedStation ||
            String(arrival.routeId) !== String(selectedRoute.routeId) ||
            String(arrival.stationId) !== String(selectedStation.stationId) ||
            order == null || order === '' || Number(order) !== Number(selectedSeq)) return arrival;
        const schedule = { ...selectedRoute, ...selectedStation.schedule };
        for (const [key, value] of Object.entries(arrival.schedule || {})) {
          if (value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)) {
            schedule[key] = value;
          }
        }
        if (schedule.firstTime || schedule.upFirstTime || schedule.downFirstTime) {
          if (schedule.issue === 'missing') schedule.issue = null;
          if (schedule.status === 'unavailable_upstream') schedule.status = 'available';
        }
        return {
          ...arrival,
          isOrigin: true,
          schedule: { ...schedule, staOrder: order, isOrigin: true,
            firstStationSeq: selectedSeq, originStationName: schedule.originStationName || selectedStation.stationName },
        };
      });
    }
    // A successful empty response can still show the selected route's schedule;
    // it must not invent a live arrival or an endpoint flag.
    if (list.length === 0 && dataStatus === DATA_STATUS.NO_BUSES && !isRefreshing &&
        viewMode === 'ROUTE' && selectedRoute?.routeId && selectedStation?.stationId) {
      list = [{
        arrivalId: `empty-${selectedStation.stationId}-${selectedRoute.routeId}-${selectedStation.stationSeq ?? ''}`,
        stationId: selectedStation.stationId,
        staOrder: selectedStation.stationSeq,
        stationName: selectedStation.stationName,
        mobileNo: selectedStation.mobileNo,
        routeId: selectedRoute.routeId,
        routeName: selectedRoute.routeName,
        routeType: selectedRoute.routeType,
        directionText: sanitizeDirectionLabel(selectedStation.directionText),
        nextStationName: sanitizeDirectionLabel(selectedStation.nextStationName),
        directionLabel: sanitizeDirectionLabel(selectedStation.directionLabel),
        isOrigin: isSelectedOrigin,
        isTerminal: selectedStation.isTerminal === true,
        status: 'NO_INFO', firstBus: null, secondBus: null,
        schedule: {
          ...selectedRoute,
          staOrder: selectedStation.stationSeq,
          turnSeq: selectedRoute?.turnSeq ?? null,
          isOrigin: isSelectedOrigin,
        },
        fetchedAt: lastUpdatedAt,
      }];
    }
    return [...list].sort((a, b) => {
      const aSelected = a.routeId === selectedRouteId ? 0 : 1;
      const bSelected = b.routeId === selectedRouteId ? 0 : 1;
      if (aSelected !== bSelected) return aSelected - bSelected;
      const closestEta = (item) => Math.min(...[item.firstBus, item.secondBus]
        .map(getValidRawEtaSec).filter((eta) => eta !== null), Number.MAX_SAFE_INTEGER);
      const aEta = closestEta(a);
      const bEta = closestEta(b);
      return aEta - bEta;
    });
  }, [arrivals, selectedRouteId, selectedRoute, selectedStation, dataStatus, isRefreshing, viewMode, lastUpdatedAt]);

  const availableTypes = useMemo(() => {
    const types = new Set();
    for (const item of sortedArrivals) {
      if (item?.routeType) types.add(item.routeType);
    }
    return Array.from(types);
  }, [sortedArrivals]);

  const displayedArrivals = useMemo(() => {
    if (routeTypeFilter === 'ALL') return sortedArrivals;
    return sortedArrivals.filter((item) => item.routeType === routeTypeFilter);
  }, [sortedArrivals, routeTypeFilter]);

  const hasAnyRunningArrival = sortedArrivals.some(
    (item) => item && [item.firstBus, item.secondBus].some((bus) => getValidRawEtaSec(bus) !== null)
  );

  return (
    <section aria-labelledby="station-arrival-heading" className={`bus-arrival-panel space-y-3 ${className}`}>
      {/* 선택된 정류소 & 새로고침 컨트롤 헤더 */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-3 sm:p-4 space-y-2 sm:space-y-3">
        {/* 모드 복귀/닫기 바 */}
        {(viewMode === 'ROUTE' || onClearSelection) && (
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <span className="text-[11px] font-semibold text-slate-500">
              {viewMode === 'ROUTE'
                ? <><span className="min-[769px]:hidden">노선별 도착 현황</span><span className="hidden min-[769px]:inline">노선 집중 보기 모드 · 정류소 도착 현황</span></>
                : '정류소 정차 성남시 노선 실시간 도착'}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {viewMode === 'ROUTE' && canReturnToStation && onBackToStation && (
                <button
                  type="button"
                  onClick={onBackToStation}
                  className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                  <span className="min-[769px]:hidden">돌아가기</span><span className="hidden min-[769px]:inline">정류소로 돌아가기</span>
                </button>
              )}
              {onClearSelection && (
                <button
                  type="button"
                  onClick={onClearSelection}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-600 text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                  <span>선택 해제</span>
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border ${badgeCls}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${dotCls}`} aria-hidden="true" />
                {statusMeta.label}
              </span>
              <span className="text-[11px] font-medium text-slate-500">
                갱신 {formatRefreshTime(lastUpdatedAt)}
              </span>
            </div>

            <div className="flex items-center gap-1.5 pt-0.5">
              <MapPin className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
              <h2 id="station-arrival-heading" className="text-base font-bold text-slate-900 break-words">
                {selectedStation?.stationName || '정류소를 선택하세요'}
              </h2>
              {selectedStation?.mobileNo && (
                <span className="text-xs font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md shrink-0">
                  {selectedStation.mobileNo}
                </span>
              )}
              {viewMode === 'ROUTE' && (selectedStation?.isOrigin === true || selectedStation?.schedule?.isOrigin === true) && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  시점
                </span>
              )}
              {viewMode === 'ROUTE' && selectedStation?.isTerminal === true && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200">
                  종점
                </span>
              )}
            </div>

            <p className="text-xs text-slate-500 pl-5.5">{formatStationDirection(selectedStation)}</p>

            {/* Special Station Guidance Banner */}
            {stationGuidance && (
              <div
                role={stationGuidance.type === 'NON_STOP_WARNING' ? 'alert' : 'region'}
                className={`mt-2 p-3 rounded-xl border text-xs leading-relaxed flex items-start gap-2.5 shadow-xs ${
                  stationGuidance.type === 'NON_STOP_WARNING'
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : stationGuidance.type === 'ALIGHT_RECOMMENDATION'
                    ? 'bg-sky-50 border-sky-200 text-sky-900'
                    : 'bg-indigo-50 border-indigo-200 text-indigo-900'
                }`}
              >
                {stationGuidance.type === 'NON_STOP_WARNING' ? (
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="space-y-0.5">
                  <div className="font-bold tracking-tight">
                    {stationGuidance.type === 'NON_STOP_WARNING'
                      ? '이 정류장은 버스가 무정차 통과합니다.'
                      : stationGuidance.type === 'ALIGHT_RECOMMENDATION'
                      ? '하차 시 야탑고교.예비군훈련장 정류장에서 하차하시는 것을 권장합니다.'
                      : stationGuidance.titleKo}
                  </div>
                  <div className="text-[11px] opacity-90 leading-snug">
                    {stationGuidance.detailKo || stationGuidance.messageKo}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 15초 자동 새로고침 타이머 + 일시정지 + 수동 새로고침 */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700"
              title="15초마다 도착 정보를 자동으로 새로고침합니다"
            >
              <Timer className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              <span className="tabular-nums min-w-[3.2rem] text-center">
                {isPaused ? '일시정지' : `${secondsLeft}초 후`}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setIsPaused((prev) => !prev)}
              aria-pressed={isPaused}
              aria-label={isPaused ? '자동 새로고침 재개' : '자동 새로고침 일시정지'}
              title={isPaused ? '자동 새로고침 재개' : '자동 새로고침 일시정지'}
              className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:scale-95 flex items-center justify-center text-slate-600 transition cursor-pointer"
            >
              {isPaused ? (
                <Play className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Pause className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              aria-label="실시간 도착 정보 수동 새로고침"
              className="h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shadow-xs"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>새로고침</span>
            </button>
          </div>
        </div>

        {/* 정류소 정차 버스 유형 필터 + 시간표 기준 옵션 토글 */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
          {availableTypes.length > 1 ? (
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setRouteTypeFilter('ALL')}
                aria-pressed={routeTypeFilter === 'ALL'}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                  routeTypeFilter === 'ALL'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                전체 ({sortedArrivals.length})
              </button>
              {availableTypes.map((typeKey) => {
                const theme = getBusTypeTheme(typeKey);
                const active = routeTypeFilter === typeKey;
                return (
                  <button
                    key={typeKey}
                    type="button"
                    onClick={() => setRouteTypeFilter(typeKey)}
                    aria-pressed={active}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1 transition cursor-pointer ${
                      active
                        ? theme.badgeClass
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {!active && (
                      <span className={`w-2 h-2 rounded-full ${theme.dotClass}`} aria-hidden="true" />
                    )}
                    <span>{theme.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="text-[11px] font-medium text-slate-500">
              {sortedArrivals.length > 0 ? `도착 안내 노선 ${sortedArrivals.length}개` : '도착 정보 옵션'}
            </span>
          )}

        </div>

        {/* 상태 안내 배너 (폴백 / 운행 차량 없음) */}
        {dataStatus === DATA_STATUS.FALLBACK && (
          <div className="rounded-xl bg-amber-50 border border-amber-200/80 px-3 py-2 flex items-start gap-2 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
            <p>{statusMeta.description}</p>
          </div>
        )}

        {dataStatus === DATA_STATUS.NO_BUSES && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 flex items-start gap-2 text-xs text-slate-700">
            <Radio className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
            <p>{statusMeta.description}</p>
          </div>
        )}
      </div>

      {/* 도착 카드 목록 또는 빈 상태 */}
      {(dataStatus === DATA_STATUS.LOADING || (isRefreshing && sortedArrivals.length === 0)) ? (
        <div className="space-y-3" aria-busy="true" aria-label="도착 정보 불러오는 중">
          {[1, 2].map((skeletonId) => (
            <div
              key={skeletonId}
              className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 animate-pulse"
            >
              <div className="flex items-center gap-3">
                <div className="w-14 h-11 rounded-xl bg-slate-200" />
                <div className="space-y-1.5 flex-1">
                  <div className="h-4 w-36 bg-slate-200 rounded" />
                  <div className="h-3 w-48 bg-slate-100 rounded" />
                </div>
              </div>
              <div className="h-20 rounded-xl bg-slate-100" />
            </div>
          ))}
        </div>
      ) : dataStatus === DATA_STATUS.NO_BUSES && !hasAnyRunningArrival && sortedArrivals.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/90 p-6 text-center space-y-2.5">
          <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
            <Bus className="w-5 h-5" aria-hidden="true" />
          </div>
          <h3 className="text-sm font-bold text-slate-800">현재 도착 예정 버스가 없습니다</h3>
          <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
            공공데이터 GBIS 서버는 정상 응답했으나, 선택한 정류소에 지금 운행 중이거나 접근 중인
            성남시 소속 차량이 없습니다. 잠시 후 다시 새로고침해 보세요.
          </p>
        </div>
      ) : displayedArrivals.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/90 p-5 flex items-start gap-2.5 text-xs text-slate-600">
          <Info className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          <p>정류소 마커를 클릭하거나 상단 통합 검색에서 노선·정류소를 선택하면 실시간 도착 정보를 확인할 수 있습니다.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {displayedArrivals.map((arrival) => {
            const watchKey = getArrivalWatchKey(arrival);
            return (
              <ArrivalCard
                key={watchKey}
                arrival={arrival}
                buses={buses}
                signals={signals}
                incidents={incidents}
                routeGeometry={routeGeometry}
                stationPosition={selectedStation?.position}
                traffic={traffic}
                intersections={intersections}
                roadContext={roadContext}
                modelEstimates={modelEstimates?.[arrival.routeId] || {}}
                isSelectedRoute={viewMode === 'ROUTE' && arrival.routeId === selectedRouteId}
                onSelectRoute={onSelectRoute}
                watchEntry={watchMap?.[watchKey] || null}
                onToggleWatch={onToggleWatch}
                onRetry={handleManualRefresh}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}

export default StationArrivalPanel;
