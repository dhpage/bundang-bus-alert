import { distanceMeters, point } from './mobilityTracker.js';

// All distances refer to the ordered, sliced bus leg. At an intersection prefer
// the visit closest to the previous progress, not a later pass on the return trip.
const cache = new WeakMap();

function project(segments, fix, previous = 0, minimum = 0) {
  const p = point(fix);
  if (!p) return null;
  let best;
  for (const s of segments) {
    if (s.start + s.length < minimum) continue;
    const x = (p.lng - s.a.lng) * s.scale, y = p.lat - s.a.lat;
    const t = Math.max(0, Math.min(1, (x * s.x + y * s.y) / s.squared));
    const along = s.start + t * s.length;
    if (along < minimum) continue;
    const cross = Math.hypot(x - s.x * t, y - s.y * t) * 111195;
    const score = cross + Math.min(35, Math.abs(along - previous) * 0.025);
    if (!best || score < best.score) best = { along, cross, score, bearing: s.bearing };
  }
  return best;
}

export function routeProgress(leg, route) {
  if (cache.has(leg)) return cache.get(leg);
  const segments = [];
  let length = 0;
  for (let i = 1; i < route.path.length; ++i) {
    const a = route.path[i - 1], b = route.path[i];
    const scale = Math.cos(a.lat * Math.PI / 180);
    const x = (b.lng - a.lng) * scale, y = b.lat - a.lat;
    const meters = distanceMeters(a, b);
    if (!meters) continue;
    segments.push({ a, scale, x, y, squared: x * x + y * y, bearing: Math.atan2(x, y) * 180 / Math.PI,
      start: length, length: meters });
    length += meters;
  }
  const stops = [0];
  for (const stop of route.stops.slice(1, -1)) {
    const last = stops.at(-1);
    stops.push(project(segments, stop, last, last + 0.25)?.along ?? Infinity);
  }
  stops.push(length);
  const path = { length, stops, locate: (fix, previous) => project(segments, fix, previous) };
  cache.set(leg, path);
  return path;
}

function forward(fix, match) {
  if (!match || match.cross > Math.max(40, fix.accuracy + 20)) return false;
  if (fix.heading == null || fix.speedKmh < 12) return true;
  return Math.cos((fix.heading - match.bearing) * Math.PI / 180) > -0.15;
}

export function boardingEvidence(tracker, leg, path) {
  const latest = tracker.position;
  if (latest.speedKmh < 12 || latest.activity === 'WALKING') return null;
  const recent = tracker.samples.filter(s => latest.timestamp - s.timestamp <= 45000);
  const start = recent.findIndex(s => distanceMeters(s, leg.boardStation) <= 80);
  if (start < 0) return null;
  const fixes = recent.slice(start);
  const first = path.locate(fixes[0]);
  if (!first || first.along > 100) return null;
  let previous = first.along;
  let count = 0, since;
  for (const fix of fixes) {
    if (fix.speedKmh < 12) continue;
    const match = path.locate(fix, previous);
    if (!forward(fix, match) || match.along + 15 < previous) return null;
    since ??= fix.timestamp;
    previous = match.along;
    count++;
  }
  if (count < 3 || latest.timestamp - since < 10000 ||
      previous - first.along < Math.max(25, latest.accuracy)) return null;
  return { anchor: fixes[0], since };
}

// Do not count walking after alighting or any off-route distance as bus travel.
export function trackRide(tracker, path, anchor, position) {
  const start = path.locate(anchor)?.along ?? 0;
  const previous = tracker.lastOnRoute
    ? path.locate(tracker.lastOnRoute, tracker.along)?.along ?? start : start;
  const fix = path.locate(position, previous);
  if (!forward(position, fix) || fix.along + 15 < previous) return { ...tracker, onPath: false };
  const along = Math.max(start, previous, fix.along);
  let index = tracker.routeProgressIndex ?? 0;
  while (index + 1 < path.stops.length && path.stops[index + 1] <= along + 30) index++;
  return { ...tracker, onPath: true, along, routeProgressIndex: index,
    lastOnRoute: along === previous && tracker.lastOnRoute ? tracker.lastOnRoute : position,
    riddenMeters: Math.round(along - start) };
}
