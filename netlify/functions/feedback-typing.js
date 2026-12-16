import { withCors } from './_lib/cors.js';
import crypto from 'node:crypto';
import { getRoom, updateRoom, listRooms, formatRoomView, connectFeedbackLambda } from './_lib/feedbackStore.js';
import { getAdminPassword, verifyAdminPassword, createAdminToken, verifyAdminToken, extractBearerToken } from './_lib/adminAuth.js';
import { okEnvelope, errorEnvelope, validClientId, nextMessageTime, readTime, hasUnread, feedbackFailure, reject } from './feedback-room.js';

const parseBody = event => JSON.parse(event.body || '{}');
const denied = now => errorEnvelope('UNAUTHORIZED', '관리자 권한이 필요합니다.', true, now, 401);
const invalidId = now => errorEnvelope('INVALID_CLIENT_ID', '유효하지 않은 사용자 식별자입니다.', true, now, 400);
async function executeFeedbackTypingCore(event, deps = {}) {
  const now = Date.now();
  try {
    const method = (event.httpMethod || 'POST').toUpperCase();
    if (method === 'OPTIONS') return { statusCode: 204, headers: { 'Cache-Control': 'no-store' }, body: '' };
    if (method !== 'POST') return errorEnvelope('METHOD_NOT_ALLOWED', '지원하지 않는 메서드입니다.', true, now, 405);
    let body; try { body = parseBody(event); } catch { return errorEnvelope('INVALID_JSON', '잘못된 JSON 형식입니다.', true, now, 400); }
    const id = String(body.clientId || '').trim(), role = body.role || 'user';
    if (!validClientId(id)) return invalidId(now);
    if (!['user', 'admin'].includes(role)) return errorEnvelope('INVALID_ROLE', '지원하지 않는 역할입니다.', true, now, 400);
    if (role === 'admin' && !verifyAdminToken(extractBearerToken(event), getAdminPassword(deps))) return denied(now);
    const room = await updateRoom(id, current => {
      if (!current) return null;
      if (role === 'user' && current.blocked) reject('USER_BLOCKED', '부적절한 이용으로 피드백 기능이 제한되었습니다.', 403);
      current[role === 'admin' ? 'adminTypingUntil' : 'userTypingUntil'] = body.isTyping ? now + 5000 : 0;
      return current;
    }, deps);
    const view = formatRoomView(room, now);
    return okEnvelope({ clientId: id, isUserTyping: view.isUserTyping, isAdminTyping: view.isAdminTyping }, now);
  } catch (error) { return feedbackFailure(error, now); }
}
async function executeFeedbackAdminCore(event, deps = {}) {
  const now = Date.now();
  try {
    const method = (event.httpMethod || 'GET').toUpperCase();
    if (method === 'OPTIONS') return { statusCode: 204, headers: { 'Cache-Control': 'no-store' }, body: '' };
    const pass = getAdminPassword(deps);
    if (!pass) return errorEnvelope('ADMIN_PASSWORD_NOT_CONFIGURED', 'ADMIN_PASSWORD가 설정되지 않았습니다.', false, now, 503);
    let body = {};
    if (method === 'POST') {
      try { body = parseBody(event); } catch { return errorEnvelope('INVALID_JSON', '잘못된 JSON 형식입니다.', true, now, 400); }
      if (body.action === 'login') {
        if (!verifyAdminPassword(String(body.password || ''), pass)) return errorEnvelope('INVALID_PASSWORD', '비밀번호가 일치하지 않습니다.', true, now, 401);
        return okEnvelope({ token: createAdminToken(pass), expiresAt: now + 12 * 3600 * 1000 }, now);
      }
    }
    if (!verifyAdminToken(extractBearerToken(event), pass)) return denied(now);
    if (method === 'POST' && body.action === 'verify') return okEnvelope({ valid: true }, now);
    if (method === 'GET' && !event.queryStringParameters?.clientId) {
      const rooms = (await listRooms(deps)).map(room => {
        const { messages, ...summary } = formatRoomView(room, now);
        return summary;
      });
      return okEnvelope({ rooms }, now);
    }
    const id = String(method === 'GET' ? event.queryStringParameters?.clientId || '' : body.clientId || '').trim();
    if (!validClientId(id)) return invalidId(now);
    if (method === 'GET') {
      let room = await getRoom(id, deps);
      if (!room) return errorEnvelope('ROOM_NOT_FOUND', '대화방을 찾을 수 없습니다.', true, now, 404);
      if (event.queryStringParameters?.markRead !== 'false' && hasUnread(room, 'admin')) {
        room = await updateRoom(id, current => {
          if (!current) return null;
          if (!hasUnread(current, 'admin')) return null;
          current.adminLastReadAt = Math.max(current.adminLastReadAt || 0, readTime(current, now)); return current;
        }, deps) || await getRoom(id, deps);
      }
      return okEnvelope({ room: formatRoomView(room, now) }, now);
    }
    if (method === 'POST' && ['reply', 'block'].includes(body.action)) {
      const text = String(body.text || '').trim();
      if (body.action === 'reply' && (!text || text.length > 1000)) return errorEnvelope('INVALID_MESSAGE', '메시지 내용은 1자 이상 1000자 이하여야 합니다.', true, now, 400);
      if (body.action === 'block' && typeof body.blocked !== 'boolean') return errorEnvelope('INVALID_PARAMS', '차단 상태가 필요합니다.', true, now, 400);
      const messageId = crypto.randomUUID();
      const room = await updateRoom(id, current => {
        if (!current) reject('ROOM_NOT_FOUND', '대화방을 찾을 수 없습니다.', 404);
        if (body.action === 'reply') {
          const createdAt = nextMessageTime(current, now);
          current.messages.push({ id: messageId, role: 'admin', senderName: '관리자', text, createdAt });
          current.adminTypingUntil = 0; current.adminLastReadAt = createdAt; current.updatedAt = createdAt;
        } else {
          current.blocked = body.blocked; current.blockedAt = body.blocked ? now : null; current.updatedAt = Math.max(now, current.updatedAt || 0);
        }
        return current;
      }, deps);
      return okEnvelope({ room: formatRoomView(room, now) }, now);
    }
    return errorEnvelope('INVALID_ACTION', '지원하지 않는 요청입니다.', true, now, method === 'POST' ? 400 : 405);
  } catch (error) { return feedbackFailure(error, now); }
}
export const executeFeedbackAdmin = withCors(executeFeedbackAdminCore, 'GET, POST');

export const executeFeedbackTyping = withCors(executeFeedbackTypingCore, 'POST');

export const handler = async event => {
  try {
    if (event?.httpMethod?.toUpperCase() === 'OPTIONS') return executeFeedbackTyping(event);
    const store = connectFeedbackLambda(event);
    return executeFeedbackTyping(event, store ? { store } : {});
  } catch { return withCors(async () => feedbackFailure(null, Date.now()), 'POST')(event); }
};
