import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { connectBlobLambda, createBlobStore, readOptions } from './blobStore.js';
import { DEFAULT_NOTICES } from '../../../src/services/defaultNotices.js';

const name = 'bundang-bus-notices';
const legacyKey = 'notices-v1.json';
const key = 'notices-v49.json';

// Import v1 once. Never re-add a release removed by an administrator.
function upgrade(legacy) {
  if (legacy == null) return null;
  if (!Array.isArray(legacy)) throw new Error('Invalid legacy notices');
  const latest = DEFAULT_NOTICES[0];
  return !legacy.length || legacy.some(n => n.id === latest.id) ? legacy : [structuredClone(latest), ...legacy];
}

function revise(previous, change) {
  // Missing key means first access. An intentionally emptied board stays empty.
  if (previous !== null && !Array.isArray(previous)) throw new Error('Invalid notices store');
  const items = previous ?? structuredClone(DEFAULT_NOTICES);
  return change ? change(items) : items;
}

async function local(directory, change) {
  await mkdir(directory, { recursive: true });
  const lock = join(directory, 'write.lock');
  for (let i = 0; ; i++) {
    try { await mkdir(lock); break; }
    catch (e) {
      if (e.code !== 'EEXIST' || i >= 200) throw e;
      await delay(20);
    }
  }
  const file = join(directory, key);
  const tmp = join(directory, randomUUID() + '.tmp');
  try {
    let old = null;
    try { old = JSON.parse(await readFile(file, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    let seed = old;
    if (!old) {
      try { seed = upgrade(JSON.parse(await readFile(join(directory, legacyKey), 'utf8'))); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    const next = revise(seed, change);
    if (!old || change) {
      await writeFile(tmp, JSON.stringify(next));
      await rename(tmp, file);
    }
    return next;
  } finally {
    await rm(tmp, { force: true }).finally(() => rmdir(lock));
  }
}

export async function noticesStore(event, deps, change) {
  if (deps.directory) return local(deps.directory, change);
  const store = deps.store || connectBlobLambda(event, name) ||
    (process.env.NETLIFY || process.env.NETLIFY_BLOBS_CONTEXT || globalThis.netlifyBlobsContext
      ? createBlobStore(name) : null);
  if (!store) return local(join(tmpdir(), name), change);
  for (let attempt = 0; attempt < 20; attempt++) {
    const old = await store.getWithMetadata(key, { ...readOptions(store), type: 'json' });
    if (old && (!old.etag || !Array.isArray(old.data))) throw new Error('Invalid notices revision');
    const seed = old ? old.data : upgrade((await store.getWithMetadata(legacyKey, { ...readOptions(store), type: 'json' }))?.data);
    const next = revise(seed, change);
    if (old && !change) return next;
    const condition = old ? { onlyIfMatch: old.etag } : { onlyIfNew: true };
    const result = await store.setJSON(key, next, condition);
    if (result?.modified === true) return next;
    if (result?.modified !== false) throw new Error('Unconfirmed notices write');
    await delay(Math.min(100, (attempt + 1) * 10));
  }
  throw new Error('Notices contention');
}
