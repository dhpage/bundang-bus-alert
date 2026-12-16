import { point, distanceMeters } from './mobilityTracker.js';
import { distanceToPolylineMeters } from './routeGeometry.js';
import { advanceNavigation, activeBus, boardBus, legPath, busStops } from './navigationSession.js';

function walk(from, to) {
  const distance = Math.round(distanceMeters(from, to));
  return {
    mode: 'WALK', from, to, distanceMeters: distance, durationSec: Math.ceil(distance / 1.25),
    coordinates: [point(from), point(to)].map(p => [p.lng, p.lat]),
  };
}

export function simulationPlan(plan) {
  if (plan.legs[0].mode === 'WALK') return plan;
  const to = plan.legs[0].boardStation;
  const p = point(to);
  const from = { name: '모의 출발지', position: { ...p, lat: p.lat - 0.0012 } };
  return { ...plan, origin: from, legs: [walk(from, to), ...plan.legs] };
}

// A clearly labelled exercise remains available off-line or when only a direct bus is running.
export function transferExercise(plan, position) {
  const buses = plan.legs.filter(l => l.mode === 'BUS');
  const first = buses[0];
  const from = { name: '모의 현재 위치', position: point(position) };
  const legs = [walk(from, first.boardStation)];
  if (buses.length > 1) {
    legs.push(...plan.legs.slice(plan.legs.indexOf(first)));
  } else {
    const stops = busStops(first);
    const path = legPath(first);
    const mid = Math.floor(stops.length / 2);
    const stop = stops.length > 2 ? stops[mid] : {
      stationName: '모의 환승 정류장', stationId: 'demo-transfer',
      position: path.length > 2 ? point(path[Math.floor(path.length / 2)]) : {
        lat: (path[0][1] + path[1][1]) / 2, lng: (path[0][0] + path[1][0]) / 2,
      },
    };
    const part = (boardStation, alightStation, passStations, index) => ({
      ...first, boardStation, alightStation, passStations, stopCount: passStations.length + 1,
      routeName: '모의 ' + index, routeId: 'demo-' + index, coordinates: [],
      distanceMeters: Math.round(first.distanceMeters / 2), rideSec: Math.ceil(first.rideSec / 2),
    });
    legs.push(part(first.boardStation, stop, stops.slice(1, mid), 1),
      part(stop, first.alightStation, stops.slice(mid + 1, -1), 2),
      ...plan.legs.slice(plan.legs.indexOf(first) + 1));
  }
  return { ...plan, id: 'demo-' + plan.id, type: 'TRANSFER', origin: from, legs, exercise: true };
}

export function stepSimulation(state, plan, now) {
  if (!state.simulated || state.phase === 'arrived' || state.tracker.deviated) return state;
  const feed = (where, speedKmh, seconds = 12) => {
    const sample = {
      ...point(where), speedKmh, accuracy: 5,
      activity: speedKmh < 8 ? 'WALKING' : 'IN_VEHICLE',
      timestamp: (state.tracker.position?.timestamp || now) + seconds * 1000,
    };
    state = advanceNavigation(state, sample, { plan, now });
  };
  const leg = plan.legs[state.index];
  const bus = activeBus(state, plan);
  if (state.phase === 'walk') {
    feed(leg.to, 4);
  } else if (state.phase === 'wait') {
    feed(bus.boardStation, 18);
    state = boardBus(state, now);
  } else if (!state.moved) {
    const stops = busStops(bus);
    const path = legPath(bus);
    const p = point(path[0]), q = point(path[1]);
    feed(stops.length > 2 ? stops[1] : { lng: (p.lng + q.lng) / 2, lat: (p.lat + q.lat) / 2 }, 36);
    state = { ...state, moved: true };
  } else if (!state.rerouted) {
    const path = legPath(bus);
    const away = point(state.tracker.position);
    for (let i = 0; i < 20 && distanceToPolylineMeters([away.lng, away.lat], path) <= 300; i++) {
      away.lng += 0.004;
    }
    feed(away, 26);
    feed(away, 26, 31);
  } else {
    feed(bus.alightStation, 3);
  }
  return state;
}
