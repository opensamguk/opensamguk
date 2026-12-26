// 엔진 한 턴의 상한이다. 이 동안 리스와 World 행을 잠근다.
export const TURN_TRANSACTION = { maxWait: 5_000, timeout: 30_000 } as const;
// World 행을 기다리는 쪽은 가장 긴 턴이 끝난 뒤 자기 일을 할 여유까지 둔다.
export const WORLD_WAIT_TIMEOUT_MS = TURN_TRANSACTION.timeout + 5_000;
// 게임 자원 게시. 큰 JSON을 읽고 검사하는 동안 기본 제한(대기 2초, 실행 5초)을 넘긴다. CPU가 적거나 바쁜 서버에서도 끝내게 둔다.
export const RESOURCE_TRANSACTION = { maxWait: 60_000, timeout: 120_000 } as const;
