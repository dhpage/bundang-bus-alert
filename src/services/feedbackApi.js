/**
 * src/services/feedbackApi.js
 * 프론트엔드 피드백 및 관리자 API 클라이언트 (봉투 펼치기 및 에러 규격 준수)
 */

const ADMIN_TOKEN_STORAGE_KEY = 'bundang_bus_admin_token_v4';
const FEEDBACK_CLIENT_ID_KEY = 'bundang_bus_feedback_client_id_v4';
let temporaryClientId = null;
const validClientId = id => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id || '');

export function getOrCreateFeedbackClientId({ create = true } = {}) {
  let id = temporaryClientId;
  try {
    id = localStorage.getItem(FEEDBACK_CLIENT_ID_KEY) || id;
  } catch { /* Keep the in-memory identity for this page session. */ }
  if (validClientId(id)) return id;
  if (!create) return null;
  if (!globalThis.crypto?.getRandomValues) throw new Error('안전한 사용자 식별자를 만들 수 없습니다.');
  if (globalThis.crypto.randomUUID) id = globalThis.crypto.randomUUID();
  else {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(x => x.toString(16).padStart(2, '0')).join('');
    id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  temporaryClientId = id;
  try { localStorage.setItem(FEEDBACK_CLIENT_ID_KEY, id); } catch { /* session fallback */ }
  return id;
}

export function getStoredAdminToken() {
  try {
    return localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function setStoredAdminToken(token) {
  try {
    if (token) {
      localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function clearStoredAdminToken() {
  setStoredAdminToken(null);
}

export async function fetchFeedbackRoom({ clientId, markRead = true, signal } = {}) {
  const cid = clientId || getOrCreateFeedbackClientId();
  const url = `/.netlify/functions/feedback-room?clientId=${encodeURIComponent(cid)}&markRead=${markRead}`;
  const res = await fetch(url, { signal });
  const parsed = await res.json().catch(() => ({}));

  if (!res.ok || !parsed || parsed.ok !== true) {
    return {
      ok: false,
      status: res.status,
      code: parsed?.error?.code || 'FETCH_FAILED',
      message: parsed?.error?.message || '대화방을 불러오지 못했습니다.',
      blocked: res.status === 403 || parsed?.error?.code === 'USER_BLOCKED',
      unauthorized: res.status === 401,
    };
  }

  return {
    ok: true,
    ...(parsed.data || {}),
    fetchedAt: parsed.fetchedAt,
  };
}

export async function sendFeedbackMessage({ clientId, senderName = '', isAnonymous = false, text }) {
  const cid = clientId || getOrCreateFeedbackClientId();
  const res = await fetch('/.netlify/functions/feedback-room', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: cid, senderName, isAnonymous, text }),
  });
  const parsed = await res.json().catch(() => ({}));

  if (res.status === 403 || parsed?.error?.code === 'USER_BLOCKED' || !res.ok || parsed?.ok !== true) {
    return {
      ok: false,
      status: res.status,
      code: parsed?.error?.code || 'SEND_FAILED',
      message: parsed?.error?.message || '메시지를 전송하지 못했습니다.',
      blocked: res.status === 403 || parsed?.error?.code === 'USER_BLOCKED',
      unauthorized: res.status === 401,
    };
  }

  return {
    ok: true,
    ...(parsed.data || {}),
    fetchedAt: parsed.fetchedAt,
  };
}

export async function sendFeedbackTyping({ clientId, isTyping, role = 'user', adminToken = null }) {
  const cid = clientId || getOrCreateFeedbackClientId();
  const headers = { 'Content-Type': 'application/json' };
  const t = adminToken || (role === 'admin' ? getStoredAdminToken() : null);
  if (t) {
    headers['Authorization'] = `Bearer ${t}`;
  }
  try {
    const res = await fetch('/.netlify/functions/feedback-typing', {
      method: 'POST',
      headers,
      body: JSON.stringify({ clientId: cid, role, isTyping }),
    });
    const parsed = await res.json().catch(() => ({}));
    if (!res.ok || parsed?.ok !== true) return null;
    return parsed.data || null;
  } catch {
    return null;
  }
}

export async function adminLogin(password) {
  const res = await fetch('/.netlify/functions/feedback-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'login', password }),
  });
  const parsed = await res.json().catch(() => ({}));

  if (!res.ok || !parsed || parsed.ok !== true) {
    throw new Error(parsed?.error?.message || '관리자 로그인에 실패했습니다.');
  }

  const data = parsed.data || {};
  if (data.token) {
    setStoredAdminToken(data.token);
  }
  return {
    ok: true,
    ...data,
    fetchedAt: parsed.fetchedAt,
  };
}

export async function verifyAdminSession(token) {
  const t = token || getStoredAdminToken();
  if (!t) return false;
  try {
    const res = await fetch('/.netlify/functions/feedback-admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${t}`,
      },
      body: JSON.stringify({ action: 'verify' }),
    });
    const parsed = await res.json().catch(() => ({}));
    return Boolean(res.ok && parsed && parsed.ok === true && parsed.data?.valid);
  } catch {
    return false;
  }
}

