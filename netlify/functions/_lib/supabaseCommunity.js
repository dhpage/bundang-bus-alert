import { field, requireValue, uuid } from './supabaseValidation.js';

export const posts = 'community_posts', comments = 'community_comments';
export async function find(db, table, id) {
  const row = await db.get(table, uuid(id));
  requireValue(row, '대상을 찾을 수 없습니다.', 404);
  return row;
}
export function postFields(body, admin = false) {
  const category = body.category || (admin ? 'notice_admin' : 'free');
  requireValue(['free','route_tip'].includes(category) || (admin && category === 'notice_admin'));
  return { category, title: field(body.title, 100), content: field(body.content, 5000) };
}

async function all(db, table, filters) {
  const result = [];
  for (;;) {
    const page = await db.list(table, filters, result.length);
    result.push(...page);
    if (page.length < 200) return result;
  }
}
async function profiles(db, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  const authors = new Map();
  for (let i = 0; i < unique.length; i += 80) {
    for (const p of await db.authors(unique.slice(i, i + 80))) authors.set(p.id, p.nickname);
  }
  return authors;
}
export async function feed(db, query, userId) {
  const blocks = userId ? await all(db, 'user_blocks', { blocker_id: userId }) : [];
  const hidden = new Set(blocks.map(b => b.blocked_id));
  const visible = row => !hidden.has(row.author_id);
  const offset = Number(query.offset || 0);
  requireValue(Number.isSafeInteger(offset) && offset >= 0);
  let items, replies = [], next = null;
  if (query.id) {
    const post = await find(db, posts, query.id);
    requireValue(visible(post), '차단한 사용자의 게시글입니다.', 404);
    items = [post];
    replies = (await all(db, comments, { post_id: post.id })).filter(visible).reverse();
  } else {
    const page = await db.list(posts, {}, offset);
    items = page.filter(visible);
    if (page.length === 200) next = offset + page.length;
  }
  const names = await profiles(db, [...hidden, ...items.map(p => p.author_id), ...replies.map(c => c.author_id)]);
  const label = row => ({ ...row, nickname: row.is_admin_post ? '관리자' : names.get(row.author_id) || '알 수 없음' });
  return { posts: items.map(label), comments: replies.map(label), next,
    blocks: [...hidden].map(id => ({ id, nickname: names.get(id) })) };
}
export async function moderation(db) {
  const reports = await all(db, 'user_reports', {});
  const users = await all(db, 'profiles', {});
  const targets = new Map();
  for (const [type, table] of [['post',posts],['comment',comments]]) {
    const ids = [...new Set(reports.filter(r => r.target_type === type).map(r => r.target_id))];
    for (let i = 0; i < ids.length; i += 80) {
      for (const row of await db.targets(table, ids.slice(i, i + 80))) targets.set(type + row.id, row);
    }
  }
  return { reports: reports.map(r => ({ ...r, target: targets.get(r.target_type + r.target_id) })), users: users.map(({ id, nickname, is_banned, banned_reason }) => ({ id, nickname, is_banned, banned_reason })) };
}
