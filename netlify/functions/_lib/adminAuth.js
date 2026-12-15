/**
 * adminAuth.js
 * 관리자 비밀번호 검증 및 HMAC-SHA256 토큰 발급/검증
 */

import crypto from 'crypto';

export function getAdminPassword(deps = {}) {
  if (deps.adminPassword !== undefined) return deps.adminPassword;
  return process.env.ADMIN_PASSWORD || '';
}

/**
 * SHA-256 해시 및 timingSafeEqual 비교
 */
export function verifyAdminPassword(inputPassword, configuredPassword) {
  const rawInput = String(inputPassword || '');
  const rawConfig = String(configuredPassword || '');
  if (!rawInput || !rawConfig) return false;

  let expectedHash;
  if (rawConfig.startsWith('sha256:')) {
    expectedHash = Buffer.from(rawConfig.slice(7), 'hex');
  } else {
    expectedHash = crypto.createHash('sha256').update(rawConfig).digest();
  }

  const inputHash = crypto.createHash('sha256').update(rawInput).digest();
  if (expectedHash.length !== inputHash.length) return false;
  return crypto.timingSafeEqual(expectedHash, inputHash);
}

/**
 * HMAC-SHA256 세션 토큰 발급 (12시간 유효)
 */
export function createAdminToken(adminPassword, ttlMs = 12 * 3600 * 1000) {
  const secret = String(adminPassword || '');
  const iat = Date.now();
  const exp = iat + ttlMs;
  const payload = JSON.stringify({ role: 'admin', iat, exp });
  const encodedPayload = Buffer.from(payload).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');
  return `${encodedPayload}.${sig}`;
}

/**
 * 토큰 검증
 */
export function verifyAdminToken(token, adminPassword) {
  const rawToken = String(token || '');
  const secret = String(adminPassword || '');
  if (!rawToken || !secret) return false;

  const parts = rawToken.split('.');
  if (parts.length !== 2) return false;
  const [encodedPayload, sig] = parts;

  try {
    const expectedSig = crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');
    if (sig.length !== expectedSig.length) return false;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      return false;
    }

    const payloadJson = Buffer.from(encodedPayload, 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson);
    if (!payload || payload.role !== 'admin') return false;
    if (typeof payload.exp !== 'number' || Date.now() > payload.exp) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 헤더에서 Bearer 토큰 추출
 */
export function extractBearerToken(eventOrHeaders) {
  const headers = eventOrHeaders?.headers || eventOrHeaders || {};
  const authHeader = headers.authorization || headers.Authorization || '';
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}
