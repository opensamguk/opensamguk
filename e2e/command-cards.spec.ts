import type { inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from '../apps/server/src/router';
import { readFixture } from '../apps/server/test/readFixture';
import { saveFixtureWorld, attachFixtureOwners } from './worldFixture';
import { controlClock } from '../apps/engine/src/world/clock';
import { loadPreset } from '../apps/engine/src/world/resources';
import { commandInitial } from '../packages/rules/test/commandFixture';
import { hashState } from '../packages/shared/src/node/hashState';
import { displayName } from '../apps/web/src/game/names';
import { holdLease, releaseHold } from './game';
import { argsScreen, bandCommand, findCommand, pickerRegion, putFromArgsScreen, toLastStep } from './commandPicker';
import { test, expect, apiQuery } from './t210-fixture';

type Outputs = inferRouterOutputs<AppRouter>;

// AC-P2-29: 자기 PG·실제 API·Vite·Chromium이다. 저장한 NPC에 계정을 붙이는 시험 배치이며 생성/재생 인수는 아니다.
// 작은 폭의 키보드/레이아웃은 이 시험, 실제 터치 조작은 함께 실행하는 mobile-controls가 본다.
test('T4-92 명령 카드의 개인 30칸·국가 12칸 저장과 모바일·키보드', async ({ world }, info) => {
  test.setTimeout(120_000);
  const actor = await world.user('ruler');
  const member = await world.user('member');
  const initial = await readFixture();
  initial.generals[0] = {
    ...initial.generals[0]!,
    officerLevel: 12,
    nextTurnTick: 1_000_000,
  };
  initial.generals[1] = { ...initial.generals[1]!, officerLevel: 1 };
  const { worldId } = await saveFixtureWorld(world.hold.db, initial, {
    name: '명령 카드 인수',
    turnTermMinutes: 60,
    endYear: 201,
    replayFormat: 3,
  });
  const hold = await holdLease(worldId);
  const { page } = actor;
  try {
    await attachFixtureOwners(hold.db, worldId, [{ id: initial.generals[0]!.id, userId: actor.userId }]);
    await attachFixtureOwners(hold.db, worldId, [{ id: initial.generals[1]!.id, userId: member.userId }]);
    await controlClock(hold.db, worldId, 'start');
    await page.goto(`/w/${worldId}/turns`);
    const editor = page.getByTestId('turn-editor').filter({ visible: true });
    const picker = pickerRegion(editor);
    await expect(editor.locator('tr[data-slot]')).toHaveCount(30);
    const listed = await apiQuery<Outputs['commands']['list']>(actor, 'commands.list', { worldId });
    // INT-29 명령 띠: 받은 명령마다 그 묶음 패의 세부 명령 단추로 닿는다. 직위 밖 묶음의 지금 쓸 수 없는 명령은 띠에 남지 않으므로
    // 명령 찾기로 닿는다. 어느 쪽이든 지금 실행할 수 없는 명령(available false)만 흐리고 사유를 적는다(INT-26).
    const reasonOf = (command: (typeof listed)[number]) => command.reason ?? '지금은 실행할 수 없습니다.';
    for (const command of listed) {
      const button = await bandCommand(picker, command.name);
      if (button) {
        await expect(button).toHaveAttribute('aria-describedby', /.+/);
        if (command.available === false) {
          await expect(button).toHaveAttribute('data-available', 'false');
          await expect(button.getByTestId('command-reason')).toHaveText(reasonOf(command));
        } else {
          await expect(button).not.toHaveAttribute('data-available', /.*/);
          await expect(button.getByTestId('command-reason')).toHaveCount(0);
        }
        continue;
      }
      expect(command.available, `${command.name}은 띠에 없으면 지금 쓸 수 없는 명령이어야 한다`).toBe(false);
      await picker.getByLabel('명령 찾기').fill(command.name);
      const option = picker
        .getByRole('radiogroup', { name: '찾은 명령' })
        .getByRole('radio', { name: command.name, exact: true });
      const card = option.locator('xpath=ancestor::label[1]');
      await expect(card).toHaveAttribute('data-available', 'false');
      await expect(card.getByTestId('command-reason')).toHaveText(reasonOf(command));
      await picker.getByLabel('명령 찾기').fill('');
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        // 첫 묶음을 펼쳐 둔다. 묶음 패, 펼친 세부 명령, 명령 찾기 칸은 모든 폭에서 누르는 대상이 44px 이상이다.
        const first = picker.getByRole('group', { name: '명령 분류' }).first().getByRole('button').first();
        if ((await first.getAttribute('aria-expanded')) !== 'true') await first.click();
        const controls = await picker
          .getByRole('group', { name: '명령 분류' })
          .first()
          .getByRole('button')
          .or(picker.getByRole('group', { name: /세부 명령$/ }).getByRole('button'))
          .or(picker.getByLabel('명령 찾기'))
          .evaluateAll((nodes) =>
            nodes.map((node) => {
              const box = node.getBoundingClientRect();
              return { width: box.width, height: box.height };
            }),
          );
        expect(controls.length).toBeGreaterThan(2);
        expect(controls.every((box) => box.width >= 44 && box.height >= 44)).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await picker.screenshot({ path: info.outputPath(`command-cards-${colorScheme}-${width}.png`) });
      }
    }
    // 키보드: 묶음 패는 Tab으로 차례로 가고, 펼친 세부 명령도 Tab으로 닿으며 Escape는 펼친 묶음을 닫고 그 패로 돌아간다.
    await page.setViewportSize({ width: 375, height: 900 });
    const plaque = picker.getByRole('group', { name: '명령 분류' }).first().getByRole('button').first();
    if ((await plaque.getAttribute('aria-expanded')) !== 'true') await plaque.click();
    const firstSub = picker
      .getByRole('group', { name: /세부 명령$/ })
      .getByRole('button')
      .first();
    await firstSub.focus();
    await expect(firstSub).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(picker.getByRole('group', { name: /세부 명령$/ })).toHaveCount(0);
    await expect(plaque).toBeFocused();
    await editor.getByRole('button', { name: '선택 해제', exact: true }).click();
    await editor.locator('tr[data-slot="30"]').click();
    await picker.getByRole('searchbox').fill('농지 개간');
    // 찾기의 Enter는 첫 결과를 띠에서 누른 것과 같이 처리한다. 인자 없는 명령은 띠에서 누를 때처럼 바로 저장된다(INT-29).
    await picker.getByRole('searchbox').press('Enter');
    await expect(editor.locator('tr[data-slot="30"]')).toContainText('농지 개간');
    await expect(editor.getByText('저장했습니다.', { exact: true })).toBeVisible();
    await page.reload();
    await expect(editor.locator('tr[data-slot="30"]')).toContainText('농지 개간');
    let stored = await hold.db.generalTurn.findMany({
      where: { worldId, generalId: initial.generals[0]!.id },
      orderBy: { slot: 'asc' },
    });
    expect(stored).toHaveLength(30);
    expect(stored[29]!.commandKey).toBe('farm');

    const other = await actor.context.newPage();
    try {
      await other.goto(`/w/${worldId}/turns`);
      const late = other.getByTestId('turn-editor').filter({ visible: true });
      await late.getByRole('button', { name: '선택 해제', exact: true }).click();
      await late.locator('tr[data-slot="1"]').click();
      await findCommand(pickerRegion(late), '상업 투자');
      await pickerRegion(late).getByRole('button', { name: '1번 칸에 넣기', exact: true }).click();
      await editor.getByRole('button', { name: '선택 해제', exact: true }).click();
      await editor.locator('tr[data-slot="2"]').click();
      await findCommand(picker, '농지 개간');
      await editor.getByRole('button', { name: '2번 칸에 저장', exact: true }).click();
      await expect(editor.getByText('저장했습니다.', { exact: true })).toBeVisible();
      await late.getByRole('button', { name: '저장', exact: true }).click();
      const conflict = late.getByTestId('stale-alert');
      await expect(conflict).toContainText('다른 곳에서 먼저 바뀌어 최신 목록을 다시 불러왔습니다.');
      await conflict.getByRole('button', { name: '내 편집 다시 적용' }).click();
      await late.getByRole('button', { name: '저장', exact: true }).click();
      await expect(late.getByText('저장했습니다.', { exact: true })).toBeVisible();
      stored = await hold.db.generalTurn.findMany({
        where: { worldId, generalId: initial.generals[0]!.id },
        orderBy: { slot: 'asc' },
      });
      expect(stored[0]!.commandKey).toBe('commerce');
      expect(stored[1]!.commandKey).toBe('farm');
      expect(stored[29]!.commandKey).toBe('farm');
    } finally {
      await other.close();
    }

    await page.goto(`/w/${worldId}/nation/turns`);
    await expect(editor.locator('tr[data-slot]')).toHaveCount(12);
    const national = await apiQuery<Outputs['nationCommands']['list']>(actor, 'nationCommands.list', { worldId });
    // 국가 명령도 띠의 세부 명령이나 명령 찾기로 모두 닿는다.
    for (const command of national) {
      if (await bandCommand(picker, command.name)) continue;
      await picker.getByLabel('명령 찾기').fill(command.name);
      await expect(
        picker.getByRole('radiogroup', { name: '찾은 명령' }).getByRole('radio', { name: command.name, exact: true }),
      ).toBeVisible();
      await picker.getByLabel('명령 찾기').fill('');
    }
    // 마지막에 연 세부 명령 목록이 예턴 줄을 덮으므로 접는다.
    const opened = picker.getByRole('group', { name: '명령 분류' }).locator('[aria-expanded="true"]');
    if (await opened.count()) await opened.first().click();
    await editor.getByRole('button', { name: '선택 해제', exact: true }).click();
    await editor.locator('tr[data-slot="12"]').click();
    await findCommand(picker, '천도');
    // 인자 입력 화면(INT-25)의 도시 목록에서 고른다.
    const capitalName = initial.cities.find((city) => city.cityKey === initial.nations[0]!.capitalCityKey)!.name;
    await page
      .getByRole('radiogroup', { name: '대상 도시' })
      .getByRole('radio', { name: new RegExp(`^${capitalName}`) })
      .click();
    await putFromArgsScreen(page, '12번 칸에 넣기');
    await editor.getByRole('button', { name: '저장', exact: true }).click();
    await expect(editor.getByText('저장했습니다.', { exact: true })).toBeVisible();
    await page.reload();
    await expect(editor.locator('tr[data-slot="12"]')).toContainText('천도');
    const tabs = await apiQuery<Outputs['nationTurns']['get']>(actor, 'nationTurns.get', { worldId });
    const own = tabs.tabs.find((tab) => tab.holder?.generalId === initial.generals[0]!.id);
    expect(own?.slots).toHaveLength(12);
    expect(own?.slots[11]?.commandKey).toBe('nation_capital');
    const request = {
      worldId,
      office: own!.office,
      revision: own!.revision,
      slots: own!.slots.map(({ commandKey, args }) => ({ commandKey, args })),
    };
    const denied = await member.context.request.post('/trpc/nationTurns.set', {
      data: request,
      headers: { Origin: world.stack.webOrigin },
    });
    expect(denied.status()).toBe(403);
    expect((await denied.json()).error.data.code).toBe('FORBIDDEN');
    const invalid = await actor.context.request.post('/trpc/nationTurns.set', {
      data: { ...request, slots: request.slots.slice(1) },
      headers: { Origin: world.stack.webOrigin },
    });
    expect(invalid.status()).toBe(400);
    expect((await invalid.json()).error.data.code).toBe('BAD_REQUEST');
    expect(await apiQuery(actor, 'nationTurns.get', { worldId })).toEqual(tabs);
    expect(
      await hold.db.generalTurn.findMany({
        where: { worldId, generalId: initial.generals[0]!.id },
        orderBy: { slot: 'asc' },
      }),
    ).toEqual(stored);
  } finally {
    await page.close();
    await releaseHold(hold);
  }
});

