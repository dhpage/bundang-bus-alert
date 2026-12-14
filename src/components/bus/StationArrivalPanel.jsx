import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bus,
  Info,
  MapPin,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Timer,
} from 'lucide-react';
import { DATA_STATUS, getStatusMeta } from '../../services/index.js';
import { ArrivalCard } from './ArrivalCard.jsx';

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
  selectedStation = null,
  selectedRouteId = null,
  arrivals = [],
  signals = [],
  incidents = [],
  dataStatus = DATA_STATUS.LOADING,
  statusReason = null,
  lastUpdatedAt = null,
  isRefreshing = false,
  onRefresh,
  onSelectRoute,
  autoRefreshIntervalSec = 15,
  className = '',
}) {
  const [secondsLeft, setSecondsLeft] = useState(autoRefreshIntervalSec);
  const [isPaused, setIsPaused] = useState(false);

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

  const sortedArrivals = [...(Array.isArray(arrivals) ? arrivals : [])].sort((a, b) => {
    const aSelected = a.routeId === selectedRouteId ? 0 : 1;
    const bSelected = b.routeId === selectedRouteId ? 0 : 1;
    return aSelected - bSelected;
  });

  const hasAnyRunningArrival = sortedArrivals.some(
    (item) => item && (item.firstBus !== null || item.secondBus !== null)
  );

  return (
    <section aria-labelledby="station-arrival-heading" className={`space-y-3 ${className}`}>
      {/* 선택된 정류소 & 새로고침 컨트롤 헤더 */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 space-y-3">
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
              <h2 id="station-arrival-heading" className="text-base font-bold text-slate-900 truncate">
                {selectedStation?.stationName || '정류소를 선택하세요'}
              </h2>
              {selectedStation?.mobileNo && (
                <span className="text-xs font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md shrink-0">
                  {selectedStation.mobileNo}
                </span>
              )}
            </div>

            {selectedStation?.directionText && (
              <p className="text-xs text-slate-500 pl-5.5">{selectedStation.directionText}</p>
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
      {isRefreshing && sortedArrivals.length === 0 ? (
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
            차량이 없습니다. 첫차·막차 시간대를 확인하거나 잠시 후 다시 새로고침해 보세요.
          </p>
        </div>
      ) : sortedArrivals.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/90 p-5 flex items-start gap-2.5 text-xs text-slate-600">
          <Info className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          <p>정류소 마커를 클릭하거나 상단 경유 정류소 목록에서 정류소를 선택하면 실시간 도착 정보를 확인할 수 있습니다.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {sortedArrivals.map((arrival) => (
            <ArrivalCard
              key={arrival.arrivalId || `${arrival.stationId}-${arrival.routeId}`}
              arrival={arrival}
              signals={signals}
              incidents={incidents}
              isSelectedRoute={arrival.routeId === selectedRouteId}
              onSelectRoute={onSelectRoute}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export default StationArrivalPanel;
