/**
 * Pure crowding & seating comfort evaluation engine (Browser & Node.js compatible).
 * Scores crowding level and remaining seats (especially for WIDE / EXPRESS buses).
 */

const VALID_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH', 'FULL', 'UNKNOWN']);

const BASE_CROWDING_MAP = {
  LOW: {
    comfortScore: 88,
    level: 'LOW',
    labelKo: '여유',
    recommendationKo: '차내가 여유로워 쾌적하게 탑승할 수 있습니다.',
  },
  MEDIUM: {
    comfortScore: 62,
    level: 'MEDIUM',
    labelKo: '보통',
    recommendationKo: '무난하게 탑승 가능하며 이동에 불편이 적습니다.',
  },
  HIGH: {
    comfortScore: 34,
    level: 'HIGH',
    labelKo: '혼잡',
    recommendationKo: '승객이 많습니다. 급하지 않다면 다음 차량도 고려해 보세요.',
  },
  FULL: {
    comfortScore: 14,
    level: 'FULL',
    labelKo: '매우 혼잡',
    recommendationKo: '매우 혼잡하여 탑승이 어려울 수 있습니다. 다음 버스를 권장합니다.',
  },
  UNKNOWN: {
    comfortScore: 50,
    level: 'UNKNOWN',
    labelKo: '혼잡도 미제공',
    recommendationKo: '실시간 혼잡도 정보가 아직 제공되지 않는 차량입니다.',
  },
};

function clampScore(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalizeLevel(crowding) {
  if (typeof crowding !== 'string') return 'UNKNOWN';
  const upper = crowding.trim().toUpperCase();
  return VALID_LEVELS.has(upper) ? upper : 'UNKNOWN';
}

function normalizeSeats(remainSeats) {
  if (remainSeats === null || remainSeats === undefined || remainSeats === '') return null;
  const num = Number(remainSeats);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

/**
 * Evaluates boarding comfort score and Korean guidance from crowding & remaining seats.
 *
 * @param {object} [params]
 * @param {'LOW'|'MEDIUM'|'HIGH'|'FULL'|'UNKNOWN'} [params.crowding='UNKNOWN']
 * @param {number|null} [params.remainSeats=null]
 * @param {'REGULAR'|'EXPRESS'|'WIDE'|'VILLAGE'|'NIGHT'|'OTHER'} [params.routeType='REGULAR']
 * @returns {{
 *   comfortScore: number,
 *   level: 'LOW'|'MEDIUM'|'HIGH'|'FULL'|'UNKNOWN',
 *   labelKo: string,
 *   recommendationKo: string
 * }}
 */
export function evaluateCrowdingScore({
  crowding = 'UNKNOWN',
  remainSeats = null,
  routeType = 'REGULAR',
} = {}) {
  const normalizedLevel = normalizeLevel(crowding);
  const normalizedRouteType =
    typeof routeType === 'string' && routeType.trim() ? routeType.trim().toUpperCase() : 'REGULAR';
  const isSeatedRoute = ['WIDE', 'EXPRESS', 'AIRPORT'].includes(normalizedRouteType);
  const seats = isSeatedRoute ? normalizeSeats(remainSeats) : null;

  if (seats !== null) {
    if (seats === 0 || normalizedLevel === 'FULL') {
      const score = seats === 0 ? 10 : 16;
      return {
        comfortScore: clampScore(score),
        level: 'FULL',
        labelKo: seats === 0 ? '만석' : '매우 혼잡',
        recommendationKo:
          seats === 0
            ? '잔여 좌석이 0석입니다. 입석이 제한될 수 있으니 다음 버스를 권장합니다.'
            : '빈 좌석이 적고 매우 혼잡합니다. 다음 버스를 이용하는 편이 좋습니다.',
      };
    }

    if (seats <= 4) {
      const seatScore = 30 + seats * 4;
      const levelOffset = normalizedLevel === 'HIGH' ? -3 : normalizedLevel === 'LOW' ? 3 : 0;
      return {
        comfortScore: clampScore(seatScore + levelOffset),
        level: 'HIGH',
        labelKo: '혼잡',
        recommendationKo: `잔여 좌석이 ${seats}석뿐입니다. 정류장에서 바로 탑승 준비하세요.`,
      };
    }

    if (seats <= 14) {
      const seatScore = 56 + ((seats - 5) / 9) * 18;
      const levelOffset =
        normalizedLevel === 'HIGH' ? -6 : normalizedLevel === 'LOW' ? 5 : 0;
      const derivedLevel = normalizedLevel === 'HIGH' && seats <= 7 ? 'HIGH' : 'MEDIUM';
      return {
        comfortScore: clampScore(seatScore + levelOffset),
        level: derivedLevel,
        labelKo: derivedLevel === 'HIGH' ? '혼잡' : '보통',
        recommendationKo: `잔여 ${seats}석으로 착석 가능성이 보통입니다.`,
      };
    }

    const seatScore = 78 + (Math.min(seats - 15, 30) / 30) * 19;
    const levelOffset = normalizedLevel === 'MEDIUM' ? -4 : 0;
    return {
      comfortScore: clampScore(seatScore + levelOffset),
      level: 'LOW',
      labelKo: '여유',
      recommendationKo: `잔여 ${seats}석으로 여유롭게 앉아서 이동할 수 있습니다.`,
    };
  }

  const base = BASE_CROWDING_MAP[normalizedLevel] || BASE_CROWDING_MAP.UNKNOWN;
  return {
    comfortScore: base.comfortScore,
    level: base.level,
    labelKo: base.labelKo,
    recommendationKo: base.recommendationKo,
  };
}
