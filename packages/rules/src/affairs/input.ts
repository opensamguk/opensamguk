// 규칙, 거절 순서, 글의 출처: core2026 81e101ff(MIT, resources/NOTICE.md)의
// app/game-engine/src/turn/{worldCommandHandler,inheritanceActionService,prestartDeletion,selectPoolService}.ts.
import { koreanParticle, PLAYER_PORTRAIT_MIN_ID, rngFor } from '@opensamguk/shared';
import { z } from 'zod';
import { removeAdminGeneral } from '../admin/remove';
import { releaseExcess } from '../basicCommands/general';
import { heldUniques, uniqueItems } from '../auction/uniqueSale';
import { followCampaignCommanders } from '../campaign/movement';
import { TICKS_PER_MONTH } from '../clock/constants';
import { returnBorder } from '../commands/ext/return_border/return_border';
import { developmentCost } from '../commands/developmentCost';
import { applyEffects } from '../commands/effects';
import type { CommandDef } from '../commands/types';
import { objectOf, subject } from '../contest/text';
import { allEquipmentTools } from '../equipment/config';
import { generalPersonalitySchema } from '../general/personality';
import { lineageAlive } from '../lineage/eligibility';
import { cloneWorld } from '../model/clone';
import type { WorldState, WorldView } from '../model/world';
import { uprising } from '../nationLifecycle/founding';
import { reconcileNationLifecycle } from '../nationLifecycle/operations';
import { battleBusy } from '../tactical/world';
import { POSSESSION_KIND } from '../entry/possess';
import type { ReplayState } from '../replay';
import type { UnitSetResource } from '../world/resources';
import { candidateChoiceSchema } from './candidateChoice';
import { candidateTraits, chosenCandidate, startRepickWait } from './candidates';
import { affairEffects, editEvents, nationTitle, type AffairEffects } from './effects';
import { announceUnique, drawUnique, equipUnique, refundFormerOwner, UNIQUE_LOTTERY } from './lottery';

export const AFFAIR_KINDS = {
  dropItem: 'affair.dropItem',
  buyUnique: 'affair.buyUnique',
  checkOwner: 'affair.checkOwner',
  vacation: 'affair.vacation',
  retreat: 'affair.retreat',
  leave: 'affair.leave',
  uprise: 'affair.uprise',
  repick: 'affair.repick',
  vote: 'affair.vote',
  portrait: 'affair.portrait',
} as const;
export type AffairName = keyof typeof AFFAIR_KINDS;
export type AffairKind = (typeof AFFAIR_KINDS)[AffairName];
export const isAffairKind = (kind: string): kind is AffairKind =>
  (Object.values(AFFAIR_KINDS) as string[]).includes(kind);

const id = z.number().int().min(1).max(2_147_483_647);
export const EQUIPMENT_SLOTS = ['horse', 'weapon', 'book', 'tool'] as const;
export const SURVEY_OPTION_LIMIT = 30;
export const affairPayloads = {
  [AFFAIR_KINDS.dropItem]: z.strictObject({
    slot: z.enum(EQUIPMENT_SLOTS),
    /** 화면에서 확인한 물건이다. 그사이 바뀌었으면 버리지 않는다. */
    itemKey: z.string().min(1).max(64),
  }),
  [AFFAIR_KINDS.buyUnique]: z.strictObject({}),
  [AFFAIR_KINDS.checkOwner]: z.strictObject({ generalId: id }),
  [AFFAIR_KINDS.vacation]: z.strictObject({}),
  [AFFAIR_KINDS.retreat]: z.strictObject({}),
  [AFFAIR_KINDS.leave]: z.strictObject({}),
  [AFFAIR_KINDS.uprise]: z.strictObject({}),
  [AFFAIR_KINDS.repick]: candidateChoiceSchema.extend({ personality: generalPersonalitySchema }),
  [AFFAIR_KINDS.vote]: z.strictObject({
    surveyId: id,
    /** 투표할 때 본 설문의 판이다. 엔진이 표를 적을 때 대조한다. */
    revision: id,
    choices: z
      .array(
        z
          .number()
          .int()
          .min(0)
          .max(SURVEY_OPTION_LIMIT - 1),
      )
      .min(1)
      .max(SURVEY_OPTION_LIMIT)
      .refine((rows) => rows.every((row, index) => index === 0 || rows[index - 1]! < row)),
  }),
  /** 내 계정의 초상을 쓴다. null이면 기본 얼굴로 되돌린다. */
  [AFFAIR_KINDS.portrait]: z.strictObject({ portraitId: id.min(PLAYER_PORTRAIT_MIN_ID).nullable() }),
} as const satisfies Record<AffairKind, z.ZodType>;

