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
  return `${ranked.slice(0, 2).map(([name]) => name).join('·')}${ranked.length > 2 ? ' 등' : ''} 방면`;
}
