import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { connectBlobLambda, createBlobStore, readOptions } from './blobStore.js';
import { DEFAULT_NOTICES } from '../../../src/services/defaultNotices.js';

const name = 'bundang-bus-notices';
const key = 'notices-v1.json';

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
    const next = revise(old, change);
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
    const next = revise(old?.data ?? null, change);
    if (old && !change) return next;
    const condition = old ? { onlyIfMatch: old.etag } : { onlyIfNew: true };
    const result = await store.setJSON(key, next, condition);
    if (result?.modified === true) return next;
    if (result?.modified !== false) throw new Error('Unconfirmed notices write');
    await delay(Math.min(100, (attempt + 1) * 10));
  }
  throw new Error('Notices contention');
}
