import { createClient } from '@supabase/supabase-js';

export function createServerClient(url, apiKey, token, fetchImpl = globalThis.fetch) {
  return createClient(url, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      ...(token && { headers: { Authorization: 'Bearer ' + token } }),
      async fetch(input, init) {
        const headers = new Headers(init?.headers);
        // Opaque project keys belong in apikey. Bearer carries user or legacy JWTs.
        if (/^sb_(publishable|secret)_/.test(apiKey) && headers.get('authorization') === 'Bearer ' + apiKey)
          headers.delete('authorization');
        return fetchImpl(input, { ...init, headers });
      },
    },
  });
}

export const serviceKey = env => env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;

export async function checked(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}
