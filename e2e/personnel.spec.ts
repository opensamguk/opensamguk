import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type Request as PlaywrightRequest,
  type Response as PlaywrightResponse,
} from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { controlClock } from '../apps/engine/src/world/clock';
import { saveFixtureWorld } from './worldFixture';
import { loadInitialWorldFromDb } from '../apps/engine/src/world/resources';
import { TurnLoop } from '../apps/engine/src/turnLoop';
import { createAccount, withE2eDb } from './account';
import {
  ApiError,
  createGeneralByApi,
  holdLease,
  mutate,
  query,
  releaseHold,
  stubPortraits,
  type OwnGeneral,
  type LeaseHold,
  openTurns,
} from './game';
import { pickerRegion } from './commandPicker';

// T2-06 · AC-M2-05, AC-M2-16 화면: 인사부, 국가 예턴 12칸, 메인 발령 제안 상자.
// 인사·방침을 원생성한 월드의 실행권을 시험이 쥔다. 수락 뒤에도 엔진을 멈춘 채 처리 중을 볼 수 있다.
// T2-05 API(personnel.*, offers.*, nationTurns.*)가 없는 서버는 준비 실패로 처리한다.

test.describe.configure({ mode: 'serial', timeout: 240_000 });

interface Seat {
  page: Page;
  general: OwnGeneral;
}

let world: string;
let ruler: Seat;
let member: Seat;
let nationId: number;
let hold: LeaseHold | undefined;

async function personnelWorld(): Promise<string> {
  const { worldId } = await withE2eDb(async (db) => {
    const initial = await loadInitialWorldFromDb(db, {
      scenario: '1030',
      map: 'che',
      seed: `e2e-personnel-${Date.now()}`,
    });
    return saveFixtureWorld(db, initial, {
      name: 'E2E 인사 대기 월드',
      // 인사 접수 시험에 실시간 월간 캐치업이 끼지 않게 한다. 실행권만 쥐어도 시계는 흐른다.
      turnTermMinutes: 60,
      endYear: 300,
      replayFormat: 3,
    });
  });
  hold = await holdLease(worldId);
  await withE2eDb((db) => controlClock(db, worldId, 'start'));
  return worldId;
}

async function hasPersonnelApi(page: Page, worldId: string): Promise<boolean> {
  try {
    await query(page, 'offers.mine', { worldId });
    return true;
  } catch (error) {
    // tRPC는 없는 프로시저를 NOT_FOUND로 답한다. 다른 거부(인사 기능 이전 월드 등)는 API가 있다는 뜻이다.
    return !(error instanceof ApiError && error.code === 'NOT_FOUND');
  }
}

async function seat(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await stubPortraits(page);
  await createAccount(page);
  return page;
}

// 엔진이 접수를 처리할 동안만 돌린다.
async function withEngine<T>(work: () => Promise<T>): Promise<T> {
  if (!hold) throw new Error('인사 시험 월드의 실행권이 없습니다.');
  const lease = hold;
  const loop = new TurnLoop(lease.db, lease.lease);
  const controller = new AbortController();
  const running = (async () => {
    try {
      while (!controller.signal.aborted) {
        if (lease.lost) throw lease.lost;
        await loop.poll(controller.signal);
        await delay(100, undefined, { signal: controller.signal });
      }
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    }
  })();
  void running.catch(() => undefined);
  try {
    return await work();
  } finally {
    controller.abort();
    await running;
  }
}

// 시험용 국가 배치. 인사 시드 도우미가 없어 엔진이 멈춘 대기 월드에서 DB로 군주와 일반 장수를 같은 국가에 둔다.
async function placeInNation() {
  await withE2eDb(async (db) => {
    const nation = await db.nation.findFirstOrThrow({ where: { worldId: world }, orderBy: { id: 'asc' } });
    nationId = nation.id;
    await db.general.updateMany({
      where: { worldId: world, nationId: nation.id, officerLevel: { gte: 5 } },
      data: { officerLevel: 1 },
    });
    const cityKey =
      nation.capitalCityKey ??
      (await db.city.findFirstOrThrow({ where: { worldId: world, nationId: nation.id } })).cityKey;
    await db.general.update({
      where: { worldId_id: { worldId: world, id: ruler.general.id } },
      data: { nationId: nation.id, officerLevel: 12, cityKey },
    });
    await db.general.update({
      where: { worldId_id: { worldId: world, id: member.general.id } },
      // 참모와 부참모는 지력 70 이상만 앉는다.
      data: { nationId: nation.id, officerLevel: 1, cityKey, strength: 75, intel: 75 },
    });
  });
}

