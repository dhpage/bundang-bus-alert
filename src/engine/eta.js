/**
 * Pure ETA adjustment engine (Browser & Node.js compatible).
 * Adjusts raw bus arrival ETA using normalized signal states and road incidents.
 * No React hooks, DOM globals, storage, or network calls.
 */

const VALID_SIGNAL_STATES = new Set([
  'GREEN',
  'ARROW',
  'YELLOW',
  'RED',
  'FLASHING',
  'UNKNOWN',
]);

const SEVERITY_DEFAULT_DELAY_SEC = {
  LOW: 30,
  MODERATE: 90,
  HIGH: 180,
  CRITICAL: 300,
};

const SEVERITY_CONFIDENCE_PENALTY = {
  LOW: 0.03,
  MODERATE: 0.06,
  HIGH: 0.1,
  CRITICAL: 0.15,
};

const MAX_SIGNAL_PENALTY_SEC = 180;
const MAX_SINGLE_INCIDENT_DELAY_SEC = 1800;
const MAX_TOTAL_INCIDENT_PENALTY_SEC = 1800;

function toNonNegativeNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function resolveTargetBus(arrival, targetBus) {
  if (targetBus && typeof targetBus === 'object' && !Array.isArray(targetBus)) {
    return targetBus;
  }
  if (!arrival || typeof arrival !== 'object') {
    return null;
  }
  if (targetBus === 'secondBus' || targetBus === 'second') {
    return arrival.secondBus ?? null;
  }
  if (targetBus === 'firstBus' || targetBus === 'first' || targetBus === undefined) {
    if (arrival.firstBus !== undefined) {
      return arrival.firstBus ?? null;
    }
    if (arrival.rawEtaSec !== undefined) {
      return arrival;
    }
  }
  return null;
}

function computeSignalPenalty(signal) {
  if (!signal || typeof signal !== 'object') return 0;

  const rawState = typeof signal.phaseState === 'string' ? signal.phaseState.toUpperCase() : 'UNKNOWN';
  const phaseState = VALID_SIGNAL_STATES.has(rawState) ? rawState : 'UNKNOWN';
  const remainSec = toNonNegativeNumber(signal.remainSec);
  const cycleSec = toNonNegativeNumber(signal.cycleSec);

  if (phaseState === 'RED') {
    if (remainSec !== null) {
      return remainSec === 0 ? 0 : Math.round(Math.min(remainSec, 90) * 0.7);
    }
    if (cycleSec !== null && cycleSec > 0) {
      return Math.round(Math.min(cycleSec, 160) * 0.15);
    }
    return 15;
  }

  if (phaseState === 'YELLOW') {
    if (remainSec !== null) {
      return Math.round(Math.min(remainSec, 15) + 10);
    }
    return 12;
  }

  if (phaseState === 'FLASHING') {
    return 5;
  }

  return 0;
}

function computeIncidentPenalty(incident) {
  if (!incident || typeof incident !== 'object') {
    return { penaltySec: 0, severity: 'MODERATE' };
  }

  const rawSeverity = typeof incident.severity === 'string' ? incident.severity.toUpperCase() : 'MODERATE';
  const severity = SEVERITY_DEFAULT_DELAY_SEC[rawSeverity] ? rawSeverity : 'MODERATE';
  const explicitDelay = toNonNegativeNumber(incident.estimatedDelaySec);

  const penaltySec =
    explicitDelay !== null
      ? Math.round(Math.min(explicitDelay, MAX_SINGLE_INCIDENT_DELAY_SEC))
      : SEVERITY_DEFAULT_DELAY_SEC[severity];

  return { penaltySec, severity };
}

