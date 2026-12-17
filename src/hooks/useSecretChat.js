import { useEffect, useRef, useState } from 'react';
import {
  backupPrivateKey, decryptMessage, encryptMessage, generateIdentity, generateRoomKey,
  restorePrivateKey, unwrapRoomKey, verifyIdentity, wrapRoomKey,
} from '../engine/e2eeCrypto.js';
import { loadPrivateKey, savePrivateKey } from '../engine/e2eeKeyStore.js';
import { chat, watchChat } from '../services/chatApi.js';
import { community, currentSession } from '../services/communityApi.js';

export function useIdentity(id) {
  const [identity, setIdentity] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    async function init() {
      const remote = await chat('identity');
      let privateKey = remote.public_key && await loadPrivateKey(id);
      if (privateKey) {
        try { await verifyIdentity(privateKey, remote.public_key); }
        catch { privateKey = null; }
      }
      if (active) setIdentity({ ...remote, privateKey });
    }
    init().catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [id, attempt]);

  async function unlock(pin, reset) {
    let publicKey = identity.public_key;
    let privateKey;
    if (!publicKey || reset) {
      const pair = await generateIdentity();
      publicKey = pair.publicKey;
      privateKey = pair.privateKey;
      const backup = await backupPrivateKey(privateKey, pin);
      await chat('register', { previous_key: identity.public_key || null, public_key: publicKey, backup });
    } else {
      try { privateKey = await restorePrivateKey(identity.backup, pin, publicKey); }
      catch { throw new Error('복구 PIN을 확인해 주세요. 백업을 열 수 없습니다.'); }
    }
    if (currentSession()?.id !== id) return;
    await savePrivateKey(id, privateKey);
    setIdentity({ public_key: publicKey, privateKey: await loadPrivateKey(id) });
  }
  return { identity, unlock, error, retry: () => { setError(''); setAttempt(n => n + 1); } };
}

async function envelopes(key, users) {
  return Promise.all(users.map(async user => ({
    user_id: user.user_id || user.id,
    encrypted_room_key: await wrapRoomKey(key, user.public_key),
  })));
}

const empty = { messages: [], more: false, key: null };
const chronological = (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
async function openPage(page, cache, privateKey, blocked, roomId) {
  for (const row of page.keys) {
    if (cache.has(row.key_version)) continue;
    try { cache.set(row.key_version, await unwrapRoomKey(row.encrypted_room_key, privateKey)); }
    catch { cache.set(row.key_version, null); } // Earlier identity after a PIN reset.
  }
  return Promise.all(page.messages.map(async row => {
    if (blocked.includes(row.sender_id)) return { ...row, text: '차단한 사용자의 메시지입니다' };
    try {
      const text = await decryptMessage(cache.get(row.key_version), row, roomId, row.sender_id);
      return { ...row, text };
    } catch { return { ...row, text: '이 키로 열 수 없는 메시지입니다.' }; }
  }));
}

export function useSecretChat(me, identity) {
  const [rooms, setRooms] = useState([]);
  const [blocked, setBlocked] = useState([]);
  const [selected, setSelected] = useState(null);
  const [view, setView] = useState(empty);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(null);
  const room = rooms.find(r => r.id === selected);
  function select(id) {
    if (id === selected) return;
    active.current = null;
    setView(empty);
    setSelected(id);
    setError('');
  }

  useEffect(() => {
    const scope = { cache: new Map(), rows: new Map(), more: false };
    active.current = scope;
    const current = () => active.current === scope;
    async function sync(older = false) {
      if (!current()) return;
      if (scope.syncing) {
        scope.again = true;
        scope.older ||= older;
        return;
      }
      scope.syncing = true;
      try {
        const list = await chat('rooms');
        if (!current()) return;
        setRooms(list.rooms);
        setBlocked(list.blocked);
        const next = list.rooms.find(r => r.id === selected);
        if (!next) {
          if (selected) select(null);
          return;
        }
        const mask = JSON.stringify([...list.blocked].sort());
        if (mask !== scope.mask) {
          scope.mask = mask;
          scope.rows.clear();
          older = false;
          setView(empty);
        }
        const before = older ? [...scope.rows.values()].sort(chronological)[0]?.id : undefined;
        const page = await chat('messages', { room_id: selected, before });
        if (!current()) return;
        const opened = await openPage(page, scope.cache, identity.privateKey, list.blocked, selected);
        if (!current()) return;
        // A burst longer than one page must not leave an invisible gap.
        if (!older && page.more && !opened.some(row => scope.rows.has(row.id))) scope.rows.clear();
        if (older || !scope.rows.size) scope.more = page.more;
        for (const row of opened) scope.rows.set(row.id, row);
        setView({ messages: [...scope.rows.values()].sort(chronological), more: scope.more,
          key: scope.cache.get(next.current_key_version), version: next.current_key_version });
        if (next.unread && !document.hidden) await chat('read', { room_id: selected });
      } catch (e) {
        if (!current()) return;
        if (e.status === 403 || e.status === 401) {
          setRooms([]);
          select(null);
        }
        setError(e.message);
      } finally {
        scope.syncing = false;
        if (scope.again && current()) {
          scope.again = false;
          const more = scope.older;
          scope.older = false;
          void sync(more);
        }
      }
    }
    scope.sync = sync;
    void sync();
    const unsubscribe = watchChat(() => sync());
    return () => { active.current = null; unsubscribe(); };
  }, [selected, identity]);

  async function run(work) {
    if (busy) return false;
    setBusy(true);
    setError('');
    try { await work(); return true; }
    catch (e) { setError(e.message); return false; }
    finally {
      setBusy(false);
      void active.current?.sync();
    }
  }
  const version = room?.current_key_version;
  const key = view.version === version ? view.key : null;
  const action = (name, args) => chat(name, { room_id: selected, ...args });
  async function create(room_type, title, users) {
    const keys = await envelopes(await generateRoomKey(), [{ ...me, public_key: identity.public_key }, ...users]);
    const result = await chat('create', { room_type, title, keys });
    select(result.id);
  }
  async function rotate(name, user_id) {
    const next = version + 1;
    const remaining = room.members.filter(m => name === 'rekey' || m.user_id !== user_id);
    const fresh = await generateRoomKey();
    const keys = await envelopes(fresh, remaining);
    const { ciphertext, iv } = await encryptMessage(fresh, '보안 키가 갱신되었습니다', next, selected, me.id);
    await action(name, { key_version: next, keys, user_id, system: { ciphertext, iv } });
    if (name === 'leave') select(null);
  }
  return {
    room, rooms, select, blocked, error, busy, run, view, key, create, rotate, action,
    older: () => active.current?.sync(true),
    refresh: () => active.current?.sync(),
    send: async text => action('send', await encryptMessage(key, text, version, selected, me.id)),
    invite: async users => action('invite', { key_version: version, keys: await envelopes(key, users) }),
    block: id => community('POST', { action: blocked.includes(id) ? 'unblock' : 'block', id }),
  };
}
