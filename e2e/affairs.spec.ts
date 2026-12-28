import { expect, test } from '@playwright/test';
import { createAccount, withE2eDb } from './account';
import { createGeneralByApi, e2eWorld, placeGeneral } from './game';

// INT-32 새 기능의 화면 시험: 신상, 설문, 군주 업무 위임, 추방, 월드 신청, 지난 플레이 기록.
test.describe.configure({ timeout: 180_000 });

const makeAdmin = (email: string) => withE2eDb((db) => db.user.update({ where: { email }, data: { role: 'ADMIN' } }));

test('AC-INT-32-6 신상에서 휴가를 내면 엔진이 처리한 상태를 다시 보여 준다', async ({ page }) => {
  await createAccount(page);
  const world = await e2eWorld(page);
  const me = await createGeneralByApi(page, world);
  await page.goto(`/w/${world}/affairs`);
  await expect(page.getByRole('heading', { name: me.name, level: 2 })).toBeVisible();
  await page.getByRole('button', { name: '휴가 내기' }).click();
  await expect(page.getByTestId('stage-page').getByText('휴가를 냈습니다.')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('휴가 중입니다. 다시 활동하면 휴가가 끝납니다.')).toBeVisible();
  // 유산이 모자란 일은 까닭을 보이고 누를 수 없다.
  await expect(page.getByRole('button', { name: '무작위 유니크 사기' })).toHaveAttribute('data-unavailable', 'true');
});

test('AC-INT-32-6 운영자가 연 설문에 투표하고 의견을 남긴다', async ({ page }) => {
  const email = await createAccount(page);
  const world = await e2eWorld(page);
  await createGeneralByApi(page, world);
  await makeAdmin(email);
  const title = `설문 ${Date.now()}`;
  await page.goto(`/w/${world}/survey`);
  await page.getByRole('button', { name: '새 설문' }).click();
  const form = page.getByRole('form', { name: '새 설문' });
  await form.getByLabel('제목').fill(title);
  await form.getByLabel('항목 (한 줄에 하나씩)').fill('찬성\n반대');
  await form.getByRole('button', { name: '설문 열기' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.getByRole('radio', { name: '찬성' }).check();
  await page.getByRole('button', { name: '투표', exact: true }).click();
  await expect(page.getByText('투표를 마쳤습니다.')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('1표 (100.0%)')).toBeVisible();
  await page.getByLabel('의견', { exact: true }).last().fill('좋은 생각입니다.');
  await page.getByRole('button', { name: '남기기' }).click();
  await expect(page.getByRole('list', { name: '의견' }).getByText('좋은 생각입니다.')).toBeVisible();
});

test('AC-INT-32-6 군주가 업무를 맡기고 소속 장수를 내보낸다', async ({ page }) => {
  await createAccount(page);
  const world = await e2eWorld(page);
  const me = await createGeneralByApi(page, world);
  const { nation, target } = await withE2eDb(async (db) => {
    // 군주가 사람인 나라는 다른 시험이 쓰므로 건드리지 않는다.
    const human = await db.general.findMany({
      where: { worldId: world, userId: { not: null }, nationId: { not: null } },
      select: { nationId: true },
    });
    const nation = await db.nation.findFirstOrThrow({
      where: {
        worldId: world,
        capitalCityKey: { not: null },
        id: { notIn: human.map(({ nationId }) => nationId!) },
        generals: { some: { officerLevel: 1, userId: null, removedAt: null } },
      },
      orderBy: { id: 'desc' },
    });
    const target = await db.general.findFirstOrThrow({
      where: { worldId: world, nationId: nation.id, officerLevel: 1, userId: null, removedAt: null },
      orderBy: { id: 'asc' },
    });
    return { nation, target };
  });
  await placeGeneral(world, me.id, { nationId: nation.id, officerLevel: 12, cityKey: nation.capitalCityKey! });

  await page.goto(`/w/${world}/nation/${nation.id}`);
  await page.getByText('군주 업무 위임').click();
  const duties = page.getByRole('group', { name: '맡길 업무' });
  await duties.getByRole('checkbox', { name: '세율과 지급률 조정' }).click();
  await duties.getByRole('button', { name: '저장' }).click();
  await expect
    .poll(
      () =>
        withE2eDb((db) =>
          db.inputEvent.findFirst({
            where: { worldId: world, generalId: me.id, kind: 'nation.setDelegation' },
            select: { status: true },
          }),
        ),
      { timeout: 60_000 },
    )
    .toMatchObject({ status: 'APPLIED' });

  await page.goto(`/w/${world}/nation/personnel`);
  await page.getByRole('button', { name: `${target.name} 추방` }).click();
  await page.getByRole('button', { name: '추방 확인' }).click();
  await expect
    .poll(
      () =>
        withE2eDb((db) =>
          db.general.findUniqueOrThrow({
            where: { worldId_id: { worldId: world, id: target.id } },
            select: { nationId: true },
          }),
        ),
      { timeout: 60_000 },
    )
    .toEqual({ nationId: null });
  await expect(page.getByRole('button', { name: `${target.name} 추방` })).toHaveCount(0);
});

test('AC-INT-32-6 새 월드를 신청하고 거둔다', async ({ page }) => {
  const email = await createAccount(page);
  await withE2eDb((db) => db.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } }));
  await page.goto('/proposals');
  const name = `신청 월드 ${Date.now()}`;
  await page.getByLabel('월드 이름').fill(name);
  await page.getByRole('button', { name: '신청하기' }).click();
  await expect(page.getByText('신청했습니다.')).toBeVisible();
  const card = page.getByRole('listitem').filter({ hasText: name });
  await card.getByRole('button', { name: '거두기' }).click();
  await expect(page.getByText('신청을 거뒀습니다.')).toBeVisible();
});

test('AC-INT-32-6 끝난 월드가 없는 계정에는 지난 기록이 비어 있다고 알린다', async ({ page }) => {
  await createAccount(page);
  await page.goto('/account/plays');
  await expect(page.getByRole('heading', { name: '지난 플레이 기록' })).toBeVisible();
  await expect(page.getByText('아직 끝난 월드가 없습니다')).toBeVisible();
});
