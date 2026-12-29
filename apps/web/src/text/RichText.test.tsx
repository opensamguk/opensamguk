// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { buildMatcher } from './entities';
import { RichText } from './RichText';

afterEach(cleanup);

const matcher = buildMatcher([
  { kind: 'nation', name: '유표', color: '#111111', id: 1 },
  { kind: 'general', name: '유표1', color: '#111111', id: 2 },
  { kind: 'general', name: '우금1', color: '#222222', id: 3 },
  { kind: 'general', name: '우금2', color: '#333333', id: 4 },
]);
const names = (
  text: string,
  actor?: Parameters<typeof RichText>[0]['actor'],
  known: typeof matcher | null = matcher,
) => {
  const { container } = render(<RichText text={text} matcher={known} actor={actor} />);
  return {
    text: container.textContent,
    found: [...container.querySelectorAll<HTMLElement>('[data-entity]')].map(
      (el) => `${el.dataset.entity} ${el.textContent} ${el.style.getPropertyValue('--tint')}`,
    ),
  };
};

it('AC-INT-32-6 번호로 장수를 가린 뒤 1번 꼬리만 빼고 보인다', () => {
  expect(names('유표1가 우금1와 우금2를 불렀습니다.')).toEqual({
    text: '유표가 우금과 우금2를 불렀습니다.',
    found: ['general 유표 #111111', 'general 우금 #222222', 'general 우금2 #333333'],
  });
});

it('AC-INT-32-6 주인공을 아는 줄은 이름이 같은 세력보다 주인공을 먼저 쓴다', () => {
  const actor = { kind: 'general' as const, name: '유표', color: '#444444' };
  expect(names('유표1 하야', actor).found).toEqual(['general 유표 #444444']);
  expect(names('유표 하야', actor).found).toEqual(['general 유표 #444444']);
  // 안개로 목록에 없는 장수
  expect(names('유표1가 하야', actor, null)).toEqual({ text: '유표가 하야', found: ['general 유표 #444444'] });
});

it('AC-INT-32-6 사람이 지은 이름은 끝 글자가 조사와 같아도 바꾸지 않는다', () => {
  const human = buildMatcher([
    { kind: 'general', name: '순욱1', id: 1 },
    { kind: 'general', name: '순욱1가', id: 2 },
  ]);
  expect(names('순욱1가 해임', undefined, human).text).toBe('순욱1가 해임');
});
