import { rngFor } from '@opensamguk/shared';
import { describe, expect, it } from 'vitest';
import { initialBasicLedger } from '../basicCommands/state';
import { TICKS_PER_MONTH } from '../clock/constants';
import { runCommand } from '../commands/registry';
import type { WorldState } from '../model/world';
import { betrayals, formerNations } from './departure';
import { EXPULSION, expelFailure, expelGeneral, expelledLine } from './expulsion';
import { applyPersonnelInput, replayPersonnelInput, validatePersonnelRecord } from './inputs';
import { randomJoinNation } from './joining';
import { applied, deepFreeze, personnelWorld } from './testFixture';

const month = (count: number) => count * TICKS_PER_MONTH;
function world(): WorldState {
  const state = personnelWorld();
  state.nationStrategy = { ...(state.nationStrategy ?? {}), basic: initialBasicLedger() } as NonNullable<
    WorldState['nationStrategy']
  >;
  return state;
}

describe('AC-INT-32-6 추방', () => {
  it('시작한 해에는 사람 장수의 경력을 깎지 않고 넘는 자원만 돌려받으며 군주가 다친다', () => {
    const before = world();
    Object.assign(before.generals[3]!, { userId: 'player', gold: 1500, rice: 900, experience: 1000, dedication: 800 });
    before.generals[1]!.injury = 0;
    const gold = before.nations[1]!.gold;
    const { state, logs } = applied(expelGeneral(deepFreeze(before), 4, 3, month(1)));
    expect(state.generals[3]).toMatchObject({
      nationId: null,
      officerLevel: 0,
      gold: 1000,
      rice: 900,
      experience: 1000,
      dedication: 800,
    });
    expect(state.nations[1]!.gold).toBe(gold + 500);
    expect(state.generals[1]!.injury).toBe(1);
    expect(betrayals(state, 3)).toBe(0);
    expect(formerNations(state, 3)).toEqual([1]);
    expect(logs.map((log) => [log.generalId, log.commandKey])).toEqual([
      [4, 'personnel.expel'],
      [3, 'personnel.expel'],
    ]);
  });
  it('이듬해부터는 전에 떠난 횟수마다 경력이 15% 줄고 12턴을 기다린다', () => {
    const before = world();
    Object.assign(before.generals[3]!, { userId: 'player', experience: 1000, dedication: 800 });
    before.nationStrategy!.basic!.generals['3'] = { betrayals: 2 };
    const { state } = applied(expelGeneral(before, 4, 3, month(12)));
    expect(state.generals[3]).toMatchObject({ experience: 700, dedication: 560 });
    expect(state.nationStrategy!.basic!.generals['3']).toMatchObject({ betrayals: 3, joinFrom: 24 });
  });
  it.each([6, 7, 9])('전에 %i번 떠난 장수도 경력이 음수가 되지 않는다', (count) => {
    const before = world();
    Object.assign(before.generals[3]!, { userId: 'player', experience: 1000, dedication: 800 });
    before.nationStrategy!.basic!.generals['3'] = { betrayals: count };
    const { state } = applied(expelGeneral(before, 4, 3, month(12)));
    const kept = Math.max(0, 1 - 0.15 * count);
    expect(state.generals[3]!.experience).toBe(Math.round(1000 * kept));
    expect(state.generals[3]!.dedication).toBe(Math.round(800 * kept));
  });
  it('시작 3년이 지나면 같은 직책은 분기에 한 번만 추방하고 군주는 다치지 않는다', () => {
    const before = world();
    const injury = before.generals[1]!.injury;
    const first = applied(expelGeneral(before, 4, 3, month(36))).state;
    expect(first.generals[1]!.injury).toBe(injury);
    first.generals[3]!.nationId = 1;
    first.generals[3]!.officerLevel = 1;
    expect(expelFailure(first, 4, 3, month(38))?.code).toBe('BAD_STATE');
    expect(expelFailure(first, 1, 3, month(38))).toBeNull();
    expect(expelFailure(first, 4, 3, month(39))).toBeNull();
  });
  it('본인, 군주와 수뇌, 다른 나라 장수, 일반 장수의 요청을 막는다', () => {
    const state = world();
    expect(expelFailure(state, 4, 4, 0)?.code).toBe('BAD_TARGET');
    expect(expelFailure(state, 4, 1, 0)?.code).toBe('BAD_TARGET');
    expect(expelFailure(state, 1, 4, 0)?.code).toBe('BAD_TARGET');
    expect(expelFailure(state, 3, 1, 0)?.code).toBe('NOT_RULER');
    state.generals[3]!.nationId = null;
    expect(expelFailure(state, 4, 3, 0)?.code).toBe('BAD_TARGET');
  });
  it('입력 기록을 같은 결과로 재생한다', () => {
    const before = world();
    before.generals[1]!.userId = 'ruler';
    const payload = { generalId: 3 };
    const outcome = applyPersonnelInput(
      deepFreeze(before),
      {
        kind: 'personnel.expel',
        userId: 'ruler',
        generalId: 1,
        idempotencyKey: 'personnel:10000000-0000-4000-8000-000000000001',
        payload,
      },
      { tick: 200, worldStatus: 'RUNNING', userActive: true },
    );
    if (outcome.status !== 'APPLIED') throw new Error('추방 실패');
    const record = validatePersonnelRecord(
      { sequence: 1, generalId: 1, kind: 'personnel.expel', status: 'APPLIED', payload, result: outcome.result },
      { monthlyTick: 0 },
    );
    if (record.status !== 'APPLIED' || record.kind !== 'personnel.expel') throw new Error('기록 종류');
    expect(replayPersonnelInput(before, record).state).toEqual(outcome.change.state);
  });
  it('쫓겨난 NPC의 말은 시드가 정하고 백 번에 한 번쯤 나온다', () => {
    const lines = Array.from({ length: 5000 }, (_, id) => expelledLine('seed', 100, id + 1));
    const count = lines.filter((line) => line !== null).length;
    expect(count / 5000).toBeGreaterThan(EXPULSION.lineChance / 2);
    expect(count / 5000).toBeLessThan(EXPULSION.lineChance * 2);
    expect(expelledLine('seed', 100, 7)).toBe(expelledLine('seed', 100, 7));
  });
});

