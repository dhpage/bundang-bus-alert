import { useState } from 'react';
import { account, saveSession } from '../../services/communityApi.js';
import { deletePrivateKey } from '../../engine/e2eeKeyStore.js';

export function Field({ label, multiline, ...props }) {
  const Tag = multiline ? 'textarea' : 'input';
  return <label className="field">{label}<Tag aria-label={label} required {...props} /></label>;
}
function Password({ label = '비밀번호', name = 'password', fresh = false }) {
  return <Field type="password" label={label} name={name} minLength={8} autoComplete={fresh ? 'new-password' : 'current-password'} />;
}

export function AccountPanel({ me, setMe, run, reload, blocks, send }) {
  const [mode, setMode] = useState(() => window.location.hash === '#delete-account' ? 'delete' : '');
  const signup = mode === 'signup';
  function submit(action) {
    return event => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = Object.fromEntries(new FormData(form));
      if (action === 'delete' && !window.confirm('계정과 작성한 글·댓글이 모두 삭제됩니다. 탈퇴하시겠습니까?')) return;
      run(async () => {
        if (action === 'signup') {
          const result = await account('POST', { action, ...data, consent: data.consent === 'on' });
          form.reset();
          setMode('login');
          return result.confirmEmail ? '인증 메일을 확인한 뒤 로그인하세요.' : '가입했습니다. 로그인하세요.';
        }
        if (action === 'login') {
          const result = await account('POST', { action, ...data });
          saveSession(result.session);
          setMe(result.user);
          setMode('');
          await reload();
          return;
        }
        if (action === 'delete') {
          const { deletedId } = await account('DELETE', { ...data, confirm: true });
          await deletePrivateKey(deletedId || me?.id);
          saveSession(null);
          setMe(null);
          setMode('login');
          await reload();
          return '회원 탈퇴가 완료되었습니다.';
        }
        const result = await account('PATCH', { action, ...data });
        if (action === 'profile') {
          setMe(result);
          await reload();
          return '프로필을 저장했습니다.';
        }
        form.reset();
        return '비밀번호를 변경했습니다.';
      });
    };
  }
  const deletion = <form className="stack divider" onSubmit={submit('delete')}>
    <h3>회원 탈퇴</h3>
    <small>작성한 글과 댓글, 신고·차단 내역을 함께 지웁니다. 복구할 수 없습니다.</small>
    {!me && <Field label="이메일" type="email" name="email" autoComplete="username" />}
    <Password label="탈퇴 비밀번호" />
    <div><button className="danger">회원 탈퇴</button></div>
  </form>;
  if (!me) return <div className="panel stack">
    <div className="row">
      <button aria-pressed={mode === 'login'} onClick={() => setMode('login')}>로그인</button>
      <button aria-pressed={signup} onClick={() => setMode('signup')}>회원가입</button>
      {!mode && <small>글과 댓글은 로그인 없이 읽을 수 있어요.</small>}
    </div>
    {mode === 'delete' ? deletion : mode && <form key={mode} className="stack" onSubmit={submit(mode)}>
      <div className="row">
        <Field label="이메일" name="email" type="email" autoComplete="username" maxLength={254} />
        <Password fresh={signup} />
        {signup && <Field label="닉네임" name="nickname" minLength={2} maxLength={20} />}
      </div>
      {signup && <>
        <small>비밀번호 8자 이상 · 닉네임 2~20자. 계정 관리와 게시물 표시에 이메일·닉네임을 탈퇴 시까지 사용합니다. 동의하지 않으면 읽기만 가능합니다.</small>
        <div className="row"><a href="/privacy">개인정보처리방침</a>
          <label><input type="checkbox" name="consent" required /> 개인정보 수집·이용에 동의합니다</label></div>
      </>}
      <div className="row">
        <button className="primary">{signup ? '가입하기' : '로그인하기'}</button>
        {!signup && <button type="button" onClick={() => setMode('delete')}>로그인 없이 탈퇴</button>}
      </div>
    </form>}
  </div>;
  return <div className="panel stack">
    <div className="row"><strong className="mr-auto">{me.nickname}</strong>
      <button aria-pressed={mode === 'profile'} onClick={() => setMode(mode ? '' : 'profile')}>내 계정</button>
      <button onClick={() => run(async () => {
        try { await account('POST', { action: 'logout' }); }
        finally {
          saveSession(null);
          setMe(null);
          setMode('');
          await deletePrivateKey(me.id);
          await reload();
        }
      })}>로그아웃</button>
    </div>
    {(mode === 'profile' || mode === 'delete') && <>
      <form className="stack divider" onSubmit={submit('profile')}>
        <small>{me.email}</small>
        <Field label="닉네임" name="nickname" defaultValue={me.nickname} minLength={2} maxLength={20} />
        <Field label="소개" name="bio" required={false} defaultValue={me.bio} maxLength={200} />
        <div><button>프로필 저장</button></div>
      </form>
      <form className="row divider" onSubmit={submit('password')}>
        <Password label="현재 비밀번호" /><Password fresh label="새 비밀번호" name="newPassword" />
        <button>비밀번호 변경</button>
      </form>
      <div className="stack divider"><h3>차단 목록</h3>
        {!blocks.length && <small>차단한 사용자가 없습니다.</small>}
        {blocks.map(b => <div className="row" key={b.id}>{b.nickname}
          <button onClick={() => send('POST', { action: 'unblock', id: b.id })}>차단 해제</button></div>)}
      </div>
      {deletion}
    </>}
  </div>;
}
