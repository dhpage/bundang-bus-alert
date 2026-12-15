import { useCallback, useEffect, useRef } from 'react';
import { sendFeedbackTyping } from '../services/index.js';

// Renew while keystrokes continue; expire shortly after the last keystroke.
export function useTypingHeartbeat({ clientId, role, adminToken, active = true }) {
  const timer = useRef(null);
  const interval = useRef(null);
  const send = useCallback((isTyping) => {
    if (clientId) void sendFeedbackTyping({ clientId, role, adminToken, isTyping });
  }, [clientId, role, adminToken]);
  const stop = useCallback(() => {
    clearTimeout(timer.current);
    if (interval.current) {
      clearInterval(interval.current);
      interval.current = null;
      send(false);
    }
  }, [send]);
  useEffect(() => {
    const onVisibility = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { document.removeEventListener('visibilitychange', onVisibility); stop(); };
  }, [stop, active]);
  const typing = useCallback((value) => {
    if (!active || !clientId || document.hidden || !value.trim()) { stop(); return; }
    if (!interval.current) {
      send(true);
      interval.current = setInterval(() => send(true), 4000);
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(stop, 5000);
  }, [active, clientId, send, stop]);
  return { typing, stop };
}
