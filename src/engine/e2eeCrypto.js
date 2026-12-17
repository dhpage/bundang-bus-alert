// Keep Web Crypto objects on the device. Only encoded envelopes cross the API.
const rsa = { name: 'RSA-OAEP', hash: 'SHA-256' };
const aes = { name: 'AES-GCM', length: 256 };
const algorithm = 'PBKDF2-SHA256+A256GCM';
const utf8 = new TextEncoder();
const random = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
const subtle = () => globalThis.crypto.subtle;
const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function encode(bytes) {
  let s = '';
  const data = new Uint8Array(bytes);
  for (let i = 0; i < data.length; i += 8192) s += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(s);
}

export async function generateIdentity() {
  const pair = await subtle().generateKey({
    ...rsa, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]),
  }, true, ['encrypt', 'decrypt']);
  return { privateKey: pair.privateKey, publicKey: encode(await subtle().exportKey('spki', pair.publicKey)) };
}

async function pinKey(pin, salt) {
  if (!/^\d{6,128}$/.test(pin) || salt.length !== 16) throw new Error('복구 PIN은 숫자 6~128자리입니다.');
  const material = await subtle().importKey('raw', utf8.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 250000, salt },
    material, aes, false, ['encrypt', 'decrypt']);
}

export async function backupPrivateKey(privateKey, pin) {
  const salt = random(16);
  const iv = random(12);
  const key = await pinKey(pin, salt);
  const bytes = new Uint8Array(await subtle().exportKey('pkcs8', privateKey));
  try {
    const ciphertext = await subtle().encrypt({ name: aes.name, iv }, key, bytes);
    return { v: 1, alg: algorithm, salt: encode(salt), iv: encode(iv), ciphertext: encode(ciphertext) };
  } finally { bytes.fill(0); }
}

export async function restorePrivateKey(backup, pin, publicKey) {
  const { v, alg, salt, iv, ciphertext } = backup;
  if (v !== 1 || alg !== algorithm || decode(iv).length !== 12) throw new Error('지원하지 않는 키 백업입니다.');
  const key = await pinKey(pin, decode(salt));
  const bytes = new Uint8Array(await subtle().decrypt({ name: aes.name, iv: decode(iv) }, key, decode(ciphertext)));
  try {
    const identity = await subtle().importKey('pkcs8', bytes, rsa, false, ['decrypt']);
    if (publicKey) await verifyIdentity(identity, publicKey);
    return identity;
  } finally { bytes.fill(0); }
}

async function importPublic(spki) {
  const key = await subtle().importKey('spki', decode(spki), rsa, false, ['encrypt']);
  if (key.algorithm.modulusLength !== 2048) throw new Error('유효하지 않은 공개키입니다.');
  return key;
}

export async function verifyIdentity(privateKey, publicKey) {
  const nonce = random(32);
  const encrypted = await subtle().encrypt(rsa, await importPublic(publicKey), nonce);
  if (encode(await subtle().decrypt(rsa, privateKey, encrypted)) !== encode(nonce))
    throw new Error('이 기기의 키가 변경되었습니다.');
}

export const generateRoomKey = () => subtle().generateKey(aes, true, ['encrypt', 'decrypt']);
export async function wrapRoomKey(roomKey, publicKey) {
  const key = await importPublic(publicKey);
  return encode(await subtle().encrypt(rsa, key, await subtle().exportKey('raw', roomKey)));
}
export async function unwrapRoomKey(encrypted, privateKey) {
  const raw = await subtle().decrypt(rsa, privateKey, decode(encrypted));
  if (raw.byteLength !== 32) throw new Error('잘못된 방 키입니다.');
  return subtle().importKey('raw', raw, aes, true, ['encrypt', 'decrypt']);
}

function parameters(iv, version, roomId, senderId) {
  if (iv.length !== 12 || !Number.isSafeInteger(version) || version < 1 || !roomId || !senderId)
    throw new Error('메시지 인증 정보가 올바르지 않습니다.');
  return { name: aes.name, iv, additionalData: utf8.encode(JSON.stringify([roomId, senderId, version])) };
}
export async function encryptMessage(key, text, version, roomId, senderId) {
  const iv = random(12);
  const encrypted = await subtle().encrypt(parameters(iv, version, roomId, senderId), key, utf8.encode(text));
  return { ciphertext: encode(encrypted), iv: encode(iv), key_version: version };
}
export async function decryptMessage(key, row, roomId, senderId) {
  const params = parameters(decode(row.iv), row.key_version, roomId, senderId);
  return new TextDecoder().decode(await subtle().decrypt(params, key, decode(row.ciphertext)));
}
