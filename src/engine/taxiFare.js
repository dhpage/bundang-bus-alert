import { timedPlanFare } from './fareLedger.js';
/**
 * Pure Seongnam-si (Gyeonggi) taxi fare & Gyeonggi bus fare comparison engine.
 * 100% pure functions (Browser & Node.js compatible, no window/document/fetch/localStorage).
 */

export const SEONGNAM_TAXI_FARE_POLICY = Object.freeze({
  BASE_FARE_KRW: 4800,
  BASE_DISTANCE_METERS: 1600,
  DISTANCE_STEP_METERS: 131,
  DISTANCE_STEP_FARE_KRW: 100,
  TIME_STEP_SEC: 30,
  TIME_STEP_FARE_KRW: 100,
  LATE_NIGHT_START_HOUR: 23,
  LATE_NIGHT_END_HOUR: 4,
  LATE_NIGHT_SURCHARGE_RATE: 0.3,
  ROAD_DETOUR_FACTOR: 1.32,
  AVG_CITY_SPEED_KMH_DAY: 28,
  AVG_CITY_SPEED_KMH_NIGHT: 36,
  LOW_SPEED_SHARE: 0.28,
});

export const GYEONGGI_BUS_FARE_POLICY = Object.freeze({
  ADULT: Object.freeze({
    REGULAR: 1450,
    VILLAGE: 1350,
    WIDE: 2800,
    EXPRESS: 2800,
    AIRPORT: 10000,
    NIGHT: 1450,
    OTHER: 1450,
  }),
  YOUTH: Object.freeze({
    REGULAR: 1010,
    VILLAGE: 950,
    WIDE: 1960,
    EXPRESS: 1960,
    AIRPORT: 7000,
    NIGHT: 1010,
    OTHER: 1010,
  }),
  FREE_DISTANCE_METERS: 10000,
  DISTANCE_STEP_METERS: 5000,
  EXTRA_ADULT_FARE_KRW: 100,
  EXTRA_YOUTH_FARE_KRW: 80,
  ROUNDING_UNIT_KRW: 10,
});

export const TAXI_FARE_DISCLAIMER_KO =
  '예상 참고 요금입니다. 도로 소통·신호 대기·운행 경로에 따라 실제 택시 요금과 차이가 있을 수 있습니다.';

function toFiniteNonNegative(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

function roundToUnit(value, unit = 10) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value / unit) * unit;
}

function extractKstHour(departAt) {
  if (typeof departAt === 'number' && Number.isFinite(departAt)) {
    if (departAt >= 0 && departAt <= 23) {
      return Math.floor(departAt);
    }
    if (departAt > 24) {
      const date = new Date(departAt);
      if (!Number.isNaN(date.getTime())) {
        return (date.getUTCHours() + 9) % 24;
      }
    }
    return ((Math.floor(departAt) % 24) + 24) % 24;
  }

  if (typeof departAt === 'string') {
    const trimmed = departAt.trim();
    if (/^\d{1,2}(?::\d{2})?$/.test(trimmed)) {
      const hour = Number(trimmed.split(':')[0]);
      if (Number.isFinite(hour) && hour >= 0 && hour <= 23) {
        return hour;
      }
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return (parsed.getUTCHours() + 9) % 24;
    }
  }

  if (departAt instanceof Date && !Number.isNaN(departAt.getTime())) {
    return (departAt.getUTCHours() + 9) % 24;
  }

  const now = new Date();
  return (now.getUTCHours() + 9) % 24;
}

/**
 * Determines whether the given departure time falls into Seongnam late-night surcharge hours (23:00~04:00 KST).
 *
 * @param {Date|string|number|null} [departAt]
 * @returns {boolean}
 */
export function isLateNightKst(departAt = null) {
  const hour = extractKstHour(departAt);
  return (
    hour >= SEONGNAM_TAXI_FARE_POLICY.LATE_NIGHT_START_HOUR ||
    hour < SEONGNAM_TAXI_FARE_POLICY.LATE_NIGHT_END_HOUR
  );
}

function normalizeBusRouteType(routeType) {
  const key = typeof routeType === 'string' ? routeType.trim().toUpperCase() : 'REGULAR';
  if (GYEONGGI_BUS_FARE_POLICY.ADULT[key] !== undefined) {
    return key;
  }
  return 'REGULAR';
}

/**
 * Calculates adult and youth bus trip fare with metropolitan integrated transfer discount.
 *
 * @param {object} [params]
 * @param {Array<object>} [params.legs=[]]
 * @param {number} [params.totalDistanceMeters=0]
 * @returns {{
 *   adult: number,
 *   youth: number,
 *   transferDiscountApplied: boolean,
 *   breakdownKo: string
 * }}
 */
