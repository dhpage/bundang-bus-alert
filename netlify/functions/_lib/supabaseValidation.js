export class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function requireValue(condition, message = '입력 내용을 확인하세요.', status = 400) {
  if (!condition) throw new RequestError(status, message);
}
export function field(value, max, min = 1) {
  requireValue(typeof value === 'string');
  const result = value.trim();
  requireValue(result.length >= min && result.length <= max && !result.includes('\0'));
  return result;
}
export function uuid(value) {
  requireValue(typeof value === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value));
  return value;
}
export function checkBan(profile) {
  requireValue(!profile.is_banned, '차단된 계정입니다. 사유: ' + (profile.banned_reason || '운영 정책 위반'), 403);
}
