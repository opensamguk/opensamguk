import type { PersonnelReadRow } from './worldReadRows';
import type { Prisma } from '@opensamguk/db';
import { processProposalRecord } from './proposalRecord';
import {
  CONTEST_FEATURE,
  INVASION_KIND,
  WORLD_EVENTS_FEATURE,
  AFFAIR_KINDS,
  EVENTS_STEP_KIND,
  CONTEST_INPUT_KINDS,
  assertSlotSet,
  DEFENSE_STANCE_FEATURE,
  INACTIVE_REMOVAL_FEATURE,
  TROOP_FEATURE,
  TROOP_ACTION_KIND,
  HERITAGE_BENEFIT_KIND,
  HERITAGE_BENEFITS_FEATURE,
  HERITAGE_SPECIALTY_FEATURE,
  HERITAGE_SPECIALTY_KIND,
  HERITAGE_TURN_TIME_KIND,
  HERITAGE_STAT_RESET_KIND,
  GENERAL_PROFICIENCY_FEATURE,
  NPC_NATION_POLICY_FEATURE,
  NATION_FINANCE_FEATURE,
  NATION_FINANCE_KIND,
  financeRatesInput,
  NATION_DELEGATION_KIND,
  nationDelegationInput,
  CITY_OFFICE_VOLUNTEER_FEATURE,
  NATION_RESTRICTIONS_FEATURE,
  NATION_RESTRICTIONS_KIND,
  NATION_RESTRICTIONS_MIN_OFFICE,
  changeNationRestrictions,
  nationRestrictions,
  nationRestrictionsInput,
  storedNationRestrictions,
  NPC_NATION_POLICY_KIND,
  npcNationPolicyInput,
  BALANCE,
  DEFENSE_STANCE_KIND,
  defenseStanceInput,
  isPolicyKey,
  activityPayloadSchema,
  applyPersonnelInputStep,
  completePersonnelStep,
  treatyOptions,
  EXPANDED_TREATY_FEATURE,
  setPolicyPayloadSchema,
  updateResidenceAnchors,
  expelledLine,
  toGameDate,
  recordedLineageSuccession,
  reputationInputEvents,
  RELATIONS_FEATURE,
  recordedPossession,
  type TreatyAidFailure,
  type PersonnelMonthResult,
  type PersonnelStepPacket,
  type ReplayState,
  type WorldState,
  type NationLifecycleEffects,
} from '@opensamguk/rules';
import type { EngineFeature, QueuedInputHandler, WorldLoadContext } from './features';
import { processHeritagePurchase } from './heritagePurchase';
import { PgHeritageRepository } from './heritage/repository';
import { refundRemovedGeneralSpecialties } from './heritage/service';
import { processTroopInput } from './troopInput';
import { databaseNow } from './lease';
import { loadReplayState } from './monthly';
import { loadWorld } from './worldLoader';
import { loadOfficeRevisions, loadOfficeState, persistOfficeState } from './personnelState';
import { loadAssignmentState, persistAssignmentState } from './assignmentState';
import { appendNationHistory } from './commandPersistence';
import { persistEffects } from './persist';
import { loadNationTrust, loadTreaties, persistTreatyClosures } from './treatyState';
import { processTreatyQueuedInput } from './treatyInput';
import { loadResidenceAnchors, persistResidenceAnchors } from './residenceState';
import { persistForeignCampaignInput, processCampaignQueuedInput } from './campaignInput';
import { processCityResourceInput } from './cityResourceInput';
import { processLogisticsInput } from './logistics/input';
import { processGovernanceInput } from './governance/input';
import { PgGovernanceRepository, appendGovernanceMovements } from './governance/repository';
import { reconcileGovernanceOrder } from './governance/service';
import { appendLogisticsMovements } from './logisticsState';
import { logisticsMovementSchema, governanceMovementSchema } from '@opensamguk/rules';
import { z } from 'zod';
import { processLineageInput } from './lineage/input';
import { PgLineageRepository, persistLineageMonth } from './lineage/repository';
import { reconcileLineageOrder } from './lineage/service';
import type { LineageMonthEffects } from '@opensamguk/rules';
import { processStratagemCardsInput } from './stratagemCards/input';
import { reconcileQueuedStratagemCards } from './stratagemCards/state';
import { appendReputationEvents, loadReputationLedger, persistMonthlyReview } from './reputationState';