export function calculateBusTripFare({ legs = [], totalDistanceMeters = 0 } = {}) {
  const safeLegs = Array.isArray(legs) ? legs : [];
  const busLegs = safeLegs.filter((leg) => {
    if (!leg || typeof leg !== 'object') return false;
    if (leg.mode && String(leg.mode).toUpperCase() !== 'BUS') return false;
    return true;
  });

  if (busLegs.length === 0) {
    return {
      adult: 0,
      youth: 0,
      transferDiscountApplied: false,
      breakdownKo: '버스 탑승 구간이 없어 버스 요금이 부과되지 않습니다.',
    };
  }

  let maxAdultBase = 0;
  let maxYouthBase = 0;
  let summedBusMeters = 0;

  for (const leg of busLegs) {
    const typeKey = normalizeBusRouteType(leg.routeType);
    const adultBase = GYEONGGI_BUS_FARE_POLICY.ADULT[typeKey];
    const youthBase = GYEONGGI_BUS_FARE_POLICY.YOUTH[typeKey];
    if (adultBase > maxAdultBase) maxAdultBase = adultBase;
    if (youthBase > maxYouthBase) maxYouthBase = youthBase;
    summedBusMeters += toFiniteNonNegative(leg.distanceMeters, 0);
  }

  const effectiveDistanceMeters =
    toFiniteNonNegative(totalDistanceMeters, 0) > 0
      ? toFiniteNonNegative(totalDistanceMeters, 0)
      : summedBusMeters;

  const extraSteps =
    effectiveDistanceMeters > GYEONGGI_BUS_FARE_POLICY.FREE_DISTANCE_METERS
      ? Math.ceil(
          (effectiveDistanceMeters - GYEONGGI_BUS_FARE_POLICY.FREE_DISTANCE_METERS) /
            GYEONGGI_BUS_FARE_POLICY.DISTANCE_STEP_METERS
        )
      : 0;

  const adult = roundToUnit(
    maxAdultBase + extraSteps * GYEONGGI_BUS_FARE_POLICY.EXTRA_ADULT_FARE_KRW,
    GYEONGGI_BUS_FARE_POLICY.ROUNDING_UNIT_KRW
  );
  const youth = roundToUnit(
    maxYouthBase + extraSteps * GYEONGGI_BUS_FARE_POLICY.EXTRA_YOUTH_FARE_KRW,
    GYEONGGI_BUS_FARE_POLICY.ROUNDING_UNIT_KRW
  );

  const transferDiscountApplied = busLegs.length > 1;
  const parts = [];
  if (transferDiscountApplied) {
    parts.push('수도권 통합환승할인 적용(최고 기본요금 1회 부과)');
  } else {
    parts.push('단일 노선 교통카드 요금');
  }
  if (extraSteps > 0) {
    parts.push(`10km 초과 거리비례(${extraSteps * GYEONGGI_BUS_FARE_POLICY.EXTRA_ADULT_FARE_KRW}원) 포함`);
  }

  return {
    adult,
    youth,
    transferDiscountApplied,
    breakdownKo: parts.join(' · '),
  };
}

/**
 * Estimates Seongnam medium taxi fare and travel duration.
 *
 * @param {object} [params]
 * @param {number} [params.straightDistanceMeters=0]
 * @param {number|null} [params.roadDistanceMeters=null]
 * @param {Date|string|number|null} [params.departAt=null]
 * @returns {{
 *   estimatedTaxiFareKrw: number,
 *   estimatedTaxiDurationMin: number,
 *   estimatedTaxiDurationSec: number,
 *   roadDistanceMeters: number,
 *   roadDistanceKm: number,
 *   isLateNight: boolean,
 *   surchargeRate: number,
 *   disclaimerKo: string
 * }}
 */
export function estimateTaxiFare({
  straightDistanceMeters = 0,
  roadDistanceMeters = null,
  departAt = null,
} = {}) {
  const explicitRoad =
    roadDistanceMeters !== null && roadDistanceMeters !== undefined
      ? toFiniteNonNegative(roadDistanceMeters, 0)
      : 0;
  const straight = toFiniteNonNegative(straightDistanceMeters, 0);
  const resolvedRoadMeters =
    explicitRoad > 0
      ? Math.round(explicitRoad)
      : Math.round(straight * SEONGNAM_TAXI_FARE_POLICY.ROAD_DETOUR_FACTOR);

  const lateNight = isLateNightKst(departAt);
  const surchargeRate = lateNight ? SEONGNAM_TAXI_FARE_POLICY.LATE_NIGHT_SURCHARGE_RATE : 0;
  const avgSpeedKmh = lateNight
    ? SEONGNAM_TAXI_FARE_POLICY.AVG_CITY_SPEED_KMH_NIGHT
    : SEONGNAM_TAXI_FARE_POLICY.AVG_CITY_SPEED_KMH_DAY;

  const speedMps = (avgSpeedKmh * 1000) / 3600;
  const rawDurationSec = resolvedRoadMeters > 0 ? Math.round(resolvedRoadMeters / speedMps) : 0;
  const estimatedTaxiDurationSec = resolvedRoadMeters > 0 ? Math.max(60, rawDurationSec) : 0;
  const estimatedTaxiDurationMin =
    estimatedTaxiDurationSec > 0 ? Math.max(1, Math.round(estimatedTaxiDurationSec / 60)) : 0;

  const extraDistMeters = Math.max(
    0,
    resolvedRoadMeters - SEONGNAM_TAXI_FARE_POLICY.BASE_DISTANCE_METERS
  );
  const distanceFare =
    Math.floor(extraDistMeters / SEONGNAM_TAXI_FARE_POLICY.DISTANCE_STEP_METERS) *
    SEONGNAM_TAXI_FARE_POLICY.DISTANCE_STEP_FARE_KRW;

  const billableRatio =
    resolvedRoadMeters > SEONGNAM_TAXI_FARE_POLICY.BASE_DISTANCE_METERS
      ? extraDistMeters / resolvedRoadMeters
      : 0;
  const lowSpeedSec = Math.round(
    estimatedTaxiDurationSec * SEONGNAM_TAXI_FARE_POLICY.LOW_SPEED_SHARE * billableRatio
  );
  const timeFare =
    Math.floor(lowSpeedSec / SEONGNAM_TAXI_FARE_POLICY.TIME_STEP_SEC) *
    SEONGNAM_TAXI_FARE_POLICY.TIME_STEP_FARE_KRW;

  const baseMeterFare = SEONGNAM_TAXI_FARE_POLICY.BASE_FARE_KRW + distanceFare + timeFare;
  const withSurcharge = baseMeterFare * (1 + surchargeRate);
  const estimatedTaxiFareKrw = Math.max(
    SEONGNAM_TAXI_FARE_POLICY.BASE_FARE_KRW,
    roundToUnit(withSurcharge, 100)
  );

  return {
    estimatedTaxiFareKrw,
    estimatedTaxiDurationMin,
    estimatedTaxiDurationSec,
    roadDistanceMeters: resolvedRoadMeters,
    roadDistanceKm: Number((resolvedRoadMeters / 1000).toFixed(1)),
    isLateNight: lateNight,
    surchargeRate,
    disclaimerKo: TAXI_FARE_DISCLAIMER_KO,
  };
}

