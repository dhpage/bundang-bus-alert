import { randomUUID } from 'node:crypto';
import { requireValue } from './supabaseValidation.js';

const denied = condition => requireValue(condition, '채팅방에 대한 권한이 없습니다.', 403);
const conflict = condition => requireValue(condition, '채팅방 또는 암호화 키가 갱신되었습니다. 다시 시도하세요.', 409);
const newest = (a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);
const elevated = member => member.role === 'owner' || member.role === 'vice_owner';

async function rows(db, table) {
  const result = [];
  for (let offset = 0; ; offset += 200) {
    const page = await db.list(table, {}, offset);
    result.push(...page);
    if (page.length < 200) return result;
  }
}

function identity(profile) {
  return { public_key: profile.public_key ?? null,
    backup: profile.encrypted_key_backup ? JSON.parse(profile.encrypted_key_backup) : null };
}

function blockCheck(blocks, existing, added) {
  const ids = new Set([...existing, ...added]);
  const incoming = new Set(added);
  denied(!blocks.some(block => ids.has(block.blocker_id) && ids.has(block.blocked_id) &&
    (incoming.has(block.blocker_id) || incoming.has(block.blocked_id))));
}

export function createMemoryChatStore() {
  const rooms = new Map();
  let queue = Promise.resolve();
  let lastTime = 0;
  function now() {
    lastTime = Math.max(Date.now(), lastTime + 1);
    return new Date(lastTime).toISOString();
  }
  function addKeys(room, keys, actor, version, date) {
    room.keys.push(...keys.map(key => ({ ...key, room_id: room.row.id, key_version: version,
      wrapped_by: actor, created_at: date })));
  }
  function addMembers(room, keys, actor, date) {
    for (const { user_id } of keys) room.members.set(user_id, {
      room_id: room.row.id, user_id, role: user_id === actor ? 'owner' : 'member', joined_at: date, last_read_at: date,
    });
  }
  function addMessage(room, { ciphertext, iv }, actor, type, date) {
    const row = { id: randomUUID(), room_id: room.row.id, sender_id: actor, key_version: room.row.current_key_version,
      ciphertext, iv, message_type: type, created_at: date };
    room.messages.push(row);
    room.row.updated_at = date;
    return row;
  }
  function promoteSuccessor(room) {
    const members = [...room.members.values()];
    const successor = members.find(member => member.role === 'vice_owner') ?? members[0];
    successor.role = 'owner';
  }
  async function execute({ action, body, me, store }) {
    const db = store.database('admin');
    const actor = me.id;
    const profile = await store.profile(actor);
    denied(profile && !profile.is_banned);
    if (action === 'identity') return identity(profile);
    if (action === 'register') {
      conflict((profile.public_key ?? null) === body.previous_key);
      return identity(await db.update('profiles', actor, { public_key: body.public_key, encrypted_key_backup: JSON.stringify(body.backup) }));
    }

    const profiles = new Map((await rows(db, 'profiles')).map(p => [p.id, p]));
    // Match the database's account deletion behavior on the local adapter.
    for (const room of rooms.values()) {
      if (room.row.created_by && !profiles.has(room.row.created_by)) room.row.created_by = null;
      for (const userId of room.members.keys()) {
        if (profiles.has(userId)) continue;
        room.members.delete(userId);
        room.row.dm_pair_key = null;
        room.row.current_key_version++;
        room.row.updated_at = now();
      }
      if (!room.members.size) rooms.delete(room.row.id);
      else {
        room.keys = room.keys.filter(key => profiles.has(key.user_id));
        if (![...room.members.values()].some(member => member.role === 'owner')) promoteSuccessor(room);
        for (const key of room.keys) if (key.wrapped_by && !profiles.has(key.wrapped_by)) key.wrapped_by = null;
        for (const message of room.messages) if (message.sender_id && !profiles.has(message.sender_id)) message.sender_id = null;
      }
    }
    const blocks = ['search', 'rooms', 'create', 'send', 'invite'].includes(action) ? await rows(db, 'user_blocks') : [];
    const blocked = new Set(blocks.flatMap(row => row.blocker_id === actor ? [row.blocked_id]
      : row.blocked_id === actor ? [row.blocker_id] : []));
    const requireRecipients = ids => requireValue(ids.every(id => {
      const candidate = profiles.get(id);
      return candidate && !candidate.is_banned && candidate.public_key;
    }), '암호화 채팅에 참여할 수 없는 사용자가 있습니다.', 409);

    if (action === 'search') {
      const q = body.q.toLowerCase();
      return { users: q ? [...profiles.values()].filter(p => p.id !== actor && !p.is_banned && p.public_key &&
        !blocked.has(p.id) && p.nickname.toLowerCase().includes(q))
        .sort((a, b) => a.nickname.localeCompare(b.nickname)).slice(0, 20)
        .map(({ id, nickname, public_key }) => ({ id, nickname, public_key })) : [] };
    }
    if (action === 'rooms') {
      return { rooms: [...rooms.values()].filter(room => room.members.has(actor))
        .sort((a, b) => b.row.updated_at.localeCompare(a.row.updated_at) || b.row.id.localeCompare(a.row.id))
        .map(room => {
          const member = room.members.get(actor);
          return { ...room.row,
            unread: room.messages.filter(msg => msg.sender_id !== actor && msg.created_at > member.last_read_at).length,
            members: [...room.members.values()].map(({ user_id, role }) => {
              const { nickname, public_key } = profiles.get(user_id);
              return { user_id, role, nickname, public_key };
            }),
          };
        }), blocked: blocks.filter(block => block.blocker_id === actor).map(block => block.blocked_id).sort() };
    }
    if (action === 'create') {
      const ids = body.keys.map(key => key.user_id);
      requireRecipients(ids);
      blockCheck(blocks, [], ids);
      const dm_pair_key = body.room_type === 'dm' ? ids.slice().sort().join(':') : null;
      if (dm_pair_key) {
        const existing = [...rooms.values()].find(room => room.row.dm_pair_key === dm_pair_key);
        if (existing) return { id: existing.row.id };
      }
      const id = randomUUID();
      const date = now();
      const room = { row: { id, room_type: body.room_type, dm_pair_key, title: body.title, created_by: actor,
        current_key_version: 1, created_at: date, updated_at: date }, members: new Map(), keys: [], messages: [] };
      addMembers(room, body.keys, actor, date);
      addKeys(room, body.keys, actor, 1, date);
      rooms.set(id, room);
      return { id };
    }
    const room = rooms.get(body.room_id);
    const member = room?.members.get(actor);
    denied(member);
    const isGroup = room.row.room_type === 'group';
    const currentVersion = room.row.current_key_version;
    const target = room.members.get(body.user_id);

    if (action === 'messages') {
      const cursor = body.before ? room.messages.find(message => message.id === body.before) : null;
      requireValue(!body.before || cursor, '메시지를 찾을 수 없습니다.', 404);
      const page = room.messages.filter(message => !cursor || newest(message, cursor) > 0).sort(newest).slice(0, 51);
      return { messages: page.slice(0, 50), keys: room.keys.filter(key => key.user_id === actor), more: page.length > 50 };
    }
    if (action === 'send') {
      conflict(body.key_version === currentVersion && room.keys.some(key => key.user_id === actor && key.key_version === currentVersion));
      if (!isGroup) {
        const ids = [...room.members.keys()];
        denied(room.row.dm_pair_key && ids.length === 2 && ids.every(id => !profiles.get(id)?.is_banned));
        blockCheck(blocks, [], ids);
      }
      return addMessage(room, body, actor, 'text', now());
    }
    if (action === 'read') {
      member.last_read_at = now();
      return {};
    }
    if (action === 'invite') {
      denied(isGroup && elevated(member));
      conflict(body.key_version === currentVersion);
      const ids = body.keys.map(key => key.user_id);
      conflict(room.members.size + ids.length <= 50 && ids.every(id => !room.members.has(id)));
      requireRecipients(ids);
      blockCheck(blocks, room.members.keys(), ids);
      const date = now();
      addMembers(room, body.keys, actor, date);
      addKeys(room, body.keys, actor, currentVersion, date);
      room.row.updated_at = date;
      return {};
    }
    if (action === 'role') {
      denied(isGroup && member.role === 'owner' && target && target !== member);
      if (body.role === 'owner') member.role = 'member';
      target.role = body.role;
      room.row.updated_at = now();
      return {};
    }
    if (action === 'rename') {
      denied(isGroup && member.role === 'owner');
      room.row.title = body.title;
      room.row.updated_at = now();
      return {};
    }
    if (action === 'report') {
      denied(target && target !== member);
      await db.insert('user_reports', { reporter_id: actor, target_type: 'user', target_id: target.user_id,
        target_user_id: target.user_id, chat_room_id: room.row.id, reason: body.reason });
      return {};
    }

    const removing = action !== 'rekey';
    if (action === 'kick') denied(isGroup && target && target !== member &&
      (member.role === 'owner' || (member.role === 'vice_owner' && target.role === 'member')));
    if (action === 'leave') denied(target === member);
    conflict(body.key_version === currentVersion + 1);
    const recipients = [...room.members.keys()].filter(id => !removing || id !== target.user_id);
    const provided = new Set(body.keys.map(key => key.user_id));
    conflict(recipients.length === provided.size && recipients.every(id => provided.has(id)));
    if (!recipients.length) {
      rooms.delete(room.row.id);
      return {};
    }
    if (removing) {
      room.members.delete(target.user_id);
      room.keys = room.keys.filter(key => key.user_id !== target.user_id);
      if (target.role === 'owner') promoteSuccessor(room);
      if (!isGroup) room.row.dm_pair_key = null;
    }
    const date = now();
    room.row.current_key_version = body.key_version;
    addKeys(room, body.keys, actor, body.key_version, date);
    addMessage(room, body.system, actor, 'system', date);
    return {};
  }

  return {
    execute(request) {
      const result = queue.then(() => execute(request));
      queue = result.catch(() => {});
      return result.then(value => structuredClone(value));
    },
  };
}
