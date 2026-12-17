import { useEffect, useMemo, useRef, useState } from 'react';
import { useRideData } from './useRideData.js';
import { useRoadGeometry, applyRoadShapes } from './useRoadGeometry.js';
import { fetchRouteShape } from '../services/routeShapeApi.js';
import { planTransitRoute } from '../services/routeFinderApi.js';
import { createNavigationChime, notifyMobility } from '../native/mobilityBridge.js';
import { point } from '../engine/mobilityTracker.js';
import {
  activeBus, advanceNavigation, confirmedRides, createNavigation, manualNavigationStep,
  navigationBeep, navigationFixError, navigationMetrics, navigationRider, previewNavigationRides,
  replaceNavigation, saveNavigationRides, stopName,
} from '../engine/navigationSession.js';

function matchingArrival(arrivals, routeId, target) {
  return arrivals.find(a => String(a.routeId) === String(routeId) &&
    String(a.stationId) === String(target?.stationId) &&
    (target?.stationSeq == null || String(a.schedule?.staOrder ?? a.staOrder ?? a.stationSeq) === String(target.stationSeq)));
}

function guidance(state, bus, metrics, alert) {
  if (state.tracker.deviated) return '경로 이탈 · 현재 위치에서 다시 찾아보세요.';
  if (state.phase === 'arrived') return '목적지에 도착했습니다.';
  if (state.choices.length) return '실제로 탑승한 버스를 선택하세요.';
  if (state.phase === 'wait' && state.near) return stopName(bus.boardStation) + ' · 탑승을 준비하세요.';
  if (state.phase === 'ride' && (alert || state.near || state.tracker.beepPhase)) {
    return stopName(bus.alightStation) + ' · ' + (alert ? metrics.stops + '정거장 전 · ' : '') +
      (metrics.transfer ? '환승을' : '하차를') + ' 준비하세요.';
  }
  return '';
}

