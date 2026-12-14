import { useState } from 'react';
import {
  Armchair,
  Bell,
  BellRing,
  Bus,
  CalendarClock,
  ChevronRight,
  Clock,
  Gauge,
  MapPin,
  Navigation,
  Users,
} from 'lucide-react';
import {
  calculateAdjustedEta,
  estimateTimetableDispatch,
  evaluateCrowdingScore,
} from '../../engine/index.js';
import { getBusTypeTheme } from './busTheme.jsx';

const SEATED_ROUTE_TYPES = new Set(['WIDE', 'EXPRESS', 'AIRPORT']);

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

function resolveBusSpeedKmh(busLeg, arrival, buses) {
  if (Number.isFinite(Number(busLeg?.position?.speedKmh)) && busLeg?.position?.speedKmh !== null) {
    return Math.round(Number(busLeg.position.speedKmh));
  }
  if (!Array.isArray(buses) || buses.length === 0) return null;
  const targetPlate = busLeg?.vehicleNo;
  const matched = buses.find((b) => {
    if (!b) return false;
    if (targetPlate && b.vehicleNo === targetPlate) return true;
    return !targetPlate && b.routeId === arrival?.routeId;
  });
  const matchedSpeed = matched?.position?.speedKmh;
  return Number.isFinite(Number(matchedSpeed)) && matchedSpeed !== null
    ? Math.round(Number(matchedSpeed))
    : null;
}

function BusLegTags({ bus, speedKmh = null, routeType = 'REGULAR' }) {
  const plateLast4 = extractPlateLast4(bus?.vehicleNo);
  const isSeatedRoute = SEATED_ROUTE_TYPES.has(String(routeType || '').trim().toUpperCase());
  const hasValidSpeed =
    typeof speedKmh === 'number' && Number.isFinite(speedKmh) && speedKmh > 0;
  const hasRemainSeats =
    isSeatedRoute &&
    bus?.remainSeats !== null &&
    bus?.remainSeats !== undefined &&
    Number.isFinite(Number(bus.remainSeats)) &&
    Number(bus.remainSeats) >= 0;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {plateLast4 && (
        <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200/80">
          {plateLast4}
        </span>
      )}
      {hasValidSpeed && (
        <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-white">
          <Gauge className="w-3 h-3 text-emerald-300" aria-hidden="true" />
          <span>{Math.round(speedKmh)}km/h</span>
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
      {hasRemainSeats && (
        <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200">
          <Armchair className="w-3 h-3" aria-hidden="true" />
          잔여 {Number(bus.remainSeats)}석
        </span>
      )}
    </div>
  );
}

function TimetableMetaChips({ timetable }) {
  if (!timetable?.available) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-600">
      {timetable.firstTime && <span>첫차 {timetable.firstTime}</span>}
      {timetable.lastTime && <span>막차 {timetable.lastTime}</span>}
      {timetable.intervalMin !== null && (
        <span>
          {timetable.isPeakHour ? '출퇴근' : '평시'} 배차 {timetable.intervalMin}분
        </span>
      )}
      {Array.isArray(timetable.upcomingTimes) && timetable.upcomingTimes.length > 0 && (
        <span className="text-slate-500">
          예정 {timetable.upcomingTimes.join(' · ')}
        </span>
      )}
    </div>
  );
}

