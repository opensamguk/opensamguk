import { defineCommand, fail, noArgs, ownCity, success } from '../../support';
import { cityPart, logSentence, textPart } from '../../logging';
import type { CommandResult } from '../../types';
import { battleBusy } from '../../../tactical/world';
import { readTroops } from './state';

export const troopGather = defineCommand({
  key: 'troop_gather',
  name: '집합',
  category: 'military',
  args: noArgs,
  check(view, actor) {
    const cityFailure = ownCity(view, actor);
    if (cityFailure) return cityFailure;
    const troop = readTroops(view)?.troops[actor.generalId];
    if (!troop) return fail('BAD_STATE', '부대장이 아닙니다.');
    return troop.members.length ? null : fail('BAD_STATE', '집합할 부대원이 없습니다.');
  },
  // core2026 c81d304, actions/turn/general/che_집합.ts. MIT (c) 2025 devsam.
  change(state, actor) {
    const troop = readTroops(state)!.troops[actor.generalId]!;
    const leader = state.generals[actor.generalId]!;
    const city = state.cities[leader.cityKey]!;
    const arrivals: string[] = [];
    const reports: NonNullable<CommandResult['reports']> = [];
    for (const id of troop.members) {
      const member = state.generals[id]!;
      if (member.cityKey === leader.cityKey) continue;
      // 전장에 묶인 부대원은 전투가 끝날 때까지 자리를 지킨다.
      if (battleBusy(state, { generalIds: [id] })) continue;
      member.cityKey = leader.cityKey;
      // 옛 자리에서 잡은 행군 경로는 새 도시에서 이어지지 않는다.
      delete member.movePath;
      arrivals.push(member.name);
      reports.push({
        generalId: id,
        ...logSentence([textPart(`${troop.name} 부대원 집합: `), cityPart(city)]),
      });
    }
    leader.experience += 70;
    leader.dedication += 100;
    return {
      ...success(
        arrivals.length ? `집합: ${arrivals.join(', ')} (${arrivals.length}명)` : '집합: 새로 온 부대원이 없습니다.',
      ),
      ...(reports.length ? { reports } : {}),
    };
  },
});
