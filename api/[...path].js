import { createRouter } from '../server/vercelAdapter.js';
import { handler as aiAssistant } from '../netlify/functions/ai-assistant.js';
import { handler as auth } from '../netlify/functions/auth.js';
import { handler as chat } from '../netlify/functions/chat.js';
import { handler as chatConfig } from '../netlify/functions/chat-config.js';
import { handler as communityAdmin } from '../netlify/functions/community-admin.js';
import { handler as community } from '../netlify/functions/community.js';
import { handler as feedbackAdmin } from '../netlify/functions/feedback-admin.js';
import { handler as feedbackRoom } from '../netlify/functions/feedback-room.js';
import { handler as feedbackTyping } from '../netlify/functions/feedback-typing.js';
import { handler as feedback } from '../netlify/functions/feedback.js';
import { handler as gbisArrival } from '../netlify/functions/gbis-arrival.js';
import { handler as gbisLocation } from '../netlify/functions/gbis-location.js';
import { handler as gbisRouteShape } from '../netlify/functions/gbis-route-shape.js';
import { handler as gbisRoute } from '../netlify/functions/gbis-route.js';
import { handler as gbisStation } from '../netlify/functions/gbis-station.js';
import { handler as notices } from '../netlify/functions/notices.js';
import { handler as routePlan } from '../netlify/functions/route-plan.js';
import { handler as trafficSignals } from '../netlify/functions/traffic-signals.js';

export default createRouter({
  'ai-assistant': aiAssistant,
  'auth': auth,
  'chat': chat,
  'chat-config': chatConfig,
  'community-admin': communityAdmin,
  'community': community,
  'feedback-admin': feedbackAdmin,
  'feedback-room': feedbackRoom,
  'feedback-typing': feedbackTyping,
  'feedback': feedback,
  'gbis-arrival': gbisArrival,
  'gbis-location': gbisLocation,
  'gbis-route-shape': gbisRouteShape,
  'gbis-route': gbisRoute,
  'gbis-station': gbisStation,
  'notices': notices,
  'route-plan': routePlan,
  'traffic-signals': trafficSignals,
});