/**
 * Compares estimated taxi fare & duration against transit bus fare & duration.
 *
 * @param {object} [params]
 * @returns {{
 *   estimatedTaxiFareKrw: number,
 *   estimatedTaxiDurationMin: number,
 *   busFareAdultKrw: number,
 *   busFareYouthKrw: number,
 *   savingsAdultKrw: number,
 *   savingsYouthKrw: number,
 *   timeDiffMin: number,
 *   isLateNight: boolean,
 *   roadDistanceKm: number,
 *   disclaimerKo: string,
 *   summaryKo: string
 * }}
 */
export function compareTaxiAndBus({
  legs = [],
  straightDistanceMeters = 0,
  roadDistanceMeters = null,
  busDurationSec = 0,
  departAt = null,
} = {}) {
  const safeLegs = Array.isArray(legs) ? legs : [];
  const busLegMeters = safeLegs
    .filter((leg) => leg && (!leg.mode || String(leg.mode).toUpperCase() === 'BUS'))
    .reduce((sum, leg) => sum + toFiniteNonNegative(leg.distanceMeters, 0), 0);

  const effectiveStraight =
    toFiniteNonNegative(straightDistanceMeters, 0) > 0
      ? toFiniteNonNegative(straightDistanceMeters, 0)
      : busLegMeters;

  const busFare = timedPlanFare(safeLegs) ?? calculateBusTripFare({
    legs: safeLegs,
    totalDistanceMeters: busLegMeters > 0 ? busLegMeters : effectiveStraight,
  });

  const taxi = estimateTaxiFare({
    straightDistanceMeters: effectiveStraight,
    roadDistanceMeters,
    departAt,
  });

  const busFareAdultKrw = busFare.adult;
  const busFareYouthKrw = busFare.youth;
  const savingsAdultKrw = taxi.estimatedTaxiFareKrw - busFareAdultKrw;
  const savingsYouthKrw = taxi.estimatedTaxiFareKrw - busFareYouthKrw;

  const busDurationMin =
    toFiniteNonNegative(busDurationSec, 0) > 0
      ? Math.max(1, Math.round(toFiniteNonNegative(busDurationSec, 0) / 60))
      : 0;
  const timeDiffMin = busDurationMin - taxi.estimatedTaxiDurationMin;

  const formattedBus = busFareAdultKrw.toLocaleString('ko-KR');
  const formattedTaxi = taxi.estimatedTaxiFareKrw.toLocaleString('ko-KR');
  const formattedSavings = Math.abs(savingsAdultKrw).toLocaleString('ko-KR');

  const summaryKo =
    savingsAdultKrw > 0
      ? `버스 ${formattedBus}원 vs 택시 약 ${formattedTaxi}원 · 버스 이용 시 약 ${formattedSavings}원 절약`
      : `버스 ${formattedBus}원 vs 택시 약 ${formattedTaxi}원`;

  return {
    estimatedTaxiFareKrw: taxi.estimatedTaxiFareKrw,
    estimatedTaxiDurationMin: taxi.estimatedTaxiDurationMin,
    busFareAdultKrw,
    busFareYouthKrw,
    savingsAdultKrw,
    savingsYouthKrw,
    timeDiffMin,
    isLateNight: taxi.isLateNight,
    roadDistanceKm: taxi.roadDistanceKm,
    disclaimerKo: taxi.disclaimerKo,
    summaryKo,
  };
}
