import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checked } from './supabaseClient.js';
import { withPersistence } from './supabasePersistence.js';

export function openRouteShapeStore(deps, routeId) {
  const directory = deps.directory ?? join(tmpdir(), 'bundang-bus-route-shapes');
  const key = `v1-${routeId}.json`;
  const file = join(directory, key);

  return {
    async get(now) {
      try {
        if (deps.store) return await deps.store.get(routeId);
        return await withPersistence(deps, async client => {
          const row = await checked(client.from('gbis_route_shapes').select('coordinates,expires_at')
            .eq('route_id', routeId).gt('expires_at', new Date(now).toISOString()).maybeSingle());
          return row && { coordinates: row.coordinates, expiresAt: Date.parse(row.expires_at) };
        }, async () => {
          const entry = JSON.parse(await readFile(file, 'utf8'));
          return entry.expiresAt > now ? entry : null;
        });
      } catch {
        // An unavailable cache is a miss.
        return null;
      }
    },
    async set(entry) {
      try {
        if (deps.store) return await deps.store.set(routeId, entry);
        await withPersistence(deps, client => checked(client.from('gbis_route_shapes').upsert({
          route_id: routeId,
          coordinates: entry.coordinates,
          expires_at: new Date(entry.expiresAt).toISOString(),
        })), async () => {
          const temporaryFile = join(directory, `${key}.${randomUUID()}.tmp`);
          try {
            await mkdir(directory, { recursive: true });
            await writeFile(temporaryFile, JSON.stringify(entry));
            await rename(temporaryFile, file);
          } finally {
            await rm(temporaryFile, { force: true });
          }
        });
      } catch {
        // The live GBIS shape is still usable.
      }
    },
  };
}
