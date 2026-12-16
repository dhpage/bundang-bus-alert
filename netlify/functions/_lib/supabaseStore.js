import { createClient } from '@supabase/supabase-js';
import { requireValue } from './supabaseValidation.js';

async function checked(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}
const sessionData = ({ user, session }) => ({
  id: user.id, email: user.email, accessToken: session.access_token,
  refreshToken: session.refresh_token, expiresAt: session.expires_at,
});

function database(client, adminMode) {
  const columns = table => table === 'profiles' ? (adminMode ? 'id,nickname,bio,is_banned,banned_reason' : 'id,nickname,bio') : '*';
  return {
    async list(table, filters = {}, offset = 0) {
      return checked(client.from(table).select(columns(table)).match(filters)
        .order('created_at', { ascending: false }).order('id').range(offset, offset + 199));
    },
    targets: (table, ids) => checked(client.from(table).select('*').in('id', ids)),
    authors: ids => checked(client.from('profiles').select(columns('profiles')).in('id', ids)),
    get: (table, id) => checked(client.from(table).select(columns(table)).eq('id', id).maybeSingle()),
    async insert(table, values) {
      const query = client.from(table).insert(values);
      if (table === 'user_reports') { await checked(query); return {}; }
      return checked(query.select(columns(table)).single());
    },
    update: (table, id, values) => checked(client.from(table).update(values).eq('id', id).select(columns(table)).single()),
    remove: (table, filters) => checked(client.from(table).delete().match(filters)),
  };
}
export function createSupabaseStore() {
  const { SUPABASE_URL: url, SUPABASE_ANON_KEY: key, SUPABASE_SERVICE_ROLE_KEY: secret } = process.env;
  requireValue(url && key && secret, '계정 서비스 설정을 확인하세요.', 503);
  const client = (apiKey, token) => createClient(url, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      ...(token && { headers: { Authorization: 'Bearer ' + token } }),
      // Some SDK transports still copy the API key into Bearer as a fallback.
      // Preserve user JWTs and legacy keys, but never present an opaque key as a JWT.
      async fetch(input, init) {
        const headers = new Headers(init?.headers);
        if (/^sb_(publishable|secret)_/.test(apiKey) && headers.get('authorization') === 'Bearer ' + apiKey)
          headers.delete('authorization');
        return fetch(input, { ...init, headers });
      },
    },
  });
  const admin = client(secret);
  const auth = client(key).auth;
  return {
    database: (mode, token) => database(mode === 'admin' ? admin : client(key, token), mode === 'admin'),
    profile: id => checked(admin.from('profiles').select('id,nickname,bio,is_banned,banned_reason').eq('id', id).maybeSingle()),
    async signup(email, password, nickname) {
      const existing = await checked(admin.from('profiles').select('id').ilike('nickname', nickname.replaceAll('_', '\\_')).limit(1));
      requireValue(!existing.length, '이미 사용 중인 닉네임입니다.', 409);
      const { data, error } = await auth.signUp({ email, password, options: { data: { nickname } } });
      if (error?.status === 429) throw error;
      requireValue(!error && data.user?.identities?.length !== 0, '이메일 중복 여부와 비밀번호 조건을 확인하세요.', 400);
      if (data.session) await auth.signOut({ scope: 'local' });
      return { confirmEmail: !data.session };
    },
    async login(email, password) {
      const { data, error } = await auth.signInWithPassword({ email, password });
      if (error?.status === 429) throw error;
      requireValue(!error && data.session, '이메일, 비밀번호 또는 이메일 인증 여부를 확인하세요.', 401);
      return sessionData(data);
    },
    async refresh(refresh_token) {
      const { data, error } = await auth.refreshSession({ refresh_token });
      requireValue(!error && data.session, '세션이 만료되었습니다.', 401);
      return sessionData(data);
    },
    async verify(token) {
      const { data, error } = await auth.getUser(token);
      return !error && data.user ? { id: data.user.id, email: data.user.email } : null;
    },
    logout: token => checked(admin.auth.admin.signOut(token, 'local')),
    async password(id, password) {
      // Called only after password reauthentication on this request's private auth client.
      const { data, error } = await auth.updateUser({ password });
      requireValue(!error && data.user.id === id, '새 비밀번호 조건을 확인하세요.');
    },
    deleteAccount: id => checked(admin.auth.admin.deleteUser(id)),
  };
}