import { persistNationLifecycleMonth } from './nationLifecycleState';
import { processTacticalInput } from './tacticalBattle';
import { processContestInput } from './contest/input';
import { persistContestEffects } from './contest/state';
import { processInvasion } from './worldEvents/invasion';
import { processAffair } from './affairs/input';

export async function loadPersonnelTurnContext(
  tx: Prisma.TransactionClient,
  worldId: string,
  state: WorldState,
  context?: WorldLoadContext,
) {
  {
    // FK·복합 PK·slot 0~29 CHECK로 장수당 최대 30칸이다. 전체 개수가 30N이면 모두 완전하다.
    let rows: readonly Pick<PersonnelReadRow, 'defaultPolicy' | 'userId' | 'lastActiveTick'>[];
    if (context?.rows && context.generals) {
      const count = context.rows.slotCount;
      if (!Number.isSafeInteger(count) || count !== 30 * context.generals.length) assertSlotSet([]);
      rows = context.generals;
    } else {
      const stored = await tx.$queryRaw<PersonnelReadRow[]>`
        SELECT g.id, g."defaultPolicy", g."userId", g."lastActiveTick",
          (SELECT count(*) FROM "GeneralTurn" WHERE "worldId" = ${worldId}) =
            30 * count(*) OVER () AS "validSlots"
        FROM "General" g WHERE g."worldId" = ${worldId} ORDER BY g.id
      `;
      if (stored.some((row) => !row.validSlots)) assertSlotSet([]);
      rows = stored;
    }
    for (const row of rows) {
      if (!isPolicyKey(row.defaultPolicy)) throw new Error('저장된 기본 방침이 올바르지 않습니다.');
      if (row.userId !== null && row.lastActiveTick === null) throw new Error('사람 장수의 활동 tick이 없습니다.');
    }
  }
  const offices = context?.offices ?? (await loadOfficeRevisions(tx, worldId));
  const residenceAnchors = await loadResidenceAnchors(tx, worldId, context?.generals);
  return { state, offices, residenceAnchors };
}

export async function persistPersonnelPacket(
  tx: Prisma.TransactionClient,
  worldId: string,
  before: Pick<ReplayState, 'residenceAnchors'>,
  packet: PersonnelStepPacket,
  anchors: Record<number, number>,
  at: { tick: number; sequence: number },
  context?: WorldLoadContext,
): Promise<void> {
  const { tick, sequence } = at;
  await persistOfficeState(tx, worldId, packet.office.before, packet.office.next);
  await persistAssignmentState(tx, worldId, packet.assignment, context?.assignment);
  if (packet.logs.length) {
    const last = await tx.generalLog.findFirst({
      where: { worldId, sequence },
      orderBy: { ordinal: 'desc' },
      select: { ordinal: true },
    });
    // 개인 턴 본문은 0번을 쓰고, 먼저 저장한 가계 기록 뒤에 인사 기록을 잇는다.
    let ordinal = Math.max(1, (last?.ordinal ?? 0) + 1);
    for (const log of packet.logs)
      await tx.generalLog.create({ data: { ...log, worldId, tick, sequence, ordinal: ordinal++ } });
  }
  const rows = context?.generals;
  const unchangedPeople =
    rows &&
    rows.length === Object.keys(packet.state.generals).length &&
    rows.every((row) => packet.state.generals[row.id]?.userId === row.userId);
  await persistResidenceAnchors(tx, worldId, before.residenceAnchors!, anchors, unchangedPeople ? rows : undefined);
}

