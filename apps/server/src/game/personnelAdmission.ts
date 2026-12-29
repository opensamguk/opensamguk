import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '@opensamguk/db';
import {
  canManagePersonnel,
  canUseNationTurns,
  courtAbilityRequirement,
  courtOfficeTitle,
  isAppointableOfficerLevel,
  isLocalOffice,
  hasCitySecretary,
  localOfficeAbility,
  officeEffectsSchema,
  PERSONNEL_INPUTS,
  PERSONNEL_QUEUED_KINDS,
  type PersonnelInputKind,
} from '@opensamguk/rules';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { requireGeneral, requireWorld } from './queries';
import type { PersonnelReady } from './personnelRequests';

export type PersonnelIdentity = { userId: string; sessionId: string; at: Date };
const kinds = PERSONNEL_QUEUED_KINDS;

export async function requirePersonnelSession(tx: Prisma.TransactionClient, input: PersonnelIdentity) {
  if (!input.sessionId || !input.userId || !Number.isFinite(input.at.getTime()))
    throw new TRPCError({ code: 'UNAUTHORIZED', message: '로그인이 필요합니다.' });
  const session = await tx.session.findFirst({
    where: { id: input.sessionId, userId: input.userId, expiresAt: { gt: input.at }, user: { status: 'ACTIVE' } },
    select: { id: true },
  });
  if (!session) throw new TRPCError({ code: 'UNAUTHORIZED', message: '로그인이 필요합니다.' });
}

export function requirePersonnelWorld(world: {
  id: string;
  replayFormat: number;

  officeEffects?: unknown;
}): PersonnelReady {
  if (world.replayFormat !== 3)
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '이 월드에서는 인사 기능을 쓸 수 없습니다.' });
  const officeEffects = officeEffectsSchema.safeParse(world.officeEffects).data;
  return {
    worldId: world.id,
    personnel: 'ready',
    ...(officeEffects ? { localOfficeMinimum: officeEffects.minimumAbility } : {}),
  };
}

function conflict(message = '이미 다른 내용으로 보낸 요청입니다.'): never {
  throw new TRPCError({ code: 'CONFLICT', message });
}

