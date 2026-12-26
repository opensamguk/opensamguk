import { describe, expect, it } from 'vitest';
import { commandWorld } from '../../test/commandFixture';
import { TICKS_PER_MONTH } from '../clock/constants';
import { runGeneralTurn } from '../commands/turn';
import {
  choosePolicyCommand,
  INACTIVE_AFTER_DAYS,
  isInactive,
  isPolicyKey,
  normalizeSlot,
  POLICY_KEYS,
  playerAutoplayWindow,
  policyOptions,
  sameSlot,
} from './index';

describe('AC-M2-17 기본 방침 순수 규칙', () => {
  it('방침 표는 승인된 순서와 명령 레지스트리 이름을 쓴다', () => {
    expect(policyOptions().map((p) => [p.key, p.name, p.emptyCommand.key, p.thenCommand?.key ?? null])).toEqual([
      ['farm', '권농', 'farm', null],
      ['commerce', '중상', 'commerce', null],
      ['security', '치안', 'security', null],
      ['defend', '수비', 'defence', 'wall'],
      ['drill', '훈련', 'train', 'morale'],
      ['none', '없음', 'rest', null],
    ]);
    expect(policyOptions()[0]!.emptyCommand.name).toBe('농지 개간');
    for (const value of ['attack', '__proto__', 'toString', null, 1, {}]) expect(isPolicyKey(value)).toBe(false);
    for (const key of POLICY_KEYS) expect(isPolicyKey(key)).toBe(true);
  });

  it.each([10, 30, 60])('턴 간격 %i분인 월드는 진행 시간 14일을 초과해야 미접속이다', (minutes) => {
    const start = 1234;
    const threshold = ((INACTIVE_AFTER_DAYS * 1440) / minutes) * TICKS_PER_MONTH;
    expect(isInactive(start, start + threshold, minutes)).toBe(false);
    expect(isInactive(start, start + threshold + 1, minutes)).toBe(true);
    // 현실 시각이나 정지 시간은 입력에 없으며 tick이 같으면 결과도 같다.
    expect(isInactive(start, start, minutes)).toBe(false);
    expect(isInactive(start + 1, start, minutes)).toBe(false);
  });

  it('잘못된 활동 tick이나 턴 간격은 거부한다', () => {
    for (const args of [
      [-1, 1, 30],
      [0, -1, 30],
      [0, 1, 0],
      [0, 1, NaN],
    ])
      expect(() => isInactive(args[0]!, args[1]!, args[2]!)).toThrow();
  });

  it('나누어떨어지지 않는 턴 간격도 정수 곱으로 판정한다', () => {
    const numerator = INACTIVE_AFTER_DAYS * 1440 * TICKS_PER_MONTH;
    const tick = Math.floor(numerator / 13);
    expect(isInactive(0, tick, 13)).toBe(false);
    expect(isInactive(0, tick + 1, 13)).toBe(true);
    expect(isInactive(0, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toBe(true);
  });

  it('사람 장수는 방침 범위의 내정·훈련·휴식만 고르고 NPC와 소유권을 바꾸지 않는다', () => {
    const world = commandWorld();
    world.generals[1]!.userId = 'human';
    const original = structuredClone(world);
    for (const key of POLICY_KEYS) {
      expect(['farm', 'commerce', 'security', 'defence', 'wall', 'train', 'morale', 'rest']).toContain(
        choosePolicyCommand(world, 1, key)?.commandKey,
      );
      expect(choosePolicyCommand(world, 2, key)).toBeNull();
    }
    expect(world).toEqual(original);
    expect(choosePolicyCommand(world, 999, 'farm')).toBeNull();
  });

  it('자율 행동은 기간 안의 빈 칸에서만 기본 방침보다 앞선다', () => {
    const world = commandWorld();
    world.generals[1]!.userId = 'human';
    const activity = { lastActiveTick: 100, turnTermMinutes: 60 };
    const window = playerAutoplayWindow(activity.lastActiveTick, activity.turnTermMinutes);
    const turn = (tick: number, explicit = false) =>
      runGeneralTurn(world, { generalId: 1, tick }, { commandKey: 'rest', args: {}, explicit }, 'autoplay-test', {
        policy: 'none',
        activity,
      });
    expect(turn(window.startsAtTick - 1).commandKey).toBe('rest');
    const played = turn(window.startsAtTick);
    expect(played.commandKey).not.toBe('rest');
    expect(played.state.generals[1]!.userId).toBe('human');
    expect(turn(window.startsAtTick, true).commandKey).toBe('rest');
    expect(turn(window.expiresAtTick).commandKey).toBe('rest');
  });

  it('수비는 부곡과 무관하게 도시 방어가 최대일 때만 성벽을 고른다', () => {
    const world = commandWorld();
    world.generals[1]!.userId = 'human';
    expect(choosePolicyCommand(world, 1, 'defend')?.commandKey).toBe('defence');
    world.cities[1]!.defence = world.cities[1]!.defenceMax;
    expect(choosePolicyCommand(world, 1, 'defend')?.commandKey).toBe('wall');
    world.campaign!.units = [];
    expect(choosePolicyCommand(world, 1, 'defend')).toEqual({ commandKey: 'wall', args: {} });
  });

  it.each([99, 100])('훈련은 개인 수치 대신 자기 부곡 훈련도 %i를 쓴다', (train) => {
    const world = commandWorld();
    world.generals[1]!.userId = 'human';
    world.generals[1]!.train = train === 100 ? 0 : 100;
    world.campaign!.units = [{ ...world.campaign!.units[0]!, train }];
    expect(choosePolicyCommand(world, 1, 'drill')).toEqual({
      commandKey: train === 100 ? 'morale' : 'train',
      args: { unitId: 1 },
    });
  });

  it('여러 부곡은 명령 권한에 맞게 소유자로 거르고 가장 작은 ID를 고른다', () => {
    const world = commandWorld();
    world.generals[1]!.userId = 'human';
    const unit = world.campaign!.units[0]!;
    world.campaign!.units = [
      { ...unit, id: 10, train: 0, troops: 20000 },
      { ...unit, id: 2, ownerId: 2 },
      { ...unit, id: 3, commanderId: 2, train: 100 },
    ];
    const original = structuredClone(world);
    expect(choosePolicyCommand(world, 1, 'drill')).toEqual({ commandKey: 'morale', args: { unitId: 3 } });
    expect(world).toEqual(original);
    world.campaign!.units.reverse();
    expect(choosePolicyCommand(world, 1, 'drill')).toEqual({ commandKey: 'morale', args: { unitId: 3 } });
  });

  it('자기 부곡이 없으면 대상 없는 훈련을 시도하고 나머지 방침은 그대로 고른다', () => {
    const world = commandWorld();
    world.generals[1]!.userId = 'human';
    world.campaign!.units = world.campaign!.units.filter((unit) => unit.ownerId !== 1);
    expect(choosePolicyCommand(world, 1, 'drill')).toEqual({ commandKey: 'train', args: {} });
    for (const [policy, commandKey] of [
      ['farm', 'farm'],
      ['commerce', 'commerce'],
      ['security', 'security'],
      ['defend', 'defence'],
      ['none', 'rest'],
    ] as const)
      expect(choosePolicyCommand(world, 1, policy)).toEqual({ commandKey, args: {} });
  });

  it('빈칸과 직접 휴식을 구분하고 옛 휴식은 직접 휴식으로 보존한다', () => {
    const rest = normalizeSlot({ commandKey: 'rest', args: {} });
    const empty = { ...rest, explicit: false };
    expect(rest.explicit).toBe(true);
    expect(sameSlot(rest, empty)).toBe(false);
    expect(sameSlot(empty, { ...empty })).toBe(true);
    expect(sameSlot(rest, { ...rest })).toBe(true);
    expect(sameSlot(rest, { ...rest, commandKey: 'farm' })).toBe(false);
    const a = { commandKey: 'move', args: { a: [1, { x: 2, y: 3 }], b: null }, explicit: true };
    expect(sameSlot(a, { ...a, args: { b: null, a: [1, { y: 3, x: 2 }] } })).toBe(true);
    expect(sameSlot(a, { ...a, args: { b: null, a: [1, { y: 4, x: 2 }] } })).toBe(false);
  });
});
