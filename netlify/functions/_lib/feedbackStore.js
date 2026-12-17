import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { revisionStore, updateRevision, withPersistence } from './supabasePersistence.js';

const directory = path.join(os.tmpdir(), 'bundang-bus-feedback-v4-rooms');
const legacyKey = id => `room:${id}`;
const file = (dir, id) => path.join(dir, `${id}.json`);
const database = client => revisionStore(client, 'feedback_rooms', 'client_id', 'room');

export function createMemoryFeedbackStore() {
  const values = new Map();
  return {
    async get(id) { return structuredClone(values.get(id) ?? null); },
    async set(id, data, revision) {
      if (values.get(id)?.revision !== revision) return false;
      values.set(id, { data: structuredClone(data), revision: crypto.randomUUID() });
      return true;
    },
    async list() { return [...values.values()].map(row => structuredClone(row.data)); },
  };
}
async function readLocal(dir, id) {
  try { return JSON.parse(await fs.readFile(file(dir, id), 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const value = (await readLegacy(dir))[legacyKey(id)];
    return typeof value === 'string' ? JSON.parse(value) : value ?? null;
  }
}
async function readLegacy(dir) {
  const legacyFile = path.join(path.dirname(dir), 'bundang-bus-feedback-v4.json');
  try { return JSON.parse(await fs.readFile(legacyFile, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}
async function withLock(dir, id, fn) {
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
function withRooms(deps, remote, local) {
  if (deps.store) return remote(deps.store);
  return withPersistence(deps, client => remote(database(client)), () => local(deps.directory ?? directory));
}

export async function getRoom(id, deps = {}) {
  if (!id) return null;
  return withRooms(deps, async store => (await store.get(id))?.data ?? null, dir => readLocal(dir, id));
}

export function updateRoom(id, updater, deps = {}) {
  return withRooms(deps, store => updateRevision(store, id, updater), dir => withLock(dir, id, async () => {
    const next = await updater(await readLocal(dir, id));
    if (next) {
      const tmp = path.join(dir, `${id}.${crypto.randomUUID()}.tmp`);
      try { await fs.writeFile(tmp, JSON.stringify(next), 'utf8'); await fs.rename(tmp, file(dir, id)); }
      finally { await fs.rm(tmp, { force: true }); }
    }
    return next;
  }));
}

export async function listRooms(deps = {}) {
  const rooms = await withRooms(deps, store => store.list(), async dir => {
    await fs.mkdir(dir, { recursive: true });
    const localIds = (await fs.readdir(dir)).filter(name => name.endsWith('.json')).map(name => name.slice(0, -5));
    const oldIds = Object.keys(await readLegacy(dir)).filter(k => /^room:[0-9a-f-]+$/i.test(k)).map(k => k.slice(5));
    const ids = [...new Set([...localIds, ...oldIds])];
    return Promise.all(ids.map(id => readLocal(dir, id)));
  });
  return rooms.filter(r => r && (r.initialized || r.messages?.length))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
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
