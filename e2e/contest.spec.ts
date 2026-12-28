import { TICKS_PER_MONTH } from '../packages/rules/src/index';
import { expect, test } from '@playwright/test';
import { createAccount, withE2eDb } from './account';
import { createGeneralByApi, e2eWorld, stubPortraits } from './game';

// INT-32 토너먼트, 베팅, 자원 경매. 실제 서버, 엔진, DB로 두 계정이 함께 쓴다.
test.describe.configure({ timeout: 150_000 });

test('INT-32 쌀을 경매에 내놓으면 다른 장수가 입찰하고 두 화면에 같은 값이 보인다', async ({ page, browser }, info) => {
  await stubPortraits(page);
  await createAccount(page);
  const world = await e2eWorld(page);
  await createGeneralByApi(page, world);
  // 원작처럼 시작한 뒤 3개월이 지나야 매물을 올린다. 월드 설정은 엔진이 지키므로 공용 월드(2분 턴)의 시간이 가기를 기다린다.
  test.setTimeout(600_000);
  await expect
    .poll(
      () =>
        withE2eDb(
          async (db) => (await db.world.findUniqueOrThrow({ where: { id: world } })).clockTick >= 3 * TICKS_PER_MONTH,
        ),
      { timeout: 420_000, intervals: [2_000] },
    )
    .toBe(true);
  const other = await browser.newContext({ baseURL: info.project.use.baseURL });
  try {
    const buyer = await other.newPage();
    await stubPortraits(buyer);
    await createAccount(buyer);
    const bidder = await createGeneralByApi(buyer, world);

    await page.goto(`/w/${world}/auction`);
    await expect(page.getByRole('heading', { level: 1, name: '경매장' })).toBeVisible();
    await page.getByLabel('수량 (쌀)').fill('100');
    await page.getByLabel('시작가 (금)').fill('60');
    await page.getByLabel('마감가 (금)').fill('200');
    await page.getByRole('button', { name: '경매 열기' }).click();
    await expect(page.getByText('경매를 열었습니다.')).toBeVisible({ timeout: 40_000 });
    const mine = page.getByRole('row').filter({ hasText: '쌀 100' }).filter({ hasText: '나' });
    await expect(mine).toHaveCount(1);
    const lot = (await mine.getByRole('button', { name: /번, 쌀 100$/ }).textContent())!.trim();

    await buyer.goto(`/w/${world}/auction`);
    await buyer.getByRole('button', { name: lot, exact: true }).click();
    // 갓 만든 장수는 금이 1,000이라 입찰한 뒤 남길 금이 모자란다. 이유를 보여 주고, 금이 생기면 부를 수 있다.
    await buyer.getByRole('button', { name: '입찰 (사용 불가)' }).click();
    // 1분 턴 월드라 월 정산이 겹칠 수 있다. 정산 중이면 화면이 2초마다 다시 읽어 진짜 이유로 바뀐다.
    await expect(buyer.getByRole('note')).toContainText('1,000을 남겨야', { timeout: 40_000 });
    await withE2eDb((db) =>
      db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "World" WHERE id = ${world} FOR UPDATE`;
        await tx.general.updateMany({ where: { worldId: world, id: bidder.id }, data: { gold: 5_000 } });
      }),
    );
    await buyer.reload();
    await buyer.getByRole('button', { name: lot, exact: true }).click();
    await buyer.getByLabel('입찰가 (금)').fill('70');
    await buyer.getByRole('button', { name: '입찰', exact: true }).click();
    await expect(buyer.getByText(/경매에 70을 불렀습니다\./)).toBeVisible({ timeout: 40_000 });

    await page.reload();
    const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: lot, exact: true }) });
    await expect(row).toContainText(bidder.name);
    await expect(row).toContainText('70');
    // 긴 화면은 창 안에서 내려 읽는다. 페이지 자체는 길어지지 않는다.
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: 'test-results/int32-auction.png' });
  } finally {
    await other.close();
  }
});

test('INT-32 토너먼트 다섯 화면이 열리고 자동 신청이 새로고침 뒤에도 남는다', async ({ page }) => {
  await stubPortraits(page);
  await createAccount(page);
  const world = await e2eWorld(page);
  await createGeneralByApi(page, world);
  await page.goto(`/w/${world}/tournament`);
  const auto = page.getByRole('checkbox', { name: /자동 신청/ });
  const before = await auto.isChecked();
  await auto.click();
  await expect(page.getByText(before ? '자동 신청을 껐습니다.' : '자동 신청을 켰습니다.')).toBeVisible({
    timeout: 40_000,
  });
  await page.reload();
  await expect(auto).toBeChecked({ checked: !before });
  await page.screenshot({ path: 'test-results/int32-tournament.png', fullPage: true });
  const tabs = page.getByRole('navigation', { name: '토너먼트 화면' });
  for (const name of ['우승 베팅', '국가 베팅', '토너먼트 랭킹', '지난 대회', '대회']) {
    await tabs.getByRole('link', { name, exact: true }).click();
    await expect(tabs.getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
    // 머리와 탭 말고 탭의 내용까지 그려진 뒤에 본다. 불러오는 중이거나 실패한 화면은 넘기지 않는다.
    const content = page
      .locator('section:has(> nav[aria-label="토너먼트 화면"]) > *:not(nav):not(:first-child)')
      .first();
    await expect(content).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/불러오는 중/)).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByText(/불러오지 못했습니다/)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});
