import { useEffect, useState } from 'react';
import { CommunityView } from '../components/community/CommunityView.jsx';
import { community } from '../services/communityApi.js';

const states = { open: '접수', resolved: '처리 완료', dismissed: '기각' };
const types = { post: '글', comment: '댓글', user: '사용자' };

export function CommunityManager({ token, reportsOnly, onExpired }) {
  const [data, setData] = useState({ users: [], reports: [] });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const users = new Map(data.users.map(u => [u.id, u]));
  async function update(method, body) {
    setBusy(true);
    setError('');
    try {
      if (method) await community(method, body, token);
      setData(await community('GET', { action: 'reports' }, token));
    } catch (e) {
      if (e.status === 401) onExpired();
      else setError(e.message);
    } finally { setBusy(false); }
  }
  useEffect(() => { if (reportsOnly) update(); }, [reportsOnly, token]);

  function ban(user) {
    if (!user) return null;
    return <button className={user.is_banned ? '' : 'danger'} onClick={() => {
      const reason = user.is_banned ? '' : window.prompt(user.nickname + ' 계정 차단 사유를 입력하세요.');
      if (user.is_banned || reason?.trim()) update('PATCH', { action: 'ban', id: user.id, banned: !user.is_banned, reason });
    }}>{user.is_banned ? '차단 해제' : '계정 차단'}</button>;
  }

  return <div className="min-h-0 flex-1 overflow-y-auto p-4">
    <div className="mx-auto max-w-3xl">
      {!reportsOnly ? <CommunityView adminToken={token} onExpired={onExpired} /> :
        <fieldset disabled={busy} className="community min-w-0">
          <div className="stack">
            <div className="row"><h2 className="mr-auto">신고 · 계정 차단 관리</h2>
              <button onClick={() => update()}>새로고침</button></div>
            {error && <p role="alert">{error}</p>}
            {!data.reports.length && <p className="panel">접수된 신고가 없습니다.</p>}
            {data.reports.map(r => {
              const user = users.get(r.target_user_id);
              const type = types[r.target_type];
              return <article key={r.id} className="panel stack">
                <div className="row"><span className="badge">{states[r.status]}</span>
                  <strong>{user?.nickname} · {type} 신고</strong>
                  <small>{new Date(r.created_at).toLocaleString('ko-KR')} · 신고자 {users.get(r.reporter_id)?.nickname}</small>
                </div>
                <p className="body">{r.reason}</p>
                {r.chat_room_id && <small>비밀 채팅 신고 · 방 ID {r.chat_room_id}</small>}
                {r.target_type !== 'user' && <div className="divider">
                  <small>신고 대상</small>
                  {r.target?.title && <h3>{r.target.title}</h3>}
                  <p className="body">{r.target?.content || '삭제된 콘텐츠입니다.'}</p>
                </div>}
                <div className="row">
                  {ban(user)}
                  {r.target && <button className="danger" onClick={() => {
                    if (window.confirm('위반 콘텐츠를 삭제할까요?')) update('DELETE', { action: r.target_type, id: r.target_id });
                  }}>위반 {type} 삭제</button>}
                  {r.status === 'open' && ['resolved','dismissed'].map(status => <button key={status}
                    onClick={() => update('PATCH', { action: 'report', id: r.id, status })}>{states[status]}</button>)}
                </div>
              </article>;
            })}
            <h3>전체 계정</h3>
            {data.users.map(u => <div key={u.id} className="panel row">
              <strong className="mr-auto">{u.nickname}</strong><small>{u.banned_reason}</small>{ban(u)}
            </div>)}
          </div>
        </fieldset>}
    </div>
  </div>;
}
