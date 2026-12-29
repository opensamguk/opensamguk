import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './t210-fixture';
import { TICKS_PER_MONTH } from '../packages/rules/src/index';
import { createAccount, withE2eDb } from './account';
import { holdLease, openFromMenu, openGameMenu, openOverview, openPanel, openTurns, releaseHold } from './game';
import { loadInitialWorldFromDb } from '../apps/engine/src/world/resources';
import { prepareInitialWorld, saveFixtureWorld, savePreparedInitialWorld } from './worldFixture';
import { controlClock } from '../apps/engine/src/world/clock';
import { TurnLoop } from '../apps/engine/src/turnLoop';
import { initializeExpandedResources } from '../tools/expanded-resources';
import { pickerRegion, tapBandCommand } from './commandPicker';

// T3-10 · AC-M3-08. 기존 예턴 저장 회귀와 SAN10 핵심 화면의 휴대폰 검사를 함께 실행한다.
// 게임 화면은 휴대폰을 가로로 들고 쓰고(D-131), 로비처럼 게임 밖 화면은 세로로도 쓴다.
const executions = new Set<Promise<unknown>>();
const run = promisify(execFile);
const expandedFixtureDir = process.env.SAN10_EXPANDED_FIXTURE_DIR;
const expandedManifestSha = process.env.SAN10_EXPANDED_MANIFEST_SHA;
if (Boolean(expandedFixtureDir) !== Boolean(expandedManifestSha)) {
  throw new Error('SAN10 확장판 검증에는 데이터 디렉터리와 manifest SHA-256이 모두 필요합니다.');
}
test.use({ isMobile: true, hasTouch: true });
let ownWorld: string | undefined;
let ownEmail: string | undefined;
let hold: Awaited<ReturnType<typeof holdLease>> | undefined;
async function settled() {
  while (executions.size > 0) await Promise.allSettled([...executions]);
}
test.beforeEach(settled);
test.afterEach(async ({ page }) => {
  await page.close();
  await settled();
  if (hold) await releaseHold(hold);
  hold = undefined;
  await withE2eDb(async (db) => {
    if (ownWorld) await db.world.deleteMany({ where: { id: ownWorld } });
    if (ownEmail) await db.user.deleteMany({ where: { email: ownEmail } });
  });
  ownWorld = ownEmail = undefined;
});

const PORTRAIT = { width: 375, height: 812 };
const LANDSCAPE = { width: 844, height: 390 };

async function targetSizes(targets: Locator) {
  return targets.evaluateAll((elements) =>
    elements.flatMap((element) => {
      const label = element.matches('input[type="radio"],input[type="checkbox"]') ? element.closest('label') : null;
      const rect = (label ?? element).getBoundingClientRect();
      if (!rect.width || !rect.height) return [];
      return [
        {
          name: element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 40),
          width: rect.width,
          height: rect.height,
        },
      ];
    }),
  );
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}
async function tapTargets(targets: Locator) {
  await expect(targets.first()).toBeVisible();
  const sizes = await targetSizes(targets);
  expect(sizes.length).toBeGreaterThan(0);
  expect(sizes.filter((size) => size.width < 44 || size.height < 44)).toEqual([]);
}