export const OWNER_CHECK_POINTS = 1000;
/** 장수는 만든 뒤 이만큼의 턴이 지나야 지울 수 있다. */
export const LEAVE_WAIT_TURNS = 2;
/** 월드를 시작하고 이만큼의 달이 지나기 전까지만 장수를 지운다. */
export const LEAVE_MONTHS = 12;
/** 장수를 어떻게 얻었는지 알려 주는 입력이다. 가장 나중에 적용된 것을 본다. */
export const LEAVE_ORIGIN_KINDS = ['general.create', POSSESSION_KIND] as const;

export type AffairOutcome =
  | { ok: true; replay: ReplayState; result: Record<string, unknown>; effects: AffairEffects }
  | { ok: false; code: string; message: string };
const deny = (message: string, code = 'BAD_STATE'): AffairOutcome => ({ ok: false, code, message });

/** 아직 첫 달이 지나지 않은 월드다. 원작처럼 이때까지만 바로 거병한다. */
export const beforeStart = (monthlyTick: number): boolean => monthlyTick === 0;

/** 지금 이 장수를 지울 수 없는 까닭이다. 규칙 판정과 서버의 사전 확인이 함께 쓴다. */
export function leaveDenied(monthlyTick: number, nationId: number | null): string | null {
  if (monthlyTick >= LEAVE_MONTHS * TICKS_PER_MONTH)
    return `월드를 시작한 뒤 ${LEAVE_MONTHS}달 안에만 장수를 지울 수 있습니다.`;
  return nationId === null ? null : '재야 장수만 지울 수 있습니다.';
}
/**
 * 만든 뒤 두 턴이 지나야 한다. NPC에서 맡은 장수는 지우지 못한다.
 * made는 LEAVE_ORIGIN_KINDS 가운데 마지막으로 적용된 입력이다. 재생 자료에는 없어 엔진과 서버가 찾아 넘긴다.
 */
export function leaveOriginDenied(made: { kind: string; tick: number | null } | null, tick: number): string | null {
  if (made?.kind !== 'general.create') return '직접 만든 장수만 지울 수 있습니다.';
  return tick < (made.tick ?? 0) + LEAVE_WAIT_TURNS * TICKS_PER_MONTH
    ? `만든 뒤 ${LEAVE_WAIT_TURNS}턴이 지나야 지울 수 있습니다.`
    : null;
}

export interface AffairContext {
  tick: number;
  unitSet?: UnitSetResource | undefined;
}

type Slot = (typeof EQUIPMENT_SLOTS)[number];
/** 부위에 든 물건이다. unique면 세상에 하나뿐인 명품이다. */
export function heldItem(
  world: WorldView,
  generalId: number,
  slot: Slot,
): { key: string; name: string; unique: boolean } | null {
  const slots = world.equipment?.generals[generalId];
  const key = slot === 'tool' ? slots?.tool?.key : slots?.[slot];
  if (!key) return null;
  const unique = heldUniques(world, generalId)[slot] === key;
  const name =
    uniqueItems(world).find((item) => item.key === key)?.name ??
    (slot === 'tool'
      ? allEquipmentTools[key as keyof typeof allEquipmentTools].name
      : world.equipment!.config.items.find((item) => item.key === key)!.name);
  return { key, name, unique };
}

