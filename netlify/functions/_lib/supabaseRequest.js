import { extractBearerToken, getAdminPassword, verifyAdminToken } from './adminAuth.js';
import { withCors } from './cors.js';
import { createSupabaseStore } from './supabaseStore.js';
import { requireValue, RequestError } from './supabaseValidation.js';

export function endpoint(kind, execute) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' };
  const reply = (statusCode, payload) => ({ statusCode, headers, body: JSON.stringify(payload) });
  return withCors(async (event, deps = {}) => {
    try {
      const method = event.httpMethod;
      const token = extractBearerToken(event);
      if (kind === 'admin') requireValue(verifyAdminToken(token, getAdminPassword(deps)), '관리자 인증이 필요합니다.', 401);
      if (kind === 'community' && method === 'DELETE') throw new RequestError(403, '게시글과 댓글은 관리자만 삭제할 수 있습니다.');
      requireValue(['GET','POST','PATCH','DELETE'].includes(method), '지원하지 않는 요청입니다.', 405);
      requireValue(!event.isBase64Encoded && (event.body?.length || 0) < 40000);
      let body;
      try { body = method === 'GET' ? event.queryStringParameters || {} : JSON.parse(event.body || '{}'); }
      catch { throw new RequestError(400, '잘못된 요청입니다.'); }
      requireValue(body && typeof body === 'object' && !Array.isArray(body));
      const store = deps.communityStore || createSupabaseStore();
      const db = store.database(kind === 'admin' ? 'admin' : 'public', token);
      const user = async () => {
        requireValue(token, '로그인이 필요합니다.', 401);
        const identity = await store.verify(token);
        requireValue(identity?.id, '세션이 만료되었습니다.', 401);
        const profile = await store.profile(identity.id);
        requireValue(profile, '계정을 찾을 수 없습니다.', 401);
        return { ...identity, profile };
      };
      const data = await execute({ method, body, store, db, user, token });
      return reply(200, { ok: true, data });
    } catch (e) {
      if (e instanceof RequestError) return reply(e.status, { ok: false, error: { message: e.message } });
      if (e?.code === '23505' || e?.code === 'user_already_exists')
        return reply(409, { ok: false, error: { message: '이미 등록된 정보입니다.' } });
      if (e?.code === '42501') return reply(403, { ok: false, error: { message: '요청 권한이 없습니다.' } });
      if (e?.status === 429) return reply(429, { ok: false, error: { message: '잠시 후 다시 시도하세요.' } });
      return reply(503, { ok: false, error: { message: '서비스에 연결하지 못했습니다. 잠시 후 다시 시도하세요.' } });
    }
  }, 'GET, POST, PATCH, DELETE');
}
