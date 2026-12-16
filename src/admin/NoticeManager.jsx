import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { requestNotices } from '../services/notices.js';

const field = 'mt-1 w-full rounded-lg border border-[var(--border-color)] bg-[var(--input-bg)] p-2.5 text-base';
const action = 'rounded-lg border border-[var(--border-color)] px-3 py-2 text-sm font-bold disabled:opacity-50';
const primary = 'inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50';

export function NoticeManager({ token, onExpired }) {
  const [items, setItems] = useState([]);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const panel = useRef(null);

  async function submit(method, body, signal) {
    setBusy(true);
    setError('');
    try {
      const result = await requestNotices({ method, body, signal, token: method === 'GET' ? undefined : token });
      if (!signal?.aborted) {
        setItems(result);
        setDraft(null);
      }
    } catch (e) {
      if (signal?.aborted) return;
      if (e.status === 401) onExpired();
      else setError(e.status ? e.message : '연결을 확인하고 다시 시도해 주세요.');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    submit('GET', undefined, controller.signal);
    return () => controller.abort();
  }, [token]);

  function edit(row) {
    setDraft(row);
    setError('');
    panel.current.scrollTop = 0;
  }
  return (
    <main ref={panel} className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
      <div className="mx-auto max-w-3xl space-y-4 pb-10">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-black">공지사항 관리</h2>
          {!draft && <button disabled={busy} className={primary} onClick={() => edit({ tag: '', title: '', content: '', pinned: false })}><Plus size={16} />공지 추가</button>}
        </div>
        {error && <p role="alert" className="text-sm font-semibold">{error} {!draft && <button className={action} onClick={() => submit('GET')}>새로고침</button>}</p>}
        {draft && (
          <form className="space-y-3 rounded-2xl border border-emerald-600 bg-[var(--surface)] p-4 text-sm" onSubmit={e => {
            e.preventDefault();
            if (!busy) submit(draft.id ? 'PUT' : 'POST', draft);
          }}>
            <label className="block">버전/태그<input required autoFocus aria-label="버전/태그" className={field} maxLength={40} value={draft.tag} onChange={e => setDraft({ ...draft, tag: e.target.value })} /></label>
            <label className="block">제목<input required aria-label="제목" className={field} maxLength={120} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
            <label className="block">내용<textarea required aria-label="내용" rows={6} className={field} maxLength={5000} value={draft.content} onChange={e => setDraft({ ...draft, content: e.target.value })} /></label>
            <div className="flex flex-wrap items-center gap-2">
              <label className="mr-auto flex items-center gap-2"><input type="checkbox" aria-label="상단 고정" checked={draft.pinned} onChange={e => setDraft({ ...draft, pinned: e.target.checked })} /> 상단 고정</label>
              <button disabled={busy} type="button" className={action} onClick={() => setDraft(null)}>취소</button>
              <button disabled={busy} className={primary} type="submit">저장</button>
            </div>
          </form>
        )}
        {busy && <p role="status">처리 중…</p>}
        {items.map(item => <article key={item.id} className="rounded-2xl border border-[var(--border-color)] bg-[var(--surface)] p-4">
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <span className="mr-auto text-[var(--text-muted)]">{item.pinned && '상단 고정 · '}{item.tag}</span>
            <button disabled={busy || !!draft} className={action} onClick={() => edit(item)}>수정</button>
            <button disabled={busy || !!draft} className={action + ' text-rose-600 dark:text-rose-400'} onClick={() => {
              if (window.confirm('‘' + item.title + '’ 공지를 삭제할까요?')) submit('DELETE', { id: item.id });
            }}>삭제</button>
          </div>
          <h3 className="my-2 font-extrabold">{item.title}</h3>
          <p className="line-clamp-3 whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-muted)]">{item.content}</p>
        </article>)}
      </div>
    </main>
  );
}