export function ArrivalCard({
  arrival,
  buses = [],
  signals = [],
  incidents = [],
  isSelectedRoute = false,
  onSelectRoute,
  watchEntry = null,
  onToggleWatch,
  showTimetableByDefault = true,
  className = '',
}) {
  const [isTimetableExpanded, setIsTimetableExpanded] = useState(false);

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

  const timetable = estimateTimetableDispatch({
    schedule: arrival.schedule || null,
    status: arrival.status,
    nowIso: arrival.fetchedAt || new Date().toISOString(),
  });
  const isOriginStop =
    timetable.isOrigin ||
    Boolean(
      arrival.schedule?.isOriginStop ||
        arrival.schedule?.isOriginSection ||
        arrival.schedule?.staOrder === 1
    );
  const shouldShowTimetableOnEmpty = isOriginStop || showTimetableByDefault || isTimetableExpanded;

  const theme = getBusTypeTheme(arrival.routeType);
  const hasFirstBus = Boolean(arrival.firstBus && firstEta.adjustedEtaSec !== null);
  const hasSecondBus = Boolean(arrival.secondBus && secondEta.adjustedEtaSec !== null);
  const firstSpeedKmh = hasFirstBus ? resolveBusSpeedKmh(arrival.firstBus, arrival, buses) : null;
  const secondSpeedKmh = hasSecondBus ? resolveBusSpeedKmh(arrival.secondBus, arrival, buses) : null;
  const isWatching = Boolean(watchEntry && !watchEntry.completed);

  return (
    <article
      className={`bg-white rounded-2xl border shadow-xs p-4 space-y-3 transition ${
        isSelectedRoute
          ? 'border-emerald-400 ring-1 ring-emerald-500/20'
          : 'border-slate-200/90 hover:border-slate-300'
      } ${className}`}
    >
      {/* 노선 헤더 (노선 번호 클릭 시 ROUTE 모드로 진입) */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            disabled={!onSelectRoute}
            onClick={() => onSelectRoute?.(arrival.routeId, arrival)}
            title={onSelectRoute ? `${arrival.routeName}번 노선 전체 경로·버스 보기` : undefined}
            className={`px-3 py-1.5 rounded-xl text-center shrink-0 shadow-xs transition ${theme.badgeClass} ${
              onSelectRoute ? 'hover:opacity-90 active:scale-95 cursor-pointer' : 'cursor-default'
            }`}
          >
            <span className="block text-[10px] font-semibold opacity-90 leading-tight">
              {theme.shortLabel}
            </span>
            <span className="block text-lg font-extrabold leading-tight">{arrival.routeName}</span>
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                disabled={!onSelectRoute}
                onClick={() => onSelectRoute?.(arrival.routeId, arrival)}
                className={`text-left text-sm font-bold text-slate-900 truncate inline-flex items-center gap-0.5 ${
                  onSelectRoute ? 'hover:text-emerald-700 cursor-pointer' : 'cursor-default'
                }`}
              >
                <span className="truncate">{arrival.directionText || `${arrival.stationName} 경유`}</span>
                {onSelectRoute && (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                )}
              </button>
              {isSelectedRoute && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  경로 보기 중
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1 truncate">
              <Navigation className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {arrival.stationName}
                {arrival.mobileNo ? ` (${arrival.mobileNo})` : ''}
                {arrival.companyName ? ` · ${arrival.companyName}` : ''}
              </span>
            </p>
          </div>
        </div>

        {/* 시간표 & 승차 알림 버튼 */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsTimetableExpanded((prev) => !prev)}
            aria-pressed={isTimetableExpanded}
            title="첫차·막차·배차간격 및 시간표 기준 예정 시각 보기"
            className={`shrink-0 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border inline-flex items-center gap-1 transition cursor-pointer ${
              isTimetableExpanded
                ? 'bg-emerald-50 text-emerald-800 border-emerald-300 shadow-xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>시간표</span>
          </button>

          {onToggleWatch && (
            <button
              type="button"
              onClick={() => onToggleWatch(arrival)}
              aria-pressed={isWatching}
              title="정류소 접근 시 승차 알림"
              className={`shrink-0 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border inline-flex items-center gap-1 transition cursor-pointer ${
                isWatching
                  ? 'bg-amber-50 text-amber-900 border-amber-300 shadow-xs'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {isWatching ? (
                <>
                  <BellRing className="w-3.5 h-3.5 text-amber-600 animate-pulse" aria-hidden="true" />
                  <span>알림 중</span>
                </>
              ) : (
                <>
                  <Bell className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>알림</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* 도착 차량 정보 */}
      {!hasFirstBus ? (
        shouldShowTimetableOnEmpty && (isOriginStop || timetable.available) ? (
          <div className="rounded-xl bg-slate-50 border border-slate-200/90 p-3.5 space-y-2">
            {isOriginStop && (
              <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-1.5">
                시점은 실시간이 제공되지 않아 시간표 기준으로 안내합니다
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CalendarClock className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                <p className="text-sm font-bold text-slate-900 truncate">
                  {timetable.headlineKo}
                </p>
              </div>
              {onSelectRoute && (
                <button
                  type="button"
                  onClick={() => onSelectRoute(arrival.routeId, arrival)}
                  className="text-[11px] font-semibold text-emerald-700 hover:underline shrink-0 cursor-pointer"
                >
                  노선 보기
                </button>
              )}
            </div>
            <TimetableMetaChips timetable={timetable} />
          </div>
        ) : (
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3 flex items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <Bus className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              <span>{STATUS_EMPTY_MESSAGES[arrival.status] || STATUS_EMPTY_MESSAGES.NO_INFO}</span>
            </div>
            {onSelectRoute && (
              <button
                type="button"
                onClick={() => onSelectRoute(arrival.routeId, arrival)}
                className="text-[11px] font-semibold text-emerald-700 hover:underline shrink-0 cursor-pointer"
              >
                노선 보기
              </button>
            )}
          </div>
        )
      ) : (
        <div className="space-y-2.5">
          {/* 첫 번째(가장 가까운) 버스 */}
          <div className="rounded-xl bg-emerald-50/65 border border-emerald-200/80 p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-emerald-800">가장 가까운 버스</span>
                  <BusLegTags
                    bus={arrival.firstBus}
                    speedKmh={firstSpeedKmh}
                    routeType={arrival.routeType}
                  />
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

                {/* 현재 위치 강조 표시 */}
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/90 border border-emerald-200/80 text-xs font-semibold text-slate-800">
                  <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                  <span>
                    {arrival.firstBus.stopsAway !== null && arrival.firstBus.stopsAway !== undefined
                      ? `${arrival.firstBus.stopsAway}정거장 전`
                      : '접근 중'}
                    {arrival.firstBus.currentStationName
                      ? ` · ${arrival.firstBus.currentStationName} 부근`
                      : ''}
                  </span>
                </div>
              </div>

              {firstCrowding && (
                <div className="text-right shrink-0">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border ${
                      CROWDING_BADGE_STYLES[firstCrowding.level] || CROWDING_BADGE_STYLES.UNKNOWN
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{firstCrowding.labelKo}</span>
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
                      ? `${arrival.secondBus.stopsAway}정거장 전`
                      : '운행 중'}
                    {arrival.secondBus.currentStationName
                      ? ` · ${arrival.secondBus.currentStationName}`
                      : ''}
                    )
                  </span>
                </div>
                <BusLegTags
                  bus={arrival.secondBus}
                  speedKmh={secondSpeedKmh}
                  routeType={arrival.routeType}
                />
              </div>

              {secondCrowding && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border shrink-0 ${
                    CROWDING_BADGE_STYLES[secondCrowding.level] || CROWDING_BADGE_STYLES.UNKNOWN
                  }`}
                >
                  {secondCrowding.labelKo}
                </span>
              )}
            </div>
          )}

          {/* 실시간 도착 버스가 있을 때도 시간표 버튼 클릭 시 상세 시간표 펼침 */}
          {isTimetableExpanded && (
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-700 inline-flex items-center gap-1.5">
                  <CalendarClock className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  <span>시간표 기준 안내</span>
                </span>
                {timetable.canEstimateNext && (
                  <span className="text-[11px] font-semibold text-emerald-700">
                    {timetable.headlineKo}
                  </span>
                )}
              </div>
              {timetable.available ? (
                <TimetableMetaChips timetable={timetable} />
              ) : (
                <p className="text-[11px] text-slate-500">
                  이 노선의 첫차·막차·배차간격 정보가 제공되지 않았습니다.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export default ArrivalCard;
