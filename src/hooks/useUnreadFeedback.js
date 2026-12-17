import { useState, useEffect } from 'react';
import { fetchFeedbackRoom, getOrCreateFeedbackClientId } from '../services/feedbackApi.js';

export function useUnreadFeedback(activeTab) {
  const [unreadFeedbackCount, setUnreadFeedbackCount] = useState(0);
  useEffect(() => {
    if (activeTab === 'feedback') return undefined;
    const clientId = getOrCreateFeedbackClientId({ create: false });
    if (!clientId) return undefined;
    const controller = new AbortController();
    let pending = false;

    const checkUnread = async () => {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const res = await fetchFeedbackRoom({ clientId, markRead: false, signal: controller.signal });
        if (!controller.signal.aborted && res?.ok && res.room) {
          setUnreadFeedbackCount(res.room.unreadForUser || 0);
        }
      } catch {
        // 연결이 복구되면 다음 주기에 다시 확인한다.
      } finally {
        pending = false;
      }
    };

    checkUnread();
    document.addEventListener('visibilitychange', checkUnread);
    const timerId = setInterval(checkUnread, 8000);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', checkUnread);
      clearInterval(timerId);
    };
  }, [activeTab]);

  return [unreadFeedbackCount, setUnreadFeedbackCount];
}
