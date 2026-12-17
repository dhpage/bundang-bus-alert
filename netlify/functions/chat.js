import { chatInput } from './_lib/chatInput.js';
import { createMemoryChatStore } from './_lib/chatMemory.js';
import { checked, createServerClient, serviceKey } from './_lib/supabaseClient.js';
import { endpoint } from './_lib/supabaseRequest.js';
import { checkBan, requireValue, RequestError } from './_lib/supabaseValidation.js';

const localStores = new WeakMap();

function chatStore(deps, communityStore) {
  if (deps.chatStore) return deps.chatStore;
  if (deps.communityStore) {
    if (!localStores.has(communityStore)) localStores.set(communityStore, createMemoryChatStore());
    return localStores.get(communityStore);
  }
  const env = deps.env ?? process.env;
  const url = env.SUPABASE_URL;
  const secret = serviceKey(env);
  requireValue(deps.supabase || (url && secret), '채팅 서비스 설정을 확인하세요.', 503);
  const client = deps.supabase ?? createServerClient(url, secret);
  return {
    execute: ({ action, body, me }) => checked(client.rpc('bundang_chat_action', {
      p_actor: me.id, p_action: action, p_body: body,
    })),
  };
}

export function executeChat(event, deps = {}) {
  return endpoint('chat', async ({ method, body, store, user }) => {
    requireValue(method === 'POST', '지원하지 않는 요청입니다.', 405);
    const me = await user();
    checkBan(me.profile);
    const { action } = body;
    const args = chatInput(action, body, me.id);
    try {
      return await chatStore(deps, store).execute({ action, body: args, me, store });
    } catch (error) {
      const status = /^PT(400|403|404|409)$/.exec(error?.code ?? '')?.[1];
      if (status) throw new RequestError(Number(status), error.message);
      throw error;
    }
  })(event, deps);
}

export const handler = executeChat;
