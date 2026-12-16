export const INVALID_DIRECTION_PATTERN =
  /(?:배차|차고지|운행|기점|회차)\s*대기|미정차|가상\s*(?:정류[소장]|경유)|[([]\s*경유\s*[)\]]/i;

export function isInvalidDirectionOrStopName(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return false;
  return INVALID_DIRECTION_PATTERN.test(raw);
}

function sanitizeCandidate(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const base = raw.replace(/\s*방면\s*$/, '').trim();
  if (!base || INVALID_DIRECTION_PATTERN.test(raw) || INVALID_DIRECTION_PATTERN.test(base)) {
    return '';
  }
  return raw;
}

/**
 * Normalizes a next-station candidate, returning '' when empty or an abnormal/non-stop/virtual label.
 */
export function sanitizeNextStationName(value) {
  return sanitizeCandidate(value);
}

/**
 * Normalizes a direction text candidate, returning '' when empty or an abnormal/non-stop/virtual label.
 */
export function sanitizeDirectionText(value) {
  return sanitizeCandidate(value);
}

/**
 * Normalizes a direction label and appends ' 방면' when absent as a direction suffix.
 */
export function formatDirectionLabel(value) {
  const clean = sanitizeDirectionText(value);
  if (!clean) return '';
  return /방면(?:\s|\)|$)/.test(clean) ? clean : `${clean} 방면`;
}

/**
 * Picks the first candidate that yields a non-empty sanitized string.
 */
export function pickSanitized(candidates = [], sanitizer = sanitizeDirectionText) {
  for (const candidate of candidates) {
    const cleaned = sanitizer(candidate);
    if (cleaned) return cleaned;
  }
  return '';
}

// The names supplied here must come from actual route records or mock route data.
export function representativeDirectionLabel(names = []) {
  const counts = new Map();
  for (const value of names) {
    const clean = sanitizeDirectionText(value);
    const name = clean.replace(/\s*방면\s*$/, '').trim();
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const ranked = [...counts].sort(([a, countA], [b, countB]) =>
    countB - countA || a.localeCompare(b, 'ko'));
  if (!ranked.length) return '';
  return `${ranked[0][0]} 방면`;
}

// Each route is an ordered, verified list of actual route stops. Geometry
// compares the inbound P→S bearing with the outbound S→N bearing.
export function representativeDirectionFromRoutes(routes = [], stationId) {
  const groups = new Map();
  const valid = s => s && !s.isNonStop && !s.isNonStopException &&
    !isInvalidDirectionOrStopName(s.stationName) && sanitizeNextStationName(s.stationName);
  const bearing = (a, b) => {
    const lat1 = Number(a.position?.lat), lon1 = Number(a.position?.lng);
    const lat2 = Number(b.position?.lat), lon2 = Number(b.position?.lng);
    if (![lat1, lon1, lat2, lon2].every(Number.isFinite) || !lat1 || !lon1 || !lat2 || !lon2 ||
        (lat1 === lat2 && lon1 === lon2)) return null;
    const rad = Math.PI / 180, d = (lon2 - lon1) * rad;
    return Math.atan2(Math.sin(d) * Math.cos(lat2 * rad),
      Math.cos(lat1 * rad) * Math.sin(lat2 * rad) - Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos(d)) / rad;
  };
  for (const route of routes) {
    const stops = Array.isArray(route) ? route : route?.stations;
    if (!Array.isArray(stops) || stops.some(s => s.hasReliableStationSequence === false)) continue;
    for (let i = 0; i < stops.length; i++) {
      const current = stops[i];
      if (String(current?.stationId) !== String(stationId) || !valid(current)) continue;
      const prev = stops.slice(0, i).reverse().find(valid), next = stops.slice(i + 1).find(valid);
      if (!next) continue;
      const before = prev ? bearing(prev, current) : null, after = bearing(current, next);
      if (after === null) continue;
      const turn = before === null ? null : ((after - before + 540) % 360) - 180, abs = Math.abs(turn ?? 0);
      const rank = turn === null ? 4 : abs <= 45 ? 0 : abs >= 135 ? 3 : turn > 0 ? 1 : 2;
      const deviation = turn === null ? 0 : rank === 0 ? abs : rank === 3 ? 180 - abs : Math.abs(abs - 90);
      const name = sanitizeNextStationName(next.stationName).replace(/\s*방면\s*$/, '');
      const key = String(next.stationId || name);
      const group = groups.get(key) || { name, rank, deviation, count: 0 };
      group.count++;
      if (rank < group.rank || (rank === group.rank && deviation < group.deviation)) Object.assign(group, { rank, deviation });
      groups.set(key, group);
    }
  }
  const best = [...groups.values()].sort((a, b) => a.rank - b.rank || a.deviation - b.deviation || b.count - a.count || a.name.localeCompare(b.name, 'ko'))[0];
  return best ? formatDirectionLabel(best.name) : '';
}

export function searchResultDirection(station) {
  const verified = pickSanitized([station.directionLabel, station.nextStationName, station.directionText]);
  // Older search caches may contain several terminal names.
  return formatDirectionLabel(verified.split(/\s*(?:·|,|\/|↔|\|)\s*/)[0]);
}