export async function persistQueuedPersonnelStep(
  tx: Prisma.TransactionClient,
  world: import('./features').EngineWorld,
  before: ReplayState,
  input: import('@opensamguk/rules').RecordedInput,
  afterState?: WorldState,
  cityTransfer?: import('@opensamguk/rules').CommandResult['cityTransfer'],
): Promise<void> {
  const state = afterState ?? (await loadWorld(tx, world.id));
  const packet = completePersonnelStep(
    before.state,
    before.offices!,
    { state, offices: before.offices!, closedOffers: [], logs: [] },
    input.tick!,
  );
  const anchors = updateResidenceAnchors({
    before: before.state,
    after: packet.state,
    anchors: before.residenceAnchors!,
    tick: input.tick!,
    createdHumanId: input.kind === 'general.create' ? input.generalId : null,
    succession: recordedLineageSuccession(input),
    possession: recordedPossession(input),
  });
  await persistEffects(
    tx,
    world.id,
    packet.state,
    [{ kind: 'world', state: packet.state }],
    { tick: input.tick!, sequence: input.sequence },
    afterState ? before.state : state,
    () =>
      persistPersonnelPacket(tx, world.id, before, packet, anchors, {
        tick: input.tick!,
        sequence: input.sequence,
      }),
    before.campaignArmyTypes,
    cityTransfer,
  );
}
const processNationRestrictions: QueuedInputHandler = async (tx, world, event, { tick }) => {
  const reject = (code: string, message: string) => ({ status: 'REJECTED' as const, result: { code, message } });
  if (world.status === 'ENDED') return reject('WORLD_CLOSED', '종료된 월드입니다.');
  const input = nationRestrictionsInput.safeParse(event.payload);
  if (!input.success) return reject('BAD_RESTRICTION', '국가 제한에서 고른 값을 다시 봐 주세요.');
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${event.userId} FOR SHARE`;
  const user = await tx.user.findUnique({ where: { id: event.userId }, select: { status: true } });
  if (user?.status !== 'ACTIVE') return reject('ACTOR_INACTIVE', '활성 계정이 아닙니다.');
  const actor =
    event.generalId === null
      ? null
      : await tx.general.findUnique({
          where: { worldId_id: { worldId: world.id, id: event.generalId } },
          select: { userId: true, officerLevel: true, nationId: true },
        });
  if (
    !actor ||
    actor.userId !== event.userId ||
    actor.officerLevel < NATION_RESTRICTIONS_MIN_OFFICE ||
    actor.nationId !== input.data.nationId
  )
    return reject('FORBIDDEN', '국가 제한은 소속국 수뇌부만 바꿀 수 있습니다.');
  const where = { worldId_id: { worldId: world.id, id: input.data.nationId } };
  const nation = await tx.nation.findUniqueOrThrow({ where, select: { restrictions: true } });
  const state = nationRestrictions(storedNationRestrictions(nation.restrictions), tick);
  const changed = changeNationRestrictions(state, input.data);
  if (!changed) return reject('NO_WAR_CHANGES', '이번 달에는 출병 제한을 더 바꿀 수 없습니다.');
  await tx.nation.update({ where, data: { restrictions: changed } });
  return { status: 'APPLIED', result: changed };
};

const processNpcNationPolicy: QueuedInputHandler = async (tx, world, event) => {
  const reject = (code: string, message: string) => ({ status: 'REJECTED' as const, result: { code, message } });
  if (world.status === 'ENDED') return reject('WORLD_CLOSED', '종료된 월드입니다.');
  const input = npcNationPolicyInput.safeParse(event.payload);
  if (!input.success) return reject('BAD_NPC_POLICY', 'NPC 운영 기준에 넣은 값을 다시 봐 주세요.');
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${event.userId} FOR SHARE`;
  const user = await tx.user.findUnique({ where: { id: event.userId }, select: { status: true } });
  if (user?.status !== 'ACTIVE') return reject('ACTOR_INACTIVE', '활성 계정이 아닙니다.');
  const actor =
    event.generalId === null
      ? null
      : await tx.general.findUnique({
          where: { worldId_id: { worldId: world.id, id: event.generalId } },
          select: { userId: true, officerLevel: true, nationId: true },
        });
  if (
    !actor ||
    actor.userId !== event.userId ||
    actor.officerLevel !== BALANCE.RULER_LEVEL ||
    actor.nationId !== input.data.nationId
  )
    return reject('FORBIDDEN', 'NPC 운영 기준은 군주만 바꿀 수 있습니다.');
  await tx.nation.update({
    where: { worldId_id: { worldId: world.id, id: input.data.nationId } },
    data: { npcSettings: input.data.policy },
  });
  return { status: 'APPLIED', result: input.data };
};

