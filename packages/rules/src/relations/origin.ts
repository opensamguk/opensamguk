import { checkedReplayOrigin, replayResourceHashInput } from '../ruleRegistry';
import { isPlainJson } from '../plainJson';
import { readRelationsData, RELATIONS_FEATURE } from './data';

// 생성 기록의 해시는 월드가 사는 동안 같다. 맞은 기록과 글자까지 같으면 다시 계산하지 않는다.
let matched: readonly { hash: (value: unknown) => string; text: string }[] = [];

function hashesMatch(
  origin: ReturnType<typeof checkedReplayOrigin> & { version: 3 },
  hash: (value: unknown) => string,
) {
  const text = isPlainJson(origin) ? JSON.stringify(origin) : null;
  if (text !== null && matched.some((row) => row.hash === hash && row.text === text)) return true;
  const same =
    origin.initialStateHash === hash(origin.initial) &&
    origin.resourceHash === hash(replayResourceHashInput(origin.initial, origin.featureData));
  if (same && text !== null) matched = [{ hash, text }, ...matched].slice(0, 8);
  return same;
}

export function readStoredRelations(
  world: {
    replayFormat: number;

    replayOrigin: unknown;
    initialStateHash: string;
  },
  hash: (value: unknown) => string,
  checkedOrigin?: ReturnType<typeof checkedReplayOrigin>,
) {
  const origin = checkedReplayOrigin(world.replayOrigin, checkedOrigin);
  if (
    world.replayFormat !== 3 ||
    origin.version !== 3 ||
    origin.initialStateHash !== world.initialStateHash ||
    !hashesMatch(origin, hash)
  )
    throw new Error('관계 자료의 생성 기록과 해시가 다릅니다.');
  return readRelationsData(origin.initial, origin.featureData?.[RELATIONS_FEATURE]);
}
