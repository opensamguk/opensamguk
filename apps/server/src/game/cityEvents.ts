const DISASTERS: Record<number, { kind: string; name: string; favorable: boolean }> = {
  1: { kind: 'harvest', name: '풍작', favorable: true },
  2: { kind: 'boom', name: '호황', favorable: true },
  3: { kind: 'cold', name: '혹한', favorable: false },
  4: { kind: 'epidemic', name: '역병', favorable: false },
  5: { kind: 'earthquake', name: '지진', favorable: false },
  6: { kind: 'typhoon', name: '태풍', favorable: false },
  7: { kind: 'flood', name: '홍수', favorable: false },
  8: { kind: 'famine', name: '흉년', favorable: false },
  9: { kind: 'rebellion', name: '황건적 습격', favorable: false },
};

// 도시 상태 번호는 원작 core2026과 같다. 31~34는 계략 피해, 41~43은 교전이다.
export function cityEvents(city: { state?: number | null; stateTerm?: number | null }) {
  const state = city.state ?? 0;
  const event =
    DISASTERS[state] ??
    (state >= 41 && state <= 43
      ? { kind: 'conflict', name: '교전', favorable: false }
      : state >= 31 && state <= 34
        ? { kind: 'stratagem', name: '계략 피해', favorable: false }
        : null);
  return event ? [{ ...event, monthsRemaining: city.stateTerm ?? 0 }] : [];
}
