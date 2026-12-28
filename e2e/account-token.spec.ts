import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { OPERATOR_CONTACT } from '../apps/server/src/legal/documents';
import { appOrigin, createAccount, TEST_PASSWORD, withE2eDb } from './account';

async function openLink(page: Page, link: string) {
  try {
    await page.goto(link);
  } catch {
    throw new Error('받은 링크의 계정 화면을 열지 못했습니다.');
  }
  await expect.poll(() => new URL(page.url()).hash === '').toBe(true);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
}
async function mobileLayout(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const controls = await page
    .locator('main input:not([type=file]), main label:has(input[type=file]), main button, main a')
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.getBoundingClientRect().width > 0)
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return { element: element.tagName, width: rect.width, height: rect.height };
        }),
    );
  expect(controls.filter((control) => control.width < 44 || control.height < 44)).toEqual([]);
}

test('메일 없이 가입하면 바로 로비로 가고 계정 화면에 인증 안내가 없다 (D-130, 375px)', async ({ page }) => {
  const email = `signup-${randomUUID()}@example.test`;
  try {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.goto('/signup');
    await mobileLayout(page);
    await page.getByLabel('이메일', { exact: true }).fill(email);
    await page.getByLabel('비밀번호', { exact: true }).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: '가입하기', exact: true }).click();
    await expect(page).toHaveURL('/lobby');
    expect(await withE2eDb((db) => db.accountToken.count({ where: { user: { email } } }))).toBe(0);
    await page.goto('/account');
    await expect(page.getByText(email, { exact: true })).toBeVisible();
    await expect(page.getByText('인증', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /인증 메일/ })).toHaveCount(0);
  } finally {
    await withE2eDb((db) => db.user.deleteMany({ where: { email } }));
  }
});

