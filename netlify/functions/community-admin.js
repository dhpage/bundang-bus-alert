import { endpoint } from './_lib/supabaseRequest.js';
import { posts, comments, find, feed, moderation, postFields } from './_lib/supabaseCommunity.js';
import { field, requireValue } from './_lib/supabaseValidation.js';

export const executeCommunityAdmin = endpoint('admin', async ({ method, body, db }) => {
  const { action } = body;
  if (method === 'GET') return action === 'reports' ? moderation(db) : feed(db, body);
  if (method === 'POST' && action === 'post') {
    return db.insert(posts, { ...postFields(body, true), author_id: null, is_admin_post: true });
  }
  if (action === 'post' || action === 'comment') {
    const table = action === 'post' ? posts : comments;
    const item = await find(db, table, body.id);
    if (method === 'DELETE') { await db.remove(table, { id: item.id }); return {}; }
    requireValue(method === 'PATCH' && table === posts && item.is_admin_post && item.author_id === null,
      '다른 사람의 글과 댓글은 수정할 수 없습니다.', 403);
    return db.update(posts, item.id, postFields(body, true));
  }
  requireValue(method === 'PATCH');
  if (action === 'report') {
    const report = await find(db, 'user_reports', body.id);
    requireValue(['resolved','dismissed'].includes(body.status));
    return db.update('user_reports', report.id, { status: body.status, admin_note: field(body.admin_note || '', 500, 0) });
  }
  requireValue(action === 'ban' && typeof body.banned === 'boolean');
  const person = await find(db, 'profiles', body.id);
  await db.update('profiles', person.id, {
    is_banned: body.banned, banned_reason: body.banned ? field(body.reason, 300) : null,
    banned_at: body.banned ? new Date().toISOString() : null,
  });
  return {};
});
export const handler = executeCommunityAdmin;
