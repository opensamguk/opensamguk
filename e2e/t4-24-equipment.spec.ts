import { randomUUID } from 'node:crypto';
import type { Browser, Locator } from '@playwright/test';
import {
  buildCreatedGeneral,
  buildInitialWorld,
  STANDARD_EQUIPMENT_CONFIG,
  logisticsStateSchema,
} from '../packages/rules/src/index';
import { operationalInput } from '../packages/rules/test/operationalMapFixture';
import { TEST_EQUIPMENT_LOGISTICS_CONFIG } from '../packages/rules/src/equipment/testFixture';
import { newSession } from '../apps/server/src/auth/session';
import { acquireLease, releaseLease } from '../apps/engine/src/lease';
import { TurnLoop } from '../apps/engine/src/turnLoop';
import { saveFixtureWorld } from './worldFixture';
import { controlClock } from '../apps/engine/src/world/clock';
import { seatFoundedNation, takeFoundedNation } from '../tools/foundedNation';
import { test, expect, type LegalStack } from './legalFixture';
import { pickerRegion } from './commandPicker';
import { openPanel, openTurns } from './game';

async function textContrast(locator: Locator) {
  return locator.evaluate((node) => {
    const rgb = (value: string) => value.match(/[\d.]+/g)!.map(Number);
    const luminance = (values: number[]) =>
      values.slice(0, 3).reduce((sum, value, index) => {
        const channel = value / 255;
        return (
          sum +
          (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index]!
        );
      }, 0);
    let background: Element | null = node;
    while (background) {
      const color = rgb(getComputedStyle(background).backgroundColor);
      if (color.length === 3 || color[3] === 1) {
        const a = luminance(rgb(getComputedStyle(node).color)),
          b = luminance(color);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      }
      background = background.parentElement;
    }
    throw Error('실제 불투명 배경색이 없습니다.');
  });
}

// AC-P2-12·30·34: 인공 3도시·2NPC의 실제 공개 웹·HTTP·PG·엔진이다. 성장·재생·정식491·전체 기수 증거는 아니다.
async function actor(stack: LegalStack, browser: Browser) {
  const id = randomUUID(),
    session = newSession(Date.now());
  await stack.db.user.create({
    data: {
      id,
      email: `${id}@example.invalid`,
      emailVerifiedAt: new Date(),
      passwordHash: 'not-a-login-hash',
      sessions: { create: { id: session.id, expiresAt: session.expiresAt } },
    },
  });
  const context = await browser.newContext({ baseURL: stack.origin, viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: 'sid', value: session.token, url: stack.origin, httpOnly: true, sameSite: 'Lax' }]);
  return { id, context, page: await context.newPage() };
}

