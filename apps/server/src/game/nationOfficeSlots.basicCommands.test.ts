import { basicNationCommands } from '@opensamguk/rules';
import { expect, it } from 'vitest';
import { parseOfficeTurn } from './nationOfficeSlots';

const world = { preset: null, replayFormat: 3 } as Parameters<typeof parseOfficeTurn>[0];
const args: Readonly<Record<string, unknown>> = {
  nation_desperate: {},
  nation_flood: { cityKey: 10 },
  nation_false_report: { cityKey: 10 },
  nation_volunteers: {},
  nation_tit_for_tat: { nationId: 2, strategy: 'nation_flood' },
  nation_scorch: { cityKey: 10 },
  nation_rename: { name: '후한' },
  nation_flag: { color: '#800000' },
};
it.each(basicNationCommands.map((row) => row.key))(
  'AC-INT-31-4 국가 예턴 접수: %s의 직책과 인자를 검사한다',
  (commandKey) => {
    const turn = { commandKey, args: args[commandKey] };
    for (const level of [5, 8, 12]) expect(parseOfficeTurn(world, level, turn)).toEqual(turn);
    for (const level of [0, 1, 4, 13]) expect(() => parseOfficeTurn(world, level, turn)).toThrow();
    expect(() => parseOfficeTurn(world, 12, { commandKey, args: { unknown: 1 } })).toThrow(
      '명령과 고른 값을 다시 봐 주세요.',
    );
  },
);
