import { readFile } from 'node:fs/promises';

/**
 * 고정 월드(replay-v1-b8f5074.json의 생성 기록)를 DB에서 12개월 돌린 월별 해시다. 규칙을 바꿔 값이 달라지면
 * 까닭을 확인한 뒤 고정 파일을 고친다. 시험이 스스로 만든 값과만 견주면 결과가 바뀐 것을 놓친다.
 */
export async function goldenMonths(): Promise<{ tick: number; stateHash: string }[]> {
  return JSON.parse(
    await readFile(new URL('../apps/engine/test/fixtures/golden-months.json', import.meta.url), 'utf8'),
  );
}