/** 장수 신상에 관한 입력 하나를 판정한다. 서버의 사전 확인, 엔진, 재생이 같은 함수를 쓴다. */
export function decideAffair(
  replay: ReplayState,
  generalId: number | null,
  kind: string,
  payload: unknown,
  { tick, unitSet }: AffairContext,
): AffairOutcome {
  const world = replay.state;
  if (!isAffairKind(kind)) return deny('알 수 없는 요청입니다.', 'BAD_INPUT');
  if (!world.events) return deny('이 월드에서는 쓸 수 없습니다.', 'DISABLED');
  const parsed = affairPayloads[kind].safeParse(payload);
  if (!parsed.success) return deny('입력한 값을 다시 봐 주세요.', 'BAD_INPUT');
  const general = generalId === null ? undefined : world.generals[generalId];
  if (!general?.userId || !lineageAlive(world, general.id)) return deny('장수가 없습니다.', 'NO_GENERAL');
  const { userId } = general;
  const effects = affairEffects();
  const state = cloneWorld(world);
  const actor = state.generals[general.id]!;
  const log = (text: string) => effects.logs.push({ generalId: general.id, text });
  const done = (result: Record<string, unknown> = {}, next = state): AffairOutcome => ({
    ok: true,
    replay: { ...replay, state: next },
    result: { tick, ...result },
    effects,
  });

  // 예턴 명령을 턴 없이 지금 실행한다.
  const commandNow = (command: CommandDef, scope: string): WorldState | AffairOutcome => {
    const actor = { generalId: general.id, tick, target: 'general' as const, ...(unitSet ? { unitSet } : {}) };
    const failure = command.check(world, actor, {});
    if (failure) return deny(failure.message, failure.code);
    const outcome = command.execute(world, actor, {}, rngFor(world.events!.seed, scope, tick, general.id));
    for (const line of outcome.logs) log(line.text);
    const next = applyEffects(world, outcome.effects);
    // 예턴으로 움직일 때와 같이 함께 있던 NPC 부장이 따라간다.
    return next.campaign ? followCampaignCommanders(world, next) : next;
  };

  switch (kind) {
    case AFFAIR_KINDS.dropItem: {
      const { slot, itemKey } = parsed.data as { slot: Slot; itemKey: string };
      const item = heldItem(world, general.id, slot);
      if (!item) return deny('그 자리에 가진 물건이 없습니다.');
      if (item.key !== itemKey) return deny('그사이 물건이 바뀌었습니다. 다시 확인해 주세요.', 'CONFLICT');
      if (slot === 'tool' && battleBusy(world, { generalIds: [general.id] }))
        return deny('전투가 끝난 뒤에 도구를 버릴 수 있습니다.', 'BATTLE_BUSY');
      const { [slot]: _dropped, ...rest } = state.equipment!.generals[general.id]!;
      void _dropped;
      const generals = { ...state.equipment!.generals };
      if (Object.keys(rest).length) generals[general.id] = rest;
      else delete generals[general.id];
      state.equipment = { ...state.equipment!, generals };
      log(`${objectOf(item.name)} 버렸습니다.`);
      if (item.unique)
        effects.news.push(
          `【망실】${nationTitle(world, general.nationId)}의 ${subject(general.name)} ${objectOf(item.name)} 잃었습니다!`,
        );
      return done({ item: item.key });
    }
    case AFFAIR_KINDS.buyUnique: {
      if (!uniqueItems(world).length) return deny('이 월드에는 유니크가 없습니다.');
      if (world.events.invasion && world.events.invasion.won !== null)
        return deny('이민족과의 싸움이 끝나 더 살 수 없습니다.');
      refundFormerOwner(state, general.id, effects);
      if (state.events!.uniqueOrders.some((row) => row.generalId === general.id))
        return deny('이미 구입했습니다. 명령을 실행하면 받습니다.');
      const events = editEvents(state);
      events.uniqueOrders = [...events.uniqueOrders, { generalId: general.id, userId }].sort(
        (a, b) => a.generalId - b.generalId,
      );
      effects.heritage.push({
        userId,
        kind: 'UNIQUE_BUY',
        delta: -UNIQUE_LOTTERY.buyPoints,
        key: 'unique-buy',
        text: '무작위 유니크 구입',
      });
      log('무작위 유니크를 구입했습니다. 명령을 실행한 뒤 받습니다.');
      return done();
    }
    case AFFAIR_KINDS.checkOwner: {
      const { generalId: targetId } = parsed.data as { generalId: number };
      if (targetId === general.id) return deny('자신의 정보는 확인할 수 없습니다.');
      const target = world.generals[targetId];
      if (!target || !lineageAlive(world, targetId)) return deny('그 장수가 없습니다.');
      if (target.userId === null) return deny('그 장수는 NPC입니다.');
      effects.heritage.push({
        userId,
        kind: 'OWNER_CHECK',
        delta: -OWNER_CHECK_POINTS,
        key: 'owner-check',
        text: `${target.name}의 주인 확인`,
      });
      effects.logs.push({ generalId: targetId, text: '누군가가 이 장수의 주인을 확인했습니다.' });
      return done({ targetId });
    }
    case AFFAIR_KINDS.vacation: {
      editEvents(state).vacations[general.id] = tick;
      log('휴가를 냈습니다. 다시 활동하면 휴가가 끝납니다.');
      return done();
    }
    case AFFAIR_KINDS.retreat: {
      const next = commandNow(returnBorder, 'retreat');
      if ('ok' in next) return next;
      return done({ cityKey: next.generals[general.id]!.cityKey }, next);
    }
    case AFFAIR_KINDS.leave: {
      const denied = leaveDenied(replay.monthlyTick, general.nationId);
      if (denied) return deny(denied);
      const next = structuredClone({ ...replay, state });
      if (!removeAdminGeneral(next, general.id, tick)) return deny('지금은 장수를 지울 수 없습니다.');
      if (next.state.events!.repicks[general.id] !== undefined) delete editEvents(next.state).repicks[general.id];
      effects.news.push(`${subject(general.name)} 홀연히 모습을 감추었습니다.`);
      return { ok: true, replay: next, result: { tick }, effects };
    }
    case AFFAIR_KINDS.uprise: {
      if (!beforeStart(replay.monthlyTick)) return deny('게임이 시작된 뒤에는 예턴으로 거병하세요.');
      const next = commandNow(uprising, 'uprise');
      if ('ok' in next) return next;
      const { nationId } = next.generals[general.id]!;
      effects.news.push(
        `${subject(general.name)} ${world.cities[general.cityKey]!.name}에서 거병했습니다.`,
        `【거병】${subject(general.name)} 세력을 결성했습니다.`,
      );
      return done({ nationId }, reconcileNationLifecycle(next, tick));
    }
    case AFFAIR_KINDS.repick: {
      const { personality, ...choice } = parsed.data as { window: number; index: number; personality: string };
      const from = world.events.repicks[general.id];
      if (from === undefined) return deny('후보에서 고른 장수만 다시 고를 수 있습니다.');
      if (tick < from) return deny('아직 다시 고를 수 없습니다.');
      if (battleBusy(world, { generalIds: [general.id] }))
        return deny('전투가 끝난 뒤에 다시 고를 수 있습니다.', 'BATTLE_BUSY');
      const candidate = chosenCandidate(world, replay.lineageResources!.statRules, userId, choice, tick);
      if (!candidate) return deny('후보가 바뀌었습니다. 새 후보에서 다시 고르세요.');
      if (Object.values(world.generals).some((row) => row.id !== general.id && row.name === candidate.name))
        return deny('이미 같은 이름의 장수가 있습니다.');
      Object.assign(actor, {
        name: candidate.name,
        ...candidate.stats,
        ...candidateTraits(candidate),
        personality,
        portraitId: null,
      });
      // 새 후보의 통솔이 낮으면 은퇴와 같이 넘치는 병력을 도시로 돌려보낸다.
      releaseExcess(state, actor);
      startRepickWait(state, general.id, tick);
      const changed = candidate.name + koreanParticle(candidate.name, '으로/로');
      log(`${changed} 다시 골랐습니다.`);
      effects.news.push(`${subject(general.name)} ${changed} 다시 세상에 나왔습니다.`);
      return done({ name: candidate.name });
    }
    case AFFAIR_KINDS.portrait: {
      const { portraitId } = parsed.data as { portraitId: number | null };
      if (general.portraitId === portraitId) return deny('이미 그 초상을 쓰고 있습니다.');
      actor.portraitId = portraitId;
      log(portraitId === null ? '초상을 내렸습니다.' : '초상을 바꿨습니다.');
      return done();
    }
    case AFFAIR_KINDS.vote: {
      const { surveyId } = parsed.data as { surveyId: number };
      const gold = developmentCost(world, tick) * 5;
      actor.gold += gold;
      log(`설문 조사에 참여해 금 ${gold.toLocaleString('ko-KR')}을 받았습니다.`);
      const drawn = drawUnique(state, general.id, tick, '설문조사', ['survey-unique', surveyId, general.id]);
      if (drawn.status === 'ACQUIRED') {
        equipUnique(state, general.id, drawn.item);
        announceUnique(state, general.id, drawn.item, '설문조사', effects);
      }
      return done({ gold, item: drawn.status === 'ACQUIRED' ? drawn.item.key : null });
    }
  }
}
