import { endpoint } from './_lib/supabaseRequest.js';
import { posts, comments, find, feed, postFields } from './_lib/supabaseCommunity.js';
import { checkBan, field, requireValue } from './_lib/supabaseValidation.js';

export const executeCommunity = endpoint('community', async ({ method, body, token, user, db }) => {
  const me = token ? await user() : null;
  if (method === 'GET') return feed(db, body, me?.id);
  requireValue(me, '로그인이 필요합니다.', 401);
  checkBan(me.profile);
  const { action } = body;
  if (action === 'post' || action === 'comment') {
    const post = action === 'post';
    const table = post ? posts : comments;
    if (method === 'PATCH') {
      const original = await find(db, table, body.id);
      requireValue(original.author_id === me.id, '본인 글과 댓글만 수정할 수 있습니다.', 403);
      return db.update(table, original.id, post ? postFields(body) : { content: field(body.content, 1000) });
    }
    requireValue(method === 'POST');
    const values = post ? postFields(body) : {
      post_id: (await find(db, posts, body.post_id)).id, content: field(body.content, 1000),
    };
    return db.insert(table, { ...values, author_id: me.id });
  }
  requireValue(method === 'POST');
  if (action === 'report') {
    const { target_type, target_id } = body;
    requireValue(['post','comment','user'].includes(target_type));
    const target = await find(db, target_type === 'user' ? 'profiles' : target_type === 'post' ? posts : comments, target_id);
    const target_user_id = target_type === 'user' ? target.id : target.author_id;
    requireValue(target_user_id && target_user_id !== me.id, '신고할 수 없는 대상입니다.');
    await db.insert('user_reports', { reporter_id: me.id, target_type, target_id, target_user_id, reason: field(body.reason, 500) });
    return {};
  }
  requireValue(['block','unblock'].includes(action));
  const target = await find(db, 'profiles', body.id);
  requireValue(target.id !== me.id, '자신을 차단할 수 없습니다.');
  const pair = { blocker_id: me.id, blocked_id: target.id };
  if (action === 'block') await db.insert('user_blocks', pair);
  else await db.remove('user_blocks', pair);
  return {};
});
export const handler = executeCommunity;
