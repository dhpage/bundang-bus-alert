import { useEffect, useMemo, useRef, useState } from 'react';
import { useRideData } from './useRideData.js';
import { useRoadGeometry, applyRoadShapes } from './useRoadGeometry.js';
import { fetchRouteShape } from '../services/routeShapeApi.js';
import { planTransitRoute } from '../services/routeFinderApi.js';
import { notifyMobility } from '../native/mobilityBridge.js';
import { point } from '../engine/mobilityTracker.js';
import {
  activeBus, advanceNavigation, alightBus, boardBus, createNavigation, navigationBeep,
  navigationMetrics, replaceNavigation, saveNavigationRides, stopName,
} from '../engine/navigationSession.js';
import { simulationPlan, stepSimulation, transferExercise } from '../engine/navigationSimulation.js';

function matchingArrival(arrivals, routeId, target) {
  return arrivals.find(a => String(a.routeId) === String(routeId) &&
    String(a.stationId) === String(target?.stationId) &&
    (target?.stationSeq == null || String(a.schedule?.staOrder ?? a.staOrder ?? a.stationSeq) === String(target.stationSeq)));
}

function guidance(state, bus, metrics) {
  if (state.tracker.deviated) return '경로 이탈 · 현재 위치에서 다시 찾아보세요.';
  if (state.phase === 'arrived') return '목적지에 도착했습니다.';
  if (state.choices.length) return '실제로 탑승한 버스를 선택하세요.';
  if (state.phase === 'wait' && state.near) return stopName(bus.boardStation) + ' · 탑승을 준비하세요.';
  if (state.phase === 'ride' && (metrics.stops <= 2 || state.near || state.tracker.beepPhase)) {
    return stopName(bus.alightStation) + ' · ' + (metrics.transfer ? '환승을' : '하차를') + ' 준비하세요.';
  }
  return '';
}

