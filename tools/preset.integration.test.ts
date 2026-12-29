import { providedRuleKeys } from '../packages/rules/src/providedRules';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Prisma } from '../packages/db/src/index';
import {
  initialReplayState,
  enableReplayPolicy,
  presetRules,
  providedRuleData,
  runCommand,
  applyEffects,
  runReplayAction,
  type WorldInit,
  type WorldPreset,
  type QueuedTurn,
} from '../packages/rules/src/index';
import { rngFor } from '../packages/shared/src/index';
import { hashState } from '../packages/shared/src/node/hashState';
import { buildServer } from '../apps/server/src/server';
import { newSession } from '../apps/server/src/auth/session';
import { commandInitial, commandWorld } from '../packages/rules/test/commandFixture';
import { loadPreset, resourceRoot } from '../apps/engine/src/world/resources';
import { saveFixtureWorld as saveInitialWorld, readWorldState } from '../e2e/worldFixture';
import { loadReplayState } from '../apps/engine/src/monthly';
import { acquireLease, releaseLease, renewLease } from '../apps/engine/src/lease';
import { TurnLoop } from '../apps/engine/src/turnLoop';
import { controlClock } from '../apps/engine/src/world/clock';
import { exportReplay, replayArchive, replayToEnd } from '../apps/engine/src/replay';
import { initializeSan10Resources } from './san10-resources';
import { deleteTestUsers } from '../apps/engine/test/deleteTestUsers';
import { quietContest } from '../apps/engine/test/quietContest';
import { recordFixtureNationTurns } from '../apps/engine/test/worldFixture';
import { prepareFixtureUnit, recruitmentFixtureData } from './fixtures/recruitment';
import { recordTestTurns } from '../apps/engine/test/seasonFixture';
import { tacticalCommandInitial } from './fixtures/tactical';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/[a-z][a-zA-Z0-9_]*_test$/.test(new URL(url).pathname))
  throw new Error('T2-02 전용 테스트 DB가 필요합니다.');
