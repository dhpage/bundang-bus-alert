// Explicitly injected local test adapter only. A production error must never enable it.
import { randomUUID, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { requireValue } from './supabaseValidation.js';

export function createMemoryCommunityStore() {
  const accounts = new Map(), sessions = new Map();
  const tables = Object.fromEntries(['profiles','community_posts','community_comments','user_blocks','user_reports']
    .map(table => [table, new Map()]));
  const rows = (table, filters = {}) => [...tables[table].values()]
    .filter(row => Object.entries(filters).every(([key, value]) => row[key] === value));
  function uniqueNickname(nickname, except) {
    requireValue(!rows('profiles').some(p => p.id !== except && p.nickname.toLowerCase() === nickname.toLowerCase()), '이미 사용 중인 닉네임입니다.', 409);
  }
  const db = {
    async list(table, filters, offset = 0) { return rows(table, filters).reverse().slice(offset, offset + 200); },
    async get(table, id) { return tables[table].get(id); },
    async targets(table, ids) { return rows(table).filter(p => ids.includes(p.id)); },
    async authors(ids) { return rows('profiles').filter(p => ids.includes(p.id)); },
    async insert(table, values) {
      const now = new Date().toISOString();
      const row = { id: randomUUID(), created_at: now, updated_at: now, ...values };
      if (table === 'user_blocks') requireValue(!rows(table, values).length, '이미 차단했습니다.', 409);
      if (table === 'user_reports') row.status = 'open';
      if (table.startsWith('community_')) row.is_edited = false;
      tables[table].set(row.id, row);
      return row;
    },
    async update(table, id, values) {
      if (values.nickname) uniqueNickname(values.nickname, id);
      const row = tables[table].get(id);
      const now = new Date().toISOString();
      if (table.startsWith('community_')) Object.assign(row, { is_edited: true, edited_at: now });
      return Object.assign(row, values, { updated_at: now });
    },
    async remove(table, filters) {
      for (const row of rows(table, filters)) {
        if (table === 'community_posts') await db.remove('community_comments', { post_id: row.id });
        tables[table].delete(row.id);
      }
    },
  };
  function issue({ id, email }) {
    const session = { id, email, accessToken: randomUUID(), refreshToken: randomUUID(), expiresAt: Math.floor(Date.now()/1000) + 3600 };
    sessions.set(session.accessToken, session);
    return session;
  }
  function setPassword(account, password) {
    account.salt = randomBytes(16);
    account.hash = scryptSync(password, account.salt, 32);
  }
  return {
    database: () => db, profile: id => db.get('profiles', id),
    async signup(email, password, nickname) {
      requireValue(!accounts.has(email), '이미 등록된 이메일입니다.', 409);
      uniqueNickname(nickname);
      const row = await db.insert('profiles', { nickname, bio: '', is_banned: false });
      const account = { email, id: row.id };
      setPassword(account, password);
      accounts.set(email, account);
      return { confirmEmail: false };
    },
    async login(email, password) {
      const a = accounts.get(email);
      requireValue(a && timingSafeEqual(scryptSync(password, a.salt, 32), a.hash), '이메일 또는 비밀번호를 확인하세요.', 401);
      return issue(a);
    },
    async verify(token) {
      const s = sessions.get(token);
      return s && s.expiresAt > Date.now()/1000 ? { id: s.id, email: s.email } : null;
    },
    async refresh(refreshToken) {
      const old = [...sessions.values()].find(s => s.refreshToken === refreshToken);
      requireValue(old, '세션이 만료되었습니다.', 401);
      sessions.delete(old.accessToken);
      return issue(old);
    },
    async logout(token) { sessions.delete(token); },
    async password(id, password) { setPassword([...accounts.values()].find(a => a.id === id), password); },
    async deleteAccount(id) {
      for (const a of accounts.values()) if (a.id === id) accounts.delete(a.email);
      for (const s of sessions.values()) if (s.id === id) sessions.delete(s.accessToken);
      for (const [table, keys] of Object.entries({
        community_posts: ['author_id'], community_comments: ['author_id'], user_reports: ['reporter_id','target_user_id'],
        user_blocks: ['blocker_id','blocked_id'], profiles: ['id'],
      })) for (const key of keys) await db.remove(table, { [key]: id });
    },
  };
}
