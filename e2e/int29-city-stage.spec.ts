import { expect, test, type Locator, type Page } from '@playwright/test';
import { createAccount } from './account';
import { argsScreen, bandCommand, pickerRegion } from './commandPicker';
import {
  createGeneralByApi,
  e2eWorld,
  mine,
  mutate,
  newGeneralName,
  openFromMenu,
  openGameMenu,
  stubPortraits,
} from './game';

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

// INT-32: 메뉴 창과 연결 알림은 다른 단추와 글자를 덮지 않는 자리에 선다. 화면 크기마다 자리로 잰다.
async function expectApart(page: Page, front: Locator, others: Record<string, Locator>) {
  const box = (await front.boundingBox())!;
  const screenSize = page.viewportSize()!;
  expect(box.x, '왼쪽이 화면 안').toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, '오른쪽이 화면 안').toBeLessThanOrEqual(screenSize.width);
  expect(box.y + box.height, '아래가 화면 안').toBeLessThanOrEqual(screenSize.height);
  for (const [name, other] of Object.entries(others)) {
    const b = await other.first().boundingBox();
    if (!b) throw new Error(`${name}이 화면에 없다`);
    // 테두리끼리 맞닿는 1px은 겹친 것으로 보지 않는다.
    const apart =
      box.x + box.width <= b.x + 1 ||
      b.x + b.width <= box.x + 1 ||
      box.y + box.height <= b.y + 1 ||
      b.y + b.height <= box.y + 1;
    expect(apart, `${name}을 덮는다 ${JSON.stringify({ box, b })}`).toBe(true);
  }
}