const db = createDb(url);
const origin = 'http://127.0.0.1:5173';
const app = await buildServer({ db, publicOrigin: origin, logging: false });
const root = new URL('../', import.meta.url);
const [actorUserId, otherUserId, newUserId, sanctionedUserId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
const users = [actorUserId, otherUserId, newUserId, sanctionedUserId];
const cookies = new Map<string, string>();
let base: string;
let existingWorldIds: string[] | undefined;

beforeAll(async () => {
  await initializeSan10Resources(db);
  existingWorldIds = (await db.world.findMany({ select: { id: true } })).map(({ id }) => id);
  for (const id of users) {
    await db.user.upsert({
      where: { id },
      update: { status: id === sanctionedUserId ? 'SANCTIONED' : 'ACTIVE' },
      create: {
        id,
        email: `${id}@example.invalid`,
        passwordHash: 'fixture-only',
        status: id === sanctionedUserId ? 'SANCTIONED' : 'ACTIVE',
      },
    });
    const session = newSession(Date.now());
    await db.session.create({ data: { id: session.id, userId: id, expiresAt: session.expiresAt } });
    cookies.set(id, `sid=${session.token}`);
  }
  base = await app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  await app.close();
  if (existingWorldIds) await db.world.deleteMany({ where: { id: { notIn: existingWorldIds } } });
  await deleteTestUsers(db, users);
  await db.$disconnect();
});
async function request<T = unknown>(
  path: 'commands.list' | 'turns.get' | 'turns.set' | 'turns.precheck' | 'general.create',
  data: unknown,
  user: string | null = actorUserId,
) {
  const mutation = path === 'turns.set' || path === 'general.create';
  const encoded = JSON.stringify({ 0: data });
  const result = await fetch(`${base}/trpc/${path}?batch=1${mutation ? '' : `&input=${encodeURIComponent(encoded)}`}`, {
    method: mutation ? 'POST' : 'GET',
    headers: {
      origin,
      ...(user ? { cookie: cookies.get(user)! } : {}),
      ...(mutation ? { 'content-type': 'application/json' } : {}),
    },
    ...(mutation ? { body: encoded } : {}),
  });
  const [body] = JSON.parse(await result.text()) as Array<{ result?: { data: T }; error?: { data: { code: string } } }>;
  if (!body) throw Error('프리셋 HTTP 응답이 없습니다.');
  return { status: result.status, data: body.result?.data, code: body.error?.data.code };
}
async function fixture(preset: WorldPreset, edit: (initial: WorldInit) => void = () => {}) {
  const initial = tacticalCommandInitial();
  initial.generals.forEach((g, i) => {
    g.userId = i === 0 ? users[0]! : i === 3 ? users[1]! : null;
    g.nextTurnTick = i === 0 ? 100 : 9000;
  });
  edit(initial);
  const nationTurns = initial.nationTurns;
  delete initial.nationTurns;
  const result = await saveInitialWorld(db, initial, {
    name: '프리셋 시험',
    turnTermMinutes: preset.turnTermMinutes,
    endYear: null,
    preset: { key: 'fixture', value: preset },
    // 대회 상은 모든 장수의 경험을 올려 새 장수의 시작 경험도 바꾼다. 여기서는 프리셋의 값만 본다.
    featureData: { ...recruitmentFixtureData(initial), ...quietContest() },
  });
  if (nationTurns) await recordFixtureNationTurns(db, result.worldId, nationTurns);
  await controlClock(db, result.worldId, 'start');
  return { ...result, initial: await readWorldState(db, result.worldId) };
}
async function queue(worldId: string, commandKey: string, args: unknown = {}, user = actorUserId) {
  const current = await request<{ revision: number }>('turns.get', { worldId }, user);
  expect(current.status).toBe(200);
  const slots: (QueuedTurn | null)[] = Array.from({ length: 30 }, () => null);
  slots[0] = { commandKey, args };
  const result = await request('turns.set', { worldId, revision: current.data!.revision, slots }, user);
  expect(result.data).toMatchObject({ ok: true });
}
async function advance(worldId: string, tick: number) {
  const started = performance.now();
  const lease = await acquireLease(db, worldId, undefined, 120_000);
  if (!lease) throw new Error('시험 월드 실행권이 없습니다.');
  try {
    return await new TurnLoop(db, lease, { beforeCommit: (tx) => renewLease(tx, lease) }).advanceTo(tick);
  } finally {
    await releaseLease(db, lease);
    console.info('preset-advance', JSON.stringify({ tick, elapsedMs: Math.round(performance.now() - started) }));
  }
}
function worker(worldId: string, tick?: number) {
  const output = execFileSync(
    process.execPath,
    ['--import', 'tsx', 'apps/engine/test/presetWorker.ts', worldId, ...(tick === undefined ? [] : [String(tick)])],
    { cwd: root, env: { ...process.env, TEST_DATABASE_URL: url }, encoding: 'utf8', timeout: 30_000 },
  );
  return JSON.parse(output) as { beforeHash: string; afterHash: string; presetRules: unknown };
}
const createPayload = (worldId: string, name = '신규장수') => ({
  worldId,
  name,
  leadership: 55,
  strength: 55,
  intel: 55,
  sex: 'MALE' as const,
  politics: 55,
  charm: 55,
  portraitId: null,
});

describe('T2-02 실제 DB 생성·고정', () => {
  it('AC-M2-03 두 프리셋 파일의 턴 간격·보호 기간·NPC·명령 설정을 실제 월드에 적용한다', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'opensamguk-preset-pair-'));
    try {
      await cp(resourceRoot, temp, { recursive: true });
      const rootUrl = pathToFileURL(`${temp}/`);
      const modes = [
        { key: 'beginner', turnMinutes: 30, peaceMonths: 36, aggression: 0.5, command: false },
        { key: 'speed', turnMinutes: 10, peaceMonths: 36, aggression: 1, command: true },
      ] as const;
      for (const { key, turnMinutes, peaceMonths, aggression } of modes) {
        const original = await loadPreset(key);
        await writeFile(
          join(temp, 'preset', `${key}.json`),
          JSON.stringify({
            ...original,
            map: 'che',
            scenario: '1030',
            unitSet: 'basic',
            commands: null,
          }),
        );
        const preset = await loadPreset(key, rootUrl);
        const output = execFileSync(
          process.execPath,
          [
            '--import',
            'tsx',
            'apps/engine/src/cli/createWorld.ts',
            '--preset',
            key,
            '--seed',
            'preset-pair',
            '--end-year',
            '300',
            '--name',
            '프리셋 비교',
          ],
          {
            cwd: root,
            env: { ...process.env, DATABASE_URL: url, OPENSAMGUK_RESOURCES_ROOT: temp },
            encoding: 'utf8',
            timeout: 30_000,
          },
        );
        const { worldId } = JSON.parse(output.trim().split('\n').at(-1)!) as { worldId: string };
        const stored = await db.world.findUniqueOrThrow({ where: { id: worldId } });
        expect(stored).toMatchObject({ turnTermMinutes: turnMinutes, preset });
        expect((await readWorldState(db, worldId)).presetRules).toMatchObject({
          protection: { peaceMonths },
          npc: { aggression },
        });
        const response = await request<{ key: string; argsSchema: unknown }[]>('commands.list', { worldId });
        expect(response.status).toBe(200);
        expect(response.data?.some(({ key }) => key === 'farm')).toBe(true);
        const fireAttack = response.data?.find(({ key }) => key === 'fire_attack');
        expect(fireAttack?.argsSchema).toBeDefined();
      }
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });
  it.each(['speed', 'beginner'])('%s CLI 생성값과 초기 DB·origin·엔진 해시가 같다', async (key) => {
    const output = execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'apps/engine/src/cli/createWorld.ts',
        '--preset',
        key,
        '--seed',
        'preset-cli',
        '--end-year',
        '300',
        '--name',
        '프리셋 CLI',
      ],
      { cwd: root, env: { ...process.env, DATABASE_URL: url }, encoding: 'utf8', timeout: 30_000 },
    );
    const result = JSON.parse(output.trim().split('\n').at(-1)!) as { worldId: string; stateHash: string };
    const preset = await loadPreset(key);
    const world = await db.world.findUniqueOrThrow({ where: { id: result.worldId } });
    expect(world).toMatchObject({
      presetKey: key,
      preset,
      turnTermMinutes: preset.turnTermMinutes,
      scenarioKey: preset.scenario,
      mapKey: preset.map,
      unitSetKey: preset.unitSet,
    });
    const initial = await readWorldState(db, result.worldId);
    const savedOrigin = world.replayOrigin as unknown as {
      initial: WorldInit;
      featureData: Record<string, import('../packages/rules/src/index').JsonValue>;
    };
    expect(world.initialStateHash).toBe(result.stateHash);
    expect(hashState(savedOrigin.initial)).toBe(result.stateHash);
    expect(initial).toMatchObject(savedOrigin.initial);
    const replay = await db.$transaction((tx) => loadReplayState(tx, result.worldId));
    expect(hashState(replay)).toBe(
      hashState(
        enableReplayPolicy(initialReplayState(savedOrigin.initial, savedOrigin.featureData), preset.turnTermMinutes, 0),
      ),
    );
    expect((world.replayOrigin as unknown as { initial: WorldInit }).initial).toEqual(savedOrigin.initial);
  });
  it('속성 월드의 실제 엔진이 다음 턴을 10분 뒤로 잡는다', async () => {
    const { worldId } = await fixture(await loadPreset('speed'), (initial) => {
      initial.generals = [initial.generals[0]!];
    });
    await advance(worldId, 100);
    const general = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } });
    const world = await db.world.findUniqueOrThrow({ where: { id: worldId } });
    expect(((general.nextTurnTick - 100) * world.turnTermMinutes * 60000) / 10000).toBe(600000);
  });
  it('CLI 덮어쓰기는 실제 칸에만 남고 원본 스냅샷은 보존한다', async () => {
    const output = execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'apps/engine/src/cli/createWorld.ts',
        '--preset',
        'speed',
        '--scenario',
        '1030',
        '--map',
        'che',
        '--turn-term',
        '7',
        '--seed',
        'overrides',
        '--end-year',
        '300',
        '--name',
        '프리셋 덮어쓰기',
        '--unit-set',
        'basic',
      ],
      { cwd: root, env: { ...process.env, DATABASE_URL: url }, encoding: 'utf8', timeout: 30_000 },
    );
    const result = JSON.parse(output.trim().split('\n').at(-1)!) as { worldId: string };
    const world = await db.world.findUniqueOrThrow({ where: { id: result.worldId } });
    expect(world.turnTermMinutes).toBe(7);
    expect(world.mapKey).toBe('che');
    expect(world.scenarioKey).toBe('1030');
    expect(world.unitSetKey).toBe('basic');
    expect(providedRuleKeys).toContain('battle-affinity-v2');
    expect(world.preset).toEqual(await loadPreset('speed'));
  });
  it('없는 프리셋·경로 이탈·없는 시나리오·필수 인자가 빠진 CLI는 행을 만들지 않는다', async () => {
    const before = await db.world.count();
    for (const args of [
      ['--preset', 'missing'],
      ['--preset', '../beginner'],
      ['--preset', 'speed', '--scenario', 'missing'],
      ['--preset', 'speed', '--unit-set', 'missing'],
      ['--preset', 'speed', '--turn-term', '0'],
      ['--preset', 'speed', '--end-year', ''],
    ]) {
      expect(() =>
        execFileSync(
          process.execPath,
          [
            '--import',
            'tsx',
            'apps/engine/src/cli/createWorld.ts',
            '--seed',
            'invalid',
            '--end-year',
            '300',
            '--name',
            '실패',
            ...args,
          ],
          { cwd: root, env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe', timeout: 30_000 },
        ),
      ).toThrow();
      expect(await db.world.count()).toBe(before);
    }
  }, 120_000);
  it('맞춤 파일의 정규화·실패 원자성과 생성 뒤 파일 변경을 검증한다', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'opensamguk-preset-'));
    try {
      await cp(resourceRoot, temp, { recursive: true });
      const rootUrl = pathToFileURL(`${temp}/`);
      const raw = { ...(await loadPreset('beginner')), commands: { general: [], nation: [] } };
      await writeFile(join(temp, 'preset/custom.json'), JSON.stringify(raw));
      const preset = await loadPreset('custom', rootUrl);
      expect(preset.commands).toBeNull();
      const { worldId } = await saveInitialWorld(db, commandInitial(), {
        name: '맞춤 프리셋',
        turnTermMinutes: 30,
        endYear: null,
        preset: { key: 'custom', value: preset },
      });
      const before = await db.world.count();
      for (const patch of [
        { npc: { fillRatio: 0.5, aggression: 1 } },
        { commands: { general: ['farm'], nation: [] } },
        { protection: { ...preset.protection, maxGeneralsPerNation: 1 } },
      ]) {
        await writeFile(join(temp, 'preset/custom.json'), JSON.stringify({ ...raw, ...patch }));
        await expect(loadPreset('custom', rootUrl)).rejects.toThrow();
        expect(await db.world.count()).toBe(before);
      }
      await writeFile(
        join(temp, 'preset/custom.json'),
        JSON.stringify({
          ...raw,
          protection: { ...raw.protection, peaceMonths: 0 },
          boost: { smallWorld: null, lateJoin: null },
        }),
      );
      const restart = worker(worldId);
      expect(restart.presetRules).toEqual(presetRules(preset));
      expect((await db.world.findUniqueOrThrow({ where: { id: worldId } })).preset).toEqual(preset);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });
});

