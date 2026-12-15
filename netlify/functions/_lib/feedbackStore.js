import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { getStore, connectLambda } from '@netlify/blobs';

const dir = path.join(os.tmpdir(), 'bundang-bus-feedback-v4-rooms');
const legacyFile = path.join(os.tmpdir(), 'bundang-bus-feedback-v4.json');
const queues = new WeakMap();
const consistencyByStore = new WeakMap();
function createBlobStore() {
  const encoded = globalThis.netlifyBlobsContext || process.env.NETLIFY_BLOBS_CONTEXT;
  let context = {};
  try { context = JSON.parse(Buffer.from(encoded || '', 'base64').toString('utf8')); } catch { /* SDK reports invalid context */ }
  const strong = !context.edgeURL || Boolean(context.uncachedEdgeURL);
  const store = getStore({ name: 'bundang-bus-feedback', consistency: strong ? 'strong' : 'eventual' });
  consistencyByStore.set(store, strong);
  return store;
}
const readOptions = store => consistencyByStore.get(store) === false ? {} : { consistency: 'strong' };
const key = id => `rooms/${id}`;
const legacyKey = id => `room:${id}`;
const file = id => path.join(dir, `${id}.json`);
const parse = value => value == null ? null : typeof value === 'string' ? JSON.parse(value) : structuredClone(value);
export function connectFeedbackLambda(event) {
  if (!event?.blobs) return null;
  // connectLambda writes process-global context. Capture a configured store while
  // it is installed, then restore the previous context for the next invocation.
  const previous = process.env.NETLIFY_BLOBS_CONTEXT;
  try {
    connectLambda(event);
    return createBlobStore();
  } finally {
    if (previous === undefined) delete process.env.NETLIFY_BLOBS_CONTEXT;
    else process.env.NETLIFY_BLOBS_CONTEXT = previous;
  }
}
function backend(deps) {
  if (deps.store) return deps.store;
  return process.env.NETLIFY || process.env.NETLIFY_BLOBS_CONTEXT || globalThis.netlifyBlobsContext
    ? createBlobStore() : null;
}
export function createMemoryFeedbackStore() {
  const values = new Map();
  return {
    async get(k) { return values.get(k)?.data ?? null; },
    async getWithMetadata(k) { return values.get(k) ?? null; },
    async set(k, data, opts = {}) {
      const old = values.get(k);
      if ((opts.onlyIfNew && old) || (opts.onlyIfMatch && old?.etag !== opts.onlyIfMatch)) return { modified: false };
      const etag = crypto.randomUUID(); values.set(k, { data, etag }); return { modified: true, etag };
    },
    async list({ prefix = '' } = {}) { return { blobs: [...values.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })) }; },
    async delete(k) { values.delete(k); },
  };
}
async function readLocal(id) {
  try { return JSON.parse(await fs.readFile(file(id), 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return parse((await readLegacy())[legacyKey(id)]);
  }
}
async function readLegacy() {
  try { return JSON.parse(await fs.readFile(legacyFile, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}
async function withLock(id, fn) {
  await fs.mkdir(dir, { recursive: true });
  const lock = path.join(dir, `${id}.lock`);
  for (let i = 0; i < 400; i++) {
    try { await fs.mkdir(lock); break; }
    catch (error) {
      if (error.code !== 'EEXIST' || i === 399) throw error;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  try { return await fn(); } finally { await fs.rmdir(lock); }
}
export async function getRoom(id, deps = {}) {
  if (!id) return null;
  const store = backend(deps);
  if (!store) return readLocal(id);
  const current = await store.get(key(id), readOptions(store));
  return parse(current ?? await store.get(legacyKey(id), readOptions(store)));
}
// All writes are conditional on the latest room revision, including read receipts.
export async function updateRoom(id, updater, deps = {}) {
  const store = backend(deps);
  if (!store) return withLock(id, async () => {
    const next = await updater(await readLocal(id));
    if (next) {
      const tmp = path.join(dir, `${id}.${crypto.randomUUID()}.tmp`);
      try { await fs.writeFile(tmp, JSON.stringify(next), 'utf8'); await fs.rename(tmp, file(id)); }
      finally { await fs.rm(tmp, { force: true }); }
    }
    return next;
  });
  if (typeof store.getWithMetadata === 'function') {
    for (let i = 0; i < 50; i++) {
      const old = await store.getWithMetadata(key(id), readOptions(store));
      if (old && !old.etag) throw new Error('Feedback store did not provide an ETag');
      const legacy = old ? null : await store.get(legacyKey(id), readOptions(store));
      const next = await updater(parse(old?.data ?? legacy));
      if (!next) return null;
      const result = await store.set(key(id), JSON.stringify(next), old ? { onlyIfMatch: old.etag } : { onlyIfNew: true });
      if (result?.modified === true) return next;
      if (result?.modified !== false) throw new Error('Feedback store did not confirm write');
      await new Promise(resolve => setTimeout(resolve, Math.min(100, 5 * (i + 1))));
    }
    throw new Error('Feedback store contention');
  }
  const operation = (queues.get(store) || Promise.resolve()).catch(() => {}).then(async () => {
    const current = await store.get(key(id));
    const next = await updater(parse(current ?? await store.get(legacyKey(id))));
    if (next) await store.set(key(id), JSON.stringify(next));
    return next;
  });
  queues.set(store, operation);
  return operation;
}
export async function listRooms(deps = {}) {
  const store = backend(deps);
  let ids;
  if (store) {
    if (typeof store.list !== 'function') throw new Error('Feedback store cannot list rooms');
    const keys = [];
    // The local Blobs server on Windows does not enumerate prefix-filtered keys.
    const pages = store.list({ paginate: true });
    if (pages && typeof pages[Symbol.asyncIterator] === 'function') {
      for await (const page of pages) keys.push(...page.blobs.map(item => item.key));
    } else { const page = await pages; keys.push(...page.blobs.map(item => item.key)); }
    // The pre-existing v4 implementation recorded IDs in this index. It also
    // recovers legacy colon keys that a Windows-backed server cannot enumerate.
    const index = parse(await store.get('rooms:index', readOptions(store)));
    const roomIds = keys.filter(k => k.startsWith('rooms/') || k.startsWith('room:'))
      .map(k => k.startsWith('rooms/') ? k.slice(6) : k.slice(5));
    ids = [...new Set([...roomIds, ...(Array.isArray(index) ? index : [])])];
  } else {
    await fs.mkdir(dir, { recursive: true });
    const localIds = (await fs.readdir(dir)).filter(name => name.endsWith('.json')).map(name => name.slice(0, -5));
    const oldIds = Object.keys(await readLegacy()).filter(k => /^room:[0-9a-f-]+$/i.test(k)).map(k => k.slice(5));
    ids = [...new Set([...localIds, ...oldIds])];
  }
  const rooms = (await Promise.all(ids.map(id => getRoom(id, deps)))).filter(r => r && (r.initialized || r.messages?.length));
  return rooms.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
export function formatRoomView(room, now = Date.now()) {
  room ||= { clientId: '', initialized: false, messages: [] };
  const userLastReadAt = room.userLastReadAt || 0;
  const adminLastReadAt = room.adminLastReadAt || 0;
  let unreadForUser = 0, unreadForAdmin = 0;
  const messages = (room.messages || []).map(msg => {
    const unread = msg.role === 'user' ? msg.createdAt > adminLastReadAt : msg.createdAt > userLastReadAt;
    if (unread && msg.role === 'user') unreadForAdmin++;
    if (unread && msg.role === 'admin') unreadForUser++;
    return { ...msg, unreadByPeer: unread, unreadCount: unread ? 1 : 0 };
  });
  return {
    clientId: room.clientId, initialized: Boolean(room.initialized || messages.length),
    senderName: room.senderName || '익명', isAnonymous: room.isAnonymous ?? true,
    blocked: Boolean(room.blocked), blockedAt: room.blockedAt || null,
    createdAt: room.createdAt || now, updatedAt: room.updatedAt || now,
    userLastReadAt, adminLastReadAt,
    isUserTyping: now < (room.userTypingUntil || 0), isAdminTyping: now < (room.adminTypingUntil || 0),
    unreadForAdmin, unreadForUser, lastMessage: messages.at(-1) || null, messageCount: messages.length, messages,
  };
}
