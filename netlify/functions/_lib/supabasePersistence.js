import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { checked, createServerClient, serviceKey } from './supabaseClient.js';

function isHosted(env) {
  if (env.VERCEL_ENV === 'development' || env.NETLIFY_DEV === 'true') return false;
  return Boolean(env.VERCEL === '1' || ['preview', 'production'].includes(env.VERCEL_ENV) ||
    env.NETLIFY === 'true' || env.AWS_LAMBDA_FUNCTION_NAME || env.NODE_ENV === 'production');
}

export async function withPersistence(deps, remote, local) {
  const env = deps.env ?? process.env;
  const hosted = isHosted(env);
  const { SUPABASE_URL: url } = env;
  const secret = serviceKey(env);
  if (!deps.supabase && (!url || !secret)) {
    if (hosted) throw new Error('Supabase persistence is not configured');
    return local();
  }
  try {
    return await remote(deps.supabase ?? createServerClient(url, secret));
  } catch (error) {
    const missingTable = ['42P01', 'PGRST205'].includes(error?.code);
    const disconnected = error?.code === '' && /^TypeError: (fetch failed|failed to fetch)$/i.test(error.message);
    if (!hosted && (missingTable || disconnected)) return local();
    throw error;
  }
}

export function revisionStore(client, table, idColumn, dataColumn) {
  return {
    async get(id) {
      const row = await checked(client.from(table).select(`${dataColumn},revision`).eq(idColumn, id).maybeSingle());
      return row && { data: row[dataColumn], revision: row.revision };
    },
    async set(id, data, revision) {
      const values = { [dataColumn]: data, revision: randomUUID() };
      if (revision) {
        const updated = await checked(client.from(table).update(values).eq(idColumn, id).eq('revision', revision)
          .select(idColumn).maybeSingle());
        return Boolean(updated);
      }
      const inserted = await checked(client.from(table).upsert({ [idColumn]: id, ...values }, {
        onConflict: idColumn, ignoreDuplicates: true,
      }).select(idColumn).maybeSingle());
      return Boolean(inserted);
    },
    async list() {
      const rows = [];
      let lastId;
      for (;;) {
        let query = client.from(table).select(`${idColumn},${dataColumn}`).order(idColumn).limit(200);
        if (lastId !== undefined) query = query.gt(idColumn, lastId);
        const page = await checked(query);
        if (!page.length) return rows;
        rows.push(...page.map(row => row[dataColumn]));
        lastId = page.at(-1)[idColumn];
      }
    },
  };
}

// A fresh read after a lost revision race makes simultaneous writes composable.
export async function updateRevision(store, id, change, { seed = null, attempts = 50 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const old = await store.get(id);
    const next = change ? await change(old ? old.data : seed) : (old ? old.data : seed);
    if (!next || (old && !change)) return next;
    if (await store.set(id, next, old?.revision)) return next;
    await delay(Math.min(100, 5 * (attempt + 1)));
  }
  throw new Error('Supabase persistence contention');
}
