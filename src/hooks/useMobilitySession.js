import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createMobilityState,
  distanceMeters,
  updateMobility,
  selectRoute as chooseRoute,
  normalizeRoute,
  remainingStops,
  handleCardBeep,
  markWalkingAfterBeep,
  estimateRideMinutes,
  point,
  confirmMobility,
  recordConfirmation,
  matchingVehicleEta,
} from '../engine/mobilityTracker.js';
import { EVENTS_KEY, updateLedger } from '../engine/fareLedger.js';
import { startAudioCardDetector } from '../engine/audioCardDetector.js';
import {
  isNativePlatform,
  watchMobility,
  getPermissions,
  requestPermissions,
  notifyMobility,
} from '../native/mobilityBridge.js';

const KEY = 'bundang-mobility-enabled';

// Enrich the confirmed event without changing the Wave 3-A recordConfirmation contract.
function addFareDetails(event, route, state, type, plan, now) {
  const meta = route?.route || route;
  const leg = (plan?.legs || []).filter(l => l.mode === 'BUS')[state.planBusIndex || 0];
  const matchesLeg = leg && String(leg.routeId) === String(state.selectedRouteId);
  event.routeType = meta?.routeType || event.routeType || (matchesLeg ? leg.routeType : undefined);
  event.routeTypeLabel = meta?.routeTypeLabel || event.routeTypeLabel;
  if (type === 'board') return;
  event.alightedAt = now;
  if (matchesLeg && leg.boardStation?.stationName === event.boardStop &&
      leg.alightStation?.stationName === event.alightStop && leg.distanceMeters > 0) {
    event.distanceMeters = leg.distanceMeters;
    return;
  }
  const stops = route?.stops || [];
  const start = stops.findIndex(stop => stop.id === state.boardStop?.id);
  const end = stops.findIndex((stop, i) => i > start && stop.name === event.alightStop &&
    stop.id === (state.prompt?.stop?.id || state.targetStopId));
  if (start < 0 || end <= start) return;
  let meters = 0;
  for (let i = start + 1; i <= end; i++) meters += distanceMeters(stops[i - 1], stops[i]);
  if (Number.isFinite(meters)) event.distanceMeters = Math.round(meters);
}

