import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectBlobLambda, createBlobStore, readOptions } from './blobStore.js';

const storeName = 'bundang-bus-route-shapes';

function openBlobStore(event, deps) {
  if (deps.store) return deps.store;
  if (deps.directory) return null;
  try {
    return connectBlobLambda(event, storeName) ||
      (process.env.NETLIFY_BLOBS_CONTEXT || globalThis.netlifyBlobsContext ? createBlobStore(storeName) : null);
  } catch {
    return null;
  }
}

export function openRouteShapeStore(event, deps, routeId) {
  const store = openBlobStore(event, deps);
  const key = `v1-${routeId}.json`;
  const directory = deps.directory ?? join(tmpdir(), storeName);
  const file = join(directory, key);

  return {
    async get() {
      if (store) {
        try {
          return await store.get(key, { ...readOptions(store), type: 'json' });
        } catch {
          // The temporary-directory cache also serves local development.
        }
      }
      try {
        return JSON.parse(await readFile(file, 'utf8'));
      } catch {
        return null;
      }
    },
    async set(entry) {
      if (store) {
        try {
          await store.setJSON(key, entry);
          return;
        } catch {
          // Keep the local cache available during Blob storage failures.
        }
      }
      const temporaryFile = join(directory, `${key}.${randomUUID()}.tmp`);
      try {
        await mkdir(directory, { recursive: true });
        await writeFile(temporaryFile, JSON.stringify(entry));
        await rename(temporaryFile, file);
      } catch {
        // A valid live shape can still be used without persistent storage.
      } finally {
        await rm(temporaryFile, { force: true }).catch(() => {});
      }
    },
  };
}
