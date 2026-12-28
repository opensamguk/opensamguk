import { z } from 'zod';
import { proficiencyConversion } from '../general/proficiency';
import { developmentCost, DEVELOPMENT_FACTORS } from './developmentCost';
import { defineCommand, fail, ownCity, positive, success } from './support';

export const convertProficiency = defineCommand({
  key: 'convert_proficiency',
  name: '숙련전환',
  category: 'military',
  args: z.strictObject({ srcArmType: positive, destArmType: positive }),
  check(view, actor, args) {
    const failure = ownCity(view, actor);
    if (failure) return failure;
    const { srcArmType, destArmType } = args;
    const types = actor.unitSet?.armTypes;
    if (!types || srcArmType === destArmType || !types[srcArmType] || !types[destArmType])
      return fail('BAD_ARGS', '서로 다른 병종 계열을 골라야 합니다.');
    const general = view.generals[actor.generalId]!;
    const cost = developmentCost(view, actor.tick ?? 0) * DEVELOPMENT_FACTORS.proficiency;
    if (general.gold < cost) return fail('NO_GOLD', '금이 부족합니다.');
    if (general.rice < cost) return fail('NO_RICE', '쌀이 부족합니다.');
    const conversion = proficiencyConversion(
      general.proficiency?.[srcArmType] ?? 0,
      general.proficiency?.[destArmType] ?? 0,
    );
    return conversion.gain > 0 ? null : fail('BAD_STATE', '옮길 숙련이 부족하거나 받을 쪽 숙련이 가득 찼습니다.');
  },
  change(state, actor, { srcArmType, destArmType }) {
    const general = state.generals[actor.generalId]!;
    const { proficiency } = general;
    const conversion = proficiencyConversion(proficiency?.[srcArmType] ?? 0, proficiency?.[destArmType] ?? 0);
    // 복사한 월드도 숙련 표는 처음 것을 함께 쓰므로 새 표로 바꾼다.
    general.proficiency = {
      ...proficiency,
      [srcArmType]: conversion.source,
      [destArmType]: conversion.target,
    };
    const cost = developmentCost(state, actor.tick ?? 0) * DEVELOPMENT_FACTORS.proficiency;
    general.gold -= cost;
    general.rice -= cost;
    general.experience += 10;
    const types = actor.unitSet!.armTypes;
    return success(
      `${types[srcArmType]} 숙련이 ${conversion.cut} 줄고 ${types[destArmType]} 숙련이 ${conversion.gain} 늘었습니다.`,
    );
  },
});