export function useNavigationSession({ preview, ...rideData }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(null);
  const { roadPlan, shape } = useRoadGeometry(rideData.route?.routeId, state?.plan || preview);
  const plan = useMemo(() => state && roadPlan ? { ...roadPlan, activeLegIndex: state.index } : roadPlan,
    [roadPlan, state?.index]);
  const bus = state && activeBus(state, plan);
  const target = state?.phase === 'ride' ? bus.alightStation : bus?.boardStation;
  const position = state?.tracker.position;
  const paused = state?.simulated || state?.phase === 'arrived';
  const mobility = useRideData({
    ...rideData, polyline: shape?.coordinates || rideData.polyline,
    navigation: state && {
      position, paused, targetStop: target, routeId: paused ? null : bus?.routeId,
      onBeep: () => setState(navigationBeep),
      onSample: sample => {
        const now = Date.now();
        setState(old => !old || old.simulated || old.plan !== state.plan ? old :
          advanceNavigation(old, sample, { plan, nearby: mobility.nearbyRoutes, now }));
      },
    },
  });
  const arrival = state && matchingArrival(mobility.arrivals, bus?.routeId, target);
  const metrics = state && navigationMetrics(state, plan, arrival);
  const notice = state && guidance(state, bus, metrics);
  const lastNotice = useRef('');
  useEffect(() => {
    if (!state || state.simulated) { lastNotice.current = ''; return; }
    const key = state.id + '-' + state.index + notice;
    if (notice && key !== lastNotice.current) {
      lastNotice.current = key;
      notifyMobility({ title: '분당 버스 알리미', body: notice }).catch(() => {});
    }
  }, [state?.id, state?.index, state?.simulated, notice]);
  useEffect(() => () => pending.current?.abort(), []);

  function start(candidate) {
    if (!candidate?.legs?.some(l => l.mode === 'BUS')) return;
    if (mobility.simulation) mobility.exitSimulation();
    setError('');
    setState(createNavigation(candidate, crypto.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2)));
    if (mobility.enabled && mobility.permissions.location === 'prompt') {
      mobility.askPermissions();
    }
  }

  function save() {
    if (state.saved || !state.rides.length) return true;
    try {
      saveNavigationRides(localStorage, state.rides);
      window.dispatchEvent(new Event('ledgerchange'));
      setState({ ...state, saved: true });
      setError('');
      return true;
    } catch {
      setError('가계부를 저장할 수 없습니다. 기기의 저장 공간을 확인하세요.');
      return false;
    }
  }

  function finish(discard = false) {
    if (!discard && !state.simulated && !save()) return;
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setError('');
    setState(null);
  }

  function board(choice) {
    let next = state;
    // For a different bus use its own ordered stopping pattern if it serves the target.
    if (choice && choice.id !== String(bus.routeId)) {
      const stops = choice.stops;
      const from = stops.findIndex(s => String(s.stationId ?? s.id) === String(bus.boardStation.stationId));
      const to = stops.findIndex((s, i) => i > from && String(s.stationId ?? s.id) === String(bus.alightStation.stationId));
      if (from >= 0 && to > from) {
        const portion = stops.slice(from, to + 1);
        const replacement = {
          ...bus, routeId: choice.id, routeName: choice.routeNo, routeType: choice.routeType,
          boardStation: portion[0], alightStation: portion.at(-1), stopCount: to - from,
          passStations: portion.slice(1, -1), coordinates: portion.map(point).filter(Boolean).map(p => [p.lng, p.lat]),
          distanceMeters: null,
        };
        next = { ...state, plan: { ...state.plan, legs: state.plan.legs.map(l =>
          l === activeBus(state) ? replacement : l) } };
      } else setError('선택한 버스의 하차 지점을 확인할 수 없습니다. 경로를 다시 찾아보세요.');
    }
    setState(boardBus(next, Date.now(), choice));
  }

  async function reroute() {
    if (!position || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const dest = state.destination;
      const result = await planTransitRoute({
        origin: { position: point(position) },
        destination: state.plan.legs.at(-1).mode === 'WALK' || !dest.stationId
          ? { position: point(dest) } : dest,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      let candidate = result.ok && !result.isFallback && result.candidates[0];
      if (state.simulated && !(candidate?.legs?.filter(l => l.mode === 'BUS').length > 1)) {
        candidate = transferExercise(plan, position);
      }
      if (!candidate?.legs?.length) {
        setError('지금 이용 가능한 새 경로가 없습니다. 기존 안내를 유지합니다.');
        return;
      }
      // Prepare all slices before swapping, while the previous map is still interactive.
      const ids = [...new Set(candidate.legs.filter(l => l.mode === 'BUS').map(l => String(l.routeId)))];
      const shapes = new Map(await Promise.all(ids.filter(id => !id.startsWith('demo-')).map(async id =>
        [id, await fetchRouteShape(id).catch(() => null)])));
      if (controller.signal.aborted) return;
      const ready = applyRoadShapes(candidate, shapes);
      const now = Date.now();
      setState(old => old && old.phase !== 'arrived' ? replaceNavigation(old, ready, now) : old);
    } catch {
      if (!controller.signal.aborted) setError('재탐색에 실패했습니다. 잠시 후 다시 시도하세요.');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  const navigation = state && {
    state, plan, metrics, bus, notice, arrival, busy, error, save, finish, reroute, board,
    alight: () => setState(alightBus(state, Date.now())),
    arrive: () => setState({ ...state, phase: 'arrived', index: plan.legs.length }),
    simulate: () => setState(createNavigation(simulationPlan(state.plan), state.id, true)),
    next: () => setState(stepSimulation(state, plan, Date.now())),
    map: {
      tracking: Boolean(position), position, legIndex: state.index,
      targetStop: target && { ...point(target), name: stopName(target) },
      deviated: state.tracker.deviated,
    },
  };
  return { navigation, start, mobility, plan, shape };
}
