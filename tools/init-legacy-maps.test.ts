import { expect, it } from 'vitest';
import { legacyMapFailure } from './init-legacy-maps';
import { ResourceInitializationError } from './init-resources';

it('원작 지도 초기화는 실패 원인의 종류와 코드를 남기고 연결 정보는 가린다', () => {
  const secret = 'postgresql://example:private@db.invalid/game';
  const message = legacyMapFailure(Object.assign(new Error(secret), { code: 'P1001' }));
  expect(message).toContain('원작 지도 초기화 실행 실패');
  expect(message).toContain('P1001');
  expect(message).not.toContain('private');
});

it('내장 자원이 없어 실패하면 빠진 자원과 먼저 돌릴 명령을 알려 준다', () => {
  const message = legacyMapFailure(new ResourceInitializationError('초기화 자원 행 불일치', ['MAP/che/1']));
  expect(message).toContain('MAP/che/1');
  expect(message).toContain('pnpm db:init-resources');
});