test('T4-24 장비 카드 예약·실제 매매·100 초과 표시와 세 화면 폭', async ({ legalStack: stack, browser }, info) => {
  test.setTimeout(120000);
  const player = await actor(stack, browser),
    page = player.page,
    errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const input = operationalInput(),
    template = input.map.sites.find((site) => site.kind === 'CITY')!;
  if (template.kind !== 'CITY') throw Error('시험 도시가 없습니다.');
  input.map.sites.push({
    ...template,
    id: 'city:3',
    name: '장비도시',
    // 가장 큰 성에는 상인이 늘 있다. 첫 달에 쌀을 팔아 장비 값을 마련한다.
    level: 8,
    anchorKey: 3,
    legacyCityId: 3,
    position: { x: 700, y: 500 },
    initial: { ...template.initial, population: 20000, security: 10000 },
    max: { ...template.max, population: 40000, security: 10000 },
  });
  input.map.routes.push({
    id: 'route:3',
    from: 'city:2',
    to: 'city:3',
    mode: 'LAND',
    direction: 'BOTH',
    enabled: true,
  });
  const initial = buildInitialWorld(input),
    payload = {
      name: '장비화면',
      sex: 'MALE' as const,
      leadership: 40,
      strength: 90,
      intel: 40,
      politics: 50,
      charm: 55,
      portraitId: null,
    };
  initial.generals = initial.generals.map((general) => ({ ...general, crew: 0, nextTurnTick: 1_000_000_000 }));
  initial.diplomacies = [{ nationA: 1, nationB: 2, state: 'NON_AGGRESSION', untilTick: 1_000_000 }];
  let selected: ReturnType<typeof buildCreatedGeneral> | undefined;
  for (let index = 0; index < 100; index++) {
    initial.seed = `equipment-browser-${index}`;
    const created = buildCreatedGeneral({
      id: 3,
      userId: player.id,
      payload,
      seed: initial.seed,
      startYear: initial.startYear,
      tick: 0,
      monthlyTick: 0,
      cityKeys: [1, 2, 3],
      unitSet: initial.unitSet,
    });
    if (created.cityKey === 3 && created.nextTurnTick > 2 && created.nextTurnTick < 10000) {
      selected = created;
      break;
    }
  }
  if (!selected) throw Error('장비도시에서 시작하는 시드가 없습니다.');
  seatFoundedNation(initial, selected, { name: '장비국', color: '#334455' });
  const logistics = structuredClone(TEST_EQUIPMENT_LOGISTICS_CONFIG);
  logistics.capacity.base = 10000;
  logistics.specialties = [{ cityKey: 3, good: 'iron', perMonth: 500 }];
  const { worldId } = await saveFixtureWorld(stack.db, initial, {
    name: '장비 화면 검증',
    turnTermMinutes: 60,
    endYear: null,
    replayFormat: 3,
    featureData: { 'logistics-v1': logistics, 'equipment-v1': STANDARD_EQUIPMENT_CONFIG },
  });
  const advance = async (tick: number) => {
    const lease = await acquireLease(stack.db, worldId, randomUUID(), 120000);
    if (!lease) throw Error('장비 화면 검증 실행권이 없습니다.');
    try {
      await new TurnLoop(stack.db, lease).advanceTo(tick);
    } finally {
      await releaseLease(stack.db, lease);
    }
  };
  const general = () =>
    stack.db.general.findUniqueOrThrow({ where: { worldId_userId: { worldId, userId: player.id } } });
  const order = async (commandKey: string, args: unknown) => {
    const g = await general();
    const response = await page.request.post('/trpc/turns.set', {
      headers: { origin: stack.origin },
      data: {
        worldId,
        revision: g.turnRevision,
        slots: Array.from({ length: 30 }, (_, index) => (index === 0 ? { commandKey, args } : null)),
      },
    });
    expect(response.status(), await response.text()).toBe(200);
    await advance(g.nextTurnTick - 1);
    await advance(g.nextTurnTick);
  };
  try {
    await controlClock(stack.db, worldId, 'start');
    await takeFoundedNation(stack.db, worldId, player.id, selected.id);
    await advance(0);
    await order('trade_rice', { amount: 1000, buy: false });
    // 성장 완료 고정물이다. 생성 상한90을 바꾸거나 성장 과정의 증거로 세지 않는다.
    await stack.db.general.update({
      where: { worldId_userId: { worldId, userId: player.id } },
      data: { strength: 100 },
    });
    await advance((await general()).nextTurnTick - 1);
    const before = await general();
    const stock = logisticsStateSchema.parse(
      (await stack.db.world.findUniqueOrThrow({ where: { id: worldId } })).logisticsState,
    ).cities['3']!.iron;
    await page.goto(`/w/${worldId}`);
    const editor = await openTurns(page),
      picker = pickerRegion(editor);
    await editor.getByRole('button', { name: '선택 해제', exact: true }).click();
    await editor.locator('tr[data-slot="1"]').click();
    await picker.getByRole('searchbox').fill('장비');
    await picker.getByRole('radio', { name: '장비매매', exact: true }).check();
    // 장비매매 인자 화면은 '품목'과 '확인' 두 단계다. 장비 칸과 품목은 첫 단계에, 넣기 단추는 마지막 단계에만 보인다
    // (CommandArgsScreen의 data-final). 넣기 단추를 쓰기 전에 확인 단계로 간다.
    const argsScreen = page.getByTestId('command-args-screen');
    const put = argsScreen.getByRole('button', { name: '1번 칸에 넣기', exact: true });
    const toConfirm = async () => {
      const next = argsScreen.getByRole('button', { name: '다음: 확인', exact: true });
      if ((await next.count()) > 0) await next.click();
    };
    const toItems = async () => {
      const back = argsScreen.getByRole('button', { name: '이전', exact: true });
      if ((await back.count()) > 0 && (await back.isEnabled())) await back.click();
    };
    const slot = picker.getByRole('combobox', { name: '장비 칸', exact: true }),
      item = picker.getByRole('combobox', { name: '매매할 장비', exact: true });
    await slot.selectOption('weapon');
    await item.selectOption('weapon_01');
    await expect(picker.getByText('금 1,000, 무력 +1', { exact: false }).last()).toBeVisible();
    await expect(picker.getByText('철 5', { exact: false }).last()).toBeVisible();
    await slot.focus();
    await page.keyboard.press('Tab');
    await expect(item).toBeFocused();
    for (const colorScheme of ['light', 'dark'] as const)
      for (const [width, height] of [
        [844, 390],
        [1024, 768],
        [1440, 900],
      ] as const) {
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize({ width, height });
        const measure = async (control: typeof slot) => {
          const box = (await control.boundingBox())!;
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
        };
        await measure(slot);
        await measure(item);
        await toConfirm();
        await measure(put);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await argsScreen.screenshot({ path: info.outputPath(`t4-24-trade-${colorScheme}-${width}.png`) });
        await toItems();
      }
    await toConfirm();
    await put.click();
    await editor.getByRole('button', { name: '저장', exact: true }).click();
    await expect(editor.getByText('저장했습니다.', { exact: true })).toBeVisible();
    expect(
      await stack.db.generalTurn.findUniqueOrThrow({
        where: { worldId_generalId_slot: { worldId, generalId: before.id, slot: 0 } },
      }),
    ).toMatchObject({ commandKey: 'equipment_trade', args: { slot: 'weapon', itemKey: 'weapon_01' } });
    await advance(before.nextTurnTick);
    // SSE가 실제 저장 결과를 다시 조회해야 한다. 새로고침으로 갱신 누락을 숨기지 않는다.
    const equipment = page.getByRole('region', { name: '장착 장비', exact: true });
    // 장수 판을 열어 둔 채 값이 바뀌는지 본다.
    const generalPanel = (await openPanel(page, '장수')).locator(`[data-general-id="${before.id}"]`);
    await expect(equipment.getByText('단도', { exact: true })).toBeVisible();
    // 이름 옆에 장비 효과를 적는다 (INT-25 p3-generals-20).
    await expect(equipment.getByTestId('equipment-effect')).toHaveText('(무력 +1)');
    await expect(generalPanel.getByText('101', { exact: true })).toBeVisible();
    await expect(generalPanel.getByText('장비 +1', { exact: true })).toBeVisible();
    const bought = await general();
    expect(bought.strength).toBe(100);
    expect(bought.gold).toBe(before.gold - 1000);
    expect(
      logisticsStateSchema.parse((await stack.db.world.findUniqueOrThrow({ where: { id: worldId } })).logisticsState)
        .cities['3']!.iron,
    ).toBe(stock - 5);
    for (const colorScheme of ['light', 'dark'] as const)
      for (const [width, height] of [
        [844, 390],
        [1024, 768],
        [1440, 900],
      ] as const) {
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize({ width, height });
        await generalPanel.evaluate((node) => node.scrollIntoView({ block: 'center' }));
        await generalPanel.screenshot({ path: info.outputPath(`t4-24-stats-${colorScheme}-${width}.png`) });
        expect(await textContrast(generalPanel.getByText('장비 +1', { exact: true }))).toBeGreaterThanOrEqual(4.5);
      }
    await openTurns(page);
    // 넣으면 인자 입력 화면이 닫힌다 (INT-25). 같은 칸을 다시 골라 화면을 연다.
    await editor.getByRole('button', { name: '선택 해제', exact: true }).click();
    await editor.locator('tr[data-slot="1"]').click();
    await picker.getByRole('searchbox').fill('장비');
    await picker.getByRole('radio', { name: '장비매매', exact: true }).check();
    await slot.selectOption('weapon');
    await item.selectOption('weapon_06');
    // 지금 상태의 경고는 30칸 표의 사전 검사와 같은 말이고, 경고가 있어도 넣을 수 있다고 바로 이어 적는다.
    const condition = picker.getByRole('note').filter({ hasText: '사전 검사 경고:' });
    await expect(picker.getByText(/경고가 있어도 넣을 수 있고/)).toBeVisible();
    const replacement = picker.getByRole('note').filter({ hasText: '교체하면 지금 낀 장비 값은 돌려받지 못합니다.' });
    await expect(condition).toBeVisible();
    await expect(replacement).toBeVisible();
    await toConfirm();
    await expect(put).toBeEnabled();
    await toItems();
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 844, height: 390 });
      expect(await textContrast(condition)).toBeGreaterThanOrEqual(4.5);
      expect(await textContrast(replacement)).toBeGreaterThanOrEqual(4.5);
      await picker.screenshot({ path: info.outputPath(`t4-24-warning-${colorScheme}-phone.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await slot.selectOption('book');
    await item.selectOption('book_05');
    await picker.screenshot({ path: info.outputPath('t4-24-long-name-dark-1440.png') });
    await page.reload();
    await openPanel(page, '장수');
    await expect(equipment.getByText('단도', { exact: true })).toBeVisible();
    await openTurns(page);
    await editor.getByRole('button', { name: '선택 해제', exact: true }).click();
    await editor.locator('tr[data-slot="1"]').click();
    await picker.getByRole('searchbox').fill('장비');
    await picker.getByRole('radio', { name: '장비매매', exact: true }).check();
    await slot.selectOption('weapon');
    await item.selectOption('none');
    await expect(picker.getByText('지금 낀 장비를 팔면 받는 값: 금 500', { exact: true })).toBeVisible();
    await toConfirm();
    await put.click();
    await editor.getByRole('button', { name: '저장', exact: true }).click();
    await expect(editor.getByText('저장했습니다.', { exact: true })).toBeVisible();
    await advance(bought.nextTurnTick - 1);
    const saleGold = (await general()).gold;
    await openPanel(page, '장수');
    await advance(bought.nextTurnTick);
    await expect(equipment.getByText('단도', { exact: true })).toHaveCount(0);
    await expect(generalPanel.getByText('장비 +1', { exact: true })).toHaveCount(0);
    expect((await general()).gold).toBe(saleGold + 500);

    // AC-P2-34: 실제 연결 실패에서 장수 칸과 장비 카드가 공통 오류 칸을 보이고, 다시 시도가 휴대폰 가로에서도 44px이며 복구된다.
    // 같은 HTTP 배치의 다른 조회도 함께 끊길 수 있어 복구 뒤 새 문서에서 다시 확인한다.
    await page.setViewportSize({ width: 844, height: 390 });
    await page.route('**/trpc/**', async (route) => {
      if (route.request().url().includes('equipment.mine')) await route.abort('failed');
      else await route.continue();
    });
    await page.reload();
    await openPanel(page, '장수');
    const statusAlert = generalPanel.getByRole('alert').filter({ hasText: '장비 정보를 불러오지 못했습니다.' });
    await expect(statusAlert).toBeVisible({ timeout: 20_000 });
    await expect(generalPanel.getByText('무력', { exact: true }).locator('xpath=following-sibling::dd')).toHaveText(
      /^100(?: |$)/, // 뒤에 성장 경험치가 붙는다.
    );
    // 장수 판과 예턴은 창 자리 하나를 나눠 쓰므로 장수 판의 다시 시도를 먼저 잰다.
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      const box = (await statusAlert.getByRole('button', { name: '다시 시도', exact: true }).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(845);
      await generalPanel.screenshot({ path: info.outputPath(`t4-24-retry-stats-${colorScheme}-phone.png`) });
    }
    // 휴대폰 가로에서는 띠에 찾기 칸이 없다. 넓은 창에서 고른 뒤 줄여 인자 화면을 잰다.
    await page.setViewportSize({ width: 1440, height: 900 });
    await openTurns(page);
    await editor.getByRole('button', { name: '선택 해제', exact: true }).click();
    await editor.locator('tr[data-slot="1"]').click();
    await picker.getByRole('searchbox').fill('장비');
    await picker.getByRole('radio', { name: '장비매매', exact: true }).check();
    const pickerAlert = picker.getByRole('alert').filter({ hasText: '장비 정보를 불러오지 못했습니다.' });
    await expect(pickerAlert).toBeVisible();
    await page.setViewportSize({ width: 844, height: 390 });
    // 오류 상자와 다시 시도는 품목 단계에 있고, 막힌 넣기 단추는 확인 단계에 있다.
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      const box = (await pickerAlert.getByRole('button', { name: '다시 시도', exact: true }).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(845);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await picker.screenshot({ path: info.outputPath(`t4-24-retry-trade-${colorScheme}-phone.png`) });
    }
    await toConfirm();
    await expect(argsScreen.getByRole('button', { name: '1번 칸에 넣기 (사용 불가)', exact: true })).toBeVisible();
    await toItems();
    await page.unroute('**/trpc/**');
    await pickerAlert.getByRole('button', { name: '다시 시도', exact: true }).click();
    await expect(slot).toBeVisible();
    // 인자 입력 화면을 닫고 장수 판에서 장비 카드가 돌아온 것을 본다.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('command-args-screen')).toBeHidden();
    await openPanel(page, '장수');
    await expect(equipment.getByText('미장착', { exact: true }).first()).toBeVisible();
    await expect(statusAlert).toHaveCount(0);
    await page.reload();
    await openPanel(page, '장수');
    await expect(equipment).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await player.context.close();
    await stack.db.world.delete({ where: { id: worldId } });
    await stack.db.user.delete({ where: { id: player.id } });
  }
});
