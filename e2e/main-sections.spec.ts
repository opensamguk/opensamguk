import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { expect as baseExpect, test } from '@playwright/test';
import { createAccount, e2eDatabaseUrl, withE2eDb } from './account';
import { holdLease, openFromMenu, openGameMenu, openOverview, openPanel, openTurns, query } from './game';
import { cleanupHeldWorld } from './heldWorldCleanup';
import { loadInitialWorldFromDb } from '../apps/engine/src/world/resources';
import { saveFixtureWorld } from './worldFixture';
import { controlClock } from '../apps/engine/src/world/clock';
import { TurnLoop } from '../apps/engine/src/turnLoop';
import type { WorldMap } from '../apps/web/src/game/types';
import { findCommand, pickerRegion, putPicked } from './commandPicker';

// T3-10 · AC-M3-08·M1-19·M1-07·INT-10·INT-11과 D-131의 창 이동 회귀 검사.
// 실제 API·PostgreSQL과 정식 191년 판을 쓴다. 전체 반응형 AC의 완료 판정은 별도다.
let ownWorld: string | undefined;
let ownEmail: string | undefined;
let hold: Awaited<ReturnType<typeof holdLease>> | undefined;
const executions = new Set<Promise<unknown>>();
test.use({ actionTimeout: 15_000 });
// 이 시험은 장수 491명 정식 191년 월드를 쓴다. 첫 문서, 새로고침, 저장처럼 서버 응답을 기다리는 단계가 로컬과 바쁜 CI에서
// 기본 10초를 자주 넘겨, 그때마다 다른 단계에서 떨어졌다(PR #683 머지 대기열 세 번, 로컬 main 코드 다섯 번 중 다섯 번).
// 이 파일의 기대 시간을 20초로 둔다.
const expect = baseExpect.configure({ timeout: 20_000 });

test.afterEach(async ({ page }) => {
  const errors: unknown[] = [];
  try {
    await page.close();
  } catch (error) {
    errors.push(error);
  }
  // 본문이 실패해도 오류를 남긴다. 시간 초과 때도 페이지를 닫은 뒤 진행 중인 본문이 끝날 때까지 기다린다.
  for (const result of await Promise.allSettled([...executions]))
    if (result.status === 'rejected') errors.push(result.reason);
  executions.clear();
  let worldDeleted = false;
  if (hold) {
    try {
      await cleanupHeldWorld(hold, e2eDatabaseUrl());
      worldDeleted = true;
    } catch (error) {
      errors.push(error);
    }
  } else if (ownWorld) errors.push(new Error('실행권을 확보하지 못한 시험 월드를 보존합니다.'));
  if (ownEmail) {
    if (!ownWorld || worldDeleted) {
      try {
        await withE2eDb((db) => db.user.deleteMany({ where: { email: ownEmail } }));
      } catch (error) {
        errors.push(error);
      }
    } else errors.push(new Error('보존한 시험 월드의 계정도 함께 보존합니다.'));
  }
  hold = undefined;
  ownWorld = ownEmail = undefined;
  if (errors.length) throw new AggregateError(errors, '창 이동 시험 본문, 페이지, 실행권, DB 정리 실패');
});

