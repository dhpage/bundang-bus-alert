import { useEffect } from 'react';
import { useTheme } from '../../hooks/useTheme.js';

export function PrivacyPolicyView() {
  useTheme();
  useEffect(() => { document.title = '개인정보처리방침 · 분당 버스 알리미 v4.9 Beta'; }, []);
  return <main className="min-h-dvh bg-[var(--surface-muted)] text-[var(--text-primary)] px-4 py-8 sm:py-14">
    <article className="mx-auto max-w-3xl rounded-3xl bg-[var(--surface)] border border-[var(--border-color)] p-5 sm:p-10 space-y-8 text-[.96rem] leading-7 break-keep [overflow-wrap:anywhere] [&_h2]:font-extrabold [&_h2]:text-lg [&_h2]:mb-2 [&_a]:font-bold [&_a]:underline [&_a]:underline-offset-4">
      <header>
        <a href="/">분당 버스 알리미로 돌아가기</a>
        <h1 className="mt-6 mb-2 text-3xl font-black tracking-tight">개인정보처리방침</h1>
        <p className="text-sm text-[var(--text-muted)]">분당 버스 알리미 v4.9 Beta · 시행일 2026년 12월 17일</p>
      </header>
      <p>분당 버스 알리미 운영팀은 버스 조회와 길 안내, 커뮤니티 운영, 문의 답변에 필요한 정보를 아래와 같이 처리합니다. 회원가입 없이도 버스 정보를 조회하고 공개된 글과 댓글을 읽을 수 있습니다.</p>
      <section>
        <h2>계정과 커뮤니티</h2>
        <p>회원가입 시 이메일, 비밀번호, 닉네임을 입력합니다. 이메일과 비밀번호는 가입 확인과 로그인, 본인 확인에 사용하며 Supabase Auth가 인증을 처리합니다. 앱은 비밀번호 원문을 저장하지 않습니다. 로그인 세션은 현재 탭에 저장하며 로그아웃하면 기기에서 지웁니다.</p>
        <p className="mt-3">닉네임과 선택 입력한 소개는 공개 프로필 정보입니다. 게시글과 댓글은 닉네임, 작성·수정 시각과 함께 공개됩니다. 신고자와 대상, 신고 사유, 처리 결과, 차단 관계와 제재 기록은 신고 처리와 이용자 보호에 사용합니다. 개인정보가 담긴 글은 올리지 마세요.</p>
      </section>
      <section>
        <h2>위치와 이동 기록</h2>
        <p>위치 권한을 허용하면 실시간 GPS로 속도와 탑승 상태를 계산하고 하차와 경로 이탈을 안내합니다. 이 과정은 기기에서 처리하며 앱 서버에 GPS 이동 궤적을 저장하지 않습니다. 내 위치를 출발지로 선택하거나 주변 정보를 조회하면 요청에 필요한 좌표나 지도 범위를 서버에 보낼 수 있습니다.</p>
        <p className="mt-3">위치 권한은 기기 또는 브라우저 설정에서 언제든 끌 수 있습니다. 권한을 끄면 현재 위치 기반 안내는 제한되지만 정류장 직접 검색은 가능합니다. 교통 가계부와 즐겨찾기, 검색 기록 및 화면 설정은 이 기기에 저장됩니다. 앱에서 기록을 삭제하거나 기기에서 사이트 또는 앱 데이터를 지우면 제거할 수 있습니다.</p>
        <p className="mt-3">실험실의 교통카드 소리 감지를 직접 켜면 마이크 신호에서 탑승 후보음을 기기 안에서 분석합니다. 음성을 녹음해 보관하거나 서버로 보내지 않습니다. 화면을 숨기거나 기능을 끄면 감지를 중지합니다.</p>
      </section>
      <section>
        <h2>피드백과 외부 서비스</h2>
        <p>피드백은 계정과 별개로 기기별 대화방 식별자, 메시지, 답변, 작성·읽음 시각 등을 Supabase에 보관합니다. 문의 이력 확인과 후속 답변에 사용하며 자동 만료 기간은 없습니다. 삭제가 필요하면 해당 대화방에서 요청해 주세요.</p>
        <p className="mt-3">Vercel 또는 Netlify는 웹 호스팅과 API 요청을, Supabase는 계정, 커뮤니티, 피드백 데이터를 처리합니다. 지도·교통 정보 제공처는 조회에 필요한 요청을 처리합니다. AI 비서를 이용하면 질문과 경로 문맥을 서버에서 분석하며, 외부 AI가 활성화된 경우 답변 생성에 Google Gemini를 사용할 수 있습니다. 질문이나 피드백에 비밀번호 등 민감한 정보를 적지 마세요.</p>
      </section>
      <section id="delete-account" className="rounded-2xl bg-[var(--surface-muted)] p-5">
        <h2>보관 기간과 회원 탈퇴</h2>
        <p>계정과 프로필, 게시글·댓글 및 관련 신고·차단 내역은 탈퇴할 때까지 보관합니다. 관리자가 위반 글을 먼저 삭제하거나 사용자가 차단을 해제하면 해당 기록은 그때 제거됩니다. 작성자는 글과 댓글을 직접 수정할 수 있으며 개별 삭제는 피드백으로 요청할 수 있습니다.</p>
        <ol className="my-4 list-decimal pl-5 space-y-1">
          <li>앱에서 커뮤니티 → 내 계정 → 회원 탈퇴를 엽니다.</li>
          <li>현재 비밀번호를 입력하고 회원 탈퇴를 누릅니다.</li>
          <li>확인 창에서 승인하면 인증 계정과 연결된 데이터가 즉시 삭제됩니다. 작성한 글에 달린 댓글도 함께 삭제되며 복구할 수 없습니다.</li>
        </ol>
        <p>로그인이 제한된 경우에도 아래 화면에서 이메일과 비밀번호를 입력해 탈퇴할 수 있습니다. 계정과 연결되지 않은 피드백과 기기 저장 기록은 별도로 관리해 주세요.</p>
        <a className="inline-block mt-3" href="/#delete-account">계정 삭제 화면 열기</a>
      </section>
      <section>
        <h2>정보 확인·변경 및 문의</h2>
        <p>커뮤니티의 내 계정에서 닉네임, 소개, 비밀번호를 변경하고 개인 차단을 해제할 수 있습니다. 개인정보 열람·정정·삭제, 처리 정지 요청이나 이용 중 불편 사항은 <a href="/#feedback">운영팀 피드백 채널</a>로 보내 주세요. 방침이 변경되면 앱 공지사항에 안내합니다.</p>
      </section>
    </article>
  </main>;
}