export function adminLogout() {
  clearStoredAdminToken();
}

export async function fetchAdminRooms({ token, signal } = {}) {
  const t = token || getStoredAdminToken();
  const res = await fetch('/.netlify/functions/feedback-admin', {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${t}`,
    },
    signal,
  });
  const parsed = await res.json().catch(() => ({}));

  if (!res.ok || !parsed || parsed.ok !== true) {
    return {
      ok: false,
      status: res.status,
      code: parsed?.error?.code || 'FETCH_ROOMS_FAILED',
      message: parsed?.error?.message || '대화방 목록을 불러오지 못했습니다.',
      unauthorized: res.status === 401,
    };
  }

  return {
    ok: true,
    ...(parsed.data || {}),
    fetchedAt: parsed.fetchedAt,
  };
}

export async function fetchAdminRoomDetail({ token, clientId, markRead = true, signal } = {}) {
  const t = token || getStoredAdminToken();
  const url = `/.netlify/functions/feedback-admin?clientId=${encodeURIComponent(clientId)}&markRead=${markRead}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${t}`,
    },
    signal,
  });
  const parsed = await res.json().catch(() => ({}));

  if (!res.ok || !parsed || parsed.ok !== true) {
    return {
      ok: false,
      status: res.status,
      code: parsed?.error?.code || 'FETCH_ROOM_DETAIL_FAILED',
      message: parsed?.error?.message || '대화방 상세를 불러오지 못했습니다.',
      unauthorized: res.status === 401,
    };
  }

  return {
    ok: true,
    ...(parsed.data || {}),
    fetchedAt: parsed.fetchedAt,
  };
}

export async function sendAdminReply({ token, clientId, text }) {
  const t = token || getStoredAdminToken();
  const res = await fetch('/.netlify/functions/feedback-admin', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${t}`,
    },
    body: JSON.stringify({ action: 'reply', clientId, text }),
  });
  const parsed = await res.json().catch(() => ({}));

  if (!res.ok || !parsed || parsed.ok !== true) {
    throw new Error(parsed?.error?.message || '답장을 전송하지 못했습니다.');
  }

  return {
    ok: true,
    ...(parsed.data || {}),
    fetchedAt: parsed.fetchedAt,
  };
}

export async function setAdminRoomBlock({ token, clientId, blocked }) {
  const t = token || getStoredAdminToken();
  const res = await fetch('/.netlify/functions/feedback-admin', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${t}`,
    },
    body: JSON.stringify({ action: 'block', clientId, blocked }),
  });
  const parsed = await res.json().catch(() => ({}));

  if (!res.ok || !parsed || parsed.ok !== true) {
    throw new Error(parsed?.error?.message || '사용자 차단 상태를 변경하지 못했습니다.');
  }

  return {
    ok: true,
    ...(parsed.data || {}),
    fetchedAt: parsed.fetchedAt,
  };
}
