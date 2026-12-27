import { DEPARTURE, leaveNation } from '../personnel/departure';
import { developmentCost } from './developmentCost';
import { joinExperience, nationJoinFailure, randomJoinNation } from '../personnel/joining';
import { actPart, logSentence, textPart, nationPart, generalPart } from './logging';
import { z } from 'zod';
import { BALANCE } from '../balance';
import { basicEnabled, basicGeneral, joinWaitFailure, startJoinWait } from '../basicCommands/state';
import { LINEAGE_EXITED_YEAR } from '../lineage/config';
import { foundingCommands } from '../nationLifecycle/founding';
import { isWandering } from '../nationLifecycle/state';
import { relocateGeneral } from '../general/relocate';
import type { WorldState, WorldView } from '../model/world';
import { commandMeta, defineCommand, fail, noArgs, ownCity, positive, success, targetGeneral } from './support';

function recruitmentCandidates(view: WorldView, tick: number, generalId: number) {
  return Object.values(view.nations).filter(
    (nation) =>
      nationJoinFailure(view, nation.id, tick, generalId) === null &&
      // 방랑군은 도시가 없어도 사람을 받는다. 그래야 건국할 사람을 모을 수 있다.
      ((isWandering(view, nation.id) && rulerOf(view, nation.id) !== undefined) ||
        (nation.capitalCityKey !== null && view.cities[nation.capitalCityKey]?.nationId === nation.id)),
  );
}

const rulerOf = (view: WorldView, nationId: number) =>
  Object.values(view.generals).find((row) => row.nationId === nationId && row.officerLevel === BALANCE.RULER_LEVEL);

/** 새로 임관한 장수가 가는 곳. 방랑군이면 군주가 있는 도시다. */
function joinCity(state: WorldState, nationId: number): number {
  const capital = state.nations[nationId]!.capitalCityKey;
  if (capital !== null) return capital;
  const ruler = rulerOf(state, nationId);
  if (!ruler) throw new Error('방랑군의 군주가 없습니다.');
  return ruler.cityKey;
}

const join = (random: boolean) =>
  defineCommand<{ nationId?: number | undefined }>({
    key: random ? 'join_random' : 'join',
    name: random ? '무작위 임관' : '임관',
    category: 'strategy',
    args: random ? z.strictObject({ nationId: z.never().optional() }) : z.strictObject({ nationId: positive }),
    check(view, actor, args) {
      if (view.generals[actor.generalId]!.nationId !== null)
        return fail('BAD_STATE', '재야 장수만 임관할 수 있습니다.');
      const waiting = joinWaitFailure(view, actor.generalId, actor.tick ?? 0);
      if (waiting) return waiting;
      const tick = actor.tick ?? 0,
        candidates = recruitmentCandidates(view, tick, actor.generalId);
      if (random ? candidates.length > 0 : candidates.some((nation) => nation.id === args.nationId)) return null;
      const closed = random ? view.commandMeta?.lastNationRecruitmentLock?.blockedNationId : args.nationId;
      return (
        (closed !== undefined && view.nations[closed]
          ? nationJoinFailure(view, closed, tick, actor.generalId)
          : null) ?? fail('BAD_TARGET', '임관할 국가가 없습니다.')
      );
    },
    change(state, actor, args, rng) {
      const nation = random
        ? state.nations[
            randomJoinNation(
              state,
              actor.generalId,
              recruitmentCandidates(state, actor.tick ?? 0, actor.generalId),
              rng,
            )
          ]!
        : state.nations[args.nationId!]!;
      const general = state.generals[actor.generalId]!;
      general.experience += joinExperience(state, nation.id, actor.tick ?? 0);
      general.nationId = nation.id;
      general.officerLevel = 1;
      relocateGeneral(general, joinCity(state, nation.id));
      if (state.commandMeta) delete state.commandMeta.offers[general.id];
      return success([nationPart(nation), textPart(' 소속으로 '), actPart('join', '임관'), textPart('했습니다.')]);
    },
  });
// core2026 81e101f packages/logic/src/actions/turn/general/che_등용.ts. MIT (c) 2025 devsam. resources/NOTICE.md.
/** 이름난 장수일수록 등용 제안에 금이 더 든다. */
export const inviteCost = (
  view: WorldView,
  target: Readonly<{ experience: number; dedication: number }>,
  tick: number,
): number => Math.round(developmentCost(view, tick) + (target.experience + target.dedication) / 1000) * 10;