for (const width of [375, 1280])
  test(`비밀번호를 잊으면 운영자가 만든 링크로 새로 정한다 (D-130, ${width}px)`, async ({
    page,
    browser,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const email = await createAccount(page);
    const userId = await withE2eDb(
      async (db) => (await db.user.findUniqueOrThrow({ where: { email }, select: { id: true } })).id,
    );
    await page.context().clearCookies();
    await page.goto('/login');
    await page.getByRole('link', { name: '비밀번호를 잊었습니다' }).click();
    await expect(page.getByText(/가입한 이메일 주소로 운영자에게 메일을 보내 주세요/)).toBeVisible();
    await expect(page.getByRole('link', { name: OPERATOR_CONTACT })).toHaveAttribute(
      'href',
      `mailto:${OPERATOR_CONTACT}`,
    );
    await mobileLayout(page);
    await page.screenshot({ path: testInfo.outputPath(`password-help-${width}.png`), fullPage: true });

    const office = await browser.newContext({ baseURL: appOrigin(), viewport: { width, height: 900 } });
    let link: string;
    try {
      const desk = await office.newPage();
      const admin = await createAccount(desk);
      await withE2eDb((db) => db.user.update({ where: { email: admin }, data: { role: 'ADMIN' } }));
      await desk.goto('/admin/users');
      await desk.getByLabel('상세 조회할 사용자 UUID').fill(userId);
      await desk.getByRole('button', { name: '상세 조회' }).click();
      const box = desk.getByRole('region', { name: '비밀번호 재설정 링크' });
      await expect(box.getByRole('button', { name: '링크 만들기' })).toBeDisabled();
      await box.getByLabel('링크를 만드는 까닭').fill('가입한 주소에서 온 요청');
      await box.getByRole('button', { name: '링크 만들기' }).click();
      await expect(box.getByRole('status')).toContainText(email);
      // 메일을 쓰러 다른 창에 다녀와도 링크는 남는다.
      await desk.evaluate(() => window.dispatchEvent(new Event('blur')));
      await expect(desk.getByRole('heading', { name: '제재 이력' })).toHaveCount(0);
      link = await box.getByLabel('재설정 링크').inputValue();
      await mobileLayout(desk);
      await desk.screenshot({ path: testInfo.outputPath(`admin-reset-link-${width}.png`), fullPage: true });
      await box.getByRole('button', { name: '화면에서 지우기' }).click();
      await expect(box).toHaveCount(0);
    } finally {
      await office.close();
    }

    const password = 'changed-e2e-password-20261228';
    const change = async () => {
      await openLink(page, link);
      await page.getByLabel('새 비밀번호', { exact: true }).fill(password);
      await page.getByLabel('새 비밀번호 확인', { exact: true }).fill(password);
      await page.getByRole('button', { name: '비밀번호 바꾸기' }).click();
    };
    await change();
    await expect(page.getByRole('status')).toHaveText('비밀번호를 바꿨습니다. 새 비밀번호로 로그인하세요.');
    await change();
    await expect(page.getByRole('alert')).toHaveText('링크가 만료됐거나 이미 쓰였습니다. 새 링크를 요청하세요.');
    await page.getByRole('link', { name: '로그인', exact: true }).click();
    await page.getByRole('textbox', { name: '이메일', exact: true }).fill(email);
    await page.getByLabel('비밀번호', { exact: true }).fill(password);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await expect(page).toHaveURL(/\/lobby$/);
  });

test('토큰 없는 계정 경로는 로그인으로, 잘못된 링크는 재요청 경로로 보낸다', async ({ page }) => {
  await page.goto('/account');
  await expect(page).toHaveURL(/\/login\?next=%2Faccount$/);
  await page.goto('/verify-email');
  await expect(page).toHaveURL(/\/login\?next=%2Fverify-email$/);
  await page.goto('/reset-password#token=invalid');
  await expect(page.getByRole('alert')).toHaveText('재설정 링크를 다시 열거나 새로 받으세요.');
  expect(new URL(page.url()).hash === '').toBe(true);
  await page.getByRole('link', { name: '재설정 링크 새로 받기' }).click();
  await expect(page.getByRole('heading', { name: '비밀번호 재설정' })).toBeVisible();
});

test('로그인 실패 한도의 실제 남은 시간을 안내한다', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  const email = await createAccount(page);
  await page.context().clearCookies();
  await page.goto('/login');
  await mobileLayout(page);
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('wrong-password-20261028');
  async function submit() {
    const response = page.waitForResponse(
      (value) => value.request().method() === 'POST' && new URL(value.url()).pathname.includes('auth.login'),
    );
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    return response;
  }
  // 실패 누적과 차단 요청이 같은 15분 고정 창에 들어가도록 경계 직전에는 한 번 기다린다.
  const windowMs = 900_000;
  const startedAt = Date.now();
  const startingWindow = Math.floor(startedAt / windowMs);
  const remaining = (startingWindow + 1) * windowMs - startedAt;
  if (remaining <= 15_000) {
    await delay(remaining + 50);
    expect(Math.floor(Date.now() / windowMs), '대기 뒤 다음 로그인 제한 창이어야 합니다.').toBe(startingWindow + 1);
  }
  const loginWindow = Math.floor(Date.now() / windowMs);
  for (let attempt = 0; attempt < 5; attempt++) {
    expect((await submit()).status()).toBe(401);
    await expect(page.getByRole('alert')).toHaveText('이메일 또는 비밀번호가 맞지 않습니다');
  }
  await page.getByLabel('비밀번호', { exact: true }).fill(TEST_PASSWORD);
  expect(Math.floor(Date.now() / windowMs), '차단 요청 전에 로그인 제한 창이 바뀌었습니다.').toBe(loginWindow);
  const limited = await submit();
  expect(Math.floor(Date.now() / windowMs), '차단 응답 전에 로그인 제한 창이 바뀌었습니다.').toBe(loginWindow);
  expect(limited.status()).toBe(429);
  const retryAfter = Number(await limited.headerValue('retry-after'));
  expect(Number.isInteger(retryAfter) && retryAfter > 0).toBe(true);
  await expect(page.getByRole('alert')).toHaveText(`${retryAfter}초 뒤에 다시 요청하세요.`);
  await expect(page).toHaveURL('/login');
});