const simulationRoutes = [
  {
    id: 'sim-60',
    routeNo: '60',
    stops: [
      { id: 'a', name: '야탑역', lat: 37.411, lng: 127.129 },
      { id: 'b', name: '매화마을', lat: 37.414, lng: 127.129 },
      { id: 'c', name: '판교역', lat: 37.417, lng: 127.129 },
    ],
  },
  {
    id: 'sim-241',
    routeNo: '241',
    stops: [
      { id: 'a', name: '야탑역', lat: 37.411, lng: 127.129 },
      { id: 'b', name: '매화마을', lat: 37.414, lng: 127.129 },
      { id: 'd', name: '서현역', lat: 37.418, lng: 127.13 },
    ],
  },
];
const readEnabled = () => {
  try {
    return localStorage.getItem(KEY) !== 'false';
  } catch {
    return true;
  }
};
export function useMobilitySession({ routes = [], plan = null, arrivals = [], onReroute, navigation } = {}) {
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  const [enabled, setEnabledState] = useState(readEnabled),
    [audioEnabled, setAudioEnabled] = useState(false),
    [audioError, setAudioError] = useState('');
  const [permissions, setPermissions] = useState({ location: 'prompt', notifications: 'prompt' }),
    [error, setError] = useState('');
  const [tracker, setTracker] = useState(createMobilityState),
    [simulation, setSimulation] = useState(false),
    [expanded, setExpanded] = useState(false);
  const trackerRef = useRef(tracker),
    routesRef = useRef(routes),
    planRef = useRef(plan),
    simRef = useRef(false),
    audioCleanup = useRef(null),
    audioGeneration = useRef(0),
    lastNotice = useRef('');
  routesRef.current = routes;
  planRef.current = plan;
  const change = useCallback((fn) => {
    const next = fn(trackerRef.current);
    trackerRef.current = next;
    setTracker(next);
    return next;
  }, []);
  const activeRoutes = simulation ? simulationRoutes : routes;
  const planKey = JSON.stringify([
    plan?.destination?.stationId,
    (plan?.legs || []).map((leg) => [
      leg.mode,
      leg.routeId,
      leg.boardStation?.stationId,
      leg.boardStation?.stationSeq,
      leg.alightStation?.stationId,
      leg.alightStation?.stationSeq,
    ]),
  ]);
  const previousPlan = useRef(planKey);
  useEffect(() => {
    if (previousPlan.current !== planKey) {
      previousPlan.current = planKey;
      change((s) => ({
        ...s,
        prompt: null,
        dismissedPrompt: null,
        deviated: false,
        offRouteSince: null,
        planBusIndex: 0,
        selectedRouteId: null,
        targetStopId: null,
        routeProgressIndex: null,
        activeTripId: null,
        status: 'idle',
        nextRideIsTransfer: false,
        transferPhase: null,
        transferDetected: false,
        transferWalkSince: null,
        stoppedSince: null,
        beepPhase: null,
        previousRouteId: null,
      }));
    }
  }, [planKey, change]);
  const setEnabled = (value) => {
    if (!value) stopAudio();
    setEnabledState(value);
    try {
      localStorage.setItem(KEY, String(value));
    } catch {}
    if (!value) {
      simRef.current = false;
      setSimulation(false);
      change(() => createMobilityState());
    }
  };
  const stopAudio = useCallback(() => {
    audioGeneration.current++;
    audioCleanup.current?.();
    audioCleanup.current = null;
    setAudioEnabled(false);
  }, []);
  const setAudio = async (value) => {
    if (!value) {
      stopAudio();
      return;
    }
    setAudioError('');
    setAudioEnabled(true);
    const generation = ++audioGeneration.current;
    try {
      const cleanup = await startAudioCardDetector(() => {
        if (generation !== audioGeneration.current) return;
        if (navigationRef.current) navigationRef.current.onBeep();
        else change(handleCardBeep);
      });
      if (generation !== audioGeneration.current || document.hidden) {
        cleanup();
        return;
      }
      audioCleanup.current?.();
      audioCleanup.current = cleanup;
      setAudioEnabled(true);
    } catch (e) {
      if (generation === audioGeneration.current) {
        setAudioError(e?.message || '마이크 권한을 확인해 주세요.');
        setAudioEnabled(false);
      }
    }
  };
  const refreshPermissions = useCallback(async () => {
    try {
      const next = await getPermissions();
      setPermissions(next);
      return next;
    } catch {
      return null;
    }
  }, []);
  useEffect(() => {
    let active = true,
      status = null;
    const refresh = () => {
      if (active) refreshPermissions();
    };
    refresh();
    window.addEventListener('focus', refresh);
    navigator.permissions
      ?.query?.({ name: 'geolocation' })
      .then((result) => {
        if (!active) return;
        status = result;
        status.addEventListener?.('change', refresh);
      })
      .catch(() => {});
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      status?.removeEventListener?.('change', refresh);
    };
  }, [refreshPermissions]);
  useEffect(() => {
    if (!enabled || simulation || navigation?.paused || permissions.location !== 'granted') return undefined;
    return watchMobility(
      (sample) => {
        if (navigationRef.current) {
          navigationRef.current.onSample(sample);
          return;
        }
        change((s) => {
          let next = updateMobility(s, sample, routesRef.current, planRef.current);
          if (
            next.beepPhase === 'alight' &&
            (String(sample.activity).toUpperCase() === 'WALKING' || next.transferPhase === 'walking')
          )
            next = markWalkingAfterBeep(next);
          return next;
        });
      },
      (e) => setError(e?.message || '위치 정보를 가져올 수 없습니다.'),
    );
  }, [enabled, simulation, permissions.location, navigation?.paused, change]);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) stopAudio();
    };
    const pagehide = () => stopAudio();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', pagehide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', pagehide);
      stopAudio();
    };
  }, [stopAudio]);
  useEffect(() => {
    const notice = tracker.deviated
      ? 'deviated'
      : tracker.transferDetected
        ? 'transfer'
        : tracker.prompt
          ? `${tracker.prompt.type}:${tracker.prompt.stop?.id || ''}`
          : '';
    if (notice && notice !== lastNotice.current && !simulation) {
      const body = tracker.deviated
        ? '경로를 이탈했습니다. 현재 위치에서 돌아가는 경로를 다시 추천할까요?'
        : tracker.transferDetected
          ? '환승하셨나요? 노선을 확인해 주세요.'
          : '정류장에 가까워졌습니다. 승차 또는 하차를 확인해 주세요.';
      Promise.resolve(notifyMobility({ title: '분당 버스 알리미', body }))
        .then((ok) => {
          if (!ok) setError(body);
        })
        .catch(() => setError(body));
    }
    lastNotice.current = notice;
  }, [tracker.deviated, tracker.transferDetected, tracker.prompt, simulation]);
  useEffect(() => {
    if (tracker.prompt || tracker.transferDetected || tracker.deviated || tracker.status === 'candidate')
      setExpanded(true);
  }, [tracker.prompt, tracker.transferDetected, tracker.deviated, tracker.status]);
  const askPermissions = async () => {
    try {
      const next = await requestPermissions();
      setPermissions(next);
      setError('');
      return next;
    } catch (e) {
      setError(e?.message || '권한을 확인할 수 없습니다.');
      return null;
    }
  };
  const selectedRoute =
    activeRoutes.map(normalizeRoute).find((r) => r.id === tracker.selectedRouteId) ||
    tracker.candidates.find((r) => r.id === tracker.selectedRouteId);
  const planBusLegs = (plan?.legs || []).filter((leg) => leg.mode === 'BUS');
  const planLeg = planBusLegs[tracker.planBusIndex || 0];
  const plannedStop = planLeg?.alightStation;
  const targetStop =
    selectedRoute?.stops.find((s) => s.id === tracker.targetStopId) ||
    (selectedRoute &&
      String(planLeg?.routeId) === selectedRoute.id &&
      tracker.targetStopId &&
      plannedStop && {
        ...plannedStop,
        ...plannedStop.position,
        id: String(plannedStop.stationId || ''),
        name: plannedStop.stationName,
      }) ||
    null;
  const stopsLeft = remainingStops(tracker, activeRoutes);
  const matchingArrival =
    Array.isArray(arrivals) && targetStop
      ? arrivals.find(
          (a) =>
            (String(a.routeId ?? a.routeNo ?? a.routeName) === String(selectedRoute?.id) ||
              String(a.routeNo ?? a.routeName) === String(selectedRoute?.routeNo)) &&
            a.stationId &&
            String(a.stationId) === String(targetStop.stationId ?? targetStop.id) &&
            (targetStop.stationSeq == null || String(a.schedule?.staOrder ?? a.staOrder ?? a.stationSeq ?? '') === String(targetStop.stationSeq)),
        )
      : null;
  const liveEtaSec = matchingVehicleEta(matchingArrival, stopsLeft);
  const minutes = estimateRideMinutes(tracker, activeRoutes, liveEtaSec);
  const choose = (id) => change((s) => chooseRoute(s, id, activeRoutes));
  const confirm = (type) => {
    change((s) => {
      let next = confirmMobility(s, type, activeRoutes, plan);
      if (!simulation && ['board', 'alight', 'transfer'].includes(type)) {
        try {
          const saved = JSON.parse(localStorage.getItem(EVENTS_KEY) || '[]');
          const recordState =
            type === 'board'
              ? { ...next, activeTripId: s.activeTripId, nextRideIsTransfer: s.nextRideIsTransfer }
              : s;
          const now = Date.now();
          const result = recordConfirmation(
            Array.isArray(saved) ? saved : [],
            recordState,
            type,
            activeRoutes,
            plan,
            now,
          );
          const id = type === 'board' ? result.activeTripId : s.activeTripId;
          const event = result.events.find(row => row.id === id) ||
            (result.events.at(-1)?.timestamp === now ? result.events.at(-1) : null);
          if (event) {
            const route = activeRoutes.map(normalizeRoute).find(r => r.id === recordState.selectedRouteId) ||
              recordState.candidates.find(r => r.id === recordState.selectedRouteId);
            addFareDetails(event, route, recordState, type, plan, now);
          }
          localStorage.setItem(EVENTS_KEY, JSON.stringify(result.events));
          next = {
            ...next,
            activeTripId: result.activeTripId,
            nextRideIsTransfer: type === 'board' ? false : next.nextRideIsTransfer,
          };
          try { updateLedger(localStorage); }
          finally { window.dispatchEvent(new Event('ledgerchange')); }
        } catch { /* If the archive is full, the panel can retry from the sensor log. */ }
      }
      return next;
    });
  };
  const simulate = (kind) => {
    simRef.current = true;
    setSimulation(true);
    setExpanded(true);
    const now = Date.now();
    let s = createMobilityState();
    const feed = (lat, speedKmh, seconds, activity) => {
      s = updateMobility(
        s,
        { lat, lng: 127.129, speedKmh, timestamp: now + seconds * 1000, accuracy: 10, activity },
        simulationRoutes,
      );
    };
    feed(37.411, 3, 0, 'WALKING');
    feed(37.4112, 14, 5);
    feed(37.4115, 18, 12);
    feed(37.4119, 20, 20);
    if (kind !== 'overlap') {
      s = chooseRoute(s, 'sim-60', simulationRoutes);
      s = { ...s, targetStopId: 'c' };
    }
    if (kind === 'transfer') {
      feed(37.414, 0, 30);
      feed(37.414, 3, 36, 'WALKING');
      feed(37.4142, 14, 42);
      feed(37.4145, 18, 50);
      feed(37.4148, 20, 58);
    }
    if (kind === 'deviation') {
      const shifted = simulationRoutes.map((r) => ({
        ...r,
        stops: r.stops.map((stop) => ({ ...stop, lng: stop.lng - 0.02 })),
      }));
      s = updateMobility(
        s,
        { lat: 37.4114, lng: 127.1287, speedKmh: 20, timestamp: now + 30000, accuracy: 10 },
        shifted,
      );
      s = updateMobility(
        s,
        { lat: 37.4114, lng: 127.1287, speedKmh: 20, timestamp: now + 65000, accuracy: 10 },
        shifted,
      );
    }
    trackerRef.current = s;
    setTracker(s);
  };
  const exitSimulation = () => {
    simRef.current = false;
    setSimulation(false);
    change(() => createMobilityState());
  };
  const destination = simulation
    ? {
        id: '206000188',
        stationId: '206000188',
        name: '미금역.청솔마을',
        stationName: '미금역.청솔마을',
        lat: 37.3502,
        lng: 127.1088,
        position: { lat: 37.3502, lng: 127.1088 },
      }
    : plan?.destination || plan?.destinationStop || plan?.alightStop || targetStop;
  const canReroute = !!(
    destination &&
    (destination.stationId || destination.id || point(destination)) &&
    onReroute
  );
  const reroute = () => {
    if (!tracker.position || !canReroute) return;
    const position = { lat: tracker.position.lat, lng: tracker.position.lng };
    change((s) => ({ ...s, deviated: false, offRouteSince: s.position?.timestamp ?? null }));
    if (simulation) exitSimulation();
    onReroute(position, destination);
  };
  return {
    enabled,
    selectedRouteId: tracker.selectedRouteId,
    setEnabled,
    audioEnabled,
    setAudio,
    audioError,
    permissions,
    askPermissions,
    refreshPermissions,
    native: isNativePlatform(),
    error,
    clearError: () => setError(''),
    tracker,
    candidates: tracker.candidates,
    selectedRoute,
    targetStop,
    stopsLeft,
    minutes,
    chooseRoute: choose,
    selectTarget: (id) =>
      change((s) => ({
        ...s,
        targetStopId: id ? String(id) : null,
        prompt: null,
        dismissedPrompt: null,
        deviated: false,
        offRouteSince: null,
      })),
    confirm,
    canReroute,
    dismissPrompt: () =>
      change((s) => ({
        ...s,
        dismissedPrompt: s.prompt
          ? `${s.prompt.type}:${s.prompt.stop?.id || s.prompt.stop?.stationId || s.prompt.stop?.name}`
          : s.dismissedPrompt,
        prompt: null,
        transferDetected: false,
        deviated: false,
        offRouteSince: s.position?.timestamp ?? null,
      })),
    reroute,
    simulation,
    simulate,
    exitSimulation,
    expanded,
    setExpanded,
    map: {
      tracking:
        (enabled || simulation) &&
        !!tracker.position &&
        (simulation || tracker.status !== 'idle' || !!tracker.prompt || tracker.deviated),
      position: tracker.position,
      targetStop,
      deviated: tracker.deviated,
    },
  };
}
