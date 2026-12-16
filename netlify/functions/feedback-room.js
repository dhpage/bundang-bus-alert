import { withCors } from './_lib/cors.js';
import crypto from 'node:crypto';
import { getRoom, updateRoom, formatRoomView, connectFeedbackLambda } from './_lib/feedbackStore.js';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
export function okEnvelope(data, fetchedAt = Date.now()) {
  return { statusCode: 200, headers, body: JSON.stringify({ ok: true, data, fetchedAt }) };
}
export function errorEnvelope(code, message, isOperational = true, fetchedAt = Date.now(), statusCode = 400) {
  return { statusCode, headers, body: JSON.stringify({ ok: false, error: { code, message, isOperational }, fetchedAt }) };
}
export const validClientId = id => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
export function nextMessageTime(room, now) {
  return Math.max(now, (room.messages?.at(-1)?.createdAt || 0) + 1, (room.userLastReadAt || 0) + 1, (room.adminLastReadAt || 0) + 1);
}
export const readTime = (room, now) => Math.max(now, room.messages?.at(-1)?.createdAt || 0);
export function feedbackFailure(error, now) {
  if (error?.feedbackRejection === true) return errorEnvelope(error.code, error.message, true, now, error.statusCode);
  return errorEnvelope('STORAGE_ERROR', '피드백 저장소에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.', true, now, 503);
}
export function reject(code, message, statusCode) { throw Object.assign(new Error(message), { code, statusCode, feedbackRejection: true }); }
export const hasUnread = (room, role) => (room.messages || []).some(message =>
  message.role !== role && message.createdAt > (room[role === 'user' ? 'userLastReadAt' : 'adminLastReadAt'] || 0));
async function executeFeedbackRoomCore(event, deps = {}) {
  const now = Date.now();
  try {
    const method = (event.httpMethod || 'GET').toUpperCase();
    if (method === 'OPTIONS') return { statusCode: 204, headers, body: '' };
    const query = event.queryStringParameters || {};
    let body = {};
    if (method === 'POST') {
      try { body = JSON.parse(event.body || '{}'); } catch { return errorEnvelope('INVALID_JSON', '잘못된 JSON 형식입니다.', true, now, 400); }
    }
    let id = String((method === 'POST' ? body.clientId : query.clientId) || '').trim();
    if (!id) id = crypto.randomUUID();
    if (!validClientId(id)) return errorEnvelope('INVALID_CLIENT_ID', '유효하지 않은 사용자 식별자입니다.', true, now, 400);
    if (method === 'GET') {
      let room = await getRoom(id, deps);
      if (room && query.markRead !== 'false' && hasUnread(room, 'user')) {
        room = await updateRoom(id, current => {
          if (!current) return null;
          if (!hasUnread(current, 'user')) return null;
          current.userLastReadAt = Math.max(current.userLastReadAt || 0, readTime(current, now));
          return current;
        }, deps) || await getRoom(id, deps);
      }
      return okEnvelope({ room: formatRoomView(room || { clientId: id, messages: [] }, now) }, now);
    }
    if (method === 'POST') {
      const text = String(body.text || '').trim();
      if (!text || text.length > 1000) return errorEnvelope('INVALID_MESSAGE', '메시지 내용은 1자 이상 1000자 이하여야 합니다.', true, now, 400);
      const msgId = crypto.randomUUID();
      const room = await updateRoom(id, current => {
        if (current?.blocked) reject('USER_BLOCKED', '부적절한 이용으로 피드백 기능이 제한되었습니다.', 403);
        if (!current?.initialized) {
          const name = String(body.senderName || '').trim();
          if (!body.isAnonymous && (!name || name.length > 50)) reject('INVALID_NAME', '이름을 1자 이상 50자 이하로 입력하거나 익명을 선택해 주세요.', 400);
          current = { ...current, clientId: id, initialized: true, senderName: body.isAnonymous ? '익명' : name, isAnonymous: Boolean(body.isAnonymous), blocked: false, createdAt: now, userLastReadAt: 0, adminLastReadAt: 0, messages: [] };
        }
        const createdAt = nextMessageTime(current, now);
        current.messages.push({ id: msgId, role: 'user', senderName: current.senderName, text, createdAt });
        current.userTypingUntil = 0; current.userLastReadAt = createdAt; current.updatedAt = createdAt;
        return current;
      }, deps);
      return okEnvelope({ room: formatRoomView(room, now) }, now);
    }
    return errorEnvelope('METHOD_NOT_ALLOWED', '지원하지 않는 메서드입니다.', true, now, 405);
  } catch (error) { return feedbackFailure(error, now); }
}
export const executeFeedbackRoom = withCors(executeFeedbackRoomCore, 'GET, POST');

export const handler = async event => {
  try {
    if (event?.httpMethod?.toUpperCase() === 'OPTIONS') return executeFeedbackRoom(event);
    const store = connectFeedbackLambda(event);
    return executeFeedbackRoom(event, store ? { store } : {});
  } catch { return withCors(async () => feedbackFailure(null, Date.now()), 'GET, POST')(event); }
};
