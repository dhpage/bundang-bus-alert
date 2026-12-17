import { CommunityManager } from './CommunityManager.jsx';
import { NoticeManager } from './NoticeManager.jsx';
import { useEffect, useRef, useState } from 'react';
import {
  getStoredAdminToken,
  adminLogin,
  verifyAdminSession,
  adminLogout,
  fetchAdminRooms,
  fetchAdminRoomDetail,
  sendAdminReply,
  setAdminRoomBlock,
} from '../services/index.js';
import { usePwaInstall, registerAdminServiceWorker } from '../hooks/usePwaInstall.js';
import { Capacitor } from '@capacitor/core';
import { useTheme } from '../hooks/useTheme.js';
import { useTypingHeartbeat } from '../hooks/useTypingHeartbeat.js';
import {
  Shield,
  Lock,
  LogOut,
  Download,
  MessageSquare,
  Send,
  Ban,
  CheckCircle,
  User,
  AlertCircle,
  Loader2,
  ChevronLeft,
  Monitor,
  Sun,
  Moon,
} from 'lucide-react';

const ADMIN_THEME_MODES = [
  { value: 'system', label: '시스템', Icon: Monitor },
  { value: 'light', label: '라이트', Icon: Sun },
  { value: 'dark', label: '다크', Icon: Moon },
];

