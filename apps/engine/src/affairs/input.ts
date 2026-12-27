import type { Prisma } from '@opensamguk/db';
import {
  AFFAIR_KINDS,
  affairPayloads,
  decideAffair,
  isAffairKind,
  LEAVE_WAIT_TURNS,
  POSSESSION_KIND,
  unitSetSchema,
} from '@opensamguk/rules';
import type { QueuedInputHandler } from '../features';
import { PgHeritageRepository } from '../heritage/repository';
import { refundRemovedGeneralSpecialties } from '../heritage/service';
import { databaseNow } from '../lease';
import { loadReplayState } from '../monthly';
import { persistExt } from '../extState';
import { persistEffects } from '../persist';
import { persistAffairEffects } from './effects';
import { ownerLabel } from './owner';

// 순환 import 중 등록표가 읽을 수 있도록 함수 선언으로 둔다.
export function processAffair(...args: Parameters<QueuedInputHandler>): ReturnType<QueuedInputHandler> {
  return handleAffair(...args);
}
const handleAffair: QueuedInputHandler = async (tx, world, event, { tick, sequence }) => {
  const { kind } = event;
  if (!isAffairKind(kind)) throw new Error('장수 신상 입력 종류를 확인하세요.');
  const reject = (code: string, message: string) => ({ status: 'REJECTED' as const, result: { code, message } });
  const early: readonly string[] = [
    AFFAIR_KINDS.leave,
    AFFAIR_KINDS.uprise,
    AFFAIR_KINDS.vacation,
    AFFAIR_KINDS.portrait,
  ];
  if (world.status !== 'RUNNING' && !(early.includes(kind) && world.status === 'PREOPEN'))
    return reject('WORLD_CLOSED', '실행 중인 월드가 아닙니다.');
  await tx.$queryRaw`SELECT id FROM "User" WHERE id=${event.userId} FOR SHARE`;
  const user = await tx.user.findUnique({ where: { id: event.userId }, select: { status: true } });
  if (user?.status !== 'ACTIVE') return reject('ACTOR_INACTIVE', '활성 계정이 아닙니다.');
  const now = await databaseNow(tx);
  if (
    await tx.sanction.findFirst({
      where: {
        userId: event.userId,
        liftedAt: null,
        AND: [
          { OR: [{ worldId: null }, { worldId: world.id }] },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        ],
      },
      select: { id: true },
    })
  )
    return reject('ACTOR_SANCTIONED', '이 월드의 이용이 제한됐습니다.');
  if (event.generalId === null) return reject('NO_GENERAL', '장수가 없습니다.');
  await tx.$queryRaw`SELECT id FROM "General" WHERE "worldId"=${world.id} AND id=${event.generalId} FOR UPDATE`;
  const before = await loadReplayState(tx, world.id);
  if (before.state.generals[event.generalId]?.userId !== event.userId)
    return reject('NOT_OWNER', '내가 맡은 장수가 아닙니다.');
  const outcome = decideAffair(before, event.generalId, kind, event.payload, {
    tick,
    unitSet: unitSetSchema.parse(world.unitSet),
  });
  if (!outcome.ok) return reject(outcome.code, outcome.message);

  if (kind === AFFAIR_KINDS.leave) {
    const denied = await leaveDenied(tx, world, event.generalId, now);
    if (denied) return reject('BAD_STATE', denied);
  }
  if (kind === AFFAIR_KINDS.portrait) {
    const { portraitId } = affairPayloads[AFFAIR_KINDS.portrait].parse(event.payload);
    const owned =
      portraitId === null || (await tx.accountPortrait.count({ where: { id: portraitId, userId: event.userId } }));
    if (!owned) return reject('BAD_STATE', '내 계정에 올린 초상이 아닙니다.');
  }
  // 유산 잔액은 월드 밖에 있어 여기서 본다. 돌려받는 사람까지 함께 잠가야 다른 월드와 엇갈려 멈추지 않는다.
  const cost = outcome.effects.heritage.reduce((sum, move) => sum - Math.min(0, move.delta), 0);
  if (cost > 0) {
    const balances = await new PgHeritageRepository(tx).lockAccounts(outcome.effects.heritage.map((row) => row.userId));
    if ((balances.get(event.userId) ?? 0) < cost) return reject('NO_POINTS', '유산 포인트가 충분하지 않습니다.');
  }
  const result = { ...outcome.result } as Record<string, Prisma.InputJsonValue | null>;
  if (kind === AFFAIR_KINDS.vote) {
    const denied = await castVote(tx, world.id, event.generalId, event.userId, event.payload, now);
    if (denied) return reject('BAD_STATE', denied);
  }
  if (kind === AFFAIR_KINDS.checkOwner) {
    const { generalId } = affairPayloads[AFFAIR_KINDS.checkOwner].parse(event.payload);
    const owner = await tx.user.findUniqueOrThrow({
      where: { id: before.state.generals[generalId]!.userId! },
      select: { id: true, nickname: true },
    });
    result.ownerName = ownerLabel(owner);
    outcome.effects.logs.push({
      generalId: event.generalId,
      text: `${before.state.generals[generalId]!.name}의 주인은 ${ownerLabel(owner)}입니다.`,
    });
  }
  const next = outcome.replay.state;
  await persistEffects(tx, world.id, next, [{ kind: 'world', state: next }], { tick, sequence }, before.state);
  await persistExt(tx, world.id, before.state.ext, next.ext);
  if (kind === AFFAIR_KINDS.leave) {
    await refundRemovedGeneralSpecialties(new PgHeritageRepository(tx), world.id, before.state, next, [
      event.generalId,
    ]);
    await tx.general.update({
      where: { worldId_id: { worldId: world.id, id: event.generalId } },
      data: { lastActiveTick: null, lastActiveAt: null },
    });
  }
  await persistAffairEffects(tx, world.id, outcome.effects, { tick, sequence }, kind);
  return { status: 'APPLIED', result: result as Prisma.InputJsonObject };
};

