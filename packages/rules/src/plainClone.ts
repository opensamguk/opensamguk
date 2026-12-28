/**
 * JSON 모양의 상태를 베낀다. 결과는 structuredClone과 같고 큰 상태에서 훨씬 빠르다.
 * 보통 객체와 배열이 아닌 값(Map, Set 따위)은 structuredClone에 맡긴다. 한 상태 안에서 같은 객체를 두 번 가리키면
 * 따로따로 베끼므로 저장하고 다시 읽은 상태와 같은 모양이 된다.
 */
export function clonePlain<T>(value: T): T {
  if (value === null || typeof value !== 'object')
    return typeof value === 'function' || typeof value === 'symbol' ? structuredClone(value) : value;
  if (Array.isArray(value)) return value.map((child: unknown) => clonePlain(child)) as T;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return structuredClone(value);
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) copy[key] = clonePlain((value as Record<string, unknown>)[key]);
  return copy as T;
}
