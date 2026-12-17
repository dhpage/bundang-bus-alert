import { useState } from 'react';
import { Dialog, PeopleDialog } from './ChatDialogs.jsx';

const roles = { owner: '방장', vice_owner: '부방장', member: '멤버' };

export function RoomMembers({ state, me, close }) {
  const { room, blocked, action, run, rotate, busy, error } = state;
  const [invite, setInvite] = useState(false);
  const [reported, setReported] = useState(false);
  const self = room.members.find(m => m.user_id === me.id);
  const group = room.room_type === 'group';
  const manage = group && self.role !== 'member';
  const owner = group && self.role === 'owner';
  function changeRole(user_id, role) {
    if (role !== 'owner' || window.confirm('방장 권한을 넘길까요?'))
      run(() => action('role', { user_id, role }));
  }
  function confirmRotation(type, member) {
    const label = type === 'kick' ? member.nickname + '님을 강퇴하면 남은 멤버에게만 새 키가 발급됩니다.'
      : type === 'leave' ? '나가면 이 방의 대화를 다시 볼 수 없습니다. 남은 멤버의 보안 키가 갱신됩니다.'
        : '현재 참여자에게 새 보안 키를 발급합니다. 이전 키로 암호화된 대화는 복구되지 않습니다.';
    if (window.confirm(label + ' 계속할까요?')) run(() => rotate(type, member?.user_id));
  }
  return <Dialog title="멤버 관리" close={close}>
    <div className="row"><span className="badge">Key v{room.current_key_version}</span>
      <small>참여자 {room.members.length}명 · AES-256-GCM</small></div>
    {manage && <div className="row">
      <button disabled={!state.key} onClick={() => setInvite(true)}>멤버 초대</button>
      {owner && <button onClick={() => {
        const title = window.prompt('새 방 제목', room.title)?.trim();
        if (title) run(() => action('rename', { title }));
      }}>방 제목 변경</button>}
    </div>}
    {room.members.map(member => {
      const id = member.user_id;
      const mine = me.id === id;
      const isBlocked = blocked.includes(id);
      return <div className="chat-member divider stack" key={id}>
        <div className="row"><strong>{member.nickname}{mine && ' (나)'}</strong>
          {group && <span className="badge">{roles[member.role]}</span>}</div>
        {!mine && <div className="row">
          {owner && <>
            <button onClick={() => changeRole(id, member.role === 'member' ? 'vice_owner' : 'member')}>
              {member.role === 'member' ? '부방장 임명' : '부방장 해제'}</button>
            <button onClick={() => changeRole(id, 'owner')}>방장 위임</button>
          </>}
          {manage && (owner || member.role === 'member') &&
            <button className="danger" onClick={() => confirmRotation('kick', member)}>강퇴</button>}
          <button onClick={() => {
            if (isBlocked || window.confirm(member.nickname + '님을 차단할까요?')) run(() => state.block(id));
          }}>{isBlocked ? '차단 해제' : '차단'}</button>
          <button onClick={async () => {
            const reason = window.prompt('신고 사유만 입력하세요. 대화 내용이나 개인정보를 적지 마세요.')?.trim();
            if (reason && await run(() => action('report', { user_id: id, reason }))) setReported(true);
          }}>신고</button>
        </div>}
      </div>;
    })}
    {reported && <p role="status">신고를 접수했습니다.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="row divider">
      <button disabled={busy} onClick={() => confirmRotation('rekey')}>보안 키 갱신</button>
      <button disabled={busy} className="danger" onClick={() => confirmRotation('leave', self)}>나가기</button>
    </div>
    {invite && <PeopleDialog room={room} close={() => setInvite(false)}
      submit={async (_, __, users) => { await state.invite(users); state.refresh(); }} />}
  </Dialog>;
}
