import { pigment } from '../apps/web/src/ui/color';
import { expect, test, type Page } from '@playwright/test';
import { appOrigin, createAccount } from './account';
import {
  e2eWorld,
  setTurns,
  turns,
  waitNextTurn,
  waitTurnWindow,
  openFromMenu,
  openGameMenu,
  openOverview,
  openPanel,
  openTurns,
} from './game';
import { pickerRegion, putPicked } from './commandPicker';
import { bindGeneral, query } from './world';

// T1-16 · AC-M1-19: 실제 PostgreSQL·서버·엔진·Chromium으로 게임 화면을 검증한다.
// 게임 화면은 성 화면 하나다 (D-131). 장수, 국가, 도시, 기록, 예턴은 성 위의 창 자리 하나에 열리고, 전체 지도는 같은 화면에서
// 바꿔 본다. 지도에서 도시를 골라도 화면을 떠나지 않으며, 예턴 창은 T1-15의 30칸 편집기다.
// 월드는 pnpm dev 엔진이 돌리는 첫 RUNNING 월드(e2eWorld, 턴 1분)라 실제 엔진이 시험 중에 턴과 월간 정산을 처리한다.

interface MapData {
  cities: Array<{ key: number; name: string; nationId: number | null; supplied: boolean; links: number[] }>;
  nations: Array<{ id: number; name: string; color: string }>;
}
interface HomeData {
  general: { id: number; name: string; cityKey: number; nationId: number | null };
  nation: { id: number; name: string } | null;
  nextTurnAt: string | null;
  turnsPreview: unknown[];
  recentLogs: unknown[];
}

// beforeAll에서 만든 로그인 상태. 각 시험의 브라우저 문맥은 beforeAll 뒤에 만들어지므로 이 파일을 읽는다.
const STORAGE = 'test-results/t1-16-main-storage.json';
const ctx: { worldId: string; home: HomeData; map: MapData } = {
  worldId: '',
  home: undefined as unknown as HomeData,
  map: undefined as unknown as MapData,
};

// 한 파일의 시험은 한 작업자에서 선언 순서대로 돈다. serial로 묶지 않아 한 시험이 실패해도 뒤 시험은 계속 돈다.
// 실패 뒤 새 작업자에서는 beforeAll이 새 계정으로 다시 돈다.

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  // 이 파일의 test.use(storageState)가 아직 없는 파일을 읽지 않도록 빈 상태로 시작한다.
  const context = await browser.newContext({ baseURL: appOrigin(), storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await createAccount(page);
  ctx.worldId = await e2eWorld(page);
  const { user } = await query<{ user: { id: string } }>(context.request, 'auth.me');
  await bindGeneral(ctx.worldId, user.id);
  ctx.home = await query<HomeData>(context.request, 'home.get', { worldId: ctx.worldId });
  ctx.map = await query<MapData>(context.request, 'world.map', { worldId: ctx.worldId });
  await context.storageState({ path: STORAGE });
  await context.close();
  expect(ctx.home.general.nationId).not.toBeNull();
  expect(ctx.map.cities).toHaveLength(94);
});

async function openMain(page: Page, search = '') {
  await page.goto(`/w/${ctx.worldId}${search}`);
  await expect(page.getByRole('heading', { level: 1, name: '군략도' })).toBeVisible();
  await expect(page.getByTestId('map-stage')).toHaveAttribute('data-view', 'city');
}

// 전체 지도로 바꾸고 94개 도시가 다 그려진 지도를 돌려준다.
async function overview(page: Page) {
  const map = await openOverview(page);
  await expect(map.locator('[data-city-key]')).toHaveCount(94);
  return map;
}

const toCity = (page: Page) => page.getByTestId('stage-view').filter({ hasText: '내 성으로' }).click();

async function shot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: test.info().outputPath(name), fullPage: true });
}

// 적 도시: 소유국이 있고 내 국가가 아니며 내 장수가 없는 도시
function enemyCity() {
  const mine = ctx.home.general;
  const city = ctx.map.cities.find(
    (c) => c.nationId !== null && c.nationId !== mine.nationId && c.key !== mine.cityKey,
  );
  if (!city) throw new Error('적 도시가 없습니다');
  return city;
}

// 예턴 창 안의 30칸 편집기
const editor = (page: Page) => page.getByTestId('map-stage').getByTestId('turn-editor');
const row = (page: Page, slot: number) => editor(page).locator(`tr[data-slot="${slot}"]`);
const draftState = (page: Page) => editor(page).getByTestId('draft-state');

