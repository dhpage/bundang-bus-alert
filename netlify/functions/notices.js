import { randomUUID } from 'node:crypto';
import { withCors } from './_lib/cors.js';
import { extractBearerToken, getAdminPassword, verifyAdminToken } from './_lib/adminAuth.js';
import { noticesStore } from './_lib/noticesStore.js';
import { okEnvelope, errorEnvelope } from './feedback-room.js';

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const fail = (status, code, message) => errorEnvelope(code, message, true, Date.now(), status);
class InvalidNotice extends Error {}

function fields(input) {
  const item = {};
  for (const [key, limit] of Object.entries({ tag: 40, title: 120, content: 5000 })) {
    if (typeof input[key] !== 'string' || !input[key].trim() || input[key].trim().length > limit) {
      throw new InvalidNotice();
    }
    item[key] = input[key].trim();
  }
  if (typeof input.pinned !== 'boolean') throw new InvalidNotice();
  return { ...item, pinned: input.pinned };
}

async function notices(event, deps = {}) {
  const method = (event.httpMethod || 'GET').toUpperCase();
  if (!methods.includes(method)) return fail(405, 'METHOD_NOT_ALLOWED', '지원하지 않는 요청입니다.');
  let change;
  if (method !== 'GET') {
    if (!verifyAdminToken(extractBearerToken(event), getAdminPassword(deps))) {
      return fail(401, 'UNAUTHORIZED', '관리자 로그인이 필요합니다.');
    }
    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { body = null; }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'INVALID_JSON', '입력 형식을 확인해 주세요.');
    const id = method === 'POST' ? randomUUID() : body.id || event.queryStringParameters?.id;
    if (typeof id !== 'string' || !id) return fail(400, 'INVALID_ID', '공지 ID가 필요합니다.');
    const now = Date.now();
    change = items => {
      const old = items.find(item => item.id === id);
      if (method !== 'POST' && !old) throw new InvalidNotice('missing');
      if (method === 'DELETE') return items.filter(item => item.id !== id);
      const values = fields({ pinned: false, ...(method === 'PATCH' ? old : {}), ...body });
      const item = { id, ...values, createdAt: old ? old.createdAt : now, updatedAt: now };
      return old ? items.map(n => n.id === id ? item : n) : [item, ...items];
    };
  }
  try {
    const items = await noticesStore(event, deps, change);
    items.sort((a, b) => Number(b.pinned) - Number(a.pinned));
    return okEnvelope({ notices: items });
  } catch (e) {
    if (e instanceof InvalidNotice) return e.message === 'missing'
      ? fail(404, 'NOT_FOUND', '이미 삭제된 공지입니다.')
      : fail(400, 'INVALID_NOTICE', '버전/태그, 제목, 내용과 고정 여부를 확인해 주세요.');
    return fail(503, 'STORE_UNAVAILABLE', '공지사항 저장소에 연결하지 못했습니다.');
  }
}

export const executeNotices = withCors(notices, methods.join(', '));
export const handler = event => executeNotices(event);
