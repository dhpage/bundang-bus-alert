// G-Bus 카드 요금 (2025-10-25), 마을버스는 성남 기준. 출처는 API_INVENTORY.md 참조.
export const FARES = {
  REGULAR: { label: '시내', adult: 1650, youth: 1160, child: 830, km: 10 },
  VILLAGE: { label: '마을', adult: 1550, youth: 1090, child: 780, km: 10 },
  SEAT: { label: '좌석', adult: 2650, youth: 1860, child: 1330, km: 30 },
  EXPRESS: { label: '광역·직행좌석', adult: 3200, youth: 2300, child: 1600, km: 30 },
  CIRCULAR: { label: '경기순환', adult: 3450, youth: 2420, child: 1730, km: 30 },
};
export const RIDERS = { adult: '성인', youth: '청소년', child: '어린이' };
export const EXTRA_PER_5KM = { adult: 100, youth: 70, child: 50 };
export const TRANSFER = { dayMinutes: 30, nightMinutes: 60, nightStart: 21, nightEnd: 7, max: 4 };
export const LEDGER_KEY = 'bundang-transit-ledger:v1';
export const EVENTS_KEY = 'bundang-mobility-confirmed-events';
const KST = 9 * 3600000;
export const kstTime = (ms = Date.now()) => new Date(ms + KST).toISOString().slice(0, 16);
export const kstMonth = ms => kstTime(ms).slice(0, 7);

export function busFareType({ routeType, routeTypeLabel = '', routeNo = '' }) {
  if (/경기순환/.test(routeTypeLabel)) return 'CIRCULAR';
  if (/직행|광역/.test(routeTypeLabel)) return 'EXPRESS';
  if (/좌석/.test(routeTypeLabel)) return 'SEAT';
  if (Object.hasOwn(FARES, routeType)) return routeType;
  if (routeType === 'WIDE' || /^M\d/i.test(routeNo)) return 'EXPRESS';
  return 'REGULAR';
}

export function hasSelectedRideStops(row) {
  return Boolean(row.boardStation?.id && row.alightStation?.id && row.boardStop?.trim() && row.alightStop?.trim() &&
    row.boardStation.name === row.boardStop && row.alightStation.name === row.alightStop);
}

function canTransfer(last, row, count) {
  if (!last || !row.isTransfer || count >= TRANSFER.max || last.rider !== row.rider ||
      (row.routeNo ? row.routeNo === last.routeNo : !hasSelectedRideStops(row))) return false;
  const off = last.alightedAt ?? last.timestamp;
  const hour = new Date(off + KST).getUTCHours();
  const night = hour >= TRANSFER.nightStart || hour < TRANSFER.nightEnd;
  const limit = night ? TRANSFER.nightMinutes : TRANSFER.dayMinutes;
  return row.timestamp >= off && row.timestamp - off <= limit * 60000;
}

// Price the entire ordered chain before selecting a month, including rides over KST midnight.
export function priceRides(rows) {
  let last, count, base, included, distance, charged;
  return [...rows].sort((a, b) => a.timestamp - b.timestamp).map(row => {
    const rider = Object.hasOwn(RIDERS, row.rider) ? row.rider : 'adult';
    const type = busFareType(row);
    const fare = FARES[type];
    const transfer = canTransfer(last, { ...row, rider }, count);
    if (!transfer) count = base = included = distance = charged = 0;
    else count++;
    distance += Math.max(0, Number(row.distanceMeters) || 0);
    base = Math.max(base, fare[rider]);
    included = Math.max(included, fare.km * 1000);
    // 단독 이용은 거리비례 시내버스만 최대 7구간을 적용한다.
    const steps = Math.max(0, Math.ceil((distance - included) / 5000));
    const units = transfer ? steps : type === 'REGULAR' ? Math.min(7, steps) : 0;
    const estimate = Math.max(0, base + units * EXTRA_PER_5KM[rider] - charged);
    charged += estimate;
    const amount = Number.isSafeInteger(row.amount) && row.amount >= 0 ? row.amount : estimate;
    const saving = transfer ? Math.max(0, fare[rider] - amount) : 0;
    last = { ...row, rider };
    return { ...row, rider, routeType: type, amount, isManualFare: row.amount != null, estimate, saving, transfer, date: kstTime(row.timestamp).slice(0, 10) };
  });
}

export function summarizeMonth(rows, month = kstMonth()) {
  const days = new Map();
  let total = 0, saving = 0, count = 0;
  for (const row of priceRides(rows).reverse()) {
    if (!row.date.startsWith(month + '-')) continue;
    if (!days.has(row.date)) days.set(row.date, []);
    days.get(row.date).push(row);
    total += row.amount;
    saving += row.saving;
    count++;
  }
  return { month, total, saving, count, days };
}

export const emptyLedger = () => ({ rider: 'adult', rows: [], deleted: [] });

