import { useEffect, useRef, useState } from 'react';
import { LockKeyhole, Plus, UsersRound } from 'lucide-react';
import { useIdentity, useSecretChat } from '../../hooks/useSecretChat.js';
import { PeopleDialog, PinDialog } from './ChatDialogs.jsx';
import { RoomMembers } from './RoomMembers.jsx';
import { MessageBody, TransitShare } from './TransitShare.jsx';
import './SecretChat.css';

const title = (room, id) => room.room_type === 'group' ? room.title
  : room.members.find(m => m.user_id !== id)?.nickname || '대화 종료';
const clock = value => new Date(value).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
const stamp = value => new Date(value).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });

function Conversation({ state, me, station, route }) {
  const { room, view, select, key, busy, send, run } = state;
  const [manage, setManage] = useState(false);
  const [draft, setDraft] = useState('');
  const stream = useRef(null);
  const last = view.messages.at(-1)?.id;
  useEffect(() => {
    const el = stream.current;
    el.scrollTop = el.scrollHeight;
  }, [last]);
  const ended = room.room_type === 'dm' && room.members.length < 2;
  const names = new Map(room.members.map(m => [m.user_id, m.nickname]));
  return <section className="chat-conversation" aria-label="대화">
    <header className="row">
      <button data-back-dismiss="popup" onClick={() => select(null)}>뒤로</button>
      <div className="chat-heading"><h3>{title(room, me.id)}</h3>
        <small>Key v{room.current_key_version}</small></div>
      <button className="row" onClick={() => setManage(true)}><UsersRound size={16} />멤버 관리</button>
    </header>
    <div ref={stream} className="chat-stream" role="log" aria-label="메시지 기록">
      {view.more && <button onClick={state.older}>이전 메시지</button>}
      {!view.messages.length && key && <p className="chat-empty">첫 메시지를 보내 보세요.</p>}
      {view.messages.map((row, i) => {
        const mine = row.sender_id === me.id;
        const system = row.message_type === 'system';
        return <div key={row.id}>
          {(!i || stamp(view.messages[i-1].created_at) !== stamp(row.created_at)) &&
            <small className="chat-date">{stamp(row.created_at)}</small>}
          {system ? <p className="chat-date">{row.text}</p> :
            <div className={mine ? 'chat-line mine' : 'chat-line'}>
              {!mine && <strong>{names.get(row.sender_id) || '이전 참여자'}</strong>}
              <MessageBody text={row.text} /><small>{clock(row.created_at)}</small>
            </div>}
        </div>;
      })}
    </div>
    {ended ? <p className="chat-empty">상대방이 나간 대화입니다.</p> : !key && view.version ?
      <p className="chat-empty">현재 키를 열 수 없습니다. 멤버 관리에서 보안 키를 갱신하세요.</p> :
      <form className="chat-compose" onSubmit={async event => {
        event.preventDefault();
        const text = draft.trim();
        if (text && key && !busy && await run(() => send(text))) setDraft(old => old === draft ? '' : old);
      }}>
        <TransitShare route={route} station={station} ready={Boolean(key) && !busy} onSend={text => run(() => send(text))} />
        <input aria-label="메시지" autoComplete="off" maxLength={2000} placeholder="메시지 입력"
          value={draft} onChange={e => setDraft(e.target.value)} />
        <button className="primary" disabled={busy || !key || !draft.trim()}>전송</button>
      </form>}
    {manage && <RoomMembers {...{ state, me }} close={() => setManage(false)} />}
  </section>;
}

function Rooms({ me, identity, route, station }) {
  const state = useSecretChat(me, identity);
  const [creating, setCreating] = useState(false);
  return <>
    {state.error && <p role="alert">{state.error}</p>}
    <div className={'chat-grid' + (state.room ? ' opened' : '')}>
      <aside aria-label="채팅방 목록">
        <div className="row"><h3 className="mr-auto">대화</h3>
          <button className="primary row" onClick={() => setCreating(true)}><Plus size={16} />새 대화</button>
        </div>
        {!state.rooms.length && <p className="chat-empty">닉네임으로 대화 상대를 찾아보세요.</p>}
        {state.rooms.map(r => <button className="chat-room" key={r.id}
          aria-current={state.room?.id === r.id} onClick={() => state.select(r.id)}>
          <strong>{title(r, me.id)}</strong>
          <span className="row"><span className="badge">{r.room_type === 'dm' ? '1:1' : '단체'}</span>
            <small>{stamp(r.updated_at)} {clock(r.updated_at)}</small>
            {r.unread > 0 && <b aria-label={'안 읽음 ' + r.unread}>{r.unread}</b>}
          </span>
        </button>)}
      </aside>
      {state.room ? <Conversation key={state.room.id} {...{ state, me, route, station }} /> :
        <div className="chat-intro"><LockKeyhole size={32} /><h3>비밀 채팅</h3>
          <small>대화를 선택하거나 새 대화를 시작하세요.</small></div>}
    </div>
    {creating && <PeopleDialog close={() => setCreating(false)} submit={state.create} />}
  </>;
}

export function SecretChat({ me, close, route, station }) {
  const { identity, unlock, error, retry } = useIdentity(me.id);
  return <div className="secret-chat stack">
    <div className="row"><span className="badge">🔒 종단간 암호화 (관리자 열람 불가)</span>
      <small>{me.nickname}</small></div>
    {error ? <div role="alert">{error} <button onClick={retry}>다시 시도</button></div> :
      !identity ? <p>보안 키 확인 중…</p> : identity.privateKey ? <Rooms {...{ me, identity, route, station }} /> :
        <PinDialog existing={Boolean(identity.public_key)} {...{ unlock, close }} />}
  </div>;
}
