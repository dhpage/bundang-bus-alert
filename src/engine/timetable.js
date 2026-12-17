import { isBlockedRoute, isAirportStation } from '../services/transitPolicy.js';
/**
 * Pure timetable dispatch estimation engine (Browser & Node.js compatible).
 * Computes service status, next scheduled departure/arrival time (HH:MM),
 * remaining minutes, and upcoming 3 slots from NormalizedArrival.schedule and nowIso (KST).
 * No React hooks, DOM globals, storage, or network calls.
 */

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MINUTES_PER_DAY = 24 * 60;

function parseAllocInterval(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    const rounded = Math.round(value);
    return { min: rounded, max: rounded, value: rounded, isRange: false };
  }
  const raw = String(value).trim();
  if (!raw) return null;

  const rangeMatch = raw.match(/^\s*(\d+(?:\.\d+)?)\s*[~-]\s*(\d+(?:\.\d+)?)\s*분?\s*$/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || (a <= 0 && b <= 0)) return null;
    const min = Math.round(a > 0 && b > 0 ? Math.min(a, b) : Math.max(a, b));
    const max = Math.round(Math.max(a, b));
    return {
      min,
      max,
      value: Math.round((min + max) / 2),
      isRange: min !== max,
    };
  }

  const singleMatch = raw.match(/^\s*(?:약\s*)?(\d+(?:\.\d+)?)\s*분?\s*$/);
  if (singleMatch) {
    const num = Number(singleMatch[1]);
    if (!Number.isFinite(num) || num <= 0) return null;
    const rounded = Math.round(num);
    return { min: rounded, max: rounded, value: rounded, isRange: false };
  }

  return null;
}

function toOptionalInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.trunc(num);
}

/**
 * Parses 'HH:MM', 'H:MM', or 'HHMM' into total minutes from 00:00.
 * Allows hours >= 24 (e.g. '24:30') for late-night schedules.
 */
function parseTimeToMinutes(value, allowMidnight = false) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = String(value).trim();
  if (!raw) return null;

  let hours = null;
  let minutes = null;

  const colonMatch = raw.match(/^(\d{1,2})\s*:\s*(\d{2})$/);
  if (colonMatch) {
    hours = Number(colonMatch[1]);
    minutes = Number(colonMatch[2]);
  } else {
    const compactMatch = raw.match(/^(\d{1,2})(\d{2})$/);
    if (compactMatch) {
      hours = Number(compactMatch[1]);
      minutes = Number(compactMatch[2]);
    }
  }

  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 29 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return null;
  }

  // GBIS uses midnight as a missing-value placeholder for route endpoints.
  if (!allowMidnight && hours === 0 && minutes === 0) return null;
  return hours * 60 + minutes;
}