/** 원작처럼 만든 뒤 두 턴의 실제 시간이 지나야 한다. NPC에서 맡은 장수는 지우지 못한다. */
async function leaveDenied(
  tx: Prisma.TransactionClient,
  world: { id: string; turnTermMinutes: number },
  generalId: number,
  now: Date,
): Promise<string | null> {
  const made = await tx.inputEvent.findFirst({
    where: { worldId: world.id, generalId, status: 'APPLIED', kind: { in: ['general.create', POSSESSION_KIND] } },
    orderBy: { id: 'desc' },
    select: { kind: true, createdAt: true },
  });
  if (made?.kind !== 'general.create') return '직접 만든 장수만 지울 수 있습니다.';
  const from = made.createdAt.getTime() + world.turnTermMinutes * 60_000 * LEAVE_WAIT_TURNS;
  return now.getTime() < from ? `만든 뒤 ${LEAVE_WAIT_TURNS}턴이 지나야 지울 수 있습니다.` : null;
}

/** 표를 저장한다. 장수마다 한 표는 표의 유일 제약으로도 지킨다. */
async function castVote(
  tx: Prisma.TransactionClient,
  worldId: string,
  generalId: number,
  userId: string,
  payload: unknown,
  now: Date,
): Promise<string | null> {
  const { surveyId, revision, choices } = affairPayloads[AFFAIR_KINDS.vote].parse(payload);
  await tx.$queryRaw`SELECT id FROM "Survey" WHERE id=${surveyId} FOR SHARE`;
  const survey = await tx.survey.findUnique({ where: { id: surveyId } });
  if (!survey || survey.worldId !== worldId) return '설문이 없습니다.';
  if (survey.closedAt || (survey.endsAt && survey.endsAt <= now)) return '설문이 끝났습니다.';
  if (survey.revision !== revision) return '그사이 설문 내용이 바뀌었습니다. 다시 읽고 골라 주세요.';
  const options = survey.options as string[];
  if (choices.some((choice) => choice >= options.length)) return '없는 항목입니다.';
  if (survey.multiple > 0 && choices.length > survey.multiple) return `${survey.multiple}개까지 고를 수 있습니다.`;
  const saved = await tx.surveyBallot.createMany({
    data: [{ surveyId, generalId, userId, choices, rewarded: true, createdAt: now }],
    skipDuplicates: true,
  });
  return saved.count === 1 ? null : '이미 투표했습니다.';
}
