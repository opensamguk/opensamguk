import { clonePlain } from './plainClone';

/** JSON 글자로 옮겨도 잃는 것이 없는 값인지 본다. undefined 칸이나 -0처럼 글자에 안 남는 차이가 있으면 아니다. */
export function isPlainJson(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0);
  if (typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) if (!isPlainJson(value[index])) return false;
    return true;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  for (const child of Object.values(value)) if (!isPlainJson(child)) return false;
  return true;
}

/** 앞서 isPlainJson을 통과한 known과 value가 JSON 글자까지 같은지 본다. 글자를 만들지 않고 칸 차례까지 견준다. */
function sameText(value: unknown, known: unknown): boolean {
  if (value === null || typeof value !== 'object' || known === null || typeof known !== 'object')
    return Object.is(value, known);
  if (Array.isArray(value)) {
    if (!Array.isArray(known) || value.length !== known.length) return false;
    for (let index = 0; index < value.length; index++) if (!sameText(value[index], known[index])) return false;
    return true;
  }
  if (Array.isArray(known)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const keys = Object.keys(value);
  const knownKeys = Object.keys(known);
  if (keys.length !== knownKeys.length) return false;
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index]!;
    if (key !== knownKeys[index]) return false;
    if (!sameText((value as Record<string, unknown>)[key], (known as Record<string, unknown>)[key])) return false;
  }
  return true;
}

/**
 * 큰 상태의 형식 검사를 한 번만 한다. 한 턴에도 같은 상태를 여러 명령이 거듭 검사한다.
 * 글자까지 같은 값이면 앞서 통과한 결과의 새 사본을 준다. 부르는 쪽이 결과를 고쳐도 서로 섞이지 않는다.
 * 통과하지 못한 값은 기억하지 않으므로 늘 전체 검사를 거쳐 같은 오류를 낸다.
 */
export function rememberParse<T>(schema: { parse(value: unknown): T }, keep = 8): (value: unknown) => T {
  let known: readonly { input: unknown; output: T }[] = [];
  return (value) => {
    if (!value || typeof value !== 'object') return schema.parse(value);
    const hit = known.find((row) => sameText(value, row.input));
    if (hit) return clonePlain(hit.output);
    const parsed = schema.parse(value);
    if (isPlainJson(value) && isPlainJson(parsed))
      known = [{ input: clonePlain(value), output: clonePlain(parsed) }, ...known].slice(0, keep);
    return parsed;
  };
}