export const personnelCommands = [
  join(false),
  join(true),
  ...foundingCommands,
  defineCommand({
    key: 'resign',
    name: '하야',
    category: 'strategy',
    args: noArgs,
    check(view, actor) {
      const general = view.generals[actor.generalId]!;
      if (general.nationId === null) return fail('NOT_NATION', '국가에 소속되어야 합니다.');
      return general.officerLevel === BALANCE.RULER_LEVEL ? fail('BAD_STATE', '군주는 하야할 수 없습니다.') : null;
    },
    change(state, actor) {
      leaveNation(state, actor.generalId, DEPARTURE.penalty);
      startJoinWait(state, actor.generalId, actor.tick ?? 0);
      return success([actPart('resign', '하야'), textPart('했습니다.')]);
    },
  }),
  defineCommand({
    key: 'invite',
    name: '등용',
    category: 'strategy',
    args: z.strictObject({ generalId: positive }),
    check(view, actor, args) {
      const failure = ownCity(view, actor);
      if (failure) return failure;
      const general = view.generals[actor.generalId]!,
        target = targetGeneral(view, args.generalId);
      if (!target || target.activeFromYear === LINEAGE_EXITED_YEAR)
        return fail('BAD_TARGET', '등용할 수 있는 장수가 아닙니다.');
      if (target.nationId === general.nationId) return fail('BAD_TARGET', '이미 우리 나라 장수입니다.');
      if (target.officerLevel === BALANCE.RULER_LEVEL)
        return fail('BAD_TARGET', '군주에게는 등용을 제안할 수 없습니다.');
      return general.gold < inviteCost(view, target, actor.tick ?? 0) ? fail('NO_GOLD', '금이 부족합니다.') : null;
    },
    change(state, actor, args) {
      const general = state.generals[actor.generalId]!,
        target = state.generals[args.generalId]!;
      general.gold -= inviteCost(state, target, actor.tick ?? 0);
      general.experience += 100;
      general.dedication += 200;
      commandMeta(state).offers[target.id] = general.nationId!;
      if (basicEnabled(state)) basicGeneral(state, target.id).invitedBy = general.id;
      return {
        ...success([
          generalPart(target),
          textPart('에게 '),
          actPart('invite', '등용 제안'),
          textPart('을 보냈습니다.'),
        ]),
        reports: [
          {
            generalId: target.id,
            ...logSentence([
              nationPart(state.nations[general.nationId!]!),
              textPart('의 '),
              generalPart(general),
              textPart('에게서 '),
              actPart('invite', '등용 제안'),
              textPart('을 받았습니다. 받아들이려면 등용 수락 명령을 쓰세요.'),
            ]),
          },
        ],
      };
    },
  }),
  defineCommand({
    key: 'accept_invite',
    name: '등용 수락',
    category: 'strategy',
    args: noArgs,
    check(view, actor) {
      const general = view.generals[actor.generalId]!;
      if (general.officerLevel === BALANCE.RULER_LEVEL) return fail('BAD_STATE', '군주는 등용을 수락할 수 없습니다.');
      const id = view.commandMeta?.offers[general.id];
      const nation = id === undefined ? undefined : view.nations[id];
      if (nation && nation.id === general.nationId) return fail('BAD_STATE', '이미 그 나라 장수입니다.');
      const closed = nation ? nationJoinFailure(view, nation.id, actor.tick ?? 0, general.id) : null;
      if (closed) return closed;
      return nation && nation.capitalCityKey !== null && view.cities[nation.capitalCityKey]?.nationId === nation.id
        ? null
        : fail('NO_OFFER', '수락할 등용 제안이 없습니다.');
    },
    change(state, actor) {
      const general = state.generals[actor.generalId]!;
      const nation = state.nations[state.commandMeta!.offers[general.id]!]!;
      if (general.nationId === null) {
        general.experience += 100;
        general.dedication += 100;
      } else leaveNation(state, general.id, DEPARTURE.penalty, Math.floor);
      general.nationId = nation.id;
      relocateGeneral(general, nation.capitalCityKey!);
      general.officerLevel = 1;
      delete state.commandMeta!.offers[general.id];
      const entry = state.nationStrategy?.basic?.generals[String(general.id)];
      const inviter = entry?.invitedBy === undefined ? undefined : state.generals[entry.invitedBy];
      if (entry) delete entry.invitedBy;
      if (inviter && inviter.removedAt === undefined) {
        inviter.experience += 100;
        inviter.dedication += 100;
      }
      return {
        ...success([
          nationPart(nation),
          textPart('의 '),
          actPart('accept_invite', '등용 제안'),
          textPart('을 수락했습니다.'),
        ]),
        ...(inviter
          ? {
              reports: [
                {
                  generalId: inviter.id,
                  ...logSentence([
                    generalPart(general),
                    textPart(' '),
                    actPart('accept_invite', '등용'),
                    textPart('에 성공했습니다.'),
                  ]),
                },
              ],
            }
          : {}),
      };
    },
  }),
];
