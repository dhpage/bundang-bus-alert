import { endpoint } from './_lib/supabaseRequest.js';
import { checkBan, field, requireValue } from './_lib/supabaseValidation.js';

function nickname(input) {
  const value = field(input, 20, 2);
  requireValue(/^[가-힣a-zA-Z0-9_-]+$/.test(value) && value !== '관리자', '닉네임은 한글·영문·숫자·밑줄·하이픈 2~20자로 입력하세요.');
  return value;
}
function password(value) {
  requireValue(typeof value === 'string' && value.length >= 8 && Buffer.byteLength(value) <= 72, '비밀번호는 8자 이상, 72바이트 이하로 입력하세요.');
  return value;
}
function email(input) {
  const value = field(input, 254).toLowerCase();
  requireValue(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value), '이메일 형식을 확인하세요.');
  return value;
}
const display = ({ id, email, profile }) => ({ id, email, nickname: profile.nickname, bio: profile.bio });

export const executeAuth = endpoint('auth', async ({ method, body, db, store, user, token }) => {
  const { action } = body;
  if (method === 'POST' && action === 'signup') {
    requireValue(body.consent === true, '개인정보 수집·이용 동의가 필요합니다.');
    return store.signup(email(body.email), password(body.password), nickname(body.nickname));
  }
  if (method === 'POST' && ['login','refresh'].includes(action)) {
    const session = action === 'login' ? await store.login(email(body.email), password(body.password))
      : await store.refresh(field(body.refreshToken, 4096));
    const profile = await store.profile(session.id);
    if (!profile || profile.is_banned) {
      await store.logout(session.accessToken);
      requireValue(profile, '프로필이 없습니다.', 403);
      checkBan(profile);
    }
    return { session, user: display({ ...session, profile }) };
  }
  // Reauthentication also allows a banned account to request its own deletion.
  if (method === 'DELETE' && body.confirm === true) {
    const identity = token ? await user() : null;
    const proof = await store.login(identity?.email || email(body.email), password(body.password));
    requireValue(!identity || proof.id === identity.id, '본인 확인에 실패했습니다.', 403);
    await store.deleteAccount(proof.id);
    return { deletedId: proof.id };
  }
  const identity = await user();
  if (method === 'POST' && action === 'logout') { await store.logout(token); return {}; }
  checkBan(identity.profile);
  if (method === 'GET') return display(identity);
  requireValue(method === 'PATCH');
  if (action === 'password') {
    const next = password(body.newPassword);
    const proof = await store.login(identity.email, password(body.password));
    requireValue(proof.id === identity.id, '본인 확인에 실패했습니다.', 403);
    try { await store.password(identity.id, next); }
    finally { await store.logout(proof.accessToken); }
    return {};
  }
  requireValue(action === 'profile');
  const profile = await db.update('profiles', identity.id, { nickname: nickname(body.nickname), bio: field(body.bio, 200, 0) });
  return display({ ...identity, profile });
});
export const handler = executeAuth;
