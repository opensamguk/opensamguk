import { expect, it } from 'vitest';
import { commandWorld } from '../../test/commandFixture';
import { applyPreTurnMedicine } from './medicine';

function ward() {
  const world = structuredClone(commandWorld());
  const [healer, ...others] = Object.values(world.generals);
  for (const general of others) Object.assign(general, { cityKey: healer!.cityKey, injury: 30 });
  Object.assign(healer!, { combatSpecial: '의술', injury: 5 });
  return { world, healer: healer!.id, others: others.map((general) => general.id) };
}

it('AC-INT-32-5 의술은 자신을 늘 고치고 같은 도시의 장수를 절반쯤 고친다', () => {
  const { world, healer, others } = ward();
  let healed = 0;
  const rounds = 200;
  for (let tick = 0; tick < rounds; tick++) {
    const { state, medicine } = applyPreTurnMedicine(world, healer, 'medicine-test', tick);
    expect(state.generals[healer]!.injury).toBe(0);
    expect(medicine!.self).toBe(true);
    for (const id of others) expect(state.generals[id]!.injury).toBe(medicine!.patients.includes(id) ? 0 : 30);
    healed += medicine!.patients.length;
  }
  const rate = healed / (rounds * others.length);
  expect(others.length).toBeGreaterThan(0);
  expect(rate).toBeGreaterThan(0.35);
  expect(rate).toBeLessThan(0.65);
  expect(applyPreTurnMedicine(world, healer, 'medicine-test', 3)).toEqual(
    applyPreTurnMedicine(world, healer, 'medicine-test', 3),
  );
});

it('다른 도시와 가벼운 부상은 고치지 않고, 의술이 없으면 상태를 그대로 돌려준다', () => {
  const { world, healer, others } = ward();
  for (const id of others) world.generals[id]!.injury = 10;
  world.generals[healer]!.injury = 0;
  expect(applyPreTurnMedicine(world, healer, 'medicine-test', 1)).toEqual({ state: world });
  world.generals[healer]!.combatSpecial = '저격';
  world.generals[healer]!.injury = 50;
  expect(applyPreTurnMedicine(world, healer, 'medicine-test', 1).state).toBe(world);
});

it('재야 의원은 재야 장수만 고친다', () => {
  const { world, healer, others } = ward();
  world.generals[healer]!.nationId = null;
  for (let tick = 0; tick < 50; tick++)
    for (const id of applyPreTurnMedicine(world, healer, 'medicine-test', tick).medicine!.patients)
      expect(world.generals[id]!.nationId).toBeNull();
  expect(others.some((id) => world.generals[id]!.nationId !== null)).toBe(true);
});
