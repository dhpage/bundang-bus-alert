/**
 * feedback-admin.js 별도 엔드포인트 파일
 */
import { executeFeedbackAdmin } from './feedback-typing.js';
import { connectFeedbackLambda } from './_lib/feedbackStore.js';
import { feedbackFailure } from './feedback-room.js';

export const handler = async (event, context) => {
  try { connectFeedbackLambda(event); } catch { return feedbackFailure(null, Date.now()); }
  return executeFeedbackAdmin(event);
};
