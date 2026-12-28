import { execFile, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import type { Lease } from '../apps/engine/src/lease';
import type { PrismaClient } from '../packages/db/src/index';
import { pnpmCli } from '../tools/node-cli';
import { appOrigin, e2eDatabaseUrl, withE2eDb } from './account';

// 실제 서버·DB·엔진으로 게임 화면을 시험하는 도우미 (T1-15).
// pnpm dev의 엔진 감독은 10초마다 RUNNING·PAUSED 월드를 모두 찾아 월드마다 엔진을 하나씩 띄운다 (T2-01).
// world.list는 RUNNING 월드를 만든 순서로 주므로 그 첫 월드를 쓴다. 없으면 2분 턴 월드를 만들고 시작한다.
// 짧은 턴이라 시험 중에도 장수 턴이 실행된다 (waitTurnWindow 참고).
// DB를 직접 쓰는 도우미는 account.ts의 e2eDatabaseUrl로 E2E 전용 DB(_test)만 쓴다.

type Json = Record<string, unknown>;

async function unwrap(response: Awaited<ReturnType<APIRequestContext['get']>>, path: string) {
  const body = (await response.json()) as { result?: { data?: unknown }; error?: { data?: { code?: string } } };
  if (!response.ok()) throw new ApiError(path, response.status(), body.error?.data?.code);
  return body.result?.data;
}

export class ApiError extends Error {
  constructor(
    path: string,
    readonly status: number,
    readonly code: string | undefined,
  ) {
    super(`${path}: HTTP ${status} ${code ?? ''}`);
  }
}

// 브라우저와 쿠키를 같이 쓰는 요청. 화면과 같은 세션으로 API를 부른다.
export async function query<T = Json>(page: Page, path: string, input?: unknown): Promise<T> {
  const search = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  return (await unwrap(await page.request.get(`/trpc/${path}${search}`), path)) as T;
}

// 서버는 /trpc POST에 같은 출처의 Origin을 요구한다 (T3-04). 브라우저와 달리 page.request는 Origin을 붙이지 않으므로
// 화면과 같은 출처를 직접 적는다. 본문은 data로 보내 Content-Type이 application/json이 된다.
export async function mutate<T = Json>(page: Page, path: string, input: unknown): Promise<T> {
  return (await unwrap(
    await page.request.post(`/trpc/${path}`, { data: input, headers: { Origin: appOrigin() } }),
    path,
  )) as T;
}

function databaseUrl(): string {
  return e2eDatabaseUrl();
}

const CHE_1030 = ['--scenario', '1030', '--map', 'che'];

// PREOPEN 월드를 만든다. 감독은 world:start로 RUNNING이 된 뒤에야 이 월드를 찾는다.
// resources는 world:create의 자원 인자다. 기본은 1030 시나리오와 che 지도다.
function createWorld(seed: string, name: string, resources = CHE_1030, turnTermMinutes = 1): string {
  const created = run([
    'world:create',
    ...resources,
    '--seed',
    seed,
    '--turn-term',
    String(turnTermMinutes),
    '--end-year',
    '300',
    '--name',
    name,
  ]);
  return (JSON.parse(created.trim().split('\n').at(-1)!) as { worldId: string }).worldId;
}

let worldId: string | undefined;
// 기능 검사는 기존 월드의 설정을 바꾸지 않고 전용 월드를 만든다. 모든 규칙은 늘 켜져 있다.
export async function e2eFeatureWorld(
  options: { npcNations?: boolean; resources?: string[]; turnTermMinutes?: number } = {},
): Promise<string> {
  const id = createWorld(`e2e-features-${Date.now()}`, 'E2E 기능 월드', options.resources, options.turnTermMinutes);
  const npcNations = options.npcNations;
  if (npcNations !== undefined)
    await withE2eDb((db) => db.nation.updateMany({ where: { worldId: id }, data: { isNpc: npcNations } }));
  run(['world:start', '--world', id]);
  await waitEngineReady(id);
  return id;
}

export async function e2eWorld(page: Page): Promise<string> {
  if (worldId) return worldId;
  const { worlds } = await query<{ worlds: Array<{ id: string }> }>(page, 'world.list');
  let id = worlds[0]?.id;
  if (!id) {
    // 1030 한 달 처리(491명)는 로컬 20초, CI는 더 느리고 브라우저, 서버, DB와 CPU를 나눈다. 1분 턴이면 엔진이 실시간을
    // 따라가지 못해 다음 턴 시각이 지나 있고 입력 처리도 밀린다(PR #674). 공용 월드는 2분 턴으로 여유를 둔다.
    id = createWorld(`e2e-${Date.now()}`, 'E2E 월드', CHE_1030, 2);
    run(['world:start', '--world', id]);
  }
  await waitEngineReady(id);
  return (worldId = id);
}

// 감독이 이 월드의 엔진을 띄워 실행권을 잡으면 엔진이 곧바로 heartbeat를 쓰고 30초마다 고친다.
// 시간을 정해 두고 기다리지 않고, 이 월드의 heartbeat가 최근 것이고 오류가 없을 때 시험을 시작한다.
async function waitEngineReady(world: string) {
  const { createDb } = await import('../packages/db/src/index');
  const { HEARTBEAT_MS } = await import('../apps/engine/src/main');
  const db = createDb(databaseUrl());
  try {
    await expect
      .poll(
        async () => {
          const rows = await db.$queryRaw<Array<{ ready: boolean }>>`
            SELECT "lastError" IS NULL AND "at" > (clock_timestamp() AT TIME ZONE 'UTC') - ${HEARTBEAT_MS * 2} * interval '1 millisecond' AS ready
            FROM "EngineHeartbeat" WHERE "worldId" = ${world}`;
          return rows[0]?.ready ?? false;
        },
        {
          message: '엔진 감독이 시험 월드의 엔진을 띄우지 않았습니다. pnpm dev의 엔진 로그를 확인하세요.',
          timeout: 90_000,
          intervals: [500, 1_000],
        },
      )
      .toBe(true);
  } catch (error) {
    // CI 기록에는 감독과 엔진의 stderr가 남지 않는다. 엔진이 마지막으로 쓴 heartbeat와 오류를 붙여 원인을 남긴다.
    const heartbeat = await db.engineHeartbeat
      .findUnique({ where: { worldId: world }, select: { at: true, lastTick: true, lagMs: true, lastError: true } })
      .catch((reason: unknown) => ({ readFailed: String(reason) }));
    const state = await db.world
      .findUnique({ where: { id: world }, select: { status: true, clockTick: true } })
      .catch((reason: unknown) => ({ readFailed: String(reason) }));
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}
` +
        `월드 ${world}: ${JSON.stringify(state)}
EngineHeartbeat: ${JSON.stringify(heartbeat)}`,
      { cause: error },
    );
  } finally {
    await db.$disconnect();
  }
}

export interface LeaseHold {
  db: PrismaClient;
  lease: Lease;
  done: AbortController;
  renewal: Promise<void>;
  lost?: unknown;
}

let idle: { id: string; hold: LeaseHold } | undefined;

// 감독이 띄운 엔진이 처리하지 못하는 RUNNING 월드. 생성 요청이 엔진 처리 전까지 pending으로 남는 경우를 만든다.
// 서버와 엔진은 RUNNING 월드에서만 장수를 만들어 PREOPEN 월드로는 이 경우를 만들 수 없다.
// 그래서 시험이 이 월드의 실제 실행권(EngineLease)을 시작 전에 잡고 계속 갱신한다. 감독이 띄운 엔진은
// 실행권을 얻지 못해 기다리고, 입력은 시험이 startEngine으로 같은 실행권을 써서 턴 루프를 돌릴 때만 처리된다.
export async function idleWorld(page: Page): Promise<string> {
  await e2eWorld(page);
  if (idle) return idle.id;
  // 대기 월드는 시험이 입력 처리만 위해 엔진을 잠깐 돌리고, 끝나면 감독 엔진에 넘긴다. 1분 턴이면 엔진을 켤 때마다
  // 지난 달들을 따라잡고(1030 한 달은 로컬 20초) 넘긴 뒤에도 계속 돌아 CI의 서버 연결과 CPU를 막았다(PR #674).
  // 월 진행을 기다리는 대기 월드 시험은 없으므로 60분 턴으로 만든다.
  const id = createWorld(`e2e-idle-${Date.now()}`, 'E2E 대기 월드', CHE_1030, 60);
  const hold = await holdLease(id);
  try {
    // 실행권을 쥔 동안에는 기다리는 명령도 비동기로 돌린다. 동기로 돌리면 5초마다 하는 갱신이 멈추고,
    // 바쁜 컴퓨터에서 명령이 15초를 넘으면 실행권이 감독의 엔진에게 넘어간다.
    await promisify(execFile)(...pnpmCli(['-s', 'world:start', '--world', id]), { env: process.env });
  } catch (error) {
    await releaseHold(hold);
    throw error;
  }
  idle = { id, hold };
  return id;
}

export async function holdLease(world: string): Promise<LeaseHold> {
  const { createDb } = await import('../packages/db/src/index');
  const { acquireLease, renewLease, LEASE_TTL_MS } = await import('../apps/engine/src/lease');
  const db = createDb(databaseUrl());
  const lease = await acquireLease(db, world).catch(async (error: unknown) => {
    await db.$disconnect();
    throw error;
  });
  if (!lease) {
    await db.$disconnect();
    throw new Error('대기 월드의 엔진 실행권을 잡지 못했습니다.');
  }
  const done = new AbortController();
  const hold: LeaseHold = { db, lease, done, renewal: Promise.resolve() };
  hold.renewal = (async () => {
    while (!done.signal.aborted) {
      try {
        await delay(LEASE_TTL_MS / 3, undefined, { signal: done.signal });
        await renewLease(db, lease);
      } catch (error) {
        if (!done.signal.aborted) hold.lost = error;
        return;
      }
    }
  })();
  return hold;
}

export async function releaseHold(hold: LeaseHold) {
  const { releaseLease } = await import('../apps/engine/src/lease');
  hold.done.abort();
  await hold.renewal;
  try {
    await releaseLease(hold.db, hold.lease);
  } finally {
    await hold.db.$disconnect();
  }
}

// 대기 월드의 실행권을 놓는다. 그 뒤로는 감독이 띄운 엔진이 이 월드를 돌린다.
export async function releaseIdleWorld() {
  if (!idle) return;
  const { hold } = idle;
  idle = undefined;
  await releaseHold(hold);
}

// 시험이 쥔 대기 월드의 실행권으로 기존 엔진의 턴 루프(runEngine이 돌리는 TurnLoop)를 돌린다.
// 돌려받은 함수를 부르면 루프만 멈추고 실행권은 계속 쥔다. 그래서 다시 보낸 생성 요청도 pending으로 남는다.
export async function startEngine(world: string): Promise<() => Promise<void>> {
  if (idle?.id !== world) throw new Error('startEngine은 idleWorld로 만든 월드에만 씁니다.');
  const { hold } = idle;
  const { TurnLoop } = await import('../apps/engine/src/turnLoop');
  const loop = new TurnLoop(hold.db, hold.lease);
  const controller = new AbortController();
  const running = (async () => {
    try {
      while (!controller.signal.aborted) {
        if (hold.lost) throw hold.lost;
        await loop.poll(controller.signal);
        await delay(100, undefined, { signal: controller.signal });
      }
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    }
  })();
  // 실패는 멈출 때 다시 던진다.
  running.catch(() => undefined);
  return async () => {
    controller.abort();
    await running;
  };
}

// 월드에 이미 있는 NPC 장수 이름. 같은 이름으로 만들면 엔진이 NAME_TAKEN으로 거절한다.
export async function takenGeneralName(world: string): Promise<string> {
  return withE2eDb(
    async (db) => (await db.general.findFirstOrThrow({ where: { worldId: world }, select: { name: true } })).name,
  );
}

function run(args: string[]): string {
  e2eDatabaseUrl();
  const result = spawnSync(...pnpmCli(['-s', ...args]), { encoding: 'utf8', env: process.env });
  if (result.status !== 0) throw new Error(`pnpm ${args[0]} 실패: ${result.stderr}`);
  return result.stdout;
}

// 장수 이름은 1~6글자, 월드 안에서 겹치지 않아야 한다.
export function newGeneralName(): string {
  return `E${String(Math.floor(Math.random() * 100000)).padStart(5, '0')}`;
}

export interface OwnGeneral {
  id: number;
  name: string;
  portraitId: number | null;
  leadership: number;
  strength: number;
  intel: number;
}

export async function mine(page: Page, world: string) {
  return query<{ general: OwnGeneral | null; creation: { status: string } | null }>(page, 'general.mine', {
    worldId: world,
  });
}

// 시험 고정물이 장수 하나를 한 나라의 장수나 직책자로 둔다. 늘 켠 인사 규칙은 한 나라의 한 직책에 장수 하나만 허용하므로
// (packages/rules/src/personnel/offices.ts) 같은 직책의 기존 장수를 먼저 일반(1)으로 내린다. 그러지 않으면 감독이 띄운
// 엔진이 PersonnelInvariantError로 반복 종료되어 공유 시험 월드 전체가 멈춘다. 엔진 턴과 겹치지 않게 월드 행 잠금 안에서 쓴다.
export async function placeGeneral(
  world: string,
  generalId: number,
  data: { nationId: number; officerLevel: number; cityKey: number; crew?: number },
): Promise<void> {
  const { canUseNationTurns } = await import('../packages/rules/src/index');
  await withE2eDb((db) =>
    db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "World" WHERE id = ${world} FOR UPDATE`;
      if (canUseNationTurns(data.officerLevel))
        await tx.general.updateMany({
          where: { worldId: world, nationId: data.nationId, officerLevel: data.officerLevel, id: { not: generalId } },
          data: { officerLevel: 1 },
        });
      const moved = await tx.general.updateMany({ where: { worldId: world, id: generalId }, data });
      if (moved.count !== 1) throw new Error('시험 장수를 찾지 못했습니다.');
    }),
  );
}

