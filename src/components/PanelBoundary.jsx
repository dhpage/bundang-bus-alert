import { Component, Suspense, useEffect, useState } from 'react';

class FailureBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="rounded-2xl border bg-white p-5 text-sm text-slate-800">
      <h2 className="font-bold">{this.props.label} 화면을 열지 못했습니다.</h2>
      <p className="mt-1">인터넷 연결을 확인한 뒤 다시 시도해 주세요.</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <button className="rounded-xl bg-emerald-700 px-4 py-3 font-bold text-white"
          onClick={() => this.setState({ failed: false })}>다시 시도</button>
        <button className="underline" onClick={() => location.reload()}>앱 새로고침</button>
      </div>
    </div>;
  }
}

export function PanelBoundary({ label = '앱', children }) {
  return <FailureBoundary label={label}>
    <Suspense fallback={<div role="status" className="w-full rounded-2xl bg-white p-5">
      <span className="text-sm font-bold text-slate-600">{label} 불러오는 중…</span>
      <div aria-hidden className="mt-4 space-y-3 motion-safe:animate-pulse">
        <div className="h-4 w-2/3 rounded-xl bg-slate-200" />
        <div className="h-20 rounded-xl bg-slate-100" />
      </div>
    </div>}>{children}</Suspense>
  </FailureBoundary>;
}

export function ConnectionStatus({ retry }) {
  const [offline, setOffline] = useState(() => !navigator.onLine);
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);
  if (!offline) return null;
  return <div role="status" className="bg-amber-100 p-3 text-center text-sm text-amber-950">
    인터넷 연결이 끊겼습니다. 실시간 정보가 늦어질 수 있어요.
    <button className="ml-3 font-bold underline" onClick={() => { setOffline(!navigator.onLine); retry(); }}>다시 시도</button>
  </div>;
}
