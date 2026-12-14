import { Armchair, Bus, Clock, Navigation, Users } from 'lucide-react';
import { calculateAdjustedEta, evaluateCrowdingScore } from '../../engine/index.js';

const ROUTE_BADGE_COLORS = {
  REGULAR: 'bg-emerald-600 text-white',
  WIDE: 'bg-rose-600 text-white',
  EXPRESS: 'bg-rose-600 text-white',
  VILLAGE: 'bg-lime-600 text-white',
  NIGHT: 'bg-indigo-700 text-white',
  OTHER: 'bg-slate-600 text-white',
};

const ROUTE_TYPE_LABELS = {
  REGULAR: '일반',
  WIDE: '광역',
  EXPRESS: '직행',
  VILLAGE: '마을',
  NIGHT: '심야',
  OTHER: '버스',
};

const CROWDING_BADGE_STYLES = {
  LOW: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  MEDIUM: 'bg-amber-50 text-amber-800 border-amber-200',
  HIGH: 'bg-orange-50 text-orange-800 border-orange-200',
  FULL: 'bg-rose-100 text-rose-800 border-rose-200',
  UNKNOWN: 'bg-slate-100 text-slate-600 border-slate-200',
};

const STATUS_EMPTY_MESSAGES = {
  ENDED: '금일 운행이 종료되었습니다.',
  WAITING_AT_GARAGE: '차고지에서 출발 대기 중입니다.',
  NO_INFO: '현재 도착 예정 정보가 없습니다.',
  RUNNING: '도착 예정 차량 정보를 기다리는 중입니다.',
};

function formatEtaLabel(etaSec) {
  if (etaSec === null || etaSec === undefined) return '정보 없음';
  if (etaSec <= 60) return '곧 도착';
  const mins = Math.round(etaSec / 60);
  return `${mins}분 후 도착`;
}

function formatCompactEta(etaSec) {
  if (etaSec === null || etaSec === undefined) return '-';
  if (etaSec <= 60) return '곧 도착';
  const mins = Math.floor(etaSec / 60);
  const secs = etaSec % 60;
  return secs > 0 && mins < 5 ? `${mins}분 ${secs}초` : `${Math.round(etaSec / 60)}분`;
}

function extractPlateLast4(vehicleNo) {
  if (typeof vehicleNo !== 'string' || !vehicleNo.trim()) return null;
  const digits = vehicleNo.replace(/\D/g, '');
  if (digits.length >= 4) return digits.slice(-4);
  return vehicleNo.trim().slice(-4);
}

function BusLegTags({ bus }) {
  const plateLast4 = extractPlateLast4(bus?.vehicleNo);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {plateLast4 && (
        <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200/80">
          {plateLast4}
        </span>
      )}
      {bus?.isLowFloor && (
        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200">
          저상
        </span>
      )}
      {bus?.isLastBus && (
        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
          막차
        </span>
      )}
      {bus?.remainSeats !== null && bus?.remainSeats !== undefined && (
        <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200">
          <Armchair className="w-3 h-3" aria-hidden="true" />
          잔여 {bus.remainSeats}석
        </span>
      )}
    </div>
  );
}

