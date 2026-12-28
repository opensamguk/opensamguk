import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import type { CDPSession, Locator, Page } from '@playwright/test';
import { expect, test } from './t210-fixture';
import { createAccount, withE2eDb } from './account';
import { holdLease, query, releaseHold, openOverview, openTurns } from './game';
import type { WorldMap } from '../apps/web/src/game/types';
import { loadInitialWorldFromDb } from '../apps/engine/src/world/resources';
import { saveFixtureWorld } from './worldFixture';
import { controlClock } from '../apps/engine/src/world/clock';
import { TurnLoop } from '../apps/engine/src/turnLoop';
import { loadWorld } from '../apps/engine/src/worldLoader';
import { persistPublicMap } from '../apps/engine/src/publicMap';

test.use({ isMobile: true, hasTouch: true });
const executions = new Set<Promise<unknown>>();
let ownWorld: string | undefined;
let ownEmail: string | undefined;
let hold: Awaited<ReturnType<typeof holdLease>> | undefined;
async function settled() {
  while (executions.size) await Promise.allSettled([...executions]);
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
async function overlap(svg: Locator) {
  await svg.scrollIntoViewIfNeeded();
  return svg.getByTestId('map-tap-target').evaluateAll((elements) => {
    const boxes = elements.map((element) => element.getBoundingClientRect());
    for (let a = 0; a < boxes.length; a++)
      for (let b = a + 1; b < boxes.length; b++) {
        const x1 = Math.max(boxes[a]!.left, boxes[b]!.left),
          x2 = Math.min(boxes[a]!.right, boxes[b]!.right);
        const y1 = Math.max(boxes[a]!.top, boxes[b]!.top),
          y2 = Math.min(boxes[a]!.bottom, boxes[b]!.bottom);
        const at = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
        // 지도 위에 뜬 띠나 단추가 덮은 자리는 손가락이 지도에 닿지 않는다.
        const hit = document.elementFromPoint(at.x, at.y)?.closest('[data-testid="world-map"]');
        if (x2 - x1 > 12 && y2 - y1 > 12 && hit) return at;
      }
    throw new Error('정식 지도에서 겹친 터치 영역을 찾지 못했습니다.');
  });
}
async function sized(svg: Locator) {
  // 화면 크기나 배율을 바꾼 바로 뒤에는 지도가 새 크기로 다시 그려지기 전일 수 있다. 다시 그려진 뒤의 크기를 잰다.
  await expect.poll(async () => small(await measured(svg))).toEqual([]);
  const result = await measured(svg);
  expect(result.length).toBeGreaterThan(0);
  return result;
}
type Target = { key: string | null; width: number; height: number; inside: boolean };
const small = (targets: Target[]) => targets.filter((r) => r.width < 44 || r.height < 44 || !r.inside);
function measured(svg: Locator): Promise<Target[]> {
  return svg.evaluate((element) => {
    const frame = element.getBoundingClientRect();
    return [...element.querySelectorAll('[data-tap-key]')].map((target) => {
      const r = target.getBoundingClientRect();
      return {
        key: target.getAttribute('data-tap-key'),
        width: r.width,
        height: r.height,
        inside:
          r.left >= frame.left - 0.1 &&
          r.top >= frame.top - 0.1 &&
          r.right <= frame.right + 0.1 &&
          r.bottom <= frame.bottom + 0.1,
      };
    });
  });
}
const viewWidth = async (svg: Locator) => Number((await svg.getAttribute('viewBox'))!.split(' ')[2]);
// 가운데를 두고 두 손가락 사이를 from에서 to(px)로 바꾼다.
async function pinch(cdp: CDPSession, center: { x: number; y: number }, from: number, to: number) {
  const at = (gap: number) => [
    { x: center.x - gap / 2, y: center.y, id: 1 },
    { x: center.x + gap / 2, y: center.y, id: 2 },
  ];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from) });
  for (let step = 1; step <= 6; step++)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: at(from + ((to - from) * step) / 6),
    });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function tapOverlap(page: Page, svg: Locator) {
  const choices = page.getByRole('group', { name: '겹친 거점 선택', exact: true });
  // 너무 많이 겹친 자리는 누를 때마다 두 배로 다가간다. 고를 만큼 벌어지면 선택 창이 뜬다.
  for (let tries = 0; tries < 4 && !(await choices.isVisible()); tries++) {
    const view = await svg.getAttribute('viewBox');
    const point = await overlap(svg);
    await page.touchscreen.tap(point.x, point.y);
    await expect
      .poll(async () => (await choices.isVisible()) || (await svg.getAttribute('viewBox')) !== view)
      .toBe(true);
  }
  await expect(choices).toBeVisible();
  await expect(choices.getByRole('button').first()).toBeFocused();
  expect(await choices.getByRole('button').count()).toBeGreaterThan(2);
  for (const size of await choices.getByRole('button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const r = button.getBoundingClientRect();
      return { width: r.width, height: r.height };
    }),
  )) {
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
  }
  return choices;
}

