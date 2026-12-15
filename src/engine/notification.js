/**
 * Pure boarding approach alert evaluator (Browser & Node.js compatible).
 * Triggers exactly once per decreasing stop threshold from 3 stops away -> 1 stop away
 * for the tracked firstBus vehicle, preventing duplicates and handling passed vehicles.
 */

const MIN_ALERT_STOPS = 1;
const MAX_ALERT_STOPS = 3;

/** Identifies a route's particular visit to a station. */
export function getArrivalWatchKey(arrival = {}) {
  return `${arrival.stationId}:${arrival.routeId}:${arrival.staOrder ?? arrival.schedule?.staOrder ?? ''}`;
}

function toPositiveInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

function formatEtaText(rawEtaSec) {
  if (rawEtaSec === null || rawEtaSec === undefined) return '잠시 후 도착';
  const sec = Math.max(0, Math.round(Number(rawEtaSec)));
  if (sec <= 60) return '곧 도착 (1분 이내)';
  const mins = Math.round(sec / 60);
  return `약 ${mins}분 후 도착`;
}

/**
 * Evaluates whether an approach alert (3 -> 2 -> 1 stops away) should fire.
 *
 * @param {object} [params]
 * @param {object|null} [params.arrival] NormalizedArrival
 * @param {object|null} [params.watchEntry] { stationId, stationName, routeId, routeName, vehicleNo, lastNotifiedStops, completed }
 * @returns {{
 *   shouldNotify: boolean,
 *   stopsAway: number|null,
 *   etaMin: number|null,
 *   etaText: string,
 *   currentStationName: string|null,
 *   vehicleNo: string|null,
 *   title: string,
 *   message: string,
 *   completed: boolean,
 *   nextWatchEntry: object|null
 * }}
 */
