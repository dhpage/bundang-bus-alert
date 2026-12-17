import { accessToken, request } from './communityApi.js';

export async function chat(action, input = {}) {
  return request('chat', 'POST', { action, ...input }, await accessToken());
}

// Treat realtime as an invalidation signal only. Re-fetch through the same
// authorization checks as polling. This also repairs gaps after reconnects.
export function watchChat(refresh) {
  let client, token, poll, debounce, stopped = false;
  function changed() {
    if (!stopped && !debounce) debounce = setTimeout(() => {
      debounce = null;
      refresh();
    }, 100);
  }
  function schedule(online) {
    clearInterval(poll);
    if (stopped) return;
    poll = setInterval(async () => {
      if (document.hidden) return;
      changed();
      if (!client) return;
      try {
        const next = await accessToken();
        if (!stopped && next && next !== token) {
          await client.realtime.setAuth(next);
          token = next;
        }
      } catch { /* The next authenticated refresh handles session expiry. */ }
    }, online ? 20000 : 2000);
  }
  async function connect() {
    const { url, anonKey } = await request('chat-config', 'GET');
    if (stopped || !url || !anonKey) return;
    const { createClient } = await import('@supabase/supabase-js');
    token = await accessToken();
    if (stopped || !token) return;
    client = createClient(url, anonKey, {
      // Rejoins and heartbeats also use our community session. Supabase Auth
      // has no stored session here and would otherwise fall back to anon.
      accessToken: async () => stopped ? null : (await accessToken()) ?? null,
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    await client.realtime.setAuth(token);
    if (stopped) return;
    const channel = client.channel('secret-chat');
    for (const table of ['chat_messages', 'chat_room_members', 'chat_room_keys'])
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, changed);
    channel.subscribe(status => {
      schedule(status === 'SUBSCRIBED');
      if (status === 'SUBSCRIBED') changed();
    });
  }
  schedule(false);
  connect().catch(() => schedule(false));
  document.addEventListener('visibilitychange', changed);
  return () => {
    stopped = true;
    clearTimeout(debounce);
    clearInterval(poll);
    document.removeEventListener('visibilitychange', changed);
    client?.removeAllChannels().catch(() => {});
  };
}
