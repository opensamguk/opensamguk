import { expect, it } from 'vitest';
import { assertEnabledSlots, parseSlot } from './slots';
import { worldResolver } from './resolver';

const world = {
  preset: null,
  replayFormat: 3,
};
const resolver = worldResolver(world).resolver;

it.each(['recruit', 'conscript', 'train', 'morale', 'dismiss'])(
  '부곡 %s 예약은 선택한 월드의 unitId 계약을 쓴다',
  (key) => {
    const args = key === 'recruit' || key === 'conscript' ? { amount: 10, crewType: 1100, unitId: 2 } : { unitId: 2 };
    expect(parseSlot({ commandKey: key, args }, true, resolver)).toEqual({ commandKey: key, args, explicit: true });
    expect(() => parseSlot({ commandKey: key, args }, true)).toThrow('명령과 고른 값');
    expect(() => parseSlot({ commandKey: key, args: { ...args, unitId: 0 } }, true, resolver)).toThrow(
      '명령과 고른 값',
    );
    expect(() => parseSlot({ commandKey: key, args: { ...args, ownerId: 99 } }, true, resolver)).toThrow(
      '명령과 고른 값',
    );
  },
);

it('AC-INT-28 부곡 입력과 함께 상시 제공 명령을 허용한다', () => {
  const disabled = parseSlot({ commandKey: 'fire_attack', args: { cityKey: 2 } }, true, resolver);
  expect(() => assertEnabledSlots(world, [disabled])).not.toThrow();
  expect(parseSlot(null, true, resolver)).toMatchObject({ commandKey: 'rest', args: {}, explicit: false });
});