describe('AC-INT-32-6 하야와 무작위 임관', () => {
  const resign = (state: WorldState) => {
    const result = runCommand(state, { generalId: 3, tick: 0 }, 'resign', {}, rngFor('resign'));
    if ('code' in result) throw new Error(result.message);
    return (result.effects[0] as { state: WorldState }).state;
  };
  it('하야하면 넘는 자원을 돌려주고 두 번째부터 경력이 10%씩 준다', () => {
    const before = world();
    Object.assign(before.generals[3]!, { gold: 3000, rice: 100, experience: 1000, dedication: 1000 });
    const first = resign(before);
    expect(first.generals[3]).toMatchObject({ gold: 1000, rice: 100, experience: 1000, dedication: 1000 });
    expect(first.nations[1]!.gold).toBe(before.nations[1]!.gold + 2000);
    first.generals[3]!.nationId = 1;
    const second = resign(first);
    expect(second.generals[3]).toMatchObject({ experience: 900, dedication: 900 });
    expect(betrayals(second, 3)).toBe(2);
  });
  it('전에 떠난 나라를 피하고, 다른 나라가 없을 때만 다시 고른다', () => {
    const state = world();
    state.nationStrategy!.basic!.generals['3'] = { formerNations: [1] };
    const [one, two] = [state.nations[1]!, state.nations[2]!];
    for (let index = 0; index < 20; index++)
      expect(randomJoinNation(state, 3, [one, two], rngFor('join', index))).toBe(2);
    expect(randomJoinNation(state, 3, [one], rngFor('join'))).toBe(1);
  });
  it('장수가 적은 약한 나라를 더 자주 고른다', () => {
    const state = world();
    for (const row of Object.values(state.generals)) row.nationId = row.id === 1 ? 2 : 1;
    const picks = Array.from({ length: 200 }, (_, index) =>
      randomJoinNation(state, 99, [state.nations[1]!, state.nations[2]!], rngFor('weight', index)),
    );
    expect(picks.filter((id) => id === 2).length).toBeGreaterThan(150);
  });
});
