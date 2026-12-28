import { expect, it } from 'vitest';
import { displayName, plainNames } from './names';

it('장수 이름의 괄호를 뺀다', () => {
  expect(displayName('조조(曹操)')).toBe('조조');
  expect(displayName('유도(145년생)')).toBe('유도');
});

it('기록 글에서는 이름 꼬리만 빼고 다른 괄호는 둔다', () => {
  expect(plainNames('왕보(王甫)와 유선(224년생)이 성도(수도)에 왔습니다. (3명)')).toBe(
    '왕보와 유선이 성도(수도)에 왔습니다. (3명)',
  );
});
