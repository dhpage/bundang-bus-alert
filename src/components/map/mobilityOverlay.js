import { addMapMarker } from './mapMarker.js';
import { isAirportStation } from '../../services/transitPolicy.js';
import { isValidLngLat, mapPointName } from './mapStyles.js';
import { buildRoutePlanGeoJson } from './routeOverlay.js';

export const MOBILITY_SOURCE_ID = 'bundang-mobility-deviation';
const MOBILITY_LINE_ID = 'bundang-mobility-deviation-line';

export function mobilityCoordinate(point) {
  if (point?.lng == null || point?.lat == null || point.lng === '' || point.lat === '') return null;
  const lng = Number(point.lng);
  const lat = Number(point.lat);
  return isValidLngLat(lng, lat) ? [lng, lat] : null;
}

// Find the nearest point on a bus leg, in a local metric projection. Walking legs
// are deliberately excluded: the user is riding, not walking to a stop.
export function buildMobilityDeviationGeoJson(mobility, routePlan) {
  const empty = { type: 'FeatureCollection', features: [] };
  const position = mobility?.tracking && mobility?.deviated ? mobilityCoordinate(mobility.position) : null;
  if (!position) return empty;
  const scaleX = Math.cos(position[1] * Math.PI / 180);
  let best = null;
  let bestDistance = Infinity;
  for (const feature of buildRoutePlanGeoJson(routePlan).features) {
    if (mobility.legIndex != null ? feature.properties.legIndex !== mobility.legIndex
      : feature.properties.mode !== 'BUS') continue;
    const coords = feature.geometry.coordinates;
    for (let i = 1; i < coords.length; i += 1) {
      const a = coords[i - 1];
      const b = coords[i];
      const ax = (a[0] - position[0]) * scaleX;
      const ay = a[1] - position[1];
      const dx = (b[0] - a[0]) * scaleX;
      const dy = b[1] - a[1];
      const lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared)) : 0;
      const distance = (ax + t * dx) ** 2 + (ay + t * dy) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      }
    }
  }
  if (!best) return empty;
  return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [position, best] } }] };
}

export function syncMobilityLayer(map, mobility, routePlan) {
  if (!map || typeof map.getStyle !== 'function') return;
  try {
    if (!map.getStyle()) return;
    const data = buildMobilityDeviationGeoJson(mobility, routePlan);
    const source = map.getSource(MOBILITY_SOURCE_ID);
    if (source) source.setData(data);
    else map.addSource(MOBILITY_SOURCE_ID, { type: 'geojson', data });
    if (!map.getLayer(MOBILITY_LINE_ID)) {
      map.addLayer({
        id: MOBILITY_LINE_ID, type: 'line', source: MOBILITY_SOURCE_ID,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ef4444', 'line-width': 3, 'line-opacity': 0.9, 'line-dasharray': [2, 2] },
      });
    }
  } catch {
    // A style may still be loading; style.load will synchronize it again.
  }
}

export function clearMobilityMarkers(markers) {
  for (const marker of Object.values(markers || {})) {
    try { marker?.remove(); } catch { /* map already disposed */ }
  }
  return {};
}

function makePositionElement() {
  const root = document.createElement('div');
  root.className = 'bundang-mobility-position';
  root.innerHTML = '<span class="bundang-mobility-ring"><span class="bundang-mobility-heading"></span><span class="bundang-mobility-dot"></span></span><span class="bundang-mobility-speed"></span>';
  root.setAttribute('role', 'img');
  return root;
}

function makeTargetElement() {
  const root = document.createElement('div');
  root.className = 'bundang-mobility-target';
  const dot = document.createElement('span');
  dot.className = 'bundang-mobility-target-dot';
  const label = document.createElement('span');
  label.className = 'bundang-mobility-target-label';
  root.append(dot, label);
  return root;
}

export function syncMobilityMarkers(map, maplibregl, mobility, markers = {}) {
  const position = mobility?.tracking ? mobilityCoordinate(mobility.position) : null;
  const target = mobility?.tracking && !isAirportStation(mobility.targetStop) ? mobilityCoordinate(mobility.targetStop) : null;
  const sync = (key, coord, createElement) => {
    if (!coord) {
      markers[key]?.remove();
      delete markers[key];
      return null;
    }
    if (!markers[key]) markers[key] = addMapMarker(map, maplibregl, createElement(), coord);
    else markers[key].setLngLat(coord);
    return markers[key].getElement();
  };
  const positionEl = sync('position', position, makePositionElement);
  if (positionEl) {
    const rawSpeed = mobility.position.speedKmh;
    const speed = rawSpeed == null || rawSpeed === '' ? null : Number(rawSpeed);
    const rawHeading = mobility.position.heading;
    const heading = rawHeading == null || rawHeading === '' ? null : Number(rawHeading);
    const label = Number.isFinite(speed) && speed >= 0 ? `${Math.round(speed)} km/h` : '';
    positionEl.dataset.deviated = mobility.deviated ? 'true' : 'false';
    positionEl.setAttribute('aria-label', `승차 중 현재 위치${label ? `, ${label}` : ''}${mobility.deviated ? ', 경로 이탈' : ''}`);
    positionEl.querySelector('.bundang-mobility-speed').textContent = label;
    const arrow = positionEl.querySelector('.bundang-mobility-heading');
    arrow.style.display = Number.isFinite(heading) ? 'block' : 'none';
    arrow.style.transform = `translateX(-50%) rotate(${Number.isFinite(heading) ? heading : 0}deg)`;
  }
  const targetEl = sync('target', target, makeTargetElement);
  if (targetEl) {
    const name = mapPointName(mobility.targetStop.name) || '하차 정류장';
    targetEl.querySelector('.bundang-mobility-target-label').textContent = name;
    targetEl.setAttribute('aria-label', `목표 정류장 ${name}`);
    targetEl.setAttribute('role', 'img');
  }
  return markers;
}
