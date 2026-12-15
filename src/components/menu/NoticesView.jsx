import { CheckCircle2, Megaphone, Zap, ShieldCheck } from 'lucide-react';
import { APP_VERSION_LABEL } from '../bus/busTheme.jsx';

export function NoticesView() {
  return (
    <div className="max-w-3xl mx-auto p-4 md:p-8 space-y-6 overflow-y-auto h-full bg-slate-50">
      <div className="text-center space-y-2 py-4">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
          <Megaphone className="w-3.5 h-3.5 text-emerald-700" />
          <span>공지사항과 업데이트</span>
        </span>
        <h2 className="text-2xl font-black text-slate-900 tracking-tight">분당 버스 알리미 소식</h2>
        <p className="text-xs text-slate-500">새롭게 추가된 기능과 서비스 개선 사항을 확인해보세요.</p>
      </div>

      <div className="space-y-4">
        {/* v4.0 Update */}
        <div className="bg-white rounded-2xl p-6 shadow-sm border-2 border-emerald-500/80 relative overflow-hidden">
          <div className="absolute top-0 right-0 bg-emerald-600 text-white text-[10px] font-black px-4 py-1 rounded-bl-xl">
            새 소식
          </div>
          <div className="flex items-center gap-2 mb-3">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-black text-sm">
              {APP_VERSION_LABEL}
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
