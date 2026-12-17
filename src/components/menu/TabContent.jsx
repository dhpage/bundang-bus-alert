import { lazy } from 'react';
import { PanelBoundary } from '../PanelBoundary.jsx';

const CommunityView = lazy(() => import('../community/CommunityView.jsx').then(m => ({ default: m.CommunityView })));
const SecretChat = lazy(() => import('../chat/SecretChat.jsx').then(m => ({ default: m.SecretChat })));
const TransitLedgerPanel = lazy(() => import('../mobility/TransitLedgerPanel.jsx').then(m => ({ default: m.TransitLedgerPanel })));
const FeedbackChatPanel = lazy(() => import('../feedback/FeedbackChatPanel.jsx').then(m => ({ default: m.FeedbackChatPanel })));
const NoticesView = lazy(() => import('./NoticesView.jsx').then(m => ({ default: m.NoticesView })));
const SettingsView = lazy(() => import('./SettingsView.jsx').then(m => ({ default: m.SettingsView })));

function ProtectedChat(props) {
  return <PanelBoundary label="비밀 채팅"><SecretChat {...props} /></PanelBoundary>;
}

export function TabContent({ activeTab, mode, theme, setMode, mobility, onUnreadChange, station, route }) {
  return <section aria-label="선택된 메뉴 화면"
    className={'bus-page flex-1 min-w-0 w-full mx-auto flex flex-col ' +
      (activeTab === 'feedback' ? 'min-h-0 md:px-6 md:py-5' : 'px-3.5 sm:px-6 py-4 sm:py-6')}>
    <PanelBoundary key={activeTab} label="메뉴">
      {activeTab === 'ledger' && <TransitLedgerPanel />}
      {activeTab === 'notices' && <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden flex-1">
        <NoticesView />
      </div>}
      {activeTab === 'feedback' && <div className="bg-white md:rounded-2xl md:border border-slate-200/90 shadow-xs overflow-hidden flex-1 min-h-0 flex flex-col">
        <FeedbackChatPanel onUnreadChange={onUnreadChange} />
      </div>}
      {activeTab === 'settings' && <SettingsView mode={mode} theme={theme} onModeChange={setMode} mobility={mobility} />}
      {activeTab === 'community' && <CommunityView SecretChat={ProtectedChat} station={station} route={route} />}
    </PanelBoundary>
  </section>;
}