export async function createGeneralByApi(page: Page, world: string, name = newGeneralName()): Promise<OwnGeneral> {
  const result = await mutate<{ status: string; general?: OwnGeneral }>(page, 'general.create', {
    worldId: world,
    name,
    sex: 'MALE',
    leadership: 55,
    strength: 55,
    intel: 55,
    portraitId: null,
  });
  if (result.status === 'created' && result.general) return result.general;
  let general: OwnGeneral | null = null;
  await expect.poll(async () => (general = (await mine(page, world)).general), { timeout: 30_000 }).not.toBeNull();
  return general!;
}

export interface Slot {
  commandKey: string;
  args: Record<string, unknown>;
  name: string;
}

export async function turns(page: Page, world: string) {
  return query<{ revision: number; slots: Slot[] }>(page, 'turns.get', { worldId: world });
}

export async function setTurns(page: Page, world: string, slots: Array<{ commandKey: string } | null>) {
  const { revision } = await turns(page, world);
  const all = Array.from({ length: 30 }, (_, i) => slots[i] ?? null);
  return mutate<{ ok: boolean }>(page, 'turns.set', { worldId: world, revision, slots: all });
}

async function nextTurnAt(page: Page, world: string): Promise<number | null> {
  const home = await query<{ nextTurnAt: string | null }>(page, 'home.get', { worldId: world });
  return home.nextTurnAt === null ? null : Date.parse(home.nextTurnAt);
}

