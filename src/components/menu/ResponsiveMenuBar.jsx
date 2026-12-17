import { Map, Bell, MessageSquare, Users, Settings, Wallet } from 'lucide-react';

export const NAV_TABS = [
  { id: 'home', label: '홈', icon: Map, description: '실시간 지도 & 도착' },
  { id: 'ledger', label: '교통 가계부', icon: Wallet, description: '월간 버스비와 탑승 내역' },
  { id: 'notices', label: '공지사항', icon: Bell, description: '업데이트 및 안내' },
  { id: 'feedback', label: '피드백', icon: MessageSquare, description: '1:1 문의 & 소통' },
  { id: 'community', label: '커뮤니티', icon: Users, description: '주민 소통 공간' },
  { id: 'settings', label: '설정', icon: Settings, description: '앱 환경 설정' },
];

export function ResponsiveMenuBar({
  activeTab = 'home',
  onSelectTab,
  unreadFeedbackCount = 0,
  versionLabel = 'v4.10 Beta',
}) {
  return (
    <>
      {/* PC / Tablet Header Bar (min-[769px]) */}
      <header className="hidden md:flex items-center justify-between px-3 lg:px-6 py-3 bg-slate-900 text-white border-b border-slate-800 shadow-md z-30 shrink-0">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 flex items-center justify-center text-white font-black shadow-sm">
              분
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1 lg:gap-2">
                <h1 className="whitespace-nowrap text-sm lg:text-base font-black tracking-tight">분당 버스 알리미</h1>
                <span className="px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  {versionLabel}
                </span>
              </div>
              <p className="hidden lg:block text-[11px] text-slate-400">성남·분당 실시간 버스 및 스마트 도착 예측</p>
            </div>
          </div>
        </div>

        {/* Tab Navigation buttons */}
        <nav className="flex items-center gap-1 bg-slate-800/80 p-1 rounded-xl border border-slate-700/60">
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const hasBadge = tab.id === 'feedback' && unreadFeedbackCount > 0;

            return (
              <button
                key={tab.id}
                onClick={() => onSelectTab?.(tab.id)}
                className={`relative flex items-center gap-1 whitespace-nowrap px-2 lg:px-3.5 py-2 rounded-lg text-xs font-bold transition ${
                  isActive
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-slate-700/60'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
                {hasBadge && (
                  <span className="absolute -top-1 -right-1 px-1.5 py-0.2 rounded-full text-[10px] font-black bg-rose-500 text-white animate-pulse">
                    {unreadFeedbackCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Mobile Bottom Fixed Navigation Bar (max-[768px]) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-lg px-2 py-1.5 flex items-center justify-around pb-[env(safe-area-inset-bottom,4px)]">
        {NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const hasBadge = tab.id === 'feedback' && unreadFeedbackCount > 0;

          return (
            <button
              key={tab.id}
              aria-label={tab.id === 'ledger' ? tab.label : undefined}
              onClick={() => onSelectTab?.(tab.id)}
              className={`relative flex flex-1 min-w-0 flex-col items-center justify-center py-1 px-1 rounded-xl transition ${
                isActive ? 'text-emerald-600 font-black' : 'text-slate-500 hover:text-slate-900 font-semibold'
              }`}
            >
              <div className="relative">
                <Icon className={`w-5 h-5 ${isActive ? 'text-emerald-600' : 'text-slate-500'}`} />
                {hasBadge && (
                  <span className="absolute -top-1 -right-2 px-1 rounded-full text-[9px] font-black bg-rose-500 text-white animate-pulse">
                    {unreadFeedbackCount}
                  </span>
                )}
              </div>
              <span className="text-[10px] tracking-tight mt-0.5 whitespace-nowrap">{tab.id === 'ledger' ? '가계부' : tab.label}</span>
              {isActive && (
                <span className="absolute bottom-0 w-4 h-0.5 bg-emerald-600 rounded-full" />
              )}
            </button>
          );
        })}
      </nav>
    </>
  );
}