describe('T2-02 HTTP·엔진·재시작', () => {
  it.each(['attack', 'uprising'])(
    '%s 보호 기간 안 HTTP 사전 검사와 실제 실행이 같은 코드로 막힌다',
    async (commandKey) => {
      const preset = await loadPreset('beginner');
      const uprising = commandKey === 'uprising';
      const { worldId } = await fixture(preset, (initial) => {
        if (uprising) {
          initial.generals[0]!.nationId = null;
          initial.generals[0]!.officerLevel = 0;
          initial.generals[0]!.cityKey = 3;
        }
      });
      const args = uprising ? {} : { cityKey: 2 };
      const before = await request('turns.precheck', { worldId, commandKey, args });
      expect(before.data).toMatchObject({ ok: false, code: 'PROTECTED' });
      await queue(worldId, commandKey, args);
      await advance(worldId, 100);
      expect(
        await db.generalLog.findFirstOrThrow({ where: { worldId, generalId: 1 }, orderBy: { id: 'desc' } }),
      ).toMatchObject({
        kind: 'failure',
        code: 'PROTECTED',
        text: expect.stringContaining('초반 보호 기간'),
        partsVersion: 1,
      });
      const snapshot = hashState(await db.$transaction((tx) => loadReplayState(tx, worldId)));
      expect(worker(worldId)).toMatchObject({
        beforeHash: snapshot,
        afterHash: snapshot,
        presetRules: presetRules(preset),
      });
      expect((await request('turns.precheck', { worldId, commandKey, args })).data).toMatchObject({
        code: 'PROTECTED',
      });
    },
  );
  it.each(['attack', 'uprising'])('%s 보호 경계 뒤 HTTP와 엔진 실행이 통과한다', async (commandKey) => {
    const preset = await loadPreset('beginner');
    const uprising = commandKey === 'uprising';
    const tick = (uprising ? 12 : 36) * 10000;
    const { worldId } = await fixture(preset, (initial) => {
      initial.generals = [initial.generals[0]!];
      initial.generals[0]!.nextTurnTick = tick + 1;
      if (uprising) {
        initial.generals[0]!.nationId = null;
        initial.generals[0]!.officerLevel = 0;
        initial.generals[0]!.cityKey = 3;
      }
    });
    const args = uprising ? {} : { cityKey: 2 };
    // 보호 경계의 사전 검사와 실행을 직접 대조한다. 이 월드는 재생 증거에 쓰지 않는다.
    await advance(worldId, tick);
    if (!uprising) {
      const unitId = await prepareFixtureUnit(db, worldId, 1);
      await recordTestTurns(db, worldId, 1, 'morale', { unitId });
      const next = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } });
      await advance(worldId, next.nextTurnTick);
    }
    expect((await request('turns.precheck', { worldId, commandKey, args })).data).toMatchObject({ ok: true });
    await queue(worldId, commandKey, args);
    const next = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } });
    await advance(worldId, next.nextTurnTick);
    expect(
      await db.generalLog.findFirstOrThrow({
        where: { worldId, generalId: 1, commandKey },
        orderBy: { sequence: 'desc' },
      }),
    ).toMatchObject({
      kind: 'success',
      commandKey,
    });
  });
  it('국가 선포는 엔진에서 보호되며 현재 일반 명령 전용 HTTP 입력은 거부한다', async () => {
    const { worldId } = await fixture(await loadPreset('beginner'), (initial) => {
      initial.diplomacies = [];
      initial.nationTurns = {
        1: Array.from({ length: 12 }, (_, slot) =>
          slot === 0
            ? { commandKey: 'nation_declare', args: { nationId: 2 } }
            : { commandKey: 'nation_rest', args: {} },
        ),
      };
    });
    // HTTP는 국가 명령을 받는 경로가 아직 없다(T4-03). BAD_REQUEST를 보호 성공으로 세지 않는다.
    expect(
      (await request('turns.precheck', { worldId, commandKey: 'nation_declare', args: { nationId: 2 } }, otherUserId))
        .code,
    ).toBe('BAD_REQUEST');
    await advance(worldId, 100);
    const history = await db.nationHistory.findFirstOrThrow({ where: { worldId, nationId: 1 } });
    expect(JSON.stringify(history.data)).toContain('PROTECTED');
    expect(await db.diplomacy.count({ where: { worldId } })).toBe(0);
  });
  it('국가 선포 보호 경계 뒤에는 실제 엔진이 외교 상태를 만든다', async () => {
    // 보호 36개월이 풀리기 24개월 전부터 선포를 받는다(D-117).
    const tick = 12 * 10000;
    const { worldId } = await fixture(await loadPreset('beginner'), (initial) => {
      initial.generals = [initial.generals[0]!];
      initial.generals[0]!.nextTurnTick = tick;
      initial.diplomacies = [];
      initial.nationTurns = {
        1: Array.from({ length: 12 }, (_, slot) =>
          slot === 0
            ? { commandKey: 'nation_declare', args: { nationId: 2 } }
            : { commandKey: 'nation_rest', args: {} },
        ),
      };
    });
    await advance(worldId, tick - 1);
    await advance(worldId, tick);
    expect(await db.diplomacy.findFirstOrThrow({ where: { worldId } })).toMatchObject({
      nationA: 1,
      nationB: 2,
      state: 'DECLARED',
      untilTick: tick + 24 * 10000,
    });
  });
  it('프리셋 출병 가중치가 실제 엔진의 NPC 선택을 바꾼다', async () => {
    for (const [key, commandKey] of [
      ['regular', 'train'],
      ['hardcore', 'attack'],
    ]) {
      // 성향만 견주므로 보호 기간은 없앤다.
      const preset = await loadPreset(key!);
      preset.protection.peaceMonths = 0;
      const { worldId } = await fixture(preset, (initial) => {
        initial.generals = [initial.generals[0]!];
        initial.generals[0]!.userId = null;
        Object.assign(initial.generals[0]!, { leadership: 60, strength: 60 });
      });
      // NPC 선택만 비교하는 통제 스냅샷이다. 공식 부곡 고정물을 명시하며 원생성 재생 증거로 쓰지 않는다.
      const state = (await db.$transaction((tx) => loadReplayState(tx, worldId))).state;
      const army = commandWorld().campaign!;
      // 보통 판은 훈련 90부터, 공격 성향이 높은 판은 그만큼 덜 갖춰도 나선다.
      state.campaign!.units = [{ ...army.units[0]!, train: 80, atmos: 100, troops: 2000 }];
      state.campaign!.nextUnitId = 2;
      state.cityResources!.cities['1']!.rice = 100000;
      await db.world.update({
        where: { id: worldId },
        data: {
          campaignState: state.campaign as unknown as Prisma.InputJsonValue,
          cityResourcesState: state.cityResources as unknown as Prisma.InputJsonValue,
        },
      });
      await advance(worldId, 100);
      expect(await db.generalLog.findFirstOrThrow({ where: { worldId, generalId: 1 } })).toMatchObject({
        kind: 'success',
        commandKey,
      });
    }
  });
  it('사람 300명 미만 내정 보정은 실제 엔진에서 도시 변화만 늘린다', async () => {
    const preset = await loadPreset('beginner');
    const { worldId } = await fixture(preset);
    const state = (await db.$transaction((tx) => loadReplayState(tx, worldId))).state;
    const before = state.cities[1]!.agriculture;
    const plain = structuredClone(state);
    delete plain.presetRules;
    const actor = { generalId: 1, tick: 100, unitSet: commandInitial().unitSet };
    const baseResult = runCommand(plain, actor, 'farm', {}, rngFor('war-contract', 'turn', 100, 1));
    if ('code' in baseResult) throw new Error(baseResult.code);
    const expected = runCommand(state, actor, 'farm', {}, rngFor('war-contract', 'turn', 100, 1));
    if ('code' in expected) throw new Error(expected.code);
    const baseState = applyEffects(plain, baseResult.effects);
    const boosted = applyEffects(state, expected.effects);
    await queue(worldId, 'farm');
    await advance(worldId, 100);
    const city = await db.city.findUniqueOrThrow({ where: { worldId_cityKey: { worldId, cityKey: 1 } } });
    expect(city.agriculture).toBe(boosted.cities[1]!.agriculture);
    expect(city.agriculture - before).toBeGreaterThan(baseState.cities[1]!.agriculture - before);
    const general = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } });
    expect(general.experience).toBe(baseState.generals[1]!.experience);
    expect(general.dedication).toBe(baseState.generals[1]!.dedication);
  });
});

