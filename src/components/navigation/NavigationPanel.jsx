import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, BusFront, Check, ChevronDown, ChevronUp, CircleAlert, Clock3,
  Flag, Footprints, MapPin, Navigation, RotateCw, X,
} from 'lucide-react';
import { stopName } from '../../engine/navigationSession.js';
import { formatDirectionLabel } from '../../services/directionLabels.js';
import { RIDERS } from '../../engine/fareLedger.js';
import './navigation.css';

const time = ms => new Date(ms).toLocaleTimeString('ko-KR', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Seoul',
});
const routeName = name => String(name || '버스').replace(/(\d)$/, '$1번');
const meters = n => n >= 1000 ? (n / 1000).toFixed(1) + ' km' : n + ' m';

function Timeline({ plan, index }) {
  return (
    <ol data-navigation-timeline="" aria-label="전체 환승 경로">
      {plan.legs.map((leg, i) => {
        const ride = leg.mode === 'BUS';
        const Icon = i < index ? Check : ride ? BusFront : Footprints;
        const duration = Math.ceil((ride ? leg.rideSec || leg.durationSec : leg.durationSec) / 60);
        return (
          <li key={i} aria-current={i === index ? 'step' : undefined} className={i < index ? 'nav-done' : ''}>
            <span className="nav-node"><Icon size={15} aria-hidden="true" /></span>
            <div>
              <div className="nav-line">
                <strong>{ride ? routeName(leg.routeName) : '도보'}</strong>
                <span>{ride ? leg.stopCount + '정거장' : meters(leg.distanceMeters)}</span>
                {duration > 0 && <span>{duration}분</span>}
              </div>
              <div className="nav-stops">
                <span>{stopName(ride ? leg.boardStation : leg.from)}</span>
                <ArrowRight size={13} aria-label="에서" />
                <span>{stopName(ride ? leg.alightStation : leg.to)}</span>
              </div>
            </div>
          </li>
        );
      })}
      <li className={index === plan.legs.length ? 'nav-done' : ''}>
        <span className="nav-node"><Flag size={14} /></span>
        <strong>{stopName(plan.destination)} 도착</strong>
      </li>
    </ol>
  );
}

function Arrival({ bus, arrival }) {
  const seconds = Number(arrival?.firstBus?.rawEtaSec);
  const scheduled = Date.parse(bus.boardingAt);
  const label = seconds > 0 ? '실시간 · ' + Math.ceil(seconds / 60) + '분 후 도착'
    : Number.isFinite(scheduled) ? (bus.waitSource === 'REALTIME' ? '도착 예정 ' : '시간표 ') + time(scheduled)
      : bus.waitSec > 0 ? '예상 대기 ' + Math.ceil(bus.waitSec / 60) + '분' : '도착 정보 확인 중';
  return <div className="nav-line"><BusFront size={16} /><b>{routeName(bus.routeName)}</b>{label}</div>;
}

function CurrentStep({ navigation: nav, mobility }) {
  const { state: s, plan, bus, metrics, arrival } = nav;
  const riding = s.phase === 'ride';
  const waiting = s.phase === 'wait';
  const arrived = s.phase === 'arrived';
  const speed = s.tracker.position?.speedKmh;
  const prompt = s.near || s.tracker.beepPhase;
  const showSpeed = mobility.enabled;
  const current = riding ? routeName(s.rides.at(-1).routeNo) + ' 탑승 중'
    : arrived ? '목적지 도착' : waiting ? stopName(bus.boardStation) + ' 승차 대기'
      : stopName(plan.legs[s.index]?.to) + '까지 도보';
  return (
    <aside aria-label="실시간 속도계" className="nav-current">
      <div className="nav-action">
        <b>{current}</b>
        {(s.phase === 'walk' || waiting) && metrics.meters != null &&
          <span>{meters(metrics.meters)} · 약 {metrics.minutes}분</span>}
      </div>
      {riding && <div data-navigation-speed="">
        <div className="nav-line">
          {showSpeed && <strong>{speed == null ? '–' : Math.round(speed)} km/h</strong>}
          <b data-stops-left={metrics.stops}>{metrics.stops}정거장 남음</b>
        </div>
        <div className="nav-line" data-eta-minutes={metrics.minutes}>
          <Clock3 size={14} />하차 예정 {time(Date.now() + metrics.minutes * 60000)}
        </div>
        <p>{stopName(bus.alightStation)} 정류장까지 약 {metrics.minutes}분 ({metrics.stops}정거장)</p>
      </div>}
      {!riding && bus && <Arrival bus={bus} arrival={arrival} />}
      {nav.notice && <div className="nav-notice" data-alert={s.tracker.deviated || nav.warning} data-alight-alert={nav.warning ? metrics.stops : undefined} role="status">
        {s.tracker.deviated ? <CircleAlert size={16} /> : <MapPin size={16} />}{nav.notice}
      </div>}
      {s.choices.length > 0 && <div className="nav-choices">
        {s.choices.map(r => <button key={r.id} onClick={() => nav.next(r)}>{routeName(r.routeNo)}</button>)}
      </div>}
      {!arrived && !s.choices.length && <div className="nav-confirm">
        {prompt && (riding || waiting) && <strong>{waiting ? '승차하셨나요?' : metrics.transfer ? '환승하셨나요?' : '하차하셨나요?'}</strong>}
        <button className="nav-primary" disabled={nav.busy} onClick={() => nav.next()}>다음 단계 넘기기</button>
      </div>}
      {arrived && <div className="nav-confirm">
        <strong>{s.rides.length}회 탑승 · {Math.max(0, s.rides.length - 1)}회 환승</strong>
        <button className="nav-primary" disabled={s.saved} onClick={nav.save}>
          {s.saved ? '기록 완료' : '가계부 기록'}
        </button>
      </div>}
    </aside>
  );
}