export function evaluateApproachAlert({ arrival = null, watchEntry = null } = {}) {
  if (!watchEntry || typeof watchEntry !== 'object') {
    return {
      shouldNotify: false,
      stopsAway: null,
      etaMin: null,
      etaText: '',
      currentStationName: null,
      vehicleNo: null,
      title: '',
      message: '',
      completed: false,
      nextWatchEntry: null,
    };
  }

  if (watchEntry.completed) {
    return {
      shouldNotify: false,
      stopsAway: null,
      etaMin: null,
      etaText: '',
      currentStationName: null,
      vehicleNo: watchEntry.vehicleNo || null,
      title: '',
      message: '승차 알림이 이미 완료되었습니다.',
      completed: true,
      nextWatchEntry: { ...watchEntry, completed: true },
    };
  }

  const firstBus = arrival?.firstBus || null;
  const stopsAway = firstBus ? toPositiveInt(firstBus.stopsAway) : null;
  const currentVehicleNo =
    typeof firstBus?.vehicleNo === 'string' && firstBus.vehicleNo.trim()
      ? firstBus.vehicleNo.trim()
      : null;

  const trackedVehicleNo =
    typeof watchEntry.vehicleNo === 'string' && watchEntry.vehicleNo.trim()
      ? watchEntry.vehicleNo.trim()
      : null;

  const prevLastNotified =
    watchEntry.lastNotifiedStops === undefined || watchEntry.lastNotifiedStops === null
      ? Infinity
      : Number(watchEntry.lastNotifiedStops);

  // If previously notified at 1 stop away and the tracked vehicle has passed (gone or switched vehicle)
  const vehicleChangedAfterFinal =
    trackedVehicleNo &&
    prevLastNotified <= 1 &&
    (!firstBus || (currentVehicleNo && currentVehicleNo !== trackedVehicleNo));

  if (vehicleChangedAfterFinal) {
    return {
      shouldNotify: false,
      stopsAway: null,
      etaMin: null,
      etaText: '',
      currentStationName: firstBus?.currentStationName || null,
      vehicleNo: trackedVehicleNo,
      title: '',
      message: '알림 대상 차량이 정류소를 통과하여 승차 알림이 자동 종료되었습니다.',
      completed: true,
      nextWatchEntry: {
        ...watchEntry,
        completed: true,
      },
    };
  }

  if (!firstBus || stopsAway === null) {
    return {
      shouldNotify: false,
      stopsAway: null,
      etaMin: null,
      etaText: '',
      currentStationName: null,
      vehicleNo: trackedVehicleNo || currentVehicleNo,
      title: '',
      message: '',
      completed: false,
      nextWatchEntry: { ...watchEntry },
    };
  }

  // If vehicle changed before reaching 1 stop (e.g., bus overtook or skipped), reset threshold for new bus
  const isSameOrNewTracking =
    !trackedVehicleNo || !currentVehicleNo || trackedVehicleNo === currentVehicleNo;

  const effectiveLastStops = isSameOrNewTracking ? prevLastNotified : Infinity;
  const resolvedVehicleNo = currentVehicleNo || trackedVehicleNo;

  const rawEtaSec = toPositiveInt(firstBus.rawEtaSec);
  const etaMin = rawEtaSec !== null ? Math.max(1, Math.round(rawEtaSec / 60)) : null;
  const etaText = formatEtaText(rawEtaSec);
  const currentStationName = firstBus.currentStationName || null;
  const routeName = arrival?.routeName || watchEntry.routeName || '';
  const stationName = arrival?.stationName || watchEntry.stationName || '선택 정류소';

  if (
    stopsAway >= MIN_ALERT_STOPS &&
    stopsAway <= MAX_ALERT_STOPS &&
    stopsAway < effectiveLastStops
  ) {
    const isFinalStop = stopsAway === 1;
    const stopPrefix = `${routeName ? `${routeName}번 ` : ''}${stopsAway}정거장 전`;
    const locationPart = currentStationName ? ` (${currentStationName} 부근)` : '';
    const title = isFinalStop
      ? `${routeName ? `${routeName}번 ` : ''}곧 도착 · 1정거장 전!`
      : `${stopPrefix} 승차 알림`;
    const message = `${stationName} 기준 ${etaText} · 현재 ${stopsAway}정거장 전${locationPart}${
      isFinalStop ? ' — 탑승 준비해 주세요.' : ''
    }`;

    return {
      shouldNotify: true,
      stopsAway,
      etaMin,
      etaText,
      currentStationName,
      vehicleNo: resolvedVehicleNo,
      title,
      message,
      completed: isFinalStop,
      nextWatchEntry: {
        ...watchEntry,
        routeName: routeName || watchEntry.routeName,
        stationName: stationName || watchEntry.stationName,
        vehicleNo: resolvedVehicleNo,
        lastNotifiedStops: stopsAway,
        completed: isFinalStop,
      },
    };
  }

  // Handle direct 0-stop arrival if 1-stop notification was missed between polls
  if (stopsAway === 0 && effectiveLastStops > 1) {
    const title = `${routeName ? `${routeName}번 ` : ''}정류소 진입 중`;
    const message = `${stationName}에 차량이 진입하고 있습니다 (${etaText}).`;
    return {
      shouldNotify: true,
      stopsAway: 0,
      etaMin: etaMin ?? 1,
      etaText,
      currentStationName,
      vehicleNo: resolvedVehicleNo,
      title,
      message,
      completed: true,
      nextWatchEntry: {
        ...watchEntry,
        routeName: routeName || watchEntry.routeName,
        stationName: stationName || watchEntry.stationName,
        vehicleNo: resolvedVehicleNo,
        lastNotifiedStops: 0,
        completed: true,
      },
    };
  }

  return {
    shouldNotify: false,
    stopsAway,
    etaMin,
    etaText,
    currentStationName,
    vehicleNo: resolvedVehicleNo,
    title: '',
    message: '',
    completed: Boolean(watchEntry.completed),
    nextWatchEntry: {
      ...watchEntry,
      vehicleNo: resolvedVehicleNo,
      lastNotifiedStops: effectiveLastStops,
    },
  };
}
