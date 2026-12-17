import { formatDirectionLabel } from '../services/directionLabels.js';
import { isAirportStation, isBlockedRoute } from '../services/transitPolicy.js';

const type = 'bundang.transit.v1';
const clean = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 80) : '';

// Only public display fields cross the encryption boundary. No GPS, URLs, or live queries.
export function transitCards(route, station) {
  const cards = [];
  if (clean(route?.routeName) && !isBlockedRoute(route)) {
    cards.push({ type, kind: 'route', name: clean(route.routeName),
      detail: [clean(route.startStationName), clean(route.endStationName)].filter(Boolean).join(' → ').slice(0, 80) });
  }
  if (clean(station?.stationName) && !isAirportStation(station)) {
    cards.push({ type, kind: 'station', name: clean(station.stationName),
      detail: formatDirectionLabel(clean(station.directionLabel || station.nextStationName || station.directionText)).slice(0, 80) });
  }
  return cards;
}

export function parseTransitCard(text) {
  if (typeof text !== 'string' || text.length > 1024 || !text.startsWith('{')) return null;
  try {
    const card = JSON.parse(text);
    if (card?.type !== type || !['route', 'station'].includes(card.kind) ||
        !clean(card.name) || clean(card.name) !== card.name || clean(card.detail) !== card.detail ||
        Object.keys(card).length !== 4) return null;
    return card;
  } catch { return null; }
}