async function pick(page: Page, command: string) {
  await pickerRegion(editor(page)).getByLabel('명령 찾기').fill(command);
  await pickerRegion(editor(page)).getByRole('radio', { name: command }).check();
}

async function save(page: Page) {
  await editor(page).getByRole('button', { name: '저장', exact: true }).click();
  await expect(editor(page).getByText('저장했습니다.')).toBeVisible();
  await expect(draftState(page)).toHaveText('저장된 목록');
}

// 시험 월드는 시계가 가므로 NPC가 도시를 차지한다. 소유국은 견주기 직전에 다시 받는다.
async function readMap(page: Page) {
  ctx.map = await query<MapData>(page.request, 'world.map', { worldId: ctx.worldId });
}

test.describe('장수가 있는 계정', () => {
  test.use({ storageState: STORAGE });
  test.beforeEach(({ page }) => readMap(page));

  // INT-20 첫 턴 안내: 닫은 기억은 localStorage에 월드별로 남고, 도움말의 다시 보기 링크가 그 기억을 지운다.
  test('첫 턴 안내는 닫으면 새로고침 뒤에도 안 뜨고, 도움말 다시 보기에서 다시 뜬다', async ({ page }) => {
    // 브라우저 자동화(navigator.webdriver)에서는 안내를 자동으로 띄우지 않는다. 이 시험만 그 판정을 끄고 실제 경로를 본다.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false });
    });
    const guide = page.getByTestId('first-turn-guide');
    const storedGuide = (key: string) => page.evaluate((k) => localStorage.getItem(k), key);
    const key = `opensamguk:first-turn-guide:${ctx.worldId}`;

    await openMain(page);
    await expect(guide).toBeVisible();
    await expect(guide.getByRole('heading', { level: 2, name: '전체 지도에서 이웃을 살피세요' })).toBeVisible();
    await guide.getByRole('button', { name: '안내 닫기' }).click();
    await expect(guide).toHaveCount(0);
    expect(await storedGuide(key)).toBe('1');

    // 새로고침 뒤 home 데이터(예턴 30칸)가 다 올라온 뒤에도 안내가 없어야 한다.
    await page.reload();
    await openTurns(page);
    await expect(editor(page).locator('tr[data-slot]')).toHaveCount(30);
    await expect(guide).toHaveCount(0);

    await openFromMenu(page, '도움말');
    await expect(page.getByRole('heading', { level: 1, name: '시작하기' })).toBeVisible();
    await page.getByRole('link', { name: '첫 턴 안내 다시 보기' }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${ctx.worldId}$`));
    await expect(guide).toBeVisible();
    expect(await storedGuide(key)).toBeNull();
  });

  // T2-04부터 첫 주소는 첫 RUNNING 월드 대신 로비로 보낸다.
  test('로그인한 첫 주소는 로비로 보낸다', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL('/lobby');
  });

  test('성 화면에서 장수, 국가, 도시, 기록, 예턴 창과 전체 지도를 차례로 연다', async ({ page }) => {
    await openMain(page);
    await expect(page.getByTestId('game-date')).toHaveText(/^\d+년 \d+월$/);
    await expect(page.getByTestId('next-turn')).toHaveText(/다음 턴까지 \d+:\d\d|턴 처리 중/);
    const rail = (await page.getByTestId('stage-rail').boundingBox())!;
    const dock = (await page.getByTestId('stage-dock').boundingBox())!;

    const general = await openPanel(page, '장수');
    await expect(general.getByText(ctx.home.general.name, { exact: true }).first()).toBeVisible();
    await shot(page, '01-general.png');
    const nation = await openPanel(page, '국가');
    await expect(nation.getByText(ctx.home.nation!.name).first()).toBeVisible();
    const city = await openPanel(page, '도시');
    await expect(city.locator('[data-visibility="detail"]')).toBeVisible();
    await expect(city.getByRole('meter', { name: /^주민 / })).toBeVisible();
    const records = await openPanel(page, '기록');
    for (const name of ['장수 동향', '개인 기록', '중원 정세'])
      await expect(records.getByRole('region', { name, exact: true })).toBeVisible();
    await openTurns(page);
    // 창 자리는 하나다. 예턴을 열면 기록 판은 닫힌다.
    await expect(records).toHaveCount(0);
    await expect(editor(page).locator('tr[data-slot]')).toHaveCount(30);

    // 전용 화면도 같은 자리에 창으로 뜬다. 무엇을 열어도 장수 목록과 메뉴는 제자리다 (D-131).
    for (const link of ['외교', '기록', '순위']) {
      await openFromMenu(page, link);
      await expect(page.getByTestId('stage-page')).toBeVisible();
      // 창이 뜬 다음 메뉴가 닫힌다. 닫히는 메뉴를 열린 것으로 보고 다음 화면을 찾지 않게 기다린다.
      await expect(page.locator('#stage-menu')).toHaveCount(0);
      await expect(editor(page)).toBeHidden();
      expect(await page.getByTestId('stage-rail').boundingBox()).toEqual(rail);
      expect(await page.getByTestId('stage-dock').boundingBox()).toEqual(dock);
    }
    await page.getByRole('button', { name: '창 닫기', exact: true }).click();
    await expect(page.getByTestId('stage-page')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/w/${ctx.worldId}$`));

    // 전체 지도: 94도시, 소유국 색, 연결선, 보급, 내 위치
    const map = await overview(page);
    await expect(async () => {
      await readMap(page);
      const owned = new Map<number, number>();
      for (const c of ctx.map.cities) if (c.nationId !== null) owned.set(c.nationId, (owned.get(c.nationId) ?? 0) + 1);
      for (const [nationId, count] of owned)
        await expect(map.locator(`[data-nation-id="${nationId}"]`)).toHaveCount(count, { timeout: 1000 });
      // 보급 끊김은 국가 도시만 표시한다. 공백지는 늘 보급이 없다.
      const cut = ctx.map.cities.filter((c) => !c.supplied && c.nationId !== null).length;
      await expect(map.locator('[data-cut="true"]')).toHaveCount(cut, { timeout: 1000 });
    }).toPass({ timeout: 60_000 });
    const firstOwned = ctx.map.cities.find((c) => c.nationId !== null)!;
    const color = ctx.map.nations.find((n) => n.id === firstOwned.nationId)!.color;
    const fill = await map
      .locator(`[data-city-key="${firstOwned.key}"] circle`)
      .last()
      .evaluate((el) => getComputedStyle(el).fill);
    // 지도 점은 범례와 같은 가라앉힌 세력색이다.
    const rgb = `rgb(${pigment(color).join(', ')})`;
    expect(fill).toBe(rgb);
    expect(await map.locator('line').count()).toBeGreaterThan(90);
    await expect(map.locator('[data-mine="true"]')).toHaveAttribute('data-city-key', String(ctx.home.general.cityKey));
    await shot(page, '01-main.png');
  });

  test('지도에서 적 도시를 고르면 화면을 떠나지 않고 도시 정보만 바뀌며 주민 최대치를 보여 준다', async ({ page }) => {
    await openMain(page);
    const city = await openPanel(page, '도시');
    await expect(city.locator(`[data-city-key="${ctx.home.general.cityKey}"]`)).toBeVisible();
    const map = await overview(page);
    await page.evaluate(() => Object.assign(window, { __sameDocument: true }));
    const enemy = enemyCity();
    const keyPattern = new RegExp(`%22cityKey%22%3A${enemy.key}(?!\\d)`);
    const response = page.waitForResponse((r) => r.url().includes('city.get') && keyPattern.test(r.url()));
    await map.locator(`[data-city-key="${enemy.key}"]`).click();
    // D-088에 따라 도시 최대치가 공개되고 현재 주민 수는 서버 응답에서 제외된다.
    const res = await response;
    const procedures = new URL(res.url()).pathname.replace('/trpc/', '').split(',');
    const payload = (await res.json()) as unknown[];
    const cityPayload = JSON.stringify(payload[procedures.indexOf('city.get')]);
    expect(cityPayload).toContain(`"key":${enemy.key}`);
    expect(cityPayload).toContain('"populationMax":');
    expect(cityPayload).not.toContain('"population":');

    await expect(page).toHaveURL(new RegExp(`/w/${ctx.worldId}\\?city=${enemy.key}$`));
    expect(await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument)).toBe(true);
    await expect(city.locator(`[data-city-key="${enemy.key}"][data-visibility="public"]`)).toBeVisible();
    await expect(city.getByText(enemy.name, { exact: true })).toBeVisible();
    await expect(city.getByRole('note')).toContainText('다른 국가의 도시입니다');
    await expect(city.getByRole('meter')).toHaveCount(0);
    await expect(city.locator('td[title="다른 국가의 도시입니다"]').first()).toHaveText('—');
    await shot(page, '02-main-enemy-city.png');

    // 성으로 돌아와 도시 판을 열면 지도에서 고른 성이 아니라 내 성이다.
    await toCity(page);
    await openPanel(page, '기록');
    await openPanel(page, '도시');
    await expect(city.locator(`[data-city-key="${ctx.home.general.cityKey}"][data-visibility="detail"]`)).toBeVisible();
  });

  test('예턴 창에서 넣은 편집은 지도 도시 선택과 재조회 뒤에도 남고, 고른 도시가 대상 기본값이 되며 저장된다', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // 다음 턴이 시험 도중에 실행되면 서버 목록이 바뀌어 저장이 충돌 안내로 간다. 여유가 있을 때 시작한다.
    await waitTurnWindow(page, ctx.worldId, 45_000);
    await setTurns(page, ctx.worldId, []);
    await openMain(page);
    await openTurns(page);
    await expect(row(page, 1)).toContainText('휴식');
    await expect(row(page, 30)).toBeAttached();
    await page.evaluate(() => Object.assign(window, { __sameDocument: true }));

    await row(page, 1).click();
    await row(page, 3).click({ modifiers: ['Shift'] });
    await expect(editor(page).getByTestId('selection')).toHaveText('선택: 1~3번 칸');
    await pick(page, '농지 개간');
    await pickerRegion(editor(page)).getByRole('button', { name: '1~3번 칸에 넣기' }).click();
    await expect(draftState(page)).toHaveText('저장하지 않은 편집 1건');

    // 지도에서 다른 도시를 고르고 조회가 다시 돌아도 같은 편집기가 남는다. 초안·고른 칸이 그대로다.
    const enemy = enemyCity();
    const refetched = Promise.all([
      page.waitForResponse((r) => r.url().includes('home.get') && r.ok(), { timeout: 30_000 }),
      page.waitForResponse((r) => r.url().includes('turns.get') && r.ok(), { timeout: 30_000 }),
    ]);
    await (await overview(page)).locator(`[data-city-key="${enemy.key}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/w/${ctx.worldId}\\?city=${enemy.key}$`));
    await expect(
      page.locator(`aside[aria-labelledby="stage-left-title"] [data-city-key="${enemy.key}"]`).first(),
    ).toBeVisible();
    await refetched;
    await toCity(page);
    await openTurns(page);
    expect(await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument)).toBe(true);
    await expect(draftState(page)).toHaveText('저장하지 않은 편집 1건');
    await expect(editor(page).getByTestId('selection')).toHaveText('선택: 1~3번 칸');
    for (const slot of [1, 2, 3]) await expect(row(page, slot)).toContainText('농지 개간');

    // 지도에서 고른 도시는 대상 도시의 기본값일 뿐이다. 넣기 전에는 칸이 바뀌지 않는다.
    await editor(page).getByRole('button', { name: '선택 해제' }).click();
    await row(page, 4).click();
    await pick(page, '이동');
    await expect(
      page.getByRole('radiogroup', { name: '대상 도시' }).getByRole('radio', { name: new RegExp(`^${enemy.name}`) }),
    ).toHaveAttribute('aria-checked', 'true');
    await expect(row(page, 4)).toContainText('휴식');
    await putPicked(page, '4번 칸에 넣기');
    await expect(row(page, 4)).toContainText(enemy.name);
    await expect(draftState(page)).toHaveText('저장하지 않은 편집 2건');
    await shot(page, '10-main-turn-draft.png');
    // #112: 좁은 명령 칸에서도 바뀜 태그는 줄 상자 하나에 놓인다. 바/뀜 두 줄이면 상자가 둘이다.
    for (const slot of [1, 4])
      expect(
        await row(page, slot)
          .getByText('바뀜', { exact: true })
          .evaluate((tag) => tag.getClientRects().length),
      ).toBe(1);

    await save(page);
    const saved = await turns(page, ctx.worldId);
    expect(saved.slots.slice(0, 5).map((slot) => slot.commandKey)).toEqual(['farm', 'farm', 'farm', 'move', 'rest']);
    expect(saved.slots[3]!.args).toMatchObject({ cityKey: enemy.key });
    await page.reload();
    await openTurns(page);
    await expect(row(page, 4)).toContainText(enemy.name);
    await expect(draftState(page)).toHaveText('저장된 목록');
  });

  test('같은 게임 화면을 연 두 탭에서 저장하면 늦은 탭이 충돌 안내를 보고 내 편집을 다시 적용해 저장한다', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await waitTurnWindow(page, ctx.worldId, 45_000);
    await setTurns(page, ctx.worldId, []);
    await openMain(page);
    await openTurns(page);
    await expect(row(page, 1)).toContainText('휴식');
    const other = await page.context().newPage();
    await openMain(other);
    await openTurns(other);
    await expect(row(other, 1)).toContainText('휴식');

    // 늦은 탭이 먼저 편집을 시작한다. 이 편집은 지금 revision을 기준으로 한다.
    await row(other, 2).click();
    await pick(other, '상업 투자');
    await pickerRegion(editor(other)).getByRole('button', { name: '2번 칸에 넣기' }).click();

    await row(page, 1).click();
    await pick(page, '농지 개간');
    await pickerRegion(editor(page)).getByRole('button', { name: '1번 칸에 넣기' }).click();
    await save(page);

    await editor(other).getByRole('button', { name: '저장', exact: true }).click();
    const alert = editor(other).getByTestId('stale-alert');
    await expect(alert).toContainText('다른 곳에서 먼저 바뀌어 최신 목록을 다시 불러왔습니다.');
    await expect(alert).toContainText('내 편집 1건');
    await expect(row(other, 1)).toContainText('농지 개간');
    await expect(row(other, 2)).toContainText('휴식');
    // 충돌 안내는 성 화면의 예턴 창 안에 있다.
    await expect(other.getByTestId('map-stage')).toHaveAttribute('data-turns', 'true');
    await shot(other, '11-main-turn-stale.png');

    await alert.getByRole('button', { name: '내 편집 다시 적용' }).click();
    await expect(row(other, 1)).toContainText('농지 개간');
    await expect(row(other, 2)).toContainText('상업 투자');
    await save(other);
    const saved = await turns(page, ctx.worldId);
    expect(saved.slots.slice(0, 3).map((slot) => slot.commandKey)).toEqual(['farm', 'commerce', 'rest']);
    await other.close();
  });

  test('저장한 예턴을 엔진이 실행하면 같은 화면의 기록 판에 결과가 쌓이고 편집기 칸이 당겨진다', async ({ page }) => {
    test.setTimeout(300_000);
    await waitTurnWindow(page, ctx.worldId, 30_000);
    await setTurns(page, ctx.worldId, [{ commandKey: 'farm' }, { commandKey: 'commerce' }]);
    const before = await turns(page, ctx.worldId);
    const logsBefore = await query<{ items: Array<{ id: string }> }>(page.request, 'records.general', {
      worldId: ctx.worldId,
    });
    await openMain(page);
    await openTurns(page);
    await expect(row(page, 1)).toContainText('농지 개간');
    await expect(row(page, 2)).toContainText('상업 투자');

    await waitNextTurn(page, ctx.worldId);
    // 엔진이 첫 칸을 실행하면 편집기가 새 목록을 받아 한 칸 당긴다 (turns.get 10초 주기).
    await expect(row(page, 1)).toContainText('상업 투자', { timeout: 150_000 });
    await expect(row(page, 2)).toContainText('휴식');
    const after = await turns(page, ctx.worldId);
    expect(after.revision).toBeGreaterThan(before.revision);

    let latest: { id: string; text: string } | undefined;
    await expect
      .poll(
        async () => {
          const { items } = await query<{ items: Array<{ id: string; text: string }> }>(
            page.request,
            'records.general',
            { worldId: ctx.worldId },
          );
          latest = items[0];
          return latest?.id ?? null;
        },
        { timeout: 60_000 },
      )
      .not.toBe(logsBefore.items[0]?.id ?? null);
    const records = (await openPanel(page, '기록')).getByRole('region', { name: '개인 기록', exact: true });
    await expect(records).toContainText(latest!.text, { timeout: 60_000 });
    await shot(page, '12-main-turn-result.png');
  });

  test('국가 정보의 세력 장수 링크로 국가 화면에서 소속 장수·소유 도시 표를 보고 정렬한다', async ({ page }) => {
    await openMain(page);
    // 표는 국가 화면에 있다 (INT-25). 국가 판에는 링크만 둔다.
    await (await openPanel(page, '국가')).getByRole('link', { name: /^세력 장수/ }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${ctx.worldId}/nation/${ctx.home.general.nationId}$`));
    const nation = page.getByTestId('stage-page');
    await expect(nation.getByRole('table').filter({ hasText: '소속 장수' })).toBeVisible();
    const cityTable = nation.getByRole('table').filter({ hasText: '소유 도시' });
    await expect(cityTable).toBeVisible();
    // 처음 보이는 순서는 지역 오름차순, 규모 내림차순, 도시 키 오름차순이다.
    // 기대값은 world.map의 소유 관계와 같은 국가 도시의 city.get 상세(지역·규모)에서 만든다.
    const owned = ctx.map.cities.filter((c) => c.nationId === ctx.home.general.nationId);
    const details = await Promise.all(
      owned.map((c) =>
        query<{ key: number; name: string; region: number; level: number }>(page.request, 'city.get', {
          worldId: ctx.worldId,
          cityKey: c.key,
        }),
      ),
    );
    for (const d of details) {
      expect(typeof d.region).toBe('number');
      expect(typeof d.level).toBe('number');
    }
    const expectedNames = [...details]
      .sort((a, b) => a.region - b.region || b.level - a.level || a.key - b.key)
      .map((d) => d.name);
    expect(expectedNames).toHaveLength(owned.length);
    await expect(cityTable.locator('tbody tr td:first-child')).toHaveText(expectedNames);
    // 병력 열은 장수가 지휘하는 부곡 병력의 합이다(늘 켠 규칙, 결정 19).
    await nation.getByRole('button', { name: /^지휘 병력/ }).click();
    await expect(nation.getByRole('columnheader', { name: /^지휘 병력/ })).toHaveAttribute('aria-sort', 'descending');
    await shot(page, '03-main-nation-tables.png');
  });

  test('다음 턴 0초가 되면 다시 조회해 새 시각과 엔진이 쓴 내 기록을 보여 준다', async ({ page }) => {
    // 공용 월드는 2분 턴이다. 미래 시각을 기다린 뒤 0초까지 최대 2분, 그 뒤 새 시각과 기록을 받는다.
    test.setTimeout(300_000);
    await openMain(page);
    const nextTurn = page.getByTestId('next-turn');
    // 이미 지난 시각을 받은 직후라면 첫 재조회를 놓칠 수 있다. 미래 시각이 보일 때부터 잰다.
    await expect
      .poll(async () => Date.parse((await nextTurn.getAttribute('data-next-turn-at')) ?? '') - Date.now(), {
        timeout: 90_000,
      })
      .toBeGreaterThan(3_000);
    const before = (await nextTurn.getAttribute('data-next-turn-at'))!;
    const dueIn = Date.parse(before) - Date.now();
    const refetch = page.waitForRequest(
      (r) => r.url().includes('home.get') && Date.now() >= Date.parse(before) - 1_000,
      {
        timeout: Math.max(dueIn, 0) + 20_000,
      },
    );
    await refetch;
    await expect
      .poll(async () => Date.parse((await nextTurn.getAttribute('data-next-turn-at')) ?? before), { timeout: 60_000 })
      .toBeGreaterThan(Date.parse(before));
    const logs = (await openPanel(page, '기록')).getByRole('region', { name: '개인 기록', exact: true }).locator('li');
    await expect(logs.first()).toBeVisible({ timeout: 30_000 });
  });

  // 기록 판은 장수 동향 | 개인 기록 | 중원 정세다 (INT-25, D-085). 국가 기록은 기록 화면 국가 역사 탭에 남는다.
  test('월간 정산 뒤 중원 정세가 기록 판에, 국가 기록이 기록 화면에 쌓인다', async ({ page }) => {
    test.setTimeout(180_000);
    await expect
      .poll(
        async () =>
          (await query<{ items: unknown[] }>(page.request, 'records.world', { worldId: ctx.worldId })).items.length,
        {
          timeout: 150_000,
          intervals: [2_000],
        },
      )
      .toBeGreaterThan(0);
    await openMain(page);
    const world = (await openPanel(page, '기록')).getByRole('region', { name: '중원 정세', exact: true });
    await expect(world.locator('li').first()).toContainText(/\d+년 \d+월/);
    await expect(page.getByRole('region', { name: '국가 기록', exact: true })).toHaveCount(0);
    await world.scrollIntoViewIfNeeded();
    await shot(page, '04-main-records.png');
    await page.goto(`/w/${ctx.worldId}/records?tab=nation`);
    const nationRecords = page.getByRole('region', { name: '국가 기록', exact: true });
    await expect(nationRecords.locator('tbody tr').first()).toBeVisible();
  });

  test('보조 주소도 같은 실제 데이터로 열린다', async ({ page }) => {
    test.setTimeout(120_000); // 다섯 화면을 차례로 열고 찍는다. CI가 느린 때는 30초를 넘긴다.
    const enemy = enemyCity();
    await page.goto(`/w/${ctx.worldId}/map`);
    await expect(page.getByTestId('world-map').locator('[data-city-key]')).toHaveCount(94);
    await shot(page, '05-map.png');

    await page.goto(`/w/${ctx.worldId}/city/${enemy.key}`);
    await expect(page.getByRole('heading', { level: 1, name: `도시 정보: ${enemy.name}` })).toBeVisible();
    await expect(page.getByTestId('stage-page').locator('[data-visibility="public"]')).toBeVisible();
    await shot(page, '06-city.png');

    await page.goto(`/w/${ctx.worldId}/nation/${enemy.nationId}`);
    await expect(page.getByRole('heading', { level: 1, name: /^국가 정보: / })).toBeVisible();
    await expect(page.getByTestId('stage-page').getByRole('note').first()).toContainText(
      '다른 국가의 국고와 장수 정보 가운데 볼 수 없는 것은',
    );
    await expect(page.locator('[title="다른 국가 정보"] dd').first()).toHaveText('—');
    await shot(page, '07-nation-other.png');

    await page.goto(`/w/${ctx.worldId}/records?tab=world`);
    await expect(page.getByRole('heading', { level: 1, name: '기록: 월드 정세' })).toBeVisible();
    await shot(page, '08-records.png');

    await page.goto(`/w/${ctx.worldId}/turns`);
    await expect(page.getByRole('heading', { level: 1, name: '예턴 편집' })).toBeVisible();
    await expect(page.getByTestId('turn-editor').filter({ visible: true }).locator('tr[data-slot]')).toHaveCount(30);
    await shot(page, '09-turns.png');
  });

  // 휴대폰은 가로로 플레이한다. 세로로 좁힌 PC 창은 아래 막대를 쓴다.
  for (const [width, height] of [
    [844, 390],
    [768, 900],
    [1100, 800],
    [1440, 900],
  ] as const) {
    test(`T3-10 AC-M3-08 v1 공통 메뉴 ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openMain(page);
      const button = page.locator('button[aria-controls="stage-menu"]');
      await button.focus();
      await page.keyboard.press('Enter');
      const menu = page.locator('#stage-menu');
      await expect(menu).toBeVisible();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      for (const name of ['국가 메뉴', '내 장수 메뉴', '공통 메뉴'])
        await expect(menu.getByRole('navigation', { name, exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(button).toBeFocused();

      await openGameMenu(page);
      // 늘 켠 규칙에서 모든 월드가 휘하 원장(campaign)을 가지므로 휘하와 부곡이 늘 있다(결정 19).
      await expect(menu.getByRole('link', { name: '휘하와 부곡', exact: true })).toHaveCount(1);
      for (const scope of [menu, page.getByTestId('stage-dock')]) {
        const targets = await scope.locator('a:visible,button:visible').evaluateAll((nodes) =>
          nodes.map((node) => {
            const { width, height } = node.getBoundingClientRect();
            return { text: node.textContent, width, height };
          }),
        );
        expect(targets.length).toBeGreaterThan(0);
        for (const target of targets) {
          expect(target.width, target.text ?? '').toBeGreaterThanOrEqual(44);
          expect(target.height, target.text ?? '').toBeGreaterThanOrEqual(44);
        }
      }
      await shot(page, `v1-navigation-${width}.png`);
      await menu.getByRole('link', { name: '지도', exact: true }).click();
      await expect(menu).toHaveCount(0);
      await expect(page.getByTestId('stage-page').getByTestId('world-map').locator('[data-city-key]')).toHaveCount(94);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow).toBe(false);
    });
  }

  // INT-20 AC-INT-20: 1024px·1440px × 라이트·다크에서 지도가 보이고 쓸 수 있으며 가로 넘침이 없고 같은 색이 적용된다.
  for (const width of [1024, 1440]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test(`INT-20 AC-INT-20 지도 ${width}px ${colorScheme} 사용성`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme });
        await openMain(page);

        // 화면 색은 밝고 어두운 설정과 상관없이 한 벌이다 (D-122). 토큰이 본문 색으로 실제 적용돼야 한다.
        const expected = { bg: 'rgb(28, 19, 12)', text: 'rgb(242, 232, 207)' };
        const theme = await page.evaluate(() => ({
          dark: matchMedia('(prefers-color-scheme: dark)').matches,
          bg: getComputedStyle(document.body).backgroundColor,
          text: getComputedStyle(document.body).color,
        }));
        expect(theme).toEqual({ dark: colorScheme === 'dark', bg: expected.bg, text: expected.text });

        // 지도: 보이고, 뷰포트 안에 들어오며, 내 도시 표식이 실제로 눌릴 수 있는 맨 위 요소다.
        const map = await overview(page);
        const box = (await map.boundingBox())!;
        const viewport = page.viewportSize()!;
        expect(box.width).toBeGreaterThan(300);
        expect(box.height).toBeGreaterThan(200);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);

        const mine = map.locator(`[data-city-key="${ctx.home.general.cityKey}"]`);
        await mine.scrollIntoViewIfNeeded();
        const hittable = await mine.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return !!top && el.contains(top);
        });
        expect(hittable).toBe(true);

        // 가로 넘침 없음
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);

        await shot(page, `int20-map-${width}-${colorScheme}.png`);
      });
    }
  }
});