describe('T2-02 참가·권한·재생', () => {
  it.each([
    [1, 1100, 0],
    [2, 1200, 0],
    [3, 1300, 80],
    [5, 1500, 80],
    [8, 1500, 80],
  ])('%i년 참가 HTTP 기록과 엔진 결과는 금·쌀 %i 경험 %i다', async (year, resources, experience) => {
    const { worldId } = await fixture(await loadPreset('beginner'), (initial) => {
      initial.generals.forEach((g, i) => {
        g.experience = (i + 1) * 100;
        g.nextTurnTick = (year + 1) * 120000;
      });
    });
    await advance(worldId, year * 120000);
    const response = request<{ status: string; general: { gold: number; rice: number; experience: number } }>(
      'general.create',
      createPayload(worldId),
      newUserId,
    );
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (await db.inputEvent.count({ where: { worldId, kind: 'general.create', status: 'PENDING' } })) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    // 엔진의 실제 processCreation이 HTTP가 남긴 입력을 처리한다.
    await advance(worldId, year * 120000);
    const result = await response;
    expect(result.data).toMatchObject({ status: 'created', general: { gold: resources, rice: resources, experience } });
    const event = await db.inputEvent.findFirstOrThrow({ where: { worldId, kind: 'general.create' } });
    expect(event.status).toBe('APPLIED');
    expect(event.result).toMatchObject({ general: { gold: resources, rice: resources, experience } });
  });
  it('보호 월드 HTTP는 무인증·제재·다른 사용자·잘못된 행위자 입력을 거부한다', async () => {
    const { worldId } = await fixture(await loadPreset('beginner'));
    const input = { worldId, commandKey: 'attack', args: { cityKey: 2 } };
    expect((await request('turns.precheck', input, null)).status).toBe(401);
    expect((await request('turns.precheck', input, sanctionedUserId)).status).toBe(401);
    expect((await request('turns.precheck', input, newUserId)).status).toBe(404);
    expect((await request('turns.precheck', { ...input, generalId: 1 }, otherUserId)).status).toBe(400);
    expect((await request('general.create', createPayload(worldId), null)).status).toBe(401);
    expect((await request('general.create', createPayload(worldId), sanctionedUserId)).status).toBe(401);
    expect(
      (await request('general.create', { ...createPayload(worldId), userId: newUserId }, otherUserId)).status,
    ).toBe(400);
    expect((await request('general.create', { ...createPayload(worldId), intel: 9999 }, newUserId)).status).toBe(400);
    expect(await db.inputEvent.count({ where: { worldId, kind: 'general.create' } })).toBe(0);
  });
  it('맞춤 프리셋으로 실제 엔진 12개월·프로세스 재시작·종료 재생 해시가 같다', async () => {
    const preset = await loadPreset('beginner');
    preset.protection.peaceMonths = 3;
    preset.protection.foundUntilMonths = 2;
    preset.boost.lateJoin!.fromYear = 0;
    const { worldId, initial } = await fixture(preset, (initial) => {
      initial.generals = [initial.generals[0]!];
      initial.generals[0]!.crew = 0;
      initial.generals[0]!.experience = 100;
    });
    await queue(worldId, 'farm');
    const creation = request<{ status: string; general: { experience: number } }>(
      'general.create',
      createPayload(worldId),
      newUserId,
    );
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (await db.inputEvent.count({ where: { worldId, kind: 'general.create', status: 'PENDING' } })) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(await db.inputEvent.count({ where: { worldId, kind: 'general.create', status: 'PENDING' } })).toBe(1);
    await advance(worldId, 100);
    expect((await creation).data).toMatchObject({ status: 'created', general: { experience: 80 } });
    const lease = await acquireLease(db, worldId);
    if (!lease) throw new Error('리스가 없습니다.');
    try {
      const loop = new TurnLoop(db, lease);
      for (let month = 1; month <= 6; month++) {
        await renewLease(db, lease);
        await loop.advanceTo(month * 10000);
      }
    } finally {
      await releaseLease(db, lease);
    }
    const beforeRestart = hashState(await db.$transaction((tx) => loadReplayState(tx, worldId)));
    expect(worker(worldId, 70000).beforeHash).toBe(beforeRestart);
    const afterRestart = await db.$transaction((tx) => loadReplayState(tx, worldId));
    expect(afterRestart.state.presetRules).toEqual(presetRules(preset));
    expect(worker(worldId).afterHash).toBe(hashState(afterRestart));
    const nextLease = await acquireLease(db, worldId);
    if (!nextLease) throw new Error('재시작 리스가 없습니다.');
    try {
      const loop = new TurnLoop(db, nextLease);
      for (let month = 8; month <= 12; month++) {
        await renewLease(db, nextLease);
        await loop.advanceTo(month * 10000);
      }
    } finally {
      await releaseLease(db, nextLease);
    }
    const archive = await exportReplay(db, worldId);
    expect(archive.origin.initial.presetRules).toEqual(initial.presetRules);
    expect(replayArchive(archive, 12)).toHaveLength(12);
    // 종료 조건만 바꾸고 다음 연도 정산까지 실행한다. 설정 변경을 재생 config에도 같은 값으로 반영한다.
    await db.world.update({ where: { id: worldId }, data: { endYear: initial.startYear + 1 } });
    const finalLease = await acquireLease(db, worldId);
    if (!finalLease) throw new Error('종료 리스가 없습니다.');
    try {
      const loop = new TurnLoop(db, finalLease);
      for (let month = 13; month <= 24; month++) {
        await renewLease(db, finalLease);
        await loop.advanceTo(month * 10000);
      }
    } finally {
      await releaseLease(db, finalLease);
    }
    const ended = await exportReplay(db, worldId);
    expect(replayToEnd(ended)).toEqual(ended.end);
  }, 120_000);
  it('프리셋을 생략한 형식 3의 생성 기록·12개월 재생은 현재 규칙과 같다', async () => {
    const initial = commandInitial();
    const { worldId } = await saveInitialWorld(db, initial, {
      name: '프리셋 생략 기준',
      featureData: quietContest(),
      replayFormat: 3,
      turnTermMinutes: 60,
      endYear: null,
    });
    const world = await db.world.findUniqueOrThrow({ where: { id: worldId } });
    expect(world.presetKey).toBeNull();
    expect(world.preset).toBeNull();
    expect(world.initialStateHash).toBe(hashState(initial));
    const origin = structuredClone(world.replayOrigin);
    expect(Object.hasOwn((await db.$transaction((tx) => loadReplayState(tx, worldId))).state, 'presetRules')).toBe(
      false,
    );
    await controlClock(db, worldId, 'start');
    const lease = await acquireLease(db, worldId);
    if (!lease) throw new Error('레거시 리스가 없습니다.');
    try {
      const loop = new TurnLoop(db, lease);
      for (let month = 1; month <= 12; month++) {
        await renewLease(db, lease);
        await loop.advanceTo(month * 10000);
      }
    } finally {
      await releaseLease(db, lease);
    }
    const result = await exportReplay(db, worldId);
    let expected = initialReplayState(initial, { ...providedRuleData(initial, 60), ...quietContest() });
    for (const month of result.months) {
      while (expected.monthlyTick < month.tick) expected = runReplayAction(expected, initial.seed, initial.unitSet);
      expect(month.stateHash).toBe(hashState(expected));
    }
    expect(result.months).toHaveLength(12);
    expect(replayArchive(result, 12).at(-1)!.stateHash).toBe(hashState(expected));
    expect((await db.world.findUniqueOrThrow({ where: { id: worldId } })).replayOrigin).toEqual(origin);
  }, 120_000);
});