async function measureMobileScreen(page: Page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const selector = [
      'a[href]',
      'button',
      'input',
      'select',
      'textarea',
      'summary',
      '[role="button"]',
      '[role="tab"]',
      '[role="link"]',
      '[tabindex]:not([tabindex="-1"])',
      'tr[data-slot]',
      '[data-tap-key]',
    ].join(',');
    const identify = (element: Element) => ({
      name: (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 50),
      tag: element.localName,
      class: element.getAttribute('class'),
    });
    const targets = Array.from(document.querySelectorAll(selector)).flatMap((element) => {
      // Operational map marker clicks are replaced on touch screens by the actual SVG hit rectangles below.
      if (element.matches('svg g[data-site-kind]')) return [];
      const label =
        element instanceof HTMLInputElement && ['radio', 'checkbox'].includes(element.type)
          ? element.labels?.[0]
          : undefined;
      const target = label ?? element;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height || getComputedStyle(target).visibility !== 'visible') return [];
      return [{ ...identify(element), width: rect.width, height: rect.height }];
    });
    const overflow = [document.documentElement, ...document.querySelectorAll('body *')].flatMap((element) => {
      if (!(element instanceof HTMLElement) || !element.clientWidth || element.scrollWidth <= element.clientWidth)
        return [];
      if (element !== document.documentElement && !['auto', 'scroll'].includes(getComputedStyle(element).overflowX))
        return [];
      return [{ ...identify(element), width: element.clientWidth, scrollWidth: element.scrollWidth }];
    });
    // 창의 닫기 단추와 성의 구역 패는 다른 조작 대상과 겹치면 한쪽이 눌리지 않는다.
    const keep = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="stage-page"] button[aria-label="창 닫기"], [data-testid="city-district"]',
      ),
    );
    const others = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="stage-page"] :is(a[href], button, input, select, textarea), [data-testid="city-district"]',
      ),
    );
    const covered = keep.flatMap((element) => {
      const a = element.getBoundingClientRect();
      return others.flatMap((other) => {
        const b = other.getBoundingClientRect();
        const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const tall = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        // 창에 가려진 성의 패와 창 안의 단추는 견주지 않는다.
        const sameLayer =
          element.matches('[data-testid="city-district"]') === other.matches('[data-testid="city-district"]');
        return other === element || !sameLayer || !a.width || !b.width || wide <= 1 || tall <= 1
          ? []
          : [{ ...identify(element), by: identify(other).name }];
      });
    });
    return {
      width: window.innerWidth,
      covered,
      targetCount: targets.length,
      undersized: targets.filter((target) => target.width < 44 || target.height < 44),
      overflow,
    };
  });
}

async function joinMobileWorld(page: Page, name: string, edition: 'integration' | 'san10' | 'san10-expanded') {
  if (edition === 'san10-expanded' && expandedFixtureDir && expandedManifestSha) {
    await withE2eDb(initializeExpandedResources);
    await run(
      process.execPath,
      ['--import', 'tsx', 'tools/init-san10-expanded-resources.ts', expandedFixtureDir, expandedManifestSha],
      { timeout: 60_000 },
    );
  }
  const { worldId } = await withE2eDb(async (db) => {
    if (edition === 'san10') await initializeExpandedResources(db);
    const expanded = edition === 'san10-expanded';
    const initial = await loadInitialWorldFromDb(db, {
      scenario: expanded ? 'san10-expanded-s0185' : edition === 'san10' ? 'san10-191' : 'integration191',
      map: edition,
      statRules: 'five-stats',
      portraitMap: expanded ? 'san10-expanded-portraits@3' : '191-map',
      ...(expanded ? { unitSet: 'expanded' } : {}),
      seed: 'mobile-controls-191',
    });
    expect(initial.generals).toHaveLength(expanded ? 928 : 491);
    expect(initial.nations).toHaveLength(expanded ? 20 : 21);
    expect(initial.cities).toHaveLength(expanded ? 322 : edition === 'san10' ? 155 : 61);
    // 확장판 화면 검증은 첫 월간 기록을 사용하므로 초기 NPC 개인 턴만 다음 달로 미룬다.
    if (expanded)
      initial.generals = initial.generals.map((general) => ({ ...general, nextTurnTick: TICKS_PER_MONTH + 1 }));
    const options = { name, turnTermMinutes: 60, endYear: initial.startYear + 10 };
    if (edition === 'integration') return saveFixtureWorld(db, initial, options);
    const prepared = prepareInitialWorld(initial, options);
    return db.$transaction((tx) => savePreparedInitialWorld(tx, prepared), { timeout: 30_000 });
  });
  ownWorld = worldId;
  const worldHold = await holdLease(worldId);
  hold = worldHold;
  await controlClock(worldHold.db, worldId, 'start');
  ownEmail = `mobile-${randomUUID()}@example.test`;
  await createAccount(page, ownEmail);
  await page.setViewportSize(PORTRAIT);
  await page.goto(`/w/${worldId}/create`);
  await expect(page.getByRole('spinbutton')).toHaveCount(5);
  await page.getByLabel('이름', { exact: true }).fill('손가락장수');
  // 성별은 늘 필수다(가문 규칙 상시, D-104).
  await page.getByRole('radio', { name: '남', exact: true }).check();
  await page.getByRole('button', { name: '장수 만들기', exact: true }).click();
  await expect
    .poll(() => worldHold.db.inputEvent.count({ where: { worldId, kind: 'general.create', status: 'PENDING' } }))
    .toBe(1);
  expect(worldHold.lost).toBeUndefined();
  await new TurnLoop(worldHold.db, worldHold.lease).advanceTo(0);
  await expect(page.getByTestId('map-stage')).toBeAttached();
  // 세로로 든 휴대폰에서는 돌려 달라는 안내가 게임 화면을 덮는다.
  await expect(page.getByText('가로로 돌려 주세요')).toBeVisible();
  await page.setViewportSize(LANDSCAPE);
  await expect(page.getByText('가로로 돌려 주세요')).toBeHidden();
  return { worldId, worldHold };
}