export function useNavigationSession({ preview, ...rideData }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stepError, setStepError] = useState('');
  const [exit, setExit] = useState(null);
  const [expired, setExpired] = useState(null);
  const pending = useRef(null);
  const chime = useRef(null);
  const notices = useRef(new Set());
  const { roadPlan, shape } = useRoadGeometry(rideData.route?.routeId, state?.plan || preview);
  const plan = useMemo(() => state && roadPlan ? { ...roadPlan, activeLegIndex: state.index } : roadPlan,
    [roadPlan, state?.index]);
  const bus = state && activeBus(state, plan);
  const target = state?.phase === 'ride' ? bus.alightStation : bus?.boardStation;
  const position = state?.tracker.position;
  const paused = !!exit || state?.phase === 'arrived';
  const mobility = useRideData({
    ...rideData, polyline: shape?.coordinates || rideData.polyline,
    navigation: state && {
      position, paused, targetStop: target, routeId: paused ? null : bus?.routeId,
      onBeep: () => { if (!paused) setState(navigationBeep); },
      onSample: sample => {
        if (paused) return;
        const now = Date.now();
        setState(old => !old || old.plan !== state.plan ? old :
          advanceNavigation(old, sample, { plan, nearby: mobility.nearbyRoutes, now }));
      },
    },
  });
  const arrival = state && matchingArrival(mobility.arrivals, bus?.routeId, target);
  const metrics = state && navigationMetrics(state, plan, arrival);
  const permissionError = !mobility.enabled ? '탑승 감지가 꺼져 있습니다. 설정에서 탑승 감지를 켜 주세요.'
    : mobility.permissions.location !== 'granted' ? '위치 권한이 필요합니다. 기기 설정에서 위치 접근을 허용해 주세요.' : '';
  const fixError = state?.fixError || (expired === position && position ? '최신 GPS 위치를 기다리고 있습니다.' : '');
  const warning = state?.phase === 'ride' && state.tracker.onPath && !fixError && !permissionError &&
    !state.tracker.deviated && (metrics.stops === 1 || metrics.stops === 2);
  const notice = state && !fixError && guidance(state, bus, metrics, warning);
  const noticeKey = state && notice && [state.id, state.index, state.rides.length,
    warning ? 'alight-' + metrics.stops : notice].join('-');
  useEffect(() => {
    if (!noticeKey || exit || notices.current.has(noticeKey)) return;
    notices.current.add(noticeKey);
    if (warning) chime.current?.play();
    if (warning || state.phase !== 'ride' || state.tracker.deviated) {
      notifyMobility({ title: '분당 버스 알리미', body: notice, tag: noticeKey }).catch(() => {});
    }
  }, [noticeKey, notice, warning, exit]);
  useEffect(() => {
    setStepError('');
    if (!position || paused) return;
    const timer = setTimeout(() => setExpired(position), Math.max(0, position.timestamp + 20001 - Date.now()));
    return () => clearTimeout(timer);
  }, [position, paused]);
  useEffect(() => () => {
    pending.current?.abort();
    chime.current?.dispose();
  }, []);

  function start(candidate, rider) {
    if (!candidate?.legs?.some(l => l.mode === 'BUS') || state) return;
    notices.current.clear();
    chime.current = createNavigationChime();
    setError('');
    const id = crypto.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);
    setState(createNavigation(candidate, id, navigationRider(localStorage, rider)));
    if (mobility.enabled && (mobility.permissions.location === 'prompt' ||
        mobility.permissions.notifications === 'prompt')) mobility.askPermissions();
  }

  function save() {
    if (state.saved || !state.rides.length) return true;
    if (!exit && state.phase !== 'arrived') return false;
    try {
      saveNavigationRides(localStorage, exit?.rides || state.rides);
      window.dispatchEvent(new Event('ledgerchange'));
      setState({ ...state, saved: true });
      setError('');
      return true;
    } catch {
      setError('가계부를 저장할 수 없습니다. 기기의 저장 공간을 확인하세요.');
      return false;
    }
  }

  function close() {
    chime.current?.dispose();
    chime.current = null;
    setExpired(null);
    setError('');
    setStepError('');
    setExit(null);
    setState(null);
  }

  function finish() {
    if (exit) return;
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    if (state.phase !== 'arrived' && state.rides.length && !state.saved) {
      const rides = confirmedRides(state, Date.now());
      setError('');
      setExit({ rides, preview: previewNavigationRides(localStorage, rides) });
      return;
    }
    if (save()) close();
  }

  function next(choice) {
    if (busy || paused) return;
    if (permissionError) return setStepError(permissionError);
    const result = manualNavigationStep(state, { plan, choice });
    setStepError(result.error || '');
    if (!result.error) {
      setError('');
      setState(result.state);
    }
  }
  async function reroute() {
    if (!position || pending.current || paused) return;
    const reason = permissionError || fixError || navigationFixError(position, Date.now());
    if (reason) return setStepError(reason);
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
      const candidate = result.ok && !result.isFallback && result.candidates[0];
      if (!candidate?.legs?.length) {
        setError('지금 이용 가능한 새 경로가 없습니다. 기존 안내를 유지합니다.');
        return;
      }
      // Prepare all slices before swapping, while the previous map is still interactive.
      const ids = [...new Set(candidate.legs.filter(l => l.mode === 'BUS').map(l => String(l.routeId)))];
      const shapes = new Map(await Promise.all(ids.map(async id =>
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
    state, plan, metrics, bus, notice, warning, arrival, busy, save, finish, reroute, next,
    error: error || stepError || (!paused && fixError) || '',
    exitPreview: exit?.preview,
    cancelFinish: () => { setExit(null); setError(''); },
    discard: close,
    saveAndFinish: () => { if (save()) close(); },
    map: {
      tracking: Boolean(position), position, legIndex: state.index,
      targetStop: target && { ...point(target), name: stopName(target) },
      deviated: state.tracker.deviated,
    },
  };
  return { navigation, start, mobility, plan, shape };
}