test('메뉴 창과 연결 알림이 다른 단추를 덮지 않는다', async ({ page }) => {
  test.setTimeout(300_000);
  await stubPortraits(page);
  await createAccount(page);
  const world = await e2eWorld(page);
  await createGeneralByApi(page, world);
  // 턴 진행이 늦는다는 알림을 띄운다. 알림이 가장 길 때의 자리를 본다.
  await page.route(/world\.summary/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/"engineStale":(null|false)/g, '"engineStale":true');
    await route.fulfill({ response, body });
  });
  for (const size of [
    { width: 1440, height: 900 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(size);
    await page.goto(`/w/${world}`);
    const band = page.getByTestId('stage-band').getByRole('group', { name: '명령 분류' });
    await expect(band).toBeVisible({ timeout: 30_000 });
    await page.locator('button[aria-controls="stage-menu"]').click();
    await expectApart(page, page.locator('#stage-menu'), {
      '명령 띠': band,
      '전체 지도 단추': page.getByTestId('stage-view'),
      '장수 목록': page.getByTestId('stage-rail'),
    });
    await page.goto(`/w/${world}/records`);
    const window = page.getByTestId('stage-page');
    await expect(window).toBeVisible();
    const notice = page.getByTestId('stage-notices');
    await expect(notice.locator(':scope > *').first()).toBeVisible();
    // 휴대폰 화면에는 도시 띠가 없다.
    const city = size.width >= 900 ? { '도시 띠': page.getByTestId('stage-city') } : {};
    await expectApart(page, notice, { 창: window, ...city });
  }
  // 좁은 세로 창. 연결 알림이 둥근 메뉴와 창을 가리지 않는다.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/w/${world}/records`);
  const notice = page.getByTestId('stage-notices');
  await expect(notice.locator(':scope > *').first()).toBeVisible({ timeout: 30_000 });
  await expectApart(page, notice, {
    창: page.getByTestId('stage-page'),
    '둥근 메뉴': page.getByTestId('stage-dock').getByRole('button').first(),
  });
  // 창을 넓히면 성 그림이 처음부터 넓은 창으로 연 자리에 선다.
  const scrolled = () =>
    page
      .getByTestId('city-district')
      .first()
      .evaluate((tag) => {
        for (let at = tag.parentElement; at; at = at.parentElement)
          if (at.scrollWidth > at.clientWidth + 200) return Math.round(at.scrollLeft);
        return null;
      });
  await page.setViewportSize({ width: 890, height: 960 });
  await page.goto(`/w/${world}`);
  await expect(page.getByTestId('city-district')).toHaveCount(6, { timeout: 30_000 });
  await page.setViewportSize({ width: 946, height: 960 });
  await expect(page.getByTestId('stage-rail')).toBeVisible();
  const widened = await scrolled();
  expect(widened, '성 그림 자리').not.toBeNull();
  await page.reload();
  await expect(page.getByTestId('city-district')).toHaveCount(6, { timeout: 30_000 });
  expect(await scrolled(), '성 그림 자리').toBe(widened);
  // 알림이 가장 많을 때를 본다. 태수의 인사부 링크와 발령 제안은 누를 수 있어서 구역 패를 가리면 안 된다.
  // 한 요청에 여러 조회가 묶여 오므로 제 칸을 찾아 바꾼다.
  let sanctioned = false;
  await page.route(/home\.get|offers\.mine|world\.summary|sanction\.mine/, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { result?: { data: unknown } }[] | { result?: { data: unknown } };
    const names = decodeURIComponent(new URL(route.request().url()).pathname).split('/').at(-1)!.split(',');
    for (const [index, name] of names.entries()) {
      const result = (Array.isArray(body) ? body[index] : body)?.result;
      if (!result) continue;
      if (name === 'home.get') Object.assign(result.data as object, { pendingCityOfficeRequests: 1 });
      if (name === 'world.summary') Object.assign(result.data as object, { engineStale: true });
      if (name === 'sanction.mine' && sanctioned) result.data = [{ worldId: world, reason: '시험', expiresAt: null }];
      if (name === 'offers.mine')
        result.data = [
          {
            id: 'offer',
            issuer: { generalId: 1, name: '조조' },
            targetCity: { cityKey: 1, name: '낙양' },
            expires: { year: 191, month: 4, monthsLeft: 1 },
            rejectCost: { dedicationPercent: 10, dedication: 5 },
            respond: { ok: true },
          },
        ];
    }
    await route.fulfill({ response, json: body });
  });
  // 최근 명령 줄도 있는 채로 본다. 알림이 있는 동안은 접히고 예턴 창을 열면 보인다.
  await page.addInitScript((commandKey) => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      return key.startsWith('opensamguk.recentCommands.')
        ? JSON.stringify([{ commandKey, args: {} }])
        : read.call(this, key);
    };
  }, 'farm');
  const recent = page.getByTestId('stage-band').getByRole('group', { name: '최근 넣은 명령' });
  // 낮고 좁은 창. 쌓인 구역 패의 맨 아래 것이 명령 띠에 가리지 않고, 가로 창에서는 여섯 패를 모두 누를 수 있다.
  for (const [width, height] of [
    [375, 400],
    [375, 560],
    [844, 390],
    [568, 320],
    [530, 320],
    [800, 280],
    [530, 280],
    [500, 280],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/w/${world}`);
    const signs = page.getByTestId('stage-band').getByRole('group', { name: '명령 분류' });
    await expect(signs).toBeVisible({ timeout: 30_000 });
    const band = (await page.getByTestId('stage-band').boundingBox())!;
    expect(band.height, '명령 띠 높이').toBeGreaterThan(40);
    const tags = page.getByTestId('city-district');
    await expect(tags).toHaveCount(6);
    for (const tag of await tags.all()) {
      const box = (await tag.boundingBox())!;
      expect(box.y + box.height, '구역 패 아래').toBeLessThanOrEqual(band.y + 1);
      if (width > height) await tag.click({ trial: true });
    }
    await expect(notice.getByRole('link', { name: /관직 요청 1건/ })).toBeVisible();
    const lines = notice.locator(':scope > *:visible');
    await expect(lines).toHaveCount(height < (width < height ? 560 : 320) ? 1 : 3);
    for (const line of await lines.all())
      for (const tag of await tags.all()) await expectApart(page, line, { '구역 패': tag });
    await expectApart(page, notice, {
      '명령 띠': page.getByTestId('stage-band'),
      '둥근 메뉴': page.getByTestId('stage-dock'),
    });
    await expect(recent).toBeHidden();
    if (width < height) continue;
    const status = await page.getByTestId('stage-status').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(status, '날짜 띠에서 넘친 폭').toBeLessThanOrEqual(1);
    // 위로 펼친 세부 명령은 알림보다 위에 있어 모두 누를 수 있다. 가장 좁은 폭에서 본다.
    for (const sign of width === 530 ? await signs.getByRole('button').all() : []) {
      await sign.click();
      const items = page
        .getByTestId('stage-band')
        .getByRole('group', { name: /세부 명령$/ })
        .getByRole('button');
      await expect(items.first()).toBeVisible();
      for (const item of await items.all()) await item.click({ trial: true, timeout: 5_000 });
      await sign.click();
    }
    // 좁은 가로 창은 장수 목록이 얼굴만 남는다. 얼굴로 자주 쓰는 명령을 연다.
    const face = page
      .getByTestId('stage-rail')
      .getByRole('button', { name: /에게 가기/ })
      .first();
    const faceBox = (await face.boundingBox())!;
    expect(Math.min(faceBox.width, faceBox.height), '얼굴 크기').toBeGreaterThanOrEqual(44);
    await face.click();
    const quick = page.getByTestId('stage-quick').getByRole('button');
    await expect(quick).toHaveCount(6);
    for (const item of await quick.all()) await item.click({ trial: true });
    // 아주 낮은 창은 자주 쓰는 명령이 둥근 메뉴 위층이라 서로 떨어져 있어야 한다.
    if (height < 320)
      for (const medal of await page.getByTestId('stage-dock').getByRole('button').all())
        await medal.click({ trial: true, timeout: 5_000 });
    // 예턴 창과 그 안의 군사 조언은 장수 목록의 예턴 단추로 연다.
    await page.getByRole('button', { name: '자주 쓰는 명령 닫기' }).click();
    // 자주 쓰는 명령과 전체 메뉴는 하나만 열린다.
    await face.click();
    await openGameMenu(page);
    await expect(quick).toHaveCount(0);
    await page.locator('#stage-menu').getByRole('link').first().click({ trial: true });
    // 메뉴를 연 채 예턴을 열면 메뉴가 접혀 예턴 창을 가리지 않는다.
    await page.getByTestId('stage-rail').getByRole('button', { name: /예턴/ }).click();
    await expect(page.locator('#stage-menu')).toHaveCount(0);
    await page.getByRole('button', { name: '내 예턴 판 닫기' }).click({ trial: true });
    await expect(page.getByTestId('military-advice')).toBeVisible();
    await expect(recent).toBeVisible();
  }
  // 전체 지도에서도 알림이 둥근 메뉴를 가리지 않는다. 도시 창의 '지도에서 보기'와 같은 주소로 연다.
  for (const [width, height] of [
    [375, 440],
    [375, 812],
    [530, 320],
    [530, 280],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/w/${world}`);
    await page.goto(`/w/${world}#overview`);
    await page.reload();
    await expect(page.getByTestId('map-stage')).toHaveAttribute('data-view', 'overview', { timeout: 30_000 });
    const request = notice.getByRole('link', { name: /관직 요청 1건/ });
    await request.click({ trial: true, timeout: 10_000 });
    for (const medal of await page.getByTestId('stage-dock').getByRole('button').all()) {
      await medal.click({ trial: true, timeout: 5_000 });
      await expectApart(page, request, { '둥근 메뉴': medal });
    }
  }
  // 이용 제한도 카드 대신 한 줄로 보이고, 눌러 연 내 정보 창에서 사유를 읽는다.
  sanctioned = true;
  for (const [width, height] of [
    [375, 400],
    [660, 700],
    [700, 320],
    [530, 280],
    [466, 280],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/w/${world}`);
    const link = notice.getByRole('link', { name: '이용 제한 확인' });
    await expect(link).toBeVisible({ timeout: 30_000 });
    await expect(notice.locator(':scope > *:visible')).toHaveCount(height < (width < height ? 560 : 320) ? 1 : 4);
    expect((await link.boundingBox())!.width, '이용 제한 링크 폭').toBeGreaterThanOrEqual(80);
    const tags = page.getByTestId('city-district');
    await expect(tags).toHaveCount(6);
    for (const line of await notice.locator(':scope > *:visible').all())
      for (const tag of await tags.all()) await expectApart(page, line, { '구역 패': tag });
    await link.click();
    await expect(page.getByTestId('stage-page').getByRole('status', { name: '이 월드의 이용 제한' })).toBeVisible();
  }
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
