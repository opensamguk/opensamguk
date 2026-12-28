import { expect, it } from 'vitest';
import { commandWorld } from '../test/commandFixture';
import { damageDomestic } from './cityAffiliation';

it('AC-INT-31 점령당한 도시는 농업, 상업, 치안이 원작처럼 70%로 줄고 다른 수치는 그대로다', () => {
  const city = commandWorld().cities[2]!;
  Object.assign(city, { agriculture: 505, commerce: 333, security: 100 });
  const before = structuredClone(city);
  damageDomestic(city);
  expect(city).toEqual({ ...before, agriculture: 354, commerce: 233, security: 70 });
});
