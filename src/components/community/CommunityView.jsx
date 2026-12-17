import { useEffect, useRef, useState } from 'react';
import { account, community, currentSession, saveSession } from '../../services/communityApi.js';
import { AccountPanel, Field } from './AccountPanel.jsx';
import { deletePrivateKey } from '../../engine/e2eeKeyStore.js';
import './Community.css';

const categories = { free: '자유', route_tip: '노선 팁', notice_admin: '관리자 공지' };
const date = value => new Date(value).toLocaleString('ko-KR');
function Byline({ item }) {
  return <div className="row">
    {item.category && <span className="badge">{categories[item.category]}</span>}
    <strong>{item.nickname}</strong><small>{date(item.created_at)}</small>
    {item.is_edited && <span className="badge">수정됨 · {date(item.edited_at)}</span>}
  </div>;
}

function Editor({ item, admin, send, cancel }) {
  const comment = item.action === 'comment';
  return <form className="panel stack" onSubmit={event => {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    send(item.id ? 'PATCH' : 'POST', { action: item.action, id: item.id, post_id: item.post_id, ...input });
  }}>
    {!comment && <>
      <label className="field">분류
        <select name="category" defaultValue={item.category || (admin ? 'notice_admin' : 'free')}>
          {Object.entries(categories).filter(([key]) => admin || key !== 'notice_admin')
            .map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <Field label="제목" name="title" maxLength={100} defaultValue={item.title} />
    </>}
    <Field label={comment ? '댓글 내용' : '내용'} name="content" multiline rows={comment ? 3 : 7}
      defaultValue={item.content} maxLength={comment ? 1000 : 5000} />
    <div className="row">
      <button className="primary">{item.id ? '수정 저장' : comment ? '댓글 등록' : '등록'}</button>
      {(item.id || !comment) && <button type="button" onClick={cancel}>취소</button>}
    </div>
  </form>;
}

export function CommunityView({ adminToken, onExpired, SecretChat, route, station }) {
  const [me, setMe] = useState(null);
  const [chatOpen, setChatOpen] = useState(() => Boolean(SecretChat && location.hash === '#chat'));
  const [feed, setFeed] = useState({ posts: [], comments: [], blocks: [] });
  const [selected, setSelected] = useState(null);
  const [editor, setEditor] = useState(null);
  const [report, setReport] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const admin = Boolean(adminToken);
  const post = selected ? feed.posts[0] : null;
  const api = (method, data) => community(method, data, adminToken);

  async function load(id = null, offset = 0) {
    const request = ++revision.current;
    const data = await api('GET', { id, offset });
    if (request !== revision.current) return;
    setFeed(old => offset ? { ...data, posts: [...old.posts, ...data.posts] } : data);
    setSelected(id);
    setReport(null);
    setEditor(null);
  }
  async function run(work) {
    setBusy(true);
    setMessage('');
    try { setMessage((await work()) || ''); }
    catch (error) {
      if (error.status === 401 && admin) onExpired?.();
      setMessage(error.message);
    } finally { setBusy(false); }
  }
  useEffect(() => {
    let active = true;
    run(async () => {
      let notice;
      if (!admin && currentSession()) {
        try {
          const profile = await account('GET');
          if (active) setMe(profile);
        } catch (error) {
          if (error.status === 401 || error.status === 403) {
            const id = currentSession()?.id;
            saveSession(null);
            await deletePrivateKey(id);
          }
          notice = error.message;
        }
      }
      if (active) await load();
      return notice;
    });
    return () => { active = false; revision.current++; };
  }, [adminToken]);

  function send(method, data) {
    run(async () => {
      const result = await api(method, data);
      if (data.action === 'report') {
        setReport(null);
        return '신고를 접수했습니다.';
      }
      await load(data.action === 'comment' ? selected : data.action === 'post' && method !== 'DELETE' ? result.id : null);
    });
  }
  function actions(item, action) {
    const label = action === 'post' ? '글' : '댓글';
    const own = admin ? item.is_admin_post : me && me.id === item.author_id;
    return <div className="row">
      {own && <button onClick={() => { setReport(null); setEditor({ ...item, action }); }}>{label} 수정</button>}
      {admin && <button className="danger" onClick={() => {
        if (window.confirm(label + '을 삭제할까요?')) send('DELETE', { action, id: item.id });
      }}>{label} 삭제</button>}
      {me && !own && item.author_id && <>
        <button onClick={() => setReport({ target_type: action, target_id: item.id })}>{label} 신고</button>
        <button onClick={() => setReport({ target_type: 'user', target_id: item.author_id })}>사용자 신고</button>
        <button onClick={() => send('POST', { action: 'block', id: item.author_id })}>사용자 차단</button>
      </>}
    </div>;
  }
  return <fieldset disabled={busy} className="community min-w-0 pb-16">
    <div className="stack">
      {!admin && SecretChat && <div className="row">
        <button data-back-dismiss={chatOpen ? 'detail' : undefined} aria-pressed={!chatOpen} onClick={() => { setChatOpen(false); if (chatOpen) run(() => load()); }}>게시판</button>
        <button aria-pressed={chatOpen} onClick={() => setChatOpen(true)}>비밀 채팅</button>
      </div>}
      {chatOpen && !admin && SecretChat ? <>
        {me ? <SecretChat route={route} station={station} me={me} key={me.id} close={() => setChatOpen(false)} /> : <>
          <p>비밀 채팅을 시작하려면 로그인하세요.</p>
          {message && <p role="status">{message}</p>}
          <AccountPanel {...{ me, setMe, run, send }} reload={load} blocks={feed.blocks} />
        </>}
      </> : <>
      <div className="row"><h2 className="mr-auto">{admin ? '커뮤니티 관리' : '자유 커뮤니티'}</h2>
        <button data-back-dismiss={post || editor ? 'detail' : undefined} onClick={() => run(() => load())}>{post || editor ? '목록으로' : '새로고침'}</button>
        {(me || admin) && !post && !editor && <button className="primary" onClick={() => setEditor({ action: 'post' })}>글쓰기</button>}
      </div>
      {message && <p role="status" className="panel font-bold">{message}</p>}
      {!admin && <AccountPanel {...{ me, setMe, run, send }} reload={load} blocks={feed.blocks} />}
      {editor?.action === 'post' ? <Editor item={editor} admin={admin} send={send} cancel={() => setEditor(null)} />
        : post ? <>
          <article className="panel stack">
            <Byline item={post} /><h3>{post.title}</h3><p className="body">{post.content}</p>
            {actions(post, 'post')}
          </article>
          {report && <form className="panel stack" onSubmit={event => {
            event.preventDefault();
            send('POST', { action: 'report', ...report, reason: new FormData(event.currentTarget).get('reason') });
          }}>
            <Field label="신고 사유" multiline name="reason" maxLength={500} />
            <div className="row"><button className="primary">신고 접수</button>
              <button type="button" data-back-dismiss="popup" onClick={() => setReport(null)}>취소</button></div>
          </form>}
          <div className="panel stack"><h3>댓글 {feed.comments.length}</h3>
            {feed.comments.map(c => <article key={c.id} className="stack divider">
              <Byline item={c} /><p className="body">{c.content}</p>{actions(c, 'comment')}
            </article>)}
          </div>
          {me && <Editor key={editor?.id || feed.comments.length} item={editor || { action: 'comment', post_id: post.id }}
            send={send} cancel={() => setEditor(null)} />}
        </> : <>
          {!feed.posts.length && !busy && <p className="panel">표시할 게시글이 없습니다.</p>}
          {feed.posts.map(p => <article className="panel stack" key={p.id}>
            <Byline item={p} />
            <button className="title" onClick={() => run(() => load(p.id))}>{p.title}</button>
            <p className="line-clamp-2">{p.content}</p>
          </article>)}
          {feed.next && <button onClick={() => run(() => load(null, feed.next))}>더 보기</button>}
        </>}
      </>}
    </div>
  </fieldset>;
}