// The rolling sensor log is bounded to 200 events. The archive is independent.
// Only remember deleted IDs while the source log can still replay them.
export function mergeConfirmations(ledger, events) {
  const rows = new Map(ledger.rows.map(row => [row.id, row]));
  const removed = new Set(ledger.deleted);
  const replayable = new Set();
  for (const event of events) {
    if (!event?.id || event.simulation || !Number.isFinite(event.timestamp) || Math.abs(event.timestamp) > 8e15) continue;
    if (removed.has(event.id)) { replayable.add(event.id); continue; }
    const old = rows.get(event.id);
    if (!old) {
      rows.set(event.id, {
        ...event, source: 'auto', routeType: busFareType(event),
        rider: Object.hasOwn(RIDERS, event.rider) ? event.rider : ledger.rider,
        routeNo: String(event.routeNo || ''), amount: null,
      });
    } else if (old.source === 'auto' && ((event.alightedAt && !old.alightedAt) ||
               (!old.alightStop && event.alightStop && !old.editedStop))) {
      rows.set(event.id, {
        ...old, alightedAt: event.alightedAt ?? old.alightedAt,
        alightStop: old.editedStop ? old.alightStop : event.alightStop || old.alightStop,
        distanceMeters: old.editedDistance ? old.distanceMeters : event.distanceMeters ?? old.distanceMeters,
      });
    }
  }
  return { ...ledger, rows: [...rows.values()], deleted: [...replayable] };
}

function validRide(row) {
  return row.id && (row.routeNo || hasSelectedRideStops(row)) && Number.isFinite(row.timestamp) &&
    (row.amount == null || (Number.isSafeInteger(row.amount) && row.amount >= 0));
}

export function saveRide(ledger, ride) {
  const old = ledger.rows.find(row => row.id === ride.id);
  const next = { ...old, ...ride };
  next.routeNo = String(next.routeNo ?? '').trim();
  if (!validRide(next)) {
    throw new Error('탑승 시각과 금액을 확인하고, 노선번호를 입력하거나 승·하차 정류장을 모두 검색해 선택해 주세요.');
  }
  if (old) {
    // A manual change supersedes the GBIS description of the original route.
    if (next.routeType !== old.routeType) delete next.routeTypeLabel;
    if (next.alightStop !== old.alightStop || next.alightStation?.id !== old.alightStation?.id) next.editedStop = true;
    if (next.distanceMeters !== old.distanceMeters || next.distanceSource !== old.distanceSource) next.editedDistance = true;
    if (next.timestamp !== old.timestamp && old.alightedAt) next.alightedAt += next.timestamp - old.timestamp;
  }
  return { ...ledger, rows: old ? ledger.rows.map(r => r === old ? next : r) : [...ledger.rows, next] };
}

export function previewRideFare(ledger, ride) {
  const candidate = { ...ride, id: ride.id || Symbol(), routeNo: String(ride.routeNo ?? '').trim() };
  if (!validRide(candidate)) return null;
  const { rows } = saveRide(ledger, candidate);
  return priceRides(rows).find(row => row.id === candidate.id);
}

export function deleteRide(ledger, id) {
  const row = ledger.rows.find(r => r.id === id);
  return { ...ledger, rows: ledger.rows.filter(r => r.id !== id),
    deleted: row?.source === 'auto' ? [...ledger.deleted, id] : ledger.deleted };
}

export function updateLedger(storage, change = state => state) {
  const raw = storage.getItem(LEDGER_KEY);
  const ledger = raw ? JSON.parse(raw) : emptyLedger();
  const events = JSON.parse(storage.getItem(EVENTS_KEY) || '[]');
  const next = change(mergeConfirmations(ledger, Array.isArray(events) ? events : []));
  const encoded = JSON.stringify(next);
  if (encoded !== raw) storage.setItem(LEDGER_KEY, encoded);
  return next;
}

// Timed recommendations and confirmed rides share the same card estimate.
// The old comparison helper also accepts untimed legs and separate airport fares.
export function timedPlanFare(legs) {
  const rides = legs.filter(leg => leg?.mode === 'BUS');
  if (!rides.length || rides.some(leg => leg.routeType === 'AIRPORT' || !Number.isFinite(Date.parse(leg.boardingAt)))) return null;
  const rows = rides.map((leg, i) => ({
    routeNo: leg.routeName, routeType: leg.routeType, routeTypeLabel: leg.routeTypeLabel,
    timestamp: Date.parse(leg.boardingAt), alightedAt: Date.parse(leg.boardingAt) + leg.rideSec * 1000,
    distanceMeters: leg.distanceMeters, isTransfer: i > 0,
  }));
  const sum = rider => priceRides(rows.map(row => ({ ...row, rider }))).reduce((n, row) => n + row.amount, 0);
  return { adult: sum('adult'), youth: sum('youth') };
}
