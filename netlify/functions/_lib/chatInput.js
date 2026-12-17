import { createPublicKey } from 'node:crypto';
import { field, requireValue, uuid } from './supabaseValidation.js';

const id = value => uuid(value).toLowerCase();

function base64(value, min, max = min) {
  requireValue(typeof value === 'string' && value.length <= Math.ceil(max / 3) * 4);
  const bytes = Buffer.from(value, 'base64');
  requireValue(bytes.length >= min && bytes.length <= max && bytes.toString('base64') === value);
  return value;
}

function publicKey(value) {
  base64(value, 256, 512);
  let key;
  try { key = createPublicKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'spki' }); }
  catch { requireValue(false); }
  requireValue(key.asymmetricKeyType === 'rsa' && key.asymmetricKeyDetails.modulusLength === 2048 &&
    key.export({ format: 'der', type: 'spki' }).toString('base64') === value);
  return value;
}

function backup(value) {
  requireValue(value?.v === 1 && value.alg === 'PBKDF2-SHA256+A256GCM');
  return { v: value.v, alg: value.alg, salt: base64(value.salt, 16), iv: base64(value.iv, 12),
    ciphertext: base64(value.ciphertext, 16, 4096) };
}

function envelopes(value, min = 1) {
  requireValue(Array.isArray(value) && value.length >= min && value.length <= 50);
  const keys = value.map(key => ({ user_id: id(key?.user_id), encrypted_room_key: base64(key?.encrypted_room_key, 256) }));
  requireValue(new Set(keys.map(key => key.user_id)).size === keys.length);
  return keys;
}

function version(value) {
  requireValue(Number.isInteger(value) && value >= 1 && value <= 2147483647);
  return value;
}

function message(value) {
  return { ciphertext: base64(value?.ciphertext, 16, 12000), iv: base64(value?.iv, 12) };
}

export function chatInput(action, body, actor) {
  switch (action) {
    case 'identity':
    case 'rooms': return {};
    case 'register': return { public_key: publicKey(body.public_key), backup: backup(body.backup),
      previous_key: body.previous_key == null ? null : publicKey(body.previous_key) };
    case 'search': return { q: field(body.q ?? '', 20, 0) };
    case 'create': {
      const { room_type } = body;
      requireValue(room_type === 'dm' || room_type === 'group');
      const keys = envelopes(body.keys, room_type === 'dm' ? 2 : 1);
      requireValue(keys.some(key => key.user_id === actor) && (room_type !== 'dm' || keys.length === 2));
      return { room_type, title: room_type === 'dm' ? null : field(body.title, 100), keys };
    }
  }
  const room_id = id(body.room_id);
  switch (action) {
    case 'messages': return { room_id, before: body.before == null ? null : id(body.before) };
    case 'send': return { room_id, ...message(body), key_version: version(body.key_version) };
    case 'read': return { room_id };
    case 'invite': return { room_id, keys: envelopes(body.keys), key_version: version(body.key_version) };
    case 'role': {
      requireValue(['owner', 'vice_owner', 'member'].includes(body.role));
      return { room_id, user_id: id(body.user_id), role: body.role };
    }
    case 'rename': return { room_id, title: field(body.title, 100) };
    case 'rekey': return { room_id, key_version: version(body.key_version), keys: envelopes(body.keys),
      system: message(body.system) };
    case 'kick':
    case 'leave': {
      const user_id = action === 'leave' && body.user_id == null ? actor : id(body.user_id);
      requireValue(action === 'leave' ? user_id === actor : user_id !== actor);
      const keys = envelopes(body.keys, 0);
      return { room_id, user_id, key_version: version(body.key_version), keys,
        system: keys.length ? message(body.system) : null };
    }
    case 'report': return { room_id, user_id: id(body.user_id), reason: field(body.reason, 500) };
    default: requireValue(false, '지원하지 않는 요청입니다.');
  }
}
