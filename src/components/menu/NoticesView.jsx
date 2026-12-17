import { useEffect, useState } from 'react';
import { Megaphone, Pin, RefreshCw } from 'lucide-react';
import { cachedNotices, NOTICE_CACHE, requestNotices } from '../../services/notices.js';

export function NoticesView() {
  const [items, setItems] = useState(cachedNotices);
  const [offline, setOffline] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let pending;
    async function refresh() {
      if (document.hidden || pending) return;
      const controller = new AbortController();
      pending = controller;
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const list = await requestNotices({ signal: controller.signal });
        if (!controller.signal.aborted) { setItems(list); setOffline(false); }
      } catch {
        if (pending === controller) setOffline(true);
      } finally {
        clearTimeout(timeout);
        if (pending === controller) pending = null;
      }
    }
    function sync(event) {
      if (event.key === NOTICE_CACHE) {
        pending?.abort();
        pending = null;
        setItems(cachedNotices());
        refresh();
      }
    }
    refresh();
    const timer = setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('storage', sync);
    return () => {
      pending?.abort();
      pending = null;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('storage', sync);
    };
  }, [reload]);

  return (
    <div className="w-full space-y-4 px-1 pb-20 pt-3 text-[var(--text-primary)] md:px-6 md:pb-8">
      <h2 className="flex items-center gap-2 text-xl font-black"><Megaphone size={22} /> 공지사항</h2>
      {offline && <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-muted)]">
        연결이 끊겨 기기에 저장된 공지를 표시합니다.
        <button className="inline-flex items-center gap-1 font-bold" onClick={() => setReload(n => n + 1)}><RefreshCw size={14} /> 다시 시도</button>
      </div>}
      {!items.length && <p>등록된 공지사항이 없습니다.</p>}
      <div className="grid gap-4 lg:grid-cols-2 items-start">
      {items.map(item => (
        <article key={item.id} className={'rounded-2xl border bg-[var(--surface)] p-5 shadow-sm sm:p-6 ' +
          (item.id === 'release-v5.0' ? 'lg:col-span-2 border-emerald-500' : item.pinned ? 'border-emerald-500' : 'border-[var(--border-color)]')}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-emerald-100 px-2 py-1 text-xs font-black text-emerald-900">{item.tag}</span>
            {item.pinned && <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--text-muted)]"><Pin size={13} /> 상단 고정</span>}
          </div>
          <h3 className="mt-3 text-lg font-extrabold">{item.title}</h3>
          <div className="mt-3 space-y-2 text-sm leading-relaxed">
            {item.content.split('\n').map((line, i) => <p key={i} className="whitespace-pre-wrap">{line}</p>)}
          </div>
          {['release-v5.0', 'release-v4.10', 'release-v4.9'].includes(item.id) && <a href="/privacy" className="mt-3 inline-block text-xs font-bold underline underline-offset-4">개인정보처리방침</a>}
        </article>
      ))}
      </div>
    </div>
  );
}
