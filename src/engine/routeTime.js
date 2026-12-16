const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const NO_RUNNING_BUS_KO = '현재 시각 기준 운행 중인 버스가 없습니다';
export const SCHEDULE_UNAVAILABLE_KO = '시간표 또는 실시간 도착 정보가 부족해 운행 여부를 확인할 수 없습니다.';

export function parseRouteDeparture(value) {
  if (typeof value !== 'string') return NaN;
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/i);
  if (!match) return NaN;
  const [, year, month, day, hour, minute, second = '00', zone = '+09:00'] = match;
  const localDate = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
  if (!Number.isFinite(localDate.getTime()) || localDate.toISOString().slice(0, 19) !==
    `${year}-${month}-${day}T${hour}:${minute}:${second}`) return NaN;
  return Date.parse(value.trim() + (match[7] ? '' : zone));
}

export function toRouteKstIso(ms) {
  return `${new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 19)}+09:00`;
}

export function formatRouteTime(value) {
  const ms = parseRouteDeparture(value);
  if (!Number.isFinite(ms)) return '';
  const iso = toRouteKstIso(ms);
  return `${iso.slice(5, 7)}월 ${iso.slice(8, 10)}일 ${iso.slice(11, 16)}`;
}

export function parseRouteScheduleMinute(value, allowMidnight = false) {
  const match = String(value ?? '').trim().match(/^(\d{1,2}):?(\d{2})$/);
  if (!match || Number(match[1]) > 29 || Number(match[2]) >= 60) return null;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return minute || (allowMidnight ? 0 : null);
}

function intervalMinute(value) {
  const parts = String(value ?? '').match(/^\s*(\d+(?:\.\d+)?)(?:\s*[~-]\s*(\d+(?:\.\d+)?))?\s*분?\s*$/);
  if (!parts) return null;
  const low = Number(parts[1]);
  const high = Number(parts[2] ?? parts[1]);
  return low > 0 && high > 0 ? Math.max(1, Math.round((low + high) / 2)) : null;
}

function isPeakAt(ms) {
  const kst = new Date(ms + KST_OFFSET_MS);
  const day = kst.getUTCDay();
  const minute = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  return day >= 1 && day <= 5 && ((minute >= 420 && minute < 540) || (minute >= 1050 && minute < 1200));
}

function kstMidnight(ms) {
  return Math.floor((ms + KST_OFFSET_MS) / DAY_MS) * DAY_MS - KST_OFFSET_MS;
}

// GBIS route-bound times are endpoint departures. An optional route-derived offset moves them to the boarding stop.
export function createRouteTimetable({ firstTime, lastTime, peekAlloc, nPeekAlloc, fixedTimes, offsetSec = 0 } = {}) {
  const publishedFirst = parseRouteScheduleMinute(firstTime);
  const publishedLast = parseRouteScheduleMinute(lastTime);
  const crossesMidnight = publishedFirst != null && publishedLast != null && publishedLast < publishedFirst;
  const fixed = [...new Set((Array.isArray(fixedTimes) ? fixedTimes : [])
    .map((value) => parseRouteScheduleMinute(value, true)).filter((value) => value !== null)
    .map((minute) => crossesMidnight && minute < publishedFirst ? minute + 1440 : minute))].sort((a, b) => a - b);
  const first = fixed[0] ?? publishedFirst;
  const rawLast = fixed.at(-1) ?? publishedLast;
  if (first === null || rawLast === null) return null;
  const last = rawLast < first ? rawLast + 1440 : rawLast;
  const peak = intervalMinute(peekAlloc);
  const offPeak = intervalMinute(nPeekAlloc);
  const offsetMs = offsetSec * 1000;
  const dateCache = new Map();

  return (readyMs) => {
    const day = kstMidnight(readyMs - offsetMs);
    const getDaySlots = (dayMs) => {
      if (dateCache.has(dayMs)) return dateCache.get(dayMs);
      const starts = dayMs + first * 60000;
      const ends = dayMs + last * 60000;
      const unshifted = fixed.length ? fixed.map((minute) => dayMs + minute * 60000) : [starts];
      if (!fixed.length && (peak || offPeak)) {
        let current = starts;
        while (current < ends) {
          const interval = isPeakAt(current) ? peak ?? offPeak : offPeak ?? peak;
          current += interval * 60000;
          if (current < ends) unshifted.push(current);
        }
      }
      if (unshifted.at(-1) !== ends) unshifted.push(ends);
      const slots = unshifted.map((slot) => slot + offsetMs);
      dateCache.set(dayMs, slots);
      return slots;
    };
    const days = [-1, 0, 1].map((delta) => getDaySlots(day + delta * DAY_MS));
    const serviceSlots = days.filter((slots) => readyMs >= slots[0] && readyMs <= slots.at(-1));
    const exactOrInterval = Boolean(fixed.length || peak || offPeak);
    const next = serviceSlots.flatMap((slots) => slots.filter((slot) =>
      slot >= readyMs && (exactOrInterval || slot === readyMs))).sort((a, b) => a - b)[0];
    return {
      status: !serviceSlots.length ? 'OUT_OF_SERVICE' : next == null ? 'SCHEDULE_UNAVAILABLE' : 'AVAILABLE',
      next: next ?? null,
      nextFirst: days.map((slots) => slots[0]).filter((firstAt) => firstAt >= readyMs).sort((a, b) => a - b)[0] ?? null,
      firstAt: serviceSlots[0]?.[0] ?? null,
      lastAt: serviceSlots[0]?.at(-1) ?? null,
    };
  };
}

export function getRouteBoarding({ readyMs, timetable, liveTimes = [], allowNextService = false }) {
  const result = timetable?.(readyMs);
  if (allowNextService && result?.nextFirst != null) {
    return { status: 'AVAILABLE', boardingMs: result.nextFirst, source: 'TIMETABLE' };
  }
  if (result?.status === 'OUT_OF_SERVICE') return { status: result.status };
  const live = liveTimes.find((time) => time >= readyMs && (!result?.lastAt || time <= result.lastAt));
  if (live != null) return { status: 'AVAILABLE', boardingMs: live, source: 'REALTIME' };
  if (result?.next != null) return { status: 'AVAILABLE', boardingMs: result.next, source: 'TIMETABLE' };
  return { status: 'SCHEDULE_UNAVAILABLE' };
}
