import type { inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from '../apps/server/src/router';
import { readFixture } from '../apps/server/test/readFixture';
import { saveFixtureWorld, attachFixtureOwners } from './worldFixture';
import { controlClock } from '../apps/engine/src/world/clock';
import { holdLease, releaseHold, openGameMenu, openOverview, openTurns } from './game';
import { test, expect, apiQuery } from './t210-fixture';
import { pickerRegion } from './commandPicker';

type Outputs = inferRouterOutputs<AppRouter>;

// T4-97 AC-P2-34: 자기 PG·실제 API·Vite·Chromium이다. 저장한 NPC에 계정을 붙이는 시험 배치이며 생성/재생 인수는 아니다.
// [전체] 메뉴의 계정 줄(U1), 장수 목록 아래 예턴 단추의 상태와 도시에서 명령 고르기(U2)를 실제 저장·재접속·충돌까지 본다.
test('T4-97 게임 화면의 계정 메뉴, 예턴 상태, 도시에서 명령 고르기와 실제 저장·충돌', async ({ world }, info) => {
  test.setTimeout(120_000);
  const actor = await world.user('ruler');
  const initial = await readFixture();
  initial.generals[0] = { ...initial.generals[0]!, nextTurnTick: 1_000_000 };
  const { worldId } = await saveFixtureWorld(world.hold.db, initial, {
    name: '메인 HUD 인수',
    turnTermMinutes: 60,
    endYear: 201,
    replayFormat: 3,
  });
  const hold = await holdLease(worldId);
  const { page } = actor;
  const generalId = initial.generals[0]!.id;
  try {
    await attachFixtureOwners(hold.db, worldId, [{ id: generalId, userId: actor.userId }]);
    await controlClock(hold.db, worldId, 'start');
    await page.goto(`/w/${worldId}`);
    const editor = page.getByTestId('map-stage').getByTestId('turn-editor');
    await expect(editor.locator('tr[data-slot]')).toHaveCount(30);
    const turnsButton = page.getByRole('button', { name: /^예턴/ });
    const turnStatus = page.getByTestId('main-turn-status');
    await expect(turnStatus).toHaveText('저장된 목록');
    // 예턴 단추를 읽으면 저장 상태도 함께 들린다.
    await expect(turnsButton).toHaveAccessibleDescription('저장된 목록');

    // U1: 로비, 계정, 로그아웃은 어느 크기에서나 [전체] 메뉴의 맨 아래 줄에 있다.
    for (const [width, height] of [
      [844, 390],
      [1024, 768],
      [1440, 900],
    ] as const)
      await test.step(`${width}x${height} 계정 줄`, async () => {
        await page.setViewportSize({ width, height });
        const menu = await openGameMenu(page);
        for (const control of [
          menu.getByRole('link', { name: '로비', exact: true }),
          menu.getByRole('link', { name: '내 계정', exact: true }),
          menu.getByRole('link', { name: '알림 설정', exact: true }),
          menu.getByRole('button', { name: '로그아웃', exact: true }),
        ]) {
          await control.scrollIntoViewIfNeeded();
          const box = (await control.boundingBox())!;
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.height).toBeGreaterThanOrEqual(44);
        }
        await page.screenshot({ path: info.outputPath(`t4-97-menu-${width}.png`) });
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
        const badgeBox = (await turnsButton.boundingBox())!;
        expect(badgeBox.width).toBeGreaterThanOrEqual(44);
        expect(badgeBox.height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await page.screenshot({ path: info.outputPath(`t4-97-main-${width}.png`) });
      });

    // U2: 지도에서 고른 도시로 성 화면의 명령 띠에 가서 고르고 넣는다. 바로 넣지 않으며 대상 도시 기본값만 채운다.
    const map = await apiQuery<Outputs['world']['map']>(actor, 'world.map', { worldId });
    const target = map.cities.find((city) => city.key !== initial.generals[0]!.cityKey)!;
    const commands = await apiQuery<Outputs['commands']['list']>(actor, 'commands.list', { worldId });
    // 인자가 도시 하나뿐인 이동 명령을 고른다. cityKey만 보고 첫 명령을 고르면 INT-29의 성 건물 명령처럼 다른 인자도
    // 필요한 명령이 잡혀 넣기 단추가 막힌다.
    const move = commands.find((command) => {
      const properties = (command.argsSchema as { properties?: Record<string, unknown> }).properties ?? {};
      return command.key === 'move' && Object.keys(properties).join() === 'cityKey';
    })!;
    expect(move).toBeDefined();
    await (await openOverview(page)).locator(`[data-city-key="${target.key}"]`).click();
    await expect(page).toHaveURL(new RegExp(`[?&]city=${target.key}`));
    await page.getByRole('button', { name: '이 도시로 명령 고르기', exact: true }).click();
    // 성 화면으로 돌아와 명령 띠의 첫 패에 초점이 선다.
    await expect(page.getByTestId('map-stage')).toHaveAttribute('data-view', 'city');
    await expect(
      pickerRegion(page).getByRole('group', { name: '명령 분류' }).first().getByRole('button').first(),
    ).toBeFocused();
    await expect(turnStatus).toHaveText('저장된 목록');
    // 칸을 직접 고르지 않았으면 비어 있는 첫 칸이 대상이다.
    await openTurns(page);
    await pickerRegion(editor).getByLabel('명령 찾기').fill(move.name);
    await pickerRegion(editor).getByRole('radio', { name: move.name, exact: true }).check();
    await expect(
      page.getByRole('radiogroup', { name: '대상 도시' }).getByRole('radio', { name: new RegExp(`^${target.name}`) }),
    ).toHaveAttribute('aria-checked', 'true');
    const slot = Number(await editor.locator('tr[data-empty="true"]').first().getAttribute('data-slot'));
    // 인자가 있는 명령은 인자 화면(대상 도시 목록이 있는 dialog)에서 넣는다. 성 화면에서는 이 화면이 예턴 편집기 밖에
    // 그려지므로 화면 전체에서 찾는다. 막힌 단추는 이름에 '(사용 불가)'가 붙으니, 막혀 있으면 이유를 펼쳐 실패 문구에 담는다.
    const argsScreen = page.getByTestId('command-args-screen');
    // 단계가 여럿인 인자 화면은 마지막 단계에서만 넣기 단추를 보인다(CommandArgsScreen의 data-final). 다음 단계로 끝까지 간다.
    for (let guard = 0; guard < 5; guard++) {
      const next = argsScreen.getByRole('button', { name: /^다음: / });
      if ((await next.count()) === 0) break;
      await next.click();
    }
    const blocked = argsScreen.getByRole('button', { name: `${slot}번 칸에 넣기 (사용 불가)`, exact: true });
    if ((await blocked.count()) > 0) {
      await blocked.first().click();
      const reason = await argsScreen.getByRole('note').first().textContent();
      throw new Error(`${slot}번 칸에 넣기 단추가 막혀 있습니다: ${reason ?? '이유 없음'}`);
    }
    await argsScreen.getByRole('button', { name: `${slot}번 칸에 넣기`, exact: true }).click();
    await expect(turnStatus).toHaveText('저장하지 않은 편집 1건');
    await expect(turnsButton).toContainText('1');
    await expect(turnsButton).toHaveAccessibleDescription('저장하지 않은 편집 1건');
    await page.screenshot({ path: info.outputPath('t4-97-unsaved-1440.png') });
    await editor.getByRole('button', { name: '저장', exact: true }).click();
    await expect(editor.getByText('저장했습니다.', { exact: true })).toBeVisible();
    await expect(turnStatus).toHaveText('저장된 목록');
    let stored = await hold.db.generalTurn.findMany({ where: { worldId, generalId }, orderBy: { slot: 'asc' } });
    expect(stored).toHaveLength(30);
    expect(stored[slot - 1]).toMatchObject({ commandKey: move.key, args: { cityKey: target.key } });
    await page.reload();
    await openTurns(page);
    await expect(editor.locator(`tr[data-slot="${slot}"]`)).toContainText(move.name);
    await expect(turnStatus).toHaveText('저장된 목록');

    // 두 탭 충돌: 늦은 탭의 예턴 단추도 충돌 상태가 되고 다시 적용해 저장하면 저장된 목록으로 돌아온다.
    const other = await actor.context.newPage();
    try {
      await other.goto(`/w/${worldId}`);
      const late = await openTurns(other);
      const lateStatus = other.getByTestId('main-turn-status');
      await late.locator('tr[data-slot="29"]').click();
      await pickerRegion(late).getByLabel('명령 찾기').fill('농지 개간');
      await pickerRegion(late).getByRole('radio', { name: '농지 개간', exact: true }).check();
      await pickerRegion(late).getByRole('button', { name: '29번 칸에 넣기', exact: true }).click();
      await expect(lateStatus).toHaveText('저장하지 않은 편집 1건');
      await editor.getByRole('button', { name: '선택 해제', exact: true }).click();
      await editor.locator('tr[data-slot="30"]').click();
      await pickerRegion(editor).getByLabel('명령 찾기').fill('농지 개간');
      await pickerRegion(editor).getByRole('radio', { name: '농지 개간', exact: true }).check();
      await pickerRegion(editor).getByRole('button', { name: '30번 칸에 넣기', exact: true }).click();
      await editor.getByRole('button', { name: '저장', exact: true }).click();
      await expect(editor.getByText('저장했습니다.', { exact: true })).toBeVisible();
      await late.getByRole('button', { name: '저장', exact: true }).click();
      await expect(late.getByTestId('stale-alert')).toBeVisible();
      await expect(other.getByRole('button', { name: /^예턴/ })).toContainText('!');
      await expect(lateStatus).toHaveText('다른 곳에서 바뀐 예턴과 겹침: 보관한 편집 1건');
      await other.screenshot({ path: info.outputPath('t4-97-conflict.png') });
      await late.getByTestId('stale-alert').getByRole('button', { name: '내 편집 다시 적용' }).click();
      await late.getByRole('button', { name: '저장', exact: true }).click();
      await expect(late.getByText('저장했습니다.', { exact: true })).toBeVisible();
      await expect(lateStatus).toHaveText('저장된 목록');
      stored = await hold.db.generalTurn.findMany({ where: { worldId, generalId }, orderBy: { slot: 'asc' } });
      expect(stored[28]!.commandKey).toBe('farm');
      expect(stored[29]!.commandKey).toBe('farm');
      expect(stored[slot - 1]).toMatchObject({ commandKey: move.key, args: { cityKey: target.key } });
    } finally {
      await other.close();
    }
    await (await openGameMenu(page)).getByRole('button', { name: '로그아웃', exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
  } finally {
    await page.close();
    await releaseHold(hold);
  }
});
