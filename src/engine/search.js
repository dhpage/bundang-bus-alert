import { isBlockedRoute, isAirportQuery, isAirportStation } from '../services/transitPolicy.js';
/** Plain, deterministic query interpretation shared by UI and future tools. */
export function parseSearchQuery(input) {
  const query = String(input || '').trim();
  // A station name can itself contain 버스 or a parenthesized bus type.
  // Protect those literal parts while interpreting sentence words.
  const literals = [];
  const protectedQuery = query.replace(/\([^)]*\)|버스터미널/g, (part) => {
    const marker = String.fromCharCode(0xe000 + literals.length);
    literals.push(part);
    return marker;
  });
  const restore = (value) => value.replace(/[\ue000-\uf8ff]/g, (marker) => literals[marker.charCodeAt(0) - 0xe000] || marker);
  const routeNumber = protectedQuery.match(/\b([A-Za-z]?\d+(?:-\d+)?[A-Za-z]?)\s*번/)?.[1] || '';
  const routeType = /(?:광역|직행)\s*(?:버스|노선)/.test(protectedQuery) ? 'WIDE' : /마을\s*(?:버스|노선)/.test(protectedQuery) ? 'VILLAGE' : /공항\s*(?:버스|노선)/.test(protectedQuery) ? 'AIRPORT' : /시내\s*(?:버스|노선)/.test(protectedQuery) ? 'REGULAR' : '';
  const isNearby = /근처|주변|가까운/.test(protectedQuery);
  const isNatural = /가는|가려|근처|주변|가까운|버스|정류장|정류소/.test(protectedQuery) || !!routeNumber;
  const place = restore(protectedQuery.replace(/(역|터미널|정류장|정류소)(?:으로|에서|까지|은|는|이|가|을|를|에)(?=\s*(?:가는|가려는|가고\s*싶은|근처|주변))/g, '$1')
    .replace(/[A-Za-z]?\d+(?:-\d+)?[A-Za-z]?\s*번/g, '')
    .replace(/(?:광역|직행|마을|공항|시내)\s*(?:버스|노선)/g, '')
    .replace(/(?:가는|가려는|가고\s*싶은|근처|주변|가까운|버스|정류장|정류소|노선)/g, '')
    .trim());
  return { query, place, routeNumber, routeType, isNearby, isNatural };
}

export function decomposeSearchText(value) {
  return String(value || '').toLowerCase().replace(/고교/g, '고등학교').replace(/[\s.·()\-]/g, '').normalize('NFD');
}
function distance(a, b) {
  const x = [...a], y = [...b];
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const row = [i];
    for (let j = 1; j <= y.length; j++) row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[y.length];
}
function extractCandidateLabels(candidates = []) {
  return [
    ...new Set(
      (Array.isArray(candidates) ? candidates : [])
        .filter(c => !isBlockedRoute(c) && !isAirportStation(c))
        .map((c) => (typeof c === 'string' ? c : c?.stationName || c?.routeName || ''))
        .map((s) => String(s).trim())
        .filter(Boolean)
    ),
  ];
}

export function suggestSearchCorrections(query, candidates = [], limit = 5) {
  if (isAirportQuery(query)) return [];
  const parsed = parseSearchQuery(query);
  if (parsed.isNatural && parsed.place && parsed.place !== String(query).trim()) {
    const exact = candidates.map((c) => typeof c === 'string' ? c : c?.stationName || c?.routeName || '').filter((name) => name && decomposeSearchText(name) === decomposeSearchText(parsed.place));
    return [...new Set([...exact, ...suggestSearchCorrections(parsed.place, candidates, limit)])].slice(0, limit);
  }
  const key = decomposeSearchText(query);
  const compact = (value) => String(value).toLowerCase().replace(/[\s.·()\-]/g, '').normalize('NFC');
  const inputCompact = compact(query);
  if (key.length < 2) return [];
  return extractCandidateLabels(candidates)
    .map((label) => {
      const target = decomposeSearchText(label);
      // Compare the matching prefix so long official station names can match a short query.
      const prefix = target.slice(0, key.length);
      const score = Math.min(distance(key, target), distance(key, prefix));
      return { label, score, target };
    })
    .filter(({ score, label, target }) => score <= Math.max(1, Math.floor(key.length / 5)) && label.toLowerCase() !== String(query).trim().toLowerCase() && !(compact(label).length > inputCompact.length && compact(label).startsWith(inputCompact)))
    .sort((a, b) => a.score - b.score || a.label.length - b.label.length || a.label.localeCompare(b.label, 'ko'))
    .slice(0, limit).map(({ label }) => label);
}

/**
 * Returns suggestion chips with only station/route names and visual tone:
 * - 'exact': literal match for query or extracted natural-language place (gray)
 * - 'correction': typo/spacing/abbreviation suggestion (green)
 */
export function getSearchSuggestionChips(query, candidates = [], limit = 5) {
  const rawQuery = String(query || '').trim();
  if (!rawQuery || isAirportQuery(rawQuery) || decomposeSearchText(rawQuery).length < 2) return [];
  const labels = extractCandidateLabels(candidates);
  if (!labels.length) return [];

  const parsed = parseSearchQuery(rawQuery);
  const hasNaturalPlace = Boolean(parsed.isNatural && parsed.place && parsed.place !== rawQuery);
  const exactTarget = (hasNaturalPlace ? parsed.place : rawQuery).trim().toLowerCase();
  const exactMatch = labels.find((label) => label.toLowerCase() === exactTarget);
  if (exactMatch) {
    return [{ label: exactMatch, tone: 'exact' }];
  }

  return suggestSearchCorrections(rawQuery, labels, limit).map((label) => ({
    label,
    tone: 'correction',
  }));
}