test('T3-10 정식 GIS61거점을 손가락으로 누르고 끌고 벌려 확대하며 기존 30칸 초안을 보존한다', async ({
  page,
  context,
  browser,
}, info) => {
  test.setTimeout(120_000);
  const execution = (async () => {
    ownWorld = (
      await withE2eDb(async (db) => {
        const initial = await loadInitialWorldFromDb(db, {
          scenario: 'integration191',
          map: 'integration',
          statRules: 'five-stats',
          portraitMap: '191-map',
          seed: 'mobile-map-191',
        });
        expect(initial.generals).toHaveLength(491);
        expect(initial.nations).toHaveLength(21);
        return saveFixtureWorld(db, initial, { name: '지도 터치 정식191', turnTermMinutes: 60, endYear: 201 });
      })
    ).worldId;
    hold = await holdLease(ownWorld);
    await controlClock(hold.db, ownWorld, 'start');
    ownEmail = `map-${randomUUID()}@example.test`;
    await createAccount(page, ownEmail);
    await page.setViewportSize({ width: 375, height: 900 });
    await page.goto(`/w/${ownWorld}/create`);
    await expect(page.getByRole('spinbutton')).toHaveCount(5);
    await page.getByLabel('이름', { exact: true }).fill('지도장수');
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
    await expect(page.getByTestId('map-stage')).toBeAttached();
    // 1번 칸에 명령을 저장해 두고 그 칸을 비운다. 초안이 사라지면 저장된 명령이 다시 보인다.
    const mine = await hold.db.general.findFirstOrThrow({ where: { worldId: ownWorld, name: '지도장수' } });
    const { slot } = await hold.db.generalTurn.findFirstOrThrow({
      where: { worldId: ownWorld, generalId: mine.id },
      orderBy: { slot: 'asc' },
    });
    await hold.db.generalTurn.update({
      where: { worldId_generalId_slot: { worldId: ownWorld, generalId: mine.id, slot } },
      data: { commandKey: 'farm', args: {}, explicit: true },
    });
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto(`/w/${ownWorld}?city=40`);
    const editor = await openTurns(page);
    await expect(editor.locator('tr[data-slot]')).toHaveCount(30);
    await expect(editor.locator('tr[data-slot="1"]')).toContainText('농지 개간');
    // 예턴 한 칸을 고치고 전체 지도로 가도 초안은 그대로다.
    await editor.locator('tr[data-slot="1"]').click();
    await editor.getByRole('button', { name: '고른 칸 비우기', exact: true }).click();
    const svg = await openOverview(page);
    await expect(editor).toBeHidden();
    const draft = page.getByTestId('main-turn-status');
    await expect(draft).toHaveText('저장하지 않은 편집 1건');
    const before = await hold.db.generalTurn.findMany({
      where: { worldId: ownWorld },
      orderBy: [{ generalId: 'asc' }, { slot: 'asc' }],
    });
    const geography = await query<WorldMap>(page, 'world.map', { worldId: ownWorld });
    const targets = svg.getByTestId('map-tap-target');
    for (const [kind, count] of [
      ['city', 53],
      ['pass', 8],
      ['port', 6],
      ['field', 13],
    ] as const)
      await expect(svg.getByTestId(`site-icon-${kind}`)).toHaveCount(count);
    const measurements = [];
    for (const [width, height] of [
      [915, 412],
      [844, 390],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect(targets).toHaveCount(61);
      measurements.push({ width, targets: await sized(svg) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    const choices = await tapOverlap(page, svg);
    const originName = (await choices.getByRole('button').first().innerText()).replace(/ \((도시|관문)\)$/, '');
    const origin = geography.cities.find((city) => city.name === originName)!;
    expect(new URL(page.url()).searchParams.get('city')).toBe('40');
    await expect(draft).toHaveText('저장하지 않은 편집 1건');
    await choices.getByRole('button', { name: '선택 취소', exact: true }).click();
    await expect(choices).toHaveCount(0);
    await expect(svg.locator(`[data-anchor-key="${origin.key}"]`)).toBeFocused();
    await tapOverlap(page, svg);
    await page.keyboard.press('Escape');
    await expect(choices).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get('city')).toBe('40');
    await tapOverlap(page, svg);
    const label = (await choices.getByRole('button').allTextContents()).find(
      (name) => name !== '선택 취소' && !name.startsWith('천수 '),
    )!;
    const selected = geography.cities.find((city) => city.name === label.replace(/ \((도시|관문)\)$/, ''))!;
    await choices.getByRole('button', { name: label, exact: true }).click();
    await expect(choices).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get('city')).toBe(String(selected.key));
    await page.getByRole('button', { name: '지도 전체', exact: true }).click();
    await svg.scrollIntoViewIfNeeded();
    const edge = targets.first();
    const edgeKey = await edge.getAttribute('data-tap-key');
    const edgeCity = geography.cities.find((city) => String(city.key) === edgeKey)!;
    const r = (await edge.boundingBox())!;
    await page.touchscreen.tap(r.x + 2, r.y + 2);
    if (await choices.count()) {
      await expect(
        choices.getByRole('button', {
          name: `${edgeCity.name} (${edgeCity.kind === 'CITY' ? '도시' : '관문'})`,
          exact: true,
        }),
      ).toBeVisible();
      await page.keyboard.press('Escape');
    } else expect(new URL(page.url()).searchParams.get('city')).toBe(edgeKey);
    // 고른 도시의 판이 지도 가운데를 덮으므로 닫고 끈다.
    await page.getByRole('button', { name: '도시 판 닫기', exact: true }).click();
    await page.getByRole('button', { name: '지도 확대', exact: true }).click();
    await sized(svg);
    await svg.scrollIntoViewIfNeeded();
    const box = (await svg.boundingBox())!;
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const oldView = await svg.getAttribute('viewBox');
    const oldCity = new URL(page.url()).searchParams.get('city');
    const cdp = await context.newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...start, id: 1 }] });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: start.x + 35, y: start.y + 25, id: 1 }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(svg).not.toHaveAttribute('viewBox', oldView!);
      expect(new URL(page.url()).searchParams.get('city')).toBe(oldCity);
      await expect(choices).toHaveCount(0);
      await page.getByRole('button', { name: '지도 전체', exact: true }).click();

      // 두 손가락을 벌리면 그 자리를 두고 확대되고 오므리면 줄어든다. 손가락을 떼도 도시가 골라지지 않는다.
      const whole = await viewWidth(svg);
      await pinch(cdp, start, 30, 90);
      const near = await viewWidth(svg);
      expect(near).toBeLessThan(whole / 2);
      expect(near).toBeGreaterThan(whole / 4);
      await expect(page.getByLabel('현재 지도 배율')).not.toHaveText('1.0배');
      await pinch(cdp, start, 90, 45);
      expect(await viewWidth(svg)).toBeGreaterThan(near * 1.5);
      expect(new URL(page.url()).searchParams.get('city')).toBe(oldCity);
      await expect(choices).toHaveCount(0);
      // 화면 자체가 커지지 않는다(브라우저 확대와 겹치지 않는다).
      expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);

      await page.getByRole('button', { name: '지도 전체', exact: true }).click();
      await tapOverlap(page, svg);
      await page.keyboard.press('Escape');
      await svg.scrollIntoViewIfNeeded();
      const frame = (await svg.boundingBox())!;
      const first = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2, id: 1 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [first, { ...first, id: 2, x: first.x + 25 }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      expect(new URL(page.url()).searchParams.get('city')).toBe(oldCity);
      await expect(choices).toHaveCount(0);
      await expect(draft).toHaveText('저장하지 않은 편집 1건');
      await tapOverlap(page, svg);
      await page.keyboard.press('Escape');
    } finally {
      await cdp.detach();
    }
    await page.getByRole('combobox', { name: '지도 거점', exact: true }).selectOption('40');
    expect(new URL(page.url()).searchParams.get('city')).toBe('40');
    // 손가락으로 쓰는 태블릿도 누르는 자리가 넓고, 키보드로도 고를 수 있다.
    for (const [width, height] of [
      [1024, 768],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      // 확대해 둔 채면 화면 밖 거점은 누르는 자리를 만들지 않는다.
      await page.getByRole('button', { name: '지도 전체', exact: true }).click();
      await expect(targets).toHaveCount(61);
      const city = svg.locator('[data-anchor-key="22"]');
      await city.focus();
      await page.keyboard.press('Enter');
      expect(new URL(page.url()).searchParams.get('city')).toBe('22');
      await svg.locator('[data-anchor-key="40"]').focus();
      await page.keyboard.press('Space');
      expect(new URL(page.url()).searchParams.get('city')).toBe('40');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await page.reload();
    await openTurns(page);
    await expect(editor.getByTestId('draft-state')).toHaveText('저장하지 않은 편집 1건');
    await expect(editor.locator('tr[data-slot="1"]')).toHaveAttribute('data-empty', 'true');
    await openOverview(page);
    await expect(targets).toHaveCount(61);
    expect(
      await hold.db.generalTurn.findMany({
        where: { worldId: ownWorld },
        orderBy: [{ generalId: 'asc' }, { slot: 'asc' }],
      }),
    ).toEqual(before);
    await tapOverlap(page, svg);
    await page.screenshot({ path: info.outputPath('formal-map-choices-phone.png') });
    await hold.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "World" WHERE id = ${ownWorld} FOR UPDATE`;
      const state = await loadWorld(tx, ownWorld!);
      await persistPublicMap(tx, hold!.lease, state, 0, Date.now() - 11 * 60_000, {
        delayMinutes: 10,
        intervalMinutes: 5,
      });
    });
    const anonymous = await browser.newContext({
      baseURL: new URL(page.url()).origin,
      isMobile: true,
      hasTouch: true,
      viewport: { width: 375, height: 900 },
    });
    try {
      const readOnly = await anonymous.newPage();
      await readOnly.goto('/login');
      const worldName = (await hold.db.world.findUniqueOrThrow({ where: { id: ownWorld } })).name;
      await readOnly.getByRole('tab', { name: worldName, exact: true }).click();
      const map = readOnly.getByTestId('public-map').getByTestId('world-map');
      await expect(map).toBeVisible();
      await expect(map.locator('[data-anchor-key]')).toHaveCount(61);
      await expect(map.getByTestId('map-tap-target')).toHaveCount(0);
      await expect(map.locator('[data-anchor-key][role="button"]')).toHaveCount(0);
      await expect(readOnly.getByRole('combobox', { name: '지도 거점', exact: true })).toHaveCount(0);
      await map.scrollIntoViewIfNeeded();
      const marker = (await map.locator('[data-anchor-key="40"]').boundingBox())!;
      await readOnly.touchscreen.tap(marker.x + marker.width / 2, marker.y + marker.height / 2);
      await expect(readOnly.getByRole('group', { name: '겹친 거점 선택', exact: true })).toHaveCount(0);
      expect(new URL(readOnly.url()).pathname).toBe('/login');
      await readOnly.screenshot({ path: info.outputPath('formal-readonly-map-375.png'), fullPage: true });
    } finally {
      await anonymous.close();
    }
    await writeFile(
      info.outputPath('map-target-measurements.json'),
      JSON.stringify({ measurements, wholeResponsiveAcPassed: false }, null, 2),
    );
  })();
  executions.add(execution);
  void execution.finally(() => executions.delete(execution)).catch(() => undefined);
  await execution;
});