// 엔진이 멈춘 채 일반 장수에게 PENDING 발령을 하나 만든다. 표 모양은 T2-05 계획의 AssignmentOffer다.
async function insertOffer(): Promise<{ cityKey: number; cityName: string }> {
  return withE2eDb(async (db) => {
    const target = await db.city.findFirstOrThrow({
      where: { worldId: world, nationId, NOT: { cityKey: (await cityOf(member.general.id)).cityKey } },
    });
    const w = await db.world.findUniqueOrThrow({ where: { id: world }, select: { clockTick: true } });
    await db.$executeRaw`DELETE FROM "AssignmentOffer" WHERE "worldId" = ${world} AND "targetGeneralId" = ${member.general.id} AND "status" = 'PENDING'`;
    await db.$executeRaw`
      INSERT INTO "AssignmentOffer" ("id", "worldId", "nationId", "issuerGeneralId", "targetGeneralId", "cityKey", "status", "createdTick", "expiresTick")
      VALUES (${`${w.clockTick}-${ruler.general.id}-${member.general.id}-${Date.now()}`}, ${world}, ${nationId}, ${ruler.general.id}, ${member.general.id}, ${target.cityKey}, 'PENDING', ${w.clockTick}, ${w.clockTick + 1_000_000})`;
    return { cityKey: target.cityKey, cityName: target.name };
  });
}

async function cityOf(generalId: number) {
  return withE2eDb((db) =>
    db.general.findUniqueOrThrow({
      where: { worldId_id: { worldId: world, id: generalId } },
      select: { cityKey: true, dedication: true },
    }),
  );
}

const offerBox = (page: Page) => page.getByRole('region', { name: '발령 제안' });
const notice = (page: Page) => page.getByTestId('personnel-notice');

test.beforeAll(async ({ browser }) => {
  // 1030 491명 월드 생성과 두 계정, 장수 준비가 바쁜 CI에서 30초를 넘긴 적이 있다(PR #674).
  test.setTimeout(120_000);
  const first = await seat(browser);
  world = await personnelWorld();
  const second = await seat(browser);
  await withEngine(async () => {
    ruler = { page: first, general: await createGeneralByApi(first, world) };
    member = { page: second, general: await createGeneralByApi(second, world) };
  });
  expect(await hasPersonnelApi(first, world), 'T2-05 인사 API가 있어야 합니다.').toBe(true);
  await placeInNation();
});
test.afterAll(async () => {
  if (hold) await releaseHold(hold);
  hold = undefined;
});

