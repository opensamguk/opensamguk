import { createHash, randomUUID } from 'node:crypto';
import { hashState } from '@opensamguk/shared/node';
import { z } from 'zod';

// 응답을 못 받은 화면이 같은 요청임을 알리는 번호다. 화면이 만들고, 다시 보낼 때 그대로 쓴다.
export const requestIdInput = { requestId: z.uuid().optional() };

/** 저장 요청의 멱등 키. 내용까지 묶어 같은 번호를 다른 내용에 다시 써도 앞 요청의 성공으로 답하지 않는다. */
export function requestKey(kind: string, requestId: string | undefined, content: unknown): string {
  return requestId === undefined
    ? `${kind}:${randomUUID()}`
    : `${kind}:${requestId.toLowerCase()}:${hashState(content)}`;
}

/** 요청 번호에서 항상 같은 행 ID를 만든다. 월드와 보낸 사람을 섞어 남의 번호와 겹치지 않는다 (UUID 8판). */
export function requestRowId(worldId: string, userId: string, requestId: string): string {
  const bytes = createHash('sha256')
    .update(JSON.stringify([worldId, userId, requestId.toLowerCase()]))
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
