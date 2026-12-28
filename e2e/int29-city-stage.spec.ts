import { expect, test } from '@playwright/test';
import { createAccount } from './account';
import { argsScreen, bandCommand, pickerRegion } from './commandPicker';
import { createGeneralByApi, e2eWorld, mine, mutate, newGeneralName, openFromMenu, stubPortraits } from './game';

// INT-29 D-106: 게임 화면의 첫 화면은 내 성 화면이다. 성 화면에만 맨 아래 명령 띠가 있고,
// 전체 지도로 가면 띠가 사라지고 예턴은 보기만 한다. 다시 성으로 돌아오면 띠가 돌아온다.
test('성 화면이 첫 화면이고 전체 지도와 오가며 명령 띠는 성 화면에만 있다', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await stubPortraits(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await createAccount(page);
  // 로컬에서 엔진이 도는 월드를 고를 때 INT29_WORLD로 넘긴다. 없으면 기본 시험 월드.
  const world = process.env.INT29_WORLD ?? (await e2eWorld(page));
  if (process.env.INT29_WORLD) {
    // san10 정식 프리셋 월드는 다섯 능력(합 275)으로 만든다.
    await mutate(page, 'general.create', {
      worldId: world,
      name: newGeneralName(),
      sex: 'MALE',
      leadership: 55,
      strength: 55,
      intel: 55,
      politics: 55,
      charm: 55,
      portraitId: null,
    });
    await expect.poll(async () => (await mine(page, world)).general, { timeout: 90_000 }).not.toBeNull();
  } else await createGeneralByApi(page, world);
  await page.goto(`/w/${world}`);

  const stage = page.getByTestId('map-stage');
  await expect(stage).toHaveAttribute('data-view', 'city');
  await expect(page.getByTestId('city-scene').or(page.getByTestId('camp-scene'))).toBeVisible();
  await expect(page.getByRole('region', { name: '축소 지도' })).toBeVisible();
  // 구역 이름패를 누르면 성 도면이 뜬다(진영 화면이면 구역이 없다).
  const districts = page.getByTestId('city-district');
  if (await districts.count()) {
    await expect(districts).toHaveCount(6);
    // 위 띠와 오른쪽 쪽지가 이름패를 가리지 않는다. 가리면 누르기가 실패한다.
    for (const key of ['camp', 'hall', 'homes', 'gate', 'market']) {
      await page.locator(`[data-testid="city-district"][data-district="${key}"]`).click();
      await expect(page.getByTestId('castle-window')).toBeVisible();
      await page.getByTestId('castle-window').getByRole('button', { name: '닫기' }).click();
    }
    await districts.first().click();
    const plan = page.getByTestId('castle-window');
    await expect(plan.getByRole('list', { name: /지을 수 있는 건물/ })).toBeVisible();
    // 아군 성이면 구역 갈피로 성 밖 자리까지 고른다. 재야 장수는 갈피가 없다.
    const field = plan.getByRole('button', { name: '들판', exact: true });
    if (await field.count()) {
      await field.click();
      await expect(plan.getByRole('list', { name: '성 밖에 지을 수 있는 건물' })).toBeVisible();
    }
    await page.screenshot({ path: testInfo.outputPath('castle.png') });
    await plan.getByRole('button', { name: '닫기' }).click();
  }
  const band = page.getByTestId('stage-band');
  await expect(band.getByRole('group', { name: '명령 분류' })).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: testInfo.outputPath('city.png') });

  await page.getByTestId('stage-view').click();
  await expect(stage).toHaveAttribute('data-view', 'overview');
  await expect(page.getByTestId('stage-band')).toHaveCount(0);
  await expect(page.getByRole('group', { name: '명령 분류' })).toHaveCount(0);
  await expect(page.getByLabel('내 예턴 앞 다섯 칸')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('overview.png') });

  await page.getByRole('button', { name: /^내 성으로/ }).click();
  await expect(stage).toHaveAttribute('data-view', 'city');
  await expect(page.getByTestId('stage-band').getByRole('group', { name: '명령 분류' })).toBeVisible();

  // 명령 입력 화면을 연 채 전용 창으로 돌아가면 입력 화면을 닫는다. 창 뒤에서 명령을 저장하지 못한다.
  await openFromMenu(page, '기록');
  await page.getByRole('button', { name: '창 닫기' }).click();
  await expect(page.getByTestId('stage-page')).toHaveCount(0);
  const move = await bandCommand(pickerRegion(page), '이동');
  await move!.click();
  await expect(argsScreen(page)).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('stage-page')).toBeVisible();
  await expect(argsScreen(page)).toHaveCount(0);
  await page.getByRole('button', { name: '창 닫기' }).click();

  // 전체 지도에서 내 예턴을 열면 성 화면으로 돌아와 고친다(D-106).
  await page.getByTestId('stage-view').click();
  await expect(stage).toHaveAttribute('data-view', 'overview');
  await openFromMenu(page, '내 예턴');
  await expect(page.getByTestId('stage-page')).toBeVisible();
  await expect(stage).toHaveAttribute('data-view', 'city');
});
