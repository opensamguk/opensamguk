import { expect, it } from 'vitest';
import type { Rng } from '@opensamguk/shared';
import { commandWorld } from '../../test/commandFixture';
import { growCommandStat, STAT_UPGRADE_LIMIT } from './statGrowth';

const roll = (value: number): Rng => ({
  next: () => value,
  int: (min) => min,
  pick: (values) => values[0]!,
});

// core2026 c81d304, packages/logic/src/actions/turn/general의 각 명령이 올리는 *_exp와 맞춘다.
it.each([
  ['move', 'leadership', 1],
  ['return', 'leadership', 1],
  ['recruit', 'leadership', 1],
  ['conscript', 'leadership', 1],
  ['train', 'leadership', 1],
  ['morale', 'leadership', 1],
  ['spy', 'leadership', 1],
  ['invite', 'leadership', 1],
  ['donate', 'leadership', 1],
  ['troop_gather', 'leadership', 1],
  ['convert_proficiency', 'leadership', 2],
  ['incite', 'leadership', 1],
  ['sabotage', 'strength', 1],
  ['plunder', 'strength', 1],
  ['fire_attack', 'intel', 1],
] as const)('%s 명령은 %s 경험을 %i 올린다', (command, stat, amount) => {
  const world = commandWorld();
  growCommandStat(world, 1, command, roll(0));
  expect(world.generals[1]!.statExperience).toEqual({ leadership: 0, strength: 0, intel: 0, [stat]: amount });
});

it('군량매매는 능력치를 가중치로 한 경험만 올리고 휴식은 올리지 않는다', () => {
  const world = commandWorld();
  Object.assign(world.generals[1]!, { leadership: 50, strength: 30, intel: 20 });
  for (const [value, stat] of [
    [0.5, 'leadership'],
    [0.79, 'strength'],
    [0.99, 'intel'],
  ] as const) {
    delete world.generals[1]!.statExperience;
    growCommandStat(world, 1, 'trade_rice', roll(value));
    expect(world.generals[1]!.statExperience).toEqual({ leadership: 0, strength: 0, intel: 0, [stat]: 1 });
  }
  delete world.generals[1]!.statExperience;
  growCommandStat(world, 1, 'rest', roll(0));
  expect(world.generals[1]!.statExperience).toBeUndefined();
});

it('경험이 상한에 닿으면 능력치가 1 오르고 경험은 상한만큼 줄어든다', () => {
  const world = commandWorld();
  world.generals[1]!.leadership = 70;
  world.generals[1]!.statExperience = { leadership: STAT_UPGRADE_LIMIT - 1, strength: 0, intel: 0 };
  growCommandStat(world, 1, 'move', roll(0));
  expect(world.generals[1]).toMatchObject({ leadership: 71, statExperience: { leadership: 0 } });
});
