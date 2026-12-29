import { rngFor } from '@opensamguk/shared';
import { describe, expect, it } from 'vitest';
import { commandWorld } from '../../test/commandFixture';
import { initialBasicLedger } from '../basicCommands/state';
import { TICKS_PER_MONTH } from '../clock/constants';
import type { WorldState } from '../model/world';
import { reputationTurnEvents } from '../review/events';
import { inviteCost } from './personnel';
import { runCommand } from './registry';

const tick = 40 * TICKS_PER_MONTH;
const execute = (state: WorldState, generalId: number, key: string, args: unknown) =>
  runCommand(state, { generalId, tick }, key, args, rngFor('recruit', key));
const next = (outcome: ReturnType<typeof execute>) => {
  if ('code' in outcome) throw new Error(outcome.message);
  return { outcome, state: (outcome.effects[0] as { state: WorldState }).state };
};
function world() {
  const state = commandWorld();
  state.nationStrategy = { ...state.nationStrategy!, basic: initialBasicLedger() };
  // 2번은 다른 나라 군주, 5번은 그 나라의 일반 장수다.
  Object.assign(state.generals[3]!, { nationId: 1, cityKey: 1, officerLevel: 1, gold: 5000 });
  Object.assign(state.generals[4]!, {
    nationId: 2,
    officerLevel: 1,
    gold: 1800,
    rice: 2500,
    experience: 6000,
    dedication: 4000,
  });
  return state;
}

describe('AC-INT-32-6 다른 나라 장수 등용', () => {
  it('군주가 아니어도 이름값만큼 금을 내고 다른 나라 장수에게 제안한다', () => {
    const before = world();
    const cost = inviteCost(before, before.generals[4]!, tick);
    // 4년째 개발비 26에 경험과 공헌 1만의 10을 더한 값의 열 배.
    expect(cost).toBe(360);
    const { outcome, state } = next(execute(before, 3, 'invite', { generalId: 4 }));
    expect(state.generals[3]!.gold).toBe(5000 - cost);
    expect(state.generals[3]!.experience).toBe(before.generals[3]!.experience + 100);
    expect(state.generals[3]!.dedication).toBe(before.generals[3]!.dedication + 200);
    expect(state.commandMeta!.offers[4]).toBe(1);
    expect(outcome.reports).toMatchObject([{ generalId: 4 }]);
  });
  it('수락하면 넘는 자원과 경력을 두고 오고 제안한 장수가 보상을 받는다', () => {
    const invited = next(execute(world(), 3, 'invite', { generalId: 4 })).state;
    invited.nationStrategy!.basic!.generals['4']!.betrayals = 3;
    const nation = structuredClone(invited.nations[2]!);
    const { outcome, state } = next(execute(invited, 4, 'accept_invite', {}));
    expect(state.generals[4]).toMatchObject({
      nationId: 1,
      officerLevel: 1,
      cityKey: state.nations[1]!.capitalCityKey,
      gold: 1000,
      rice: 1000,
      experience: 4200,
      dedication: 2800,
    });
    expect(state.nations[2]).toMatchObject({ gold: nation.gold + 800, rice: nation.rice + 1500 });
    expect(state.generals[3]!.experience).toBe(invited.generals[3]!.experience + 100);
    expect(state.generals[3]!.dedication).toBe(invited.generals[3]!.dedication + 100);
    expect(state.nationStrategy!.basic!.generals['4']).toEqual({ betrayals: 4, formerNations: [2] });
    expect(outcome.reports).toMatchObject([{ generalId: 3 }]);
    expect(
      reputationTurnEvents({
        before: invited,
        after: state,
        generalId: 4,
        tick,
        commandKey: 'accept_invite',
        result: outcome,
      }),
    ).toMatchObject([{ generalId: 4, kind: 'betrayal' }]);
  });
  it('재야가 수락하면 경험과 공헌을 100씩 얻는다', () => {
    const before = world();
    before.generals[4]!.nationId = null;
    const invited = next(execute(before, 3, 'invite', { generalId: 4 })).state;
    const { state } = next(execute(invited, 4, 'accept_invite', {}));
    expect(state.generals[4]).toMatchObject({ experience: 6100, dedication: 4100, gold: 1800, rice: 2500 });
  });
  it('군주, 우리 나라 장수, 모자란 금, 보급이 끊긴 도시를 거절한다', () => {
    const code = (state: WorldState, generalId = 4) => {
      const outcome = execute(state, 3, 'invite', { generalId });
      return 'code' in outcome ? outcome.code : null;
    };
    expect(code(world(), 2)).toBe('BAD_TARGET');
    expect(code(world(), 1)).toBe('BAD_TARGET');
    const poor = world();
    poor.generals[3]!.gold = 10;
    expect(code(poor)).toBe('NO_GOLD');
    const cut = world();
    cut.cities[1]!.supplied = false;
    expect(code(cut)).toBe('NO_SUPPLY');
    const ruler = world();
    ruler.commandMeta = { nextNationId: 3, offers: { 2: 1 } };
    expect(execute(ruler, 2, 'accept_invite', {})).toMatchObject({ code: 'BAD_STATE' });
  });
});
