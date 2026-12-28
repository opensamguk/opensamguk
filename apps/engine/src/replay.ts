import { isDeepStrictEqual } from 'node:util';
import { loadWorld } from './worldLoader';
import { loadReplayState } from './monthly';
import type { PrismaClient } from '@opensamguk/db';
import {
  applyRecordedInput,
  initialReplayState,
  initialReplayStateWithRegistry,
  checkReplayOrigin,
  replayResourceHashInput,
  closeReplayContests,
  CONTEST_STEP_KIND,
  EVENTS_STEP_KIND,
  INVASION_KIND,
  readStoredNationStrategy,
  readStoredPreparedTurns,
  readStoredNationResearch,
  readStoredNationLifecycle,
  ruleRegistry,
  type RuleRegistry,
  type ReplayOriginV3,
  nextGameAction,
  runArchiveReplayAction,
  settleReplayMonth,
  governanceMovementSchema,
  TICKS_PER_MONTH,
  type RecordedInput,
  type WorldInit,
  type Yearbook,
  buildYearbook,
  monthlyDate,
  seasonOutcome,
  toGameDate,
  type ReplayState,
  assertReplayPolicy,
  enableReplayPolicy,
  isPolicyMode,
  policyFormatSchema,
  policyMarkerPayloadSchema,
  policyMarkerResultSchema,
  validatePolicyRecordedInput,
  type PolicyFormat,
  selectWorldCapabilities,
  isAdminClockKind,
  validateAdminClockRecord,
  isAdminGameKind,
  validateAdminGameRecord,
  isAdminSettingKind,
  validateAdminSettingRecord,
  POSSESSION_KIND,
  validatePossessionRecord,
  creationEndYear,
  creationName,
  ADMIN_END_KIND,
  validateAdminEndRecord,
  adminEndAppliedSchema,
  ADMIN_RESET_KIND,
  validateAdminResetRecord,
  adminResetAppliedSchema,
} from '@opensamguk/rules';
import { hashState } from '@opensamguk/shared/node';
import { readCreationWorld } from './admin/settingsHistory';
import { z } from 'zod';
import { exportCapsArchive, replayCapsArchive, replayCapsToEnd, type CapsArchive } from './replayCaps';
import { checkStoredReplayFormat } from './features';
import { assertStoredCityResources } from './cityResourcesState';
import { assertStoredCityRuins } from './cityScaleState';
import { assertStoredLogistics } from './logisticsState';
import { readGovernanceLedger, type GovernanceLedgerEntry } from './governance/repository';
import { checkedAdminEndResult } from './admin/end';
import { checkedAdminResetResult, checkedResetTarget } from './admin/reset';

export type { ReplayOriginV3 } from '@opensamguk/rules';

const MAX_ACTION_SEQUENCE = 2_147_483_647;

export interface ReplayOrigin {
  version: 1;
  initial: WorldInit;
  initialStateHash: string;
  resourceHash: string;
}
export interface ReplayArchive {
  version: 1;
  origin: ReplayOrigin;
  inputs: RecordedInput[];
  months: { tick: number; year: number; month: number; sequence: number; stateHash: string; data: Yearbook }[];
}
export interface ReplayEnd {
  sequence: number;
  tick: number;
  reason: 'UNIFIED' | 'END_YEAR';
  winnerNationId: number | null;
  year: number;
  month: number;
  finalStateHash: string;
}
export interface AdminReplayEnd extends Omit<ReplayEnd, 'reason' | 'winnerNationId'> {
  reason: 'ADMIN_END' | 'ADMIN_RESET';
  winnerNationId: null;
}
export interface ReplayArchiveV2 {
  version: 2;
  origin: ReplayOrigin;
  config: { endYear: number | null; outcomeFromSequence: number };
  inputs: RecordedInput[];
  months: ReplayArchive['months'];
  end: ReplayEnd | null;
  afterEnd: RecordedInput[];
}
export interface ReplayArchiveV5 extends Omit<ReplayArchiveV2, 'version' | 'config'> {
  version: 5;
  config: ReplayArchiveV2['config'] & { policy: PolicyFormat };
}
export interface ReplayArchiveV3 extends Omit<ReplayArchiveV2, 'version' | 'origin' | 'inputs' | 'afterEnd' | 'end'> {
  version: 3;
  origin: ReplayOriginV3;
  inputs: (RecordedInput & { tick: number | null })[];
  afterEnd: (RecordedInput & { tick: number | null })[];
  end: ReplayEnd | AdminReplayEnd | null;
  /** 통일한 뒤 이민족을 부른 월드에만 있다. end까지의 기록은 이민족을 부르기 전과 같다. */
  epilogue?: ReplayEpilogue;
}
/** 확정된 결과 뒤에 이어진 이민족과의 싸움이다. through 번호까지 처리한 상태의 해시를 함께 적는다. */
export interface ReplayEpilogue {
  through: number;
  stateHash: string;
  inputs: (RecordedInput & { tick: number | null })[];
  months: ReplayArchive['months'];
}
type Archive = ReplayArchive | ReplayArchiveV2 | ReplayArchiveV3 | ReplayArchiveV5;
export function resourceHash(initial: WorldInit) {
  return hashState(replayResourceHashInput(initial));
}