test('장수 생성 API로 만든 재야 장수는 게임 화면에서 바로 재야 상태로 보인다', async ({ page }) => {
  test.setTimeout(60_000);
  await createAccount(page);
  const name = `E${String(Date.now() % 100_000).padStart(5, '0')}`;
  // 서버는 /trpc POST에 화면과 같은 출처의 Origin을 요구한다 (T3-04). page.request는 Origin을 붙이지 않는다.
  const created = await page.request.post('/trpc/general.create', {
    data: { worldId: ctx.worldId, name, sex: 'MALE', leadership: 55, strength: 55, intel: 55, portraitId: null },
    headers: { Origin: appOrigin() },
  });
  expect(created.ok()).toBe(true);
  await expect
    .poll(
      async () => (await query<{ general: unknown }>(page.request, 'general.mine', { worldId: ctx.worldId })).general,
      {
        timeout: 30_000,
      },
    )
    .not.toBeNull();
  await openMain(page);
  const general = await openPanel(page, '장수');
  await expect(general.getByText(name, { exact: true }).first()).toBeVisible();
  await expect(general.getByText('재야').first()).toBeVisible();
  await expect((await openPanel(page, '국가')).getByText('재야입니다')).toBeVisible();
  await openTurns(page);
  await expect(editor(page).locator('tr[data-slot]')).toHaveCount(30);
  await expect((await overview(page)).locator('[data-mine="true"]')).toHaveCount(1);
  // 국가 기록은 기록 판에 없고 기록 화면 국가 역사 탭에서 본다 (D-085).
  await page.goto(`/w/${ctx.worldId}/records?tab=nation`);
  await expect(
    page.getByRole('region', { name: '국가 기록', exact: true }).getByText('소속 국가가 없습니다'),
  ).toBeVisible();
});