test('권한: 일반 장수는 인사 칸이 잠기고 서버가 준 이유를 본다', async () => {
  const { page } = member;
  const board = await query<{ appoint: { ok: false; reason: string } }>(page, 'personnel.officers', { worldId: world });
  expect(board.appoint).toEqual({ ok: false, reason: '임명과 해임은 군주만 할 수 있습니다.' });
  await page.goto(`/w/${world}/nation/personnel`);
  // dev 서버는 처음 여는 화면의 모듈을 그때 변환한다. CI에서 첫 인사부 화면이 5초를 넘긴 적이 있다(PR #674).
  await expect(page.getByRole('heading', { level: 1, name: '인사부' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await page
    .getByRole('button', { name: /임명|해임/ })
    .first()
    .click();
  await expect(page.getByRole('note').first()).toHaveText(board.appoint.reason);
  const before = await withE2eDb((db) => db.inputEvent.count({ where: { worldId: world } }));
  for (const path of ['personnel.appoint', 'personnel.dismiss'])
    await expect(
      mutate(page, path, {
        worldId: world,
        requestId: crypto.randomUUID(),
        generalId: member.general.id,
        ...(path === 'personnel.appoint' ? { officerLevel: 5 } : {}),
      }),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  expect(await withE2eDb((db) => db.inputEvent.count({ where: { worldId: world } }))).toBe(before);
  await page.goto(`/w/${world}/nation/turns`);
  await expect(page.getByText('국가 예턴을 다룰 권한이 없습니다.')).toBeVisible();
});

test('임명: 군주가 수뇌를 임명하면 수뇌가 국가 예턴 12칸을 편집한다', async () => {
  const { page } = ruler;
  await page.goto(`/w/${world}/nation/personnel`);
  const row = page.locator('tr[data-level]').filter({ hasText: '빈 자리' }).last();
  // 임명 후보는 카드 목록에서 고른다 (INT-25 단계 3). 한 번에 한 직책의 목록만 펼친다.
  await row.getByRole('button', { name: /임명할 장수 고르기$/ }).click();
  const picker = page.getByRole('group', { name: /임명 후보$/ });
  await picker.locator(`[data-general-id="${member.general.id}"]`).click();
  await expect(picker).toHaveCount(0);
  await row.getByRole('button', { name: '임명', exact: true }).click();
  await expect(row.getByRole('status')).toHaveText('처리 중');
  await withEngine(() => expect(notice(page)).toContainText('직책을', { timeout: 30_000 }));

  await member.page.goto(`/w/${world}/nation/turns`);
  const editor = member.page.getByTestId('turn-editor').filter({ visible: true });
  await expect(editor.locator('tr[data-slot]')).toHaveCount(12);
  await expect(editor).not.toHaveAttribute('data-readonly', 'true');
  await expect(editor.locator('[data-readonly]')).toHaveCount(0);
  await expect(editor.getByTestId('draft-state')).toHaveText('저장된 목록');
  await editor.getByRole('button', { name: '저장 (사용 불가)', exact: true }).click();
  await expect(editor.getByRole('note')).toHaveText('바꾼 칸이 없습니다.');

  const ownOffice = async () => {
    const { tabs } = await query<{
      tabs: Array<{
        holder: { generalId: number } | null;
        edit: { ok: boolean };
        revision: number;
        slots: Array<{ commandKey: string; args: unknown }>;
      }>;
    }>(member.page, 'nationTurns.get', { worldId: world });
    const tab = tabs.find((candidate) => candidate.holder?.generalId === member.general.id);
    expect(tab).toBeDefined();
    expect(tab!.edit.ok).toBe(true);
    expect(tab!.slots).toHaveLength(12);
    return tab!;
  };
  const before = await ownOffice();
  expect(before.slots.every((slot) => slot.commandKey === 'nation_rest')).toBe(true);
  await editor.getByRole('button', { name: '밀기', exact: true }).click();
  await expect(editor.getByTestId('draft-state')).toHaveText('저장하지 않은 편집 1건');
  await expect(editor.getByRole('button', { name: '저장', exact: true })).toBeVisible();
  await editor.getByRole('button', { name: '저장', exact: true }).click();
  await expect(editor.getByTestId('draft-state')).toHaveText('저장된 목록');
  const saved = await ownOffice();
  expect(saved.revision).toBe(before.revision + 1);
  expect(saved.slots).toEqual(before.slots);
});

test('국가 칸 저장: 고친 뒤 해임·재임명되면 저장이 거부되고 빈 12칸을 다시 받는다', async () => {
  const { page } = member;
  await page.goto(`/w/${world}/nation/turns`);
  const editor = page.getByTestId('turn-editor').filter({ visible: true });
  await editor.getByRole('button', { name: '밀기' }).click();
  await expect(page.getByTestId('stage-page').getByTestId('draft-state')).toHaveText('저장하지 않은 편집 1건');

  const tab = (
    await query<{
      tabs: Array<{
        officerLevel: number;
        holder: { generalId: number } | null;
        office: { nationId: number; officerLevel: number; tenure: number };
        revision: number;
      }>;
    }>(ruler.page, 'nationTurns.get', { worldId: world })
  ).tabs.find((t) => t.holder?.generalId === member.general.id)!;
  type SaveInput = { worldId: string; office: typeof tab.office; revision: number; slots: unknown[] };
  let held: { request: import('@playwright/test').Request; input: SaveInput; index: number } | undefined;
  let releaseSave!: () => void;
  const gate = new Promise<void>((resolve) => (releaseSave = resolve));
  const deliveries: Promise<void>[] = [];
  const saveUrl = (url: URL) =>
    url.pathname
      .replace(/^\/trpc\//, '')
      .split(',')
      .includes('nationTurns.set');
  // 옛 직책으로 누른 실제 POST만 늦춘다. 조회와 서버 응답은 바꾸지 않는다.
  const holdSave = (route: import('@playwright/test').Route) => {
    const delivery = (async () => {
      const request = route.request();
      if (request.method() !== 'POST') return route.continue();
      const url = new URL(request.url());
      const index = url.pathname
        .replace(/^\/trpc\//, '')
        .split(',')
        .indexOf('nationTurns.set');
      const body = request.postDataJSON() as SaveInput & Record<string, SaveInput>;
      const input = url.searchParams.get('batch') === '1' ? body[String(index)] : body;
      if (input?.worldId === world && !held) {
        held = { request, input, index };
        await gate;
      }
      await route.continue();
    })();
    deliveries.push(delivery);
    void delivery.catch(() => undefined);
    return delivery;
  };
  let responseWait: Promise<import('@playwright/test').Response> | undefined;
  let cleanupFailure: PromiseRejectedResult | undefined;
  await page.route(saveUrl, holdSave);
  try {
    await editor.getByRole('button', { name: '저장', exact: true }).click();
    await expect.poll(() => held !== undefined, { timeout: 30_000 }).toBe(true);
    expect(held!.input.office).toEqual(tab.office);
    expect(held!.input.revision).toBe(tab.revision);
    expect(held!.input.slots).toHaveLength(12);

    await withEngine(async () => {
      for (const kind of ['personnel.dismiss', 'personnel.appoint'] as const) {
        const requestId = crypto.randomUUID();
        await mutate(ruler.page, kind, {
          worldId: world,
          requestId,
          generalId: member.general.id,
          ...(kind === 'personnel.appoint' ? { officerLevel: tab.officerLevel } : {}),
        });
        await expect
          .poll(() => query(ruler.page, 'personnel.request', { worldId: world, requestId }), { timeout: 30_000 })
          .toMatchObject({ kind, state: { requestId, status: 'applied' } });
      }
    });

    responseWait = page.waitForResponse((response) => response.request() === held!.request, { timeout: 30_000 });
    void responseWait.catch(() => undefined);
    releaseSave();
    const response = await responseWait;
    expect(response.ok()).toBe(false);
    type Reply = { error?: { data?: { code?: string } } };
    const reply = (await response.json()) as Reply | Reply[];
    expect((Array.isArray(reply) ? reply[held!.index] : reply)?.error?.data?.code).toBe('PRECONDITION_FAILED');
    await expect(page.getByTestId('office-changed')).toBeVisible();
    // 거부 뒤 국가 예턴을 다시 받아 편집기를 새로 그린다. 해임과 재임명 사이에 편집기의 10초 재조회가 걸리면 잠깐
    // 권한 오류 화면이 되고, 무효화한 재조회가 돌아와야 편집기가 돌아온다. CI에서 응답이 4초를 넘겨 15초를 기다린다.
    await expect(page.getByTestId('stage-page').getByTestId('draft-state')).toHaveText('저장된 목록', {
      timeout: 15_000,
    });
    await page.reload();
    // 새로 연 국가 예턴 화면도 탭, 직책, 감찰 자료를 다시 받아야 편집기를 그린다. 위와 같은 까닭으로 15초를 기다린다.
    await expect(page.getByTestId('stage-page').getByTestId('draft-state')).toHaveText('저장된 목록', {
      timeout: 15_000,
    });
    await expect(editor.locator('tr[data-slot]')).toHaveCount(12);
    const fresh = await query<{
      tabs: Array<{
        holder: { generalId: number } | null;
        office: typeof tab.office;
        slots: Array<{ commandKey: string }>;
      }>;
    }>(page, 'nationTurns.get', { worldId: world });
    const current = fresh.tabs.find((candidate) => candidate.holder?.generalId === member.general.id);
    expect(current).toBeDefined();
    expect(current!.office.tenure).toBeGreaterThan(tab.office.tenure);
    expect(current!.slots).toHaveLength(12);
    expect(current!.slots.every((slot) => slot.commandKey === 'nation_rest')).toBe(true);
  } finally {
    releaseSave();
    const cleanup: PromiseSettledResult<unknown>[] = await Promise.allSettled([
      Promise.resolve().then(() => page.unroute(saveUrl, holdSave)),
    ]);
    cleanup.push(...(await Promise.allSettled([...deliveries, ...(responseWait ? [responseWait] : [])])));
    cleanupFailure = cleanup.find((result) => result.status === 'rejected');
  }
  if (cleanupFailure) throw cleanupFailure.reason;
});

test('대기와 화면 상태 보존: 엔진을 멈춘 채 수락하면 처리 중이고 연타해도 요청은 하나다', async () => {
  const { page } = member;
  const { cityName, cityKey } = await insertOffer();
  await page.goto(`/w/${world}?city=${cityKey}`);
  // 개인 예턴 초안을 하나 만들어 둔다.
  const editor = await openTurns(page);
  await editor.locator('tr[data-slot="1"]').click();
  await pickerRegion(editor).getByLabel('명령 찾기').fill('휴식');
  await pickerRegion(editor).getByRole('radio', { name: '휴식' }).check();
  await pickerRegion(editor)
    .getByRole('button', { name: /에 넣기$/ })
    .click();
  await expect(editor.getByTestId('draft-state')).toHaveText('저장하지 않은 편집 1건');

  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('offers.respond')) sent.push(r.postData() ?? '');
  });
  await offerBox(page).getByRole('button', { name: '수락' }).click();
  await expect(offerBox(page).getByRole('status')).toHaveText('처리 중');
  await offerBox(page).getByRole('button', { name: /수락/ }).click();
  await offerBox(page).getByRole('button', { name: /거절/ }).click();
  await page.waitForTimeout(1_000);
  expect(sent).toHaveLength(1);

  await withEngine(() => expect(notice(page)).toContainText(`발령을 수락해 ${cityName}`, { timeout: 30_000 }));
  await expect(offerBox(page)).toHaveCount(0);
  await expect(editor.getByTestId('draft-state')).toHaveText('저장하지 않은 편집 1건');
  expect(new URL(page.url()).searchParams.get('city')).toBe(String(cityKey));
  expect((await cityOf(member.general.id)).cityKey).toBe(cityKey);
});

test('거절: 결과의 공헌 감소 안내 뒤 상자가 사라진다', async () => {
  const { page } = member;
  await insertOffer();
  await page.goto(`/w/${world}`);
  const before = (await cityOf(member.general.id)).dedication;
  await offerBox(page).getByRole('button', { name: '거절' }).click();
  await withEngine(() => expect(notice(page)).toContainText('발령을 거절했습니다. 공헌이', { timeout: 30_000 }));
  const after = (await cityOf(member.general.id)).dedication;
  await expect(notice(page)).toHaveText(`발령을 거절했습니다. 공헌이 ${before - after} 줄었습니다.`);
  await expect(offerBox(page)).toHaveCount(0);
});

test('재접속: 처리 중에 새로 고치면 다시 처리 중이고 결과 안내는 한 번만 뜬다', async () => {
  const { page } = member;
  await insertOffer();
  await page.goto(`/w/${world}`);
  await offerBox(page).getByRole('button', { name: '수락' }).click();
  await expect(offerBox(page).getByRole('status')).toHaveText('처리 중');
  await page.reload();
  await expect(offerBox(page).getByRole('status')).toHaveText('처리 중');
  await withEngine(() => expect(notice(page)).toContainText('발령을 수락해', { timeout: 30_000 }));
  await page.reload();
  await expect(offerBox(page)).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0);
});

// 아래 사례(탭을 닫은 사이 끝난 접수)의 CI 간헐 실패 진단 (T4-77 AC-P2-26 B). 실패할 때만 고정 구조 JSON을 남긴다.
// 화이트리스트만 적는다: 세 조회의 절차 이름·HTTP status·tRPC 오류 code·상대 시각,
// recent의 kind/status 개수와 이번 접수 포함 여부, 이번 접수의 InputEvent 상태·안내 이력 포함 여부(boolean).
// URL·본문·헤더·쿠키·계정·requestId 원문은 적지 않는다. DOM은 Playwright error-context가 맡는다.
const RECOVERY_RPCS = ['auth.me', 'general.mine', 'personnel.recent'] as const;
type RecoveryRpc = (typeof RECOVERY_RPCS)[number];
interface RecoveryCall {
  procedure: RecoveryRpc;
  requestMs: number;
  responseMs: number | null;
  httpStatus: number | null;
  networkFailed: boolean;
  errorCode: string | null;
  recent?: { count: number; byKindStatus: Record<string, number>; includesCurrent: boolean } | null;
}
const RECOVERY_KINDS = ['personnel.appoint', 'personnel.dismiss', 'offer.respond'];
const RECOVERY_STATUSES = ['pending', 'applied', 'rejected'];

// 진단 수집이 원래 실패를 늦추거나 가리지 않게 2초 안에 못 끝나면 버린다.
function within<T>(work: Promise<T>, ms = 2_000): Promise<T | undefined> {
  return Promise.race([work, delay(ms).then(() => undefined)]).catch(() => undefined);
}

function requestIdIn(body: string | null): string | null {
  const find = (value: unknown): string | null => {
    if (!value || typeof value !== 'object') return null;
    const id = (value as { requestId?: unknown }).requestId;
    if (typeof id === 'string') return id;
    for (const child of Object.values(value)) {
      const found = find(child);
      if (found) return found;
    }
    return null;
  };
  try {
    return find(JSON.parse(body ?? 'null'));
  } catch {
    return null;
  }
}

function recoveryDiagnostic(context: BrowserContext, currentRequestId: () => string | null) {
  const started = Date.now();
  const since = () => Date.now() - started;
  const calls = new Map<PlaywrightRequest, RecoveryCall[]>();
  const reads: Promise<unknown>[] = [];
  const marks: Record<string, number> = {};
  const procedures = (request: PlaywrightRequest): Array<{ procedure: RecoveryRpc; index: number }> => {
    const path = new URL(request.url()).pathname;
    if (!path.startsWith('/trpc/')) return [];
    return path
      .slice('/trpc/'.length)
      .split(',')
      .flatMap((name, index) =>
        RECOVERY_RPCS.includes(name as RecoveryRpc) ? [{ procedure: name as RecoveryRpc, index }] : [],
      );
  };
  const onRequest = (request: PlaywrightRequest) => {
    const watched = procedures(request);
    if (watched.length === 0) return;
    const requestMs = since();
    calls.set(
      request,
      watched.map(({ procedure }) => ({
        procedure,
        requestMs,
        responseMs: null,
        httpStatus: null,
        networkFailed: false,
        errorCode: null,
      })),
    );
  };
  const onResponse = (response: PlaywrightResponse) => {
    const entries = calls.get(response.request());
    if (!entries) return;
    const responseMs = since();
    const watched = procedures(response.request());
    const batched = new URL(response.url()).searchParams.has('batch');
    for (const entry of entries) {
      entry.responseMs = responseMs;
      entry.httpStatus = response.status();
    }
    reads.push(
      response
        .json()
        .then((body: unknown) => {
          watched.forEach(({ index }, i) => {
            const entry = entries[i]!;
            const item = (batched && Array.isArray(body) ? body[index] : body) as
              { result?: { data?: unknown }; error?: { data?: { code?: unknown } } } | undefined;
            const code = item?.error?.data?.code;
            entry.errorCode =
              typeof code === 'string' && /^[A-Z_]{1,40}$/.test(code) ? code : item?.error ? 'other' : null;
            const data = item?.result?.data;
            if (entry.procedure === 'personnel.recent') {
              if (!Array.isArray(data)) {
                entry.recent = null;
                return;
              }
              const byKindStatus: Record<string, number> = {};
              let includesCurrent = false;
              for (const row of data as Array<{ kind?: unknown; state?: { status?: unknown; requestId?: unknown } }>) {
                const kind = RECOVERY_KINDS.includes(row?.kind as string) ? (row.kind as string) : 'other';
                const status = RECOVERY_STATUSES.includes(row?.state?.status as string)
                  ? (row.state!.status as string)
                  : 'other';
                byKindStatus[`${kind}/${status}`] = (byKindStatus[`${kind}/${status}`] ?? 0) + 1;
                if (currentRequestId() !== null && row?.state?.requestId === currentRequestId()) includesCurrent = true;
              }
              entry.recent = { count: data.length, byKindStatus, includesCurrent };
            }
          });
        })
        .catch(() => undefined),
    );
  };
  const onFailed = (request: PlaywrightRequest) => {
    for (const entry of calls.get(request) ?? []) {
      entry.networkFailed = true;
      entry.responseMs = since();
    }
  };
  context.on('request', onRequest);
  context.on('response', onResponse);
  context.on('requestfailed', onFailed);
  return {
    mark: (name: string) => void (marks[name] = since()),
    stop() {
      context.off('request', onRequest);
      context.off('response', onResponse);
      context.off('requestfailed', onFailed);
    },
    async write(outputPath: string, step: string, page: Page) {
      const failedMs = since();
      await within(Promise.allSettled(reads));
      const requestId = currentRequestId();
      const inputEvent = requestId
        ? await within(
            withE2eDb((db) =>
              db.inputEvent.findFirst({
                where: { worldId: world, idempotencyKey: `personnel:${requestId}` },
                select: { status: true },
              }),
            ).then((row) => ({ found: row !== null, status: row?.status ?? null })),
          )
        : undefined;
      const announcedHasCurrent = requestId
        ? await within(
            page.evaluate(
              (id) =>
                Object.keys(localStorage)
                  .filter((key) => key.startsWith('opensamguk.personnelAnnounced.v1:'))
                  .some((key) => {
                    try {
                      return (JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[]).includes(id);
                    } catch {
                      return false;
                    }
                  }),
              requestId,
            ),
          )
        : undefined;
      await writeFile(
        outputPath,
        JSON.stringify(
          {
            schema: 1,
            case: 'personnel.spec.ts 탭을 닫은 사이 끝난 접수',
            failedStep: step,
            marks: { ...marks, failedMs },
            requestIdCaptured: requestId !== null,
            inputEvent: inputEvent ?? null,
            announcedHasCurrent: announcedHasCurrent ?? null,
            calls: [...calls.values()].flat().sort((a, b) => a.requestMs - b.requestMs),
          },
          null,
          2,
        ),
      );
    },
  };
}

test('탭을 닫은 사이 끝난 접수: 다시 들어오면 결과 안내가 한 번 보인다', async () => {
  const { page } = member;
  await insertOffer();
  await page.goto(`/w/${world}`);
  // 진단용: 이번 접수의 requestId를 보낸 요청에서 읽어 둔다(비교에만 쓰고 기록하지 않는다).
  let requestId: string | null = null;
  page.on('request', (request) => {
    if (requestId === null && new URL(request.url()).pathname.includes('offers.respond'))
      requestId = requestIdIn(request.postData());
  });
  await offerBox(page).getByRole('button', { name: '수락' }).click();
  await expect(offerBox(page).getByRole('status')).toHaveText('처리 중');
  const context = page.context();
  await page.close();
  await withEngine(() =>
    expect
      .poll(
        () =>
          withE2eDb(
            (db) =>
              db.$queryRaw<Array<{ n: bigint }>>`
                SELECT count(*) AS n FROM "AssignmentOffer"
                WHERE "worldId" = ${world} AND "targetGeneralId" = ${member.general.id} AND "status" = 'PENDING'`,
          ).then((rows) => Number(rows[0]?.n ?? 0)),
        { timeout: 30_000 },
      )
      .toBe(0),
  );

  const diagnostic = recoveryDiagnostic(context, () => requestId);
  const again = await context.newPage();
  let step = 'goto';
  let failed = true;
  try {
    await stubPortraits(again);
    // 발령 결과 조회가 실제로 끝난 뒤 안내의 렌더링을 확인한다.
    const recentSeen = again.waitForResponse(
      (response) => new URL(response.url()).pathname.includes('personnel.recent'),
      { timeout: 30_000 },
    );
    void recentSeen.catch(() => undefined);
    await again.goto(`/w/${world}`);
    diagnostic.mark('gotoDoneMs');
    step = 'recent';
    await recentSeen;
    step = 'notice';
    await expect(notice(again)).toContainText('발령을 수락해');
    diagnostic.mark('noticeSeenMs');
    step = 'reload';
    await again.reload();
    step = 'noticeGone';
    await expect(notice(again)).toHaveCount(0);
    failed = false;
  } finally {
    diagnostic.stop();
    // 진단 기록이 실패해도 원래 단언 실패를 그대로 올린다.
    if (failed)
      await diagnostic
        .write(test.info().outputPath('personnel-recovery-diagnostic.json'), step, again)
        .catch(() => undefined);
  }
  member = { ...member, page: again };
});

test('개인 칸 회귀: 메인의 개인 30칸 편집은 그대로다', async () => {
  const { page } = member;
  await page.goto(`/w/${world}`);
  await openTurns(page);
  await expect(page.getByRole('grid', { name: '예턴 30칸' }).locator('tr[data-slot]')).toHaveCount(30);
});