// 다음 턴까지 needMs 이상 남을 때까지 기다린다. 턴이 실행되면 예턴이 한 칸 당겨지므로,
// 칸 위치를 확인하는 시험은 이 창 안에서 끝낸다. 엔진이 밀린 턴을 따라잡는 중이면 따라잡을 때까지 기다린다.
export async function waitTurnWindow(page: Page, world: string, needMs = 30_000, limitMs = 100_000) {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    const at = await nextTurnAt(page, world);
    if (at === null) return;
    const left = at - Date.now();
    if (left >= needMs) return;
    await page.waitForTimeout(Math.min(Math.max(0, left) + 3_000, Math.max(0, deadline - Date.now())));
  }
  throw new Error(
    '다음 턴까지 시험할 여유가 생기지 않았습니다. 엔진이 돌고 있는지, 턴 간격이 1분 이상인지 확인하세요.',
  );
}

// 다음 턴이 실행될 때까지 기다린다. 반환값은 실행 예정 시각(ms)이다.
export async function waitNextTurn(page: Page, world: string, timeoutMs = 150_000) {
  const at = await nextTurnAt(page, world);
  if (at === null) throw new Error('월드가 멈춰 있어 턴이 실행되지 않습니다.');
  if (at - Date.now() > timeoutMs)
    throw new Error('다음 턴이 시험 제한 시간보다 늦습니다. 2분 이하 턴 월드에서 실행하세요.');
  return at;
}

