/**
 * Pure timetable dispatch estimation engine (Browser & Node.js compatible).
 * Computes service status, next scheduled departure/arrival time (HH:MM),
 * remaining minutes, and upcoming 3 slots from NormalizedArrival.schedule and nowIso (KST).
 * No React hooks, DOM globals, storage, or network calls.
 */

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MINUTES_PER_DAY = 24 * 60;

function toPositiveInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num);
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
function parseTimeToMinutes(value) {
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
    const compactMatch = raw.match(/^(\d{2})(\d{2})$/);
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
    const hhmm = parseTimeToMinutes(nowIso);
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
export function estimateTimetableDispatch({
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

  const peekAlloc = toPositiveInt(safeSchedule.peekAlloc);
  const nPeekAlloc = toPositiveInt(safeSchedule.nPeekAlloc);
  const { nowMin, dayOfWeek } = parseKstClock(nowIso);
  const isPeakHour = isWeekdayPeakHour(nowMin, dayOfWeek);
  const intervalMin = isPeakHour
    ? peekAlloc ?? nPeekAlloc
    : nPeekAlloc ?? peekAlloc;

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
  if (intervalMin !== null) metaParts.push(`배차 ${intervalMin}분`);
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
      : MINUTES_PER_DAY - nowMin + firstMin;
    const upcomingTimes = [];
    for (let i = 0; i < 3; i += 1) {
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
    const minutesUntilFirst = MINUTES_PER_DAY - nowMin + firstMin;
    const upcomingTimes = [];
    for (let i = 0; i < 3; i += 1) {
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
  for (let i = 0; i < 3; i += 1) {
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
        ? `시간표 기준 곧 도착 예정 (${nextTimeText} 예정)`
        : `시간표 기준 약 ${minutesUntil}분 후 도착 예정 (${nextTimeText} 예정)`;
  }

  return {
    available: true,
    canEstimateNext: true,
    isOrigin,
    isServiceActive: true,
    firstTime,
    lastTime,
    intervalMin,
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
