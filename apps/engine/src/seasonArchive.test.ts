import { expect, it } from 'vitest';
// eslint-disable-next-line opensamguk/no-cross-package-relative
import { contestReplay } from '../../../packages/rules/test/contestFixture';
import { seasonTraitDistribution } from './seasonArchive';

it('AC-INT-32-6 기수 특기 분포는 내정 특기와 전투 특기를 함께 센다', () => {
  const { state } = contestReplay(2);
  for (const general of Object.values(state.generals)) Object.assign(general, { special: null, combatSpecial: null });
  Object.assign(state.generals[1]!, { special: 'che_경작', combatSpecial: 'che_무쌍' });
  Object.assign(state.generals[2]!, { special: null, combatSpecial: '무쌍' });
  // 두 칸으로 나누기 전의 자료는 한 칸에 전투 특기를 적는다.
  state.generals[4]!.special = 'che_돌격';
  delete state.generals[4]!.combatSpecial;
  expect(seasonTraitDistribution(state, state.startYear).specialties).toEqual([
    { name: '무쌍', count: 2 },
    { name: '경작', count: 1 },
    { name: '돌격', count: 1 },
  ]);
});
