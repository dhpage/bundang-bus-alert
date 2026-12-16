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
import { getBusTypeTheme, sanitizeDirectionLabel } from './busTheme.jsx';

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

function resolveBusSpeed(busLeg, buses) {
  if (busLeg?.position?.speedKmh != null && Number.isFinite(Number(busLeg.position.speedKmh))) {
    return { value: Math.round(Number(busLeg.position.speedKmh)), source: busLeg.position.speedSource || 'ESTIMATED' };
  }
  if (!Array.isArray(buses) || buses.length === 0) return null;
  const targetPlate = busLeg?.vehicleNo;
  const matched = targetPlate ? buses.find((b) => b?.vehicleNo === targetPlate) : null;
  const matchedSpeed = matched?.position?.speedKmh;
  return Number.isFinite(Number(matchedSpeed)) && matchedSpeed !== null
    && matchedSpeed !== undefined
    ? { value: Math.round(Number(matchedSpeed)), source: matched.position.speedSource || 'ESTIMATED' }
    : null;
}

function BusLegTags({ bus, speed = null, predictedSpeedKmh = null, routeType = 'REGULAR' }) {
  const plateLast4 = extractPlateLast4(bus?.vehicleNo);
  const isSeatedRoute = SEATED_ROUTE_TYPES.has(String(routeType || '').trim().toUpperCase());
  const hasValidSpeed =
    typeof speed?.value === 'number' && Number.isFinite(speed.value) && speed.value >= 0;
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
          <span>{speed.source === 'ESTIMATED' ? '추정 ' : ''}{speed.value}km/h</span>
        </span>
      )}
      {predictedSpeedKmh !== null && (
        <span title="경로 길이와 보정 도착시간으로 계산한 평균 예측 속도" className="inline-flex items-center gap-0.5 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200">
          경로 평균 예측 {predictedSpeedKmh}km/h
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

function getTimetableSourceMeta(timetable, schedule = null) {
  if (!timetable?.available) return null;
  if (timetable.source === 'fixed') {
    return {
      label: '고정 시간표',
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    };
  }
  if (timetable.source === 'official_fallback' || schedule?.metadataProvider === 'GBIS_PUBLIC') {
    return {
      label: 'GBIS 공식 보완',
      badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    };
  }
  if (timetable.source === 'interval_estimated') {
    return {
      label: 'GBIS 배차 기반 예상',
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    };
  }
  return null;
}

function getTimetableIntervalLabel(timetable) {
  if (timetable.intervalText) {
    return `평일 배차 ${timetable.intervalText}분`;
  }
  if (timetable.peekAlloc !== null && timetable.nPeekAlloc !== null) {
    const min = Math.min(timetable.peekAlloc, timetable.nPeekAlloc);
    const max = Math.max(timetable.peekAlloc, timetable.nPeekAlloc);
    return min === max ? `평일 배차 ${min}분` : `평일 배차 ${min}~${max}분`;
  }
  if (timetable.intervalMin !== null) {
    return `평일 배차 ${timetable.intervalMin}분`;
  }
  return '';
}

function TimetableMetaChips({ timetable }) {
  if (!timetable?.available) return null;
  const intervalLabel = getTimetableIntervalLabel(timetable);
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-600">
        {timetable.firstTime && <span>첫차 {timetable.firstTime}</span>}
        {timetable.lastTime && <span>막차 {timetable.lastTime}</span>}
        {intervalLabel && <span>{intervalLabel}</span>}
      </div>
      {Array.isArray(timetable.upcomingTimes) && timetable.upcomingTimes.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-600 shrink-0">
            {timetable.source === 'fixed' ? '예정 출발' : '예상 출발'}
          </span>
          {timetable.upcomingTimes.map((time) => (
            <span
              key={time}
              className="px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-white text-slate-800 border border-slate-200"
            >
              {time}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function ArrivalCard({
  arrival,
  buses = [],
  signals = [],
  incidents = [],
  routeGeometry = [],
  stationPosition = null,
  traffic = [],
  intersections = [],
  roadContext = null,
  modelEstimates = {},
  isSelectedRoute = false,
  onSelectRoute,
  watchEntry = null,
  onToggleWatch,
  onRetry,
  className = '',
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isTimetableExpanded, setIsTimetableExpanded] = useState(false);
  const [showOriginNotice, setShowOriginNotice] = useState(false);

  if (!arrival) return null;

  const targetLeg = (leg) => {
    if (!leg) return leg;
    const matched = leg.vehicleNo && Array.isArray(buses) ? buses.find((bus) => bus?.vehicleNo === leg.vehicleNo) : null;
    return { ...leg, position: leg.position || matched?.position || null };
  };
  const firstEta = calculateAdjustedEta({
    arrival,
    signals,
    incidents,
    routeGeometry,
    stationPosition,
    traffic, intersections, roadContext, modelEstimate: modelEstimates.firstBus,
    targetBus: targetLeg(arrival.firstBus) || 'firstBus',
  });
  const secondEta = calculateAdjustedEta({
    arrival,
    signals,
    incidents,
    routeGeometry,
    stationPosition,
    traffic, intersections, roadContext, modelEstimate: modelEstimates.secondBus,
    targetBus: targetLeg(arrival.secondBus) || 'secondBus',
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

  const isOriginStop = arrival.isOrigin === true || arrival.schedule?.isOrigin === true;
  const timetable = estimateTimetableDispatch({
    schedule: { ...(arrival.schedule || {}), isOrigin: isOriginStop },
    status: arrival.status,
    nowIso: arrival.fetchedAt || new Date().toISOString(),
  });
  const isTerminalStop = arrival.isTerminal === true;
  const theme = getBusTypeTheme(arrival.routeType);
  const hasFirstBus = Boolean(arrival.firstBus && firstEta.adjustedEtaSec !== null);
  const hasSecondBus = Boolean(arrival.secondBus && secondEta.adjustedEtaSec !== null);
  const forceOriginTimetable = isOriginStop;
  const timetableEnabled = forceOriginTimetable || isTimetableExpanded;
  const firstSpeed = hasFirstBus ? resolveBusSpeed(arrival.firstBus, buses) : null;
  const secondSpeed = hasSecondBus ? resolveBusSpeed(arrival.secondBus, buses) : null;
  const primaryBus = hasFirstBus ? arrival.firstBus : arrival.secondBus;
  const primaryEta = hasFirstBus ? firstEta : secondEta;
  const primarySpeed = hasFirstBus ? firstSpeed : secondSpeed;
  const primaryCrowding = hasFirstBus ? firstCrowding : secondCrowding;
  const isWatching = Boolean(watchEntry && !watchEntry.completed);
  const isLinked = arrival?.isLinkedArrival === true || Boolean(arrival?.linkedStation);
  const headingDirection = sanitizeDirectionLabel(arrival.directionText);
  const nextStop = sanitizeDirectionLabel(arrival.nextStationName).replace(/\s*방면\s*$/, '').trim();
  const representativeDirection = sanitizeDirectionLabel(arrival.directionLabel);
  const directionKey = (value) => value.replace(/\s*방면\s*$/, '').replace(/\s+/g, '');
  const extraDirections = [];
  if (nextStop && directionKey(nextStop) !== directionKey(headingDirection)) {
    extraDirections.push(`다음 정류장: ${nextStop}`);
  }
  if (representativeDirection && directionKey(representativeDirection) !== directionKey(headingDirection) &&
      directionKey(representativeDirection) !== directionKey(nextStop)) {
    extraDirections.push(representativeDirection.endsWith('방면') ? representativeDirection : `${representativeDirection} 방면`);
  }

  const timetableSourceMeta = getTimetableSourceMeta(timetable, arrival.schedule);
  const isTemporaryDelay =
    !timetable.available &&
    (timetable.status === 'quota_or_fetch_failed' || timetable.issue === 'temporary');
  const summaryHeadline = (() => {
    if (hasFirstBus || hasSecondBus) {
      return formatEtaLabel(
        Math.min(
          hasFirstBus ? firstEta.adjustedEtaSec : Infinity,
          hasSecondBus ? secondEta.adjustedEtaSec : Infinity
        )
      );
    }
    if (!timetableEnabled) return '도착 예정 없음';
    if (timetable.canEstimateNext) return timetable.headlineKo;
    if (timetable.available && timetable.firstTime) {
      return timetable.isServiceActive === false
        ? timetable.headlineKo || `첫차 ${timetable.firstTime} 출발`
        : `첫차 ${timetable.firstTime}${timetable.lastTime ? ` · 막차 ${timetable.lastTime}` : ''}`;
    }
    if (timetable.available && timetable.lastTime) {
      return `막차 ${timetable.lastTime}`;
    }
    if (isTemporaryDelay) return '시간표 조회 일시 지연';
    return '원본 시간표 미제공';
  })();

  return (
    <article
      onClick={(event) => {
        if (!event.target.closest('button, input, label, a')) setIsExpanded((value) => !value);
      }}
      className={`arrival-card bg-white rounded-2xl border shadow-xs p-3 sm:p-4 space-y-3 transition ${
        isSelectedRoute
          ? 'border-emerald-400 ring-1 ring-emerald-500/20'
          : 'border-slate-200/90 hover:border-slate-300'
      } ${className}`}
    >
      {/* 노선과 방향 요약 */}
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0 w-full min-[769px]:w-auto">
          <button
            type="button"
            onClick={() => setIsExpanded((value) => !value)}
            title={`${arrival.routeName}번 상세 ${isExpanded ? '접기' : '펼치기'}`}
            className={`px-3 py-1.5 rounded-xl text-center shrink-0 shadow-xs transition ${theme.badgeClass} ${
              'hover:opacity-90 active:scale-95 cursor-pointer'
            }`}
          >
            <span className="block text-[10px] font-semibold opacity-90 leading-tight">
              {theme.shortLabel}
            </span>
            <span className="block text-lg font-extrabold leading-tight">{arrival.routeName}</span>
          </button>

          <div className="min-w-0">
            {isLinked && (
              <div className="mb-1.5">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                  {arrival.linkedStation?.badgeKo || '목련마을SK아파트.성남시차량등록사업소 정차 기준 (도달 시간 거의 동일)'}
                </span>
                {isExpanded && arrival.linkedStation?.noticeKo && (
                  <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                    {arrival.linkedStation.noticeKo}
                  </p>
                )}
              </div>
            )}
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setIsExpanded((value) => !value)}
                className={`text-left text-sm font-bold text-slate-900 inline-flex items-center gap-0.5 min-w-0 ${
                  'hover:text-emerald-700 cursor-pointer'
                }`}
              >
                <span className="break-words [overflow-wrap:anywhere]">{headingDirection || `${arrival.stationName} 경유`}</span>
                {onSelectRoute && (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                )}
              </button>
              {isSelectedRoute && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  경로 보기 중
                </span>
              )}
              {isOriginStop && <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">시점</span>}
              {isTerminalStop && <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200">종점</span>}
            </div>
            {isExpanded && <p className="text-xs text-slate-500 mt-0.5 flex items-start gap-1 min-w-0">
              <Navigation className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
              <span className="break-words [overflow-wrap:anywhere]">
                {arrival.stationName}
                {arrival.mobileNo ? ` (${arrival.mobileNo})` : ''}
                {arrival.companyName ? ` · ${arrival.companyName}` : ''}
              </span>
            </p>}
            {isExpanded && extraDirections.length > 0 && (
              <p className="text-xs text-slate-500 mt-0.5 break-words [overflow-wrap:anywhere]">{extraDirections.join(' · ')}</p>
            )}
          </div>
        </div>

        {/* 시간표 & 승차 알림 버튼 */}
        {isOriginStop && !isExpanded && (
          <span className="shrink-0 px-2 py-1 rounded-lg text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
            시간표 자동 ON
          </span>
        )}
        {(!isOriginStop || isExpanded) && <div className="flex items-center gap-1.5 shrink-0">
          <label
            title="첫차·막차·배차간격 및 시간표 기준 예정 시각 보기"
            className={`shrink-0 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border inline-flex items-center gap-1 transition cursor-pointer ${
              timetableEnabled
                ? 'bg-emerald-50 text-emerald-800 border-emerald-300 shadow-xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <input
              type="checkbox"
              checked={timetableEnabled}
              onChange={() => {
              if (forceOriginTimetable) { setShowOriginNotice(true); return; }
              setShowOriginNotice(false);
              setIsTimetableExpanded((prev) => !prev);
              }}
              className="accent-emerald-600"
            />
            <span>시간표 {timetableEnabled ? 'ON' : 'OFF'}</span>
          </label>

          {isExpanded && onToggleWatch && (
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
        </div>}
      </div>
      <button type="button" aria-expanded={isExpanded} aria-label={`${arrival.routeName}번 상세 ${isExpanded ? '접기' : '펼치기'}`} onClick={() => setIsExpanded((value) => !value)} className="w-full flex items-center justify-between gap-2 text-left rounded-lg px-2.5 py-1.5 bg-slate-50 text-slate-700 hover:bg-slate-100 cursor-pointer">
        <span className="text-sm font-bold text-emerald-700 break-words [overflow-wrap:anywhere] min-w-0">{summaryHeadline}</span>
        <span className="text-xs font-semibold shrink-0">{isExpanded ? '접기 ▲' : '펼치기 ▼'}</span>
      </button>
      {timetableEnabled && <div className="rounded-xl bg-slate-50 border border-slate-200/90 p-3 space-y-2" data-testid="timetable-details">
        {isOriginStop && !hasFirstBus && !hasSecondBus && (
          <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
            시점은 실시간이 제공되지 않아 시간표 기준으로 안내합니다
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <CalendarClock className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
          <span className="text-xs font-bold text-slate-800">
            {timetable.source === 'fixed' ? '고정 출발 시간표' : '시간표 기준 안내'}
          </span>
          {timetableSourceMeta && (
            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${timetableSourceMeta.badgeClass}`}>
              {timetableSourceMeta.label}
            </span>
          )}
        </div>
        {timetable.available ? (
          <div className="space-y-1.5">
            {timetable.headlineKo && (
              <p className="text-xs font-semibold text-emerald-700 break-words [overflow-wrap:anywhere]">
                {timetable.headlineKo}
              </p>
            )}
            <TimetableMetaChips timetable={timetable} />
            {timetable.issue === 'temporary' && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-amber-800 pt-0.5">
                <span>일부 시간표 정보를 일시적으로 불러오지 못했어요.</span>
                {onRetry && (
                  <button type="button" onClick={onRetry} className="font-bold text-emerald-700 underline cursor-pointer">
                    다시 시도
                  </button>
                )}
              </div>
            )}
          </div>
        ) : isTemporaryDelay ? (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-bold text-amber-900">시간표 조회가 일시 지연되었어요</p>
              <p className="text-[11px] text-amber-800">
                잠시 후 다시 시도하시면 최신 운행 시간표를 불러옵니다.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onRetry?.()}
              className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-xs font-bold text-amber-900 hover:bg-amber-100 shrink-0 cursor-pointer"
            >
              다시 시도
            </button>
          </div>
        ) : (
          <div className="rounded-lg bg-white border border-slate-200 px-3 py-2 space-y-0.5">
            <p className="text-xs font-bold text-slate-800">원본 시간표 미제공</p>
            <p className="text-[11px] text-slate-600">
              운수사·공공데이터에 첫차·막차·배차 정보가 등록되지 않은 노선입니다.
            </p>
          </div>
        )}
        {timetable.directionFallback && (
          <p className="text-[11px] text-amber-800">해당 방향 시간표가 없어 반대 방향 시간표를 참고합니다.</p>
        )}
      </div>}
      {isExpanded && <>
      {onSelectRoute && <button type="button" title={`${arrival.routeName}번 노선 전체 경로·버스 보기`} onClick={() => onSelectRoute(arrival.routeId, arrival)} className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer">노선 전체 보기</button>}
      {showOriginNotice && forceOriginTimetable && <p role="status" className="text-xs text-amber-800">시점 정류장은 시간표 기준만 확인할 수 있습니다</p>}

      {/* 도착 차량 정보 */}
      {!hasFirstBus && !hasSecondBus ? (
        !timetableEnabled ? (
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3 flex items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <Bus className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              <span>도착 예정 없음</span>
            </div>
          </div>
        ) : null
      ) : (
        <div className="space-y-2.5">
          {/* 첫 번째(가장 가까운) 버스 */}
          <div className="rounded-xl bg-emerald-50/65 border border-emerald-200/80 p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-emerald-800">가장 가까운 버스</span>
                  <BusLegTags
                    bus={primaryBus}
                    speed={primarySpeed}
                    predictedSpeedKmh={primaryEta.predictedSpeedKmh}
                    routeType={arrival.routeType}
                  />
                </div>

                <div className="flex items-baseline gap-2 flex-wrap">
                  <Clock className="w-4 h-4 text-emerald-600 self-center shrink-0" aria-hidden="true" />
                  <p className="text-xl font-extrabold text-emerald-700">
                    {formatEtaLabel(primaryEta.adjustedEtaSec)}
                  </p>
                  <span className="text-[11px] font-medium text-emerald-700/80">
                    ({primaryEta.adjustedEtaSec}초
                    {primaryEta.deltaSec !== 0 ? `, 보정 ${primaryEta.deltaSec > 0 ? '+' : ''}${primaryEta.deltaSec}초` : ''})
                  </span>
                </div>

                {/* 현재 위치 강조 표시 */}
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/90 border border-emerald-200/80 text-xs font-semibold text-slate-800">
                  <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                  <span>
                    {primaryBus.stopsAway !== null && primaryBus.stopsAway !== undefined
                      ? `${primaryBus.stopsAway}정거장 전`
                      : '접근 중'}
                    {primaryBus.currentStationName
                      ? ` · ${primaryBus.currentStationName} 부근`
                      : ''}
                  </span>
                </div>
              </div>

              {primaryCrowding && (
                <div className="text-right shrink-0">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border ${
                      CROWDING_BADGE_STYLES[primaryCrowding.level] || CROWDING_BADGE_STYLES.UNKNOWN
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{primaryCrowding.labelKo}</span>
                  </span>
                </div>
              )}
            </div>

            {primaryCrowding && (
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-emerald-200/50 text-[11px] text-slate-600">
                <span>{primaryCrowding.recommendationKo}</span>
                <span className="shrink-0 text-slate-500">
                  {primaryEta.deltaSec ? '경로 정보 반영 추정' : '제공 도착 정보'}
                </span>
              </div>
            )}
          </div>

          {/* 두 번째 버스 */}
          {hasFirstBus && hasSecondBus && (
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
                  speed={secondSpeed}
                  predictedSpeedKmh={secondEta.predictedSpeedKmh}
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

        </div>
      )}
      </>}
    </article>
  );
}

export default ArrivalCard;
