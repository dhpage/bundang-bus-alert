// Opt-in Vite development sandbox. No database connection or production fallback.
import { createRouter } from './vercelAdapter.js';
import { createMemoryCommunityStore } from '../netlify/functions/_lib/supabaseMemory.js';
import { executeAuth } from '../netlify/functions/auth.js';
import { executeCommunity } from '../netlify/functions/community.js';
import { executeChat } from '../netlify/functions/chat.js';
import { executeChatConfig } from '../netlify/functions/chat-config.js';

export function installLocalChat(server) {
  const deps = { communityStore: createMemoryCommunityStore(), env: {} };
  const handlers = { auth: executeAuth, community: executeCommunity, chat: executeChat, 'chat-config': executeChatConfig };
  const route = createRouter(Object.fromEntries(Object.entries(handlers)
    .map(([name, handler]) => [name, event => handler(event, deps)])));
  server.middlewares.use((req, res, next) => {
    if (/^\/(?:api|\.netlify\/functions)\/(?:auth|community|chat|chat-config)(?:[/?]|$)/.test(req.url))
      return route(req, res);
    next();
  });
}
