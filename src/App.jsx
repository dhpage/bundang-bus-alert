import { useState } from 'react';
import {
  Bus,
  MapPin,
  Clock,
  RefreshCw,
  Bell,
  BellRing,
  Navigation,
  Users,
  Info,
} from 'lucide-react';

const ROUTE_STOPS = [
  { id: 1, name: '이매촌한신·서현역입구', status: 'bus-here', label: '380번 위치' },
  { id: 2, name: '서현중학교', status: 'upcoming', label: '1전 정류장' },
  { id: 3, name: '서현역·AK플라자', status: 'current', label: '현재 정류장' },
  { id: 4, name: '수내역·롯데백화점', status: 'next', label: '다음 정류장' },
];

export default function App() {
  const [alarmEnabled, setAlarmEnabled] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [updatedTime, setUpdatedTime] = useState('방금 전');

  const handleRefresh = () => {
    setIsRefreshing(true);
    setTimeout(() => {
      const now = new Date();
      const timeString = now.toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setUpdatedTime(`${timeString} 기준`);
      setIsRefreshing(false);
    }, 350);
  };

  return (
    <div className="min-h-dvh bg-slate-200/70 sm:py-6 flex justify-center">
      <div className="w-full max-w-md min-h-dvh sm:min-h-[calc(100dvh-3rem)] bg-slate-50 sm:rounded-3xl sm:shadow-xl sm:border sm:border-slate-200/80 flex flex-col overflow-hidden">
        {/* 상단 앱 헤더 */}
        <header className="bg-emerald-600 text-white px-5 pt-6 pb-7 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-white/15 backdrop-blur-xs flex items-center justify-center">
                <Bus className="w-5 h-5 text-white" aria-hidden="true" />
              </div>
              <div>
                <p className="text-xs font-medium text-emerald-100">성남·분당 실시간 대중교통</p>
                <h1 className="text-xl font-bold tracking-tight">분당 버스 알리미</h1>
              </div>
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              aria-label="버스 도착 정보 새로고침"
              className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 transition cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 text-white transition-transform ${
                  isRefreshing ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              />
            </button>
          </div>

          {/* 선택된 정류장 요약 바 */}
          <div className="mt-5 rounded-2xl bg-emerald-700/60 border border-emerald-500/40 px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <MapPin className="w-4 h-4 text-emerald-200 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-semibold text-sm text-white">서현역·AK플라자</span>
                  <span className="text-xs text-emerald-200 font-mono">(07-155)</span>
                </div>
                <p className="text-xs text-emerald-100/90 mt-0.5">수내역·정자역 방면</p>
              </div>
            </div>
            <span className="shrink-0 text-[11px] font-medium bg-emerald-900/40 text-emerald-100 px-2.5 py-1 rounded-full">
              {updatedTime}
            </span>
          </div>
        </header>

        {/* 메인 콘텐츠 영역 */}
        <main className="flex-1 px-4 py-5 space-y-4">
          <section aria-labelledby="arrival-section-title" className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 id="arrival-section-title" className="text-sm font-bold text-slate-700">
                도착 예정 버스
              </h2>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
                예시 데이터
              </span>
            </div>

            {/* 380번 버스 도착 정보 카드 */}
            <article className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 space-y-4">
              {/* 노선 헤더 */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-center shadow-xs">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-emerald-100">
                      경기 일반
                    </span>
                    <h3 className="text-xl font-extrabold leading-none mt-0.5">380</h3>
                  </div>

                  <div>
                    <p className="text-sm font-bold text-slate-900">도촌동 ↔ 정자역·판교</p>
                    <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1">
                      <Navigation className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                      배차간격 8~12분 · 저상버스 운행
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setAlarmEnabled((prev) => !prev)}
                  aria-pressed={alarmEnabled}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                    alarmEnabled
                      ? 'bg-amber-50 text-amber-800 border-amber-300'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {alarmEnabled ? (
                    <>
                      <BellRing className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                      <span>알림 켜짐</span>
                    </>
                  ) : (
                    <>
                      <Bell className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                      <span>승차 알림</span>
                    </>
                  )}
                </button>
              </div>

              {/* 1번째 / 2번째 도착 정보 */}
              <div className="grid grid-cols-1 gap-2.5 pt-1">
                {/* 첫 번째 도착 예정 버스 */}
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 p-3.5 flex items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-emerald-800">첫 번째 버스</span>
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-white text-slate-600 border border-emerald-200/70">
                        저상
                      </span>
                    </div>
                    <div className="flex items-baseline gap-2">
                      <Clock className="w-4 h-4 text-emerald-600 self-center" aria-hidden="true" />
                      <p className="text-xl font-extrabold text-emerald-700">3분 후 도착</p>
                    </div>
                    <p className="text-xs text-slate-600">2전 정류장 · 이매촌한신 출발</p>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
                      <Users className="w-3.5 h-3.5" aria-hidden="true" />
                      여유
                    </span>
                  </div>
                </div>

                {/* 두 번째 도착 예정 버스 */}
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-semibold text-slate-500">두 번째 버스</span>
                    <span className="text-sm font-bold text-slate-800">14분 후 도착</span>
                    <span className="text-xs text-slate-500">(7전 정류장)</span>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200">
                    보통
                  </span>
                </div>
              </div>

              {/* 미니 실시간 노선 위치 표시 */}
              <div className="pt-2 border-t border-slate-100">
                <p className="text-xs font-semibold text-slate-500 mb-2.5">실시간 버스 접근 현황</p>
                <ol className="space-y-2" aria-label="380번 버스 정류장 진행 순서">
                  {ROUTE_STOPS.map((stop) => {
                    const isBusHere = stop.status === 'bus-here';
                    const isCurrentStop = stop.status === 'current';
                    return (
                      <li
                        key={stop.id}
                        className={`flex items-center justify-between text-xs px-3 py-2 rounded-xl ${
                          isCurrentStop
                            ? 'bg-slate-900 text-white font-semibold'
                            : isBusHere
                              ? 'bg-emerald-50 text-emerald-900 font-medium border border-emerald-200/80'
                              : 'text-slate-600 bg-slate-50/70'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              isCurrentStop
                                ? 'bg-emerald-400'
                                : isBusHere
                                  ? 'bg-emerald-600'
                                  : 'bg-slate-300'
                            }`}
                            aria-hidden="true"
                          />
                          <span>{stop.name}</span>
                        </div>

                        <span
                          className={`text-[11px] px-2 py-0.5 rounded-full ${
                            isCurrentStop
                              ? 'bg-white/15 text-emerald-200'
                              : isBusHere
                                ? 'bg-emerald-600 text-white font-semibold'
                                : 'text-slate-400'
                          }`}
                        >
                          {stop.label}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </article>
          </section>

          {/* 안내 배너 */}
          <aside
            aria-label="초기 세팅 안내"
            className="rounded-2xl bg-white border border-slate-200/80 p-3.5 flex items-start gap-2.5 text-xs text-slate-600"
          >
            <Info className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              현재 화면은 프론트엔드 초기 세팅 확인용 임시 UI입니다. 추후 공공데이터 API를 연동해
              실시간 분당권 버스 도착 정보를 표시할 수 있습니다.
            </p>
          </aside>
        </main>

        {/* 하단 푸터 */}
        <footer className="px-5 pt-3 text-center text-[11px] text-slate-400 border-t border-slate-200/70 bg-white safe-bottom">
          동아리 최종 프로젝트 · 분당 버스 알리미
        </footer>
      </div>
    </div>
  );
}
