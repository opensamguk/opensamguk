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

it('AC-INT-32-6 안개로 지도에 없는 장수도 1번 꼬리를 빼고 보인다', () => {
  const empty = buildMatcher([]);
  expect(names('순욱1 대 조운: 공격 100명', undefined, empty).text).toBe('순욱 대 조운: 공격 100명');
  expect(names('순욱1은 물러났습니다.', undefined, empty).text).toBe('순욱은 물러났습니다.');
  expect(names('순욱12 대 조운: 공격 1명', undefined, empty).text).toBe('순욱12 대 조운: 공격 1명');
  // 국호 유표가 있어도 장수 유표1의 앞부분을 나라로 읽지 않는다.
  const nation = buildMatcher([{ kind: 'nation', name: '유표', color: '#111111', id: 1 }]);
  expect(names('유표1 대 조운: 공격 100명', undefined, nation)).toEqual({
    text: '유표 대 조운: 공격 100명',
    found: [],
  });
  expect(names('유표가 멸망했습니다.', undefined, nation).found).toEqual(['nation 유표 #111111']);
});

it('AC-INT-32-6 주인공을 아는 줄은 이름이 같은 세력보다 주인공을 먼저 쓴다', () => {
  const actor = { kind: 'general' as const, name: '유표', color: '#444444' };
  expect(names('유표1 하야', actor).found).toEqual(['general 유표 #444444']);
  expect(names('유표 하야', actor).found).toEqual(['general 유표 #444444']);
  expect(names('유표1가 우금1와 싸웠습니다.', actor).text).toBe('유표가 우금과 싸웠습니다.');
  // 안개로 목록에 없는 장수
  expect(names('유표1가 하야', actor, null)).toEqual({ text: '유표가 하야', found: ['general 유표 #444444'] });
});

it('AC-INT-32-6 사람이 지은 이름은 끝 글자가 조사와 같아도 바꾸지 않는다', () => {
  const human = buildMatcher([
    { kind: 'general', name: '순욱1', id: 1 },
    { kind: 'general', name: '순욱1가', id: 2 },
  ]);
  expect(names('순욱1가 해임', undefined, human).text).toBe('순욱1가 해임');
  // 이미 사라져 목록에 없는 장수의 지난 기록과, 목록을 아직 못 받은 때
  const left = buildMatcher([{ kind: 'general', name: '순욱1', id: 1 }]);
  expect(names('순욱1가 추방', undefined, left)).toEqual({ text: '순욱1가 추방', found: [] });
  expect(names('순욱1가 추방', undefined, null).text).toBe('순욱1가 추방');
  expect(names('순욱1 추방', undefined, null).text).toBe('순욱 추방');
});

it('AC-INT-32-6 주인공 이름에 조사가 붙은 글을 더 긴 다른 이름으로 읽지 않는다', () => {
  const longer = buildMatcher([
    { kind: 'general', name: '순욱이', color: '#555555', id: 9 },
    { kind: 'general', name: '이', id: 10 },
  ]);
  const actor = { kind: 'general' as const, name: '순욱', color: '#444444' };
  expect(names('순욱이 내정 목표를 채웠다.', actor, longer)).toEqual({
    text: '순욱이 내정 목표를 채웠다.',
    found: ['general 순욱 #444444'],
  });
});
