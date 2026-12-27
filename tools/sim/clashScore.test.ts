import { expect, it } from 'vitest';
import { evenFailures } from './clashScore';

it('AC-INT-31-7 전력이 같으면 공격 승률이 40%에서 60% 사이여야 한다', () => {
  for (const wins of [0.4, 0.5, 0.6]) expect(evenFailures(wins)).toEqual([]);
  expect(evenFailures(0.399)).toEqual(['전력이 같은데 공격 승률 0.399']);
  expect(evenFailures(0.61)).toHaveLength(1);
});
