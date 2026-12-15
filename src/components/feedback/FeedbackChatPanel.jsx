import { useEffect, useState, useRef } from 'react';
import {
  getOrCreateFeedbackClientId,
  fetchFeedbackRoom,
  sendFeedbackMessage,
} from '../../services/index.js';
import { useTypingHeartbeat } from '../../hooks/useTypingHeartbeat.js';
import { Send, ShieldAlert, User, MessageSquare, Loader2 } from 'lucide-react';

export function FeedbackChatPanel({ isActive = true, onUnreadChange }) {
  const [clientId, setClientId] = useState('');
  const [room, setRoom] = useState(null);
  const [loading, setLoading] = useState(true);
  const [senderName, setSenderName] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);

  const messagesEndRef = useRef(null);
  const { typing, stop: stopTyping } = useTypingHeartbeat({ clientId, role: 'user', active: isActive });

  useEffect(() => {
    const id = getOrCreateFeedbackClientId();
    setClientId(id);
    // Remove the name saved by older versions; the room keeps it on the server.
    try { localStorage.removeItem('bundang_bus_feedback_name'); } catch { /* Storage may be unavailable. */ }
  }, []);

  useEffect(() => {
    if (!clientId || !isActive) return undefined;

    let isCancelled = false;
    let pending = false;
    const controller = new AbortController();

    async function pollRoom() {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const res = await fetchFeedbackRoom({ clientId, markRead: true, signal: controller.signal });
        if (isCancelled) return;
        if (res.ok && res.room) {
          setRoom(res.room);
          onUnreadChange?.(res.room.unreadForUser || 0);
          if (!res.room.blocked) setErrorMsg((current) => current === '피드백 기능이 제한되었습니다.' ? null : current);
        }
      } catch (err) {
        if (!controller.signal.aborted) console.warn('Feedback poll error:', err);
      } finally {
        pending = false;
        if (!isCancelled) setLoading(false);
      }
    }

    pollRoom();
    const intervalId = setInterval(pollRoom, 3000);

    return () => {
      isCancelled = true;
      controller.abort();
      clearInterval(intervalId);
    };
  }, [clientId, isActive, onUnreadChange]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [room?.messages?.length]);

  const handleTextChange = (e) => {
    const val = e.target.value;
    setText(val);
    typing(val);
  };

  const handleSend = async (e) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending || !clientId) return;
    if (!room?.initialized && !isAnonymous && !senderName.trim()) {
      setErrorMsg('이름을 입력하거나 익명을 선택해 주세요.');
      return;
    }

    setSending(true);
    setErrorMsg(null);

    try {
      const res = await sendFeedbackMessage({
        clientId,
        senderName: room?.initialized ? room.senderName : senderName.trim(),
        isAnonymous: room?.initialized ? room.isAnonymous : isAnonymous,
        text: trimmed,
      });

      if (res.ok) {
        setText('');
        if (res.room) {
          setRoom(res.room);
          onUnreadChange?.(res.room.unreadForUser || 0);
        }
        stopTyping();
      } else {
        if (res.blocked) {
          setRoom((current) => ({ ...current, blocked: true }));
          setErrorMsg('피드백 기능이 제한되었습니다.');
        } else setErrorMsg(res.message || '메시지 전송에 실패했습니다.');
      }
    } catch (err) {
      setErrorMsg('네트워크 오류가 발생했습니다.');
    } finally {
      setSending(false);
    }
  };

  const isInitialized = room?.initialized || (room?.messages && room.messages.length > 0);
  const isBlocked = room?.blocked === true;

  if (loading && !room) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-slate-500">
        <Loader2 className="w-8 h-8 animate-spin text-emerald-600 mb-2" />
        <p className="text-sm font-medium">피드백 대화방을 불러오는 중...</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[var(--surface-muted)] overflow-hidden">
      {/* Header info */}
      <div className="bg-white px-4 py-3 border-b border-slate-200 flex items-center justify-between shadow-xs">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-700">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">분당버스 CS 피드백 & 문의</h2>
            <p className="text-xs text-slate-500">관리자와 1:1 카카오톡 스타일로 소통하세요.</p>
          </div>
        </div>
        {room?.unreadForUser > 0 && (
          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-rose-500 text-white animate-pulse">
            새 답장 {room.unreadForUser}개
          </span>
        )}
      </div>

      {/* Blocked banner */}
      {isBlocked && (
        <div className="bg-rose-50 border-b border-rose-200 px-4 py-3 flex items-center gap-2 text-rose-800 text-sm font-semibold">
          <ShieldAlert className="w-5 h-5 shrink-0 text-rose-600" />
          <span>부적절한 이용으로 피드백 기능이 제한되었습니다.</span>
        </div>
      )}

      {/* Error banner */}
      {errorMsg && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-amber-800 text-xs font-semibold">
          {errorMsg}
        </div>
      )}

      {/* Content area */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
        {!isInitialized ? (
          /* Initial Form Screen */
          <div className="max-w-md mx-auto bg-white rounded-2xl shadow-sm border border-slate-200 p-6 my-auto">
            <h3 className="text-base font-bold text-slate-900 mb-1">운영진에게 의견 남기기</h3>
            <p className="text-xs text-slate-500 mb-4">
              불편사항, 노선 건의, 기능 요청을 남겨주시면 관리자가 확인 후 답변드립니다.
            </p>

            <form onSubmit={handleSend} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">작성자 이름</label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    disabled={isAnonymous || isBlocked}
                    placeholder="예: 분당주민"
                    className="flex-1 min-w-0 px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-slate-100 disabled:text-slate-400"
                  />
                  <label className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer text-xs font-bold text-slate-700 select-none">
                    <input
                      type="checkbox"
                      checked={isAnonymous}
                      onChange={(e) => setIsAnonymous(e.target.checked)}
                      disabled={isBlocked}
                      className="rounded text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>익명</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">문의 내용</label>
                <textarea
                  rows={4}
                  value={text}
                  onChange={handleTextChange}
                  disabled={isBlocked}
                  placeholder="예: 야탑역 정류장 도착 시간이 실제와 조금 달라서 확인 부탁드립니다."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-slate-100 disabled:text-slate-400"
                />
              </div>

              <button
                type="submit"
                disabled={sending || isBlocked || !text.trim()}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-sm transition disabled:bg-slate-300 disabled:cursor-not-allowed flex items-center justify-center gap-2 text-sm"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>첫 메시지 보내기</span>
              </button>
            </form>
          </div>
        ) : (
          /* KakaoTalk Style Bubble Stream */
          <div className="max-w-2xl mx-auto space-y-3 w-full pb-4">
            <div className="text-center my-2">
              <span className="px-3 py-1 bg-slate-200/70 text-slate-600 text-[11px] font-semibold rounded-full">
                실시간 1:1 대화방이 연결되었습니다.
              </span>
            </div>

            {room.messages.map((msg) => {
              const isUser = msg.role === 'user';
              const timeStr = new Date(msg.createdAt).toLocaleTimeString('ko-KR', {
                hour: '2-digit',
                minute: '2-digit',
              });
              const unreadBadge = isUser && (msg.unreadCount === 1 || msg.unreadByPeer === true);

              return (
                <div key={msg.id || Math.random()} className={`flex ${isUser ? 'justify-end' : 'justify-start'} items-end gap-1.5`}>
                  {!isUser && (
                    <div className="w-7 h-7 rounded-full bg-slate-800 text-white flex items-center justify-center text-xs font-bold shrink-0 mb-1">
                      관리자
                    </div>
                  )}

                  <div className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} max-w-[78%]`}>
                    <div className="flex items-center gap-1 mb-0.5 px-1">
                      <span className="text-[11px] font-bold text-slate-600">
                        {isUser ? (msg.senderName || '나') : '분당버스 운영진'}
                      </span>
                    </div>

                    <div className={`flex items-end gap-1.5 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
                      <div
                        className={`px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed shadow-xs whitespace-pre-wrap break-words ${
                          isUser
                            ? 'bg-emerald-600 text-white rounded-br-xs'
                            : 'bg-white text-slate-900 border border-slate-200 rounded-bl-xs'
                        }`}
                      >
                        {msg.text}
                      </div>

                      {/* Unread badge '1' for user message */}
                      {unreadBadge && (
                        <span className="text-[10px] font-bold text-amber-600 animate-pulse mb-1">
                          1
                        </span>
                      )}
                    </div>

                    <span className="text-[10px] text-slate-400 mt-1 px-1">
                      {timeStr}
                    </span>
                  </div>
                </div>
              );
            })}

            {/* Admin typing indicator */}
            {room?.isAdminTyping && (
              <div className="flex items-center gap-2 text-xs text-slate-500 py-1 px-2">
                <div className="w-6 h-6 rounded-full bg-slate-800 text-white flex items-center justify-center text-[10px] font-bold">
                  관리자
                </div>
                <div className="bg-white border border-slate-200 px-3 py-1.5 rounded-full shadow-xs flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce" />
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce [animation-delay:0.2s]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce [animation-delay:0.4s]" />
                    <span className="ml-1 font-semibold text-slate-700">상대방이 작성 중...</span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Footer input if initialized */}
      {isInitialized && (
        <div className="bg-white border-t border-slate-200 p-3 shadow-md">
          <form onSubmit={handleSend} className="max-w-2xl mx-auto flex items-center gap-2">
            <input
              type="text"
              value={text}
              onChange={handleTextChange}
              disabled={isBlocked}
              placeholder={isBlocked ? '이용이 제한되었습니다.' : '메시지를 입력하세요...'}
              className="flex-1 min-w-0 px-4 py-2.5 text-base sm:text-sm border border-slate-300 rounded-full focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-slate-100 disabled:text-slate-400"
            />
            <button
              type="submit"
              disabled={sending || isBlocked || !text.trim()}
              className="w-10 h-10 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shadow-sm transition disabled:bg-slate-300 disabled:cursor-not-allowed shrink-0"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