// 검증만 한다. 원장은 재생과 같은 규칙으로 바꾼 뒤 공통 후처리가 저장한다.
const processNationDelegation: QueuedInputHandler = async (tx, world, event) => {
  const reject = (code: string, message: string) => ({ status: 'REJECTED' as const, result: { code, message } });
  if (world.status === 'ENDED') return reject('WORLD_CLOSED', '종료된 월드입니다.');
  const input = nationDelegationInput.safeParse(event.payload);
  if (!input.success) return reject('BAD_DELEGATION', '맡길 업무를 다시 골라 주세요.');
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${event.userId} FOR SHARE`;
  const actor =
    event.generalId === null
      ? null
      : await tx.general.findUnique({
          where: { worldId_id: { worldId: world.id, id: event.generalId } },
          select: {
            userId: true,
            officerLevel: true,
            nationId: true,
            removedAt: true,
            user: { select: { status: true } },
          },
        });
  if (actor?.user?.status !== 'ACTIVE') return reject('ACTOR_INACTIVE', '활성 계정이 아닙니다.');
  if (
    actor.userId !== event.userId ||
    actor.removedAt !== null ||
    actor.officerLevel !== BALANCE.RULER_LEVEL ||
    actor.nationId !== input.data.nationId
  )
    return reject('FORBIDDEN', '업무는 군주만 맡길 수 있습니다.');
  return { status: 'APPLIED', result: input.data };
};

const processFinanceRates: QueuedInputHandler = async (tx, world, event) => {
  const request = financeRatesInput.safeParse(event.payload);
  if (!request.success || world.status === 'ENDED')
    return { status: 'REJECTED', result: { code: 'BAD_FINANCE_RATES' } };
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${event.userId} FOR SHARE`;
  const actor =
    event.generalId === null
      ? null
      : await tx.general.findUnique({
          where: { worldId_id: { worldId: world.id, id: event.generalId } },
          select: {
            userId: true,
            nationId: true,
            officerLevel: true,
            removedAt: true,
            user: { select: { status: true } },
          },
        });
  if (
    !actor ||
    actor.userId !== event.userId ||
    actor.user?.status !== 'ACTIVE' ||
    actor.nationId !== request.data.nationId ||
    actor.officerLevel < 5 ||
    actor.removedAt !== null
  )
    return { status: 'REJECTED', result: { code: 'FORBIDDEN' } };
  await tx.nation.update({
    where: { worldId_id: { worldId: world.id, id: request.data.nationId } },
    data: { financeRates: request.data.rates },
  });
  return { status: 'APPLIED', result: request.data };
};

