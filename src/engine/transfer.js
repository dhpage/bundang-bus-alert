/**
 * Pure transfer feasibility & buffer calculation engine (Browser & Node.js compatible).
 * Computes transfer buffer seconds, success score (0-100), and feasibility grade.
 */

function extractEtaSeconds(leg) {
  if (typeof leg === 'number') {
    return Number.isFinite(leg) && leg >= 0 ? Math.round(leg) : null;
  }
  if (!leg || typeof leg !== 'object') {
    return null;
  }
  const candidates = [leg.adjustedEtaSec, leg.rawEtaSec, leg.etaSec];
  for (const candidate of candidates) {
    if (candidate !== null && candidate !== undefined && candidate !== '') {
      const num = Number(candidate);
      if (Number.isFinite(num) && num >= 0) {
        return Math.round(num);
      }
    }
  }
  return null;
}

function extractRouteLabel(leg, fallback) {
  if (leg && typeof leg === 'object' && typeof leg.routeName === 'string' && leg.routeName.trim()) {
    return `${leg.routeName.trim()}번`;
  }
  return fallback;
}

function formatDurationKo(totalSec) {
  const abs = Math.abs(Math.round(totalSec));
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  if (mins === 0) return `${secs}초`;
  if (secs === 0) return `${mins}분`;
  return `${mins}분 ${secs}초`;
}

function computeTransferScore(bufferSec) {
  if (bufferSec >= 180) {
    const extra = Math.min(bufferSec - 180, 420);
    return Math.min(98, Math.round(80 + (extra / 420) * 18));
  }
  if (bufferSec >= 30) {
    return Math.round(45 + ((bufferSec - 30) / 150) * 34);
  }
  if (bufferSec >= 0) {
    return Math.round(28 + (bufferSec / 30) * 16);
  }
  if (bufferSec >= -120) {
    return Math.max(5, Math.round(27 + (bufferSec / 120) * 22));
  }
  return 0;
}

/**
 * Evaluates transfer feasibility between legA (alighting leg) and legB (connecting leg).
 *
 * @param {object} [params]
 * @param {number|object|null} [params.legA] ETA in seconds or object with adjustedEtaSec / rawEtaSec
 * @param {number|object|null} [params.legB] ETA in seconds or object with adjustedEtaSec / rawEtaSec
 * @param {number} [params.walkSec=120] Walking transfer duration in seconds
 * @returns {{
 *   transferScore: number,
 *   bufferSec: number|null,
 *   feasibility: 'SAFE'|'TIGHT'|'RISKY',
 *   summaryKo: string
 * }}
 */
export function evaluateTransferOption({ legA = null, legB = null, walkSec = 120 } = {}) {
  const etaA = extractEtaSeconds(legA);
  const etaB = extractEtaSeconds(legB);

  if (etaA === null || etaB === null) {
    return {
      transferScore: 0,
      bufferSec: null,
      feasibility: 'RISKY',
      summaryKo: '도착 예정 정보가 부족해 환승 여유 시간을 계산할 수 없습니다.',
    };
  }

  const parsedWalk = Number(walkSec);
  const safeWalkSec = Number.isFinite(parsedWalk) && parsedWalk >= 0 ? Math.round(parsedWalk) : 120;
  const bufferSec = Math.round(etaB - (etaA + safeWalkSec));
  const transferScore = computeTransferScore(bufferSec);

  const labelA = extractRouteLabel(legA, '하차 노선');
  const labelB = extractRouteLabel(legB, '환승 노선');
  const walkText = formatDurationKo(safeWalkSec);

  if (bufferSec >= 180) {
    return {
      transferScore,
      bufferSec,
      feasibility: 'SAFE',
      summaryKo: `${labelA} 하차 후 도보(${walkText})를 포함해 약 ${formatDurationKo(
        bufferSec
      )} 여유가 있어 ${labelB} 환승이 안정적입니다.`,
    };
  }

  if (bufferSec >= 30) {
    return {
      transferScore,
      bufferSec,
      feasibility: 'TIGHT',
      summaryKo: `도보(${walkText}) 후 여유가 약 ${formatDurationKo(
        bufferSec
      )}로 빠듯합니다. 신호 대기 시 ${labelB} 탑승을 서둘러야 합니다.`,
    };
  }

  if (bufferSec >= 0) {
    return {
      transferScore,
      bufferSec,
      feasibility: 'RISKY',
      summaryKo: `도보(${walkText}) 후 여유가 ${formatDurationKo(
        bufferSec
      )}에 불과해 ${labelB} 환승을 놓칠 위험이 큽니다.`,
    };
  }

  return {
    transferScore,
    bufferSec,
    feasibility: 'RISKY',
    summaryKo: `도보(${walkText}) 시간을 고려하면 약 ${formatDurationKo(
      bufferSec
    )} 부족해 이번 ${labelB} 차량 환승이 어렵습니다. 다음 배차를 확인하세요.`,
  };
}