test('T3-10 정식191년 휴대폰 가로에서 명령, 방침, 판의 크기와 30번 칸 실제 저장·초안 복귀', async ({ page }, info) => {
  test.setTimeout(120_000);
  const execution = (async () => {
    const { worldHold: hold } = await joinMobileWorld(page, '모바일 조작 정식191', 'integration');
    const main = `/w/${ownWorld}?city=40`;
    await page.goto(main);
    const editor = await openTurns(page);
    await expect(editor.locator('tr[data-slot]')).toHaveCount(30);
    const editorTargets = editor
      .locator('button,input,select')
      .or(page.getByTestId('policy-bar').locator('button,select'));
    const measurements = [];
    for (const [width, height] of [
      [844, 390],
      [915, 412],
      [1180, 820],
    ] as const) {
      await page.setViewportSize({ width, height });
      await openTurns(page);
      await noOverflow(page);
      await tapTargets(page.getByTestId('stage-dock').getByRole('button'));
      await tapTargets(page.getByTestId('stage-rail').getByRole('button'));
      await tapTargets(editorTargets);
      await tapTargets(editor.locator('tr[data-slot]'));
      await tapTargets(pickerRegion(page).getByRole('group', { name: '명령 분류' }).first().getByRole('button'));
      measurements.push({ width, height, targets: await targetSizes(editorTargets) });
      await page.screenshot({ path: info.outputPath(`formal-controls-${width}.png`) });
    }
    await page.setViewportSize(LANDSCAPE);
    const last = editor.locator('tr[data-slot="30"]');
    await last.scrollIntoViewIfNeeded();
    await last.click();
    await expect(last).toHaveAttribute('aria-selected', 'true');
    // 띠의 묶음을 열어 명령을 누르면 고른 칸에 들어가고 바로 저장된다.
    await tapBandCommand(page, '인재탐색');
    await expect(last).toContainText('인재탐색');
    await expect(editor.getByText('저장했습니다.', { exact: true })).toBeVisible();
    const actor = await hold.db.general.findFirstOrThrow({ where: { worldId: ownWorld, user: { email: ownEmail } } });
    const slots = await hold.db.generalTurn.findMany({
      where: { worldId: ownWorld, generalId: actor.id },
      orderBy: { slot: 'asc' },
    });
    expect(slots).toHaveLength(30);
    expect(slots[29]!.commandKey).toBe('scout_talent');
    expect(await hold.db.general.count({ where: { worldId: ownWorld, userId: null } })).toBe(491);
    await editor.getByRole('button', { name: '고른 칸 비우기', exact: true }).click();
    await expect(last).toHaveAttribute('data-empty', 'true');
    // 새로고침해도 고른 도시와 저장하지 않은 편집이 남는다.
    await page.reload();
    await expect(page).toHaveURL(main);
    await openTurns(page);
    await expect(editor.getByTestId('draft-state')).toHaveText('저장하지 않은 편집 1건');
    await expect(last).toHaveAttribute('data-empty', 'true');
    for (const name of ['장수', '국가', '도시', '기록'] as const) {
      const panel = await openPanel(page, name);
      await tapTargets(panel.locator('a:not(table a),button:not(table button)'));
    }
    await tapTargets((await openGameMenu(page)).locator('a,button'));
    await page.locator('button[aria-controls="stage-menu"]').click();
    await openOverview(page);
    const zoom = page.getByRole('group', { name: '지도 배율', exact: true }).locator('button');
    await tapTargets(zoom);
    // 전체 지도에서는 알림이 배율 단추와 거점 고르기를 가리지 않는다. 한 요청에 여러 조회가 묶여 오므로 제 칸을 찾아 바꾼다.
    const requests = /home\.get/;
    await page.route(requests, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { result?: { data: object } }[] | { result?: { data: object } };
      const at = decodeURIComponent(new URL(route.request().url()).pathname).split('/').at(-1)!.split(',');
      const result = (Array.isArray(body) ? body[at.indexOf('home.get')] : body)?.result;
      if (result) Object.assign(result.data, { pendingCityOfficeRequests: 1 });
      await route.fulfill({ response, json: body });
    });
    await page.reload();
    const request = page.getByTestId('stage-notices').getByRole('link', { name: /관직 요청 1건/ });
    await expect(request).toBeVisible({ timeout: 30_000 });
    await openOverview(page);
    for (const [width, height] of [
      [844, 390],
      [530, 320],
      [466, 320],
    ] as const) {
      await page.setViewportSize({ width, height });
      await request.click({ trial: true, timeout: 5_000 });
      for (const button of await zoom.all()) await expect(button).toBeInViewport();
      const free = await zoom.evaluateAll((buttons) =>
        buttons.every((button) => {
          const r = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }),
      );
      expect(free, `${width}x${height} 배율 단추 가운데`).toBe(true);
      await page.screenshot({ path: info.outputPath(`map-notice-${width}.png`) });
    }
    await page.setViewportSize(LANDSCAPE);
    await page.unroute(requests);
    await page.reload();
    await openOverview(page);
    await page.getByTestId('stage-view').click();
    const remaining = await targetSizes(page.locator('svg [role="button"],table:not([role="grid"]) button'));
    await writeFile(
      info.outputPath('mobile-controls-measurements.json'),
      JSON.stringify(
        {
          measurements,
          remainingSmallSvgOrTable: remaining.filter((size) => size.width < 44 || size.height < 44),
          wholeResponsiveAcPassed: false,
        },
        null,
        2,
      ),
    );
    for (const [tab, title] of [
      ['general', '내 장수'],
      ['nation', '국가 역사'],
      ['world', '월드 정세'],
      ['timelapse', '영토 재생'],
    ]) {
      await openFromMenu(page, '기록');
      await expect(page.getByRole('navigation', { name: '기록 종류', exact: true })).toBeVisible();
      await page
        .getByRole('navigation', { name: '기록 종류', exact: true })
        .getByRole('link', { name: title, exact: true })
        .click();
      expect(new URL(page.url()).searchParams.get('tab')).toBe(tab);
      expect(new URL(page.url()).searchParams.get('city')).toBe('40');
      await page.reload();
      await tapTargets(page.getByRole('navigation', { name: '기록 종류', exact: true }).locator('a'));
      const close = page.getByRole('button', { name: '창 닫기', exact: true });
      await tapTargets(close);
      await noOverflow(page);
      await close.click();
      await expect(page).toHaveURL(new RegExp(`/w/${ownWorld}\\?city=40$`));
      await openTurns(page);
      await expect(editor.getByTestId('draft-state')).toHaveText('저장하지 않은 편집 1건');
    }
    await page.goto(`/w/${ownWorld}/ranking`);
    await expect(page.getByRole('navigation', { name: '순위 종류', exact: true })).toBeVisible();
    await tapTargets(page.getByRole('navigation', { name: '순위 종류', exact: true }).locator('a'));
    await noOverflow(page);
  })();
  executions.add(execution);
  void execution.finally(() => executions.delete(execution)).catch(() => undefined);
  await execution;
});