function AdminThemeSwitcher({ mode, onChange }) {
  return (
    <div
      role="group"
      aria-label="관리자 화면 테마 선택"
      className="inline-flex items-center rounded-lg border border-[var(--border-color)] bg-[var(--surface-muted)] p-0.5"
    >
      {ADMIN_THEME_MODES.map(({ value, label, Icon }) => {
        const active = mode === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => onChange(value)}
            aria-pressed={active}
            title={`${label} 모드`}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
              active
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function AdminApp() {
  const [adminTab, setAdminTab] = useState(0);
  const { mode, setMode } = useTheme();
  const [token, setToken] = useState(() => getStoredAdminToken());
  const [isAuthed, setIsAuthed] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState(null);
  const [loginSubmitting, setLoginSubmitting] = useState(false);

  const [rooms, setRooms] = useState([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [selectedClientId, setSelectedClientId] = useState(null);
  const [roomDetail, setRoomDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replySending, setReplySending] = useState(false);
  const [roomError, setRoomError] = useState(null);
  const [mobileShowChat, setMobileShowChat] = useState(false);

  const { canInstall, promptInstall } = usePwaInstall();
  const chatEndRef = useRef(null);
  const selectedClientRef = useRef(selectedClientId);
  const detailVersionRef = useRef(0);
  selectedClientRef.current = selectedClientId;
  const { typing, stop: stopTyping } = useTypingHeartbeat({ clientId: selectedClientId, role: 'admin', adminToken: token, active: isAuthed && !adminTab });

  // Register admin service worker on mount
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) registerAdminServiceWorker();
  }, []);

  // Verify session on mount / token change
  useEffect(() => {
    let isCancelled = false;

    async function checkSession() {
      if (!token) {
        setIsAuthed(false);
        setAuthLoading(false);
        return;
      }

      try {
        const res = await verifyAdminSession(token);
        if (isCancelled) return;
        if (res) {
          setIsAuthed(true);
        } else {
          adminLogout();
          setToken(null);
          setIsAuthed(false);
        }
      } catch {
        adminLogout();
        setToken(null);
        setIsAuthed(false);
      } finally {
        if (!isCancelled) setAuthLoading(false);
      }
    }

    checkSession();

    return () => {
      isCancelled = true;
    };
  }, [token]);

  // Poll rooms list when authed
  useEffect(() => {
    if (adminTab || !isAuthed || !token) return undefined;

    let isCancelled = false;

    let pending = false;
    const controller = new AbortController();
    async function loadRooms() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const res = await fetchAdminRooms({ token, signal: controller.signal });
        if (isCancelled) return;
        if (res.ok && Array.isArray(res.rooms)) {
          setRooms(res.rooms);
        } else if (res.unauthorized) {
          setToken(null);
          setIsAuthed(false);
        }
      } catch {
        // A temporary failure must not clear the last verified room list.
      } finally {
        pending = false;
        if (!isCancelled) setRoomsLoading(false);
      }
    }

    loadRooms();
    const intervalId = setInterval(loadRooms, 3000);
    document.addEventListener('visibilitychange', loadRooms);

    return () => {
      document.removeEventListener('visibilitychange', loadRooms);
      controller.abort();
      isCancelled = true;
      clearInterval(intervalId);
    };
  }, [isAuthed, token, adminTab]);

  // Poll room detail when selected
  useEffect(() => {
    if (adminTab || !isAuthed || !token || !selectedClientId) {
      setRoomDetail(null);
      return undefined;
    }

    let isCancelled = false;
    let pending = false;
    const controller = new AbortController();

    async function loadDetail() {
      if (document.hidden || pending || (!mobileShowChat && !window.matchMedia('(min-width: 768px)').matches)) return;
      pending = true;
      const requestVersion = detailVersionRef.current;
      try {
        const res = await fetchAdminRoomDetail({ token, clientId: selectedClientId, markRead: true, signal: controller.signal });
        if (isCancelled || requestVersion !== detailVersionRef.current) return;
        if (res.ok && res.room) {
          setRoomDetail(res.room);
        } else if (res.unauthorized) {
          setToken(null);
          setIsAuthed(false);
        }
      } catch (err) {
        if (!controller.signal.aborted) console.warn('Admin room detail poll error:', err);
      } finally {
        pending = false;
      }
    }

    loadDetail();
    const intervalId = setInterval(loadDetail, 3000);

    return () => {
      isCancelled = true;
      controller.abort();
      clearInterval(intervalId);
    };
  }, [isAuthed, token, selectedClientId, mobileShowChat, adminTab]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [roomDetail?.messages?.length]);

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!passwordInput || loginSubmitting) return;

    setLoginSubmitting(true);
    setLoginError(null);

    try {
      const res = await adminLogin(passwordInput);
      if (res.ok && res.token) {
        setToken(res.token);
        setIsAuthed(true);
        setPasswordInput('');
      } else {
        setLoginError(res.message || '관리자 비밀번호가 일치하지 않습니다.');
      }
    } catch (err) {
      setLoginError(err.message || '로그인 통신 중 오류가 발생했습니다.');
    } finally {
      setLoginSubmitting(false);
    }
  };

  const handleLogout = () => {
    setAdminTab(0);
    adminLogout();
    setToken(null);
    setIsAuthed(false);
    setSelectedClientId(null);
    setRoomDetail(null);
  };

  const handleReplyTextChange = (e) => {
    const val = e.target.value;
    setReplyText(val);

    typing(val);
  };

  const handleSendReply = async (e) => {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed || !selectedClientId || replySending || !token) return;

    setReplySending(true);
    setRoomError(null);
    const clientId = selectedClientId;

    try {
      const res = await sendAdminReply({ token, clientId, text: trimmed });
      if (res.ok && res.room && selectedClientRef.current === clientId) {
        detailVersionRef.current += 1;
        setRoomDetail(res.room);
        setReplyText('');
        stopTyping();
      }
    } catch (err) {
      if (selectedClientRef.current === clientId) setRoomError(err.message || '답장을 전송하지 못했습니다.');
    } finally {
      setReplySending(false);
    }
  };

  const handleToggleBlock = async () => {
    if (!selectedClientId || !roomDetail || !token) return;
    const nextBlocked = !roomDetail.blocked;
    const confirmMsg = nextBlocked
      ? '정말 이 사용자를 차단하시겠습니까? 차단 시 피드백 작성이 제한됩니다.'
      : '이 사용자의 차단을 해제하시겠습니까?';

    if (!window.confirm(confirmMsg)) return;

    const clientId = selectedClientId;
    try {
      setRoomError(null);
      const res = await setAdminRoomBlock({ token, clientId, blocked: nextBlocked });
      if (res.ok && res.room && selectedClientRef.current === clientId) {
        detailVersionRef.current += 1;
        setRoomDetail(res.room);
      }
    } catch (err) {
      if (selectedClientRef.current === clientId) setRoomError(err.message || '차단 상태를 변경하지 못했습니다.');
    }
  };

  if (authLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-dvh bg-[var(--surface-muted)] text-[var(--text-primary)]">
        <Loader2 className="w-10 h-10 animate-spin text-emerald-500 mb-3" />
        <p className="text-sm font-bold">관리자 세션 확인 중...</p>
      </div>
    );
  }

  if (!isAuthed) {
    return (
      <div className="flex flex-col items-center justify-center min-h-dvh bg-[var(--surface-muted)] text-[var(--text-primary)] px-4 py-6">
        <div className="w-full max-w-md bg-[var(--surface)] border border-[var(--border-color)] rounded-2xl p-6 sm:p-8 shadow-xl space-y-5">
          <div className="flex justify-end">
            <AdminThemeSwitcher mode={mode} onChange={setMode} />
          </div>

          <div className="flex flex-col items-center text-center">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center mb-3">
              <Shield className="w-7 h-7" />
            </div>
            <h1 className="text-xl font-black text-[var(--text-primary)] tracking-tight">분당 버스 알리미 관리자</h1>
            <p className="text-xs font-bold text-emerald-700 mt-1">v5.0</p>
            <p className="text-xs text-[var(--text-muted)] mt-1">관리자 비밀번호를 입력해 주세요.</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">관리자 비밀번호</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-3" />
                <input
                  type="password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="비밀번호 입력"
                  className="w-full pl-10 pr-4 py-2.5 text-sm bg-[var(--input-bg)] border border-[var(--border-color)] rounded-xl text-[var(--text-primary)] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            {loginError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{loginError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loginSubmitting || !passwordInput}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-lg transition disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed flex items-center justify-center gap-2 text-sm cursor-pointer"
            >
              {loginSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Shield className="w-4 h-4" />}
              <span>관리자 로그인</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[100dvh] bg-[var(--surface-muted)] text-[var(--text-primary)] overflow-hidden">
      {/* Admin Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3 pt-[max(0.75rem,env(safe-area-inset-top,0px))] bg-[var(--surface)] border-b border-[var(--border-color)] shadow-xs shrink-0">
        <div className="flex min-w-0 items-center gap-3">
          <div className="w-9 h-9 shrink-0 rounded-xl bg-emerald-600 flex items-center justify-center text-white font-black shadow-sm">
            관리
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-black tracking-tight text-[var(--text-primary)] truncate">분당 버스 알리미 관리자 v5.0</h1>
            <p className="text-[11px] text-[var(--text-muted)]">피드백 · 공지사항 · 커뮤니티 관리</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AdminThemeSwitcher mode={mode} onChange={setMode} />
          {canInstall && (
            <button
              onClick={promptInstall}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition shadow-sm cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>관리자 앱 설치</span>
            </button>
          )}
          <button
            onClick={handleLogout}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-[var(--border-color)] transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>로그아웃</span>
          </button>
        </div>
      </header>

      <nav aria-label="관리 메뉴" className="flex flex-wrap shrink-0 gap-x-4 border-b border-[var(--border-color)] bg-[var(--surface)] px-4 sm:px-6">
        {['피드백 관리', '공지사항 관리', '커뮤니티 관리', '신고 · 계정 차단 관리'].map((label, i) => (
          <button key={label} aria-pressed={adminTab === i}
            onClick={() => { stopTyping(); setAdminTab(i); }}
            className="border-b-2 border-transparent py-2 text-sm font-bold text-[var(--text-muted)] aria-pressed:border-emerald-500 aria-pressed:text-[var(--text-primary)]">
            {label}
          </button>
        ))}
      </nav>
      {adminTab >= 2 ? <CommunityManager token={token} reportsOnly={adminTab === 3} onExpired={handleLogout} /> : adminTab === 1 ? <NoticeManager token={token} onExpired={handleLogout} /> : (
      <div className="flex-1 flex overflow-hidden">
        {/* Left: Rooms List */}
        <div
          className={`${
            mobileShowChat ? 'hidden md:flex' : 'flex'
          } w-full md:w-80 lg:w-96 flex-col bg-[var(--surface)] border-r border-[var(--border-color)] shrink-0`}
        >
          <div className="px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between">
            <h2 className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider">사용자 대화방 목록</h2>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200">
              총 {rooms.length}개
            </span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
            {rooms.length === 0 ? (
              <div className="flex flex-col items-center justify-center p-8 text-[var(--text-muted)] text-center">
                <MessageSquare className="w-8 h-8 mb-2 opacity-40" />
                <p className="text-xs font-semibold">아직 접수된 피드백 대화방이 없습니다.</p>
              </div>
            ) : (
              rooms.map((r) => {
                const isSelected = r.clientId === selectedClientId;
                const lastMsg = r.lastMessage || r.messages?.[r.messages.length - 1];

                return (
                  <button
                    key={r.clientId}
                    onClick={() => {
                      if (r.clientId !== selectedClientId) {
                        stopTyping();
                        detailVersionRef.current += 1;
                        selectedClientRef.current = r.clientId;
                        setRoomDetail(null);
                        setReplyText('');
                        setRoomError(null);
                      }
                      setSelectedClientId(r.clientId);
                      setMobileShowChat(true);
                    }}
                    className={`w-full text-left p-4 transition flex flex-col gap-1.5 hover:bg-slate-50 cursor-pointer ${
                      isSelected ? 'bg-emerald-50 border-l-4 border-emerald-500' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[var(--text-primary)] [overflow-wrap:anywhere]">
                          {r.senderName || '익명승객'}
                        </span>
                        {r.isAnonymous && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                            익명
                          </span>
                        )}
                        {r.blocked && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            차단됨
                          </span>
                        )}
                      </div>
                      {r.unreadForAdmin > 0 && (
                        <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500 text-white animate-pulse">
                          {r.unreadForAdmin}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                      <span className="truncate min-w-0">
                        {r.isUserTyping ? (
                          <strong className="text-emerald-700">상대방이 작성 중...</strong>
                        ) : (
                          lastMsg?.text || '메시지 없음'
                        )}
                      </span>
                      {lastMsg?.createdAt && (
                        <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                          {new Date(lastMsg.createdAt).toLocaleTimeString('ko-KR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Chat Detail */}
        <div
          className={`${
            mobileShowChat ? 'flex' : 'hidden md:flex'
          } flex-1 flex-col bg-[var(--surface-muted)] overflow-hidden`}
        >
          {!selectedClientId || !roomDetail || roomDetail.clientId !== selectedClientId ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-[var(--text-muted)] text-center">
              <MessageSquare className="w-12 h-12 mb-3 opacity-40 text-emerald-500" />
              <h3 className="text-base font-bold text-[var(--text-primary)] mb-1">대화방을 선택하세요</h3>
              <p className="text-xs text-[var(--text-muted)] max-w-sm">
                목록에서 사용자를 선택해 답장을 보낼 수 있습니다.
              </p>
            </div>
          ) : (
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* Chat Header */}
              <div className="bg-[var(--surface)] px-4 py-3 border-b border-[var(--border-color)] flex flex-wrap items-start justify-between gap-2 shadow-xs shrink-0">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <button
                    onClick={() => { stopTyping(); setMobileShowChat(false); }}
                    aria-label="대화방 목록으로 돌아가기"
                    className="md:hidden shrink-0 p-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-[var(--text-primary)] [overflow-wrap:anywhere]">
                        {roomDetail.senderName || '익명승객'}
                      </h2>
                      {roomDetail.blocked && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                          차단된 사용자
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] font-mono">대화방 번호: …{roomDetail.clientId.slice(-8)}</p>
                  </div>
                </div>

                <button
                  onClick={handleToggleBlock}
                  className={`flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                    roomDetail.blocked
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                  }`}
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>{roomDetail.blocked ? '차단 해제' : '사용자 차단'}</span>
                </button>
              </div>

              {/* Chat Messages Stream */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                <div className="text-center my-2">
                  <span className="px-3 py-1 bg-[var(--surface)] text-[var(--text-muted)] text-[11px] font-semibold rounded-full border border-[var(--border-color)]">
                    관리자 대화방
                  </span>
                </div>

                {roomDetail.messages?.map((msg) => {
                  const isAdmin = msg.role === 'admin';
                  const timeStr = new Date(msg.createdAt).toLocaleTimeString('ko-KR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  const unreadBadge = isAdmin && (msg.unreadCount === 1 || msg.unreadByPeer === true);

                  return (
                    <div
                      key={msg.id || Math.random()}
                      className={`flex ${isAdmin ? 'justify-end' : 'justify-start'} items-end gap-1.5`}
                    >
                      {!isAdmin && (
                        <div className="w-7 h-7 rounded-full bg-slate-200 text-slate-800 flex items-center justify-center text-xs font-bold shrink-0 mb-1">
                          고객
                        </div>
                      )}

                      <div className={`flex flex-col ${isAdmin ? 'items-end' : 'items-start'} max-w-[78%]`}>
                        <div className="flex items-center gap-1 mb-0.5 px-1">
                          <span className="text-[11px] font-bold text-[var(--text-muted)]">
                            {isAdmin ? '관리자' : (msg.senderName || '고객')}
                          </span>
                        </div>

                        <div className={`flex items-end gap-1.5 ${isAdmin ? 'flex-row-reverse' : 'flex-row'}`}>
                          <div
                            className={`px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed shadow-xs whitespace-pre-wrap break-words ${
                              isAdmin
                                ? 'bg-emerald-600 text-white rounded-br-xs'
                                : 'bg-[var(--surface)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-bl-xs'
                            }`}
                          >
                            {msg.text}
                          </div>

                          {/* Unread badge '1' for admin message */}
                          {unreadBadge && (
                            <span className="text-[10px] font-bold text-amber-600 animate-pulse mb-1">
                              1
                            </span>
                          )}
                        </div>

                        <span className="text-[10px] text-[var(--text-muted)] mt-1 px-1">{timeStr}</span>
                      </div>
                    </div>
                  );
                })}

                {roomDetail.isUserTyping && (
                  <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] py-1 px-2">
                    <div className="w-6 h-6 rounded-full bg-slate-200 text-slate-800 flex items-center justify-center text-[10px] font-bold">
                      고객
                    </div>
                    <div className="bg-[var(--surface)] border border-[var(--border-color)] px-3 py-1.5 rounded-full shadow-xs flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce" />
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce [animation-delay:0.2s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce [animation-delay:0.4s]" />
                      <span className="ml-1 font-semibold text-[var(--text-primary)]">상대방이 작성 중...</span>
                    </div>
                  </div>
                )}

                <div ref={chatEndRef} />
              </div>

              {/* Reply Input */}
              <div className="bg-[var(--surface)] border-t border-[var(--border-color)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] shadow-md shrink-0">
                {roomError && <p role="alert" className="max-w-4xl mx-auto mb-2 text-xs text-rose-600">{roomError}</p>}
                <form onSubmit={handleSendReply} className="max-w-4xl mx-auto flex items-center gap-2">
                  <input
                    type="text"
                    value={replyText}
                    onChange={handleReplyTextChange}
                    placeholder="관리자 답장을 입력하세요..."
                    className="flex-1 min-w-0 px-4 py-2.5 text-base sm:text-sm bg-[var(--input-bg)] border border-[var(--border-color)] rounded-full text-[var(--text-primary)] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <button
                    type="submit"
                    disabled={replySending || !replyText.trim()}
                    className="w-10 h-10 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shadow-sm transition disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed shrink-0 cursor-pointer"
                  >
                    {replySending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      </div>
      )}
    </div>
  );
}