test('장수가 없는 계정은 장수 만들기 안내와 공개 지도를 본다', async ({ page }) => {
  await createAccount(page);
  await openMain(page);
  const notice = page.getByTestId('stage-notices');
  await expect(notice.getByText('이 월드에 내 장수가 없습니다')).toBeVisible();
  const create = notice.getByRole('link', { name: '장수 만들기', exact: true });
  await expect(create).toHaveAttribute('href', `/w/${ctx.worldId}/create`);
  await expect(page.getByTestId('next-turn')).toHaveText('내 장수 없음');
  // 내 성이 없으니 첫 화면이 공개 지도다.
  await expect(page.getByTestId('world-map').locator('[data-city-key]')).toHaveCount(94);
  // 낮고 좁은 창에서도 안내 카드가 둥근 메뉴를 가리지 않고, 카드의 링크도 누를 수 있다.
  const wide = page.viewportSize()!;
  for (const [width, height] of [
    [375, 440],
    [375, 812],
    [844, 390],
    [530, 280],
  ] as const) {
    await page.setViewportSize({ width, height });
    await create.click({ trial: true, timeout: 10_000 });
    for (const medal of await page.getByTestId('stage-dock').getByRole('button').all())
      await medal.click({ trial: true, timeout: 5_000 });
  }
  await page.setViewportSize(wide);
  await expect((await openPanel(page, '기록')).getByRole('region', { name: '중원 정세', exact: true })).toBeVisible();
  await create.click();
  await expect(page).toHaveURL(new RegExp(`/w/${ctx.worldId}/create$`));
  await expect(page.getByTestId('stage-page').getByRole('heading', { level: 1, name: '장수 생성' })).toBeVisible();
});

test('없는 월드는 안내를 보여 준다', async ({ page }) => {
  await createAccount(page);
  await page.goto(`/w/${crypto.randomUUID()}`);
  await expect(page.getByTestId('map-stage').getByText('월드를 찾을 수 없습니다').first()).toBeVisible();
});