// 제재(SANCTIONED)는 관리자 화면이 아직 없어(M3) DB로 바꾼다.
export async function setUserStatus(email: string, status: 'ACTIVE' | 'SANCTIONED') {
  const updated = await withE2eDb((db) => db.user.updateMany({ where: { email }, data: { status } }));
  if (updated.count !== 1) throw new Error('계정을 찾지 못했습니다.');
}

// 초상 이미지는 외부 저장소 주소다. 네트워크에 기대지 않도록 시험용 그림으로 바꾼다.
export async function stubPortraits(page: Page) {
  await page.route('**/portraits/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="68"><rect width="48" height="68" fill="#8a5a2b"/></svg>',
    }),
  );
}

// ---------- 게임 화면의 자리 (D-131). 장수 목록, 예턴, 메뉴는 성 화면 어디서나 같은 자리에 있다. ----------

/** [전체] 메뉴를 열고 그 창을 돌려준다. 이미 열려 있으면 그대로 쓴다. */
export async function openGameMenu(page: Page) {
  const menu = page.locator('#stage-menu');
  if (!(await menu.isVisible())) await page.locator('button[aria-controls="stage-menu"]').click();
  await expect(menu).toBeVisible();
  return menu;
}

/** [전체] 메뉴에서 화면 하나를 연다. */
export async function openFromMenu(page: Page, name: string) {
  await (await openGameMenu(page)).getByRole('link', { name, exact: true }).click();
}

