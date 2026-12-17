import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { verifyAdminToken } from '../netlify/functions/_lib/adminAuth.js';

const password = randomUUID();
const authorAccount = { email: 'writer49@example.test', nickname: '검증작성자49' };
const readerAccount = { email: 'reader49@example.test', nickname: '검증신고자49' };
const privacy = '개인정보처리방침';
const version = 'v4.10 Beta';
const originalTitle = '정류장 주변 첫 소식';
const updatedTitle = '정류장 주변 수정 소식';
const updatedComment = '수정한 교통 안내 댓글입니다.';
const otherTitle = '다른 승객의 버스 소식';
const reason = '검증용 신고 사유입니다.';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const label = (page, name) => page.getByLabel(name, { exact: true });
const heading = (scope, name) => scope.getByRole('heading', { name, exact: true });
const privacyLink = page => page.getByRole('link', { name: privacy, exact: true });
const endpoint = (event, name) => new URL(event.url()).pathname.split('/').at(-1) === name;

async function acceptDialog(page, action, type, value) {
  const pendingDialog = page.waitForEvent('dialog');
  const pendingAction = action.click();
  const dialog = await pendingDialog;
  await dialog.accept(value);
  await pendingAction;
  assert.equal(dialog.type(), type);
}

async function signupAndLogin(page, { email, nickname }) {
  await button(page, '회원가입').click();
  await label(page, '이메일').fill(email);
  await label(page, '비밀번호').fill(password);
  await label(page, '닉네임').fill(nickname);
  await page.getByRole('checkbox', { name: '개인정보 수집·이용에 동의합니다', exact: true }).check();
  await button(page, '가입하기').click();
  await button(page, '로그인하기').waitFor({ state: 'visible' });
  await label(page, '이메일').fill(email);
  await label(page, '비밀번호').fill(password);
  await button(page, '로그인하기').click();
  await button(page, '내 계정').waitFor({ state: 'visible' });
}

async function createPost(page, title, body) {
  await button(page, '글쓰기').click();
  await label(page, '제목').fill(title);
  await label(page, '내용').fill(body);
  await button(page, '등록').click();
  await heading(page, title).waitFor({ state: 'visible' });
}

export async function checkCommunity49({ createPage, adminPassword, visible, hidden, tab, fits }) {
  const author = await createPage();
  const reader = await createPage();
  const admin = await createPage();
  const section = page => page.getByRole('region', { name: '선택된 메뉴 화면' });
  const community = page => heading(section(page), '자유 커뮤니티');
  const privacyHeading = page => heading(page, privacy).and(page.locator('h1'));
  const edited = page => section(page).getByText(/수정됨/);
  async function openPrivacy(page) {
    assert.equal(await privacyLink(page).getAttribute('href'), '/privacy');
    await privacyLink(page).click();
    await page.waitForURL('**/privacy');
    await visible(privacyHeading(page));
  }

  await author.goto('/privacy');
  await visible(privacyHeading(author));
  await author.goto('/');
  await tab(author, '설정');
  await visible(section(author).getByText(version, { exact: true }));
  await openPrivacy(author);

  await author.goto('/');
  await tab(author, '커뮤니티');
  await visible(community(author));
  await button(author, '회원가입').click();
  await openPrivacy(author);
  await author.goto('/');
  await tab(author, '커뮤니티');
  await signupAndLogin(author, authorAccount);
  await createPost(author, originalTitle, '처음 작성한 교통 소식입니다.');
  await button(author, '글 수정').click();
  await label(author, '제목').fill(updatedTitle);
  await label(author, '내용').fill('수정한 교통 소식입니다.');
  await button(author, '수정 저장').click();
  await visible(heading(author, updatedTitle));
  await visible(edited(author));

  await label(author, '댓글 내용').fill('처음 작성한 교통 댓글입니다.');
  await button(author, '댓글 등록').click();
  await button(author, '댓글 수정').click();
  await button(author, '수정 저장').waitFor({ state: 'visible' });
  await label(author, '댓글 내용').fill(updatedComment);
  await button(author, '수정 저장').click();
  await visible(section(author).getByText(updatedComment, { exact: true }));
  await visible(edited(author).nth(1));
  assert.equal(await edited(author).count(), 2);
  assert.equal(await section(author).getByRole('button', { name: /삭제/ }).count(), 0);

  await reader.goto('/');
  await tab(reader, '커뮤니티');
  await signupAndLogin(reader, readerAccount);
  await button(reader, updatedTitle).click();
  await visible(heading(reader, updatedTitle));
  await visible(edited(reader).nth(1));
  assert.equal(await button(reader, '글 수정').count(), 0);
  assert.equal(await button(reader, '댓글 수정').count(), 0);
  await button(reader, '글 신고').click();
  await label(reader, '신고 사유').fill(reason);
  await button(reader, '신고 접수').click();
  await visible(reader.getByText('신고를 접수했습니다.', { exact: true }));

  await admin.goto('/admin');
  await visible(admin.getByText(version, { exact: true }));
  await admin.getByPlaceholder('비밀번호 입력', { exact: true }).fill(adminPassword);
  await button(admin, '관리자 로그인').click();
  await visible(admin.getByRole('heading', { name: /관리자 v4\.10 Beta/ }));
  const reportsTab = button(admin.getByRole('navigation', { name: '관리 메뉴' }), '신고 · 계정 차단 관리');
  const reportRequest = admin.waitForRequest(request => endpoint(request, 'community-admin'));
  await reportsTab.click();
  const authorization = (await reportRequest).headers().authorization;
  assert.match(authorization || '', /^Bearer [\w-]+\.[\w-]+$/);
  assert.equal(verifyAdminToken(authorization.slice('Bearer '.length), adminPassword), true);
  const report = admin.locator('article').filter({ hasText: reason });
  await visible(report);

  const policyPage = await createPage();
  await policyPage.goto('/privacy');
  for (const [width, height] of [[390, 844], [820, 1180], [1366, 850]]) {
    for (const [page, content] of [[reader, heading(reader, updatedTitle)], [admin, report], [policyPage, privacyHeading(policyPage)]]) {
      await page.setViewportSize({ width, height });
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        await page.locator(`html[data-theme="${colorScheme}"]`).waitFor({ state: 'attached' });
        await visible(content);
        await fits(page);
      }
    }
  }

  await section(reader).getByRole('button', { name: '사용자 차단', exact: true }).first().click();
  await hidden(heading(reader, updatedTitle));
  await createPost(reader, otherTitle, '신고자 계정의 글입니다.');
  await reader.reload();
  await tab(reader, '커뮤니티');
  await visible(button(reader, otherTitle));
  assert.equal(await button(reader, updatedTitle).count(), 0);

  await acceptDialog(admin, button(report, '계정 차단'), 'prompt', '위반 내용을 확인했습니다.');
  await visible(button(report, '차단 해제'));
  await acceptDialog(admin, button(report, '위반 글 삭제'), 'confirm');
  await hidden(button(report, '위반 글 삭제'));
  await button(report, '처리 완료').click();
  await hidden(button(report, '처리 완료'));
  await visible(report.getByText('처리 완료', { exact: true }));

  await author.reload();
  await tab(author, '커뮤니티');
  await visible(button(author, otherTitle));
  assert.equal(await button(author, updatedTitle).count(), 0);

  await button(reader, '내 계정').click();
  await label(reader, '탈퇴 비밀번호').fill(password);
  await acceptDialog(reader, button(reader, '회원 탈퇴'), 'confirm');
  await visible(reader.getByText('회원 탈퇴가 완료되었습니다.', { exact: true }));
  await visible(button(reader, '로그인하기'));
}