// 접수와 동반 활동만 쓴다. 실제 인사 결과는 엔진이 같은 큐에서 판정한다.
export async function submitPersonnelRequest(
  tx: Prisma.TransactionClient,
  input: PersonnelIdentity & { worldId: string; requestId: string; kind: PersonnelInputKind; payload: unknown },
): Promise<{ created: boolean }> {
  await requirePersonnelSession(tx, input);
  const world = await requireWorld(tx, input.worldId, true);
  requirePersonnelWorld(world);
  const request = z.uuid().safeParse(input.requestId);
  const kind = z.enum(kinds).safeParse(input.kind);
  if (!request.success || !kind.success)
    throw new TRPCError({ code: 'BAD_REQUEST', message: '인사 요청이 맞지 않습니다.' });
  const parsed = PERSONNEL_INPUTS[kind.data].payloadSchema.safeParse(input.payload);
  if (!parsed.success) throw new TRPCError({ code: 'BAD_REQUEST', message: '인사에서 고른 값을 다시 봐 주세요.' });
  const payload = parsed.data;
  const idempotencyKey = `personnel:${request.data}`;
  const previous = await tx.inputEvent.findUnique({
    where: { worldId_userId_idempotencyKey: { worldId: world.id, userId: input.userId, idempotencyKey } },
  });
  if (previous) {
    if (previous.kind !== kind.data || !isDeepStrictEqual(previous.payload, payload)) conflict();
    return { created: false };
  }
  if (world.status !== 'RUNNING')
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '실행 중인 월드가 아닙니다.' });
  const actor = await requireGeneral(tx, world.id, input.userId, true);
  if (kind.data === 'personnel.volunteer') {
    if (actor.nationId === null || actor.removedAt !== null)
      throw new TRPCError({ code: 'FORBIDDEN', message: '지금은 도시 관직에 자원할 수 없습니다.' });
  } else if (kind.data === 'offer.respond') {
    if (!('offerId' in payload)) throw new Error('발령 응답 입력이 다릅니다.');
    const offer = await tx.assignmentOffer.findUnique({
      where: { worldId_id: { worldId: world.id, id: payload.offerId } },
    });
    if (!offer || offer.targetGeneralId !== actor.id)
      throw new TRPCError({ code: 'NOT_FOUND', message: '발령 제안이 없습니다.' });
    if (offer.status !== 'PENDING') conflict('이미 처리한 발령 제안입니다.');
  } else if (kind.data === 'personnel.expel') {
    if (actor.nationId === null || !canUseNationTurns(actor.officerLevel))
      throw new TRPCError({ code: 'FORBIDDEN', message: '군주와 수뇌만 추방할 수 있습니다.' });
    if (!('generalId' in payload)) throw new Error('추방 입력이 다릅니다.');
    const target = await tx.general.findUnique({
      where: { worldId_id: { worldId: world.id, id: payload.generalId } },
      include: { diplomaticDelegate: { select: { nationId: true, role: true } } },
    });
    if (!target || target.removedAt !== null || target.nationId !== actor.nationId || target.id === actor.id)
      throw new TRPCError({ code: 'BAD_REQUEST', message: '자기 국가의 다른 장수만 추방할 수 있습니다.' });
    if (canUseNationTurns(target.officerLevel))
      throw new TRPCError({ code: 'BAD_REQUEST', message: '군주와 수뇌는 추방할 수 없습니다. 먼저 해임하세요.' });
    const delegate = target.diplomaticDelegate;
    if (delegate?.nationId === actor.nationId && delegate.role === 'AMBASSADOR')
      throw new TRPCError({ code: 'BAD_REQUEST', message: '외교권자는 추방할 수 없습니다.' });
  } else {
    if (actor.nationId === null || !canManagePersonnel(actor.officerLevel))
      throw new TRPCError({ code: 'FORBIDDEN', message: '임명과 해임은 군주만 할 수 있습니다.' });
    if (!('generalId' in payload)) throw new Error('임명·해임 입력이 다릅니다.');
    const target = await tx.general.findUnique({ where: { worldId_id: { worldId: world.id, id: payload.generalId } } });
    if (!target || target.nationId !== actor.nationId || canManagePersonnel(target.officerLevel))
      throw new TRPCError({ code: 'BAD_REQUEST', message: '군주를 뺀 자기 국가 장수만 고를 수 있습니다.' });
    if (kind.data === 'personnel.appoint') {
      const appointment = PERSONNEL_INPUTS['personnel.appoint'].payloadSchema.parse(payload);
      if (isLocalOffice(appointment.officerLevel)) {
        if (appointment.cityKey === undefined)
          throw new TRPCError({ code: 'BAD_REQUEST', message: '직책과 담당 도시가 맞지 않습니다. 다시 골라 주세요.' });
        const officeEffects = officeEffectsSchema.parse(world.officeEffects);
        if (appointment.officerLevel === 2 && !hasCitySecretary(officeEffects))
          throw new TRPCError({ code: 'BAD_REQUEST', message: '이 월드에서 임명할 수 없는 도시 관직입니다.' });
        const city = await tx.city.findUnique({
          where: { worldId_cityKey: { worldId: world.id, cityKey: appointment.cityKey } },
        });
        if (!city || city.nationId !== actor.nationId || city.kind === 'PASS' || city.kind === 'FIELD')
          throw new TRPCError({ code: 'BAD_REQUEST', message: '자기 국가의 도시만 담당할 수 있습니다.' });
        if (
          target.removedAt !== null ||
          !localOfficeAbility(target, appointment.officerLevel, officeEffects.minimumAbility)
        )
          throw new TRPCError({ code: 'BAD_REQUEST', message: '임명 자격을 갖춘 일반 장수만 맡을 수 있습니다.' });
        if (appointment.expectedHolderId !== undefined) {
          const holder = await tx.general.findFirst({
            where: { worldId: world.id, officerCityKey: appointment.cityKey, officerLevel: appointment.officerLevel },
            select: { id: true },
          });
          if (appointment.expectedHolderId !== (holder?.id ?? null))
            conflict('그사이 담당 장수가 바뀌었습니다. 다시 봐 주세요.');
        }
      } else {
        if (
          !isAppointableOfficerLevel(appointment.officerLevel) ||
          appointment.cityKey !== undefined ||
          appointment.expectedHolderId !== undefined
        )
          throw new TRPCError({ code: 'BAD_REQUEST', message: '임명할 수 없는 직책입니다.' });
        {
          const nation = await tx.nation.findUniqueOrThrow({
            where: { worldId_id: { worldId: world.id, id: actor.nationId! } },
            select: { level: true },
          });
          if (courtOfficeTitle(nation.level, appointment.officerLevel) === null)
            throw new TRPCError({ code: 'BAD_REQUEST', message: '지금 작위로는 아직 열리지 않은 직책입니다.' });
        }
        {
          const required = courtAbilityRequirement(appointment.officerLevel);
          if (target.removedAt !== null || (required && target[required.stat] < required.minimum))
            throw new TRPCError({ code: 'BAD_REQUEST', message: '임명 자격을 갖춘 장수만 맡을 수 있습니다.' });
        }
        const occupied = await tx.general.findFirst({
          where: { worldId: world.id, nationId: actor.nationId, officerLevel: appointment.officerLevel },
          select: { id: true },
        });
        if (occupied) conflict('먼저 해임하세요.');
      }
    } else if (
      !isAppointableOfficerLevel(target.officerLevel) &&
      !(isLocalOffice(target.officerLevel) && target.officerCityKey !== null)
    )
      throw new TRPCError({ code: 'BAD_REQUEST', message: '해임할 직책이 없습니다.' });
  }
  const pending = await tx.inputEvent.findMany({
    where: {
      worldId: world.id,
      status: 'PENDING',
      kind: { in: [...kinds] },
      OR: [
        { generalId: actor.id },
        ...(kind.data === 'offer.respond' && 'offerId' in payload
          ? [{ kind: 'offer.respond', payload: { path: ['offerId'], equals: payload.offerId } }]
          : []),
      ],
    },
    select: { id: true },
  });
  if (pending.length) conflict('요청이 아직 진행 중입니다.');
  await tx.inputEvent.create({
    data: {
      worldId: world.id,
      userId: input.userId,
      generalId: actor.id,
      kind: kind.data,
      idempotencyKey,
      payload: payload as Prisma.InputJsonValue,
      status: 'PENDING',
      sequence: null,
    },
  });
  {
    // 대기 활동만 합친다. 기존 행은 보존하고 다른 저장 오류는 접수와 함께 롤백한다.
    const activityKey = `general.active:personnel:${request.data}`;
    await tx.$executeRaw`INSERT INTO "InputEvent" ("worldId","userId","generalId",kind,"idempotencyKey",payload,status)
      VALUES (${world.id},${input.userId},${actor.id},'general.active',${activityKey},'{}'::jsonb,'PENDING')
      ON CONFLICT ("worldId","generalId") WHERE status='PENDING' AND kind='general.active' DO NOTHING`;
  }
  return { created: true };
}