export function ArrivalCard({
  arrival,
  signals = [],
  incidents = [],
  isSelectedRoute = false,
  onSelectRoute,
  className = '',
}) {
  if (!arrival) return null;

  const firstEta = calculateAdjustedEta({
    arrival,
    signals,
    incidents,
    targetBus: 'firstBus',
  });
  const secondEta = calculateAdjustedEta({
    arrival,
    signals,
    incidents,
    targetBus: 'secondBus',
  });

  const firstCrowding = arrival.firstBus
    ? evaluateCrowdingScore({
        crowding: arrival.firstBus.crowding,
        remainSeats: arrival.firstBus.remainSeats,
        routeType: arrival.routeType,
      })
    : null;

  const secondCrowding = arrival.secondBus
    ? evaluateCrowdingScore({
        crowding: arrival.secondBus.crowding,
        remainSeats: arrival.secondBus.remainSeats,
        routeType: arrival.routeType,
      })
    : null;

  const routeBadgeCls = ROUTE_BADGE_COLORS[arrival.routeType] || ROUTE_BADGE_COLORS.OTHER;
  const routeTypeShort = ROUTE_TYPE_LABELS[arrival.routeType] || '버스';
  const hasFirstBus = Boolean(arrival.firstBus && firstEta.adjustedEtaSec !== null);
  const hasSecondBus = Boolean(arrival.secondBus && secondEta.adjustedEtaSec !== null);

  return (
    <article
      className={`bg-white rounded-2xl border shadow-xs p-4 space-y-3 transition ${
        isSelectedRoute
          ? 'border-emerald-300/90 ring-1 ring-emerald-500/15'
          : 'border-slate-200/90'
      } ${className}`}
    >
      {/* 노선 헤더 */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            disabled={!onSelectRoute}
            onClick={() => onSelectRoute?.(arrival.routeId, arrival)}
            className={`px-3 py-1.5 rounded-xl text-center shrink-0 shadow-xs ${routeBadgeCls} ${
              onSelectRoute ? 'hover:opacity-90 cursor-pointer' : 'cursor-default'
            }`}
          >
            <span className="block text-[10px] font-medium opacity-90 leading-tight">
              {routeTypeShort}
            </span>
            <span className="block text-lg font-extrabold leading-tight">{arrival.routeName}</span>
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h3 className="text-sm font-bold text-slate-900 truncate">
                {arrival.directionText || `${arrival.stationName} 경유`}
              </h3>
              {isSelectedRoute && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  현재 노선
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1 truncate">
              <Navigation className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>
                {arrival.stationName}
                {arrival.mobileNo ? ` (${arrival.mobileNo})` : ''}
              </span>
            </p>
          </div>
        </div>
      </div>

      {/* 도착 차량 정보 */}
      {!hasFirstBus ? (
        <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3 flex items-center gap-2.5 text-xs text-slate-600">
          <Bus className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          <span>{STATUS_EMPTY_MESSAGES[arrival.status] || STATUS_EMPTY_MESSAGES.NO_INFO}</span>
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* 첫 번째 버스 */}
          <div className="rounded-xl bg-emerald-50/65 border border-emerald-200/80 p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-emerald-800">첫 번째 버스</span>
                  <BusLegTags bus={arrival.firstBus} />
                </div>

                <div className="flex items-baseline gap-2 flex-wrap">
                  <Clock className="w-4 h-4 text-emerald-600 self-center shrink-0" aria-hidden="true" />
                  <p className="text-xl font-extrabold text-emerald-700">
                    {formatEtaLabel(firstEta.adjustedEtaSec)}
                  </p>
                  <span className="text-[11px] font-medium text-emerald-700/80">
                    ({firstEta.adjustedEtaSec}초
                    {firstEta.deltaSec > 0 ? `, 보정 +${firstEta.deltaSec}초` : ''})
                  </span>
                </div>

                <p className="text-xs text-slate-600">
                  {arrival.firstBus.stopsAway !== null && arrival.firstBus.stopsAway !== undefined
                    ? `${arrival.firstBus.stopsAway}전 정류장`
                    : '접근 중'}
                  {arrival.firstBus.currentStationName
                    ? ` · ${arrival.firstBus.currentStationName}`
                    : ''}
                </p>
              </div>

              {firstCrowding && (
                <div className="text-right shrink-0">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border ${
                      CROWDING_BADGE_STYLES[firstCrowding.level] || CROWDING_BADGE_STYLES.UNKNOWN
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {firstCrowding.comfortScore}점 · {firstCrowding.labelKo}
                    </span>
                  </span>
                </div>
              )}
            </div>

            {firstCrowding && (
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-emerald-200/50 text-[11px] text-slate-600">
                <span>{firstCrowding.recommendationKo}</span>
                <span className="shrink-0 text-slate-500">
                  신뢰도 {Math.round(firstEta.confidence * 100)}%
                </span>
              </div>
            )}
          </div>

          {/* 두 번째 버스 */}
          {hasSecondBus && (
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-500">두 번째 버스</span>
                  <span className="text-sm font-bold text-slate-800">
                    {secondEta.adjustedEtaSec <= 60
                      ? '곧 도착'
                      : `${formatCompactEta(secondEta.adjustedEtaSec)} 후`}
                  </span>
                  <span className="text-xs text-slate-500">
                    (
                    {arrival.secondBus.stopsAway !== null && arrival.secondBus.stopsAway !== undefined
                      ? `${arrival.secondBus.stopsAway}전 정류장`
                      : '운행 중'}
                    {arrival.secondBus.currentStationName
                      ? ` · ${arrival.secondBus.currentStationName}`
                      : ''}
                    )
                  </span>
                </div>
                <BusLegTags bus={arrival.secondBus} />
              </div>

              {secondCrowding && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border shrink-0 ${
                    CROWDING_BADGE_STYLES[secondCrowding.level] || CROWDING_BADGE_STYLES.UNKNOWN
                  }`}
                >
                  {secondCrowding.comfortScore}점 · {secondCrowding.labelKo}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export default ArrivalCard;