function formatMinutesToHHMM(totalMinutes) {
  if (!Number.isFinite(totalMinutes)) return '';
  const normalized = ((Math.round(totalMinutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Parses an ISO-8601 timestamp (or HH:MM string) into KST clock { nowMin, dayOfWeek }.
 * Always deterministic for a given nowIso input.
 */
function parseKstClock(nowIso) {
  if (typeof nowIso === 'string') {
    const hhmm = parseTimeToMinutes(nowIso, true);
    if (hhmm !== null) {
      return {
        nowMin: hhmm % MINUTES_PER_DAY,
        dayOfWeek: 1, // Default weekday when only HH:MM is provided
      };
    }
  }

  const parsedMs = nowIso ? Date.parse(nowIso) : NaN;
  const effectiveMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
  const kstDate = new Date(effectiveMs + KST_OFFSET_MS);

  return {
    nowMin: kstDate.getUTCHours() * 60 + kstDate.getUTCMinutes(),
    dayOfWeek: kstDate.getUTCDay(),
  };
}

function isWeekdayPeakHour(nowMin, dayOfWeek) {
  if (dayOfWeek === 0 || dayOfWeek === 6) return false;
  const isMorningPeak = nowMin >= 7 * 60 && nowMin < 9 * 60;
  const isEveningPeak = nowMin >= 17 * 60 + 30 && nowMin < 20 * 60;
  return isMorningPeak || isEveningPeak;
}

function resolveDirectionTimes(schedule) {
  const explicitFirst = parseTimeToMinutes(schedule.firstTime);
  const explicitLast = parseTimeToMinutes(schedule.lastTime);

  const staOrder = toOptionalInt(schedule.staOrder);
  const turnSeq = toOptionalInt(schedule.turnSeq);
  const isInbound = turnSeq !== null && staOrder !== null && staOrder > turnSeq;

  const upFirst = parseTimeToMinutes(schedule.upFirstTime);
  const upLast = parseTimeToMinutes(schedule.upLastTime);
  const downFirst = parseTimeToMinutes(schedule.downFirstTime);
  const downLast = parseTimeToMinutes(schedule.downLastTime);

  const firstMin =
    explicitFirst ??
    (isInbound ? downFirst ?? upFirst : upFirst ?? downFirst);
  const lastMin =
    explicitLast ??
    (isInbound ? downLast ?? upLast : upLast ?? downLast);

  return {
    firstMin,
    lastMin,
    firstTime: firstMin !== null ? formatMinutesToHHMM(firstMin) : '',
    lastTime: lastMin !== null ? formatMinutesToHHMM(lastMin) : '',
  };
}

/**
 * Estimates timetable dispatch/arrival guidance purely from schedule metadata, status, and nowIso.
 *
 * @param {object} [params]
 * @param {object|null} [params.schedule] NormalizedArrival.schedule
 * @param {string} [params.status='NO_INFO'] NormalizedArrival.status
 * @param {string} [params.nowIso=''] ISO-8601 timestamp (e.g., arrival.fetchedAt)
 * @returns {{
 *   available: boolean,
 *   canEstimateNext: boolean,
 *   isOrigin: boolean,
 *   isServiceActive: boolean,
 *   firstTime: string,
 *   lastTime: string,
 *   intervalMin: number|null,
 *   peekAlloc: number|null,
 *   nPeekAlloc: number|null,
 *   isPeakHour: boolean,
 *   nextTimeText: string,
 *   minutesUntil: number|null,
 *   upcomingTimes: string[],
 *   originStationName: string,
 *   headlineKo: string,
 *   detailKo: string
 * }}
 */
function estimateIntervalDispatch({
  schedule = null,
  status = 'NO_INFO',
  nowIso = '',
} = {}) {
  const safeSchedule = schedule && typeof schedule === 'object' ? schedule : {};
  // The server determines route endpoints. Nearby stops and turnaround sections
  // are not origins, even when their sequence or names look similar.
  const isOrigin = safeSchedule.isOrigin === true;
  const originStationName =
    typeof safeSchedule.originStationName === 'string'
      ? safeSchedule.originStationName.trim()
      : '';

  const peekInfo = parseAllocInterval(safeSchedule.peekAlloc);
  const nPeekInfo = parseAllocInterval(safeSchedule.nPeekAlloc);
  const peekAlloc = peekInfo ? peekInfo.value : null;
  const nPeekAlloc = nPeekInfo ? nPeekInfo.value : null;
  const { nowMin, dayOfWeek } = parseKstClock(nowIso);
  const isPeakHour = isWeekdayPeakHour(nowMin, dayOfWeek);
  const intervalMin = isPeakHour
    ? peekAlloc ?? nPeekAlloc
    : nPeekAlloc ?? peekAlloc;

  let intervalText = '';
  if (peekInfo && nPeekInfo) {
    const minVal = Math.min(peekInfo.min, nPeekInfo.min);
    const maxVal = Math.max(peekInfo.max, nPeekInfo.max);
    intervalText = minVal === maxVal ? String(minVal) : `${minVal}~${maxVal}`;
  } else if (peekInfo) {
    intervalText = peekInfo.isRange ? `${peekInfo.min}~${peekInfo.max}` : String(peekInfo.value);
  } else if (nPeekInfo) {
    intervalText = nPeekInfo.isRange ? `${nPeekInfo.min}~${nPeekInfo.max}` : String(nPeekInfo.value);
  }

  const { firstMin, lastMin, firstTime, lastTime } = resolveDirectionTimes(safeSchedule);
  const normalizedStatus = typeof status === 'string' ? status.trim().toUpperCase() : 'NO_INFO';

  if (firstMin === null && lastMin === null && intervalMin === null) {
    return {
      available: false,
      canEstimateNext: false,
      isOrigin,
      isServiceActive: normalizedStatus !== 'ENDED',
      firstTime: '',
      lastTime: '',
      intervalMin: null,
      intervalText: '',
      peekAlloc,
      nPeekAlloc,
      isPeakHour,
      nextTimeText: '',
      minutesUntil: null,
      upcomingTimes: [],
      originStationName,
      headlineKo: isOrigin
        ? '시점은 실시간 정보 대신 시간표 기준으로 출발합니다'
        : '시간표 정보가 제공되지 않습니다',
      detailKo: '',
    };
  }

  const metaParts = [];
  if (firstTime) metaParts.push(`첫차 ${firstTime}`);
  if (lastTime) metaParts.push(`막차 ${lastTime}`);
  if (intervalText) metaParts.push(`배차 ${intervalText}분`);
  const detailKo = metaParts.join(' · ');

  if (firstMin === null || lastMin === null || intervalMin === null) {
    const ended = normalizedStatus === 'ENDED';
    return {
      available: true,
      canEstimateNext: false,
      isOrigin,
      isServiceActive: !ended,
      firstTime,
      lastTime,
      intervalMin,
      intervalText,
      peekAlloc,
      nPeekAlloc,
      isPeakHour,
      nextTimeText: '',
      minutesUntil: null,
      upcomingTimes: [],
      originStationName,
      headlineKo:
        ended && firstTime
          ? `운행 종료 · 첫차 ${firstTime} 출발 예정`
          : isOrigin
            ? '시점은 시간표 기준으로 출발합니다'
            : '시간표 정보 기준 안내',
      detailKo,
    };
  }

  const effectiveLastMin = lastMin < firstMin ? lastMin + MINUTES_PER_DAY : lastMin;
  const effectiveNowMin =
    nowMin < firstMin && effectiveLastMin >= MINUTES_PER_DAY && nowMin + MINUTES_PER_DAY <= effectiveLastMin
      ? nowMin + MINUTES_PER_DAY
      : nowMin;

  const isBeforeFirst = effectiveNowMin < firstMin;
  const isAfterLast = effectiveNowMin > effectiveLastMin;
  const isEnded = normalizedStatus === 'ENDED' || isBeforeFirst || isAfterLast;

  if (isEnded) {
    const minutesUntilFirst = isBeforeFirst
      ? firstMin - effectiveNowMin
      : MINUTES_PER_DAY - effectiveNowMin + firstMin;
    const upcomingTimes = [];
    for (let i = 0; i < 5; i += 1) {
      const slot = firstMin + i * intervalMin;
      if (slot <= effectiveLastMin) {
        upcomingTimes.push(formatMinutesToHHMM(slot));
      }
    }

    return {
      available: true,
      canEstimateNext: true,
      isOrigin,
      isServiceActive: false,
      firstTime,
      lastTime,
      intervalMin,
      intervalText,
      peekAlloc,
      nPeekAlloc,
      isPeakHour,
      nextTimeText: firstTime,
      minutesUntil: Math.max(0, Math.round(minutesUntilFirst)),
      upcomingTimes,
      originStationName,
      headlineKo: `운행 종료 · 첫차 ${firstTime} 출발 예정`,
      detailKo,
    };
  }

  const stepsFromFirst = Math.ceil((effectiveNowMin - firstMin) / intervalMin);
  const nextSlotMin = firstMin + Math.max(0, stepsFromFirst) * intervalMin;

  if (nextSlotMin > effectiveLastMin) {
    const minutesUntilFirst = MINUTES_PER_DAY - effectiveNowMin + firstMin;
    const upcomingTimes = [];
    for (let i = 0; i < 5; i += 1) {
      const slot = firstMin + i * intervalMin;
      if (slot <= effectiveLastMin) {
        upcomingTimes.push(formatMinutesToHHMM(slot));
      }
    }

    return {
      available: true,
      canEstimateNext: true,
      isOrigin,
      isServiceActive: false,
      firstTime,
      lastTime,
      intervalMin,
      intervalText,
      peekAlloc,
      nPeekAlloc,
      isPeakHour,
      nextTimeText: firstTime,
      minutesUntil: Math.max(0, Math.round(minutesUntilFirst)),
      upcomingTimes,
      originStationName,
      headlineKo: `운행 종료 · 첫차 ${firstTime} 출발 예정`,
      detailKo,
    };
  }

  const minutesUntil = Math.max(0, Math.round(nextSlotMin - effectiveNowMin));
  const nextTimeText = formatMinutesToHHMM(nextSlotMin);

  const upcomingTimes = [];
  for (let i = 0; i < 5; i += 1) {
    const slot = nextSlotMin + i * intervalMin;
    if (slot <= effectiveLastMin) {
      upcomingTimes.push(formatMinutesToHHMM(slot));
    }
  }

  let headlineKo;
  if (isOrigin) {
    headlineKo =
      minutesUntil <= 1
        ? `시간표 기준 곧 출발 (${nextTimeText})`
        : `시간표 기준 약 ${minutesUntil}분 뒤 출발 (${nextTimeText})`;
  } else {
    headlineKo =
      minutesUntil <= 1
        ? `시간표 기준 곧 출발 예상 (${nextTimeText})`
        : `시간표 기준 약 ${minutesUntil}분 후 출발 예상 (${nextTimeText})`;
  }

  return {
    available: true,
    canEstimateNext: true,
    isOrigin,
    isServiceActive: true,
    firstTime,
    lastTime,
    intervalMin,
    intervalText,
    peekAlloc,
    nPeekAlloc,
    isPeakHour,
    nextTimeText,
    minutesUntil,
    upcomingTimes,
    originStationName,
    headlineKo,
    detailKo,
  };
}

/** Shared by the API and UI. Only provider-supplied fixed slots are exact. */
export function estimateTimetableDispatch({ schedule = null, status = 'NO_INFO', nowIso = '' } = {}) {
  const safe = schedule && typeof schedule === 'object' && !isBlockedRoute(schedule) && !isAirportStation(schedule) ? schedule : {};
  const result = estimateIntervalDispatch({ schedule: safe, status, nowIso });
  const order = toOptionalInt(safe.staOrder);
  const turn = toOptionalInt(safe.turnSeq);
  const inbound = order !== null && turn !== null && order > turn;
  const selectedFirst = parseTimeToMinutes(inbound ? safe.downFirstTime : safe.upFirstTime);
  const selectedLast = parseTimeToMinutes(inbound ? safe.downLastTime : safe.upLastTime);
  const otherFirst = parseTimeToMinutes(inbound ? safe.upFirstTime : safe.downFirstTime);
  const otherLast = parseTimeToMinutes(inbound ? safe.upLastTime : safe.downLastTime);
  const explicitFirst = parseTimeToMinutes(safe.firstTime);
  const explicitLast = parseTimeToMinutes(safe.lastTime);
  const hasDirectionalBounds =
    selectedFirst !== null || selectedLast !== null || otherFirst !== null || otherLast !== null;
  const fallbackFirst =
    selectedFirst === null && otherFirst !== null && (explicitFirst === null || explicitFirst === otherFirst);
  const fallbackLast =
    selectedLast === null && otherLast !== null && (explicitLast === null || explicitLast === otherLast);
  const directionFallback =
    safe.directionFallback === true || (hasDirectionalBounds && (fallbackFirst || fallbackLast));

  const rawStatus = typeof safe.status === 'string' ? safe.status.trim() : '';
  const rawIssue = safe.issue === 'temporary' || safe.issue === 'missing' ? safe.issue : null;

  if (safe.source === 'fixed' && Array.isArray(safe.upcomingTimes)) {
    const { nowMin } = parseKstClock(nowIso);
    const slots = [
      ...new Set(safe.upcomingTimes.map((value) => parseTimeToMinutes(value, true)).filter((value) => value !== null)),
    ].sort((a, b) => a - b);
    const upcoming = slots.filter((value) => value >= nowMin).slice(0, 5);
    const chosen = upcoming.length ? upcoming : slots.slice(0, 5);
    if (chosen.length) {
      const next = chosen[0];
      const minutesUntil = next >= nowMin ? next - nowMin : MINUTES_PER_DAY - nowMin + next;
      return {
        ...result,
        available: true,
        canEstimateNext: true,
        status: 'available',
        source: 'fixed',
        directionFallback,
        issue: rawIssue === 'temporary' ? 'temporary' : null,
        isServiceActive: upcoming.length > 0 && String(status).toUpperCase() !== 'ENDED',
        nextTimeText: formatMinutesToHHMM(next),
        minutesUntil,
        upcomingTimes: chosen.map(formatMinutesToHHMM),
        headlineKo: `시간표 기준 출발 ${formatMinutesToHHMM(next)}`,
      };
    }
  }

  let normalizedScheduleStatus;
  if (result.available) {
    normalizedScheduleStatus = 'available';
  } else if (rawStatus === 'quota_or_fetch_failed' || rawIssue === 'temporary') {
    normalizedScheduleStatus = 'quota_or_fetch_failed';
  } else if (rawStatus === 'unavailable_upstream' || rawIssue === 'missing') {
    normalizedScheduleStatus = 'unavailable_upstream';
  } else {
    normalizedScheduleStatus = 'unavailable_upstream';
  }

  const issue =
    normalizedScheduleStatus === 'quota_or_fetch_failed'
      ? 'temporary'
      : normalizedScheduleStatus === 'unavailable_upstream'
        ? 'missing'
        : rawIssue === 'temporary'
          ? 'temporary'
          : null;

  const source = !result.available
    ? null
    : safe.source === 'official_fallback' || safe.metadataProvider === 'GBIS_PUBLIC'
      ? 'official_fallback'
      : 'interval_estimated';

  const headlineKo = !result.available && !result.isOrigin
    ? normalizedScheduleStatus === 'quota_or_fetch_failed'
      ? '시간표 조회가 일시 지연되었어요'
      : '원본 시간표 미제공'
    : result.headlineKo;

  return {
    ...result,
    status: normalizedScheduleStatus,
    source,
    directionFallback,
    issue,
    headlineKo,
  };
}