/** 예턴 창을 열고 편집기를 돌려준다. 저장한 칸의 수에 따라 단추 이름 끝의 숫자가 달라진다. */
export async function openTurns(page: Page) {
  const editor = page.getByTestId('map-stage').getByTestId('turn-editor');
  if (!(await editor.isVisible())) await page.getByRole('button', { name: /^예턴/ }).click();
  await expect(editor).toBeVisible();
  return editor;
}

/** 전체 지도로 바꾸고 지도를 돌려준다. */
export async function openOverview(page: Page) {
  await expect(page.getByTestId('stage-view')).toBeVisible();
  if ((await page.getByTestId('map-stage').getAttribute('data-view')) === 'city')
    await page.getByTestId('stage-view').click();
  const map = page.getByTestId('map-stage').getByTestId('world-map');
  await expect(map).toBeVisible();
  return map;
}

/** 오른쪽 위 메뉴나 [전체]의 첫 줄에서 판 하나를 연다. 판은 창 자리 하나를 나눠 쓴다. 이미 열려 있으면 그대로 쓴다. */
export async function openPanel(page: Page, name: '장수' | '휘하' | '국가' | '도시' | '기록' | '천하 형세') {
  const panel = page.locator('aside[aria-labelledby="stage-left-title"]');
  const title = panel.getByRole('heading', { level: 2, name: name === '장수' ? '내 장수' : name, exact: true }).first();
  if (await title.isVisible()) return panel;
  if (name === '장수' || name === '휘하' || name === '국가')
    await page
      .getByTestId('stage-dock')
      .getByRole('button', { name: new RegExp(`^${name}`) })
      .click();
  else await (await openGameMenu(page)).getByRole('button', { name, exact: true }).click();
  // 휘하 판의 제목은 직위에 따라 부 이름으로 바뀐다.
  if (name === '휘하') await expect(panel).toBeVisible();
  else await expect(title).toBeVisible();
  return panel;
}
