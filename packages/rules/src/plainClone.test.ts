import { expect, it } from 'vitest';
import { clonePlain } from './plainClone';

it('AC-INT-32-6 상태를 베끼면 structuredClone과 같고 원본과 이어지지 않는다', () => {
  const state = Object.freeze({
    zero: -0,
    missing: undefined,
    empty: null,
    list: Object.freeze([1, { deep: ['가'] }, undefined]),
    tags: new Set(['나']),
    map: new Map([['a', { b: 1 }]]),
  });
  const copy = clonePlain(state);
  expect(copy).toStrictEqual(structuredClone(state));
  expect(Object.keys(copy)).toEqual(Object.keys(state));
  (copy.list[1] as { deep: string[] }).deep.push('나');
  copy.map.get('a')!.b = 2;
  expect((state.list[1] as { deep: string[] }).deep).toEqual(['가']);
  expect(state.map.get('a')!.b).toBe(1);
  expect(() => clonePlain({ run: () => 1 })).toThrow();
});
