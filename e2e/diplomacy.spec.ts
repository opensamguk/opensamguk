import { expect, test, type Browser, type Page } from '@playwright/test';
import { createAccount, withE2eDb } from './account';
import { pickerRegion, putPicked } from './commandPicker';
import {
  createGeneralByApi,
  e2eFeatureWorld,
  mutate,
  placeGeneral,
  query,
  stubPortraits,
  turns,
  waitTurnWindow,
  openTurns,
} from './game';

// T2-08 · AC-M2-06, AC-M2-14 화면: 외교실 조약서와 예턴 편집의 교역 대상.
// T2-07이 main에 병합됐으므로 실제 API·엔진으로 실행한다.
// 계약: docs/plans/T2-07.md API 계약, 화면: docs/plans/T2-08.md.

test.describe.configure({ timeout: 180_000 });

const ownedWorlds = new Set<string>();
async function diplomacyWorld() {
  // 외교 입력(제안, 수락, 파기)은 엔진이 바로 처리하고 이 시험들은 월 진행을 기다리지 않는다. 1030 한 달 처리는
  // 36~43초(실측)라 1분 턴 월드가 여럿 돌면 CI의 공용 월드 엔진까지 밀린다. 60분 턴으로 만든다.
  const id = await e2eFeatureWorld({ npcNations: false, turnTermMinutes: 60 });
  ownedWorlds.add(id);
  return id;
}

test.afterEach(async () => {
  for (const id of ownedWorlds) await withE2eDb((db) => db.world.update({ where: { id }, data: { status: 'PAUSED' } }));
  ownedWorlds.clear();
});

interface Ruler {
  page: Page;
  generalId: number;
  nationId: number;
}

interface MapData {
  cities: Array<{ key: number; name: string; nationId: number | null; links: number[] }>;
  nations: Array<{ id: number; name: string }>;
}

// 새 계정·장수를 만들고 DB에서 그 장수를 nationId 국가의 직책자로 둔다. 군주 12, 참모 11, 수뇌 5~10 (T2-05 표).
async function officer(browser: Browser, world: string, nationId: number, officerLevel: number): Promise<Ruler> {
  const page = await (await browser.newContext()).newPage();
  await stubPortraits(page);
  await createAccount(page);
  const general = await createGeneralByApi(page, world);
  const city = await withE2eDb((db) =>
    db.city.findFirstOrThrow({ where: { worldId: world, nationId }, select: { cityKey: true } }),
  );
  await placeGeneral(world, general.id, { nationId, officerLevel, cityKey: city.cityKey });
  return { page, generalId: general.id, nationId };
}

async function nations(page: Page, world: string): Promise<MapData> {
  return query<MapData>(page, 'world.map', { worldId: world });
}

const setGold = (world: string, nationId: number, gold: number) =>
  withE2eDb((db) => db.nation.update({ where: { worldId_id: { worldId: world, id: nationId } }, data: { gold } }));

const card = (page: Page) => page.getByTestId('treaty-card').first();

// API로 제안하고 엔진 처리 결과까지 기다린다. 화면 시험의 준비 단계다.
// treaty.propose 입력은 worldId·requestId·toNationId·clauses뿐이다. 제안 기한은 엔진이 정하고 다른 키는 서버가 거부한다.
async function proposeByApi(page: Page, world: string, toNationId: number, clauses: unknown[]) {
  const requestId = crypto.randomUUID();
  const outcome = await mutate<{ status: string }>(page, 'treaty.propose', {
    worldId: world,
    requestId,
    toNationId,
    clauses,
  });
  if (outcome.status === 'pending')
    await expect
      .poll(async () => (await query<{ status: string }>(page, 'treaty.request', { worldId: world, requestId })).status)
      .toBe('applied');
}