const money = value => value.toLocaleString('ko-KR') + '원';

function ExitPreview({ nav }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="nav-save-title" onCancel={e => {
      e.preventDefault();
      nav.cancelFinish();
    }} className="pointer-events-auto m-auto w-[min(24rem,92vw)] max-h-[85dvh] overflow-y-auto rounded-2xl bg-[var(--surface)] p-5 text-[var(--text-primary)] shadow-xl backdrop:bg-black/50">
      <h2 id="nav-save-title" className="text-lg font-bold">지금까지 탄 버스만 가계부에 저장할까요?</h2>
      <ul className="my-3 divide-y divide-[var(--border-color)]">
        {nav.exitPreview.map(row => (
          <li key={row.id} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{routeName(row.routeNo)}{row.transfer && ' · 환승'}</strong>
              <b>{money(row.amount)}</b>
            </div>
            <p className="mt-1 text-sm">{row.boardStop} → {row.alightStop || '마지막 확인 위치'}</p>
            <p className="text-xs text-[var(--text-muted)]">{RIDERS[row.rider]} · 약 {meters(row.distanceMeters)}</p>
          </li>
        ))}
      </ul>
      <p className="mb-4 font-bold">예상 요금 {money(nav.exitPreview.reduce((sum, r) => sum + r.amount, 0))}</p>
      {nav.error && <p className="mb-3 text-[var(--warn)]" role="alert">{nav.error}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button className="nav-primary" onClick={nav.saveAndFinish}>저장하기</button>
        <button className="nav-end" onClick={nav.discard}>저장 안 함</button>
        <button className="col-span-2" onClick={nav.cancelFinish}>안내 계속하기</button>
      </div>
    </dialog>
  );
}

export function NavigationPanel({ navigation: nav, mobility }) {
  const [expanded, setExpanded] = useState(false);
  const { state: s, plan, bus, metrics, busy } = nav;
  const arrived = s.phase === 'arrived';
  const source = plan.legs.find(l => l.mode === 'BUS')?.geometrySource;
  const summary = s.phase === 'ride' ? routeName(s.rides.at(-1).routeNo) + ' · ' +
    (mobility.enabled ? Math.round(s.tracker.position?.speedKmh || 0) + ' km/h · ' : '') +
    metrics.stops + '정거장 후 ' + (metrics.transfer ? '환승' : '하차')
    : arrived ? '목적지 도착' : s.phase === 'wait' ? routeName(bus.routeName) + ' 승차 대기'
      : '도보 ' + meters(metrics.meters) + ' · ' + stopName(plan.legs[s.index].to);
  const offline = !mobility.enabled || mobility.permissions.location !== 'granted';
  return (
    <section data-navigation-panel="" aria-label="통합 네비게이션"
      data-route-id={plan.id} data-geometry-source={source} data-navigation-phase={s.phase}>
      <div data-navigation-banner=""><Navigation size={18} /><b>{nav.warning ? nav.notice : summary}</b></div>
      <div data-navigation-sheet="" data-expanded={expanded}>
        <header>
          <div className="nav-line"><Navigation size={18} /><h2>{formatDirectionLabel(stopName(s.destination)) || '목적지 안내'}</h2></div>
          <span>안내 중</span>
        </header>
        <button className="nav-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          {expanded ? '전체 경로 접기' : '전체 경로 펼치기'}
        </button>
        <div className="nav-body">
          <CurrentStep navigation={nav} mobility={mobility} />
          {!arrived && offline && <p className="nav-status">
            {!mobility.enabled ? '탑승 감지가 꺼져 있습니다. 설정에서 탑승 감지를 켜 주세요.' : '안내를 진행하려면 위치 권한이 필요합니다.'}
            {mobility.enabled && <button onClick={mobility.askPermissions}>권한 확인</button>}
          </p>}
          {!nav.exitPreview && nav.error && <p className="nav-status" role="alert">{nav.error}
            {arrived && nav.error.includes('가계부') && <button onClick={nav.discard}>저장 없이 종료</button>}
          </p>}
          {!offline && mobility.error && <p className="nav-status">{mobility.error}</p>}
          <div className="nav-details">
            <div className="nav-route-title"><b>전체 경로</b>
              <small>{plan.legs.some(l => l.geometrySource === 'station_fallback')
                ? '정류장 연결선 포함' : 'GBIS 도로 경로'}</small>
            </div>
            <Timeline plan={plan} index={s.index} />
          </div>
        </div>
        <div className="nav-actions">
          {arrived && !s.saved && <p className="nav-hint">안내 종료 시 탑승 내역이 저장됩니다.</p>}
          {!arrived && <button onClick={nav.reroute} className={s.tracker.deviated ? 'nav-primary' : ''}
            disabled={busy || !s.tracker.position}>
            <RotateCw size={15} />{busy ? '검색 중…' : '경로 재탐색'}
          </button>}
          <button className="nav-end" onClick={() => nav.finish()}><X size={16} />안내 종료</button>
        </div>
      </div>
      {nav.exitPreview && <ExitPreview nav={nav} />}
    </section>
  );
}