const processDefenseStance: QueuedInputHandler = async (tx, world, event) => {
  const reject = (code: string, message: string) => ({ status: 'REJECTED' as const, result: { code, message } });
  if (world.status === 'ENDED') return reject('WORLD_CLOSED', '종료된 월드입니다.');
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${event.userId} FOR SHARE`;
  const user = await tx.user.findUnique({ where: { id: event.userId }, select: { status: true } });
  if (user?.status !== 'ACTIVE') return reject('ACTOR_INACTIVE', '활성 계정이 아닙니다.');
  if (event.generalId === null) return reject('NO_GENERAL', '장수가 없습니다.');
  const where = { worldId_id: { worldId: world.id, id: event.generalId } };
  const general = await tx.general.findUnique({ where, select: { userId: true } });
  if (general?.userId !== event.userId) return reject('NO_GENERAL', '내 장수가 아닙니다.');
  const stance = defenseStanceInput.safeParse(event.payload);
  if (!stance.success) return reject('BAD_STANCE', '수비 기준을 다시 골라 주세요.');
  await tx.general.update({ where, data: { defenseThreshold: stance.data.threshold } });
  return { status: 'APPLIED', result: stance.data };
};

const processPolicyInput: QueuedInputHandler = async (tx, world, event, { tick }) => {
  const reject = (code: string, message: string) => ({ status: 'REJECTED' as const, result: { code, message } });
  if (world.status === 'ENDED') return reject('WORLD_CLOSED', '종료된 월드입니다.');
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${event.userId} FOR SHARE`;
  const user = await tx.user.findUnique({ where: { id: event.userId } });
  if (!user || user.status !== 'ACTIVE') return reject('ACTOR_INACTIVE', '활성 계정이 아닙니다.');
  if (event.generalId === null) return reject('NO_GENERAL', '장수가 없습니다.');
  await tx.$queryRaw`SELECT id FROM "General" WHERE "worldId" = ${world.id} AND id = ${event.generalId} FOR UPDATE`;
  const general = await tx.general.findUnique({ where: { worldId_id: { worldId: world.id, id: event.generalId } } });
  if (!general || general.userId !== event.userId) return reject('NO_GENERAL', '내 장수가 아닙니다.');
  const parsed = (event.kind === 'general.setPolicy' ? setPolicyPayloadSchema : activityPayloadSchema).safeParse(
    event.payload,
  );
  if (!parsed.success) return reject('BAD_POLICY', '활동, 기본 방침 입력이 올바르지 않습니다.');
  const policy = event.kind === 'general.setPolicy' ? setPolicyPayloadSchema.parse(event.payload).policy : null;
  await tx.general.update({
    where: { worldId_id: { worldId: world.id, id: general.id } },
    data: {
      ...(policy ? { defaultPolicy: policy } : {}),
      lastActiveTick: Math.max(general.lastActiveTick ?? 0, tick),
      lastActiveAt: event.createdAt,
    },
  });
  return { status: 'APPLIED', result: { ...(policy ? { policy } : {}), activeTick: tick } };
};

