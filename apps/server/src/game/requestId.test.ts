import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { requestKey, requestRowId } from './requestId';

it('AC-INT-31-2 같은 번호와 내용은 같은 키이고, 번호가 없거나 내용이 다르면 다른 키다', () => {
  const id = randomUUID();
  const content = { revision: 3, slots: [null, { commandKey: 'rest' }] };
  expect(requestKey('turns.set', id, content)).toBe(requestKey('turns.set', id.toUpperCase(), { ...content }));
  expect(requestKey('turns.set', id, content)).not.toBe(requestKey('turns.set', id, { ...content, revision: 4 }));
  expect(requestKey('turns.set', undefined, content)).not.toBe(requestKey('turns.set', undefined, content));
  expect(requestKey('turns.set', undefined, content)).toMatch(/^turns\.set:[0-9a-f-]{36}$/);
});

it('AC-INT-31-2 서신 ID는 월드와 사람마다 다르고 읽음 처리의 UUID 검사를 통과한다', () => {
  const id = randomUUID();
  const row = requestRowId('world', 'user', id);
  expect(z.uuid().parse(row)).toBe(row);
  expect(requestRowId('world', 'user', id.toUpperCase())).toBe(row);
  expect(new Set([row, requestRowId('other', 'user', id), requestRowId('world', 'other', id), id]).size).toBe(4);
});
