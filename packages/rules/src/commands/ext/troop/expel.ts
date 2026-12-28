import { z } from 'zod';
import { generalPart, logSentence, textPart } from '../../logging';
import { defineCommand, fail, positive, success, targetGeneral } from '../../support';
import { readTroops } from './state';
import { troopOf } from './actions';

export const troopExpel = defineCommand({
  key: 'nation_troop_expel',
  name: '부대 탈퇴 지시',
  category: 'nation',
  target: 'nation',
  args: z.strictObject({ generalId: positive }),
  check(view, actor, args) {
    const source = view.generals[actor.generalId]!;
    const target = targetGeneral(view, args.generalId);
    if (!target || target.id === source.id || target.nationId !== source.nationId)
      return fail('BAD_TARGET', '같은 국가의 다른 장수를 선택하세요.');
    const troops = readTroops(view);
    const membership = troops && troopOf(troops, target.id);
    if (!membership || membership.leaderId === target.id)
      return fail('BAD_TARGET', '부대장을 제외한 부대원만 선택할 수 있습니다.');
    return null;
  },
  // core2026 c81d304, actions/turn/nation/che_부대탈퇴지시.ts. MIT (c) 2025 devsam.
  // 대상이 부대원이 아니면 devsam은 기록만 남기고 턴을 쓰지만 여기서는 실행 조건에서 거부한다.
  change(state, actor, args) {
    const troops = readTroops(state)!;
    const membership = troopOf(troops, args.generalId)!;
    const row = troops.troops[membership.leaderId]!;
    row.members = row.members.filter((id) => id !== args.generalId);
    state.ext!.troop = troops;
    return {
      ...success([
        textPart('부대 탈퇴 지시: '),
        generalPart(state.generals[args.generalId]!),
        textPart(`, ${row.name}`),
      ]),
      reports: [
        {
          generalId: args.generalId,
          ...logSentence([
            generalPart(state.generals[actor.generalId]!),
            textPart('에게서 부대를 떠나라는 지시를 받았습니다.'),
          ]),
        },
      ],
    };
  },
});