test('AC-M2-03 프리셋 월드에서 늘 켜진 화계와 대상 도시 칸을 실제 화면에서 선택하고 저장한다', async ({ world }) => {
  test.setTimeout(120_000);
  const actor = await world.user('ruler');
  const db = world.hold.db;
  const content = { id: 'command-test', title: '프리셋 명령 비교' };
  await db.gameResource.upsert({
    where: { kind_name_version: { kind: 'SCENARIO', name: content.id, version: 1 } },
    update: {},
    create: {
      kind: 'SCENARIO',
      name: content.id,
      version: 1,
      status: 'PUBLISHED',
      content,
      contentHash: hashState(content),
      source: 'command-cards browser fixture',
      publishedAt: new Date(),
    },
  });
  // 모든 규칙이 늘 켜져 있으므로 프리셋으로 명령을 고르지 않아도 화계가 있다.
  const initial = commandInitial();
  const general = initial.generals[0]!;
  general.userId = actor.userId;
  const target = initial.cities.find((city) => city.nationId !== null && city.nationId !== general.nationId)!;
  const key = 'speed';
  const preset = await loadPreset(key);
  const { worldId } = await saveFixtureWorld(db, initial, {
    name: '프리셋 명령 비교',
    turnTermMinutes: preset.turnTermMinutes,
    endYear: null,
    preset: { key, value: preset },
  });
  await controlClock(db, worldId, 'start');
  await actor.page.goto(`/w/${worldId}/turns`);
  const editor = actor.page.getByTestId('turn-editor').filter({ visible: true });
  const picker = pickerRegion(editor);
  // 늘 켜진 화계는 띠의 계략 묶음에 있다(INT-29). 칸을 고른 뒤 띠에서 누르면 인자 화면이 열리고, 대상 도시를 골라 넣는다.
  await expect(editor.locator('tr[data-slot]')).toHaveCount(30);
  expect(await bandCommand(picker, '농지 개간')).not.toBeNull();
  await editor.locator('tr[data-slot="1"]').click();
  const fire = await bandCommand(picker, '화계');
  expect(fire).not.toBeNull();
  await fire!.click();
  const cities = actor.page.getByRole('radiogroup', { name: '대상 도시', exact: true });
  await cities.locator(`[data-value="${target.cityKey}"]`).click();
  await putFromArgsScreen(actor.page, '1번 칸에 넣기');
  await editor.getByRole('button', { name: '저장', exact: true }).click();
  await expect(editor.getByText('저장했습니다.', { exact: true })).toBeVisible();
  await actor.page.reload();
  await expect(editor.locator('tr[data-slot="1"]')).toContainText('화계');
  const row = await db.generalTurn.findFirstOrThrow({ where: { worldId, generalId: general.id, slot: 0 } });
  expect(row).toMatchObject({ commandKey: 'fire_attack', args: { cityKey: target.cityKey } });
});