const processPersonnelInput: QueuedInputHandler = async (tx, world, event, { tick, sequence, emit }) => {
  const before = await loadReplayState(tx, world.id);
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${event.userId} FOR SHARE`;
  const user = await tx.user.findUnique({ where: { id: event.userId } });
  if (event.generalId === null) throw new Error('인사 입력의 장수가 없습니다.');
  await tx.$queryRaw`SELECT id FROM "General" WHERE "worldId" = ${world.id} AND id = ${event.generalId} FOR UPDATE`;
  const kind = event.kind;
  if (
    kind !== 'personnel.appoint' &&
    kind !== 'personnel.dismiss' &&
    kind !== 'personnel.expel' &&
    kind !== 'offer.respond' &&
    kind !== 'personnel.volunteer'
  )
    throw new Error('인사 입력 종류를 확인하세요.');
  const outcome = applyPersonnelInputStep(
    before.state,
    before.offices!,
    {
      kind,
      generalId: event.generalId,
      userId: event.userId,
      idempotencyKey: event.idempotencyKey,
      payload: event.payload,
    },
    { tick, worldStatus: world.status, userActive: user?.status === 'ACTIVE' },
  );
  if (outcome.status === 'REJECTED') return outcome;
  if (kind === 'personnel.expel' && 'generalId' in outcome.result) {
    // 외교권은 월드 상태에 없다. 접수한 뒤 적용하기 전에 외교권을 받았을 수 있어 지금 다시 본다.
    const { generalId } = outcome.result;
    const nationId = before.state.generals[generalId]!.nationId!;
    if (await tx.diplomaticDelegate.count({ where: { worldId: world.id, nationId, generalId, role: 'AMBASSADOR' } }))
      return { status: 'REJECTED', result: { tick, code: 'BAD_STATE', message: '외교권자는 추방할 수 없습니다.' } };
  }
  const anchors = updateResidenceAnchors({
    before: before.state,
    after: outcome.packet.state,
    anchors: before.residenceAnchors!,
    tick,
    createdHumanId: null,
  });
  await persistEffects(
    tx,
    world.id,
    outcome.packet.state,
    [{ kind: 'world', state: outcome.packet.state }],
    {
      tick,
      sequence,
    },
    before.state,
  );
  await persistPersonnelPacket(tx, world.id, before, outcome.packet, anchors, { tick, sequence });
  if (kind === 'personnel.expel' && 'generalId' in outcome.result) {
    const target = before.state.generals[outcome.result.generalId]!;
    const body = target.userId === null ? expelledLine(world.seed, tick, target.id) : null;
    if (body) {
      const nation = before.state.nations[target.nationId!]!;
      const { year, month } = toGameDate(world.startYear, tick);
      await tx.message.create({
        data: {
          worldId: world.id,
          scope: 'WORLD',
          fromParty: {
            generalId: target.id,
            name: target.name,
            nation: { id: nation.id, name: nation.name, color: nation.color },
          },
          body,
          sentAt: await databaseNow(tx),
          year,
          month,
        },
      });
      emit?.({ kind: 'message.new', scope: 'WORLD', target: 'world' });
    }
  }
  return { status: 'APPLIED', result: outcome.result as unknown as Prisma.InputJsonValue };
};

export const builtInEngineFeatures: readonly EngineFeature[] = [
  { key: 'city-upgrade-v1' },
  {
    key: CONTEST_FEATURE,
    queuedInputs: Object.fromEntries(CONTEST_INPUT_KINDS.map((kind) => [kind, processContestInput])),
    persistMonthly: (tx, worldId, _before, _next, effects, at) => persistContestEffects(tx, worldId, effects, at),
  },
  {
    key: WORLD_EVENTS_FEATURE,
    queuedInputs: {
      [INVASION_KIND]: processInvasion,
      ...Object.fromEntries(Object.values(AFFAIR_KINDS).map((kind) => [kind, processAffair])),
    },
  },
  { key: 'construction-v1' },
  { key: 'capturable-field-v1' },
  { key: 'march-supply-v1' },
  { key: 'office-effects' },
  { key: 'staff-offices-v1' },
  { key: CITY_OFFICE_VOLUNTEER_FEATURE, queuedInputs: { 'personnel.volunteer': processPersonnelInput } },
  { key: 'nation-strategy-v1' },
  { key: 'turn-commands-v1', queuedInputs: { [NATION_DELEGATION_KIND]: processNationDelegation } },
  { key: 'prepared-turns-v1' },
  { key: 'nation-research-v1' },
  { key: 'court-rank-v1' },
  {
    key: INACTIVE_REMOVAL_FEATURE,
    async persistMonthly(tx, worldId, before, next, effects, { tick, sequence }) {
      const ids = z.array(z.number().int().positive()).parse(effects);
      if (!ids.length) return;
      await refundRemovedGeneralSpecialties(new PgHeritageRepository(tx), worldId, before.state, next.state, ids);
      await tx.general.updateMany({
        where: { worldId, id: { in: ids } },
        data: { lastActiveTick: null, lastActiveAt: null },
      });
      const last = await tx.generalLog.findFirst({
        where: { worldId, sequence },
        orderBy: { ordinal: 'desc' },
        select: { ordinal: true },
      });
      await tx.generalLog.createMany({
        data: ids.map((generalId, index) => ({
          worldId,
          generalId,
          tick,
          sequence,
          ordinal: (last?.ordinal ?? -1) + index + 1,
          commandKey: 'general.inactive-removal',
          kind: 'success',
          text: '오래 접속하지 않아 장수가 월드를 떠났습니다.',
        })),
      });
    },
  },
  { key: NATION_RESTRICTIONS_FEATURE, queuedInputs: { [NATION_RESTRICTIONS_KIND]: processNationRestrictions } },
  { key: NPC_NATION_POLICY_FEATURE, queuedInputs: { [NPC_NATION_POLICY_KIND]: processNpcNationPolicy } },
  { key: NATION_FINANCE_FEATURE, queuedInputs: { [NATION_FINANCE_KIND]: processFinanceRates } },
  { key: DEFENSE_STANCE_FEATURE, queuedInputs: { [DEFENSE_STANCE_KIND]: processDefenseStance } },
  {
    key: HERITAGE_SPECIALTY_FEATURE,
    queuedInputs: {
      [HERITAGE_SPECIALTY_KIND]: processHeritagePurchase,
      [HERITAGE_TURN_TIME_KIND]: processHeritagePurchase,
      [HERITAGE_STAT_RESET_KIND]: processHeritagePurchase,
    },
  },
  { key: HERITAGE_BENEFITS_FEATURE, queuedInputs: { [HERITAGE_BENEFIT_KIND]: processHeritagePurchase } },
  { key: TROOP_FEATURE, queuedInputs: { [TROOP_ACTION_KIND]: processTroopInput } },
  { key: GENERAL_PROFICIENCY_FEATURE },
  { key: RELATIONS_FEATURE },
  { key: 'city-scale-v1' },
  {
    key: 'stratagem-cards-v1',
    queuedInputs: { 'stratagem-cards.act': processStratagemCardsInput },
    // 다른 후처리의 엄격한 적재 전에 소유를 맞춘다. 원생성 월 시각으로 멱등 정리한다.
    afterQueuedInput: (tx, world) => reconcileQueuedStratagemCards(tx, world.id),
  },
  {
    key: 'logistics-v1',
    queuedInputs: { 'logistics.order': processLogisticsInput },
    async persistMonthly(tx, worldId, _before, _next, effects, context) {
      const rows = z.strictObject({ movements: z.array(logisticsMovementSchema) }).parse(effects).movements;
      await appendLogisticsMovements(tx, worldId, rows, context);
    },
  },
  { key: 'campaign-assignment-v2' },
  {
    key: 'campaign-v1',
    queuedInputs: {
      'campaign.relationship': processCampaignQueuedInput,
      'campaign.unit': processCampaignQueuedInput,
      'campaign.order': processCampaignQueuedInput,
      'battle.plan': processTacticalInput,
      'battle.council': processTacticalInput,
      'battle.turn': processTacticalInput,
    },
    afterQueuedInput: (tx, world, before, input) =>
      [
        ...CONTEST_INPUT_KINDS,
        ...Object.values(AFFAIR_KINDS),
        INVASION_KIND,
        EVENTS_STEP_KIND,
        'city.resources',
        'logistics.order',
        'governance.act',
        'lineage.act',
        'stratagem-cards.act',
        // 추방은 거점을 옮기지 않고, 처리기가 휘하와 전략 원장까지 이미 저장했다.
        'personnel.expel',
      ].includes(input.kind)
        ? Promise.resolve()
        : persistForeignCampaignInput(tx, world, before, input),
  },
  {
    key: 'governance-v1',
    queuedInputs: { 'governance.act': processGovernanceInput },
    afterQueuedInput: (tx, world, _before, input, loadedState) =>
      reconcileGovernanceOrder(
        new PgGovernanceRepository(tx),
        world.id,
        { tick: input.tick!, sequence: input.sequence },
        loadedState,
      ),
    async persistMonthly(tx, worldId, _before, _next, effects, context) {
      const rows = z.object({ movements: z.array(governanceMovementSchema) }).parse(effects).movements;
      await appendGovernanceMovements(tx, worldId, rows, context);
    },
  },
  { key: 'city-resources-v1', queuedInputs: { 'city.resources': processCityResourceInput } },
  { key: 'five-stats' },
  { key: 'battle-affinity-v2' },
  { key: 'border-return-v1' },
  { key: 'intel-v1' },
  { key: 'equipment-v1' },
  { key: 'operational-map' },
  { key: 'stratagem-basic' },
  { key: 'policy', queuedInputs: { 'general.setPolicy': processPolicyInput, 'general.active': processPolicyInput } },
  {
    key: 'heritage-v1',
  },
  {
    key: 'lineage-v1',
    queuedInputs: { 'lineage.act': processLineageInput },
    afterQueuedInput: (tx, world, _before, input, loadedState) =>
      reconcileLineageOrder(
        new PgLineageRepository(tx),
        world.id,
        { tick: input.tick!, sequence: input.sequence },
        loadedState,
      ),
    persistMonthly: (tx, worldId, before, next, effects, context) =>
      persistLineageMonth(tx, worldId, before, next, effects as LineageMonthEffects, context),
  },
  {
    key: 'nation-lifecycle-v1',
    async afterQueuedInput(tx, world, _before, _input, loadedState) {
      // 전술 호출자는 모든 후처리 뒤 DB 재적재에서 같은 검사를 한다.
      if (loadedState) return loadedState;
      await loadWorld(tx, world.id);
    },
    persistMonthly: (tx, worldId, _before, _next, effects, at) =>
      persistNationLifecycleMonth(tx, worldId, effects as NationLifecycleEffects, at),
  },
  {
    key: 'personnel',
    async loadWorld(tx, worldId, state, context) {
      const office = await loadOfficeState(tx, worldId, context?.rows);
      const assignment = await loadAssignmentState(tx, worldId, context?.rows?.assignments);
      if (context) {
        context.offices = office.offices;
        context.assignment = assignment;
      }
      return {
        ...state,
        ...(office.officeTurns ? { officeTurns: office.officeTurns } : {}),
        ...assignment,
      };
    },
    async loadReplayState(tx, worldId, replay) {
      const { offices } = await loadOfficeState(tx, worldId);
      const residenceAnchors = await loadResidenceAnchors(tx, worldId);
      return { ...replay, offices, residenceAnchors };
    },
    queuedInputs: {
      'personnel.appoint': processPersonnelInput,
      'personnel.dismiss': processPersonnelInput,
      'personnel.expel': processPersonnelInput,
      'offer.respond': processPersonnelInput,
      'proposal.record': processProposalRecord,
    },
    afterQueuedInput: persistQueuedPersonnelStep,
    async persistMonthly(tx, worldId, before, next, effects, { tick, sequence }) {
      const result = effects as PersonnelMonthResult;
      await persistPersonnelPacket(tx, worldId, before, result.packet, next.residenceAnchors!, { tick, sequence });
      for (const entry of result.history) await appendNationHistory(tx, worldId, tick, entry.nationId, entry.text);
    },
  },
  {
    key: 'treaty',
    loadWorld: async (tx, worldId, state, context) => ({
      ...state,
      ...(await loadTreaties(tx, worldId, treatyOptions(), context?.treaties)),
    }),
    queuedInputs: {
      'treaty.propose': (tx, world, event, context) =>
        processTreatyQueuedInput(tx, world, event, {
          ...context,
          treatyTradeEnabled: true,
          treatyExpandedEnabled: true,
        }),
      'treaty.respond': (tx, world, event, context) =>
        processTreatyQueuedInput(tx, world, event, {
          ...context,
          treatyTradeEnabled: true,
          treatyExpandedEnabled: true,
        }),
    },
    async persistMonthly(tx, worldId, before, next, effects, context) {
      await persistTreatyClosures(tx, worldId, before.state, next.state, context);
      for (const failure of effects as readonly TreatyAidFailure[])
        await appendNationHistory(tx, worldId, context.tick, failure.nationId, failure.text);
    },
  },
  {
    key: 'treaty-break',
    loadWorld: async (tx, worldId, state, context) => ({
      ...state,
      ...(await loadNationTrust(tx, worldId, context?.rows?.trust)),
    }),
    queuedInputs: {
      'treaty.break': (tx, world, event, context) =>
        processTreatyQueuedInput(tx, world, event, {
          ...context,
          treatyBreakEnabled: true,
          treatyTradeEnabled: true,
          treatyExpandedEnabled: true,
        }),
    },
  },
  { key: 'treaty-trade' },
  { key: EXPANDED_TREATY_FEATURE },
  {
    key: 'reputation-v1',
    async loadReplayState(tx, worldId, replay) {
      return { ...replay, reputation: await loadReputationLedger(tx, worldId, replay.state.startYear) };
    },
    async afterQueuedInput(tx, world, before, input) {
      await appendReputationEvents(tx, world.id, reputationInputEvents({ before: before.state, input }));
    },
    persistMonthly: (tx, worldId, _before, next, effects, { tick }) =>
      persistMonthlyReview(tx, worldId, next, effects, tick),
  },
];