const editions = [
  { edition: 'san10', sites: 155 },
  ...(expandedFixtureDir ? [{ edition: 'san10-expanded', sites: 322 } as const] : []),
] as const;
for (const { edition, sites } of editions) {
  test(`AC-M3-08 ${edition} 세로 로비와 가로 게임 화면에 가로 넘침과 44px 미만 조작 대상이 없다`, async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    const execution = (async () => {
      const name = `모바일 ${edition}`;
      const { worldId, worldHold } = await joinMobileWorld(page, name, edition);
      await new TurnLoop(worldHold.db, worldHold.lease).advanceTo(TICKS_PER_MONTH);
      const world = `/w/${worldId}`;
      const routeChecks: Array<[string, string, Locator]> = [
        ['lobby', '/lobby', page.getByTestId('public-map').getByTestId('world-map')],
        [
          'main',
          `${world}?city=40#main-commands`,
          page.getByTestId('map-stage').getByTestId('turn-editor').filter({ visible: true }),
        ],
        ['map', `${world}/map`, page.getByTestId('stage-page').getByTestId('world-map')],
        ['turns', `${world}/turns`, page.getByTestId('stage-page').getByTestId('turn-editor')],
        ['city', `${world}/city/40`, page.getByRole('heading', { name: /^도시 정보: / })],
        ['nation', `${world}/nation/1`, page.getByRole('heading', { name: /^국가 정보: / })],
        ['records-general', `${world}/records?tab=general`, page.getByRole('heading', { name: '기록: 내 장수' })],
        ['records-nation', `${world}/records?tab=nation`, page.getByRole('heading', { name: '기록: 국가 역사' })],
        ['records-world', `${world}/records?tab=world`, page.getByRole('heading', { name: '기록: 월드 정세' })],
        ['records-timelapse', `${world}/records?tab=timelapse`, page.getByTestId('timelapse-map')],
        ['records-intel', `${world}/records?tab=intel`, page.getByRole('heading', { name: '기록: 첩보 기록' })],
        ['ranking', `${world}/ranking`, page.getByTestId('stage-page').getByRole('table')],
      ];
      const screens = [];
      for (const [screen, path, ready] of routeChecks) {
        await page.setViewportSize(screen === 'lobby' ? PORTRAIT : LANDSCAPE);
        await page.goto(path);
        if (screen === 'lobby') await page.getByRole('tab', { name, exact: true }).tap();
        await expect(ready).toBeVisible();
        if (screen === 'main' || screen === 'turns') {
          await expect(page.getByRole('combobox', { name: '기본 방침', exact: true })).toBeVisible();
        }
        if (screen === 'map') await expect(ready.getByTestId('map-tap-target')).toHaveCount(sites);
        if (screen === 'lobby') await expect(ready.locator('[data-anchor-key]')).toHaveCount(sites);
        await expect(page.locator('[data-state="loading"]:visible')).toHaveCount(0);
        await expect(page.locator('[data-state="error"]:visible')).toHaveCount(0);
        screens.push({ screen, ...(await measureMobileScreen(page)) });
        await page.screenshot({ path: info.outputPath(`mobile-${screen}.png`), fullPage: true });
        if (screen === 'main') {
          for (const [name, panel] of [
            ['장수', 'general'],
            ['휘하', 'retinue'],
            ['국가', 'nation'],
            ['도시', 'city'],
            ['기록', 'records'],
            ['천하 형세', 'realm'],
          ] as const) {
            await openPanel(page, name);
            await expect(page.locator('[data-state="loading"]:visible')).toHaveCount(0);
            screens.push({ screen: `main-${panel}`, ...(await measureMobileScreen(page)) });
            await page.screenshot({ path: info.outputPath(`mobile-main-${panel}.png`) });
          }
          await openGameMenu(page);
          screens.push({ screen: 'main-menu', ...(await measureMobileScreen(page)) });
          await page.screenshot({ path: info.outputPath('mobile-main-menu.png') });
        }
      }
      await page.context().clearCookies();
      await page.setViewportSize(PORTRAIT);
      await page.goto('/lobby');
      await expect(page.getByRole('link', { name: '로그인', exact: true }).first()).toBeVisible();
      await page.getByRole('tab', { name, exact: true }).tap();
      await expect(page.getByTestId('public-map').getByTestId('world-map')).toBeVisible();
      await expect(page.locator('[data-state="loading"]:visible')).toHaveCount(0);
      screens.push({ screen: 'lobby-anonymous', ...(await measureMobileScreen(page)) });
      await page.screenshot({ path: info.outputPath('mobile-lobby-anonymous.png'), fullPage: true });
      await writeFile(info.outputPath('mobile-screen-measurements.json'), JSON.stringify(screens, null, 2));
      for (const { screen, width, covered, targetCount, undersized, overflow } of screens) {
        expect.soft(width, screen).toBe(screen.startsWith('lobby') ? PORTRAIT.width : LANDSCAPE.width);
        expect.soft(targetCount, screen).toBeGreaterThan(0);
        expect.soft(undersized, `${screen}: 44px`).toEqual([]);
        expect.soft(covered, `${screen}: 겹친 단추`).toEqual([]);
        expect.soft(overflow, `${screen}: horizontal overflow`).toEqual([]);
      }
    })();
    executions.add(execution);
    void execution.finally(() => executions.delete(execution)).catch(() => undefined);
    await execution;
  });
}
