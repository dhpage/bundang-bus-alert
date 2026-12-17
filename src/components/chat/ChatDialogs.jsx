import { useEffect, useRef, useState } from 'react';
import { chat } from '../../services/chatApi.js';

export function Dialog({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-label={title} className="chat-dialog panel" onCancel={event => {
    event.preventDefault();
    close();
  }}>
    <div className="stack">
      <div className="row"><h3 className="mr-auto">{title}</h3>
        <button onClick={close} aria-label="닫기">✕</button></div>
      {children}
    </div>
  </dialog>;
}

export function PinDialog({ existing, unlock, close }) {
  const [reset, setReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const setup = !existing || reset;
  const input = { type: 'password', inputMode: 'numeric', minLength: 6, maxLength: 128,
    pattern: '[0-9]{6,128}', autoComplete: 'off', required: true };
  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const pin = fields.get('pin');
    if (setup && pin !== fields.get('confirm')) return setError('두 PIN이 일치하지 않습니다.');
    if (reset && !window.confirm('기존 개인키 백업을 교체합니다. 이전 대화를 새 키로 복호화할 수 없습니다. 재설정할까요?')) return;
    setBusy(true);
    setError('');
    try { await unlock(pin, reset); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <Dialog title={setup ? reset ? '복구 PIN 재설정' : '복구 PIN 설정' : '비밀 채팅 잠금 해제'}
    close={() => { if (!busy) close(); }}>
    <p>{setup ? '다른 기기에서 내 대화를 열 때 필요합니다. 추측하기 어려운 긴 숫자를 사용하세요.'
      : '이 기기에서 개인키를 복원하려면 설정한 PIN을 입력하세요.'}</p>
    <small>PIN은 서버에 전송되지 않습니다. 잊어버리면 운영팀도 복구할 수 없습니다.</small>
    {reset && <strong>키를 다시 만들면 이전 대화를 열 수 없습니다.</strong>}
    <form key={String(setup)} onSubmit={submit} className="stack">
      <label className="field">복구 PIN<input {...input} name="pin" aria-label="복구 PIN" placeholder="숫자 6자리 이상" /></label>
      {setup && <label className="field">PIN 확인<input {...input} name="confirm" aria-label="PIN 확인" /></label>}
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className="primary">{busy ? '키 확인 중…' : setup ? 'PIN 설정' : '잠금 해제'}</button>
    </form>
    {existing && <button disabled={busy} onClick={() => { setError(''); setReset(!reset); }}>
      {reset ? '잠금 해제로 돌아가기' : 'PIN을 잊었어요'}</button>}
  </Dialog>;
}

export function PeopleDialog({ room, close, submit }) {
  const [group, setGroup] = useState(Boolean(room));
  const [title, setTitle] = useState('');
  const [q, setQ] = useState('');
  const [people, setPeople] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  async function attempt(work) {
    setPending(true);
    setError('');
    try { await work(); }
    catch (e) { setError(e.message); }
    finally { setPending(false); }
  }
  function toggle(person) {
    setChosen(old => old.some(u => u.id === person.id) ? old.filter(u => u.id !== person.id)
      : group ? [...old, person] : [person]);
  }
  return <Dialog title={room ? '멤버 초대' : '새 대화'} close={close}>
    {!room && <div className="row">{['1:1', '단체'].map((label, i) =>
      <button key={label} aria-pressed={group === Boolean(i)} onClick={() => {
        setGroup(Boolean(i)); setChosen([]);
      }}>{label}</button>)}</div>}
    {group && !room && <label className="field">방 제목<input aria-label="방 제목" value={title}
      maxLength={60} onChange={e => setTitle(e.target.value)} /></label>}
    {room && <small>초대받은 사람은 현재 키로 암호화된 이전 메시지도 볼 수 있습니다.</small>}
    <form className="row" onSubmit={e => {
      e.preventDefault();
      attempt(async () => {
        const { users } = await chat('search', { q: q.trim() });
        setPeople(users.filter(u => !room?.members.some(m => m.user_id === u.id)));
      });
    }}>
      <label className="field">닉네임 검색<input aria-label="닉네임 검색" required maxLength={20}
        value={q} onChange={e => setQ(e.target.value)} /></label>
      <button disabled={pending || !q.trim()}>검색</button>
    </form>
    {people && <div className="row">{people.length ? people.map(u =>
      <button key={u.id} aria-pressed={chosen.some(c => c.id === u.id)} onClick={() => toggle(u)}>{u.nickname}</button>)
      : <small>검색 결과가 없습니다. 상대방도 복구 PIN을 설정해야 합니다.</small>}</div>}
    {chosen.length > 0 && <div className="row">선택한 사람
      {chosen.map(u => <button key={u.id} onClick={() => toggle(u)}>{u.nickname} ×</button>)}
    </div>}
    {error && <p role="alert">{error}</p>}
    <button className="primary" disabled={pending || !chosen.length || (group && !room && !title.trim())}
      onClick={() => attempt(async () => {
        await submit(group ? 'group' : 'dm', title.trim(), chosen);
        close();
      })}>{room ? '초대하기' : '만들기'}</button>
  </Dialog>;
}
