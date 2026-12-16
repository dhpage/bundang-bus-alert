import {
  Bot,
  CarTaxiFront,
  CheckCircle2,
  Clock,
  Megaphone,
  Navigation,
  Route,
  Search,
  ShieldCheck,
  Star,
  SunMoon,
  Tablet,
  TrafficCone,
  Zap,
} from 'lucide-react';

export function NoticesView() {
  return (
    <div className="max-w-3xl mx-auto p-4 md:p-8 pb-20 md:pb-8 space-y-6 overflow-y-auto h-full bg-[var(--surface-muted)]">
      <div className="text-center space-y-2 py-4">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
          <Megaphone className="w-3.5 h-3.5 text-emerald-700" />
          <span>공지사항과 업데이트</span>
        </span>
        <h2 className="text-2xl font-black text-slate-900 tracking-tight">분당 버스 알리미 소식</h2>
        <p className="text-xs text-slate-500">새롭게 추가된 기능과 서비스 개선 사항을 확인해보세요.</p>
      </div>

      <div className="space-y-4">
        {/* v4.6 Dev Hotfix Update */}
        <div className="bg-white rounded-2xl p-6 shadow-sm border-2 border-emerald-500/80 relative overflow-hidden">
          <div className="absolute top-0 right-0 bg-emerald-600 text-white text-[10px] font-black px-4 py-1 rounded-bl-xl">
            새 소식
          </div>
          <div className="flex items-center gap-2 mb-3 flex-wrap pr-16">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-black text-sm">
              v4.6 Dev
            </span>
            <h3 className="text-base font-bold text-slate-900">
              v4.6 (시간표 안내 긴급 수정 업데이트)
            </h3>
          </div>
          <ul className="space-y-2.5 text-xs text-slate-700 leading-relaxed">
            <li className="flex items-start gap-2">
              <Clock className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>시간표 미제공 오류 해결 및 예정 출발 시각 복구:</strong> 도착 카드 간단·펼침 보기에서 <code>시간표 ON</code>을 켜면 첫차·막차·배차간격과 다가오는 예정 출발 시각(최대 5회)을 바로 확인할 수 있으며, 시점 정류장은 시간표가 자동으로 켜집니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>공공데이터 한도 소진 시 GBIS 공식 정보 자동 보완:</strong> 공공데이터 일일 호출 한도가 소진되더라도 경기버스정보(GBIS) 공식 운행 정보를 자동으로 보완하고 서버 캐싱을 최적화해 시간표 안내가 끊기지 않도록 개선했습니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>일시적인 조회 지연과 원본 미제공 안내 명확 구분:</strong> 일시적인 지연 시 &lsquo;다시 시도&rsquo; 버튼으로 즉시 재조회할 수 있고, 실제로 원본 시간표가 없는 노선만 &lsquo;원본 시간표 미제공&rsquo;으로 구분해 출처 배지와 함께 안내합니다.
              </span>
            </li>
          </ul>
        </div>
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200 relative overflow-hidden">
          <div className="absolute top-0 right-0 bg-slate-200 text-slate-700 text-[10px] font-black px-4 py-1 rounded-bl-xl">이전 소식</div>
          <div className="flex items-center gap-2 mb-3 flex-wrap pr-16"><span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-black text-sm">v4.5 Dev</span><h3 className="text-base font-bold text-slate-900">실시간 탑승 감지와 속도계</h3></div>
          <ul className="space-y-2 text-xs text-slate-700 leading-relaxed"><li>이동 속도와 노선·정류장 패턴으로 탑승 후보를 안내하고 노선과 하차 정류장을 직접 선택할 수 있습니다.</li><li>환승·하차 확인, 경로 이탈 시 재추천과 개발용 주행 시뮬레이션을 제공합니다.</li><li>교통카드 소리 감지는 선택 동의가 필요한 실험실 베타이며, 웹 PWA와 Capacitor 안드로이드 앱에서 권한 상태를 확인할 수 있습니다.</li></ul>
        </div>
        {/* v4.4 Dev Hotfix Update */}
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200 relative overflow-hidden">
          <div className="absolute top-0 right-0 bg-slate-200 text-slate-700 text-[10px] font-black px-4 py-1 rounded-bl-xl">
            이전 소식
          </div>
          <div className="flex items-center gap-2 mb-3 flex-wrap pr-16">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-black text-sm">
              v4.4 Dev
            </span>
            <h3 className="text-base font-bold text-slate-900">
              v4.4 (긴급 수정 업데이트)
            </h3>
          </div>
          <ul className="space-y-2.5 text-xs text-slate-700 leading-relaxed">
            <li className="flex items-start gap-2">
              <Bot className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>AI 교통 비서 다중 정류장(상·하행) 경로 안내 복구:</strong> 같은 역 이름의 상·하행 정류장을 모두 살펴 실제 운행 중인 직통·환승 버스 경로를 더 정확하게 찾아드립니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Navigation className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>현재 위치·지도 중심 빠른 경로 &amp; 곧 도착 버스 추천:</strong> &ldquo;여기서 판교역&rdquo;이나 &ldquo;가장 빨리 오는 버스&rdquo;를 물으면 내 위치나 보고 있는 지도 중심 정류장 기준으로 바로 도착 예정 버스를 추천합니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CarTaxiFront className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>택시 vs 버스 요금 비교 즉시 안내 &amp; 원클릭 예시 질문:</strong> 택시비와 버스비 비교 결과를 요약 배지로 한눈에 보여드리고, 답변 아래 추천 질문 칩을 눌러 이어서 바로 물어볼 수 있습니다.
              </span>
            </li>
          </ul>
        </div>

        {/* v4.3 Dev Hotfix Update */}
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200 relative overflow-hidden">
          <div className="absolute top-0 right-0 bg-slate-200 text-slate-700 text-[10px] font-black px-4 py-1 rounded-bl-xl">
            이전 소식
          </div>
          <div className="flex items-center gap-2 mb-3 flex-wrap pr-16">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-black text-sm">
              v4.3 Dev
            </span>
            <h3 className="text-base font-bold text-slate-900">
              v4.3 (긴급 수정 업데이트)
            </h3>
          </div>
          <ul className="space-y-2.5 text-xs text-slate-700 leading-relaxed">
            <li className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>피드백 저장소 복구:</strong> Netlify Blobs v1/v2 호환 처리를 반영해 문의 접수·답장·차단 기능을 안정화했습니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>GBIS 경로·AI 비서 검증 강화:</strong> 실제 경유 순번(<code>originSeq &lt; destSeq</code>)이 확인된 직통·환승 노선만 안내하며 택시비 비교를 결과 상단에 1회만 표시합니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Navigation className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>직진 우선 다음 정류장 · 지도 이름 전용 표기:</strong> 직진 우선 단일 다음 정차 정류장을 안내하고, 지도 핀에는 정류장 이름만 간결히 표시하며 분산 버스 연결선을 배지 중심에 고정했습니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Clock className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>미정차 시점 승격 · 독립 펼침 카드:</strong> 50·60번 등 미정차 시작 구간 이후 첫 정차 정류장을 시점으로 자동 승격·잠금하며, 도착 카드는 핵심 정보만 먼저 보여주고 카드별 상세 펼침을 지원합니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Search className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>검색 추천 구분 · 설정 폭 고정:</strong> 오타 보정 추천은 초록색, 정확한 정류장명 입력은 회색 칩으로 구분하고, 설정 섹션을 접고 펼쳐도 좌우 폭이 흔들리지 않도록 고정했습니다.
              </span>
            </li>
          </ul>
        </div>

        {/* v4.2 Dev Wave 2 Update */}
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200 relative overflow-hidden">
          <div className="absolute top-0 right-0 bg-slate-200 text-slate-700 text-[10px] font-black px-4 py-1 rounded-bl-xl">
            이전 소식
          </div>
          <div className="flex items-center gap-2 mb-3 flex-wrap pr-16">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-black text-sm">
              v4.2 Dev
            </span>
            <h3 className="text-base font-bold text-slate-900">
              v4.2 (Wave 2 · 경로 찾기 &amp; AI 교통 비서)
            </h3>
          </div>
          <ul className="space-y-2.5 text-xs text-slate-700 leading-relaxed">
            <li className="flex items-start gap-2">
              <Route className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>출발·도착 경로 찾기 &amp; 지도 표시:</strong> 출발지와 도착지를 고르면 직통·1회 환승 버스 경로를 찾고 도보·버스·환승 지점을 지도에 색상별로 한눈에 그려줍니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CarTaxiFront className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>예상 택시비 vs 버스비 비교:</strong> 성남시 중형택시 기준 요금(심야 할증 포함)과 경기도 버스 교통카드 요금(성인·청소년, 환승 할인 반영)을 비교해 절약 금액과 시간 차이를 보여줍니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Star className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>자주 가는 경로 즐겨찾기:</strong> 출근길·통학길처럼 자주 이용하는 출발지→도착지 경로를 저장해 두었다가 원클릭으로 다시 탐색할 수 있습니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Bot className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>4단계 대화형 AI 교통 비서:</strong> 궁금한 구간이나 가장 빨리 오는 버스를 자연어로 물어보면 실시간 도착·경로 데이터를 바탕으로 즉시 실행 가능한 버튼과 함께 안내합니다.
              </span>
            </li>
          </ul>
        </div>

        {/* v4.1 Dev Update */}
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200 relative overflow-hidden">
          <div className="absolute top-0 right-0 bg-slate-200 text-slate-700 text-[10px] font-black px-4 py-1 rounded-bl-xl">
            이전 소식
          </div>
          <div className="flex items-center gap-2 mb-3 flex-wrap pr-16">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-black text-sm">
              v4.1 Dev
            </span>
            <h3 className="text-base font-bold text-slate-900">v4.1 (Dev 승격)</h3>
          </div>
          <ul className="space-y-2.5 text-xs text-slate-700 leading-relaxed">
            <li className="flex items-start gap-2">
              <SunMoon className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>라이트 · 다크 · 시스템 모드:</strong> 설정에서 밝은 화면·어두운 화면을 고르거나 기기 설정에 자동으로 맞출 수 있으며, 지도와 관리자 화면도 함께 바뀝니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Navigation className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>다음 정류장 · 방면 한눈에 확인:</strong> 정류장 검색 결과, 상단 도착 안내, 지도에서 다음 정류장과 방면을 함께 보여줘 맞은편 정류장 혼동을 줄였습니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Search className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>자연어 · 오탈자 검색 추천:</strong> &ldquo;야탑역 가는 버스&rdquo;, &ldquo;서현역 근처 정류장&rdquo;처럼 문장으로 검색하거나 오타(&ldquo;야탑여&rdquo; 등)를 입력해도 알맞은 후보를 추천합니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Clock className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>첫 정차장 시점 시간표 안내:</strong> 노선 시작 구간에 무정차 정류장이 있는 경우 실제 첫 정차 정류장을 시점으로 안내하고 시간표 기준 출발 시각을 자동으로 표시합니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <TrafficCone className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>교차로 신호등 위치 정밀 보정:</strong> 분당 주요 교차로 114곳의 신호등 위치를 실제 도로 교차점에 맞춰 보정하고, 추정 신호 여부를 함께 안내합니다.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Tablet className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>태블릿 · 모바일 화면 개선:</strong> 태블릿과 모바일 화면의 글자 크기, 버튼 터치 영역, 하단 여백을 넉넉하게 개선해 카드가 가려지지 않도록 다듬었습니다.
              </span>
            </li>
          </ul>
        </div>

        {/* v4.0 Update */}
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200 relative overflow-hidden">
          <div className="absolute top-0 right-0 bg-slate-200 text-slate-700 text-[10px] font-black px-4 py-1 rounded-bl-xl">
            이전 소식
          </div>
          <div className="flex items-center gap-2 mb-3">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-black text-sm">
              v4.0
            </span>
            <h3 className="text-base font-bold text-slate-900">정류장 안내와 피드백 기능 추가</h3>
          </div>
          <ul className="space-y-2 text-xs text-slate-700">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span><strong>홈 화면에 설치:</strong> 브라우저에서 분당 버스 알리미를 홈 화면에 추가해 앱처럼 열 수 있습니다.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span><strong>정류장별 안내:</strong> 야탑3치안센터 하행 무정차 안내를 추가했습니다. 목련마을SK아파트 이용 시 야탑고교·예비군훈련장 하차를 권장하며, 야탑고교에서는 목련마을SK아파트 기준 8번 도착 정보도 확인할 수 있습니다.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span><strong>피드백 대화:</strong> 운영진에게 의견을 보내고 답장을 확인할 수 있습니다. 읽지 않은 메시지에는 숫자 1이 표시됩니다.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span><strong>지도 표시 개선:</strong> 같은 위치에 있는 버스도 번호와 위치를 구분해 볼 수 있습니다.</span>
            </li>
          </ul>
        </div>

        {/* v0.2 Update */}
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200">
          <div className="flex items-center gap-2 mb-3">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 font-bold text-sm">
              v0.2
            </span>
            <h3 className="text-base font-bold text-slate-900">성남시 노선 검색과 도착 안내 개선</h3>
          </div>
          <ul className="space-y-2 text-xs text-slate-700">
            <li className="flex items-start gap-2">
              <Zap className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <span>성남시 17개 운수사 노선을 검색하고 출발 정류장의 시간표를 확인할 수 있습니다.</span>
            </li>
            <li className="flex items-start gap-2">
              <Zap className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <span>이용 가능한 교통 정보를 도착 시간과 함께 표시합니다.</span>
            </li>
            <li className="flex items-start gap-2">
              <Zap className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <span>자주 가는 정류장 가까이에서 즐겨찾기를 추천합니다.</span>
            </li>
          </ul>
        </div>

        {/* v0.1 Update */}
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200">
          <div className="flex items-center gap-2 mb-3">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 font-bold text-sm">
              v0.1
            </span>
            <h3 className="text-base font-bold text-slate-900">분당 버스 알리미 첫 출시</h3>
          </div>
          <ul className="space-y-2 text-xs text-slate-700">
            <li className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-500 shrink-0 mt-0.5" />
              <span>분당·성남 전 지역 실시간 버스 지도 및 노선·정류장 통합 검색 오픈</span>
            </li>
            <li className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-500 shrink-0 mt-0.5" />
              <span>3정거장 / 2정거장 / 1정거장 전 맞춤 승차 알림 서비스 제공</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