// D-100 국가 명령 상신: 일반 장수가 직위로 넣을 수 없는 국가 명령을 예턴 화면에서 제안하고, 군주가 제안함에서 칸을 정해
// 승인하면 군주의 국가 예턴 그 칸에 들어간다. 제안한 장수의 제안함에는 승인 결과가 보인다(PR #674 Codex 리뷰 2번).
test('D-100 일반 장수가 국가 명령을 제안하고 군주가 제안함에서 승인하면 국가 예턴에 들어간다', async ({ world }) => {
  test.setTimeout(180_000);
  const ruler = await world.user('ruler');
  const member = await world.user('member');
  const initial = await readFixture();
  const lord = initial.generals[0]!;
  initial.generals[0] = { ...lord, officerLevel: 12, nextTurnTick: 1_000_000 };
  initial.generals[1] = {
    ...initial.generals[1]!,
    nationId: lord.nationId,
    cityKey: lord.cityKey,
    officerLevel: 1,
    nextTurnTick: 1_000_000,
  };
  // 천도 대상: 수도 밖의 아군 도시 하나. 고정 월드의 군주 국가는 수도만 가질 수 있어 관문, 싸움터가 아닌 도시를 하나
  // 넘긴다. 천도 검사(packages/rules/src/commands/nation.ts)를 통과하는 대상이다.
  const nation = initial.nations.find((row) => row.id === lord.nationId)!;
  // 다른 국가의 도시를 빼앗으면 그 국가의 수도와 소유 도시가 어긋나므로(nationLifecycle 검사) 주인 없는 도시를 쓴다.
  expect(nation.capitalCityKey, '군주 국가는 수도가 있어야 한다').not.toBeNull();
  const target = initial.cities.find(
    (city) => city.nationId === null && city.kind !== 'PASS' && city.kind !== 'FIELD',
  )!;
  target.nationId = nation.id;
  const { worldId } = await saveFixtureWorld(world.hold.db, initial, {
    name: '명령 상신 인수',
    turnTermMinutes: 60,
    endYear: 201,
    replayFormat: 3,
  });
  const hold = await holdLease(worldId);
  try {
    await attachFixtureOwners(hold.db, worldId, [{ id: initial.generals[0]!.id, userId: ruler.userId }]);
    await attachFixtureOwners(hold.db, worldId, [{ id: initial.generals[1]!.id, userId: member.userId }]);
    await controlClock(hold.db, worldId, 'start');
    const proposable = await apiQuery<Outputs['proposals']['commands']>(member, 'proposals.commands', { worldId });
    expect(proposable.map((command) => command.key)).toContain('nation_capital');

    // 일반 장수: 예턴 화면의 국가 명령 제안을 펼쳐 천도를 고르고 인자 화면 끝에서 사유와 함께 올린다.
    const page = member.page;
    await page.goto(`/w/${worldId}/turns`);
    const box = page.getByTestId('stage-page').getByTestId('nation-proposal');
    await expect(box).toContainText(`국가 명령 제안 ${proposable.length}`, { timeout: 15_000 });
    await box.locator('summary').click();
    const picker = box.getByRole('region', { name: '명령 고르기' });
    await findCommand(picker, '천도');
    // 지금 수도가 아닌 아군 도시로 옮기자고 한다. 사전 검사를 통과하는 실제 천도이고, 저장된 인자까지 본다.
    const capitalName = target.name;
    await page
      .getByRole('radiogroup', { name: '대상 도시' })
      .getByRole('radio', { name: new RegExp(`^${capitalName}`) })
      .click();
    await toLastStep(page);
    await argsScreen(page)
      .getByRole('textbox', { name: /군주와 수뇌에게 올릴 사유/ })
      .fill('도읍을 굳힙시다');
    await argsScreen(page).getByRole('button', { name: '군주와 수뇌에게 제안하기', exact: true }).click();
    await expect(box.getByRole('status')).toHaveText('천도 제안을 올렸습니다. 어떻게 됐는지는 제안함에 나옵니다.');

    // 군주: 제안함에서 5번 칸에 승인한다. 서버에는 0부터 센 4번 칸으로 간다.
    await ruler.page.goto(`/w/${worldId}/inbox`);
    const received = ruler.page.getByRole('region', { name: '받은 명령 제안' });
    await expect(received).toContainText('천도', { timeout: 15_000 });
    await expect(received).toContainText(capitalName);
    await expect(received).toContainText('“도읍을 굳힙시다”');
    await received.getByRole('spinbutton', { name: '국가 예턴 칸' }).fill('5');
    await received.getByRole('button', { name: '5번 칸에 승인', exact: true }).click();
    await expect(received).toHaveCount(0, { timeout: 15_000 });
    const tabs = await apiQuery<Outputs['nationTurns']['get']>(ruler, 'nationTurns.get', { worldId });
    const own = tabs.tabs.find((tab) => tab.holder?.generalId === initial.generals[0]!.id);
    expect(own?.slots[4]?.commandKey).toBe('nation_capital');
    expect(own?.slots[4]?.args).toEqual({ cityKey: target.cityKey });

    // 제안한 장수: 보낸 명령 제안에 승인한 군주와 칸이 보인다.
    await page.goto(`/w/${worldId}/inbox`);
    const sent = page.getByRole('region', { name: '보낸 명령 제안' });
    // 답한 장수는 이름으로 보인다(proposals.list의 byName). 괄호 꼬리는 빼고 보인다.
    await expect(sent).toContainText(`승인됨, ${displayName(lord.name)}`, { timeout: 15_000 });
    await expect(sent).toContainText('5번 칸');
  } finally {
    await releaseHold(hold);
  }
});
