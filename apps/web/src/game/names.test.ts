import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { displayName, distinctNames, plainNames, plainNumbers } from './names';

it('장수 이름의 괄호를 뺀다', () => {
  expect(displayName('조조(曹操)')).toBe('조조');
  expect(displayName('유도(145년생)')).toBe('유도');
});

it('기록 글에서는 이름 꼬리만 빼고 다른 괄호는 둔다', () => {
  expect(plainNames('왕보(王甫)와 유선(224년생)이 성도(수도)에 왔습니다. (3명)')).toBe(
    '왕보와 유선이 성도(수도)에 왔습니다. (3명)',
  );
});

it('시나리오 자료의 1번 꼬리를 빼고, 2번부터와 사람이 지은 이름의 숫자는 둔다', () => {
  const folder = resolve(import.meta.dirname, '../../../../resources/scenario');
  const numbered = new Set(
    readdirSync(folder)
      .filter((file) => file.endsWith('.json'))
      .flatMap((file) =>
        [...readFileSync(resolve(folder, file), 'utf8').matchAll(/"([가-힣]{2,5}\d)"/g)].map((hit) => hit[1]!),
      ),
  );
  expect(numbered.size).toBeGreaterThan(0);
  expect([...numbered].filter((name) => /1$/.test(displayName(name)))).toEqual([]);
  // 뺀 뒤에도 서로 다른 장수는 서로 다른 글자로 남는다.
  expect(new Set([...numbered].map(displayName)).size).toBe(numbered.size);
  expect(displayName('관우1')).toBe('관우1');
  expect(plainNumbers('순욱1이 양봉2에게 병력 100명을 보냈습니다. 순욱12, 순욱1세')).toBe(
    '순욱이 양봉2에게 병력 100명을 보냈습니다. 순욱12, 순욱1세',
  );
});

it('고르는 목록에서 이름이 겹치면 원래 이름을 보인다', () => {
  const all = [{ name: '장제1' }, { name: '장제' }, { name: '순욱1' }];
  expect(distinctNames(all)('장제1')).toBe('장제1');
  expect(distinctNames(all)('순욱1')).toBe('순욱');
});