export function resourceHashV3(origin: ReplayOriginV3) {
  return hashState(replayResourceHashInput(origin.initial, origin.featureData));
}

export async function exportReplay(
  db: PrismaClient,
  worldId: string,
): Promise<ReplayArchiveV2 | ReplayArchiveV3 | ReplayArchiveV5 | CapsArchive> {
  let ledger: Awaited<ReturnType<typeof readGovernanceLedger>> | undefined;
  const archive = await db.$transaction(
    async (tx) => {
      const world = await tx.world.findUniqueOrThrow({ where: { id: worldId } });
      if (world.replayOrigin === null) throw new Error('생성 기록이 없는 월드는 재생할 수 없습니다.');
      checkStoredReplayFormat(world);
      readStoredNationStrategy(world);
      readStoredPreparedTurns(world);
      readStoredNationResearch(world);
      readStoredNationLifecycle(world);
      await assertStoredCityResources(tx, world);
      await assertStoredCityRuins(tx, world);
      await assertStoredLogistics(tx, world);
      await loadWorld(tx, worldId);
      const v3 = world.replayFormat === 3;
      if (!v3) {
        const capabilities = selectWorldCapabilities(world);
        if (capabilities.kind === 'caps') return exportCapsArchive(tx, world, capabilities);
      } else checkReplayOrigin(world.replayOrigin);
      const months = await tx.yearbookSnapshot.findMany({ where: { worldId }, orderBy: { tick: 'asc' } });
      const result = await tx.worldResult.findUnique({ where: { worldId } });
      const completed = v3
        ? await tx.inputEvent.findMany({ where: { worldId, sequence: { not: null } }, orderBy: { sequence: 'asc' } })
        : null;
      const endings =
        completed?.filter(
          (event) =>
            [ADMIN_END_KIND, ADMIN_RESET_KIND].includes(
              event.kind as typeof ADMIN_END_KIND | typeof ADMIN_RESET_KIND,
            ) && event.status === 'APPLIED',
        ) ?? [];
      if (endings.length > 1 || (result && endings.length)) throw new Error('월드 종료 기록이 중복됩니다.');
      let adminEnd: AdminReplayEnd | null = null;
      if (endings.length) {
        const event = endings[0]!;
        const sourceSettings = event.kind === ADMIN_RESET_KIND ? await readCreationWorld(tx, world) : world;
        const applied =
          event.kind === ADMIN_RESET_KIND
            ? checkedAdminResetResult(sourceSettings, event)
            : checkedAdminEndResult(world, event);
        if (event.kind === ADMIN_RESET_KIND) {
          const target = await tx.world.findUniqueOrThrow({
            where: { id: adminResetAppliedSchema.parse(event.result).newWorldId },
          });
          checkedResetTarget(sourceSettings, event, await readCreationWorld(tx, target));
        }
        adminEnd = {
          sequence: event.sequence!,
          tick: event.tick!,
          reason: event.kind === ADMIN_RESET_KIND ? 'ADMIN_RESET' : 'ADMIN_END',
          winnerNationId: null,
          ...toGameDate(world.startYear, event.tick!),
          finalStateHash: applied.finalStateHash,
        };
      }
      const lastSequence = result?.endedSequence ?? adminEnd?.sequence ?? months.at(-1)?.sequence ?? 0;
      const events = completed
        ? completed.filter((event) => result || adminEnd || event.sequence! <= lastSequence)
        : await tx.inputEvent.findMany({
            where: { worldId, sequence: result || adminEnd ? { not: null } : { lte: lastSequence } },
            orderBy: { sequence: 'asc' },
          });
      const inputs: RecordedInput[] = [];
      const afterEnd: RecordedInput[] = [];
      const invadedAt = result
        ? events.find((event) => event.kind === INVASION_KIND && event.status === 'APPLIED')?.sequence
        : undefined;
      const later: RecordedInput[] = [];
      for (const event of events) {
        if (event.status === 'PENDING' || event.sequence === null) throw new Error('완료되지 않은 입력 기록입니다.');
        const input: RecordedInput = {
          sequence: event.sequence,
          generalId: event.generalId,
          kind: event.kind,
          status: event.status,
          payload: event.payload,
          result: event.result,
          ...(v3 ? { tick: event.tick } : {}),
        };
        if (input.sequence <= lastSequence) inputs.push(input);
        else if (invadedAt != null && input.sequence >= invadedAt) later.push(input);
        else {
          if (input.status !== 'REJECTED') throw new Error('종료 뒤 적용된 입력 기록이 있습니다.');
          afterEnd.push(input);
        }
      }
      const monthly = months.map(({ tick, year, month, sequence, stateHash, data }) => ({
        tick,
        year,
        month,
        sequence,
        stateHash,
        data: data as unknown as Yearbook,
      }));
      const common = {
        origin: world.replayOrigin as unknown as ReplayOrigin,
        inputs,
        months: invadedAt == null ? monthly : monthly.filter((month) => month.sequence <= lastSequence),
        end: result
          ? {
              sequence: result.endedSequence,
              tick: result.endedTick,
              reason: result.reason,
              winnerNationId: result.winnerNationId,
              year: result.endedYear,
              month: result.endedMonth,
              finalStateHash: result.finalStateHash,
            }
          : null,
        afterEnd,
      };
      const config = { endYear: world.endYear, outcomeFromSequence: world.outcomeFromSequence };
      if (v3) {
        const epilogue =
          invadedAt == null
            ? {}
            : {
                epilogue: {
                  through: world.actionSequence,
                  stateHash: hashState(await loadReplayState(tx, worldId)),
                  inputs: later,
                  months: monthly.filter((month) => month.sequence > lastSequence),
                },
              };
        const archive = { ...common, end: common.end ?? adminEnd, version: 3, config, ...epilogue };
        readArchive(archive);
        {
          // 이민족을 부른 뒤의 달은 본문 재생이 만들지 않는다.
          ledger = (await readGovernanceLedger(tx, worldId)).filter(
            (row) => invadedAt == null || row.sequence <= lastSequence,
          );
        }
        return archive as unknown as ReplayArchiveV3;
      }
      if (world.policyFromSequence != null) {
        if (!isPolicyMode({ fromSequence: world.policyFromSequence, actionSequence: world.actionSequence }))
          throw new Error('방침 전환 순서가 올바르지 않습니다.');
        return {
          ...common,
          version: 5 as const,
          config: {
            ...config,
            policy: {
              version: 1 as const,
              fromSequence: world.policyFromSequence,
              turnTermMinutes: world.turnTermMinutes,
            },
          },
        };
      }
      return {
        version: 2 as const,
        origin: common.origin,
        config,
        inputs: common.inputs,
        months: common.months,
        end: common.end,
        afterEnd: common.afterEnd,
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
  // 원장과 아카이브는 같은 스냅샷에서 읽는다. 긴 순수 재생 동안 DB 트랜잭션을 붙들지 않는다.
  if (ledger !== undefined && archive.version === 3) {
    const expected: GovernanceLedgerEntry[] = [];
    if (archive.months.length) replayArchiveWithLedger(archive, archive.months.length, ruleRegistry, expected);
    if (!isDeepStrictEqual(ledger, expected)) throw new Error('저장된 황실 원장이 원생성 재생의 월 효과와 다릅니다.');
  }
  return archive;
}

export function readArchive(value: unknown, registry: RuleRegistry = ruleRegistry): Archive {
  const archive = value as Archive;
  if (
    !archive ||
    ![1, 2, 3, 5].includes(archive.version) ||
    archive.origin?.version !== (archive.version === 3 ? 3 : 1) ||
    !Array.isArray(archive.months) ||
    !Array.isArray(archive.inputs) ||
    ['config', 'end', 'afterEnd'].some((key) => Object.hasOwn(archive, key) !== (archive.version !== 1))
  ) {
    throw new Error('재생 기록 형식과 버전을 확인하세요.');
  }
  const { origin } = archive;
  checkReplayOrigin(origin, registry);
  if (
    origin.initialStateHash !== hashState(origin.initial) ||
    origin.resourceHash !== (origin.version === 3 ? resourceHashV3(origin) : resourceHash(origin.initial))
  ) {
    throw new Error('월드 생성 기록 또는 리소스 해시가 다릅니다.');
  }
  if (archive.version !== 1) {
    const { config, end, afterEnd } = archive;
    if (
      !config ||
      !Object.hasOwn(config, 'endYear') ||
      (config.endYear !== null &&
        (!Number.isSafeInteger(config.endYear) ||
          config.endYear < origin.initial.startYear ||
          config.endYear > 10000)) ||
      !Number.isSafeInteger(config.outcomeFromSequence) ||
      config.outcomeFromSequence < 0 ||
      !Array.isArray(afterEnd) ||
      (end !== null &&
        (!end ||
          !validSequence(end.sequence, MAX_ACTION_SEQUENCE) ||
          !Number.isSafeInteger(end.tick) ||
          end.tick < 0 ||
          !(
            ['UNIFIED', 'END_YEAR'].includes(end.reason) ||
            (archive.version === 3 && ['ADMIN_END', 'ADMIN_RESET'].includes(end.reason))
          ) ||
          (end.reason === 'UNIFIED'
            ? !Number.isSafeInteger(end.winnerNationId) || end.winnerNationId! < 1
            : end.winnerNationId !== null) ||
          !Number.isSafeInteger(end.year) ||
          !Number.isSafeInteger(end.month) ||
          end.month < 1 ||
          end.month > 12 ||
          typeof end.finalStateHash !== 'string'))
    ) {
      throw new Error('재생 설정 또는 종료 기록이 올바르지 않습니다.');
    }
    let previous = end?.sequence ?? 0;
    for (const input of afterEnd) {
      if (
        !end ||
        !input ||
        !Number.isSafeInteger(input.sequence) ||
        input.sequence <= previous ||
        input.status !== 'REJECTED'
      ) {
        throw new Error('종료 뒤 입력의 순서·상태가 올바르지 않습니다.');
      }
      previous = input.sequence;
    }
  }
  let previous = 0;
  for (const input of archive.inputs) {
    if (
      !input ||
      !Number.isSafeInteger(input.sequence) ||
      input.sequence <= previous ||
      !['APPLIED', 'REJECTED'].includes(input.status) ||
      (archive.version !== 1 && input.sequence > (archive.end?.sequence ?? archive.months.at(-1)?.sequence ?? 0))
    )
      throw new Error('입력 기록의 순서·상태가 올바르지 않습니다.');
    previous = input.sequence;
  }
  const allInputs = [...archive.inputs, ...(archive.version !== 1 ? archive.afterEnd : [])];
  if (archive.version !== 3 && allInputs.some((input) => input.kind === POSSESSION_KIND))
    throw new Error('장수 맡기는 형식3 기록에만 넣을 수 있습니다.');
  if (archive.version !== 3 && allInputs.some((input) => isAdminGameKind(input.kind) || isAdminSettingKind(input.kind)))
    throw new Error('관리자 운영 입력은 형식3 기록에만 넣을 수 있습니다.');
  if (archive.version === 5) validatePolicyArchive(archive);
  for (const input of allInputs) {
    if (archive.version !== 3) {
      if (
        input.kind === ADMIN_END_KIND ||
        input.kind === ADMIN_RESET_KIND ||
        isAdminGameKind(input.kind) ||
        isAdminSettingKind(input.kind)
      )
        throw new Error('관리자 운영 입력은 형식3 기록에만 넣을 수 있습니다.');
      if (Object.hasOwn(input, 'tick')) throw new Error('기존 형식 입력에 tick을 넣을 수 없습니다.');
      continue;
    }
    const kind = registry.inputKinds.find((kind) => kind.kind === input.kind);
    if (!kind) throw new Error('등록되지 않은 입력 종류입니다.');
    if (isAdminClockKind(input.kind)) validateAdminClockRecord(input);
    if (isAdminGameKind(input.kind)) validateAdminGameRecord(input);
    if (isAdminSettingKind(input.kind)) validateAdminSettingRecord(input);
    if (input.kind === POSSESSION_KIND) validatePossessionRecord(input);
    if (input.kind === ADMIN_END_KIND) validateAdminEndRecord(input);
    if (input.kind === ADMIN_RESET_KIND) validateAdminResetRecord(input);
    const numericTick = kind.route === 'queued' || kind.directTick === true;
    if (
      !Object.hasOwn(input, 'tick') ||
      (numericTick
        ? !Number.isSafeInteger(input.tick) || input.tick! < 0 || input.tick! > 2_147_483_647
        : input.tick !== null)
    )
      throw new Error('입력의 처리 tick을 확인하세요.');
  }
  if (archive.version === 3) validateAdminArchiveEnd(archive);
  if (archive.version === 3)
    for (const feature of registry.features)
      feature.checkArchive?.({
        origin: archive.origin,
        inputs: allInputs.sort((a, b) => a.sequence - b.sequence),
        end: archive.end,
      });
  if (archive.version === 3 && archive.epilogue !== undefined) checkEpilogue(archive, archive.epilogue, registry);
  else if (allInputs.some((input) => input.kind === INVASION_KIND && input.status === 'APPLIED'))
    throw new Error('이민족을 부른 기록은 결과 뒤에만 이어질 수 있습니다.');
  return archive;
}

function checkEpilogue(archive: ReplayArchiveV3, epilogue: ReplayEpilogue, registry: RuleRegistry): void {
  const { end } = archive;
  const first = epilogue.inputs?.[0];
  if (
    end?.reason !== 'UNIFIED' ||
    !exactKeys(epilogue, ['through', 'stateHash', 'inputs', 'months']) ||
    !Array.isArray(epilogue.months) ||
    !validSequence(epilogue.through, MAX_ACTION_SEQUENCE) ||
    first?.kind !== INVASION_KIND ||
    first.status !== 'APPLIED' ||
    (first.result as { winnerNationId?: unknown }).winnerNationId !== end.winnerNationId
  )
    throw new Error('이민족을 부른 뒤의 기록이 올바르지 않습니다.');
  let previous = archive.afterEnd.at(-1)?.sequence ?? end.sequence;
  for (const input of epilogue.inputs) {
    if (
      !Number.isSafeInteger(input.sequence) ||
      input.sequence <= previous ||
      input.sequence > epilogue.through ||
      !['APPLIED', 'REJECTED'].includes(input.status)
    )
      throw new Error('이민족을 부른 뒤 입력의 순서와 상태가 올바르지 않습니다.');
    if (!registry.inputKinds.some((kind) => kind.kind === input.kind))
      throw new Error('등록되지 않은 입력 종류입니다.');
    if (input !== first && input.kind === INVASION_KIND && input.status === 'APPLIED')
      throw new Error('이민족은 한 번만 부를 수 있습니다.');
    previous = input.sequence;
  }
  for (const feature of registry.features)
    feature.checkArchive?.({ origin: archive.origin, inputs: [...archive.inputs, ...epilogue.inputs], end: null });
}

function exactKeys(value: object, keys: string[]) {
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}
function validateAdminArchiveEnd(archive: ReplayArchiveV3): void {
  const endings = [...archive.inputs, ...archive.afterEnd].filter(
    (input) => (input.kind === ADMIN_END_KIND || input.kind === ADMIN_RESET_KIND) && input.status === 'APPLIED',
  );
  const end = archive.end;
  if (end?.reason !== 'ADMIN_END' && end?.reason !== 'ADMIN_RESET') {
    if (endings.length) throw new Error('관리자 종료 입력과 종료 사유가 다릅니다.');
    return;
  }
  if (
    !exactKeys(archive, ['version', 'origin', 'config', 'inputs', 'months', 'end', 'afterEnd']) ||
    !exactKeys(archive.config, ['endYear', 'outcomeFromSequence']) ||
    !exactKeys(end, ['sequence', 'tick', 'reason', 'winnerNationId', 'year', 'month', 'finalStateHash']) ||
    endings.length !== 1
  )
    throw new Error('관리자 종료 기록의 키·개수가 다릅니다.');
  const input = endings[0]!,
    applied =
      end.reason === 'ADMIN_RESET'
        ? adminResetAppliedSchema.parse(input.result)
        : adminEndAppliedSchema.parse(input.result),
    date = toGameDate(archive.origin.initial.startYear, end.tick);
  if (
    input.kind !== (end.reason === 'ADMIN_RESET' ? ADMIN_RESET_KIND : ADMIN_END_KIND) ||
    input.sequence !== end.sequence ||
    input.tick !== end.tick ||
    applied.finalStateHash !== end.finalStateHash ||
    date.year !== end.year ||
    date.month !== end.month ||
    archive.inputs.some((input) => typeof input.tick === 'number' && input.tick > end.tick) ||
    archive.months.some((month) => month.sequence >= end.sequence || month.tick > end.tick)
  )
    throw new Error('관리자 종료 경계·연월·해시가 다릅니다.');
  if (end.reason === 'ADMIN_RESET') {
    const reset = adminResetAppliedSchema.parse(input.result);
    if (
      reset.sourceInitialHash !== archive.origin.initialStateHash ||
      reset.sourceResourceHash !== resourceHashV3(archive.origin) ||
      reset.settings.scenarioKey !== archive.origin.initial.scenarioKey ||
      reset.settings.mapKey !== archive.origin.initial.mapKey ||
      reset.settings.unitSetKey !== archive.origin.initial.unitSetKey ||
      reset.settings.endYear !== creationEndYear(archive) ||
      reset.settings.name !== creationName(reset.confirmedName ?? reset.settings.name, archive.inputs) ||
      reset.settings.featureDataHash !== hashState(archive.origin.featureData ?? null) ||
      reset.settings.fogOfWar !== (archive.origin.initial.fogOfWar ?? false)
    )
      throw new Error('초기화 원본과 재생 생성 기록이 다릅니다.');
  }
}
function validatePolicyArchive(archive: ReplayArchiveV5) {
  if (
    !exactKeys(archive, ['version', 'origin', 'config', 'inputs', 'months', 'end', 'afterEnd']) ||
    !exactKeys(archive.config, ['endYear', 'outcomeFromSequence', 'policy']) ||
    !exactKeys(archive.origin, ['version', 'initial', 'initialStateHash', 'resourceHash'])
  )
    throw new Error('방침 보관 파일의 키가 올바르지 않습니다.');
  const format = policyFormatSchema.parse(archive.config.policy);
  const coverage = archive.end?.sequence ?? archive.months.at(-1)?.sequence ?? 0;
  const markers = archive.inputs.filter((input) => input.kind === 'system.policy.enable');
  if (markers.length !== (format.fromSequence > 0 && format.fromSequence <= coverage ? 1 : 0))
    throw new Error('방침 전환 표지 수가 올바르지 않습니다.');
  for (const input of [...archive.inputs, ...archive.afterEnd]) {
    validatePolicyRecordedInput(
      input,
      isPolicyMode({ fromSequence: format.fromSequence, actionSequence: input.sequence }),
    );
    if (input.kind === 'system.policy.enable') {
      const payload = policyMarkerPayloadSchema.parse(input.payload);
      const result = policyMarkerResultSchema.parse(input.result);
      if (
        input.sequence !== format.fromSequence ||
        input.status !== 'APPLIED' ||
        input.generalId !== null ||
        result.fromSequence !== input.sequence ||
        result.turnTermMinutes !== format.turnTermMinutes ||
        JSON.stringify(payload.emptySlots) !== JSON.stringify(result.emptySlots)
      )
        throw new Error('방침 전환 표지가 설정과 다릅니다.');
    }
  }
}

function startReplay(archive: Archive, registry: RuleRegistry = ruleRegistry) {
  const initial =
    archive.version === 3
      ? initialReplayStateWithRegistry(archive.origin.initial, registry, archive.origin.featureData ?? {})
      : initialReplayState(archive.origin.initial, {});
  return archive.version === 5 && archive.config.policy.fromSequence === 0
    ? enableReplayPolicy(initial, archive.config.policy.turnTermMinutes, 0)
    : initial;
}
function applyArchiveInput(
  archive: Archive,
  replay: ReplayState,
  input: RecordedInput,
  untouched: Set<number>,
  lastActionTick: number,
  registry: RuleRegistry = ruleRegistry,
) {
  if (
    archive.version === 3 &&
    registry.inputKinds.some(
      (kind) =>
        kind.kind === input.kind &&
        (kind.route === 'queued' ||
          kind.kind === 'battle.step' ||
          kind.kind === CONTEST_STEP_KIND ||
          kind.kind === EVENTS_STEP_KIND),
    ) &&
    (input.tick! < replay.monthlyTick || input.tick! >= replay.monthlyTick + TICKS_PER_MONTH)
  )
    throw new Error('입력의 처리 tick이 재생 월 창을 벗어났습니다.');
  if (archive.version === 5 && input.sequence === archive.config.policy.fromSequence) {
    if (input.kind !== 'system.policy.enable') throw new Error('방침 전환 순서에 표지가 없습니다.');
    const result = policyMarkerResultSchema.parse(input.result);
    const hasHuman = Object.values(replay.state.generals).some((general) => general.userId !== null);
    if ((hasHuman && result.baselineActiveTick === null) || (!hasHuman && result.baselineActiveTick !== null))
      throw new Error('전환 표지의 사람 장수와 활동 기준이 맞지 않습니다.');
    const expected = [...untouched].filter((id) => replay.state.generals[id]).sort((a, b) => a - b);
    if (
      JSON.stringify(expected) !== JSON.stringify(result.emptySlots) ||
      result.clockTick < lastActionTick ||
      expected.some((id) =>
        replay.turns[id]!.some(
          (turn) =>
            !exactKeys(turn, ['commandKey', 'args']) ||
            turn.commandKey !== 'rest' ||
            JSON.stringify(turn.args) !== '{}',
        ),
      )
    )
      throw new Error('방침 전환 전 칸 집합이나 시계가 다릅니다.');
    return enableReplayPolicy(replay, result.turnTermMinutes, result.baselineActiveTick, result.emptySlots);
  }
  if (input.status === 'APPLIED' && input.kind === 'turns.set' && input.generalId !== null)
    untouched.delete(input.generalId);
  return applyRecordedInput(replay, input, registry, {
    unitSet: archive.origin.initial.unitSet,
    seed: archive.origin.initial.seed,
    statRules: archive.origin.initial.statRules,
  });
}

function validSequence(sequence: number, maximum = 10_000_000): boolean {
  return Number.isSafeInteger(sequence) && sequence > 0 && sequence <= maximum;
}

function checkOutcome(
  archive: ReplayArchiveV2 | ReplayArchiveV3 | ReplayArchiveV5,
  replay: ReplayState,
  sequence: number,
  action: ReturnType<typeof nextGameAction>,
): void {
  const date =
    action.kind === 'monthly'
      ? monthlyDate(replay.state.startYear, action.tick)
      : toGameDate(replay.state.startYear, action.tick);
  const outcome =
    sequence > archive.config.outcomeFromSequence
      ? seasonOutcome(replay.state, {
          endYear: archive.config.endYear,
          ...(action.kind === 'monthly' ? { settled: date } : {}),
        })
      : null;
  const end = archive.end;
  if (!end || sequence < end.sequence) {
    if (outcome) throw new Error(`종료 기록보다 먼저 끝났습니다: ${sequence}`);
    return;
  }
  if (
    sequence !== end.sequence ||
    !outcome ||
    outcome.reason !== end.reason ||
    outcome.winnerNationId !== end.winnerNationId ||
    action.tick !== end.tick ||
    (end.reason === 'END_YEAR' && action.kind !== 'monthly') ||
    date.year !== end.year ||
    date.month !== end.month ||
    // 맡아 둔 금과 쌀을 돌려준 뒤의 상태로 견준다. 월 해시는 돌려주기 전 상태다.
    hashState(closeReplayContests(replay)) !== end.finalStateHash
  ) {
    throw new Error('종료 사건의 tick·사유·승자·연월·해시가 다릅니다.');
  }
}

function checkMonthBoundary(
  expected: ReplayArchive['months'][number] | undefined,
  replay: ReplayState,
  tick: number,
  previousSequence: number,
  maximumSequence = 10_000_000,
): asserts expected is ReplayArchive['months'][number] {
  const date = monthlyDate(replay.state.startYear, tick);
  if (
    !expected ||
    expected.tick !== tick ||
    expected.year !== date.year ||
    expected.month !== date.month ||
    !validSequence(expected.sequence, maximumSequence) ||
    expected.sequence <= previousSequence
  ) {
    throw new Error('월간 기록의 경계·연월·순서가 올바르지 않습니다.');
  }
}

function checkMonth(replay: ReplayState, expected: ReplayArchive['months'][number]): string {
  assertReplayPolicy(replay);
  const stateHash = hashState(replay);
  if (
    replay.monthlyTick !== expected.tick ||
    stateHash !== expected.stateHash ||
    hashState(buildYearbook(replay.state, expected.year)) !== hashState(expected.data)
  ) {
    throw new Error(`재생 해시가 다릅니다: ${expected.tick}`);
  }
  return stateHash;
}

export function replayArchive(
  value: unknown,
  months = 12,
  registry: RuleRegistry = ruleRegistry,
): { tick: number; stateHash: string }[] {
  return replayArchiveWithLedger(value, months, registry);
}

function replayArchiveWithLedger(
  value: unknown,
  months: number,
  registry: RuleRegistry,
  governanceRows?: GovernanceLedgerEntry[],
): { tick: number; stateHash: string }[] {
  if (value !== null && typeof value === 'object' && 'version' in value && value.version === 6)
    return replayCapsArchive(value, months);
  if (!Number.isSafeInteger(months) || months < 1 || months > 12000) {
    throw new Error('재생 개월 수를 확인하세요.');
  }
  const archive = readArchive(value, registry);
  if (archive.months.length < months) throw new Error('비교할 월간 기록이 부족합니다.');
  const { origin } = archive;
  const inputs = new Map(archive.inputs.map((input) => [input.sequence, input]));
  let replay = startReplay(archive, registry);
  const untouched = new Set(origin.initial.generals.map((general) => general.id));
  let lastActionTick = 0;
  let sequence = 0;
  const hashes: { tick: number; stateHash: string }[] = [];
  for (let i = 0; i < months; i++) {
    const expected = archive.months[i]!;
    const tick = (i + 1) * TICKS_PER_MONTH;
    checkMonthBoundary(expected, replay, tick, sequence, archive.version !== 1 ? MAX_ACTION_SEQUENCE : 10_000_000);
    if (archive.version !== 1 && archive.end && expected.sequence > archive.end.sequence) {
      throw new Error('종료 뒤 월간 기록이 있습니다.');
    }
    while (sequence < expected.sequence) {
      const input = inputs.get(++sequence);
      if (input) replay = applyArchiveInput(archive, replay, input, untouched, lastActionTick, registry);
      else {
        if (archive.version === 5 && archive.config.policy.fromSequence === sequence)
          throw new Error('방침 전환 표지가 없습니다.');
        const action = nextGameAction(replay);
        if (action.tick > tick || (action.kind === 'monthly' && sequence !== expected.sequence)) {
          throw new Error(`정산 순서가 다릅니다: ${tick}`);
        }
        if (governanceRows && action.kind === 'monthly') {
          const settled = settleReplayMonth(replay, origin.initial.seed, action.tick, registry);
          const { movements } = z
            .object({ movements: z.array(governanceMovementSchema) })
            .parse(settled.effects['governance-v1']);
          governanceRows.push(...movements.map((row, ordinal) => ({ ...row, ordinal, tick: action.tick, sequence })));
          replay = settled.replay;
        } else replay = runArchiveReplayAction(replay, origin.initial.seed, origin.initial.unitSet, registry);
        lastActionTick = action.tick;
        if (action.kind === 'turn') untouched.delete(action.generalId);
        if (archive.version !== 1) checkOutcome(archive, replay, sequence, action);
      }
    }
    const stateHash = checkMonth(replay, expected);
    hashes.push({ tick, stateHash });
  }
  return hashes;
}

export function replayToEnd(value: unknown, registry: RuleRegistry = ruleRegistry): ReplayEnd | AdminReplayEnd {
  return replayUntilEnd(value, registry).end;
}

/** 통일까지 재생한 뒤 이민족과의 싸움을 이어서 재생하고, 달마다의 해시와 마지막 상태를 견준다. */
export function replayEpilogue(
  value: unknown,
  registry: RuleRegistry = ruleRegistry,
): { months: number; hash: string } {
  const { archive, replay: ended } = replayUntilEnd(value, registry);
  if (archive?.version !== 3 || !archive.epilogue) throw new Error('이민족을 부른 기록이 없습니다.');
  const { epilogue } = archive;
  const { seed, unitSet } = archive.origin.initial;
  const inputs = new Map(epilogue.inputs.map((input) => [input.sequence, input]));
  let replay = closeReplayContests(ended!);
  let month = 0;
  for (let sequence = epilogue.inputs[0]!.sequence; sequence <= epilogue.through; sequence++) {
    const input = inputs.get(sequence);
    if (input) {
      replay = applyArchiveInput(archive, replay, input, new Set(), 0, registry);
      continue;
    }
    const action = nextGameAction(replay);
    replay = runArchiveReplayAction(replay, seed, unitSet, registry);
    if (action.kind !== 'monthly') continue;
    const expected = epilogue.months[month++];
    checkMonthBoundary(expected, replay, action.tick, sequence - 1, MAX_ACTION_SEQUENCE);
    if (expected.sequence !== sequence) throw new Error(`정산 순서가 다릅니다: ${action.tick}`);
    checkMonth(replay, expected);
  }
  if (month !== epilogue.months.length) throw new Error('이민족을 부른 뒤 월간 기록의 수가 다릅니다.');
  if (replay.state.events?.invasion?.won != null) replay = closeReplayContests(replay);
  const hash = hashState(replay);
  if (hash !== epilogue.stateHash) throw new Error('이민족을 부른 뒤 마지막 상태의 해시가 다릅니다.');
  return { months: month, hash };
}

function replayUntilEnd(
  value: unknown,
  registry: RuleRegistry,
): { end: ReplayEnd | AdminReplayEnd; archive?: Exclude<Archive, ReplayArchive>; replay?: ReplayState } {
  if (value !== null && typeof value === 'object' && 'version' in value && value.version === 6)
    return { end: replayCapsToEnd(value) };
  const archive = readArchive(value, registry);
  if (archive.version === 1 || !archive.end) throw new Error('종료 기록이 있는 v2 보관 파일이 필요합니다.');
  const { origin, end } = archive;
  const inputs = new Map(archive.inputs.map((input) => [input.sequence, input]));
  let replay = startReplay(archive, registry);
  const untouched = new Set(origin.initial.generals.map((general) => general.id));
  let lastActionTick = 0;
  let monthIndex = 0;
  for (let sequence = 1; sequence <= end.sequence; sequence++) {
    const input = inputs.get(sequence);
    if (input) {
      if (
        sequence === end.sequence &&
        !(
          archive.version === 3 &&
          ((end.reason === 'ADMIN_END' && input.kind === ADMIN_END_KIND) ||
            (end.reason === 'ADMIN_RESET' && input.kind === ADMIN_RESET_KIND))
        )
      )
        throw new Error('종료 번호에 게임 사건이 없습니다.');
      replay = applyArchiveInput(archive, replay, input, untouched, lastActionTick, registry);
      continue;
    }
    if (archive.version === 5 && archive.config.policy.fromSequence === sequence)
      throw new Error('방침 전환 표지가 없습니다.');
    const action = nextGameAction(replay);
    if ((end.reason === 'ADMIN_END' || end.reason === 'ADMIN_RESET') && action.tick > end.tick)
      throw new Error('관리자 종료 tick 뒤에 게임 사건이 있습니다.');
    if (action.kind === 'monthly') {
      const expected = archive.months[monthIndex];
      checkMonthBoundary(expected, replay, (monthIndex + 1) * TICKS_PER_MONTH, sequence - 1, MAX_ACTION_SEQUENCE);
      if (expected.sequence !== sequence) throw new Error(`정산 순서가 다릅니다: ${action.tick}`);
    }
    replay = runArchiveReplayAction(replay, origin.initial.seed, origin.initial.unitSet, registry);
    lastActionTick = action.tick;
    if (action.kind === 'turn') untouched.delete(action.generalId);
    if (action.kind === 'monthly') checkMonth(replay, archive.months[monthIndex++]!);
    checkOutcome(archive, replay, sequence, action);
  }
  if (monthIndex !== archive.months.length) throw new Error('종료 뒤 월간 기록이 있습니다.');
  if ((end.reason === 'ADMIN_END' || end.reason === 'ADMIN_RESET') && hashState(replay) !== end.finalStateHash)
    throw new Error('관리자 종료 최종 해시가 다릅니다.');
  return { end: { ...end, finalStateHash: hashState(closeReplayContests(replay)) }, archive, replay };
}