async function acceptByApi(page: Page, world: string) {
  const list = await query<{ items: Array<{ id: string; status: string; incoming: boolean }> }>(page, 'treaty.list', {
    worldId: world,
  });
  const treatyId = list.items.find((t) => t.status === 'PROPOSED' && t.incoming)!.id;
  const requestId = crypto.randomUUID();
  await mutate(page, 'treaty.respond', { worldId: world, requestId, treatyId, accept: true });
  await expect
    .poll(async () => (await query<{ status: string }>(page, 'treaty.request', { worldId: world, requestId })).status)
    .toBe('applied');
  return treatyId;
}

test.describe('외교실', () => {
  let world: string;
  let map: MapData;

  test.beforeEach(async ({ page }) => {
    await createAccount(page);
    world = await diplomacyWorld();
    map = await nations(page, world);
  });

  test('비공개 외교 문서를 보내고 지정된 외교권자가 확인한 뒤 승인한다', async ({ browser }) => {
    const [x, y] = map.nations;
    const a = await officer(browser, world, x!.id, 12);
    const b = await officer(browser, world, y!.id, 12);
    const delegate = await officer(browser, world, y!.id, 1);
    await b.page.goto(`/w/${world}/nation/personnel`);
    const appointments = b.page.getByRole('region', { name: '외교권자와 조언자' });
    await appointments.getByLabel('지정할 장수').selectOption(String(delegate.generalId));
    await appointments.getByLabel('외교 직책').selectOption('AMBASSADOR');
    await appointments.getByRole('button', { name: '적용' }).click();
    await expect(appointments.getByText('지정 없음')).toHaveCount(1);
    const path = `/w/${world}/diplomacy?tab=documents`;
    await a.page.goto(path);
    const form = a.page.getByRole('form', { name: '외교 문서 작성' });
    await form.getByLabel('받는 국가').selectOption(String(y!.id));
    await form.getByLabel('요약').fill('공동 방어 협의');
    await form.getByLabel('비공개 본문').fill('수비 방향과 병력은 양국 외교부만 확인합니다.');
    await form.getByRole('button', { name: '문서 보내기' }).click();
    const document = (page: Page) => page.getByRole('article', { name: /외교 문서 #/ });
    await expect(document(a.page)).toContainText('승인 대기');
    await delegate.page.goto(path);
    await expect(document(delegate.page)).toContainText('공동 방어 협의');
    await document(delegate.page).getByText('비공개 본문', { exact: true }).click();
    await expect(document(delegate.page).getByText('수비 방향과 병력은 양국 외교부만 확인합니다.')).toBeVisible();
    await document(delegate.page).getByRole('button', { name: '승인', exact: true }).click();
    await expect(document(delegate.page)).toContainText('승인 대기');
    await document(delegate.page).getByRole('button', { name: '승인 확인' }).click();
    await expect(document(delegate.page)).toContainText('승인됨');
  });

  test('군주 A가 불가침을 제안하고 군주 B가 수락하면 결과가 정해진 뒤에만 양쪽에 진행 중으로 보인다', async ({
    browser,
  }) => {
    const [x, y] = map.nations;
    const a = await officer(browser, world, x!.id, 12);
    const b = await officer(browser, world, y!.id, 12);
    await setGold(world, x!.id, 100_000);
    await setGold(world, y!.id, 100_000);

    await a.page.goto(`/w/${world}/diplomacy?tab=write`);
    await a.page.getByLabel('상대').selectOption(String(y!.id));
    await a.page.getByLabel('불가침').check();
    await a.page.getByLabel('기간(개월)', { exact: true }).fill('24');
    await expect(a.page.getByTestId('treaty-cost')).toContainText('비용 우리 금');
    await a.page.getByRole('button', { name: '제안 보내기' }).click();
    // 엔진이 처리하기 전에는 성공 문구가 없다.
    const requests = a.page.getByTestId('treaty-requests');
    await expect(requests.locator('[data-result="applied"]')).toContainText('제안을 보냈습니다');

    await b.page.goto(`/w/${world}/diplomacy?tab=incoming`);
    await expect(card(b.page)).toContainText('불가침 24개월');
    await card(b.page).getByRole('button', { name: '수락' }).click();
    await expect(b.page.getByTestId('treaty-requests').locator('[data-result="applied"]')).toContainText(
      '조약을 맺었습니다',
    );

    for (const page of [a.page, b.page]) {
      await page.goto(`/w/${world}/diplomacy?tab=active`);
      await expect(card(page)).toContainText('진행 중');
    }
  });

  test('국고가 모자라면 수락만 잠기고 이유를 보이며 거절은 누를 수 있다', async ({ browser }) => {
    const [x, y] = map.nations;
    const a = await officer(browser, world, x!.id, 12);
    const b = await officer(browser, world, y!.id, 12);
    await setGold(world, x!.id, 100_000);
    await proposeByApi(a.page, world, y!.id, [{ kind: 'nonAggression', months: 12 }]);
    await setGold(world, y!.id, 0);

    await b.page.goto(`/w/${world}/diplomacy?tab=incoming`);
    const accept = card(b.page).getByRole('button', { name: /^수락\s*\(사용 불가\)$/ });
    await accept.click();
    await expect(card(b.page).getByRole('note')).toBeVisible();
    await card(b.page).getByRole('button', { name: '거절', exact: true }).click();
    await expect(b.page.getByTestId('treaty-requests').locator('[data-result="applied"]')).toContainText(
      '제안을 거절했습니다',
    );
  });

  test('수락을 보낸 뒤 국고가 줄어 엔진이 거절하면 성공 문구 없이 이유만 보인다', async ({ browser }) => {
    const [x, y] = map.nations;
    const a = await officer(browser, world, x!.id, 12);
    const b = await officer(browser, world, y!.id, 12);
    await setGold(world, x!.id, 100_000);
    await setGold(world, y!.id, 100_000);
    await proposeByApi(a.page, world, y!.id, [{ kind: 'nonAggression', months: 12 }]);

    await b.page.goto(`/w/${world}/diplomacy?tab=incoming`);
    await expect(card(b.page).getByRole('button', { name: '수락' })).toBeVisible();
    // 클릭 뒤 요청을 전달하기 직전에 국고를 바꿔 엔진의 최종 판정을 검사한다.
    await b.page.route('**/trpc/treaty.respond**', async (route) => {
      await setGold(world, y!.id, 0);
      await route.continue();
    });
    await card(b.page).getByRole('button', { name: '수락' }).click();
    const requests = b.page.getByTestId('treaty-requests');
    await expect(requests.locator('[data-result="rejected"]')).toContainText('수락 요청이 거절되었습니다');
    await expect(requests).not.toContainText('조약을 맺었습니다');
  });

  test('응답을 잃으면 같은 requestId로 다시 보내고 입력은 하나만 생긴다', async ({ browser }) => {
    const [x, y] = map.nations;
    const a = await officer(browser, world, x!.id, 12);
    const b = await officer(browser, world, y!.id, 12);
    await setGold(world, x!.id, 100_000);
    await setGold(world, y!.id, 100_000);
    // 엔진은 첫 세 조항(종전·불가침·기록)만 잇는다. 교역 조항은 CLAUSE_NOT_CONNECTED로 거절되어 받은 제안이 생기지 않는다.
    await proposeByApi(a.page, world, y!.id, [{ kind: 'nonAggression', months: 12 }]);

    // 첫 응답만 서버에 닿게 한 뒤 브라우저에는 끊긴 것으로 보인다.
    const sent: string[] = [];
    let dropped = false;
    await b.page.route('**/trpc/treaty.respond**', async (route) => {
      const payload = route.request().postDataJSON() as Record<string, { requestId: string }>;
      const requestId = payload['0']!.requestId;
      expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
      sent.push(requestId);
      if (dropped) return route.continue();
      dropped = true;
      await route.fetch();
      await route.abort('connectionreset');
    });
    await b.page.goto(`/w/${world}/diplomacy?tab=incoming`);
    await card(b.page).getByRole('button', { name: '수락' }).click();
    await b.page.getByRole('button', { name: '같은 요청 다시 보내기' }).click();
    await expect(b.page.getByTestId('treaty-requests').locator('[data-result="applied"]')).toBeVisible();
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(new Set(sent).size).toBe(1);
    const count = await withE2eDb((db) =>
      db.inputEvent.count({ where: { worldId: world, idempotencyKey: `treaty.respond:${sent[0]}` } }),
    );
    expect(count).toBe(1);
  });

  test('처리 중에 새로 고치거나 다시 로그인해도 같은 요청의 결과를 되찾는다', async ({ browser }) => {
    const [x, y] = map.nations;
    const a = await officer(browser, world, x!.id, 12);
    await setGold(world, x!.id, 100_000);
    await a.page.goto(`/w/${world}/diplomacy?tab=write`);
    await a.page.getByLabel('상대').selectOption(String(y!.id));
    // 교역 허용은 서버가 아직 잇지 않은 조항이라 화면에서 고를 수 없다. 화면이 보낼 수 있는 불가침으로 제안한다.
    await a.page.getByLabel('불가침').check();
    await a.page.getByLabel('기간(개월)', { exact: true }).fill('12');
    // 보내기 요청을 붙잡아 둔 채 새로 고친다. 저장된 requestId로 결과를 묻는다.
    let delivered = false;
    await a.page.route('**/trpc/treaty.propose**', async (route) => {
      await route.fetch();
      delivered = true;
      await route.abort('connectionreset');
    });
    await a.page.getByRole('button', { name: '제안 보내기' }).click();
    await expect.poll(() => delivered).toBe(true);
    await a.page.reload();
    await expect(a.page.getByTestId('treaty-requests').locator('[data-result="applied"]')).toContainText(
      '제안을 보냈습니다',
    );
  });

  test('수뇌는 조약서와 수락 단추 없이 읽기만 한다', async ({ browser }) => {
    const [x] = map.nations;
    const chief = await officer(browser, world, x!.id, 5);
    await chief.page.goto(`/w/${world}/diplomacy?tab=write`);
    await expect(chief.page.getByText(/읽을 수만 있습니다/)).toBeVisible();
    await expect(chief.page.getByRole('button', { name: '제안 보내기' })).toHaveCount(0);
    await chief.page.goto(`/w/${world}/diplomacy?tab=incoming`);
    await expect(chief.page.getByRole('button', { name: '수락' })).toHaveCount(0);
  });

  test('파기하면 신의 기록 +1이 제3국 화면에 보인다', async ({ browser }) => {
    const [x, y, z] = map.nations;
    const a = await officer(browser, world, x!.id, 12);
    const b = await officer(browser, world, y!.id, 12);
    const c = await officer(browser, world, z!.id, 12);
    await setGold(world, x!.id, 100_000);
    await setGold(world, y!.id, 100_000);
    await proposeByApi(a.page, world, y!.id, [{ kind: 'nonAggression', months: 12 }]);
    await acceptByApi(b.page, world);

    const before = await query<{ items: Array<{ nation: { id: number }; brokenTreaties: number }> }>(
      c.page,
      'treaty.trust',
      { worldId: world },
    );
    const was = before.items.find((r) => r.nation.id === x!.id)?.brokenTreaties ?? 0;

    await a.page.goto(`/w/${world}/diplomacy?tab=active`);
    await card(a.page).getByRole('button', { name: '파기' }).click();
    await a.page.getByRole('button', { name: '파기 확정' }).click();
    await expect(a.page.getByTestId('treaty-requests').locator('[data-result="applied"]')).toContainText(
      '신의 기록에 남았습니다',
    );
    // 끝남 탭의 카드는 조약 번호와 파기한 국가를 적는다 (INT-25 p4-nation-29·31).
    await a.page.goto(`/w/${world}/diplomacy?tab=ended`);
    const broken = a.page.getByTestId('treaty-card').filter({ has: a.page.getByTestId('treaty-broken-by') });
    await expect(broken.first().getByTestId('treaty-broken-by')).toHaveText(`파기: ${x!.name}`);
    await expect(broken.first().getByTestId('treaty-number')).toHaveText(/^조약 #\d+$/);
    // 국가 탭은 순위 스냅숏의 국력·장수·도시 열을 함께 보인다 (INT-25 p4-nation-14).
    await a.page.goto(`/w/${world}/diplomacy?tab=nations`);
    const relations = a.page.getByTestId('nation-relations');
    for (const name of ['국가', '국력', '장수', '도시', '우리와의 관계', '이어 보기'])
      await expect(relations.getByRole('columnheader', { name, exact: true })).toBeVisible();
    // 그 아래 외교 현황 표는 treaty.relations의 모든 국가 쌍을 기호로 보이고 우리 줄에 「우리」를 붙인다 (INT-26 p4-nation-8).
    const grid = a.page.getByTestId('relation-grid');
    await expect(grid.getByRole('rowheader')).toHaveCount(map.nations.length);
    await expect(grid.getByRole('rowheader', { name: `${x!.name} 우리`, exact: true })).toHaveAttribute(
      'data-own',
      'true',
    );

    await c.page.goto(`/w/${world}/diplomacy?tab=trust`);
    await expect(c.page.getByTestId('trust-table').getByRole('row', { name: new RegExp(x!.name) })).toContainText(
      `${was + 1}회`,
    );
  });
});

test.describe('예턴 편집의 교역 대상', () => {
  test('교역 조약 뒤 메인 편집기에서 교역 대상을 고르고, 외교실에 갔다 와도 초안과 선택이 남는다', async ({
    browser,
    page,
  }) => {
    await createAccount(page);
    const world = await diplomacyWorld();
    const map = await nations(page, world);
    // 서로 이웃한 두 국가 도시를 찾는다.
    const pair = map.cities
      .filter((c) => c.nationId !== null)
      .flatMap((c) => c.links.map((k) => [c, map.cities.find((d) => d.key === k)!] as const))
      .find(([c, d]) => d && d.nationId !== null && d.nationId !== c.nationId)!;
    const [home, away] = pair;
    const a = await officer(browser, world, home.nationId!, 12);
    const b = await officer(browser, world, away.nationId!, 12);
    await withE2eDb((db) =>
      db.general.update({ where: { worldId_id: { worldId: world, id: a.generalId } }, data: { cityKey: home.key } }),
    );
    await setGold(world, home.nationId!, 100_000);
    await setGold(world, away.nationId!, 100_000);
    await proposeByApi(a.page, world, away.nationId!, [{ kind: 'trade', months: 12 }]);
    await acceptByApi(b.page, world);

    // 턴이 시험 도중에 실행되면 예턴이 한 칸 당겨져 5번 칸과 저장 revision이 어긋난다. 여유가 있을 때 시작한다.
    await waitTurnWindow(a.page, world, 45_000);
    const editor = a.page.getByTestId('turn-editor').filter({ visible: true });
    await a.page.goto(`/w/${world}`);
    await openTurns(a.page);
    await editor.locator('tr[data-slot="3"]').click();
    await pickerRegion(editor).getByLabel('명령 찾기').fill('훈련');
    await pickerRegion(editor).getByRole('radio', { name: '훈련' }).check();
    await putPicked(a.page, '3번 칸에 넣기');
    await editor.locator('tr[data-slot="5"]').click();
    await pickerRegion(editor).getByLabel('명령 찾기').fill('교역');
    await pickerRegion(editor).getByRole('radio', { name: '교역' }).check();
    await expect(a.page.getByRole('radiogroup', { name: '대상 도시' })).toContainText(away.name);
    await a.page.getByRole('button', { name: '명령 취소', exact: true }).click();

    // 외교실에 갔다 돌아와도 저장하지 않은 편집과 고른 칸이 그대로다.
    await a.page.goto(`/w/${world}/diplomacy`);
    await a.page.goBack();
    await openTurns(a.page);
    await expect(editor.getByTestId('draft-state')).toHaveText('저장하지 않은 편집 1건');
    await expect(editor.getByTestId('selection')).toContainText('3, 5번 칸');

    // 선택을 5번 칸 하나로 줄이고, 기본 빈 값 대신 실제 후보 도시를 이름으로 골라 넣고 저장한다.
    await editor.getByRole('button', { name: '선택 해제', exact: true }).click();
    await editor.locator('tr[data-slot="5"]').click();
    await expect(editor.getByTestId('selection')).toContainText('5번 칸');
    await expect(editor.getByTestId('selection')).not.toContainText('3, 5번 칸');
    await pickerRegion(editor).getByLabel('명령 찾기').fill('교역');
    await pickerRegion(editor).getByRole('radio', { name: '교역' }).check();
    const target = editor.page().getByRole('radiogroup', { name: '대상 도시', exact: true });
    const city = target.locator(`[data-value="${away.key}"]`);
    await city.click();
    await expect(city).toHaveAttribute('aria-checked', 'true');
    await putPicked(a.page, '5번 칸에 넣기');
    await expect(editor.locator('tr[data-slot="5"]')).toContainText('교역');
    await expect(editor.locator('tr[data-slot="5"]')).toContainText(away.name);
    const before = await turns(a.page, world);
    await editor.getByRole('button', { name: '저장', exact: true }).click();
    await expect(editor.getByText('저장했습니다.', { exact: true })).toBeVisible();

    const saved = await turns(a.page, world);
    expect(saved.revision).toBeGreaterThan(before.revision);
    expect(saved.slots[4]).toMatchObject({ commandKey: 'trade', args: { cityKey: away.key } });
    expect(typeof saved.slots[4]!.args.cityKey).toBe('number');
    expect(saved.slots[2]!.commandKey).not.toBe('rest');

    // 새로 고쳐도 같은 이름·예약이 보이고 API 값도 그대로다.
    await a.page.reload();
    await openTurns(a.page);
    await expect(editor.locator('tr[data-slot="5"]')).toContainText('교역');
    await expect(editor.locator('tr[data-slot="5"]')).toContainText(away.name);
    await expect(editor.locator('tr[data-slot="3"]')).toContainText('훈련');
    expect(await turns(a.page, world)).toEqual(saved);
  });

  test('교역 조약이 없으면 대상 도시 칸에 서버가 준 이유가 보인다', async ({ browser, page }) => {
    await createAccount(page);
    const world = await diplomacyWorld();
    const map = await nations(page, world);
    const a = await officer(browser, world, map.nations[0]!.id, 1);
    const editor = a.page.getByTestId('turn-editor').filter({ visible: true });
    await a.page.goto(`/w/${world}`);
    await openTurns(a.page);
    await editor.locator('tr[data-slot="1"]').click();
    await pickerRegion(editor).getByLabel('명령 찾기').fill('교역');
    await pickerRegion(editor).getByRole('radio', { name: '교역' }).check();
    const targets = await query<{ items: unknown[]; blocked: string | null }>(a.page, 'treaty.tradeTargets', {
      worldId: world,
    });
    expect(targets.items).toEqual([]);
    expect(targets.blocked).toBeTruthy();
    await expect(a.page.getByTestId('command-args-screen').getByRole('note').first()).toHaveText(targets.blocked!);
    await expect(a.page.getByRole('radiogroup', { name: '대상 도시' }).getByRole('radio')).toHaveCount(0);
  });
});
