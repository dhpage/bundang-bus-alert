import { withCors } from './_lib/cors.js';
/**
 * feedback-admin.js 별도 엔드포인트 파일
 */
import { executeFeedbackAdmin } from './feedback-typing.js';
import { connectFeedbackLambda } from './_lib/feedbackStore.js';
import { feedbackFailure } from './feedback-room.js';

export const handler = async (event, context) => {
  try {
    if (event?.httpMethod?.toUpperCase() === 'OPTIONS') return executeFeedbackAdmin(event);
    const store = connectFeedbackLambda(event);
    return executeFeedbackAdmin(event, store ? { store } : {});
  } catch { return withCors(async () => feedbackFailure(null, Date.now()), 'GET, POST')(event); }
};
