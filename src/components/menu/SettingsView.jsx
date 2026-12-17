import { useState } from 'react';
import { ChevronDown, ChevronUp, Gauge, Monitor, Moon, SlidersHorizontal, Sun } from 'lucide-react';

const permissionLabel = value => ({ granted:'허용됨', prompt:'확인 필요', denied:'거부됨', unavailable:'지원하지 않음' }[value] || '확인 중');

const THEME_OPTIONS = [
  {
    value: 'system',
    label: '시스템 설정 따르기',
    badge: '기기 설정 따름',
    description: '사용 중인 기기와 브라우저의 밝기 설정에 맞춰 자동으로 전환됩니다.',
    Icon: Monitor,
  },
  {
    value: 'light',
    label: '라이트 모드',
    badge: '주간 추천',
    description: '밝은 화면과 높은 대비로 야외나 낮 시간대에 선명하게 볼 수 있습니다.',
    Icon: Sun,
  },
  {
    value: 'dark',
    label: '다크 모드',
    badge: '야간 추천',
    description: '어두운 화면과 야간 최적화 지도로 어두운 곳에서 눈부심을 줄여줍니다.',
    Icon: Moon,
  },
];

function SettingsSection({
  icon: Icon,
  title,
  summary,
  badge = null,
  expanded,
  onToggle,
  children,
}) {
  return (
    <section className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
            <Icon className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold text-slate-900">{title}</span>
              {badge}
            </div>
            {summary && <p className="text-xs text-slate-500 mt-0.5">{summary}</p>}
          </div>
        </div>
        <span className="text-slate-400 shrink-0" aria-hidden="true">
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>
      {expanded && <div className="px-5 pb-5 pt-1 border-t border-slate-100">{children}</div>}
    </section>
  );
}

export function SettingsView({ mode = 'system', theme = null, onModeChange, mobility }) {
  const [expandedSections, setExpandedSections] = useState({
    theme: true,
    driving: false,
  });

  const resolvedTheme =
    theme ||
    (mode === 'system'
      ? typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : mode);

  const appliedLabel = resolvedTheme === 'dark' ? '다크 모드' : '라이트 모드';
  const modeSummary =
    mode === 'system'
      ? `시스템 설정 따름 · 현재 ${appliedLabel} 적용 중`
      : `현재 ${appliedLabel} 적용 중`;

  const toggleSection = (key) => {
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="w-full max-w-3xl mx-auto p-3 sm:p-6 pb-20 md:pb-8 space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-2xl font-black text-slate-900 tracking-tight">설정</h2>
          <p className="text-xs text-slate-500 mt-0.5">화면 테마와 이용 환경을 맞춤 설정하세요.</p>
        </div>
        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
          v4.10 Beta
        </span>
      </div>

      <a className="block text-sm font-bold underline underline-offset-4 text-[var(--text-primary)]" href="/privacy">개인정보처리방침</a>

      <SettingsSection
        icon={SlidersHorizontal}
        title="화면 테마"
        summary={modeSummary}
        badge={
          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
            적용: {appliedLabel}
          </span>
        }
        expanded={expandedSections.theme}
        onToggle={() => toggleSection('theme')}
      >
        <fieldset className="mt-3 space-y-2.5">
          <legend className="text-xs font-semibold text-slate-600 mb-2">
            화면 색상 모드 선택 (지도 및 관리자 화면과 실시간 동기화)
          </legend>
          {THEME_OPTIONS.map(({ value, label, badge, description, Icon }) => {
            const isSelected = mode === value;
            return (
              <label
                key={value}
                className={`flex items-start gap-3 rounded-xl border px-4 py-3.5 cursor-pointer transition ${
                  isSelected
                    ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-500/20'
                    : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <input
                  type="radio"
                  name="theme-mode"
                  value={value}
                  checked={isSelected}
                  onChange={() => onModeChange?.(value)}
                  className="mt-1 accent-emerald-600 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${isSelected ? 'text-emerald-600' : 'text-slate-500'}`}
                      aria-hidden="true"
                    />
                    <span className="text-sm font-bold text-slate-900">{label}</span>
                    {badge && (
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          isSelected
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        {badge}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
                </div>
              </label>
            );
          })}
        </fieldset>
      </SettingsSection>

      <SettingsSection icon={Gauge} title="실시간 탑승 · 속도계 설정" summary="탑승 감지, 권한과 실험실 기능을 관리합니다." expanded={expandedSections.driving} onToggle={() => toggleSection('driving')}>
        <div className="mt-3 space-y-4">
          <label className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 p-3"><span><strong className="text-sm">버스 탑승 감지 및 속도계 팝업</strong><span className="block text-xs text-slate-500 mt-1">위치와 이동 패턴으로 탑승 후보를 안내합니다.</span></span><input type="checkbox" aria-label="버스 탑승 감지 및 속도계 팝업" checked={mobility?.enabled ?? true} onChange={e => mobility?.setEnabled(e.target.checked)} className="mt-1 accent-emerald-600" /></label>
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 space-y-2"><p className="font-bold">환경 및 권한 확인</p><p>{mobility?.native ? '안드로이드 네이티브 앱' : '웹 PWA'} · 위치: {permissionLabel(mobility?.permissions?.location)} · 알림: {permissionLabel(mobility?.permissions?.notifications)}</p><button type="button" onClick={() => mobility?.askPermissions()} className="rounded-lg border border-emerald-400 bg-white px-3 py-2 font-bold text-emerald-800">위치·알림 권한 확인 및 요청</button>{mobility?.error && <p role="status">{mobility.error}</p>}</div>
          <label className="flex items-start justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 p-3"><span><strong className="text-sm">교통카드 소리 감지 (실험실 베타)</strong><span className="block text-xs text-slate-600 mt-1">동의하면 마이크로 높은 삑 소리를 감지합니다. 주변 소음으로 잘못 감지될 수 있고 배터리가 더 소모됩니다. 화면을 숨기거나 끄면 마이크가 즉시 중지됩니다.</span></span><input type="checkbox" aria-label="교통카드 소리 감지 (실험실 베타)" checked={mobility?.audioEnabled ?? false} onChange={e => mobility?.setAudio(e.target.checked)} className="mt-1 accent-amber-600" /></label>
          {mobility?.audioError && <p role="alert" className="text-xs text-rose-700">{mobility.audioError}</p>}
          <div className="rounded-xl border border-slate-200 p-3 space-y-2"><p className="text-sm font-bold">주행 시뮬레이션 테스트 (개발·검증용)</p><p className="text-xs text-slate-500">실제 탑승 기록을 저장하지 않습니다.</p><div className="flex flex-wrap gap-2">{[['overlap','겹치는 60·241번'],['transfer','환승'],['deviation','경로 이탈']].map(([kind,label]) => <button key={kind} type="button" onClick={() => mobility?.simulate(kind)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">{label}</button>)}<button type="button" onClick={() => mobility?.exitSimulation()} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">시뮬레이션 종료</button></div></div>
        </div>
      </SettingsSection>
    </div>
  );
}
