import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { revisionStore, updateRevision, withPersistence } from './supabasePersistence.js';
import { DEFAULT_NOTICES } from '../../../src/services/defaultNotices.js';

const name = 'bundang-bus-notices';
const legacyKeys = ['notices-v410.json', 'notices-v49.json', 'notices-v1.json'];
const key = 'notices-v50.json';

// Import the latest local board once, including intentional empty boards.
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
      for (const legacyKey of legacyKeys) {
        try {
          seed = upgrade(JSON.parse(await readFile(join(directory, legacyKey), 'utf8')));
          break;
        } catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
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

export function noticesStore(deps, change) {
  const save = store => updateRevision(store, 'main', change, { seed: structuredClone(DEFAULT_NOTICES) });
  if (deps.store) return save(deps.store);
  return withPersistence(deps, client => save(revisionStore(client, 'notice_boards', 'id', 'notices')),
    () => local(deps.directory ?? join(tmpdir(), name), change));
}
