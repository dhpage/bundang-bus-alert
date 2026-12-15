import { Construction, Sparkles } from 'lucide-react';

export function ComingSoonView({ section = 'community' }) {
  const isCommunity = section === 'community';
  const title = isCommunity
    ? '커뮤니티 기능은 다음 업데이트에서 추가될 예정입니다.'
    : '설정 기능은 다음 업데이트에서 추가될 예정입니다.';
  const subtitle = isCommunity
    ? '분당 주민들과 실시간 버스 정보, 교통 소통, 정류장 이용 팁을 나누는 공간이 곧 오픈됩니다.'
    : '알림 사운드, 속도계 표시, 지도 기본 위치 등 맞춤 설정 기능이 준비 중입니다.';

  return (
    <div className="flex flex-col items-center justify-center h-full p-8 pb-20 md:pb-8 bg-[var(--surface-muted)] text-center w-full">
      <div className="w-20 h-20 rounded-3xl bg-emerald-100 flex items-center justify-center text-emerald-600 mb-6 shadow-sm">
        <Construction className="w-10 h-10 animate-pulse" />
      </div>

      <span className="px-3 py-1 rounded-full text-xs font-black bg-amber-100 text-amber-800 mb-3 flex items-center gap-1">
        <Sparkles className="w-3.5 h-3.5 text-amber-700" />
        <span>준비 중인 기능</span>
      </span>

      <h2 className="text-xl font-black text-slate-900 max-w-md tracking-tight mb-2">
        {title}
      </h2>
      <p className="text-xs text-slate-500 max-w-sm leading-relaxed">
        {subtitle}
      </p>
    </div>
  );
}