/**
 * Calculates signal- and incident-adjusted ETA in pure Plain JSON.
 *
 * @param {object} [params]
 * @param {object|null} [params.arrival] NormalizedArrival or bus arrival object
 * @param {Array<object>} [params.signals=[]] NormalizedSignal[] along the corridor
 * @param {Array<object>} [params.incidents=[]] NormalizedIncident[] affecting the corridor
 * @param {'firstBus'|'secondBus'|object} [params.targetBus='firstBus'] Target bus slot or direct bus ETA object
 * @returns {{
 *   rawEtaSec: number|null,
 *   adjustedEtaSec: number|null,
 *   deltaSec: number,
 *   signalPenaltySec: number,
 *   incidentPenaltySec: number,
 *   confidence: number,
 *   factors: Array<object>
 * }}
 */
export function calculateAdjustedEta({
  arrival = null,
  signals = [],
  incidents = [],
  targetBus = 'firstBus',
} = {}) {
  const bus = resolveTargetBus(arrival, targetBus);
  const rawEta = bus ? toNonNegativeNumber(bus.rawEtaSec) : null;

  if (rawEta === null) {
    return {
      rawEtaSec: null,
      adjustedEtaSec: null,
      deltaSec: 0,
      signalPenaltySec: 0,
      incidentPenaltySec: 0,
      confidence: 0,
      factors: [],
    };
  }

  const rawEtaSec = Math.round(rawEta);
  const signalList = Array.isArray(signals) ? signals : [];
  const incidentList = Array.isArray(incidents) ? incidents : [];
  const factors = [];

  let signalPenaltyAccum = 0;
  let knownSignalCount = 0;

  for (const signal of signalList) {
    if (!signal || typeof signal !== 'object') continue;
    const phaseState =
      typeof signal.phaseState === 'string' && VALID_SIGNAL_STATES.has(signal.phaseState.toUpperCase())
        ? signal.phaseState.toUpperCase()
        : 'UNKNOWN';

    if (phaseState !== 'UNKNOWN') {
      knownSignalCount += 1;
    }

    const penaltySec = computeSignalPenalty(signal);
    if (penaltySec > 0) {
      signalPenaltyAccum += penaltySec;
      factors.push({
        kind: 'SIGNAL',
        id: signal.signalId ?? null,
        label: signal.intersectionName || '교차로 신호',
        phaseState,
        remainSec: toNonNegativeNumber(signal.remainSec),
        penaltySec,
      });
    }
  }

  const signalPenaltySec = Math.min(MAX_SIGNAL_PENALTY_SEC, Math.round(signalPenaltyAccum));

  let incidentPenaltyAccum = 0;
  let incidentConfidenceDrop = 0;

  for (const incident of incidentList) {
    if (!incident || typeof incident !== 'object') continue;
    const { penaltySec, severity } = computeIncidentPenalty(incident);
    incidentConfidenceDrop += SEVERITY_CONFIDENCE_PENALTY[severity] ?? 0.05;

    if (penaltySec > 0) {
      incidentPenaltyAccum += penaltySec;
      factors.push({
        kind: 'INCIDENT',
        id: incident.incidentId ?? null,
        label: incident.title || '도로 돌발상황',
        category: incident.category || 'OTHER',
        severity,
        penaltySec,
      });
    }
  }

  const incidentPenaltySec = Math.min(MAX_TOTAL_INCIDENT_PENALTY_SEC, Math.round(incidentPenaltyAccum));
  const deltaSec = signalPenaltySec + incidentPenaltySec;
  const adjustedEtaSec = rawEtaSec + deltaSec;

  let confidence = rawEtaSec <= 300 ? 0.91 : rawEtaSec <= 900 ? 0.86 : 0.8;
  if (bus.stopsAway === null || bus.stopsAway === undefined) {
    confidence -= 0.04;
  }
  if (knownSignalCount > 0) {
    confidence += 0.04;
  }
  confidence -= Math.min(0.3, incidentConfidenceDrop);

  const clampedConfidence = Math.round(Math.max(0.35, Math.min(0.98, confidence)) * 100) / 100;

  return {
    rawEtaSec,
    adjustedEtaSec,
    deltaSec,
    signalPenaltySec,
    incidentPenaltySec,
    confidence: clampedConfidence,
    factors,
  };
}