test('정식191년 성 화면에서 판, 예턴, 전용 화면, 전체 지도를 오가고 30초 재조회가 지나도 초안과 고른 칸이 남는다', async ({
  page,
}, info) => {
  // 단계별 기대 시간을 20초로 늘린 만큼 전체 한도도 늘린다.
  test.setTimeout(300_000);
  const execution = (async () => {
    ownWorld = (
      await withE2eDb(async (db) => {
        const initial = await loadInitialWorldFromDb(db, {
          scenario: 'integration191',
          map: 'integration',
          statRules: 'five-stats',
          portraitMap: '191-map',
          seed: 'main-sections-191',
        });
        expect(initial.generals).toHaveLength(491);
        expect(initial.nations).toHaveLength(21);
        return saveFixtureWorld(db, initial, { name: '창 이동 정식191', turnTermMinutes: 60, endYear: 201 });
      })
    ).worldId;
    hold = await holdLease(ownWorld);
    await controlClock(hold.db, ownWorld, 'start');
    ownEmail = `main-sections-${randomUUID()}@example.test`;
    await createAccount(page, ownEmail);
    await page.setViewportSize({ width: 1440, height: 900 });
    const mainPath = `/w/${ownWorld}`;
    await page.goto(mainPath);
    // 장수가 없으면 공개 지도와 장수 만들기 안내가 보인다.
    await expect(page.getByTestId('stage-notices').getByText('이 월드에 내 장수가 없습니다')).toBeVisible();
    await page.getByTestId('stage-notices').getByRole('link', { name: '장수 만들기', exact: true }).click();
    await expect(page.getByRole('spinbutton')).toHaveCount(5);
    await page.getByLabel('이름', { exact: true }).fill('영역장수');
    // 성별은 늘 필수다(가문 규칙 상시, D-104).
    await page.getByRole('radio', { name: '남', exact: true }).check();
    await page.getByRole('button', { name: '장수 만들기', exact: true }).click();
    await expect
      .poll(() =>
        hold!.db.inputEvent.count({ where: { worldId: ownWorld, kind: 'general.create', status: 'PENDING' } }),
      )
      .toBe(1);
    expect(hold.lost).toBeUndefined();
    await new TurnLoop(hold.db, hold.lease).advanceTo(0);
    await expect(page.getByRole('heading', { level: 1, name: '군략도', exact: true })).toBeVisible();
    const stage = page.getByTestId('map-stage');
    const editor = await openTurns(page);
    // 장수를 만들기 전에 받은 예턴 조회는 "없음"이다. 30칸은 10초마다 다시 받는 조회에서 뜬다.
    await expect(editor.locator('tr[data-slot]')).toHaveCount(30);
    const map = await query<WorldMap>(page, 'world.map', { worldId: ownWorld });
    expect(map.operationalMap).not.toBeNull();
    expect(map.nations).toHaveLength(21);
    const actor = await hold.db.general.findFirstOrThrow({ where: { worldId: ownWorld, user: { email: ownEmail } } });
    const enemy = map.cities.find(
      (city) => city.nationId !== null && city.nationId !== actor.nationId && city.key !== actor.cityKey,
    )!;

    // 직접 고른 30번 칸에 넣고 저장하지 않는다.
    const draft = editor.getByTestId('draft-state');
    const last = editor.locator('tr[data-slot="30"]');
    await last.click();
    await findCommand(pickerRegion(page), '농지 개간');
    await putPicked(page, '30번 칸에 넣기');
    await expect(draft).toHaveText('저장하지 않은 편집 1건');
    await editor.evaluate((node) => Object.assign(window, { __editor: node }));
    const kept = async () => {
      await openTurns(page);
      // 창을 오가는 동안 편집기를 다시 만들지 않는다.
      expect(await editor.evaluate((node) => node === (window as unknown as { __editor: Element }).__editor)).toBe(
        true,
      );
      await expect(draft).toHaveText('저장하지 않은 편집 1건');
      await expect(last).toContainText('농지 개간');
      await expect(last).toHaveAttribute('aria-selected', 'true');
    };

    // 창 자리는 하나다. 어느 창을 열어도 장수 목록과 메뉴 단추는 제자리에 있고 예턴은 그대로 남는다.
    const fixed = async () => ({
      rail: await page.getByTestId('stage-rail').boundingBox(),
      dock: await page.getByTestId('stage-dock').boundingBox(),
    });
    const measurements = [];
    for (const [width, height] of [
      [844, 390],
      [1024, 768],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      const place = await fixed();
      for (const name of ['장수', '국가', '도시', '기록'] as const) {
        await openPanel(page, name);
        await expect(editor).toBeHidden();
        expect(await fixed()).toEqual(place);
      }
      for (const name of ['외교', '휘하와 부곡', '기록', '전투 시뮬레이터']) {
        // 휴대폰에서는 전용 화면이 창 자리를 다 쓰므로 닫고 다음 화면을 연다.
        if (width === 844 && (await page.getByTestId('stage-page').count())) await page.keyboard.press('Escape');
        await openFromMenu(page, name);
        await expect(page.getByTestId('stage-page')).toBeFocused();
        await expect(page.locator('#stage-menu')).toHaveCount(0);
        expect(await fixed()).toEqual(place);
      }
      // Esc로 닫으면 성 화면이고, 초점은 창을 연 [전체] 단추로 돌아온다.
      await page.keyboard.press('Escape');
      await expect(page).toHaveURL(new RegExp(`${mainPath}$`));
      await expect(page.locator('button[aria-controls="stage-menu"]')).toBeFocused();
      await kept();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const sizes = await page
        .getByTestId('stage-dock')
        .getByRole('button')
        .evaluateAll((buttons) =>
          buttons.map((button) => {
            const rect = button.getBoundingClientRect();
            return { label: button.textContent, width: rect.width, height: rect.height };
          }),
        );
      expect(sizes).toHaveLength(5);
      expect(sizes.filter((size) => size.width < 44 || size.height < 44)).toEqual([]);
      measurements.push({ width, height, sizes, ...place });
      await page.screenshot({ path: info.outputPath(`main-sections-${width}.png`) });
    }

    // 전체 지도에서 남의 도시를 고르면 주소와 도시 판만 바뀐다. 전용 화면에 다녀와도 고른 도시가 남는다.
    const base = `${new URL(page.url()).origin}${mainPath}?city=${enemy.key}`;
    const city = page.locator('aside[aria-labelledby="stage-left-title"]');
    const publicCity = city.locator(`[data-city-key="${enemy.key}"][data-visibility="public"]`);
    const world = await openOverview(page);
    await world.locator(`[data-city-key="${enemy.key}"]`).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(base);
    await expect(publicCity).toBeVisible();
    await expect(city.getByRole('meter')).toHaveCount(0);
    await openFromMenu(page, '기록');
    await expect(page.getByRole('heading', { level: 1, name: '기록: 내 장수', exact: true })).toBeVisible();
    const recordsUrl = page.url();
    await page.getByRole('button', { name: '창 닫기', exact: true }).click();
    await expect(page).toHaveURL(base);
    await page.goBack();
    await expect(page).toHaveURL(recordsUrl);
    await page.goForward();
    await expect(page).toHaveURL(base);
    await page.getByTestId('stage-view').click();
    await expect(stage).toHaveAttribute('data-view', 'city');
    await kept();

    // 다른 화면이 주는 주소 끝표로 들어오면 그 판이 열린다. 새 문서에서도 초안과 고른 칸은 남는다.
    await page.goto(`${base}#main-records`);
    await page.reload();
    await expect(city.getByRole('heading', { level: 2, name: '기록', exact: true })).toBeVisible();
    await page.goto(`${base}#main-commands`);
    await page.reload();
    await expect(editor).toBeVisible();
    await editor.evaluate((node) => Object.assign(window, { __editor: node }));
    await kept();

    // 10초 주기 재조회가 여러 번 지나도 초안과 선택, 입력 초점을 유지한다.
    const search = pickerRegion(page).getByLabel('명령 찾기');
    await search.focus();
    const turnsRefresh = page.waitForResponse((response) => response.url().includes('turns.get') && response.ok());
    await Promise.all([turnsRefresh, new Promise((resolve) => setTimeout(resolve, 31_000))]);
    await expect(search).toBeFocused();
    await kept();

    // 예턴 전용 화면은 성 화면의 예턴 창과 같은 초안을 쓴다. 한쪽에서 고치면 다른 쪽에도 보인다.
    await openGameMenu(page);
    await page.goto(`${mainPath}/turns`);
    const full = page.getByTestId('stage-page').getByTestId('turn-editor');
    await expect(full.locator('tr[data-slot]')).toHaveCount(30);
    await expect(full.getByTestId('draft-state')).toHaveText('저장하지 않은 편집 1건');
    await full.getByRole('button', { name: '선택 해제', exact: true }).click();
    await full.locator('tr[data-slot="29"]').click();
    await findCommand(pickerRegion(page), '상업 투자');
    await putPicked(page, '29번 칸에 넣기');
    await expect(full.getByTestId('draft-state')).toHaveText('저장하지 않은 편집 2건');
    await page.getByRole('button', { name: '창 닫기', exact: true }).click();
    await openTurns(page);
    await expect(draft).toHaveText('저장하지 않은 편집 2건');
    await expect(editor.locator('tr[data-slot="29"]')).toContainText('상업 투자');
    await editor.getByRole('button', { name: '저장', exact: true }).click();
    await expect(editor.getByText('저장했습니다.', { exact: true })).toBeVisible();
    const saved = await hold.db.generalTurn.findMany({
      where: { worldId: ownWorld, generalId: actor.id },
      orderBy: { slot: 'asc' },
    });
    expect(saved).toHaveLength(30);
    expect(saved.slice(28).map((slot) => slot.commandKey)).toEqual(['commerce', 'farm']);
    await page.goto(base);
    await expect(stage).toBeVisible();

    // 실제 조회 실패와 장수 없음은 구분하고, 복구한 뒤 지도를 그대로 쓸 수 있다.
    // 웹은 여러 조회를 한 HTTP 요청으로 묶는다(httpBatchLink). 묶음을 통째로 끊으면 같은 묶음에 든 장수, 예턴 조회도
    // 함께 실패해 화면이 지도 오류 안내 대신 다른 오류 상태가 된다(CI에서 이 단계가 흔들린 원인). 그래서 실제 응답을
    // 받은 뒤 world.map 항목만 서버 오류로 바꾼다.
    await page.route('**/trpc/**', async (route) => {
      const url = new URL(route.request().url());
      const paths = decodeURIComponent(url.pathname.replace(/^\/trpc\//, '')).split(',');
      const at = paths.indexOf('world.map');
      if (at === -1) return route.continue();
      const retryClicked = await page.evaluate(() => document.documentElement.dataset.mapRetryClicked === 'true');
      if (retryClicked) return route.continue();
      const failure = {
        error: {
          message: '시험이 지도 조회를 실패시킵니다.',
          code: -32603,
          data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path: 'world.map' },
        },
      };
      if (paths.length === 1)
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify([failure]) });
      const response = await route.fetch();
      const body = (await response.json()) as unknown[];
      body[at] = failure;
      await route.fulfill({ status: 207, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await page.reload();
    await page.getByTestId('stage-view').click();
    const mapArea = stage.getByRole('alert').filter({ hasText: '불러오지 못했습니다' }).first();
    await expect(mapArea).toBeVisible();
    await expect(page).toHaveURL(base);
    const retry = mapArea.getByRole('button', { name: '다시 시도', exact: true });
    await expect(retry).toBeVisible();
    // 자동 재조회는 계속 막고, 실제 클릭 뒤 처음 나가는 지도 요청부터 복구한다.
    await retry.evaluate((button) => {
      button.addEventListener(
        'click',
        () => {
          document.documentElement.dataset.mapRetryClicked = 'true';
        },
        { once: true },
      );
    });
    await retry.click();
    await expect(page.getByTestId('operational-world-map')).toBeVisible();
    await page.unroute('**/trpc/**');
    // 새 문서에서 저장한 목록과 선택 도시를 다시 확인한다.
    await page.reload();
    await openTurns(page);
    await expect(last).toContainText('농지 개간');
    expect(new URL(page.url()).searchParams.get('city')).toBe(String(enemy.key));
    await writeFile(
      info.outputPath('main-sections-measurements.json'),
      JSON.stringify({ measurements, wholeResponsiveAcPassed: false }, null, 2),
    );
  })();
  executions.add(execution);
  await execution;
});
