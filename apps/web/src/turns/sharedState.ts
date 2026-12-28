import { useCallback, useState, useSyncExternalStore } from 'react';

// 같은 키를 쓰는 부품이 함께 떠 있을 때 상태 하나를 나눠 쓴다. 성 화면의 예턴 창은 닫혀 있어도 남아 있어서
// 작전 화면이나 예턴 편집 화면을 열면 같은 칸을 고치는 편집기가 둘이 된다(D-131). 따로 두면 한쪽에서 고친 초안을
// 다른 쪽의 옛 초안이 덮는다.
interface Entry {
  value: unknown;
  listeners: Set<() => void>;
}
const entries = new Map<string, Entry>();

export function useSharedState<T>(key: string, read: () => T, write: (value: T) => void) {
  // read와 write는 key만 보고 정해진다. 값은 그 키를 처음 쓰는 부품이 저장소에서 읽는다.
  const entry = useCallback(() => {
    let found = entries.get(key);
    if (!found) entries.set(key, (found = { value: read(), listeners: new Set() }));
    return found;
  }, [key]);
  const subscribe = useCallback(
    (listener: () => void) => {
      const { listeners } = entry();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        // 아무도 쓰지 않으면 잊는다. 다음에 쓰는 부품은 저장소에서 다시 읽는다.
        if (listeners.size === 0 && entries.get(key)?.listeners === listeners) entries.delete(key);
      };
    },
    [entry, key],
  );
  const [initial] = useState(read);
  const value = useSyncExternalStore(
    subscribe,
    () => entry().value as T,
    () => initial,
  );
  const set = useCallback(
    (next: T | ((previous: T) => T)) => {
      const live = entries.get(key);
      const previous = live ? (live.value as T) : read();
      const updated = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next;
      if (Object.is(updated, previous)) return;
      write(updated);
      if (!live) return;
      live.value = updated;
      for (const listener of [...live.listeners]) listener();
    },
    [key],
  );
  return [value, set] as const;
}
