import { startJoinWait } from '../basicCommands/state';
import { z } from 'zod';
import { TICKS_PER_MONTH } from '../clock/constants';
import { protectionEndTick } from '../clock/protection';
import { toGameDate } from '../clock/clock';
import { defineCommand, fail, noArgs, positive, ruler, success, targetGeneral } from '../commands/support';
import type { Actor, CommandDef } from '../commands/types';
import type { WorldView } from '../model/world';
import { refreshSupply } from '../supply';
import { isTroopLeader } from '../worldEvents/state';
import { foundableCity, isUprising } from './founding';
import { dissolveNation, transferRulership } from './operations';
import { assertNationLifecycle, isWandering } from './state';

function canAct(world: WorldView, actor: Actor) {
  const denied = ruler(world, actor);
  if (denied) return denied;
  assertNationLifecycle(world);
  return null;
}

export const nationLifecycleCommands: readonly CommandDef[] = [
  defineCommand({
    key: 'abdicate',
    name: '선양',
    category: 'strategy',
    args: z.strictObject({ generalId: positive }),
    check(world, actor, args) {
      const denied = canAct(world, actor);
      if (denied) return denied;
      const general = world.generals[actor.generalId]!,
        target = targetGeneral(world, args.generalId);
      if (!target || target.id === general.id || target.nationId !== general.nationId)
        return fail('BAD_TARGET', '같은 국가의 다른 장수에게만 선양할 수 있습니다.');
      if (isTroopLeader(world, target.id)) return fail('BAD_TARGET', '부대만 이끄는 장수에게는 선양할 수 없습니다.');
      return target.activeFromYear > toGameDate(world.startYear, actor.tick ?? 0).year
        ? fail('BAD_TARGET', '아직 등장하지 않은 장수입니다.')
        : null;
    },
    change(state, actor, args) {
      const general = state.generals[actor.generalId]!,
        target = state.generals[args.generalId]!;
      const effects = transferRulership(state, general.nationId!, general.id, target.id);
      return { ...success(effects.history[0]!.text), ...effects };
    },
  }),
  defineCommand({
    key: 'wander',
    name: '방랑',
    category: 'strategy',
    args: noArgs,
    check(world, actor) {
      const denied = canAct(world, actor);
      if (denied) return denied;
      const nationId = world.generals[actor.generalId]!.nationId!;
      if (isWandering(world, nationId)) return fail('BAD_STATE', '이미 방랑 중입니다.');
      if ((actor.tick ?? 0) < protectionEndTick(world))
        return fail('PROTECTED', '초반 보호 기간에는 방랑할 수 없습니다.');
      return world.diplomacies.some(
        (row) => (row.nationA === nationId || row.nationB === nationId) && ['WAR', 'DECLARED'].includes(row.state),
      )
        ? fail('BAD_STATE', '전쟁이나 선포 중에는 방랑할 수 없습니다.')
        : null;
    },
    change(state, actor) {
      const nationId = state.generals[actor.generalId]!.nationId!;
      for (const city of Object.values(state.cities)) if (city.nationId === nationId) city.nationId = null;
      state.nationLifecycle!.nations[String(nationId)] = { sinceTick: actor.tick ?? 0 };
      refreshSupply(state);
      const text = `${state.nations[nationId]!.name} 방랑 시작`;
      return { ...success(text), history: [{ nationId, text }] };
    },
  }),
  defineCommand({
    key: 'resettle',
    name: '재정착',
    category: 'strategy',
    args: noArgs,
    check(world, actor) {
      const denied = canAct(world, actor);
      if (denied) return denied;
      const general = world.generals[actor.generalId]!;
      if (!isWandering(world, general.nationId)) return fail('BAD_STATE', '방랑 국가만 재정착할 수 있습니다.');
      if (isUprising(world, general.nationId)) return fail('BAD_STATE', '거병한 방랑군은 재정착 대신 건국해야 합니다.');
      if (!foundableCity(world, general.cityKey))
        return fail('BAD_TARGET', '빈 소도시나 중도시에서만 재정착할 수 있습니다.');
      return Object.values(world.generals).filter((row) => row.nationId === general.nationId).length < 2
        ? fail('BAD_STATE', '소속 장수가 2명 이상이어야 합니다.')
        : null;
    },
    change(state, actor) {
      const general = state.generals[actor.generalId]!,
        nation = state.nations[general.nationId!]!;
      state.cities[general.cityKey]!.nationId = nation.id;
      nation.capitalCityKey = general.cityKey;
      delete state.nationLifecycle!.nations[String(nation.id)];
      refreshSupply(state);
      const text = `${nation.name}: ${state.cities[general.cityKey]!.name} 재정착`;
      return { ...success(text), history: [{ nationId: nation.id, text }] };
    },
  }),
  defineCommand({
    key: 'disband',
    name: '국가 해산',
    category: 'strategy',
    args: noArgs,
    check(world, actor) {
      const denied = canAct(world, actor);
      if (denied) return denied;
      if (!isWandering(world, world.generals[actor.generalId]!.nationId))
        return fail('BAD_STATE', '방랑 국가만 해산할 수 있습니다.');
      return (actor.tick ?? 0) < TICKS_PER_MONTH ? fail('PROTECTED', '다음 달부터 해산할 수 있습니다.') : null;
    },
    change(state, actor) {
      const effects = dissolveNation(state, state.generals[actor.generalId]!.nationId!);
      startJoinWait(state, actor.generalId, actor.tick ?? 0);
      return {
        ...success(effects.history[0]!.text),
        ...effects,
        reports: effects.reports.filter((report) => report.generalId !== actor.generalId),
      };
    },
  }),
];
